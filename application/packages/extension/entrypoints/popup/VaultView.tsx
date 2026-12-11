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
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import type { CardCopyEntry, CopyEntry, CopyKind, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import { ArrowCounterClockwise, ArrowSquareOut, BookmarkSimple, CreditCard, Fingerprint, GlobeSimple, IdentificationCard, Key, Keyboard, ListBullets, PushPin, Terminal, X } from '@web/icons';
import { isPendingItem, type PendingSyncState } from '../../src/pending';
import { APP_URL } from '../../src/config';
import { Button } from '@web/ui/Button';
import { Callout, Spinner, StatusLine } from '@web/ui/feedback';
import { Kbd } from '@web/ui/misc';
import { SecretInput, useKeepSecretFocused } from '@web/PasscodeInput';
import type { PinInputHandle } from '@web/PinInput';
import { useProgressiveReveal } from '@web/useProgressiveReveal';
import { SectionEyebrow, SETTINGS_HELP } from '@web/settingsUI';
import { forgetLocal, type Connection } from '../../src/connection';
import { isUnlocked, unlock } from '../../src/logins';
import { biometricReady, consumeBiometricAutoSkip, unlockWithBiometric } from '../../src/biometric';
import { copyAndClear, copyPlain } from '../../src/copy';
import { clippable } from '../../src/clipping';
import { hasIdentityFillValues, type FillOutcome } from '../../src/fill/types';
import type { BackgroundMessage } from '../../src/messages';
import { useNotify } from './Footer';
import { useViewPrefs } from './SettingsView';
import { byName, equivalentSiteOf, forSite, loginMatchTier, SAME_SITE_TIER, searchEntries } from '../../src/match';
import { secure } from '../../src/fill/choose';
import { readLastFill, type LastFill } from '../../src/lastFill';
import { displayHost } from '../../src/favicon';
import { isMacOptionOnlyShortcut, openShortcutSettings } from '../../src/shortcuts';
import type { TypeFilter } from '../../src/prefs';
import { BookmarkRow, CardRow, IdentityRow, LoginRow, SshKeyRow, type Copy } from '../../src/popup/vaultRows';
import { fillNotice, filterByType, hasLoginFillValues, MismatchFillCallout, openUrl, type OpenMenu, type Vault } from '../../src/popup/vaultShared';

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
      await forgetLocal();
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
      {/* The tries left show only after a wrong PIN, in its message (owner, 2026-11-11). */}
      {busyKind === 'secret' && <StatusLine busy>{t('vault.unlocking')}</StatusLine>}
      {error && <Callout look="card" tone={error.tone}>{error.text}</Callout>}
    </div>
  );
}

function EntryRow({ entry, copy, menu, fillLogin, fillIdentity, fillKeys, savedFor, pendingState, view, edit, editCard, editIdentity, editSsh }: {
  entry: CopyEntry;
  copy: Copy;
  menu: OpenMenu;
  fillLogin?: (login: LoginCopyEntry) => Promise<void>;
  fillIdentity?: (item: string, kind: 'login' | 'identity') => Promise<void>;
  fillKeys?: string;
  /** A login's saved site, when it matches the page only through an equivalent domain. */
  savedFor?: string;
  pendingState?: PendingSyncState;
  view?: (entry: LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry) => void;
  edit?: (login: LoginCopyEntry) => void;
  editCard?: (card: CardCopyEntry) => void;
  editIdentity?: (identity: IdentityCopyEntry) => void;
  editSsh?: (ssh: SshKeyCopyEntry) => void;
}) {
  switch (entry.kind) {
    case 'login':
      // An item this browser made that the copy does not hold yet has no vault id to edit.
      return <LoginRow login={entry} copy={copy} menu={menu} onFill={fillLogin && hasLoginFillValues(entry) ? () => fillLogin(entry) : undefined} fillKeys={fillKeys} savedFor={savedFor} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={edit && !isPendingItem(entry.item) ? () => edit(entry) : undefined} />;
    case 'card':
      return <CardRow card={entry} copy={copy} menu={menu} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={editCard && !isPendingItem(entry.item) ? () => editCard(entry) : undefined} />;
    case 'identity':
      return <IdentityRow identity={entry} copy={copy} menu={menu} onFill={fillIdentity && hasIdentityFillValues(entry) ? () => fillIdentity(entry.item, 'identity') : undefined} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={editIdentity && !isPendingItem(entry.item) ? () => editIdentity(entry) : undefined} />;
    case 'ssh':
      return <SshKeyRow sshKey={entry} copy={copy} menu={menu} pendingState={pendingState} onView={view && (() => view(entry))} onEdit={editSsh && !isPendingItem(entry.item) ? () => editSsh(entry) : undefined} />;
    case 'bookmark':
      return <BookmarkRow bookmark={entry} copy={copy} menu={menu} />;
  }
}

