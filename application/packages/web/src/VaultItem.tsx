import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { LoginForm, parseLoginBody } from './LoginForm';
import { CardForm, parseCardBody, detectCardNetwork } from './CardForm';
import { SshKeyForm, parseSshKeyBody } from './SshKeyForm';
import { VAULT_EMPTY_BODIES } from './notesViewUtils';
import { faviconUrl, domainFromUrlString } from './favicon';
import { prefetchFavicon } from './faviconQueue';
import { HoverLabel } from './HoverLabel';
import { exemptOpts } from './i18nExempt';
import { Copy, Check, Download, ArrowSquareOut, X, Key, CreditCard, Fingerprint, Lock, Globe, User, Calendar, MapPin, Tag, Shield, BellSimple, Terminal } from './icons';
import { openExternal } from './openExternal';
import { DETAIL_COLUMN, DetailAction, DetailCopyAction, DetailHero, DetailLink, DetailNotes, DetailRow, DetailTile } from './detailPane';
import { Button, ProMark } from './ui';
import { useCopyToClipboard, type CopyFn } from './clipboard';
import { useFavicons } from './theme';
import { parseTotpInput, generateTotpCode, totpSecondsRemaining } from '@notes/shared';
import { proUnlocked } from './demo';
import { MASKED_SECRET, PasswordText } from './PasswordText';
import { cardExtrasOf, hasLoginExtras, loginExtrasOf, sshExtrasOf, webHref, withCardExtras, withLoginExtras, withSshExtras, type LoginExtras } from './loginExtras';
import { sshKeyFingerprint } from './sshKeyBody';
import type { UpgradeTrigger } from './UpgradeModal';
import { mergeVaultDraft } from './vaultBody';
import { saveFailureText } from './saveFile';
import { TotpRing, groupTotpCode } from './TotpRing';
import { CustomFieldRow, LargeViewAction, RevealAction } from './CustomFields';
import { LargeSecretModal } from './LargeSecretModal';
import { APP_KEYS, KEY_OS, matchesKey } from './shortcutMatch';
import { singleKeysOn, useSingleKeys } from './singleKeys';
import { hasOpenOverlay } from './useEscapeToClose';
import { isImeComposing } from './imeComposing';
import { useIsTouchDevice } from './useIsMobile';
import { formatDay, formatInstant, toLocalIso } from './intlFormat';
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
      {missing && <Lock size={24} />}
    </DetailTile>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Type badge - small colored pill showing the vault item type
 * ──────────────────────────────────────────────────────────────── */
