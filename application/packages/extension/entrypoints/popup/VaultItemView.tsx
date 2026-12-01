/**
 * Read-only detail sheet for a Login, Card, or SSH key in the browser
 * extension popup: shows every field the copy carries (including custom fields
 * and notes) with one-click reveal and copy, plus Edit and Open in PrivacyNotes.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { generateTotpCode, parseTotpInput, totpSecondsRemaining } from '@notes/shared';
import type { CardCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import { formatCardNumber } from '@web/cardBody';
import { isImeComposing } from '@web/imeComposing';
import { parseDay, toLocalIso } from '@web/localDate';
import { APP_KEYS, KEY_OS, matchesKey } from '@web/shortcutMatch';
import { cardExpiryDayFromParts, vaultExpiryStatus } from '@web/vaultExpiry';
import { VaultExpiryBadge } from '@web/VaultExpiryBadge';
import {
  ArrowSquareOut,
  Calendar,
  CreditCard,
  Fingerprint,
  Globe,
  Key,
  Lock,
  MapPin,
  NotePencil,
  PencilSimple,
  PushPin,
  Question,
  Shield,
  Tag,
  Terminal,
  User,
} from '@web/icons';
import { MASKED_SECRET, PasswordText } from '@web/PasswordText';
import { groupTotpCode } from '@web/TotpRing';
import { Button, IconButton } from '@web/ui/Button';
import { Badge, Callout } from '@web/ui/feedback';
import { HoverLabel } from '@web/HoverLabel';
import { ProMark } from '@web/proMark';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { copyAndClear, copyPlain } from '../../src/copy';
import { displayHost } from '../../src/favicon';
import { isUnlocked, shortcutUrl } from '../../src/logins';
import { isPendingItem } from '../../src/pending';
import { useNotify } from './Footer';
import { maskCardNumber } from './AddCardView';
import { useViewPrefs } from './SettingsView';
import { SheetHeader } from './Sheet';
import { TOTP_RED_S, TotpBar, useSecondTick } from './TotpBar';

type VaultCopyEntry = LoginCopyEntry | CardCopyEntry | SshKeyCopyEntry;

const PEEK_KEY_CAP = KEY_OS === 'mac' ? '⌥' : 'Ctrl';

function openUrl(url: string): void {
  void browser.tabs.create({ url });
}

function ViewRow({
  icon,
  label,
  actions,
  children,
}: {
  icon: ReactNode;
  label: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-meta font-medium text-pn-muted">
          <span className="inline-flex shrink-0 text-pn-muted" aria-hidden="true">{icon}</span>
          <span className="truncate">{label}</span>
        </div>
        <div className="mt-0.5 text-body text-pn break-words" dir="auto">
          {children}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1 pt-0.5">
          {actions}
        </div>
      )}
    </div>
  );
}

export function VaultItemView({
  entry,
  pro,
  canFill,
  onFill,
  onEdit,
  onBack,
  onLock,
}: {
  entry: VaultCopyEntry;
  pro: boolean;
  canFill?: boolean;
  onFill?: () => Promise<void>;
  onEdit?: () => void;
  onBack: () => void;
  onLock: () => Promise<void>;
}) {
  const { t } = useTranslation('extension');
  const notify = useNotify();
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [peeking, setPeeking] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [filling, setFilling] = useState(false);

  const toggleReveal = (key: string) => setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  const isShownKey = (key: string) => !!revealed[key] || peeking;

  useEffect(() => {
    if (!copiedKey) return;
    const timer = setTimeout(() => setCopiedKey(null), 2000);
    return () => clearTimeout(timer);
  }, [copiedKey]);

  const { clearClipboard } = useViewPrefs();
  const copyValue = async (key: string, value: string, done: string, secret = true) => {
    if (!value) return;
    if (!(await isUnlocked())) {
      await onLock();
      return;
    }
    const ok = secret ? await copyAndClear(value) : await copyPlain(value);
    if (ok) {
      setCopiedKey(key);
      notify({ title: done, clearsAt: secret && clearClipboard > 0 ? Date.now() + clearClipboard * 1000 : undefined });
    } else {
      notify({ tone: 'danger', title: t('notice.copyFailed'), detail: t('auth:signIn.tryAgain') });
    }
  };

  const totp = entry.kind === 'login' && entry.totp ? parseTotpInput(entry.totp) : null;
  const now = useSecondTick(!!totp && pro);
  const totpCode = totp && pro ? generateTotpCode(totp, now) : null;
  const totpLeft = totp ? totpSecondsRemaining(totp.period, now) : 0;

  // Popup-local single-key shortcuts (#1056) and hold Option/Ctrl to peek (#1057).
  // Uses regular keydown inside the popup window, consuming zero Chrome command slots.
  const shortcutRef = useRef({ entry, totpCode, onEdit, copyValue, t });
  shortcutRef.current = { entry, totpCode, onEdit, copyValue, t };
  useEffect(() => {
    const peekKey = KEY_OS === 'mac' ? 'Alt' : 'Control';
    const isInput = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e) || isInput(e.target)) {
        setPeeking(false);
        return;
      }
      if (e.key === peekKey) {
        const otherMod = e.metaKey || e.shiftKey || (KEY_OS === 'mac' ? e.ctrlKey : e.altKey);
        if (!otherMod) setPeeking(true);
        return;
      }
      setPeeking(false);
      if (e.defaultPrevented) return;
      const cur = shortcutRef.current;
      const item = cur.entry;
      if (matchesKey(e, APP_KEYS.vaultEdit) && cur.onEdit) {
        e.preventDefault();
        cur.onEdit();
        return;
      }
      if (item.kind === 'login') {
        if (matchesKey(e, APP_KEYS.vaultCopyUser) && item.username) {
          e.preventDefault();
          void cur.copyValue('username', item.username, cur.t('logins.usernameCopied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultCopySecret) && item.password) {
          e.preventDefault();
          void cur.copyValue('password', item.password, cur.t('logins.passwordCopied'), true);
        } else if (matchesKey(e, APP_KEYS.vaultCopyCode) && cur.totpCode) {
          e.preventDefault();
          void cur.copyValue('totp', cur.totpCode, cur.t('logins.codeCopied'), true);
        } else if (matchesKey(e, APP_KEYS.vaultCopyUrl) && item.urls[0]) {
          e.preventDefault();
          void cur.copyValue('url-0', item.urls[0], cur.t('shell:vaultItem.copied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultOpenUrl) && item.urls[0] && /^https?:\/\//i.test(item.urls[0])) {
          e.preventDefault();
          openUrl(item.urls[0]);
        }
      } else if (item.kind === 'card') {
        if (matchesKey(e, APP_KEYS.vaultCopyUser) && item.holder) {
          e.preventDefault();
          void cur.copyValue('holder', item.holder, cur.t('shell:vaultItem.copied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultCopySecret) && item.number) {
          e.preventDefault();
          void cur.copyValue('cardNumber', item.number, cur.t('vault.cardNumberCopied'), true);
        } else if (matchesKey(e, APP_KEYS.vaultCopyCode) && item.cvv) {
          e.preventDefault();
          void cur.copyValue('cvv', item.cvv, cur.t('vault.cvvCopied'), true);
        }
      } else if (item.kind === 'ssh') {
        if (matchesKey(e, APP_KEYS.vaultCopyUser) && item.host) {
          e.preventDefault();
          void cur.copyValue('host', item.host, cur.t('shell:vaultItem.copied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultCopyUrl) && item.publicKey) {
          e.preventDefault();
          void cur.copyValue('publicKey', item.publicKey, cur.t('vault.publicKeyCopied'), false);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === peekKey) setPeeking(false);
    };
    const clear = () => setPeeking(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clear);
    };
  }, []);

  const title =
    entry.name ||
    (entry.kind === 'login' ? entry.username : entry.kind === 'card' ? entry.holder : '');
  const pending = isPendingItem(entry.item);
  const expiryDay = entry.kind === 'card'
    ? cardExpiryDayFromParts(entry.expMonth, entry.expYear)
    : (entry.expires ?? null);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;

  return (
    <div className="pb-3">
      <SheetHeader
        title={
          <span className="inline-flex items-center gap-1.5 truncate">
            {entry.pinned && <PushPin aria-hidden="true" className="shrink-0 text-pn-muted" weight="fill" />}
            <span className="truncate">{title}</span>
          </span>
        }
        onBack={onBack}
        end={
          <>
            {!pending && (
              <IconButton label={t('vault.openInApp')} position="below-end" onClick={() => openUrl(shortcutUrl(entry.item))}>
                <ArrowSquareOut aria-hidden="true" />
              </IconButton>
            )}
            {onEdit && (
              <HoverLabel label={t('common:actions.edit')} keys="E" position="below-end">
                <Button
                  variant="secondary"
                  icon={<PencilSimple aria-hidden="true" />}
                  onClick={onEdit}
                  className="bg-surface-2 shadow-xs"
                >
                  {t('common:actions.edit')}
                </Button>
              </HoverLabel>
            )}
          </>
        }
      />

      <div className="space-y-3 px-3 pt-3">
        {pending && (
          <Callout look="card" tone="info">{t('notice.vaultNextSync')}</Callout>
        )}
        {entry.kind === 'login' && canFill && onFill && (
          <Button
            variant="primary"
            disabled={filling}
            onClick={() => {
              setFilling(true);
              void onFill().finally(() => setFilling(false));
            }}
            className="w-full justify-center"
          >
            {t('logins.fill')}
          </Button>
        )}

        <div className="rounded-lg border border-divider bg-surface-2 divide-y divide-divider shadow-xs">
          {entry.kind === 'login' && (
            <>
              {entry.username && (
                <ViewRow
                  icon={<User />}
                  label={t('auth:loginForm.usernameLabel')}
                  actions={
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === 'username'}
                      title={t('auth:loginForm.copyUsername')}
                      keys={copiedKey === 'username' ? undefined : 'U'}
                      onClick={() => void copyValue('username', entry.username, t('logins.usernameCopied'), false)}
                    />
                  }
                >
                  <span className="break-all">{entry.username}</span>
                </ViewRow>
              )}

              {entry.password && (
                <ViewRow
                  icon={<Lock />}
                  label={t('auth:loginForm.passwordLabel')}
                  actions={
                    <>
                      <VaultFieldAction
                        kind="reveal"
                        active={isShownKey('password')}
                        title={isShownKey('password') ? t('auth:loginForm.hidePassword') : t('auth:loginForm.showPassword')}
                        keys={isShownKey('password') ? undefined : PEEK_KEY_CAP}
                        onClick={() => toggleReveal('password')}
                      />
                      <VaultFieldAction
                        kind="copy"
                        active={copiedKey === 'password'}
                        title={t('auth:loginForm.copyPassword')}
                        keys={copiedKey === 'password' ? undefined : 'P'}
                        onClick={() => void copyValue('password', entry.password, t('logins.passwordCopied'), true)}
                      />
                    </>
                  }
                >
                  {isShownKey('password') ? (
                    <span dir="ltr" className="font-mono break-all">
                      <PasswordText value={entry.password} />
                    </span>
                  ) : (
                    <span dir="ltr" className="font-mono tracking-wider text-pn-muted">{MASKED_SECRET}</span>
                  )}
                </ViewRow>
              )}

              {totp && (
                <ViewRow
                  icon={<Shield />}
                  label={t('security:modal.tabTwoFactor')}
                  actions={
                    totpCode ? (
                      <VaultFieldAction
                        kind="copy"
                        active={copiedKey === 'totp'}
                        title={t('logins.copyCode')}
                        keys={copiedKey === 'totp' ? undefined : 'C'}
                        onClick={() => void copyValue('totp', totpCode, t('logins.codeCopied'), true)}
                      />
                    ) : (
                      <button type="button" onClick={() => openUrl(shortcutUrl(entry.item))} className="inline-flex">
                        <ProMark />
                      </button>
                    )
                  }
                >
                  {totpCode ? (
                    <div>
                      <span
                        dir="ltr"
                        className={`font-mono font-medium tracking-wider tabular-nums ${totpLeft <= TOTP_RED_S ? 'text-danger' : 'text-pn'}`}
                      >
                        {groupTotpCode(totpCode)}
                      </span>
                      <TotpBar period={totp.period} now={now} className="mt-1.5" />
                    </div>
                  ) : (
                    <span dir="ltr" className="font-mono tracking-wider text-pn-muted">••• •••</span>
                  )}
                </ViewRow>
              )}

              {entry.urls.map((u, idx) => {
                const isWeb = /^https?:\/\//i.test(u);
                const key = `url-${idx}`;
                return (
                  <ViewRow
                    key={`${u}-${idx}`}
                    icon={<Globe />}
                    label={t('auth:loginForm.websiteLabel')}
                    actions={
                      <>
                        {isWeb && (
                          <IconButton label={t('logins.openSite')} keys={idx === 0 ? 'O' : undefined} onClick={() => openUrl(u)}>
                            <ArrowSquareOut aria-hidden="true" />
                          </IconButton>
                        )}
                        <VaultFieldAction
                          kind="copy"
                          active={copiedKey === key}
                          title={t('common:actions.copy')}
                          keys={idx === 0 && copiedKey !== key ? 'L' : undefined}
                          onClick={() => void copyValue(key, u, t('shell:vaultItem.copied'), false)}
                        />
                      </>
                    }
                  >
                    <span dir="ltr" className={isWeb ? 'break-all' : 'font-mono text-small break-all'}>
                      {isWeb ? (displayHost(u) || u) : u}
                    </span>
                  </ViewRow>
                );
              })}

              {entry.expires && (
                <ViewRow icon={<Calendar />} label={t('shell:vaultItem.fieldExpires')}>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <span>{parseDay(entry.expires).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
                    <VaultExpiryBadge status={expiryStatus} />
                  </span>
                </ViewRow>
              )}

              {entry.passkeys && entry.passkeys.length > 0 && (
                <ViewRow icon={<Fingerprint />} label={t('notes:vaultPasskey.hasPasskey')}>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {entry.passkeys.map((pk) => (
                      <Badge key={pk.credentialId} tone="info">{pk.rpId}</Badge>
                    ))}
                  </div>
                </ViewRow>
              )}
            </>
          )}

          {entry.kind === 'card' && (
            <>
              {entry.holder && (
                <ViewRow
                  icon={<User />}
                  label={t('common:cardForm.cardholderName')}
                  actions={
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === 'holder'}
                      title={t('common:actions.copy')}
                      keys={copiedKey === 'holder' ? undefined : 'U'}
                      onClick={() => void copyValue('holder', entry.holder, t('shell:vaultItem.copied'), false)}
                    />
                  }
                >
                  {entry.holder}
                </ViewRow>
              )}

              {entry.number && (
                <ViewRow
                  icon={<CreditCard />}
                  label={t('common:cardForm.cardNumber')}
                  actions={
                    <>
                      <VaultFieldAction
                        kind="reveal"
                        active={isShownKey('cardNumber')}
                        title={isShownKey('cardNumber') ? t('common:cardForm.hideNumber') : t('common:cardForm.showNumber')}
                        keys={isShownKey('cardNumber') ? undefined : PEEK_KEY_CAP}
                        onClick={() => toggleReveal('cardNumber')}
                      />
                      <VaultFieldAction
                        kind="copy"
                        active={copiedKey === 'cardNumber'}
                        title={t('common:cardForm.copyCardNumber')}
                        keys={copiedKey === 'cardNumber' ? undefined : 'P'}
                        onClick={() => void copyValue('cardNumber', entry.number, t('vault.numberCopied'), true)}
                      />
                    </>
                  }
                >
                  <div dir="ltr" className="font-mono">
                    {isShownKey('cardNumber') ? formatCardNumber(entry.number) : maskCardNumber(entry.number)}
                  </div>
                  {entry.network && <div className="text-meta text-pn-muted">{entry.network}</div>}
                </ViewRow>
              )}

              {(entry.expMonth || entry.expYear) && (
                <ViewRow
                  icon={<Calendar />}
                  label={t('common:cardForm.expiry')}
                  actions={
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === 'expiry'}
                      title={t('vault.copyExpiry')}
                      onClick={() => {
                        const exp = `${entry.expMonth}/${entry.expYear.slice(-2)}`;
                        void copyValue('expiry', exp, t('vault.expiryCopied'), false);
                      }}
                    />
                  }
                >
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <span dir="ltr" className="font-mono">{`${entry.expMonth}/${entry.expYear.slice(-2)}`}</span>
                    <VaultExpiryBadge status={expiryStatus} />
                  </span>
                </ViewRow>
              )}

              {entry.cvv && (
                <ViewRow
                  icon={<Lock />}
                  label={t('common:cardForm.cvv')}
                  actions={
                    <>
                      <VaultFieldAction
                        kind="reveal"
                        active={isShownKey('cvv')}
                        title={isShownKey('cvv') ? t('common:cardForm.hideCvv') : t('common:cardForm.showCvv')}
                        keys={isShownKey('cvv') ? undefined : PEEK_KEY_CAP}
                        onClick={() => toggleReveal('cvv')}
                      />
                      <VaultFieldAction
                        kind="copy"
                        active={copiedKey === 'cvv'}
                        title={t('vault.copyCvv')}
                        keys={copiedKey === 'cvv' ? undefined : 'C'}
                        onClick={() => void copyValue('cvv', entry.cvv, t('vault.cvvCopied'), true)}
                      />
                    </>
                  }
                >
                  <span dir="ltr" className="font-mono">
                    {isShownKey('cvv') ? entry.cvv : MASKED_SECRET}
                  </span>
                </ViewRow>
              )}

              {entry.billingZip && (
                <ViewRow
                  icon={<MapPin />}
                  label={t('common:cardForm.billingZip')}
                  actions={
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === 'billingZip'}
                      title={t('common:actions.copy')}
                      onClick={() => void copyValue('billingZip', entry.billingZip!, t('shell:vaultItem.copied'), false)}
                    />
                  }
                >
                  {entry.billingZip}
                </ViewRow>
              )}
            </>
          )}

          {entry.kind === 'ssh' && (
            <>
              {entry.label && (
                <ViewRow
                  icon={<Tag />}
                  label={t('common:sshKeyForm.label')}
                  actions={
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === 'label'}
                      title={t('common:actions.copy')}
                      onClick={() => void copyValue('label', entry.label!, t('shell:vaultItem.copied'), false)}
                    />
                  }
                >
                  {entry.label}
                </ViewRow>
              )}

              {entry.fingerprint && (
                <ViewRow
                  icon={<Fingerprint />}
                  label={t('common:sshKeyForm.fingerprint')}
                  actions={
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === 'fingerprint'}
                      title={t('common:sshKeyForm.copyFingerprint')}
                      onClick={() => void copyValue('fingerprint', entry.fingerprint, t('ssh.fingerprintCopied'), false)}
                    />
                  }
                >
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {entry.keyType && <Badge tone="neutral">{entry.keyType}</Badge>}
                    <span dir="ltr" className="font-mono text-small break-all">{entry.fingerprint}</span>
                  </div>
                </ViewRow>
              )}

              {entry.publicKey && (
                <ViewRow
                  icon={<Key />}
                  label={t('common:sshKeyForm.publicKey')}
                  actions={
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === 'publicKey'}
                      title={t('common:sshKeyForm.copyPublicKey')}
                      keys={copiedKey === 'publicKey' ? undefined : 'L'}
                      onClick={() => void copyValue('publicKey', entry.publicKey, t('vault.publicKeyCopied'), false)}
                    />
                  }
                >
                  <div dir="ltr" className="max-h-24 overflow-y-auto font-mono text-small break-all text-pn-soft">
                    {entry.publicKey}
                  </div>
                </ViewRow>
              )}

              {entry.host && (
                <ViewRow
                  icon={<Terminal />}
                  label={t('common:sshKeyForm.host')}
                  actions={
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === 'host'}
                      title={t('common:sshKeyForm.copyHost')}
                      keys={copiedKey === 'host' ? undefined : 'U'}
                      onClick={() => void copyValue('host', entry.host!, t('shell:vaultItem.copied'), false)}
                    />
                  }
                >
                  <span dir="ltr" className="font-mono text-small break-all">{entry.host}</span>
                </ViewRow>
              )}

              {entry.expires && (
                <ViewRow icon={<Calendar />} label={t('shell:vaultItem.fieldExpires')}>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <span>{parseDay(entry.expires).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
                    <VaultExpiryBadge status={expiryStatus} />
                  </span>
                </ViewRow>
              )}

              <ViewRow
                icon={<Lock />}
                label={t('common:sshKeyForm.privateKey')}
                actions={
                  !pending ? (
                    <IconButton label={t('vault.openInApp')} onClick={() => openUrl(shortcutUrl(entry.item))}>
                      <ArrowSquareOut aria-hidden="true" />
                    </IconButton>
                  ) : undefined
                }
              >
                <span className="text-small text-pn-muted">{t('ssh.privateKeyEditHelp')}</span>
              </ViewRow>
            </>
          )}

          {entry.fields && entry.fields.map((field, idx) => {
            const key = `field-${idx}`;
            const isQuestion = field.type === 'question';
            const isHidden = field.type === 'hidden' || isQuestion;
            const isShown = !isHidden || isShownKey(key);
            if (isQuestion) {
              return (
                <div key={`${field.label}-${idx}`} className="px-3 py-2.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-meta font-medium text-pn-muted">
                    <span className="inline-flex shrink-0 text-accent" aria-hidden="true"><Question /></span>
                    <span>{t('auth:loginForm.fieldTypeQuestion')}</span>
                  </div>
                  <div className="text-body text-pn break-words" dir="auto">{field.label}</div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="min-w-0 flex-1 break-all" dir="ltr">
                      {isShown ? (
                        <span className="font-mono"><PasswordText value={field.value} /></span>
                      ) : (
                        <span className="font-mono tracking-wider text-pn-muted">{MASKED_SECRET}</span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <VaultFieldAction
                        kind="reveal"
                        active={isShown}
                        title={isShown ? t('common:sshKeyForm.hide') : t('common:sshKeyForm.show')}
                        keys={isShown ? undefined : PEEK_KEY_CAP}
                        onClick={() => toggleReveal(key)}
                      />
                      {field.value && (
                        <VaultFieldAction
                          kind="copy"
                          active={copiedKey === key}
                          title={t('common:actions.copy')}
                          onClick={() => void copyValue(key, field.value, t('shell:vaultItem.copied'), true)}
                        />
                      )}
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <ViewRow
                key={`${field.label}-${idx}`}
                icon={isHidden ? <Lock /> : <Tag />}
                label={field.label}
                actions={
                  <>
                    {isHidden && (
                      <VaultFieldAction
                        kind="reveal"
                        active={isShown}
                        title={isShown ? t('common:sshKeyForm.hide') : t('common:sshKeyForm.show')}
                        keys={isShown ? undefined : PEEK_KEY_CAP}
                        onClick={() => toggleReveal(key)}
                      />
                    )}
                    {field.value && (
                      <VaultFieldAction
                        kind="copy"
                        active={copiedKey === key}
                        title={t('common:actions.copy')}
                        onClick={() => void copyValue(key, field.value, t('shell:vaultItem.copied'), isHidden)}
                      />
                    )}
                  </>
                }
              >
                {isShown ? (
                  isHidden ? (
                    <span dir="ltr" className="font-mono break-all"><PasswordText value={field.value} /></span>
                  ) : (
                    <span className="whitespace-pre-wrap break-words">{field.value}</span>
                  )
                ) : (
                  <span dir="ltr" className="font-mono tracking-wider text-pn-muted">{MASKED_SECRET}</span>
                )}
              </ViewRow>
            );
          })}
        </div>

        {entry.notes && (
          <div className="rounded-lg border border-divider bg-surface-2 px-3 py-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-meta font-medium text-pn-muted">
                <NotePencil aria-hidden="true" />
                <span>{t('common:cardForm.notes')}</span>
              </div>
              <VaultFieldAction
                kind="copy"
                active={copiedKey === 'notes'}
                title={t('common:actions.copy')}
                onClick={() => void copyValue('notes', entry.notes!, t('shell:vaultItem.copied'), true)}
              />
            </div>
            <div className="mt-1.5 text-body text-pn whitespace-pre-wrap break-words" dir="auto">
              {entry.notes}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