/** The kinds in the type menu's order; the vault lists them in the same
 *  order, each under its own heading (owner, 2026-11-11). */
export const KIND_ORDER: readonly CopyKind[] = ['login', 'card', 'identity', 'ssh', 'bookmark'];
export const TYPE_ICONS = { all: ListBullets, login: Key, card: CreditCard, identity: IdentificationCard, ssh: Terminal, bookmark: BookmarkSimple } as const;

/** The type menu's words for a kind, and the heading of its group. */
export function typeLabel(f: TypeFilter, t: (key: string) => string): string {
  return f === 'all'
    ? t('notes:vaultFilter.all')
    : f === 'login'
      ? t('notes:vaultFilter.logins')
      : f === 'card'
        ? t('notes:vaultFilter.cards')
        : f === 'identity'
          ? t('notes:vaultFilter.identities')
          : f === 'ssh'
            ? t('notes:vaultFilter.keys')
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

export function VaultSections({ vault, url, tabId, settleUntil = 0, query, typeFilter, menu, loginKeys, onView, onEdit, onEditCard, onEditIdentity, onEditSsh }: {
  vault: Vault;
  url: string;
  /** The tab the window was opened for; without it no row offers Fill. */
  tabId: number | null;
  /** Until when a fill click is ignored: the page behind the window just changed. */
  settleUntil?: number;
  query: string;
  typeFilter: TypeFilter;
  menu: OpenMenu;
  /** The browser's key for Copy login, for the hint under one match. */
  loginKeys?: string;
  /** Open read-only detail view on click of a login, card, identity, or SSH key row. */
  onView?: (entry: LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry) => void;
  /** Edit on each login, card, identity, or SSH key row. */
  onEdit?: (login: LoginCopyEntry) => void;
  onEditCard?: (card: CardCopyEntry) => void;
  onEditIdentity?: (identity: IdentityCopyEntry) => void;
  onEditSsh?: (ssh: SshKeyCopyEntry) => void;
}) {
  const { t } = useTranslation('extension');
  const notify = useNotify();
  // The login filled last comes first under For this site, the one the key
  // fills. Read once: a fill closes the window, so the order never changes
  // under the pointer.
  const [lastFill, setLastFill] = useState<LastFill>({});
  useEffect(() => void readLastFill().then(setLastFill), []);
  // All items draws 100 rows, and 100 more as the window nears the end:
  // the app's list reveal. Every item is already open in memory; the steps
  // only keep the popup fast to open with a large vault. The popup scrolls
  // its body (style.css), so the body's scroll drives it.
  const reveal = useProgressiveReveal();
  const total = useRef(0);
  const { onScroll, reset } = reveal;
  // Another type is another list: it starts at the top again.
  useEffect(() => reset(), [typeFilter, reset]);
  useEffect(() => {
    const el = document.body;
    const grow = () => onScroll(el, total.current);
    el.addEventListener('scroll', grow, { passive: true });
    return () => el.removeEventListener('scroll', grow);
  }, [onScroll]);

  const { clearClipboard } = useViewPrefs();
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
  useEffect(() => setPendingMismatch(null), [query, typeFilter, url]);

  // Login fill works immediately for matching/equivalent domains, and asks for
  // an explicit one-step confirmation for cross-domain logins on secure pages.
  // Identity fill works on any clippable secure page.
  const canFillTab = tabId != null && clippable(url);
  const sendFill = canFillTab
    ? async (item: string, kind: 'login' | 'identity' = 'login', allowDomainMismatch = false): Promise<void> => {
        if (Date.now() < settleUntil) return;
        const message: BackgroundMessage = allowDomainMismatch
          ? { type: 'fill', item, tabId, pageUrl: url, allowDomainMismatch: true }
          : { type: 'fill', item, tabId, pageUrl: url };
        const outcome = (await browser.runtime.sendMessage(message).catch(() => 'nothing')) as FillOutcome | null;
        // A full fill: the window goes, and the cursor is in the page's field.
        if (outcome === 'filled' || outcome === 'waiting') return window.close();
        if (outcome === 'locked') return void (await vault.lock());
        notify(fillNotice(outcome ?? 'nothing', t, kind));
      }
    : undefined;

  const site = /^https?:\/\//i.test(url) ? displayHost(url) : '';
  const entries = filterByType(vault.entries, typeFilter);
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
        return (
          <Fragment key={e.item}>
            <EntryRow
              entry={e}
              copy={copy}
              menu={menu}
              fillLogin={fillLogin}
              fillIdentity={sendFill ? (item, kind) => sendFill(item, kind, false) : undefined}
              fillKeys={showShortcut && tier >= SAME_SITE_TIER ? loginKeys : undefined}
              savedFor={savedFor}
              pendingState={vault.pendingStates?.[e.item]}
              view={onView}
              edit={onEdit}
              editCard={onEditCard}
              editIdentity={onEditIdentity}
              editSsh={onEditSsh}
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
    <Callout
      look="card"
      tone="info"
      title={t('vault.waitingForAppTitle', { count: waitingCount })}
      action={
        <>
          <Button icon={<ArrowSquareOut aria-hidden="true" />} onClick={() => openUrl(APP_URL)}>
            {t('manifest.commandOpen')}
          </Button>
          <Button icon={<ArrowCounterClockwise aria-hidden="true" />} disabled={vault.pulling} onClick={() => vault.refresh()}>
            {t('common:updateToast.refresh')}
          </Button>
        </>
      }
    >
      {t('vault.waitingForAppBody')}
    </Callout>
  );

  if (query.trim()) {
    const found = searchEntries(entries, query, 50, url);
    return (
      <div className="px-3 pb-3 space-y-2">
        {notSaved}
        {waitingNotice}
        <Section icon={ListBullets} title={t('settingsSearch:resultCount', { count: found.length })}>
          {found.length ? rows(found, 'search') : <p className={SETTINGS_HELP}>{t('logins.noMatch')}</p>}
        </Section>
        {checking}
      </div>
    );
  }

  // The key's order (match.ts): the strongest match, then the one filled
  // last; the sort by kind is stable, so it keeps that order within a kind.
  const here = url ? forSite(entries, url, lastFill).sort(byKind) : [];
  const keyLogins = here.filter((e) => e.kind === 'login' && loginMatchTier(e, url) >= SAME_SITE_TIER).length;
  const cards = typeFilter === 'all' && here.length === 0 ? entries.filter((e) => e.kind === 'card').sort(byName).slice(0, 10) : [];
  const pinned = entries.filter((e) => e.pinned).sort(byKindThenName);
  const all = entries.sort(byKindThenName);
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
  const showHere = !!site && typeFilter !== 'card' && typeFilter !== 'identity' && typeFilter !== 'ssh';
  return (
    <div className="px-3 pb-3 space-y-2">
      {notSaved}
      {waitingNotice}
      {showHere && (
        <Section icon={GlobeSimple} title={t('logins.forSite', { site })}>
          {here.length ? rows(here, 'here', true)
            : cards.length ? <><p className={SETTINGS_HELP}>{t('vault.cardsHere')}</p>{rows(cards, 'cards')}</>
            : <p className={SETTINGS_HELP}>{typeFilter === 'bookmark' ? t('vault.noBookmarkHere') : t('logins.none')}</p>}
          {/* One login of the site itself: the key fills it, or copies it.
              Two or more: it fills the top row, and a second press the next
              (fillRun.ts). A login saved for an equivalent domain is not the
              key's: it fills from its row, which names its site. */}
          {loginKeys && keyLogins > 0 && (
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
        <Section icon={ListBullets} title={t('vault.all')} count={0}>
          <p className={SETTINGS_HELP}>{t('vault.noneAtAll')}</p>
        </Section>
      ) : (
        groups.map((g) => (
          <Section key={g.kind} icon={TYPE_ICONS[g.kind]} title={typeLabel(g.kind, t)} count={g.count}>
            {rows(g.shown, `all-${g.kind}`)}
          </Section>
        ))
      )}
      {checking}
    </div>
  );
}
