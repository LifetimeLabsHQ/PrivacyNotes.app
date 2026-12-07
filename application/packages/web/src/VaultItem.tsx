import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePersonaLinks } from './personaLinksContext';
import { PersonaAvatarLazy as PersonaAvatar } from './PersonaAvatarLazy';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { LoginForm, parseLoginBody } from './LoginForm';
import { LoginPersona } from './LoginPersona';
import { CardForm, parseCardBody, detectCardNetwork } from './CardForm';
import { SshKeyForm, parseSshKeyBody } from './SshKeyForm';
import { identityAddressText, identityFullName, parseIdentityBody } from './identityBody';
import { parseWifiBody } from './wifiBody';
import { activeLocale } from './i18n';
import { proUnlocked } from './demo';
import { derivePersonaTitle, parsePersonaBody, personaAddressText } from './personaBody';
import { VAULT_EMPTY_BODIES } from './notesViewUtils';
import { faviconUrl, domainFromUrlString } from './favicon';
import { prefetchFavicon } from './faviconQueue';
import { HoverLabel } from './HoverLabel';
import { exemptOpts } from './i18nExempt';
import { Copy, Check, Download, ArrowSquareOut, X, Key, CreditCard, Fingerprint, Lock, Globe, User, Calendar, MapPin, Tag, Shield, BellSimple, Terminal, IdentificationCard, TextAa, WifiHigh, UserCircleDashed } from './icons';
import { openExternal } from './openExternal';
import { DETAIL_COLUMN, DetailAction, DetailCopyAction, DetailHero, DetailLink, DetailNotes, DetailRow, DetailTile } from './detailPane';
import { Button, ButtonRow, Kbd } from './ui';
import { useCopyToClipboard, type CopyFn } from './clipboard';
import { useFavicons } from './theme';
import { parseTotpInput, generateTotpCode, totpSecondsRemaining } from '@notes/shared';
import { MASKED_SECRET, PasswordText } from './PasswordText';
import { cardExtrasOf, hasLoginExtras, identityExtrasOf, loginExtrasOf, sshExtrasOf, wifiExtrasOf, webHref, withCardExtras, withIdentityExtras, withLoginExtras, withSshExtras, withWifiExtras, type LoginExtras, withPersonaExtras, personaExtrasOf } from './loginExtras';
import { sshKeyFingerprint } from './sshKeyBody';
import type { UpgradeTrigger } from './UpgradeModal';
import { mergeVaultDraft } from './vaultBody';
import { saveFailureText } from './saveFile';
import { TotpRing, groupTotpCode } from './TotpRing';
import { CustomFieldRow, RevealAction } from './CustomFields';
import { LargeSecretModal } from './LargeSecretModal';
import { ConfirmModal } from './ConfirmModal';
import { setVaultLeaveGuard } from './editorMergeGuard';
import { APP_KEYS, KEY_OS, matchesKey } from './shortcutMatch';
import { singleKeysOn, useSingleKeys } from './singleKeys';
import { hasOpenOverlay } from './useEscapeToClose';
import { isImeComposing } from './imeComposing';
import { useIsTouchDevice } from './useIsMobile';
import { formatDay, formatInstant, toLocalIso, useDateFormatKey } from './intlFormat';
import { VaultExpiryBadge } from './VaultExpiryBadge';
import { vaultAlertLeadLabel } from './VaultExpiryFields';
import {
  cardExpiryDay,
  effectiveVaultAlerts,
  storedVaultExpiryDay,
  vaultExpiryAlertsOf,
  vaultExpiryDay,
  vaultExpiryStatus,
  withVaultExpiry,
  type VaultDayAlert,
} from './vaultExpiry';

// Own chunk: it brings the editor's file chip, which only an item's Files section needs.
const VaultFiles = lazy(() => import('./VaultFiles'));
const IdentityForm = lazy(() => import('./vaultPeopleForms').then((m) => ({ default: m.IdentityForm })));
const IdentityViewBody = lazy(() => import('./vaultPeopleForms').then((m) => ({ default: m.IdentityViewBody })));
// Spec: docs/contrib/personas.md (section 8)
const PersonaForm = lazy(() => import('./vaultPeopleForms').then((m) => ({ default: m.PersonaForm })));
const PersonaViewBody = lazy(() => import('./vaultPeopleForms').then((m) => ({ default: m.PersonaViewBody })));
const WifiForm = lazy(() => import('./WifiForm').then((m) => ({ default: m.WifiForm })));
const WifiViewBody = lazy(() => import('./WifiForm').then((m) => ({ default: m.WifiViewBody })));


const IconX = () => <X />;
const IconSave = () => <Check />;

/* ────────────────────────────────────────────────────────────────
 * Favicon image with concurrency-throttled loading + IndexedDB cache.
 *
 * Uses IntersectionObserver to detect visibility, then calls
 * prefetchFavicon which checks IndexedDB first (instant, offline-
 * capable), falls back to a queued network fetch (max 5 concurrent),
 * and stores the result in IndexedDB for future sessions.
 *
 * Spec: docs/internal/backlog.md (#69 - client concurrency cap + IDB cache)
 * ──────────────────────────────────────────────────────────────── */
function Favicon({ domain, size = 20, onMissing }: { domain: string; size?: number; onMissing?: (missing: boolean) => void }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const favicons = useFavicons();
  const url = domain && favicons ? faviconUrl(domain) : '';

  useEffect(() => {
    setSrc('');
    setFailed(false);
    if (!url) return;

    const el = containerRef.current;
    if (!el) return;

    let cancelled = false;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting || cancelled) return;
        observer.disconnect();
        prefetchFavicon(url).then(blobUrl => {
          if (cancelled) return;
          if (blobUrl) setSrc(blobUrl);
          else setFailed(true);
        });
      },
      { rootMargin: '200px' },
    );

    observer.observe(el);
    return () => { cancelled = true; observer.disconnect(); };
  }, [url]);

  // Tell a chip that wraps this box when there is no icon to show (no
  // domain, favicons off, a failed fetch, the demo's offline mode), so it can
  // draw its own themed placeholder instead of the grey globe on a light tile.
  const missing = !url || failed;
  useEffect(() => {
    onMissing?.(missing);
  }, [missing, onMissing]);

  // ONE box in every state - icon, still loading, globe fallback - and the
  // observed element is that box, so the ref NEVER detaches. The <img> used
  // to replace the ref'd span outright, which made React null the ref: after
  // that, a domain change (editing a bookmark's URL) found no element to
  // observe, started no fetch, and the surface kept the old icon until it
  // happened to remount. That is why switching pillars "fixed" it.
  return (
    <span
      ref={containerRef}
      // theme-ok: a light tile keeps dark favicons readable in every theme
      className="inline-flex items-center justify-center rounded bg-[#f0efec] text-neutral-500 overflow-hidden"
      style={{ width: size, height: size }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          style={{ width: size, height: size }}
          onError={() => setFailed(true)}
        />
      ) : !url || failed ? (
        <Globe size={size} />
      ) : null}
    </span>
  );
}

/** The login's tile in its detail view: the site icon on the light tile, or,
 *  while there is none, a lock on the themed tile the card and SSH key views
 *  use, as the list row does. The Favicon stays mounted (hidden) so it can
 *  still load and report back. */
