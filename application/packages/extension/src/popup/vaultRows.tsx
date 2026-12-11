import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { generateTotpCode, parseTotpInput, totpSecondsRemaining } from '@notes/shared';
import type { BookmarkCopyEntry, CardCopyEntry, CopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import { identityAddressText, identityFullName, identitySubtitle } from '@web/identityBody';
import { ArrowSquareOut, Check, Copy, CreditCard, DotsThreeOutlineVertical, Envelope, Fingerprint, GlobeSimple, IdentificationCard, Key, LinkSimple, MapPin, NotePencil, PencilSimple, PushPin, Terminal, Textbox, User } from '@web/icons';
import { HoverLabel } from '@web/HoverLabel';
import { IconButton } from '@web/ui/Button';
import { Badge } from '@web/ui/feedback';
import { groupTotpCode } from '@web/TotpRing';
import type { ContextMenuItem } from '@web/ContextMenu';
import { toLocalIso } from '@web/localDate';
import { cardExpiryDayFromParts, vaultExpiryStatus } from '@web/vaultExpiry';
import { VaultExpiryBadge } from '@web/VaultExpiryBadge';
import { shortcutUrl } from '../logins';
import { isPendingItem, type PendingSyncState } from '../pending';
import { displayHost } from '../favicon';
import { openUrl, Tile, type OpenMenu } from './vaultShared';
import { TOTP_RED_S, TotpBar, useSecondTick } from '../../entrypoints/popup/TotpBar';
import { useViewPrefs } from '../../entrypoints/popup/SettingsView';

export type Copy = (value: string, done: string, secret?: boolean) => Promise<boolean>;

/** The row menu (More options and right-click) is hidden for now, since it
 *  may not be useful. True brings both back. */
const ROW_MENU = false;

/** The row's right-click: the item in the app, its shortcut, its site. */
function rowMenu(entry: CopyEntry, t: (k: string) => string, copy: Copy, code?: string | null): ContextMenuItem[] {
  // The site has its own button on the row, so the menu does not repeat it.
  const items: ContextMenuItem[] = [
    ...(code ? [{ label: t('logins.copyCode'), icon: <Copy />, onSelect: () => void copy(code, t('logins.codeCopied')) }] : []),
    { label: t('vault.copyShortcut'), icon: <LinkSimple />, onSelect: () => void copy(shortcutUrl(entry.item), t('vault.shortcutCopied'), false) },
    { label: t('vault.openInApp'), icon: <ArrowSquareOut />, onSelect: () => openUrl(shortcutUrl(entry.item)) },
  ];
  if (entry.kind === 'bookmark' && entry.note) items.push({ label: t('editor:noteLink.open'), icon: <NotePencil />, onSelect: () => openUrl(shortcutUrl(entry.note!)) });
  return items;
}

/** The site a row opens: a login's first web address, a bookmark's page.
 *  Only an http or https address: a bookmark's is any text. */
function siteOf(entry: CopyEntry): string | undefined {
  const web = (u: string) => /^https?:\/\//i.test(u);
  return entry.kind === 'login' ? entry.urls.find(web) : entry.kind === 'bookmark' && web(entry.url) ? entry.url : undefined;
}

const ROW_ICON_BTN = '!h-7 !w-7';

/** A copy tool on a row: omitted when empty; the glyph turns into a check for two seconds. */
function CopyTool({ label, done, value, copy, children }: { label: string; done: string; value: string; copy: Copy; children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  if (!value) return null;
  return (
    <IconButton label={label} className={`${ROW_ICON_BTN}${copied ? ' text-success hover:text-success' : ''}`} onClick={() => void copy(value, done).then((ok) => setCopied(ok))}>
      {copied ? <Check aria-hidden="true" className="pn-pop" /> : children}
    </IconButton>
  );
}

/** Fill on a row of this site: revealed on row hover or keyboard focus so
 *  item titles keep full horizontal breathing room at rest. */
function FillTool({ onFill, keys }: { onFill: () => Promise<void>; keys?: string }) {
  const { t } = useTranslation('extension');
  const [busy, setBusy] = useState(false);
  return (
    <span className="hidden group-hover/row:inline-flex group-focus-within/row:inline-flex">
      <IconButton
        label={t('logins.fill')}
        keys={keys}
        tone="accent"
        disabled={busy}
        className={ROW_ICON_BTN}
        onClick={() => {
          setBusy(true);
          void onFill().finally(() => setBusy(false));
        }}
      >
        <Textbox aria-hidden="true" />
      </IconButton>
    </span>
  );
}

// A row is a grid of three columns: the tile, the words, the tools. A login
// adds a second line under them: its site under the username, and the 2FA
// block under the tools, as wide as the tools or as its own one line,
// whichever is wider; the words give way.
function Row({ entry, tile, title, titleEnd, meta, tools, sub, side, copy, menu, code, pendingState, onOpen }: {
  entry: CopyEntry;
  tile: ReactNode;
  title: string;
  /** After the title: a login's passkey mark. */
  titleEnd?: ReactNode;
  meta: string;
  tools: ReactNode;
  /** A second line under the words: a login's site. */
  sub?: ReactNode;
  /** Under the tools: a login's 2FA block. */
  side?: ReactNode;
  copy: Copy;
  menu: OpenMenu;
  /** A 2FA code the row does not show: its menu copies it. */
  code?: string | null;
  /** Sync status when this row carries a local pending add or edit overlay. */
  pendingState?: PendingSyncState;
  /** Open the read-only detail view for this vault item. */
  onOpen?: () => void;
}) {
  const { t } = useTranslation('extension');
  const site = siteOf(entry);
  const items = () => rowMenu(entry, t, copy, code);
  const expiryDay = entry.kind === 'card'
    ? cardExpiryDayFromParts(entry.expMonth, entry.expYear)
    : entry.kind === 'login' || entry.kind === 'ssh' || entry.kind === 'identity'
      ? (entry.expires ?? null)
      : null;
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;
  const showExpiry = expiryStatus !== null && expiryStatus.state !== 'future';
  const effectivePending: PendingSyncState | undefined = pendingState ?? (isPendingItem(entry.item) ? 'saving' : undefined);
  const words = (
    <>
      <div className={`flex items-center gap-1 min-w-0 text-body font-medium text-pn ${onOpen ? 'group-hover:text-accent-strong transition-colors' : ''}`} dir="auto">
        {entry.pinned && <PushPin aria-hidden="true" className="shrink-0 text-pn-muted" weight="fill" />}
        <span className="truncate">{title}</span>
        {titleEnd && <span className="shrink-0 inline-flex items-center">{titleEnd}</span>}
        {showExpiry && (
          <span className="shrink-0 inline-flex items-center"><VaultExpiryBadge status={expiryStatus} /></span>
        )}
        {effectivePending && (
          <span className="shrink-0 inline-flex items-center">
            <Badge tone="info">{effectivePending === 'waiting' ? t('vault.waitingForApp') : t('common:state.saving')}</Badge>
          </span>
        )}
      </div>
      <div className="text-meta text-pn-muted truncate" dir="auto">{meta}</div>
    </>
  );
  return (
    <li className="group/row grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 rounded-lg border border-divider bg-surface-2 px-2.5 py-2 shadow-xs transition-colors hover:border-accent/40" onContextMenu={ROW_MENU ? (e) => { e.preventDefault(); menu(e, items()); } : undefined}>
      {/* The icon opens the site when there is one, or the item view otherwise. */}
      {site ? (
        <button type="button" tabIndex={-1} aria-label={t('logins.openSite')} onClick={() => openUrl(site)} className="shrink-0 rounded-md cursor-pointer hover:opacity-80">
          {tile}
        </button>
      ) : onOpen ? (
        <button type="button" tabIndex={-1} onClick={onOpen} className="shrink-0 rounded-md cursor-pointer hover:opacity-80">
          {tile}
        </button>
      ) : tile}
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="group min-w-0 text-start cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-accent"
        >
          {words}
        </button>
      ) : (
        <div className="min-w-0">{words}</div>
      )}
      <div className="flex items-center justify-end gap-0.5">
        {tools}
        {site && (
          <IconButton label={t('logins.openSite')} className={ROW_ICON_BTN} onClick={() => openUrl(site)}>
            <ArrowSquareOut aria-hidden="true" />
          </IconButton>
        )}
        {ROW_MENU && (
          <IconButton
            label={t('vault.moreOptions')}
            aria-haspopup="menu"
            className={ROW_ICON_BTN}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              menu({ clientX: r.left, clientY: r.bottom + 4 }, items());
            }}
          >
            <DotsThreeOutlineVertical aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {(sub || side) && (
        <>
          <div className="col-start-2 min-w-0 self-start">{sub}</div>
          <div className="col-start-3 min-w-0 self-start">{side}</div>
        </>
      )}
    </li>
  );
}

