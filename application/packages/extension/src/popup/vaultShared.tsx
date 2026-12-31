import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { parseTotpInput } from '@notes/shared';
import type { CopyEntry, LoginCopyEntry } from '@notes/shared/extension';
import { toLocalIso } from '@web/localDate';
import { loginHealth } from '@web/loginExtras';
import { passwordReuse, ratePasswordBatch } from '@web/passwordStrength';
import { cardExpiryDayFromParts, vaultExpiryFilter } from '@web/vaultExpiry';
import { Disclosure } from '@web/ui/Disclosure';
import { ArrowCounterClockwise, ArrowSquareOut, Textbox } from '@web/icons';
import { Button } from '@web/ui/Button';
import { Modal, ModalFooter } from '@web/ui/Modal';
import { Callout } from '@web/ui/feedback';
import type { ContextMenuItem } from '@web/ContextMenu';
import { allEntries, dismissNotSaved, isUnlocked, lockLogins, pull, ROWS_KEY, SESSION_KEY, type OrganizerData } from '../logins';
import { DROPPED_KEY, PENDING_KEY, type NotSavedEdit, type PendingSyncState } from '../pending';
import { flush, QUEUE_KEY } from '../queue';
import { faviconOf } from '../favicon';
import { closePopupSurface } from '../popout';
import { loginsOf, lookalikeSite } from '../match';
import { clippable } from '../clipping';
import { INLINE_CLICK_GUARD_MS } from '../inlineSecurity';
import type { DestinationPrompt, FillOutcome } from '../fill/types';
import type { SiteWarning } from '../lookalike';
import type { BackgroundMessage } from '../messages';
import type { TypeFilter } from '../prefs';
import type { Notice } from '../../entrypoints/popup/Footer';
import { useViewPrefs } from '../../entrypoints/popup/SettingsView';

export type OpenMenu = (e: { clientX: number; clientY: number }, items: ContextMenuItem[]) => void;

export interface Vault {
  /** null until the session storage was read. */
  unlocked: boolean | null;
  entries: CopyEntry[];
  /** Synced folders and unlocked tags from the single organizer copy row. */
  organizer: OrganizerData | null;
  pro: boolean;
  /** The copy was read at least once since the unlock. */
  loaded: boolean;
  /** A delta pull runs behind the list. */
  pulling: boolean;
  /** Login edits the Vault never got, shown until dismissed. */
  notSaved: NotSavedEdit[];
  /** Per-item pending sync state (`'saving'` while in local upload queue,
   *  `'waiting'` once in the server inbox waiting for PrivacyNotes to adopt). */
  pendingStates: Readonly<Record<string, PendingSyncState>>;
  dismissNotSaved: (row: string) => Promise<void>;
  refresh: () => void;
  onUnlocked: () => void;
  lock: () => Promise<void>;
}

/** The copy, kept in step with the session (the idle lock runs in the
 *  background) and with the rows a pull writes. */