function LoginTile({ domain }: { domain: string }) {
  const [missing, setMissing] = useState(false);
  const onMissing = useCallback((m: boolean) => setMissing(m), []);
  return (
    <DetailTile light={!missing}>
      <span className={missing ? 'hidden' : 'contents'}>
        <Favicon domain={domain} size={32} onMissing={onMissing} />
      </span>
      {missing && <Key size={24} />}
    </DetailTile>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Type badge - small colored pill showing the vault item type
 * ──────────────────────────────────────────────────────────────── */
function TypeBadge({ type }: { type: 'login' | 'card' | 'ssh-key' | 'identity' | 'wifi' | 'persona' }) {
  const { t } = useTranslation('shell');
  const cfg = {
    login: { label: t('vaultItem.badgeLogin'), bg: 'bg-accent/10', text: 'text-accent-strong', icon: (
      <Key size={10} />
    )},
    card: { label: t('vaultItem.badgeCard'), bg: 'bg-warning/15', text: 'text-warning', icon: (
      <CreditCard size={10} />
    )},
    identity: { label: t('vaultItem.badgeIdentity'), bg: 'bg-success/15', text: 'text-success', icon: (
      <IdentificationCard size={10} />
    )},
    // theme-ok: each kind badge keeps its own fixed color
    persona: { label: t('vaultItem.badgePersona'), bg: 'bg-violet-100 dark:bg-violet-900/40', text: 'text-violet-700 dark:text-violet-300', icon: (
      <UserCircleDashed size={10} />
    )},
    // theme-ok: each kind badge keeps its own fixed color
    'ssh-key': { label: t('vaultItem.badgeSshKey', exemptOpts('shell:vaultItem.badgeSshKey')), bg: 'bg-neutral-900 dark:bg-neutral-800', text: 'text-white', icon: (
      <Terminal size={10} />
    )},
    wifi: { label: t('vaultItem.badgeWifi'), bg: 'bg-accent/10', text: 'text-accent-strong', icon: (
      <WifiHigh size={10} />
    )},
  }[type];

  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-meta font-medium ${cfg.bg} ${cfg.text}`}>
      {cfg.icon}
      {cfg.label}
    </span>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * Hold Option (macOS) or Ctrl (Windows/Linux) while viewing a Vault item to
 * temporarily peek at masked secrets (#1057). Re-hides on key release, blur,
 * tab switch, or if another key is pressed alongside it.
 */
function useHoldPeek(enabled: boolean): boolean {
  const [peeking, setPeeking] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setPeeking(false);
      return;
    }
    const peekKey = KEY_OS === 'mac' ? 'Alt' : 'Control';
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e) || hasOpenOverlay() || isEditableTarget(e.target)) {
        setPeeking(false);
        return;
      }
      if (e.key === peekKey) {
        const otherMod = e.metaKey || e.shiftKey || (KEY_OS === 'mac' ? e.ctrlKey : e.altKey);
        if (!otherMod) setPeeking(true);
      } else {
        // Another key pressed (e.g. Ctrl+C, Option+Click): cancel peek.
        setPeeking(false);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === peekKey) setPeeking(false);
    };
    const clear = () => setPeeking(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [enabled]);

  return peeking;
}

/** Key cap label for the hold-to-peek modifier on this OS. */
const PEEK_KEY_CAP = KEY_OS === 'mac' ? '⌥' : 'Ctrl';

/**
 * Single-key shortcuts while viewing a read-only Vault item (#1056, #1057).
 * Uses `matchesKey` + `APP_KEYS` and honors `singleKeysOn()`.
 */
function useVaultViewShortcuts(enabled: boolean, actions: {
  copyUser?: () => void;
  copySecret?: () => void;
  copyCode?: () => void;
  copyUrl?: () => void;
  openUrl?: () => void;
  toggleReveal?: () => void;
  largeView?: () => void;
  edit?: () => void;
}) {
  const ref = useRef(actions);
  ref.current = actions;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e) || !singleKeysOn() || hasOpenOverlay() || isEditableTarget(e.target)) return;
      const a = ref.current;
      let fn: (() => void) | undefined;
      if (matchesKey(e, APP_KEYS.vaultCopyUser)) fn = a.copyUser;
      else if (matchesKey(e, APP_KEYS.vaultCopySecret)) fn = a.copySecret;
      else if (matchesKey(e, APP_KEYS.vaultCopyCode)) fn = a.copyCode;
      else if (matchesKey(e, APP_KEYS.vaultCopyUrl)) fn = a.copyUrl;
      else if (matchesKey(e, APP_KEYS.vaultOpenUrl)) fn = a.openUrl;
      else if (matchesKey(e, APP_KEYS.vaultReveal)) fn = a.toggleReveal;
      else if (matchesKey(e, APP_KEYS.vaultLargeView)) fn = a.largeView;
      else if (matchesKey(e, APP_KEYS.vaultEdit)) fn = a.edit;
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}

/* ────────────────────────────────────────────────────────────────
 * TOTP code row - shown under the password field for a login that
 * has an authenticator key set. Free on every tier (owner 2026-12-05).
 * ──────────────────────────────────────────────────────────────── */
function TotpField({ raw, copy, copied, showKeyHints }: {
  raw: string;
  copy: CopyFn;
  copied: string | null;
  showKeyHints?: boolean;
}) {
  const { t } = useTranslation('shell');
  const params = useMemo(() => parseTotpInput(raw), [raw]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!params) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [params]);

  if (!params) {
    return (
      <DetailRow label={t('security:mfaPrompt.codeLabel')} icon={<Shield />}>
        <span className="text-pn-muted italic">{t('vaultItem.totpInvalid')}</span>
      </DetailRow>
    );
  }

  const code = generateTotpCode(params, now);
  const secondsLeft = totpSecondsRemaining(params.period, now);

  return (
    <DetailRow
      label={t('security:mfaPrompt.codeLabel')}
      icon={<Shield />}
      actions={<DetailCopyAction value={code} id="totpCode" copied={copied} onCopy={copy} secret label={copied === 'totpCode' ? t('vaultItem.copied') : t('vaultItem.copyCode')} keys={showKeyHints ? 'C' : undefined} />}
    >
      <span className="inline-flex items-center gap-2">
        <span dir="ltr" className="font-mono tracking-wider tabular-nums" /* rtl-ok: generated digits, must not reorder */>
          {groupTotpCode(code)}
        </span>
        <TotpRing secondsLeft={secondsLeft} period={params.period} danger={secondsLeft <= 5} />
      </span>
    </DetailRow>
  );
}

/** The copy cell's hover label: "Copied" while this row is the copied one. */
function useCopyTip(copied: string | null) {
  const { t } = useTranslation('shell');
  return (id: string) => (copied === id ? t('vaultItem.copied') : t('vaultItem.copyField', { label: id }));
}

/** An additional website: a link when it is a web address, plain text
 *  otherwise (an app scheme such as `androidapp://`). */
function ExtraUrlRow({ url, id, copy, copied }: {
  url: string;
  id: string;
  copy: CopyFn;
  copied: string | null;
}) {
  const { t } = useTranslation('shell');
  const copyTip = useCopyTip(copied);
  const href = webHref(url);
  const tip = copied === id ? copyTip(id) : copyTip('url');
  return (
    <DetailRow
      label={t('vaultItem.fieldUrl')}
      icon={<Globe />}
      actions={
        <>
          {href && <DetailAction label={t('shell:contacts.open')} onClick={() => openExternal(href, { browser: true })}><ArrowSquareOut /></DetailAction>}
          <DetailCopyAction value={url} id={id} copied={copied} onCopy={copy} label={tip} />
        </>
      }
    >
      {href ? (
        <DetailLink href={href}>{domainFromUrlString(url) || url}</DetailLink>
      ) : (
        <span dir="ltr" className="font-mono text-small break-all" /* rtl-ok: an address, never reordered */>{url}</span>
      )}
    </DetailRow>
  );
}

/** Subtle reminder pill shown inside an item's Expires row when a reminder is active. */
function ExpiryAlertNote({ note, defaultVaultAlert }: { note: LocalNote; defaultVaultAlert: VaultDayAlert | null }) {
  const { t } = useTranslation('shell');
  const alerts = effectiveVaultAlerts(note, defaultVaultAlert);
  if (!alerts.length) return null;
  return (
    <span className="inline-flex items-center gap-1 text-meta text-pn-muted">
      <BellSimple aria-hidden="true" />
      {vaultAlertLeadLabel(alerts[0]!.days, t)}
    </span>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Login view mode
 * ──────────────────────────────────────────────────────────────── */
function LoginViewMode({ note, onEdit, onQuickSave, locked, copy, copied, defaultVaultAlert, files, peek, peekKeys, showKeyHints, onLargeView, personaChipSlot }: {
  note: LocalNote;
  onEdit: () => void;
  /** Immediate body save for tag-row persona linking in view mode. */
  onQuickSave: (id: string, body: string) => void;
  locked: boolean;
  /** The item's Files section, drawn last. */
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
  personaChipSlot?: HTMLElement | null;
}) {
  const { t } = useTranslation('shell');
  const personaLinks = usePersonaLinks();
  const linkedPersona = personaLinks?.index.personaOf(note) ?? null;
  const data = parseLoginBody(note.body);
  const extras = loginExtrasOf(note.trackers);
  const [showPassword, setShowPassword] = useState(false);
  const passwordVisible = showPassword || peek;
  const domain = domainFromUrlString(data.url);
  const fullUrl = data.url.trim() && !/^https?:\/\//i.test(data.url.trim())
    ? 'https://' + data.url.trim()
    : data.url.trim();
  const copyTip = useCopyTip(copied);
  const expiryDay = vaultExpiryDay(note);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;
  const totpParams = useMemo(() => (data.totp.trim() ? parseTotpInput(data.totp) : null), [data.totp]);

  useVaultViewShortcuts(true, {
    copyUser: data.username ? () => copy(data.username, 'username') : undefined,
    copySecret: data.password ? () => copy(data.password, 'password', { secret: true }) : undefined,
    copyCode: totpParams ? () => copy(generateTotpCode(totpParams, Date.now()), 'totpCode', { secret: true }) : undefined,
    copyUrl: data.url ? () => copy(data.url, 'url') : undefined,
    openUrl: fullUrl ? () => openExternal(fullUrl, { browser: true }) : undefined,
    toggleReveal: data.password ? () => setShowPassword((v) => !v) : undefined,
    largeView: data.password ? () => onLargeView(t('auth:loginForm.passwordLabel'), data.password) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <div className={`flex-1 p-6 ${DETAIL_COLUMN}`}>
      {personaChipSlot && (
        <LoginPersona
          noteId={note.id}
          body={note.body}
          fields={extras.fields}
          isNew={false}
          locked={locked}
          onBodyChange={onQuickSave}
          onFieldsChange={() => {}}
          chipSlot={personaChipSlot}
        />
      )}
      <DetailHero
        tile={<LoginTile domain={domain} />}
        title={note.title || t('vaultItem.untitledLogin')}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <TypeBadge type="login" />
            <VaultExpiryBadge status={expiryStatus} />
          </span>
        }
        onEdit={onEdit}
        editLabel={t('common:actions.edit')}
        editKeys={showKeyHints && !locked ? 'E' : undefined}
      />

      <div className="mt-3">
        {data.username && (
          <DetailRow label={t('vaultItem.fieldUser')} icon={<User />} actions={<DetailCopyAction value={data.username} id="username" copied={copied} onCopy={copy} label={copyTip('username')} keys={showKeyHints ? 'U' : undefined} />}>
            <span className="break-all">{data.username}</span>
          </DetailRow>
        )}

        {data.password && (
          <DetailRow
            label={t('auth:loginForm.passwordLabel')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={passwordVisible} keys={peekKeys} onToggle={() => setShowPassword(!showPassword)} />
                <DetailCopyAction value={data.password} id="password" copied={copied} onCopy={copy} secret label={copyTip('password')} keys={showKeyHints ? 'P' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: a secret is a code, never reordered */>
              {passwordVisible ? <PasswordText value={data.password} /> : MASKED_SECRET}
            </span>
          </DetailRow>
        )}

        {data.totp.trim() && (
          <TotpField raw={data.totp} copy={copy} copied={copied} showKeyHints={showKeyHints} />
        )}

        {/* A site passkey: the site, the account and the day it was added.
            No key, no secret, no copy button: the extension signs with it.
            Spec: docs/contrib/passkeys.md (section 5.2) */}
        {data.passkeys.map((p) => (
          <DetailRow key={p.credentialId} label={t('notes:vaultPasskey.forSite', { rpId: p.rpId })} icon={<Fingerprint />}>
            <span className="block break-all" data-passkey-row="">{p.userName || p.displayName}</span>
            <span className="block text-small text-pn-muted">{t('security:twoFactor.addedOn', { date: formatInstant(p.created, 'date') })}</span>
          </DetailRow>
        ))}

        {/* The address comes after the credentials: the hero already names
            the site, so this row is a detail rather than the headline. */}
        {data.url && (
          <DetailRow
            label={t('vaultItem.fieldUrl')}
            icon={<Globe />}
            actions={
              <>
                <DetailAction label={t('shell:contacts.open')} keys={showKeyHints ? 'O' : undefined} onClick={() => openExternal(fullUrl, { browser: true })}><ArrowSquareOut /></DetailAction>
                <DetailCopyAction value={data.url} id="url" copied={copied} onCopy={copy} label={copyTip('url')} keys={showKeyHints ? 'L' : undefined} />
              </>
            }
          >
            <DetailLink href={fullUrl}>{domain || data.url}</DetailLink>
          </DetailRow>
        )}

        {extras.extraUrls.map((url, i) => (
          <ExtraUrlRow key={`${i}-${url}`} url={url} id={`url-${i}`} copy={copy} copied={copied} />
        ))}

        {expiryDay && (
          <DetailRow label={t('vaultItem.fieldExpires')} icon={<Calendar />}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{formatDay(expiryDay, 'date')}</span>
              <VaultExpiryBadge status={expiryStatus} />
              <ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />
            </span>
          </DetailRow>
        )}

        {extras.fields.map((f) => (
          <CustomFieldRow key={f.id} field={f} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
        ))}

        {/* The persona this login was made with; none when it is in Trash or
            gone, its title only when it is behind the PIN.
            Spec: docs/contrib/personas.md (sections 6.1, 6.5) */}
        {linkedPersona && (
          <DetailRow label={t('vaultItem.badgePersona')} icon={<UserCircleDashed />}>
            <button type="button" aria-label={linkedPersona.title} onClick={() => personaLinks?.openNote(linkedPersona.id)} className="inline-flex items-center gap-2 text-accent hover:underline">
              {linkedPersona.gated
                ? <Lock aria-hidden="true" />
                : <PersonaAvatar style={linkedPersona.avatar.style} n={linkedPersona.avatar.n} name={linkedPersona.name} size={24} decorative />}
              <span>{linkedPersona.title}</span>
            </button>
          </DetailRow>
        )}
      </div>

      {/* Bottom action pair: 2-col row when both fit on one line, auto-stacks on narrow/long labels. */}
      {(data.url || data.username || data.password) && (
        <ButtonRow className="mt-3">
          <Button
            variant="secondary"
            icon={copied === 'all' ? <Check className="text-success" aria-hidden="true" /> : <Copy aria-hidden="true" />}
            onClick={() => {
              const lines: string[] = [];
              if (data.url.trim()) lines.push(data.url.trim());
              if (data.username) lines.push(data.username);
              if (data.password) lines.push(data.password);
              copy(lines.join('\n'), 'all', { secret: true });
            }}
            className="w-full"
          >
            {copied === 'all' ? t('vaultItem.copied') : t('vaultItem.copyAll')}
          </Button>
          {data.password && (
            <Button
              variant="secondary"
              icon={<TextAa aria-hidden="true" />}
              onClick={() => onLargeView(t('auth:loginForm.passwordLabel'), data.password)}
              className="w-full"
            >
              <span>{t('vaultItem.largeType')}</span>
              {showKeyHints && <Kbd>V</Kbd>}
            </Button>
          )}
        </ButtonRow>
      )}

      {data.notes && <DetailNotes heading={t('common:cardForm.notes')} markdown>{data.notes}</DetailNotes>}
      {files}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Card view mode
 * ──────────────────────────────────────────────────────────────── */
function CardViewMode({ note, onEdit, locked, copy, copied, defaultVaultAlert, files, peek, peekKeys, showKeyHints, onLargeView }: {
  note: LocalNote;
  onEdit: () => void;
  locked: boolean;
  /** The item's Files section, drawn last. */
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseCardBody(note.body);
  const [showNumber, setShowNumber] = useState(false);
  const [showCvv, setShowCvv] = useState(false);
  const numberVisible = showNumber || peek;
  const cvvVisible = showCvv || peek;
  const digits = data.cardNumber.replace(/\D/g, '');
  const last4 = digits.slice(-4);
  const network = detectCardNetwork(digits);
  const masked = digits.length > 4
    ? '•••• '.repeat(Math.floor((digits.length - 4) / 4)) + last4
    : digits;
  const formatted = digits.replace(/(.{4})/g, '$1 ').trim();
  const copyTip = useCopyTip(copied);
  const expiryDay = vaultExpiryDay(note);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;

  useVaultViewShortcuts(true, {
    copyUser: data.cardholderName ? () => copy(data.cardholderName, 'name') : undefined,
    copySecret: digits ? () => copy(digits, 'number', { secret: true }) : undefined,
    copyCode: data.cvv ? () => copy(data.cvv, 'cvv', { secret: true }) : undefined,
    toggleReveal: (digits || data.cvv) ? () => {
      const next = !(showNumber || showCvv);
      setShowNumber(next);
      setShowCvv(next);
    } : undefined,
    largeView: digits ? () => onLargeView(t('vaultItem.fieldNumber'), formatted) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
      <DetailHero
        tile={<DetailTile><CreditCard size={24} /></DetailTile>}
        title={note.title || t('vaultItem.untitledCard')}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <TypeBadge type="card" />
            <VaultExpiryBadge status={expiryStatus} />
          </span>
        }
        onEdit={onEdit}
        editLabel={t('common:actions.edit')}
        editKeys={showKeyHints && !locked ? 'E' : undefined}
      />

      <div className="mt-3">
        {data.cardholderName && (
          <DetailRow label={t('vaultItem.fieldName')} icon={<User />} actions={<DetailCopyAction value={data.cardholderName} id="name" copied={copied} onCopy={copy} label={copyTip('name')} keys={showKeyHints ? 'U' : undefined} />}>
            {data.cardholderName}
          </DetailRow>
        )}

        {digits && (
          <DetailRow
            label={t('vaultItem.fieldNumber')}
            icon={<CreditCard />}
            actions={
              <>
                <RevealAction shown={numberVisible} keys={peekKeys} onToggle={() => setShowNumber(!showNumber)} />
                <DetailCopyAction value={digits} id="number" copied={copied} onCopy={copy} secret label={copyTip('number')} keys={showKeyHints ? 'P' : undefined} />
              </>
            }
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: digits, never reordered */>
                {numberVisible ? formatted : masked}
              </span>
              {network && <span className="text-meta text-pn-muted shrink-0">{network}</span>}
            </span>
          </DetailRow>
        )}

        {(data.expMonth || data.expYear) && (
          <DetailRow label={t('vaultItem.fieldExpires')} icon={<Calendar />} actions={<DetailCopyAction value={`${data.expMonth}/${data.expYear}`} id="exp" copied={copied} onCopy={copy} label={copyTip('exp')} />}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <span dir="ltr" /* rtl-ok: a month/year pair, never reordered */>{data.expMonth}/{data.expYear}</span>
              <VaultExpiryBadge status={expiryStatus} />
              {expiryDay && <ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
            </span>
          </DetailRow>
        )}

        {data.cvv && (
          <DetailRow
            label={t('vaultItem.fieldCvv')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={cvvVisible} keys={peekKeys} onToggle={() => setShowCvv(!showCvv)} />
                <DetailCopyAction value={data.cvv} id="cvv" copied={copied} onCopy={copy} secret label={copyTip('cvv')} keys={showKeyHints ? 'C' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider" /* rtl-ok: digits, never reordered */>
              {cvvVisible ? data.cvv : MASKED_SECRET}
            </span>
          </DetailRow>
        )}

        {data.billingZip && (
          <DetailRow label={t('vaultItem.fieldZip')} icon={<MapPin />} actions={<DetailCopyAction value={data.billingZip} id="zip" copied={copied} onCopy={copy} label={copyTip('zip')} />}>
            <span className="break-all">{data.billingZip}</span>
          </DetailRow>
        )}

        {cardExtrasOf(note.trackers).fields.map((f) => (
          <CustomFieldRow key={f.id} field={f} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
        ))}
      </div>

      {digits && (
        <Button
          variant="secondary"
          icon={<TextAa aria-hidden="true" />}
          onClick={() => onLargeView(t('vaultItem.fieldNumber'), formatted)}
          className="mt-3 w-full"
        >
          <span>{t('vaultItem.largeType')}</span>
          {showKeyHints && <Kbd>V</Kbd>}
        </Button>
      )}

      {data.notes && <DetailNotes heading={t('common:cardForm.notes')} markdown>{data.notes}</DetailNotes>}
      {files}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────
 * SSH Key view mode
 * ──────────────────────────────────────────────────────────────── */
function SshKeyViewMode({ note, onEdit, locked, copy, copied, defaultVaultAlert, files, peek, peekKeys, showKeyHints, onLargeView }: {
  note: LocalNote;
  onEdit: () => void;
  locked: boolean;
  /** The item's Files section, drawn last. */
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseSshKeyBody(note.body);
  const [showPrivate, setShowPrivate] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const passphraseVisible = showPassphrase || peek;
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState('');
  const copyTip = useCopyTip(copied);
  const expiryDay = vaultExpiryDay(note);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;

  useVaultViewShortcuts(true, {
    copyUser: data.host ? () => copy(data.host, 'host') : undefined,
    copySecret: data.privateKey ? () => copy(data.privateKey, 'privateKey', { secret: true }) : undefined,
    copyCode: data.passphrase ? () => copy(data.passphrase, 'passphrase', { secret: true }) : undefined,
    copyUrl: data.publicKey ? () => copy(data.publicKey, 'publicKey') : undefined,
    toggleReveal: (data.passphrase || data.privateKey) ? () => {
      if (data.passphrase) setShowPassphrase((v) => !v);
      else setShowPrivate((v) => !v);
    } : undefined,
    largeView: data.passphrase ? () => onLargeView(t('common:sshKeyForm.passphrase'), data.passphrase) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  useEffect(() => {
    let cancelled = false;
    void sshKeyFingerprint(data.publicKey).then((fp) => {
      if (!cancelled) setFingerprint(fp);
    });
    return () => { cancelled = true; };
  }, [data.publicKey]);

  const download = async (which: 'private' | 'public') => {
    setDownloadError(null);
    const { downloadSshKey } = await import('./sshKeyFile');
    const saved = await downloadSshKey(which, data);
    if (!saved.ok && saved.reason === 'failed') setDownloadError(saveFailureText(saved, t('common:sshKeyForm.downloadFailed')));
  };

  // Truncate public key for display.
  const pubShort = data.publicKey.length > 40
    ? data.publicKey.slice(0, 20) + '...' + data.publicKey.slice(-15)
    : data.publicKey;

  return (
    <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
      <DetailHero
        tile={<DetailTile><Terminal size={24} /></DetailTile>}
        title={note.title || t('vaultItem.untitledKey')}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <TypeBadge type="ssh-key" />
            <VaultExpiryBadge status={expiryStatus} />
          </span>
        }
        onEdit={onEdit}
        editLabel={t('common:actions.edit')}
        editKeys={showKeyHints && !locked ? 'E' : undefined}
      />

      <div className="mt-3">
        {data.label && (
          <DetailRow label={t('vaultItem.fieldLabel')} icon={<Tag />}>
            <span className="break-all">{data.label}</span>
          </DetailRow>
        )}

        {data.host && (
          <DetailRow
            label={t('common:sshKeyForm.host')}
            icon={<Terminal />}
            actions={
              <DetailCopyAction
                value={data.host}
                id="host"
                copied={copied}
                onCopy={copy}
                label={copied === 'host' ? t('vaultItem.copied') : t('common:sshKeyForm.copyHost')}
                keys={showKeyHints ? 'U' : undefined}
              />
            }
          >
            <span dir="ltr" className="font-mono break-all" /* rtl-ok: user@host target, never reordered */>{data.host}</span>
          </DetailRow>
        )}

        {data.publicKey && (
          <DetailRow label={t('vaultItem.fieldPublic')} icon={<Key />} actions={
            <>
              <DetailCopyAction value={data.publicKey} id="publicKey" copied={copied} onCopy={copy} label={copied === 'publicKey' ? t('vaultItem.copied') : t('common:sshKeyForm.copyPublicKey')} keys={showKeyHints ? 'L' : undefined} />
              <DetailAction label={t('common:sshKeyForm.downloadPublicKey')} onClick={() => void download('public')}>
                <Download />
              </DetailAction>
            </>
          }>
            <span dir="ltr" className="font-mono text-small text-pn-muted break-all" /* rtl-ok: a key, never reordered */>{pubShort}</span>
          </DetailRow>
        )}

        {fingerprint && (
          <DetailRow
            label={t('common:sshKeyForm.fingerprint')}
            icon={<Fingerprint />}
            actions={
              <DetailCopyAction
                value={fingerprint}
                id="fingerprint"
                copied={copied}
                onCopy={copy}
                label={copied === 'fingerprint' ? t('vaultItem.copied') : t('common:sshKeyForm.copyFingerprint')}
              />
            }
          >
            <span dir="ltr" className="font-mono text-small text-pn-muted break-all" /* rtl-ok: a fingerprint digest */>{fingerprint}</span>
          </DetailRow>
        )}

        {data.privateKey && (
          <DetailRow
            label={t('vaultItem.fieldPrivate')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={showPrivate} onToggle={() => setShowPrivate(!showPrivate)} />
                <DetailCopyAction value={data.privateKey} id="privateKey" copied={copied} onCopy={copy} secret label={copied === 'privateKey' ? t('vaultItem.copied') : t('common:sshKeyForm.copyPrivateKey')} keys={showKeyHints ? 'P' : undefined} />
                <DetailAction label={t('common:sshKeyForm.downloadPrivateKey')} onClick={() => void download('private')}>
                  <Download />
                </DetailAction>
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: a key, never reordered */>
              {showPrivate ? data.privateKey.slice(0, 30) + '...' : MASKED_SECRET}
            </span>
          </DetailRow>
        )}
        {data.privateKey && (
          <p className="text-meta text-pn-muted mt-2">{t('common:sshKeyForm.downloadHint')}</p>
        )}
        {downloadError && (
          <p className="text-meta text-danger mt-1">{downloadError}</p>
        )}

        {data.passphrase && (
          <DetailRow
            label={t('common:sshKeyForm.passphrase')}
            icon={<Shield />}
            actions={
              <>
                <RevealAction shown={passphraseVisible} keys={peekKeys} onToggle={() => setShowPassphrase(!showPassphrase)} />
                <DetailCopyAction value={data.passphrase} id="passphrase" copied={copied} onCopy={copy} secret label={copyTip('passphrase')} keys={showKeyHints ? 'C' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: a secret is a code, never reordered */>
              {passphraseVisible ? <PasswordText value={data.passphrase} /> : MASKED_SECRET}
            </span>
          </DetailRow>
        )}

        {expiryDay && (
          <DetailRow label={t('vaultItem.fieldExpires')} icon={<Calendar />}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{formatDay(expiryDay, 'date')}</span>
              <VaultExpiryBadge status={expiryStatus} />
              <ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />
            </span>
          </DetailRow>
        )}

        {sshExtrasOf(note.trackers).fields.map((f) => (
          <CustomFieldRow key={f.id} field={f} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
        ))}
      </div>

      {data.passphrase && (
        <Button
          variant="secondary"
          icon={<TextAa aria-hidden="true" />}
          onClick={() => onLargeView(t('common:sshKeyForm.passphrase'), data.passphrase)}
          className="mt-3 w-full"
        >
          <span>{t('vaultItem.largeType')}</span>
          {showKeyHints && <Kbd>V</Kbd>}
        </Button>
      )}

      {data.notes && <DetailNotes heading={t('common:cardForm.notes')} markdown>{data.notes}</DetailNotes>}
      {files}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Identity View Mode (shortcuts live here; body lazy-loads with IdentityForm)
 * ──────────────────────────────────────────────────────────────── */
function IdentityViewMode({
  note,
  onEdit,
  locked,
  copy,
  copied,
  defaultVaultAlert,
  files,
  peek,
  peekKeys,
  showKeyHints,
  onLargeView,
}: {
  note: LocalNote;
  onEdit: () => void;
  locked: boolean;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  files: React.ReactNode;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseIdentityBody(note.body);
  const fullName = identityFullName(data);
  const addressText = identityAddressText(data);
  const [revealToggled, setRevealToggled] = useState(false);

  useVaultViewShortcuts(true, {
    copyUser: (fullName || data.email || data.username) ? () => copy(fullName || data.email || data.username, 'name') : undefined,
    copySecret: data.ssn ? () => copy(data.ssn, 'ssn', { secret: true }) : data.passportNumber ? () => copy(data.passportNumber, 'passport', { secret: true }) : undefined,
    copyUrl: addressText ? () => copy(addressText, 'address') : undefined,
    toggleReveal: (data.ssn || data.passportNumber) ? () => setRevealToggled((v) => !v) : undefined,
    largeView: data.ssn
      ? () => onLargeView(t('common:identityForm.ssn'), data.ssn)
      : data.passportNumber
        ? () => onLargeView(t('common:identityForm.passportNumber'), data.passportNumber)
        : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <Suspense fallback={null}>
      <IdentityViewBody
        note={note}
        onEdit={onEdit}
        locked={locked}
        copy={copy}
        copied={copied}
        badge={<TypeBadge type="identity" />}
        expiryAlertNote={<ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
        files={files}
        peek={peek || revealToggled}
        peekKeys={peekKeys}
        showKeyHints={showKeyHints}
        onLargeView={onLargeView}
      />
    </Suspense>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Wi-Fi View Mode (shortcuts live here; body + QR lazy-load with WifiForm)
 * ──────────────────────────────────────────────────────────────── */
function WifiViewMode({
  note,
  onEdit,
  locked,
  copy,
  copied,
  defaultVaultAlert,
  files,
  peek,
  peekKeys,
  showKeyHints,
  onLargeView,
}: {
  note: LocalNote;
  onEdit: () => void;
  locked: boolean;
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseWifiBody(note.body);
  const [revealed, setRevealed] = useState(false);

  useVaultViewShortcuts(true, {
    copyUser: data.ssid ? () => copy(data.ssid, 'ssid') : undefined,
    copySecret: data.password ? () => copy(data.password, 'password', { secret: true }) : undefined,
    toggleReveal: data.password ? () => setRevealed((v) => !v) : undefined,
    largeView: data.password ? () => onLargeView(t('auth:loginForm.passwordLabel'), data.password) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <Suspense fallback={null}>
      <WifiViewBody
        note={note}
        onEdit={onEdit}
        locked={locked}
        copy={copy}
        copied={copied}
        badge={<TypeBadge type="wifi" />}
        expiryAlertNote={<ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
        files={files}
        peek={peek}
        peekKeys={peekKeys}
        showKeyHints={showKeyHints}
        revealed={revealed}
        onToggleReveal={() => setRevealed((v) => !v)}
        onLargeView={onLargeView}
      />
    </Suspense>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Persona View Mode (shortcuts live here; body lazy-loads with PersonaForm)
 * Spec: docs/contrib/personas.md (section 8)
 * ──────────────────────────────────────────────────────────────── */
function PersonaViewMode({
  note,
  onEdit,
  locked,
  copy,
  copied,
  defaultVaultAlert,
  files,
  peek,
  peekKeys,
  showKeyHints,
  onLargeView,
}: {
  note: LocalNote;
  onEdit: () => void;
  locked: boolean;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  files: React.ReactNode;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parsePersonaBody(note.body);
  const user = data.email || data.username;
  const addressText = personaAddressText(data, activeLocale());
  const [revealed, setRevealed] = useState(false);

  useVaultViewShortcuts(true, {
    copyUser: user ? () => copy(user, data.email ? 'email' : 'username') : undefined,
    copySecret: data.pin ? () => copy(data.pin, 'pin', { secret: true }) : undefined,
    toggleReveal: data.pin ? () => setRevealed((v) => !v) : undefined,
    copyUrl: addressText ? () => copy(addressText, 'address') : undefined,
    largeView: data.pin ? () => onLargeView(t('security:modal.tabPin'), data.pin) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <Suspense fallback={null}>
      <PersonaViewBody
        note={note}
        onEdit={onEdit}
        locked={locked}
        copy={copy}
        copied={copied}
        badge={<TypeBadge type="persona" />}
        expiryAlertNote={<ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
        files={files}
        peek={peek}
        peekKeys={peekKeys}
        showKeyHints={showKeyHints}
        revealed={revealed}
        onToggleReveal={() => setRevealed((v) => !v)}
        onLargeView={onLargeView}
      />
    </Suspense>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Detect whether a vault body is "empty" (freshly created).
 * ──────────────────────────────────────────────────────────────── */
function isEmptyVaultBody(body: string, type: string): boolean {
  const empty = VAULT_EMPTY_BODIES[type];
  if (!empty) return false;
  return body === empty;
}

/* ────────────────────────────────────────────────────────────────
 * VaultItem - wrapper that manages view/edit lifecycle.
 *
 * New items (empty body) start in edit mode. After Save, the item
 * locks into a read-only view with copy buttons and clickable URLs.
 * An Edit button unlocks the form again.
 *
 * During edit mode, changes are buffered locally and only committed
 * to the note store on Save. Cancel reverts to the last saved state.
 * ──────────────────────────────────────────────────────────────── */
export interface VaultItemProps {
  note: LocalNote;
  isTrash: boolean;
  onTitleChange: (id: string, title: string) => void;
  /** Commit the form: the body, and for a login the tracker map carrying its
   *  custom fields and extra websites. Resolves false when refused. */
  onSave: (id: string, body: string, trackers?: Record<string, unknown>) => Promise<boolean>;
  onPinProtectedChange: (id: string, value: boolean) => void;
  /** Drives the TOTP code Pro gate (behavior only - the badge stays on
   *  plain !isPro so demo keeps advertising the feature it unlocks). */
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  /** Settings › Calendar default Vault expiration alert, or null for none. */
  defaultVaultAlert?: VaultDayAlert | null;
  /** A persona's draft name, for the title bar's hint while the form is open ('' when not editing). */
  onDraftName?: (name: string) => void;
  /** Portal slot in the tag/folder row beside Folder for a login's Persona chip. */
  personaChipSlot?: HTMLElement | null;
}

function vaultExtrasOf(type: LocalNote['type'], trackers: Record<string, unknown> | undefined): LoginExtras {
  if (type === 'login') return loginExtrasOf(trackers);
  if (type === 'card') return { extraUrls: [], fields: cardExtrasOf(trackers).fields };
  if (type === 'ssh-key') return { extraUrls: [], fields: sshExtrasOf(trackers).fields };
  if (type === 'identity') return { extraUrls: [], fields: identityExtrasOf(trackers).fields };
  if (type === 'wifi') return { extraUrls: [], fields: wifiExtrasOf(trackers).fields };
  if (type === 'persona') return { extraUrls: [], fields: personaExtrasOf(trackers).fields };
  return { extraUrls: [], fields: [] };
}

export function VaultItem({
  note,
  isTrash,
  onTitleChange,
  onSave,
  onPinProtectedChange,
  isPro,
  onOpenUpgrade,
  defaultVaultAlert = null,
  onDraftName,
  personaChipSlot = null,
}: VaultItemProps) {
  const { t } = useTranslation('shell');
  useDateFormatKey();
  const isNew = isEmptyVaultBody(note.body, note.type)
    && !hasLoginExtras(vaultExtrasOf(note.type, note.trackers))
    && !storedVaultExpiryDay(note.trackers);
  const [editing, setEditing] = useState(isNew);
  // Title is NOT buffered here: the note title bar (NotesView header) is the
  // canonical title input and writes note.title live, like every other note
  // type. Buffering a draftTitle here let a stale copy clobber the live title
  // on Save (bug #136). The form's auto-derive uses the live onTitleChange.
  const [draftBody, setDraftBody] = useState(note.body);
  const [draftExtras, setDraftExtras] = useState<LoginExtras>(() => vaultExtrasOf(note.type, note.trackers));
  const [draftExpiryDay, setDraftExpiryDay] = useState<string | null>(() => storedVaultExpiryDay(note.trackers));
  const [draftExpiryAlerts, setDraftExpiryAlerts] = useState<VaultDayAlert[] | undefined>(() => vaultExpiryAlertsOf(note.trackers));
  const [saving, setSaving] = useState(false);
  // PIN-protect lives in draft state too - committing it immediately
  // (via the parent's setPinProtected) flips `isNoteLocked` to true,
  // which unmounts VaultItem and discards unsaved draftTitle/draftBody
  // when the user falls outside the PIN unlock window. See changelog
  // entry for 0.156.4.
  const [draftPinProtected, setDraftPinProtected] = useState(note.pinProtected === 1);
  // A persona's name, the title Save gives it, shows in the empty title, in the
  // form and in the view, as a contact's draft name does (ContactItem).
  useEffect(() => {
    if (note.type !== 'persona' || !onDraftName) return;
    onDraftName(derivePersonaTitle(parsePersonaBody(editing ? draftBody : note.body)));
  }, [note.type, note.body, editing, draftBody, onDraftName]);
  useEffect(() => () => onDraftName?.(''), [onDraftName]);
  const { copy, copied } = useCopyToClipboard();
  const [saveError, setSaveError] = useState('');
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  // The stored item the form opened on. Save merges the draft against it, so
  // a field another device changed meanwhile is not written back over.
  const baseBodyRef = useRef(note.body);
  // Where a new persona's draft starts once its first roll has filled it: nothing typed yet, so leaving loses
  // nothing (the leave guard reads it; Save still merges against baseBodyRef, so the roll is written).
  const cleanBodyRef = useRef<string | null>(null);
  const baseExtrasRef = useRef(JSON.stringify(vaultExtrasOf(note.type, note.trackers)));
  const baseExpiryRef = useRef(JSON.stringify({
    day: storedVaultExpiryDay(note.trackers),
    alerts: vaultExpiryAlertsOf(note.trackers) ?? null,
  }));

  // Sync draft when the note changes externally (e.g. sync from another device).
  useEffect(() => {
    if (!editing) {
      const nextExtras = vaultExtrasOf(note.type, note.trackers);
      const nextExpiryDay = storedVaultExpiryDay(note.trackers);
      const nextExpiryAlerts = vaultExpiryAlertsOf(note.trackers);
      baseBodyRef.current = note.body;
      cleanBodyRef.current = null;
      baseExtrasRef.current = JSON.stringify(nextExtras);
      baseExpiryRef.current = JSON.stringify({ day: nextExpiryDay, alerts: nextExpiryAlerts ?? null });
      setDraftBody(note.body);
      setDraftExtras(nextExtras);
      setDraftExpiryDay(nextExpiryDay);
      setDraftExpiryAlerts(nextExpiryAlerts);
      setDraftPinProtected(note.pinProtected === 1);
    }
  }, [note.type, note.body, note.trackers, note.pinProtected, editing]);

  // When selecting a new note, reset editing state.
  useEffect(() => {
    const nextExtras = vaultExtrasOf(note.type, note.trackers);
    const nextExpiryDay = storedVaultExpiryDay(note.trackers);
    const nextExpiryAlerts = vaultExpiryAlertsOf(note.trackers);
    const empty = isEmptyVaultBody(note.body, note.type) && !hasLoginExtras(nextExtras) && !nextExpiryDay;
    setEditing(empty);
    baseBodyRef.current = note.body;
    cleanBodyRef.current = null;
    baseExtrasRef.current = JSON.stringify(nextExtras);
    baseExpiryRef.current = JSON.stringify({ day: nextExpiryDay, alerts: nextExpiryAlerts ?? null });
    setDraftBody(note.body);
    setDraftExtras(nextExtras);
    setDraftExpiryDay(nextExpiryDay);
    setDraftExpiryAlerts(nextExpiryAlerts);
    setDraftPinProtected(note.pinProtected === 1);
    setSaveError('');
    setPendingLeave(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  const isDirty = editing && (
    draftBody !== (cleanBodyRef.current ?? baseBodyRef.current)
    || JSON.stringify(draftExtras) !== baseExtrasRef.current
    || JSON.stringify({ day: draftExpiryDay, alerts: draftExpiryAlerts ?? null }) !== baseExpiryRef.current
    || draftPinProtected !== (note.pinProtected === 1)
  );

  useEffect(() => {
    if (!isDirty) return;
    const guard = (proceed: () => void) => {
      setPendingLeave(() => proceed);
      return true;
    };
    setVaultLeaveGuard(guard);
    return () => {
      setVaultLeaveGuard(null, guard);
    };
  }, [isDirty]);

  /** Check that at least one meaningful field has content. */
  const isBodyEmpty = useMemo(() => {
    const empty = VAULT_EMPTY_BODIES[note.type];
    const hasExtras = note.type === 'login' ? hasLoginExtras(draftExtras) : draftExtras.fields.length > 0;
    const hasExpiry = note.type !== 'card' && draftExpiryDay !== null;
    return empty ? draftBody === empty && !hasExtras && !hasExpiry : false;
  }, [draftBody, draftExtras, draftExpiryDay, note.type]);

  const handleSave = useCallback(async () => {
    if (saving) return;
    // Saving a new persona is Pro (spec decision 2): free users can open and roll
    // freely, then upgrade when they click Save or press Mod+Enter. Editing an
    // already-saved persona stays free.
    if (note.type === 'persona' && isNew && !proUnlocked(isPro)) {
      onOpenUpgrade('persona');
      return;
    }
    if (isBodyEmpty) {
      setSaveError(t('vaultItem.fillOneField'));
      return;
    }
    // Validate incomplete expiry: both month and year, or neither.
    if (note.type === 'card') {
      const cd = parseCardBody(draftBody);
      if ((cd.expMonth && !cd.expYear) || (!cd.expMonth && cd.expYear)) {
        setSaveError(t('vaultItem.expiryNeedsBoth'));
        return;
      }
    }
    if (draftExtras.fields.some((f) => f.value && !f.label.trim())) {
      setSaveError(t('vaultItem.fieldNeedsName'));
      return;
    }
    setSaveError('');
    // A persona takes its name as its title on save, while the title is empty
    // or still the name the stored body gave it; a typed title stays.
    // Spec: docs/contrib/personas.md (section 4.2)
    if (note.type === 'persona') {
      const named = derivePersonaTitle(parsePersonaBody(draftBody));
      const cur = (note.title ?? '').trim();
      if (named && named !== cur && (!cur || cur === derivePersonaTitle(parsePersonaBody(baseBodyRef.current)))) onTitleChange(note.id, named);
    }
    // Vault extras go into the latest tracker map, so a key another
    // surface wrote while the form was open is kept.
    const extras = { extraUrls: draftExtras.extraUrls.map((u) => u.trim()).filter(Boolean), fields: draftExtras.fields };
    const extrasChanged = JSON.stringify(draftExtras) !== baseExtrasRef.current;
    const cardHasExpiry = note.type === 'card' && cardExpiryDay(draftBody) !== null;
    const effectiveDraftAlerts = note.type === 'card'
      ? (cardHasExpiry ? draftExpiryAlerts : undefined)
      : (draftExpiryDay ? draftExpiryAlerts : undefined);
    const expirySig = JSON.stringify({
      day: note.type === 'card' ? null : draftExpiryDay,
      alerts: effectiveDraftAlerts ?? null,
    });
    const expiryChanged = expirySig !== baseExpiryRef.current;
    let trackers: Record<string, unknown> | undefined;
    if (extrasChanged || expiryChanged) {
      let nextTrackers: Record<string, unknown> = note.trackers ?? {};
      if (extrasChanged) {
        nextTrackers = note.type === 'login'
          ? withLoginExtras(nextTrackers, extras)
          : note.type === 'card'
            ? withCardExtras(nextTrackers, { fields: draftExtras.fields })
            : note.type === 'ssh-key'
              ? withSshExtras(nextTrackers, { fields: draftExtras.fields })
              : note.type === 'identity'
                ? withIdentityExtras(nextTrackers, { fields: draftExtras.fields })
                : note.type === 'wifi'
                  ? withWifiExtras(nextTrackers, { fields: draftExtras.fields })
                  : note.type === 'persona'
                    ? withPersonaExtras(nextTrackers, { fields: draftExtras.fields })
                    : nextTrackers;
      }
      if (expiryChanged) {
        nextTrackers = withVaultExpiry(nextTrackers, {
          ...(note.type === 'card' ? {} : { day: draftExpiryDay }),
          alerts: effectiveDraftAlerts ?? null,
        });
      }
      trackers = nextTrackers;
    }
    const body = mergeVaultDraft(baseBodyRef.current, draftBody, note.body);
    setSaving(true);
    if (note.type === 'login') {
      const prevTotp = parseLoginBody(note.body).totp.trim();
      const nextTotp = parseLoginBody(body).totp.trim();
      if (prevTotp && prevTotp !== nextTotp && parseTotpInput(prevTotp)) {
        const { keepCurrentText } = await import('./replacedCopies');
        await keepCurrentText(note, undefined, { by: 'totp' }).catch(() => undefined);
      }
    }
    const ok = await onSave(note.id, body, trackers).catch(() => false);
    setSaving(false);
    if (!ok) {
      setSaveError(t('vaultItem.saveFailed'));
      return;
    }
    if (draftPinProtected !== (note.pinProtected === 1)) {
      onPinProtectedChange(note.id, draftPinProtected);
    }
    setEditing(false);
  }, [saving, note, isNew, isPro, onOpenUpgrade, draftBody, draftExtras, draftExpiryDay, draftExpiryAlerts, draftPinProtected, onSave, onPinProtectedChange, onTitleChange, isBodyEmpty, t]);

  const handleCancel = useCallback(() => {
    setDraftBody(note.body);
    setDraftExtras(vaultExtrasOf(note.type, note.trackers));
    setDraftExpiryDay(storedVaultExpiryDay(note.trackers));
    setDraftExpiryAlerts(vaultExpiryAlertsOf(note.trackers));
    setDraftPinProtected(note.pinProtected === 1);
    setEditing(false);
  }, [note.type, note.body, note.trackers, note.pinProtected]);

  const handleEdit = useCallback(() => {
    const nextExtras = vaultExtrasOf(note.type, note.trackers);
    const nextExpiryDay = storedVaultExpiryDay(note.trackers);
    const nextExpiryAlerts = vaultExpiryAlertsOf(note.trackers);
    baseBodyRef.current = note.body;
    cleanBodyRef.current = null;
    baseExtrasRef.current = JSON.stringify(nextExtras);
    baseExpiryRef.current = JSON.stringify({ day: nextExpiryDay, alerts: nextExpiryAlerts ?? null });
    setDraftBody(note.body);
    setDraftExtras(nextExtras);
    setDraftExpiryDay(nextExpiryDay);
    setDraftExpiryAlerts(nextExpiryAlerts);
    setDraftPinProtected(note.pinProtected === 1);
    setEditing(true);
  }, [note.type, note.body, note.trackers, note.pinProtected]);

  const locked = isTrash || note.locked === 1;
  const isViewMode = !editing && !isNew;
  const isTouch = useIsTouchDevice();
  const singleKeys = useSingleKeys();
  const showKeyHints = !isTouch && singleKeys;
  const peekKeys = !isTouch ? (singleKeys ? `R / ${PEEK_KEY_CAP}` : PEEK_KEY_CAP) : undefined;
  const peek = useHoldPeek(isViewMode);
  const [largeSecret, setLargeSecret] = useState<{ title: string; value: string } | null>(null);
  const openLargeView = useCallback((title: string, value: string) => {
    setLargeSecret({ title, value });
  }, []);

  useEffect(() => {
    setLargeSecret(null);
  }, [note.id, editing]);

  // Mod+Enter saves the active Vault edit form (works from inside inputs too).
  useEffect(() => {
    if (isViewMode || locked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e) || hasOpenOverlay()) return;
      if (!matchesKey(e, APP_KEYS.vaultSave)) return;
      e.preventDefault();
      void handleSave();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isViewMode, locked, handleSave]);

  // ── View mode ────────────────────────────────────────────────
  if (isViewMode) {
    // View mode stays strictly read-only for files: shows attached chips when
    // present, hides the dropzone and empty section; attaching lives in Edit mode.
    const files = (
      <Suspense fallback={null}>
        <VaultFiles key={note.id} note={note} readOnly isPro={isPro} onOpenUpgrade={onOpenUpgrade} onSave={(body) => onSave(note.id, body)} />
      </Suspense>
    );
    return (
      <>
        {note.type === 'login' ? (
          <LoginViewMode note={note} onEdit={handleEdit} onQuickSave={(id, nextBody) => { void onSave(id, nextBody); }} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} personaChipSlot={personaChipSlot} />
        ) : note.type === 'card' ? (
          <CardViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'persona' ? (
          <PersonaViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'identity' ? (
          <IdentityViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'wifi' ? (
          <WifiViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : (
          <SshKeyViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        )}
        {largeSecret && (
          <LargeSecretModal
            title={largeSecret.title}
            value={largeSecret.value}
            onClose={() => setLargeSecret(null)}
          />
        )}
      </>
    );
  }

  // ── Edit mode ────────────────────────────────────────────────
  const editFiles = (
    <Suspense fallback={null}>
      <VaultFiles
        key={`${note.id}-edit`}
        note={note}
        body={draftBody}
        variant="form"
        readOnly={locked}
        isPro={isPro}
        onOpenUpgrade={onOpenUpgrade}
        onSave={(nextBody) => {
          setDraftBody(nextBody);
          return Promise.resolve(true);
        }}
      />
    </Suspense>
  );
  const formProps = {
    noteId: note.id,
    title: note.title,
    body: draftBody,
    locked,
    pinProtected: draftPinProtected,
    onTitleChange,
    onBodyChange: (_id: string, b: string) => setDraftBody(b),
    onPinProtectedChange: (_id: string, v: boolean) => setDraftPinProtected(v),
    onSave: () => void handleSave(),
    onCancel: handleCancel,
    isNew,
    saveError,
    files: editFiles,
  };
  const expiryProps = {
    expiryDay: draftExpiryDay,
    expiryAlerts: draftExpiryAlerts,
    defaultVaultAlert,
    isPro,
    onOpenUpgrade,
    onExpiryDayChange: setDraftExpiryDay,
    onExpiryAlertsChange: setDraftExpiryAlerts,
  };
  const loginFormProps = { ...formProps, ...expiryProps, extras: draftExtras, onExtrasChange: setDraftExtras, personaChipSlot };
  const fieldProps = {
    fields: draftExtras.fields,
    onFieldsChange: (fields: LoginExtras['fields']) => setDraftExtras((prev) => ({ ...prev, fields })),
  };

  return (
    <div className={`flex-1 flex flex-col min-h-0 ${DETAIL_COLUMN}`}>
      {note.type === 'login' ? (
        <LoginForm {...loginFormProps} />
      ) : note.type === 'card' ? (
        <CardForm
          {...formProps}
          {...fieldProps}
          expiryAlerts={draftExpiryAlerts}
          defaultVaultAlert={defaultVaultAlert}
          isPro={isPro}
          onOpenUpgrade={onOpenUpgrade}
          onExpiryAlertsChange={setDraftExpiryAlerts}
        />
      ) : note.type === 'identity' ? (
        <Suspense fallback={null}>
          <IdentityForm {...formProps} {...fieldProps} {...expiryProps} />
        </Suspense>
      ) : note.type === 'wifi' ? (
        <Suspense fallback={null}>
          <WifiForm {...formProps} {...fieldProps} {...expiryProps} />
        </Suspense>
      ) : note.type === 'persona' ? (
        <Suspense fallback={null}>
          <PersonaForm {...formProps} {...fieldProps} {...expiryProps} onBaseline={(rolled) => { cleanBodyRef.current = rolled; }} />
        </Suspense>
      ) : (
        <SshKeyForm {...formProps} {...fieldProps} {...expiryProps} />
      )}
      {pendingLeave && (
        <ConfirmModal
          title={t('markdown.unsaved')}
          confirmLabel={t('editor:discard')}
          variant="danger"
          onClose={() => setPendingLeave(null)}
          onConfirm={() => {
            const run = pendingLeave;
            setPendingLeave(null);
            setVaultLeaveGuard(null);
            run();
          }}
        >
          <p>{t('vaultItem.unsavedBody')}</p>
        </ConfirmModal>
      )}
    </div>
  );
}

/* Re-export Favicon for use in NoteRow */
export { Favicon };
