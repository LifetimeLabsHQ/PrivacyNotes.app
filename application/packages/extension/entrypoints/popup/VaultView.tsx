/**
 * The vault in the popup: unlock with this browser's PIN or passcode (or a
 * fingerprint where it was set up), then the copy in Bitwarden's order: the
 * items for this site (the page's logins and bookmarks; the cards when no
 * login matches), the pinned ones, then everything. A search replaces the
 * sections with results from the whole copy; the type pill narrows both.
 * A login for this site has a Fill tool: the background writes it into the
 * page the window was opened for, and a full fill closes the window (nothing
 * is ever filled when a page loads). A copied secret is cleared
 * after 30 seconds if the clipboard still holds it; the copy icon turns into
 * a check and the footer says what was copied (pattern 177). Every row opens its item
 * in the app through the app's note shortcut; a right-click copies that
 * shortcut. Add a login sends it to the Vault through the sealed inbox.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { CardCopyEntry, CopyEntry, CopyKind, CustomCopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import { BookmarkSimple, CalendarX, Clock, CreditCard, Fingerprint, GlobeSimple, IdentificationCard, Key, Keyboard, ListBullets, PushPin, Repeat, Shield, SignIn, SquaresFour, Terminal, Warning, X } from '@web/icons';
import type { PendingSyncState } from '../../src/pending';
import { toLocalIso } from '@web/localDate';
import { APP_URL } from '../../src/config';
import { Button } from '@web/ui/Button';
import { Callout, Spinner, StatusLine } from '@web/ui/feedback';
import { Kbd } from '@web/ui/misc';
import { SecretInput, useKeepSecretFocused } from '@web/PasscodeInput';
import type { PinInputHandle } from '@web/PinInput';
import { useProgressiveReveal } from '@web/useProgressiveReveal';
import { SectionEyebrow, SETTINGS_HELP } from '@web/settingsUI';
import { forgetLocal, type Connection } from '../../src/connection';
import { isUnlocked, stillShared, unlock } from '../../src/logins';
import { biometricReady, consumeBiometricAutoSkip, unlockWithBiometric } from '../../src/biometric';
import { copyAndClear, copyPlain } from '../../src/copy';
import { clippable } from '../../src/clipping';
import { hasCardFillValues, hasIdentityFillValues } from '../../src/fill/types';
import { useNotify } from './Footer';
import { useViewPrefs } from './SettingsView';
import { byName, equivalentSiteOf, forSite, loginMatchTier, SAME_SITE_TIER, searchEntries } from '../../src/match';
import { isInsecureHttp, permitsLoginTransport, secure } from '../../src/fill/choose';
import { passkeysReleased } from '../../src/passkeyRelease';
import { readLastFill, type LastFill } from '../../src/lastFill';
import { displayHost } from '../../src/favicon';
import { loginSpaces, spaceLabel } from '../../src/loginSpaces';
import { SpaceSelect } from './SpaceSelect';
import { isMacOptionOnlyShortcut, openShortcutSettings } from '../../src/shortcuts';
import { HEALTH_FILTERS, isHealthFilter, isLoginFilter, LOGIN_FILTERS, type TypeFilter } from '../../src/prefs';
import { BookmarkRow, CardRow, CustomRow, IdentityRow, LoginRow, SshKeyRow, type Copy } from '../../src/popup/vaultRows';
import { fillNotice, hasLoginFillValues, MismatchFillCallout, SyncWait, filterByType, usePopupFill, type WeakRatings, type OpenMenu, type Vault } from '../../src/popup/vaultShared';

export { filterByType, fillNotice, hasLoginFillValues, MismatchFillCallout, Tile, useVault, type OpenMenu, type Vault } from '../../src/popup/vaultShared';

/**
 * `pageOpened`: a prompt a page opened, not the person from the toolbar. A
 * key press on the page is enough to open it, and the next keys may be a
 * card number or a code typed there, so the PIN box takes no focus and a
 * full PIN (or Enter) is no try until the person has clicked in the popup
 * (beta #127).
 */
/** The PIN boxes of `SecretInput` (PinInput's length). */
const PIN_DIGITS = 4;