export function useVault(enabled: boolean, passkey = false): Vault {
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [cached, setData] = useState<{ entries: CopyEntry[]; organizer: OrganizerData | null; pro: boolean; notSaved?: NotSavedEdit[]; pendingStates?: Record<string, PendingSyncState> } | null>(null);
  const data = enabled && unlocked ? cached : null;
  const [pulling, setPulling] = useState(false);

  const reads = useRef(0);
  const pulls = useRef(0);
  const invalidate = useCallback(() => {
    reads.current++;
    pulls.current++;
  }, []);
  const close = useCallback(() => {
    invalidate();
    setUnlocked(false);
    setData(null);
    setPulling(false);
  }, [invalidate]);

  const load = useCallback(async () => {
    const read = ++reads.current;
    const got = await allEntries(passkey ? 'privateAutofill' : 'autofill').catch(() => null);
    if (read !== reads.current) return;
    const open = await isUnlocked().catch(() => false);
    if (read !== reads.current) return;
    if (!open || !got) close();
    else setData(got);
  }, [close, passkey]);

  const refresh = useCallback(() => {
    const request = ++pulls.current;
    setPulling(true);
    // Do not block pull() behind queued clip uploads so PasskeyUseView's 3 s pull wait stays responsive.
    void flush().catch(() => undefined);
    void pull()
      .then(async (r) => {
        if (request !== pulls.current) return;
        if (r === 'locked' || r === 'disconnected') close();
        else if (r === 'ok') {
          // PasskeyUseView needs the decrypted rows before the spinner stops.
          await load();
        }
      })
      .finally(() => {
        if (request === pulls.current) setPulling(false);
      });
  }, [close, load]);

  const onUnlocked = useCallback(() => {
    setUnlocked(true);
    void load();
    refresh();
  }, [load, refresh]);

  useEffect(() => {
    if (!enabled) {
      // Keep the next connection hydrating until its session check completes.
      setUnlocked(null);
      setData(null);
      setPulling(false);
      return;
    }
    const initial = pulls.current;
    void isUnlocked().catch(() => false).then((open) => {
      if (initial !== pulls.current) return;
      if (open) onUnlocked();
      else close();
    });
    type Session = { ticket?: string; tag?: string };
    const onChange = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => {
      if (area === 'session' && SESSION_KEY in changes) {
        const next = changes[SESSION_KEY]?.newValue as Session | undefined;
        const previous = changes[SESSION_KEY]?.oldValue as Session | undefined;
        if (!next) close();
        else if (!previous || previous.ticket !== next.ticket) {
          setData(null);
          onUnlocked();
        } else if (previous.tag !== next.tag) void load();
      }
      if (area === 'local' && (ROWS_KEY in changes || PENDING_KEY in changes || DROPPED_KEY in changes || QUEUE_KEY in changes || 'prefs' in changes)) void load();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => {
      invalidate();
      browser.storage.onChanged.removeListener(onChange);
    };
  }, [enabled, close, invalidate, load, onUnlocked]);

  return {
    unlocked: enabled ? unlocked : false,
    entries: data?.entries ?? [],
    organizer: data?.organizer ?? null,
    pro: data?.pro ?? false,
    loaded: data !== null,
    pulling,
    notSaved: data?.notSaved ?? [],
    pendingStates: data?.pendingStates ?? {},
    dismissNotSaved: async (row) => {
      await dismissNotSaved(row);
      await load();
    },
    refresh,
    onUnlocked,
    lock: async () => {
      const request = pulls.current;
      await lockLogins();
      if (request === pulls.current) close();
    },
  };
}

function typeMatcher(entries: readonly CopyEntry[], filter: TypeFilter, weak: ReadonlySet<string> | undefined, today: string): (entry: CopyEntry) => boolean {
  if (filter === 'all') return () => true;
  if (filter === 'oauth') return e => e.kind === 'login' && !!e.signIn;
  if (filter === 'totp') return e => e.kind === 'login' && !!e.totp && !!parseTotpInput(e.totp);
  if (filter === 'passkey') return e => e.kind === 'login' && (e.passkeys?.length ?? 0) > 0;
  if (filter === 'weak') return e => e.kind === 'login' && !!weak?.has(e.item);
  if (filter === 'reused') {
    const reused = passwordReuse(loginsOf(entries).map(e => ({ id: e.item, password: e.password })));
    return e => e.kind === 'login' && reused.has(e.item);
  }
  if (filter === 'expired' || filter === 'expiring') return e => {
    const day = e.kind === 'card' ? cardExpiryDayFromParts(e.expMonth, e.expYear) : 'expires' in e ? e.expires : null;
    return vaultExpiryFilter(day, today) === filter;
  };
  if (filter === 'http' || filter === 'noCode') return e => e.kind === 'login' && loginHealth(e)[filter];
  return e => e.kind === filter;
}

export function filterByType(entries: readonly CopyEntry[], filter: TypeFilter, weak?: ReadonlySet<string>, today = toLocalIso(new Date())): CopyEntry[] {
  return filter === 'all' ? [...entries] : entries.filter(typeMatcher(entries, filter, weak, today));
}

export type WeakRatings = { weak?: ReadonlySet<string>; pending: boolean; failed: boolean };

/** Keep the current choice clearable and treat an unfinished or failed check as unknown. */
export function visibleFilters(order: readonly TypeFilter[], entries: readonly CopyEntry[], active: TypeFilter, ratings: WeakRatings): TypeFilter[] {
  const today = toLocalIso(new Date());
  return order.filter(f => f === 'all' || f === active || (f === 'weak' && (ratings.pending || ratings.failed))
    || entries.some(typeMatcher(entries, f, ratings.weak, today)));
}

/** A fresh token invalidates even the first render after a copy change.
 *  Neither the token nor the result holds a reference to the decrypted copy. */
export function useWeakRatings(entries?: readonly CopyEntry[]): WeakRatings {
  const token = useMemo(() => entries?.some(e => e.kind === 'login' && e.password) ? {} : null, [entries]);
  const [result, setResult] = useState<{ token: object; weak: Set<string>; failed: boolean } | null>(null);
  useEffect(() => {
    if (!entries || !token) {
      setResult(null);
      return;
    }
    const todo = loginsOf(entries).filter(e => e.password).map(e => ({
      id: e.item, password: e.password, username: e.username, url: e.urls[0] ?? '',
    }));
    const weak = new Set<string>();
    let failed = false;
    void ratePasswordBatch(todo, (login, strength) => {
      if (strength === 'weak') weak.add(login.id);
      if (!strength) failed = true;
    }).catch(() => { failed = true; }).finally(() => {
      if (todo.length) setResult({ token, weak, failed });
      todo.length = 0;
    });
    return () => { todo.length = 0; };
  }, [entries, token]);
  const current = result?.token === token ? result : null;
  return { weak: current?.weak, pending: !!token && !current, failed: !!current?.failed };
}

export function openUrl(url: string): void {
  void browser.tabs.create({ url });
}

export function SyncWait({ count, url, pulling, onRefresh }: {
  count?: number;
  url: string;
  pulling: boolean;
  onRefresh?: () => void;
}) {
  const { t } = useTranslation('extension');
  return (
    <Disclosure
      label={<span className="text-meta text-pn-muted">{count ? t('vault.waitingForAppTitle', { count }) : t('vault.waitingForApp')}</span>}
      panelClassName="mt-1 space-y-2 pb-2"
    >
      <p className="text-help text-pn-muted">{t('vault.waitingForAppBody')}</p>
      <div className="flex flex-wrap gap-2">
        <Button icon={<ArrowSquareOut aria-hidden="true" />} onClick={() => openUrl(url)}>
          {t('manifest.commandOpen')}
        </Button>
        {onRefresh && (
          <Button
            icon={<ArrowCounterClockwise className={pulling ? 'motion-safe:animate-spin' : undefined} aria-hidden="true" />}
            disabled={pulling}
            onClick={onRefresh}
          >
            {t('common:updateToast.refresh')}
          </Button>
        )}
      </div>
    </Disclosure>
  );
}

/** Inline confirmation before filling a login whose saved domains do not match
 *  the active page. Shared between list rows and the detail sheet. */
export function MismatchFillCallout({
  site,
  savedSite,
  busy,
  onConfirm,
  onCancel,
}: {
  site: string;
  savedSite: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('extension');
  return (
    <Callout
      look="card"
      tone="warning"
      title={t('fill.mismatchTitle', { site })}
      action={
        <>
          <Button variant="primary" icon={<Textbox aria-hidden="true" />} disabled={busy} onClick={onConfirm}>
            {t('fill.fillAnyway')}
          </Button>
          <Button action="cancel" disabled={busy} onClick={onCancel} />
        </>
      }
    >
      {savedSite ? t('fill.mismatchBody', { saved: savedSite, site }) : t('fill.mismatchBodyNoUrl', { site })}
    </Callout>
  );
}

/** Whether a login carries any credential Autofill can write into a page. */
export function hasLoginFillValues(login: LoginCopyEntry): boolean {
  return Boolean(login.username || login.password || login.totp);
}

type PopupFill = Extract<BackgroundMessage, { type: 'fill' }>;
type FillWarning = SiteWarning | (DestinationPrompt & { request: PopupFill });

function FillDialog({ warning, cancel, approve }: { warning: FillWarning; cancel: () => void; approve: () => void }) {
  const { t } = useTranslation('extension');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);
  // The next step mounts with a fresh guard, even when its button is under the pointer.
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), INLINE_CLICK_GUARD_MS);
    return () => clearTimeout(timer);
  }, []);
  const site = 'step' in warning;
  return (
    <Modal title={t(site ? 'fill.lookalikeTitle' : 'fill.destinationTitle')} onClose={cancel} escape={!busy}
      closeOnBackdrop={!busy} layer="z-[100]" className="max-w-md p-4 space-y-3 text-body wrap-anywhere"
      style={{ bottom: 0 }} onKeyDown={e => e.stopPropagation()}>
      {site ? <p>{t('fill.lookalikeBody', { host: warning.host, savedHost: warning.savedHost })}</p> : <>
        <p>{t('fill.destinationBody', { username: warning.username })}</p>
        <ul className="font-semibold">{warning.hosts.map(host => <li key={host}><bdi dir="ltr">{host}</bdi></li>)}</ul>
        {!warning.challenge && <Callout tone="warning" look="card">{t('fill.insecureDestination')}</Callout>}
      </>}
      {warning.challenge && <ModalFooter>
        <Button action="cancel" disabled={busy} onClick={cancel} />
        <Button action="confirm" className="whitespace-normal! wrap-anywhere" disabled={!ready || busy}
          onClick={() => {
            if (sent.current) return;
            sent.current = true;
            setBusy(true);
            approve();
          }}>
          {site ? t(warning.step === 1 ? 'fill.trustSite' : 'fill.trustConfirm', { host: warning.host }) : t('fill.fillAnyway')}
        </Button>
      </ModalFooter>}
    </Modal>
  );
}