function loginDisplayUser(login: LoginCopyEntry): string {
  if (login.username) return login.username;
  for (const pk of login.passkeys ?? []) {
    if (pk.userName) return pk.userName;
    if (pk.displayName) return pk.displayName;
  }
  return '';
}

export function LoginRow({ login, copy, menu, onFill, fillKeys, savedFor, pendingState, onView, onEdit }: { login: LoginCopyEntry; copy: Copy; menu: OpenMenu; onFill?: () => Promise<void>; fillKeys?: string; savedFor?: string; pendingState?: PendingSyncState; onView?: () => void; onEdit?: () => void }) {
  const { t } = useTranslation('extension');
  const { showTotp, totpBar } = useViewPrefs();
  const totp = login.totp ? parseTotpInput(login.totp) : null;
  const now = useSecondTick(!!totp);
  const code = totp ? generateTotpCode(totp, now) : null;
  const left = totp ? totpSecondsRemaining(totp.period, now) : 0;
  const site = login.urls[0] ? displayHost(login.urls[0]) : '';
  const user = loginDisplayUser(login);
  // A login that matches this page only through an equivalent domain says
  // which site it was saved for, on the line under the username.
  const saved = savedFor ? t('logins.savedFor', { site: savedFor }) : '';
  const twoFa = !!totp && showTotp;
  const under = user ? saved || (site && twoFa ? site : '') : '';
  return (
    <Row
      entry={login}
      pendingState={pendingState}
      onOpen={onView}
      tile={<Tile url={login.urls[0]} letter={login.name || user} glyph={login.urls[0] ? undefined : <GlobeSimple />} />}
      title={login.name || user}
      titleEnd={login.passkeys?.length ? (
        <HoverLabel label={t('notes:vaultPasskey.hasPasskey')} inline>
          <Fingerprint aria-label={t('notes:vaultPasskey.hasPasskey')} className="text-pn-muted" />
        </HoverLabel>
      ) : undefined}
      // The username (or passkey account name); the site on the line under it
      // only beside a 2FA block, where it fills the line's empty start (alone
      // it looks orphaned), or as "Saved for" when the
      // login matches this page only through an equivalent domain.
      meta={user || saved || site}
      sub={under ? (
        <div className={twoFa ? 'flex h-8 items-center text-meta text-pn-muted' : 'text-meta text-pn-muted'} dir="auto">
          <span className="block truncate">{under}</span>
        </div>
      ) : undefined}
      copy={copy}
      menu={menu}
      code={showTotp ? null : code}
      tools={
        <>
          {onFill && <FillTool onFill={onFill} keys={fillKeys} />}
          {/* Edit beside the tools; the row menu stays off (owner, 2026-11-12; passkeys.md section 6). */}
          {onEdit && (
            <IconButton label={t('common:actions.edit')} className={ROW_ICON_BTN} onClick={onEdit}>
              <PencilSimple aria-hidden="true" />
            </IconButton>
          )}
          {user && <CopyTool label={t('auth:loginForm.copyUsername')} done={t('logins.usernameCopied')} value={user} copy={copy}><User aria-hidden="true" /></CopyTool>}
          {login.password && <CopyTool label={t('auth:loginForm.copyPassword')} done={t('logins.passwordCopied')} value={login.password} copy={copy}><Key aria-hidden="true" /></CopyTool>}
        </>
      }
      // The 2FA block under the tools: a "2FA" tag so the number says what
      // it is, the code on one line, and Copy under the open button. Under
      // it a 2px bar drains over the code's period, red in the last 5
      // seconds.
      side={totp && showTotp && code ? (
        <div>
          <div className="flex h-8 items-center gap-2 whitespace-nowrap text-small">
            <Badge tone="info">{t('security:modal.tabTwoFactor')}</Badge>
            {/* The code takes the room between the tag and Copy and sits
                in its middle, however wide the tools make the block. */}
            <span className={`flex-1 text-center font-mono font-medium tabular-nums ${left <= TOTP_RED_S ? 'text-danger' : 'text-pn'}`} dir="ltr">{groupTotpCode(code)}</span>
            <span>
              <CopyTool label={t('logins.copyCode')} done={t('logins.codeCopied')} value={code} copy={copy}><Copy aria-hidden="true" /></CopyTool>
            </span>
          </div>
          {code && totpBar && <TotpBar period={totp.period} now={now} className="mt-0.5" />}
        </div>
      ) : undefined}
    />
  );
}

