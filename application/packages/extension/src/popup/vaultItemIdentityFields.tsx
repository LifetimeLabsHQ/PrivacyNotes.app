import { useTranslation } from 'react-i18next';
import type { IdentityCopyEntry } from '@notes/shared/extension';
import { identityAddressLines, identityAddressText, identityFullName } from '@web/identityBody';
import { parseDay } from '@web/localDate';
import type { VaultExpiryStatus } from '@web/vaultExpiry';
import { VaultExpiryBadge } from '@web/VaultExpiryBadge';
import { Buildings, Calendar, Envelope, IdentificationCard, Lock, MapPin, Phone, User } from '@web/icons';
import { MASKED_SECRET } from '@web/PasswordText';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { PEEK_KEY_CAP, ViewRow, type CopyFieldValue } from './vaultItemCore';

export function IdentityDetailFields({ entry, copiedKey, copyValue, isShownKey, toggleReveal, expiryStatus }: {
  entry: IdentityCopyEntry;
  copiedKey: string | null;
  copyValue: CopyFieldValue;
  isShownKey: (key: string) => boolean;
  toggleReveal: (key: string) => void;
  expiryStatus: VaultExpiryStatus | null;
}) {
  const { t } = useTranslation('extension');
  const fullName = identityFullName(entry);
  const addressLines = identityAddressLines(entry);
  const addressText = identityAddressText(entry);
  return (
    <>
      {fullName && (
        <ViewRow
          icon={<User />}
          label={t('shell:vaultItem.fieldName')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'name'}
              title={t('common:actions.copy')}
              keys={copiedKey === 'name' ? undefined : 'U'}
              onClick={() => void copyValue('name', fullName, t('vault.nameCopied'), false)}
            />
          }
        >
          {fullName}
        </ViewRow>
      )}

      {entry.birthDate && (
        <ViewRow
          icon={<Calendar />}
          label={t('common:identityForm.birthDate')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'birthDate'}
              title={t('common:actions.copy')}
              onClick={() => void copyValue('birthDate', entry.birthDate, t('shell:vaultItem.copied'), false)}
            />
          }
        >
          <span dir="ltr">
            {/^\d{4}-\d{2}-\d{2}$/.test(entry.birthDate)
              ? parseDay(entry.birthDate).toLocaleDateString(undefined, { dateStyle: 'medium' })
              : entry.birthDate}
          </span>
        </ViewRow>
      )}

      {entry.username && (
        <ViewRow
          icon={<User />}
          label={t('auth:loginForm.modeUsername')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'username'}
              title={t('common:actions.copy')}
              onClick={() => void copyValue('username', entry.username, t('logins.usernameCopied'), false)}
            />
          }
        >
          <span className="break-all">{entry.username}</span>
        </ViewRow>
      )}

      {entry.company && (
        <ViewRow
          icon={<Buildings />}
          label={t('shell:contacts.company')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'company'}
              title={t('common:actions.copy')}
              onClick={() => void copyValue('company', entry.company, t('shell:vaultItem.copied'), false)}
            />
          }
        >
          {entry.company}
        </ViewRow>
      )}

      {entry.jobTitle && (
        <ViewRow
          icon={<Buildings />}
          label={t('shell:contacts.jobTitle')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'jobTitle'}
              title={t('common:actions.copy')}
              onClick={() => void copyValue('jobTitle', entry.jobTitle, t('shell:vaultItem.copied'), false)}
            />
          }
        >
          {entry.jobTitle}
        </ViewRow>
      )}

      {entry.ssn && (
        <ViewRow
          icon={<Lock />}
          label={t('common:identityForm.ssn')}
          actions={
            <>
              <VaultFieldAction
                kind="reveal"
                active={isShownKey('ssn')}
                title={isShownKey('ssn') ? t('common:identityForm.hideSsn') : t('common:identityForm.showSsn')}
                keys={isShownKey('ssn') ? undefined : PEEK_KEY_CAP}
                onClick={() => toggleReveal('ssn')}
              />
              <VaultFieldAction
                kind="copy"
                active={copiedKey === 'ssn'}
                title={t('common:actions.copy')}
                keys={copiedKey === 'ssn' ? undefined : 'P'}
                onClick={() => void copyValue('ssn', entry.ssn, t('shell:vaultItem.copied'), true)}
              />
            </>
          }
        >
          <span dir="ltr" className={`font-mono ${isShownKey('ssn') ? 'break-all' : 'tracking-wider text-pn-muted'}`}>
            {isShownKey('ssn') ? entry.ssn : MASKED_SECRET}
          </span>
        </ViewRow>
      )}

      {entry.passportNumber && (
        <ViewRow
          icon={<Lock />}
          label={t('common:identityForm.passportNumber')}
          actions={
            <>
              <VaultFieldAction
                kind="reveal"
                active={isShownKey('passport')}
                title={isShownKey('passport') ? t('common:identityForm.hidePassport') : t('common:identityForm.showPassport')}
                keys={isShownKey('passport') ? undefined : PEEK_KEY_CAP}
                onClick={() => toggleReveal('passport')}
              />
              <VaultFieldAction
                kind="copy"
                active={copiedKey === 'passport'}
                title={t('common:actions.copy')}
                keys={!entry.ssn && copiedKey !== 'passport' ? 'P' : undefined}
                onClick={() => void copyValue('passport', entry.passportNumber, t('shell:vaultItem.copied'), true)}
              />
            </>
          }
        >
          <span dir="ltr" className={`font-mono ${isShownKey('passport') ? 'break-all' : 'tracking-wider text-pn-muted'}`}>
            {isShownKey('passport') ? entry.passportNumber : MASKED_SECRET}
          </span>
        </ViewRow>
      )}

      {entry.licenseNumber && (
        <ViewRow
          icon={<IdentificationCard />}
          label={t('common:identityForm.licenseNumber')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'license'}
              title={t('common:actions.copy')}
              onClick={() => void copyValue('license', entry.licenseNumber, t('shell:vaultItem.copied'), false)}
            />
          }
        >
          <span dir="ltr" className="font-mono break-all">{entry.licenseNumber}</span>
        </ViewRow>
      )}

      {entry.email && (
        <ViewRow
          icon={<Envelope />}
          label={t('shell:contacts.groupEmail')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'email'}
              title={t('common:actions.copy')}
              onClick={() => void copyValue('email', entry.email, t('vault.emailCopied'), false)}
            />
          }
        >
          <span dir="ltr" className="break-all">{entry.email}</span>
        </ViewRow>
      )}

      {entry.phone && (
        <ViewRow
          icon={<Phone />}
          label={t('shell:contacts.groupPhone')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'phone'}
              title={t('common:actions.copy')}
              onClick={() => void copyValue('phone', entry.phone, t('vault.phoneCopied'), false)}
            />
          }
        >
          <span dir="ltr">{entry.phone}</span>
        </ViewRow>
      )}

      {addressLines.length > 0 && (
        <ViewRow
          icon={<MapPin />}
          label={t('shell:contacts.groupAddress')}
          actions={
            <VaultFieldAction
              kind="copy"
              active={copiedKey === 'address'}
              title={t('common:identityForm.copyFullAddress')}
              keys={copiedKey === 'address' ? undefined : 'L'}
              onClick={() => void copyValue('address', addressText, t('vault.addressCopied'), false)}
            />
          }
        >
          <div className="space-y-0.5">
            {addressLines.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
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
    </>
  );
}