function cancelApproval(tabId: number, challenge?: string | null) {
  if (challenge) void browser.runtime.sendMessage({ type: 'cancelFill', tabId, challenge } satisfies BackgroundMessage).catch(() => undefined);
}

/** The list and detail sheet share the review. Site trust never retries a fill. */
export function usePopupFill(vault: Vault, tabId: number | null, url: string, settleUntil: number, notify: (notice: Notice) => void, scope = '') {
  const { t } = useTranslation('extension');
  const [prompt, setPrompt] = useState<FillWarning | null>(null);
  const challenge = useRef<string | null>(null);
  const sequence = useRef(0);
  const enabled = tabId !== null && vault.unlocked && vault.loaded && clippable(url);
  const risk = useMemo(() => enabled && !!lookalikeSite(loginsOf(vault.entries), url), [enabled, vault.entries, url]);
  const cancel = useCallback(() => {
    sequence.current++;
    if (tabId !== null) cancelApproval(tabId, challenge.current);
    challenge.current = null;
    setPrompt(null);
  }, [tabId]);

  async function request(msg: Extract<BackgroundMessage, { type: 'siteWarning' | 'trustSite' | 'fill' }>, kind: 'login' | 'identity' | 'card' = 'login'): Promise<void> {
    const run = ++sequence.current;
    const reply = await browser.runtime.sendMessage(msg).catch(() => null) as FillOutcome | SiteWarning | DestinationPrompt | 'trusted' | null;
    if (run !== sequence.current) {
      if (reply && typeof reply === 'object') cancelApproval(msg.tabId, reply.challenge);
      return;
    }
    if (reply && typeof reply === 'object') {
      challenge.current = reply.challenge;
      if ('step' in reply) setPrompt(reply);
      else if (msg.type === 'fill') setPrompt({ ...reply, request: msg });
      return;
    }
    if (!reply) cancelApproval(msg.tabId, challenge.current);
    challenge.current = null;
    setPrompt(null);
    if (reply === 'locked') return vault.lock();
    if (reply === 'filled' || reply === 'waiting') {
      if (!closePopupSurface()) notify({ title: t('fill.filled') });
      return;
    }
    if (reply === 'lookalike' && msg.type === 'fill') return request({ type: 'siteWarning', tabId: msg.tabId, pageUrl: msg.pageUrl });
    if (reply !== 'trusted' && msg.type !== 'siteWarning') {
      notify(fillNotice(msg.type === 'trustSite' ? 'pageChanged' : reply ?? 'nothing', t, kind));
    }
  }

  const review = useEffectEvent(() => {
    if (risk && tabId !== null) void request({ type: 'siteWarning', tabId, pageUrl: url });
  });
  useLayoutEffect(() => {
    if (!enabled) return;
    review();
    const updated = (id: number, change: { status?: string; url?: string }) => {
      if (id === tabId && (change.status === 'loading' || change.url !== undefined)) cancel();
    };
    const removed = (id: number) => { if (id === tabId) cancel(); };
    const changed = (changes: object, area: string) => {
      if ((area === 'local' && 'connection' in changes) || (area === 'session' && SESSION_KEY in changes)) cancel();
    };
    browser.tabs.onUpdated?.addListener(updated);
    browser.tabs.onActivated?.addListener(cancel);
    browser.tabs.onRemoved?.addListener(removed);
    browser.storage.onChanged.addListener(changed);
    window.addEventListener('pagehide', cancel);
    return () => {
      browser.tabs.onUpdated?.removeListener(updated);
      browser.tabs.onActivated?.removeListener(cancel);
      browser.tabs.onRemoved?.removeListener(removed);
      browser.storage.onChanged.removeListener(changed);
      window.removeEventListener('pagehide', cancel);
      cancel();
    };
  }, [enabled, tabId, url, risk, scope, cancel]);

  const sendFill = async (item: string, kind: 'login' | 'identity' | 'card' = 'login', allowDomainMismatch = false) => {
    if (!enabled || prompt || Date.now() < settleUntil) return;
    const msg: PopupFill = { type: 'fill', item, tabId, pageUrl: url };
    if (allowDomainMismatch) msg.allowDomainMismatch = true;
    await request(msg, kind);
  };
  const approve = () => {
    if (!prompt?.challenge || tabId === null || challenge.current !== prompt.challenge) return;
    if ('step' in prompt) void request({ type: 'trustSite', tabId, pageUrl: url, challenge: prompt.challenge });
    else void request({ ...prompt.request, destinationChallenge: prompt.challenge });
  };
  const warning = enabled && prompt && <FillDialog key={prompt.challenge} warning={prompt} cancel={cancel} approve={approve} />;
  return { sendFill, warning };
}