function TypeBadge({ type }: { type: 'login' | 'card' | 'ssh-key' }) {
  const { t } = useTranslation('shell');
  const cfg = {
    login: { label: t('vaultItem.badgeLogin'), bg: 'bg-accent/10', text: 'text-accent-strong', icon: (
      <Lock size={10} />
    )},
    card: { label: t('vaultItem.badgeCard'), bg: 'bg-warning/15', text: 'text-warning', icon: (
      <CreditCard size={10} />
    )},
    // theme-ok: each kind badge keeps its own fixed color
    'ssh-key': { label: t('vaultItem.badgeSshKey', exemptOpts('shell:vaultItem.badgeSshKey')), bg: 'bg-neutral-900 dark:bg-neutral-800', text: 'text-white', icon: (
      <Key size={10} />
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
 * has an authenticator key set. The key is stored and synced for
 * every tier (LoginData.totp); only the generated code is gated.
 * ──────────────────────────────────────────────────────────────── */
// Spec: docs/internal/pro-features.md (TOTP code display Pro gate)
function TotpField({ raw, isPro, onOpenUpgrade, copy, copied, showKeyHints }: {
  raw: string;
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  copy: CopyFn;
  copied: string | null;
  showKeyHints?: boolean;
}) {
  const { t } = useTranslation('shell');
  const params = useMemo(() => parseTotpInput(raw), [raw]);
  const unlocked = proUnlocked(isPro);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!params || !unlocked) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [params, unlocked]);

  if (!params) {
    return (
      <DetailRow label={t('security:mfaPrompt.codeLabel')} icon={<Shield />}>
        <span className="text-pn-muted italic">{t('vaultItem.totpInvalid')}</span>
      </DetailRow>
    );
  }

  const label = (
    <span className="flex items-center gap-1.5">
      {t('security:mfaPrompt.codeLabel')}
      {!isPro && <ProMark />}
    </span>
  );

  if (!unlocked) {
    return (
      <div className="border-b border-divider last:border-b-0">
        <DetailRow label={label} icon={<Shield />}>
          <span className="inline-flex items-center gap-2">
            <span dir="ltr" className="font-mono tracking-wider text-pn-muted" /* rtl-ok: masked code placeholder, symbols only, must not reorder */>
              {'••• •••'}
            </span>
            <TotpRing secondsLeft={params.period} period={params.period} danger={false} static />
          </span>
        </DetailRow>
        <Button
          variant="upgrade"
          pro
          icon={<Shield aria-hidden="true" />}
          onClick={() => onOpenUpgrade('totp')}
          className="mb-2 w-full justify-center"
        >
          {t('vaultItem.totpUnlockCta')}
        </Button>
        <p className="mb-2 text-meta text-pn-muted">{t('vaultItem.totpProNote')}</p>
      </div>
    );
  }

  const code = generateTotpCode(params, now);
  const secondsLeft = totpSecondsRemaining(params.period, now);

  return (
    <DetailRow
      label={label}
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
function LoginViewMode({ note, onEdit, locked, copy, copied, isPro, onOpenUpgrade, defaultVaultAlert, files, peek, peekKeys, showKeyHints, onLargeView }: {
  note: LocalNote;
  onEdit: () => void;
  locked: boolean;
  /** The item's Files section, drawn last. */
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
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
  const totpUnlocked = proUnlocked(isPro);

  useVaultViewShortcuts(true, {
    copyUser: data.username ? () => copy(data.username, 'username') : undefined,
    copySecret: data.password ? () => copy(data.password, 'password', { secret: true }) : undefined,
    copyCode: totpParams && totpUnlocked ? () => copy(generateTotpCode(totpParams, Date.now()), 'totpCode', { secret: true }) : undefined,
    copyUrl: data.url ? () => copy(data.url, 'url') : undefined,
    openUrl: fullUrl ? () => openExternal(fullUrl, { browser: true }) : undefined,
    largeView: data.password ? () => onLargeView(t('auth:loginForm.passwordLabel'), data.password) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <div className={`flex-1 p-6 ${DETAIL_COLUMN}`}>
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
                <LargeViewAction keys={showKeyHints ? 'V' : undefined} onClick={() => onLargeView(t('auth:loginForm.passwordLabel'), data.password)} />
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
          <TotpField raw={data.totp} isPro={isPro} onOpenUpgrade={onOpenUpgrade} copy={copy} copied={copied} showKeyHints={showKeyHints} />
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
      </div>

      {/* Copy all button - only when there's something meaningful to copy.
          Lines follow the button label order: URL, user, password. */}
      {(data.url || data.username || data.password) && (
        <button
          type="button"
          onClick={() => {
            const lines: string[] = [];
            if (data.url.trim()) lines.push(data.url.trim());
            if (data.username) lines.push(data.username);
            if (data.password) lines.push(data.password);
            copy(lines.join('\n'), 'all', { secret: true });
          }}
          className="mt-3 w-full py-2 rounded-lg text-small font-medium text-pn-muted border border-divider hover:bg-pn/5 transition flex items-center justify-center gap-1.5"
        >
          {copied === 'all' ? <Check className="text-green-500" /> : <Copy />}
          {copied === 'all' ? t('vaultItem.copied') : t('vaultItem.copyAll')}
        </button>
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
                <LargeViewAction keys={showKeyHints ? 'V' : undefined} onClick={() => onLargeView(t('vaultItem.fieldNumber'), formatted)} />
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
        tile={<DetailTile><Key size={24} /></DetailTile>}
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
              <DetailCopyAction value={data.publicKey} id="publicKey" copied={copied} onCopy={copy} label={copyTip('publicKey')} keys={showKeyHints ? 'L' : undefined} />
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
                <DetailCopyAction value={data.privateKey} id="privateKey" copied={copied} onCopy={copy} secret label={copyTip('privateKey')} keys={showKeyHints ? 'P' : undefined} />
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
                <LargeViewAction keys={showKeyHints ? 'V' : undefined} onClick={() => onLargeView(t('common:sshKeyForm.passphrase'), data.passphrase)} />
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

      {data.notes && <DetailNotes heading={t('common:cardForm.notes')} markdown>{data.notes}</DetailNotes>}
      {files}
    </div>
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
}

function vaultExtrasOf(type: LocalNote['type'], trackers: Record<string, unknown> | undefined): LoginExtras {
  if (type === 'login') return loginExtrasOf(trackers);
  if (type === 'card') return { extraUrls: [], fields: cardExtrasOf(trackers).fields };
  if (type === 'ssh-key') return { extraUrls: [], fields: sshExtrasOf(trackers).fields };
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
}: VaultItemProps) {
  const { t } = useTranslation('shell');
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
  const { copy, copied } = useCopyToClipboard();
  const [saveError, setSaveError] = useState('');
  // The stored item the form opened on. Save merges the draft against it, so
  // a field another device changed meanwhile is not written back over.
  const baseBodyRef = useRef(note.body);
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
    baseExtrasRef.current = JSON.stringify(nextExtras);
    baseExpiryRef.current = JSON.stringify({ day: nextExpiryDay, alerts: nextExpiryAlerts ?? null });
    setDraftBody(note.body);
    setDraftExtras(nextExtras);
    setDraftExpiryDay(nextExpiryDay);
    setDraftExpiryAlerts(nextExpiryAlerts);
    setDraftPinProtected(note.pinProtected === 1);
    setSaveError('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  /** Check that at least one meaningful field has content. */
  const isBodyEmpty = useMemo(() => {
    const empty = VAULT_EMPTY_BODIES[note.type];
    const hasExtras = note.type === 'login' ? hasLoginExtras(draftExtras) : draftExtras.fields.length > 0;
    const hasExpiry = note.type !== 'card' && draftExpiryDay !== null;
    return empty ? draftBody === empty && !hasExtras && !hasExpiry : false;
  }, [draftBody, draftExtras, draftExpiryDay, note.type]);

  const handleSave = useCallback(async () => {
    if (saving) return;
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
  }, [saving, note.id, note.type, note.trackers, note.pinProtected, draftBody, draftExtras, draftExpiryDay, draftExpiryAlerts, draftPinProtected, onSave, onPinProtectedChange, isBodyEmpty, t]);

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
  const peekKeys = !isTouch ? PEEK_KEY_CAP : undefined;
  const peek = useHoldPeek(isViewMode);
  const [largeSecret, setLargeSecret] = useState<{ title: string; value: string } | null>(null);
  const openLargeView = useCallback((title: string, value: string) => {
    setLargeSecret({ title, value });
  }, []);

  useEffect(() => {
    setLargeSecret(null);
  }, [note.id, editing]);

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
          <LoginViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} isPro={isPro} onOpenUpgrade={onOpenUpgrade} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'card' ? (
          <CardViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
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
  const loginFormProps = { ...formProps, ...expiryProps, extras: draftExtras, onExtrasChange: setDraftExtras };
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
      ) : (
        <SshKeyForm {...formProps} {...fieldProps} {...expiryProps} />
      )}
    </div>
  );
}

/* Re-export Favicon for use in NoteRow */
export { Favicon };
