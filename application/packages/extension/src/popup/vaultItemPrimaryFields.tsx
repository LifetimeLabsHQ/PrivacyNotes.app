import { ProviderName } from '@web/ProviderName';
import { useTranslation } from 'react-i18next';
import type { parseTotpInput } from '@notes/shared';
import type { CardCopyEntry, CustomCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import { formatCardNumber } from '@web/cardBody';
import { vendorHost, vendorWebHref } from '@web/customBody';
import { customPresetById } from '@web/customPresets';
import { parseDay } from '@web/localDate';
import type { VaultExpiryStatus } from '@web/vaultExpiry';
import { VaultExpiryBadge } from '@web/VaultExpiryBadge';
import { ArrowSquareOut, Calendar, CreditCard, Fingerprint, Globe, Key, Lock, MapPin, Shield, SignIn, Tag, Terminal, User } from '@web/icons';
import { MASKED_SECRET, PasswordText } from '@web/PasswordText';
import { groupTotpCode } from '@web/TotpRing';
import { IconButton } from '@web/ui/Button';
import { Badge } from '@web/ui/feedback';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { displayHost } from '../favicon';
import { shortcutUrl } from '../logins';
import { openUrl } from './vaultShared';
import { PEEK_KEY_CAP, ViewRow, type CopyFieldValue } from './vaultItemCore';
import { maskCardNumber } from '../../entrypoints/popup/AddCardView';
import { TOTP_RED_S, TotpBar } from '../../entrypoints/popup/TotpBar';

function ExpiryRow({ day, label, status }: { day: string; label: string; status: VaultExpiryStatus | null }) {
  return (
    <ViewRow icon={<Calendar />} label={label}>
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span>{parseDay(day).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
        <VaultExpiryBadge status={status} />
      </span>
    </ViewRow>
  );
}

export function LoginDetailFields({ entry, copiedKey, copyValue, isShownKey, toggleReveal, totp, totpCode, totpLeft, now, expiryStatus }: {
  entry: LoginCopyEntry;
  copiedKey: string | null;
  copyValue: CopyFieldValue;
  isShownKey: (key: string) => boolean;
  toggleReveal: (key: string) => void;
  totp: ReturnType<typeof parseTotpInput>;
  totpCode: string | null;
  totpLeft: number;
  now: number;
  expiryStatus: VaultExpiryStatus | null;
}) {
  const { t } = useTranslation('extension');
  return (
    <>
      {(entry.username || entry.signIn) && (
        <ViewRow
          icon={entry.signIn ? <SignIn /> : <User />}
          label={entry.signIn ? t('auth:loginForm.signInLabel') : t('auth:loginForm.usernameLabel')}
          actions={entry.username &&
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'username'}
              title={t('auth:loginForm.copyUsername')}
              keys={copiedKey === 'username' ? undefined : 'U'}
              onClick={() => void copyValue('username', entry.username, t('logins.usernameCopied'), false)}
            />
          }
        >
          {entry.signIn && <ProviderName provider={entry.signIn} />}
          {entry.username && <span className="block break-all" dir="auto">{entry.username}</span>}
        </ViewRow>
      )}

      {(entry.extraUsernames ?? []).map((extraUser, idx) => {
        const key = `username-${idx}`;
        return (
          <ViewRow
            key={`${extraUser}-${idx}`}
            icon={<User />}
            label={t('auth:loginForm.usernameLabel')}
            actions={
              <VaultFieldAction
                kind="copy"
                active={copiedKey === key}
                title={t('auth:loginForm.copyUsername')}
                onClick={() => void copyValue(key, extraUser, t('logins.usernameCopied'), false)}
              />
            }
          >
            <span className="block break-all" dir="auto">{extraUser}</span>
          </ViewRow>
        );
      })}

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

      {totp && totpCode && (
        <ViewRow
          icon={<Shield />}
          label={t('security:modal.tabTwoFactor')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'totp'}
              title={t('logins.copyCode')}
              keys={copiedKey === 'totp' ? undefined : 'C'}
              onClick={() => void copyValue('totp', totpCode, t('logins.codeCopied'), true)}
            />
          }
        >
          <div>
            <span
              dir="ltr"
              className={`font-mono font-medium tracking-wider tabular-nums ${totpLeft <= TOTP_RED_S ? 'text-danger' : 'text-pn'}`}
            >
              {groupTotpCode(totpCode)}
            </span>
            <TotpBar period={totp.period} now={now} className="mt-1.5" />
          </div>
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
        <ExpiryRow day={entry.expires} label={t('shell:vaultItem.fieldExpires')} status={expiryStatus} />
      )}

      {entry.passkeys && entry.passkeys.length > 0 && (
        <ViewRow icon={<Fingerprint />} label={t('notes:vaultPasskey.hasPasskey')}>
          <div className="space-y-1.5 pt-0.5">
            {entry.passkeys.map((pk) => {
              const acct = pk.userName || pk.displayName;
              const pkKey = `pk-${pk.credentialId}`;
              return (
                <div key={pk.credentialId} className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                    <Badge tone="info">{pk.rpId}</Badge>
                    {acct && <span className="text-body text-pn break-all" dir="auto">{acct}</span>}
                  </div>
                  {acct && (
                    <VaultFieldAction
                      kind="copy"
                      active={copiedKey === pkKey}
                      title={t('auth:loginForm.copyUsername')}
                      keys={!entry.username && copiedKey !== pkKey ? 'U' : undefined}
                      onClick={() => void copyValue(pkKey, acct, t('logins.usernameCopied'), false)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </ViewRow>
      )}
    </>
  );
}

export function CardDetailFields({ entry, copiedKey, copyValue, isShownKey, toggleReveal, expiryStatus }: {
  entry: CardCopyEntry;
  copiedKey: string | null;
  copyValue: CopyFieldValue;
  isShownKey: (key: string) => boolean;
  toggleReveal: (key: string) => void;
  expiryStatus: VaultExpiryStatus | null;
}) {
  const { t } = useTranslation('extension');
  return (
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
  );
}

export function SshDetailFields({ entry, copiedKey, copyValue, expiryStatus, pending }: {
  entry: SshKeyCopyEntry;
  copiedKey: string | null;
  copyValue: CopyFieldValue;
  expiryStatus: VaultExpiryStatus | null;
  pending: boolean;
}) {
  const { t } = useTranslation('extension');
  return (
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
        <ExpiryRow day={entry.expires} label={t('shell:vaultItem.fieldExpires')} status={expiryStatus} />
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
  );
}

export function CustomDetailFields({ entry, copiedKey, copyValue, expiryStatus }: {
  entry: CustomCopyEntry;
  copiedKey: string | null;
  copyValue: CopyFieldValue;
  expiryStatus: VaultExpiryStatus | null;
}) {
  const { t } = useTranslation('extension');
  const presetDef = customPresetById(entry.preset);
  const href = entry.website ? vendorWebHref(entry.website) : null;
  const host = entry.website ? vendorHost(entry.website) : '';
  return (
    <>
      {entry.website && (
        <ViewRow
          icon={<Globe />}
          label={t(presetDef?.websiteLabelKey ?? 'auth:loginForm.websiteLabel')}
          actions={
            <>
              {href && (
                <IconButton label={t('shell:contacts.open')} keys="O" onClick={() => openUrl(href)}>
                  <ArrowSquareOut aria-hidden="true" />
                </IconButton>
              )}
              <VaultFieldAction
                kind="copy"
                active={copiedKey === 'website'}
                title={t('common:actions.copy')}
                keys={copiedKey === 'website' ? undefined : 'L'}
                onClick={() => void copyValue('website', entry.website!, t('shell:vaultItem.copied'), false)}
              />
            </>
          }
        >
          <bdi dir="ltr" title={entry.website} className="break-all">{host || entry.website}</bdi>
          {host && entry.website !== host && (
            <div className="text-meta text-pn-muted break-all"><bdi dir="ltr">{entry.website}</bdi></div>
          )}
        </ViewRow>
      )}

      {entry.expires && (
        <ExpiryRow day={entry.expires} label={t(presetDef?.expiryLabelKey ?? 'shell:vaultItem.fieldExpires')} status={expiryStatus} />
      )}
    </>
  );
}