/** What the footer says when a fill wrote nothing, or not all of the login. */
export function fillNotice(outcome: FillOutcome, t: (k: string) => string, kind: 'login' | 'identity' | 'card' = 'login'): Notice {
  switch (outcome) {
    case 'usernameOnly':
      return { title: t('fill.usernameOnly'), detail: t('fill.usernameOnlyNext') };
    case 'signup':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.signup') };
    case 'insecure':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.insecure') };
    case 'insecureDestination':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.insecureDestination') };
    case 'otherAccount':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.otherAccount') };
    case 'tooLong':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.tooLong') };
    case 'readonly':
    case 'refused':
      return { tone: 'danger', title: t('fill.couldNot'), detail: t('fill.copyInstead') };
    case 'pageChanged':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.pageChanged') };
    default:
      return { tone: 'danger', title: t('fill.notFilled'), detail: t(kind === 'login' ? 'fill.nothing' : 'fill.nothingIdentity') };
  }
}

/** A row's tile: the site's favicon, or a letter or glyph. The Clip tab's
 *  page card and the passkey prompt's head use it with no `url`, a letter:
 *  only a vault row asks the favicon proxy. */
export function Tile({ url, letter, glyph }: { url?: string; letter: string; glyph?: ReactNode }) {
  const { favicons } = useViewPrefs();
  const icon = url && favicons ? faviconOf(url) : null;
  const [state, setState] = useState<{ src: string; status: 'ok' | 'err' } | null>(null);
  const status = icon && state?.src === icon ? state.status : 'loading';
  const showImg = !!icon && status !== 'err';
  return (
    <span className="relative inline-flex w-7 h-7 shrink-0 items-center justify-center rounded-md border border-divider/80 bg-surface-0 text-pn-soft text-small font-semibold overflow-hidden">
      {(!showImg || status !== 'ok') && (
        <span aria-hidden="true">{glyph ?? (letter || '?').slice(0, 1).toUpperCase()}</span>
      )}
      {showImg && (
        <img
          src={icon}
          alt=""
          className={`absolute inset-0 w-7 h-7 rounded-md object-cover ${status === 'ok' ? '' : 'opacity-0'}`}
          ref={(img) => {
            if (img && img.complete && img.naturalWidth > 0 && status === 'loading') {
              setState({ src: icon, status: 'ok' });
            }
          }}
          onLoad={() => setState({ src: icon, status: 'ok' })}
          onError={() => setState({ src: icon, status: 'err' })}
        />
      )}
    </span>
  );
}