export function CardRow({ card, copy, menu, pendingState, onView, onEdit }: { card: CardCopyEntry; copy: Copy; menu: OpenMenu; pendingState?: PendingSyncState; onView?: () => void; onEdit?: () => void }) {
  const { t } = useTranslation('extension');
  const last4 = card.number.replace(/\D/g, '').slice(-4);
  const expiry = card.expMonth && card.expYear ? `${card.expMonth}/${card.expYear.slice(-2)}` : '';
  return (
    <Row
      entry={card}
      pendingState={pendingState}
      onOpen={onView}
      tile={<Tile letter={card.name} glyph={<CreditCard />} />}
      title={card.name || card.holder}
      meta={[card.network, last4 ? `•••• ${last4}` : '', expiry].filter(Boolean).join(' · ')}
      copy={copy}
      menu={menu}
      tools={
        <>
          {onEdit && (
            <IconButton label={t('common:actions.edit')} className={ROW_ICON_BTN} onClick={onEdit}>
              <PencilSimple aria-hidden="true" />
            </IconButton>
          )}
          {card.number && <CopyTool label={t('common:cardForm.copyCardNumber')} done={t('vault.numberCopied')} value={card.number} copy={copy}><CreditCard aria-hidden="true" /></CopyTool>}
          {expiry && <CopyTool label={t('vault.copyExpiry')} done={t('vault.expiryCopied')} value={expiry} copy={copy}><Copy aria-hidden="true" /></CopyTool>}
          {card.cvv && <CopyTool label={t('vault.copyCvv')} done={t('vault.cvvCopied')} value={card.cvv} copy={copy}><Key aria-hidden="true" /></CopyTool>}
        </>
      }
    />
  );
}