export function Unlock({
  connection,
  onUnlocked,
  focusNonce,
  pageOpened = false,
  autoBiometric = false,
  onBiometricAutoPrompted,
}: {
  connection: Connection;
  onUnlocked: () => void;
  focusNonce: number;
  pageOpened?: boolean;
  /** Trigger biometric unlock automatically once when the locked popup opens. */
  autoBiometric?: boolean;
  /** Called as soon as the automatic biometric prompt starts so the popup only auto-prompts once per open. */
  onBiometricAutoPrompted?: () => void;
}) {
  const { t } = useTranslation('extension');
  const clicked = useRef(!pageOpened);
  useEffect(() => {
    if (clicked.current) return;
    const onDown = () => {
      clicked.current = true;
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, []);
  const [value, setValue] = useState('');
  const valueRef = useRef(value);
  valueRef.current = value;
  const [busyKind, setBusyKind] = useState<'secret' | 'biometric' | null>(null);
  const busy = busyKind !== null;
  const busyRef = useRef(false);
  const [error, setError] = useState<{ tone: 'warning' | 'danger'; text: string } | null>(null);
  const [fingerprint, setFingerprint] = useState(false);
  const inputRef = useRef<PinInputHandle>(null);
  const kind = connection.secretKind ?? 'pin';

  const answer = async (
    run: () => ReturnType<typeof unlock>,
    opts: { mode?: 'secret' | 'biometric'; silent?: boolean } = {},
  ) => {
    if (busyRef.current) return;
    const mode = opts.mode ?? 'secret';
    busyRef.current = true;
    setBusyKind(mode);
    setError(null);
    const result = await run();
    busyRef.current = false;
    setBusyKind(null);
    if (result.kind === 'ok') {
      setValue('');
      return onUnlocked();
    }
    if (result.kind === 'canceled') {
      if (!pageOpened) requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    setValue('');
    if (!pageOpened) inputRef.current?.clear();
    if (result.kind === 'wrong') return setError({ tone: 'warning', text: t('logins.wrong', { count: result.left }) });
    if (result.kind === 'offline') return setError({ tone: 'danger', text: t('logins.unreachable') });
    if (result.kind === 'disconnected') {
      await forgetLocal(connection);
      return setError({ tone: 'danger', text: t('account.revokedBody') });
    }
    if (mode === 'biometric') {
      if (!opts.silent) setError({ tone: 'warning', text: t('biometric.failed') });
      return;
    }
    setError({ tone: 'danger', text: t('logins.unreachable') });
  };
  const answerRef = useRef(answer);
  answerRef.current = answer;
  const onAutoPromptedRef = useRef(onBiometricAutoPrompted);
  onAutoPromptedRef.current = onBiometricAutoPrompted;

  const autoTriggered = useRef(false);
  useEffect(() => {
    let alive = true;
    void biometricReady().then(async (ready) => {
      if (!alive) return;
      setFingerprint(ready);
      if (!ready || pageOpened || !autoBiometric || autoTriggered.current) return;
      if (import.meta.env.FIREFOX && (await consumeBiometricAutoSkip())) return;
      if (!alive || autoTriggered.current) return;
      autoTriggered.current = true;
      onAutoPromptedRef.current?.();
      void answerRef.current(unlockWithBiometric, { mode: 'biometric', silent: true });
    });
    return () => {
      alive = false;
    };
  }, [pageOpened, autoBiometric]);
  // A click on the locked search lands here.
  useEffect(() => {
    if (focusNonce > 0) inputRef.current?.focus();
  }, [focusNonce]);

  // Keep the secret field active whenever the user opened the popup and it is
  // locked (never on a `pageOpened` prompt, beta #127).
  useKeepSecretFocused({
    enabled: !pageOpened && !busy,
    kind,
    inputRef,
    valueRef,
    onChange: setValue,
    onComplete: (v) => {
      if (clicked.current) void answer(() => unlock({ secret: v }));
    },
  });

  // The PIN boxes fill the width at the lock screen's height, the same on
  // every PIN screen; fingerprint or face is a primary button with words.
  return (
    <div className="rounded-lg border border-divider bg-surface-2 p-4 shadow-xs space-y-3">
      <div className="text-center text-body font-semibold text-pn">{kind === 'pin' ? t('logins.unlockPin') : t('logins.unlockPasscode')}</div>
      <div className={busy ? 'opacity-50' : undefined}>
        <SecretInput ref={inputRef} kind={kind} value={value} onChange={setValue} onComplete={(v) => {
          if (clicked.current) void answer(() => unlock({ secret: v }));
        }} autoFocus={!pageOpened} disabled={busy} fill />
      </div>
      {/* A PIN in a prompt a page opened makes no try at its fourth digit
          before a click, so Next is its keyboard way in: Tab to it and press
          Enter or Space (beta #198 item 3). */}
      {(kind === 'passcode' || pageOpened) && (
        <Button
          action="next"
          variant={fingerprint ? 'secondary' : 'primary'}
          onClick={() => void answer(() => unlock({ secret: value }))}
          disabled={busy || !value || (kind === 'pin' && value.length < PIN_DIGITS)}
          className="w-full"
        />
      )}
      {fingerprint && (
        <Button
          variant="primary"
          icon={busyKind === 'biometric' ? <Spinner /> : <Fingerprint aria-hidden="true" />}
          onClick={() => void answer(unlockWithBiometric, { mode: 'biometric' })}
          disabled={busy}
          className="w-full"
        >
          {busyKind === 'biometric' ? t('vault.unlocking') : t('logins.useBiometric')}
        </Button>
      )}
      {busyKind === 'secret' && <StatusLine busy>{t('vault.unlocking')}</StatusLine>}
      {error && <Callout look="card" tone={error.tone}>{error.text}</Callout>}
    </div>
  );
}

function EntryRow({ entry, copy, fillLogin, fillIdentity, fillKeys, savedFor, space, pendingState, view, edit, editCard, editIdentity, editSsh, editCustom }: {
  entry: CopyEntry;
  copy: Copy;
  fillLogin?: (login: LoginCopyEntry) => Promise<void>;
  fillIdentity?: (item: string, kind: 'login' | 'identity' | 'card') => Promise<void>;
  fillKeys?: string;
  /** A login's saved site, when it matches the page only through an equivalent domain. */
  savedFor?: string;
  space?: string;
  pendingState?: PendingSyncState;
  view?: (entry: LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry | CustomCopyEntry) => void;
  edit?: (login: LoginCopyEntry) => void;
  editCard?: (card: CardCopyEntry) => void;
  editIdentity?: (identity: IdentityCopyEntry) => void;
  editSsh?: (ssh: SshKeyCopyEntry) => void;
  editCustom?: (custom: CustomCopyEntry) => void;
}) {
  switch (entry.kind) {
    case 'login':
      return <LoginRow login={entry} space={space} copy={copy} onFill={fillLogin && hasLoginFillValues(entry) ? () => fillLogin(entry) : undefined} fillKeys={fillKeys} savedFor={savedFor} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={edit ? () => edit(entry) : undefined} />;
    case 'card':
      return <CardRow card={entry} copy={copy} onFill={fillIdentity && hasCardFillValues(entry) ? () => fillIdentity(entry.item, 'card') : undefined} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={editCard ? () => editCard(entry) : undefined} />;
    case 'identity':
      return <IdentityRow identity={entry} copy={copy} onFill={fillIdentity && hasIdentityFillValues(entry) ? () => fillIdentity(entry.item, 'identity') : undefined} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={editIdentity ? () => editIdentity(entry) : undefined} />;
    case 'ssh':
      return <SshKeyRow sshKey={entry} copy={copy} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={editSsh ? () => editSsh(entry) : undefined} />;
    case 'custom':
      return <CustomRow custom={entry} copy={copy} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={editCustom ? () => editCustom(entry) : undefined} />;
    case 'bookmark':
      return <BookmarkRow bookmark={entry} />;
  }
}

/** The kinds in the type menu's order; the vault lists them in the same
 *  order, each under its own heading (owner, 2026-11-11). */
const KIND_ORDER: readonly CopyKind[] = ['login', 'card', 'identity', 'ssh', 'bookmark', 'custom'];
export function typeFilterOrder(): readonly TypeFilter[] {
  return ['all', ...KIND_ORDER, ...LOGIN_FILTERS.filter((f) => f !== 'passkey' || passkeysReleased()), ...HEALTH_FILTERS];
}
export const TYPE_ICONS = {
  all: ListBullets, login: Key, passkey: Fingerprint, totp: Shield, oauth: SignIn, card: CreditCard, identity: IdentificationCard, ssh: Terminal, custom: SquaresFour, bookmark: BookmarkSimple,
  weak: Warning, reused: Repeat, expired: CalendarX, expiring: Clock, http: GlobeSimple, noCode: Shield,
} as const;

function sectionIcon(kind: TypeFilter) {
  return Object.hasOwn(TYPE_ICONS, kind) ? TYPE_ICONS[kind] : TYPE_ICONS.all;
}

/** The type menu's words for a kind, and the heading of its group. */
export function typeLabel(f: TypeFilter, t: (key: string) => string): string {
  if (f === 'weak') return t('notes:vaultFilter.weak');
  if (f === 'reused') return t('notes:vaultFilter.reused');
  if (f === 'expired') return t('shell:vaultItem.expired');
  if (f === 'expiring') return t('notes:vaultFilter.expiring');
  if (f === 'http') return t('notes:vaultFilter.http');
  if (f === 'noCode') return t('vault.noCode');
  if (f === 'oauth') return t('auth:loginForm.oauth');
  if (f === 'totp') return t('notes:vaultFilter.totp');
  return f === 'all'
    ? t('notes:vaultFilter.all')
    : f === 'login'
      ? t('notes:vaultFilter.logins')
      : f === 'passkey'
        ? t('notes:vaultFilter.passkeys')
        : f === 'card'
          ? t('notes:vaultFilter.cards')
          : f === 'identity'
            ? t('notes:vaultFilter.identities')
            : f === 'ssh'
              ? t('notes:vaultFilter.keys')
              : f === 'custom'
                ? t('notes:vaultFilter.custom')
                : t('shell:tagsRail.bookmarks');
}

/** By kind in the menu's order. */
function byKind(a: CopyEntry, b: CopyEntry): number {
  return KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
}

/** By kind in the menu's order, then by name. */
function byKindThenName(a: CopyEntry, b: CopyEntry): number {
  return byKind(a, b) || byName(a, b);
}

// Each heading sticks under the header while its group scrolls, on the cool
// canvas so the kind in view is always named and raised cards scroll cleanly
// under it. z-[55]: over the rows, under their tooltips (56, style.css) and
// the header (z-[60]).
function Section({ icon, title, count, tools, children }: { icon: typeof GlobeSimple; title: string; count?: number; tools?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="sticky top-[var(--pn-head,0px)] z-[55] -mx-3 flex items-center gap-2 bg-surface-0 px-3 pt-2.5 pb-1.5">
        <SectionEyebrow icon={icon} className="flex-1 min-w-0">{title}</SectionEyebrow>
        {count !== undefined && <span className="text-meta font-medium text-pn-muted tabular-nums">{count.toLocaleString()}</span>}
        {tools}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function VaultSections({ vault, url, tabId, settleUntil = 0, query, typeFilter, ratings, loginKeys, onView, onEdit, onEditCard, onEditIdentity, onEditSsh, onEditCustom }: {
  vault: Vault;
  url: string;
  /** The tab the window was opened for; without it no row offers Fill. */
  tabId: number | null;
  /** Until when a fill click is ignored: the page behind the window just changed. */
  settleUntil?: number;
  query: string;
  typeFilter: TypeFilter;
  ratings?: WeakRatings;
  menu: OpenMenu;
  /** The browser's key for Copy login, for the hint under one match. */
  loginKeys?: string;
  /** Open read-only detail view on click of a login, card, identity, SSH key, or custom item row. */
  onView?: (entry: LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry | CustomCopyEntry) => void;
  /** Edit on each login, card, identity, SSH key, or custom item row. */
  onEdit?: (login: LoginCopyEntry) => void;
  onEditCard?: (card: CardCopyEntry) => void;
  onEditIdentity?: (identity: IdentityCopyEntry) => void;
  onEditSsh?: (ssh: SshKeyCopyEntry) => void;
  onEditCustom?: (custom: CustomCopyEntry) => void;
}) {
  const { t } = useTranslation('extension');
  const notify = useNotify();
  // The login filled last comes first under For this site, the one the key
  // fills. Read once: a fill closes the window, so the order never changes
  // under the pointer.
  const [lastFill, setLastFill] = useState<LastFill>({});
  const [selectedSpace, setSelectedSpace] = useState('');
  const { clearClipboard, excludedSpaceIds = [] } = useViewPrefs();
  const spaces = loginSpaces(vault.organizer?.spaces, t('shell:spaces.personal')).filter(s => !excludedSpaceIds.includes(s.id));
  const canFilterSpaces = typeFilter === 'all' || typeFilter === 'login' || isLoginFilter(typeFilter) || isHealthFilter(typeFilter);
  const spaceFilter = canFilterSpaces && spaces.some(s => s.id === selectedSpace) ? selectedSpace : '';
  useEffect(() => void readLastFill().then(setLastFill), []);
  // All items draws 100 rows, and 100 more as the window nears the end:
  // the app's list reveal. Every item is already open in memory; the steps
  // only keep the popup fast to open with a large vault. The popup scrolls
  // its body (style.css), so the body's scroll drives it.
  const reveal = useProgressiveReveal();
  const total = useRef(0);
  const { onScroll, reset } = reveal;
  // Another type is another list: it starts at the top again.
  useEffect(() => reset(), [typeFilter, spaceFilter, reset]);
  useEffect(() => {
    const el = document.body;
    const grow = () => onScroll(el, total.current);
    el.addEventListener('scroll', grow, { passive: true });
    return () => el.removeEventListener('scroll', grow);
  }, [onScroll]);

  const copy: Copy = async (value, done, secret = true) => {
    if (!(await isUnlocked())) {
      await vault.lock();
      return false;
    }
    const ok = secret ? await copyAndClear(value) : await copyPlain(value);
    // The words go to the footer, so the list never moves under the pointer.
    notify(ok
      ? { title: done, clearsAt: secret && clearClipboard > 0 ? Date.now() + clearClipboard * 1000 : undefined }
      : { tone: 'danger', title: t('notice.copyFailed'), detail: t('auth:signIn.tryAgain') });
    return ok;
  };

  const [pendingMismatch, setPendingMismatch] = useState<{ login: LoginCopyEntry; section: string } | null>(null);
  const [confirmFilling, setConfirmFilling] = useState(false);
  useEffect(() => setPendingMismatch(null), [query, typeFilter, spaceFilter, url, tabId]);

  // Login fill works immediately for matching/equivalent domains, and asks for
  // an explicit one-step confirmation for cross-domain logins on secure pages.
  // Identity fill works on any clippable secure page.
  const { sendFill: fill, warning } = usePopupFill(vault, tabId, url, settleUntil, notify);
  const sendFill = tabId != null && clippable(url) ? fill : undefined;

  const site = /^https?:\/\//i.test(url) ? displayHost(url) : '';
  const health = isHealthFilter(typeFilter);
  const pending = typeFilter === 'weak' && ratings?.pending;
  const failed = typeFilter === 'weak' && ratings?.failed;
  const weak = typeFilter === 'weak' ? ratings?.weak : undefined;
  const today = toLocalIso(new Date());
  const entries = useMemo(() => {
    const list = filterByType(vault.entries, typeFilter, weak, today);
    return spaceFilter ? list.filter(e => e.kind === 'login' && (e.spaceId ?? 'personal') === spaceFilter) : list;
  }, [vault.entries, typeFilter, weak, today, spaceFilter]);
  const rows = (list: CopyEntry[], section: string, showShortcut = false) => (
    <ul className="space-y-2">
      {list.map((e) => {
        const tier = e.kind === 'login' && url ? loginMatchTier(e, url) : 0;
        const matchesSite = tier > 0;
        // Saved for an equivalent domain: the row names that site, and the
        // key (which fills without a look at the row) does not take it.
        const savedFor = tier === 1 && e.kind === 'login' ? equivalentSiteOf(e, url) ?? undefined : undefined;
        const fillLogin = sendFill
          ? async (login: LoginCopyEntry) => {
              if (matchesSite) {
                setPendingMismatch(null);
                await sendFill(login.item, 'login', false);
                return;
              }
              if (!secure(url)) {
                notify(fillNotice('insecure', t, 'login'));
                return;
              }
              setPendingMismatch({ login, section });
            }
          : undefined;
        const showConfirm = e.kind === 'login' && pendingMismatch?.section === section && pendingMismatch.login.item === e.item;
        const savedSite = e.kind === 'login' && e.urls[0] ? displayHost(e.urls[0]) : '';
        const space = e.kind === 'login' && spaces.find(s => s.id === (e.spaceId ?? 'personal'));
        return (
          <Fragment key={e.item}>
            <EntryRow
              entry={e}
              space={space && vault.organizer?.spaces?.length ? spaceLabel(space, t) : undefined}
              copy={e.item.startsWith('shared:') ? async (...args) => await stillShared(e) && copy(...args) : copy}
              fillLogin={fillLogin}
              fillIdentity={sendFill ? (item, kind) => sendFill(item, kind, false) : undefined}
              fillKeys={showShortcut && !spaceFilter && shortcutItems.has(e.item) ? loginKeys : undefined}
              savedFor={savedFor}
              pendingState={vault.pendingStates?.[e.item]}
              view={onView}
              edit={onEdit}
              editCard={onEditCard}
              editIdentity={onEditIdentity}
              editSsh={onEditSsh}
              editCustom={onEditCustom}
            />
            {showConfirm && sendFill && (
              <li>
                <MismatchFillCallout
                  site={site}
                  savedSite={savedSite}
                  busy={confirmFilling}
                  onConfirm={() => {
                    setConfirmFilling(true);
                    void sendFill(e.item, 'login', true).finally(() => {
                      setConfirmFilling(false);
                      setPendingMismatch(null);
                    });
                  }}
                  onCancel={() => setPendingMismatch(null)}
                />
              </li>
            )}
          </Fragment>
        );
      })}
    </ul>
  );
  const checking = vault.pulling && <StatusLine busy>{t('vault.checking')}</StatusLine>;
  // An edit the queue had to drop stays on screen until the person has read it.
  const notSaved = vault.notSaved.map((n) => (
    <Callout key={n.row} look="card" tone="warning" title={t('shell:markdown.notSaved')}
      action={<Button icon={<X aria-hidden="true" />} onClick={() => void vault.dismissNotSaved(n.row)}>{t('common:updateToast.dismiss')}</Button>}>
      {t('vault.editNotSaved', { name: n.name })}
    </Callout>
  ));
  const waitingCount = Object.values(vault.pendingStates ?? {}).filter((s) => s === 'waiting').length;
  const waitingNotice = waitingCount > 0 && (
    <SyncWait count={waitingCount} url={APP_URL} pulling={vault.pulling} onRefresh={vault.refresh} />
  );
  const notices = (
    <>
      {canFilterSpaces && spaces.length > 1 && <SpaceSelect filter spaces={spaces} value={spaceFilter} onChange={setSelectedSpace} />}
      {warning}
      {notSaved}
      {waitingNotice}
      {health && <p className={SETTINGS_HELP}>{t('vault.healthScope')}</p>}
      {pending && <StatusLine busy>{t('notes:vaultFilter.ratingPending')}</StatusLine>}
      {failed && <Callout look="card" tone="warning">{t('notes:vaultFilter.ratingFailed')}</Callout>}
    </>
  );
  if (pending || (failed && !entries.length)) return <div className="px-3 pb-3 space-y-2">{notices}{checking}</div>;

  if (query.trim()) {
    const found = searchEntries(entries, query, 50, url, t);
    return (
      <div className="px-3 pb-3 space-y-2">
        {notices}
        <Section icon={ListBullets} title={t('settingsSearch:resultCount', { count: found.length })}>
          {found.length ? rows(found, 'search') : <p className={SETTINGS_HELP}>{t('logins.noMatch')}</p>}
        </Section>
        {checking}
      </div>
    );
  }

  // The key's order (match.ts): the strongest match, then the one filled
  // last; the sort by kind is stable, so it keeps that order within a kind.
  const here = url && !health ? forSite(entries, url, lastFill).sort(byKind) : [];
  const siteLogins = here.filter((e): e is LoginCopyEntry => e.kind === 'login' && loginMatchTier(e, url) >= SAME_SITE_TIER);
  const shortcutItems = new Set(siteLogins.filter((login) => !login.item.startsWith('shared:') && permitsLoginTransport(login, url)).map((login) => login.item));
  const keyLogins = shortcutItems.size;
  if (keyLogins && keyLogins < siteLogins.length) {
    here.sort((a, b) => Number(shortcutItems.has(b.item)) - Number(shortcutItems.has(a.item)));
  }
  const warnHttp = isInsecureHttp(url) && siteLogins.length > 0 && !siteLogins.some(l => permitsLoginTransport(l, url));
  const cards = typeFilter === 'all' && here.length === 0 ? entries.filter((e) => e.kind === 'card').sort(byName).slice(0, 10) : [];
  const pinned = health ? [] : entries.filter((e) => e.pinned).sort(byKindThenName);
  const all = entries.slice().sort(byKindThenName);
  total.current = all.length;
  // All items, one group a kind. The reveal counts rows across the groups,
  // so a group shows once its first row is revealed.
  let budget = reveal.visible;
  const groups = KIND_ORDER.map((kind) => {
    const list = all.filter((e) => e.kind === kind);
    const shown = list.slice(0, Math.max(0, budget));
    budget -= shown.length;
    return { kind, count: list.length, shown };
  }).filter((g) => g.shown.length > 0);
  const showHere = !!site && !health && typeFilter !== 'card' && typeFilter !== 'identity' && typeFilter !== 'ssh' && typeFilter !== 'custom';
  return (
    <div className="px-3 pb-3 space-y-2">
      {notices}
      {showHere && (
        <Section icon={GlobeSimple} title={t('logins.forSite', { site })}>
          {warnHttp && <Callout look="card" tone="warning">{t('inline.httpWarning')}</Callout>}
          {here.length ? rows(here, 'here', true)
            : cards.length ? <><p className={SETTINGS_HELP}>{t('vault.cardsHere')}</p>{rows(cards, 'cards')}</>
            : <p className={SETTINGS_HELP}>{typeFilter === 'bookmark' ? t('vault.noBookmarkHere') : t('logins.none')}</p>}
          {/* One login of the site itself: the key fills it, or copies it.
              Two or more: it fills the top row, and a second press the next
              (fillRun.ts). A login saved for an equivalent domain is not the
              key's: it fills from its row, which names its site. */}
          {loginKeys && !spaceFilter && keyLogins > 0 && (
            <>
              <p className={SETTINGS_HELP}>
                <Trans t={t} i18nKey={keyLogins === 1 ? 'shortcuts.loginHint' : 'shortcuts.loginHintMany'} components={{ key: <Kbd>{loginKeys}</Kbd>, br: <br /> }} />
              </p>
              {isMacOptionOnlyShortcut(loginKeys) && (
                <Callout
                  look="card"
                  tone="warning"
                  action={
                    <Button icon={<Keyboard aria-hidden="true" />} onClick={() => void openShortcutSettings()}>
                      {t('shortcuts.change')}
                    </Button>
                  }
                >
                  {t('shortcuts.macOptionHint')}
                </Callout>
              )}
            </>
          )}
        </Section>
      )}
      {pinned.length > 0 && (
        <Section icon={PushPin} title={t('shell:tagsRail.pinned')} count={pinned.length}>
          {rows(pinned, 'pinned')}
        </Section>
      )}
      {all.length === 0 && vault.loaded && !vault.pulling ? (
        <Section icon={sectionIcon(typeFilter)} title={typeLabel(typeFilter, t)} count={0}>
          <p className={SETTINGS_HELP}>{typeFilter === 'all' ? t('vault.noneAtAll') : t('logins.noMatch')}</p>
        </Section>
      ) : (
        groups.map((g) => {
          const headingKind: TypeFilter = isLoginFilter(typeFilter) && g.kind === 'login' ? typeFilter : g.kind;
          return (
            <Section key={g.kind} icon={sectionIcon(headingKind)} title={typeLabel(headingKind, t)} count={g.count}>
              {rows(g.shown, `all-${g.kind}`)}
            </Section>
          );
        })
      )}
      {checking}
    </div>
  );
}