export function IdentityRow({ identity, copy, menu, onFill, pendingState, onView, onEdit }: { identity: IdentityCopyEntry; copy: Copy; menu: OpenMenu; onFill?: () => Promise<void>; pendingState?: PendingSyncState; onView?: () => void; onEdit?: () => void }) {
  const { t } = useTranslation('extension');
  const fullName = identityFullName(identity);
  const address = identityAddressText(identity);
  const title = identity.name || fullName || identity.company || identity.email || t('shell:vaultItem.untitledIdentity');
  const meta = identitySubtitle(identity, title);
  return (
    <Row
      entry={identity}
      pendingState={pendingState}
      onOpen={onView}
      tile={<Tile letter={title} glyph={<IdentificationCard />} />}
      title={title}
      meta={meta}
      copy={copy}
      menu={menu}
      tools={
        <>
          {onFill && <FillTool onFill={onFill} />}
          {onEdit && (
            <IconButton label={t('common:actions.edit')} className={ROW_ICON_BTN} onClick={onEdit}>
              <PencilSimple aria-hidden="true" />
            </IconButton>
          )}
          {identity.email && <CopyTool label={t('shell:contacts.groupEmail')} done={t('vault.emailCopied')} value={identity.email} copy={(v, d) => copy(v, d, false)}><Envelope aria-hidden="true" /></CopyTool>}
          {address && <CopyTool label={t('common:identityForm.copyFullAddress')} done={t('vault.addressCopied')} value={address} copy={(v, d) => copy(v, d, false)}><MapPin aria-hidden="true" /></CopyTool>}
        </>
      }
    />
  );
}

export function SshKeyRow({ sshKey, copy, menu, pendingState, onView, onEdit }: { sshKey: SshKeyCopyEntry; copy: Copy; menu: OpenMenu; pendingState?: PendingSyncState; onView?: () => void; onEdit?: () => void }) {
  const { t } = useTranslation('extension');
  const showLabel = sshKey.label && sshKey.label !== sshKey.name ? sshKey.label : '';
  return (
    <Row
      entry={sshKey}
      pendingState={pendingState}
      onOpen={onView}
      tile={<Tile letter={sshKey.name} glyph={<Terminal />} />}
      title={sshKey.name}
      meta={[sshKey.host, showLabel, sshKey.keyType, sshKey.fingerprint].filter(Boolean).join(' · ')}
      copy={copy}
      menu={menu}
      tools={
        <>
          {onEdit && (
            <IconButton label={t('common:actions.edit')} className={ROW_ICON_BTN} onClick={onEdit}>
              <PencilSimple aria-hidden="true" />
            </IconButton>
          )}
          {sshKey.publicKey && <CopyTool label={t('common:sshKeyForm.copyPublicKey')} done={t('vault.publicKeyCopied')} value={sshKey.publicKey} copy={copy}><Copy aria-hidden="true" /></CopyTool>}
        </>
      }
    />
  );
}

export function BookmarkRow({ bookmark, copy, menu }: { bookmark: BookmarkCopyEntry; copy: Copy; menu: OpenMenu }) {
  const { t } = useTranslation('extension');
  return (
    <Row
      entry={bookmark}
      tile={<Tile url={bookmark.url} letter={bookmark.name || displayHost(bookmark.url)} />}
      title={bookmark.name || displayHost(bookmark.url)}
      meta={[displayHost(bookmark.url), bookmark.savedAt ? new Date(bookmark.savedAt).toLocaleDateString() : ''].filter(Boolean).join(' · ')}
      copy={copy}
      menu={menu}
      tools={
        <>
          {bookmark.note && (
            <IconButton label={t('editor:noteLink.open')} className={ROW_ICON_BTN} onClick={() => openUrl(shortcutUrl(bookmark.note!))}>
              <NotePencil aria-hidden="true" />
            </IconButton>
          )}
        </>
      }
    />
  );
}
