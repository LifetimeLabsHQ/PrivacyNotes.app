import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { exemptOpts } from './i18nExempt';
import { CalendarX, Certificate, Clock, CreditCard, GlobeSimple, Fingerprint, IdentificationCard, Key, Paperclip, Repeat, Shield, ShieldWarning, SignIn, SquaresFour, Terminal, UserCircleDashed, WifiHigh, Warning, type Lock } from './icons';
import { passkeysReleased } from './passkeysRelease';
import { subscribeWeakLogins, vaultRatingStatus } from './passwordStrength';
import { personaChipShown } from './personaLaunch';
import { KindPicker } from './ui';
import { VaultLeakCheck } from './VaultLeakCheck';
import type { VaultFilter } from './views';

const VAULT_KINDS: { key: VaultFilter; label: string; Icon: typeof Lock | null; iconClass?: string; group?: string }[] = [
  { key: 'all', label: 'vaultFilter.all', Icon: null },
  { key: 'login', label: 'vaultFilter.logins', Icon: Key },
  { key: 'card', label: 'vaultFilter.cards', Icon: CreditCard },
  { key: 'identity', label: 'vaultFilter.identities', Icon: IdentificationCard },
  { key: 'ssh-key', label: 'vaultFilter.keys', Icon: Terminal },
  { key: 'wifi', label: 'vaultFilter.wifi', Icon: WifiHigh },
  { key: 'persona', label: 'vaultFilter.personas', Icon: UserCircleDashed },
  { key: 'custom', label: 'vaultFilter.custom', Icon: SquaresFour },
  { key: 'software-license', label: 'vaultFilter.softwareLicenses', Icon: Certificate },
  { key: 'passkey', group: 'signIn', label: 'vaultFilter.passkeys', Icon: Fingerprint },
  { key: 'totp', group: 'signIn', label: 'vaultFilter.totp', Icon: Shield },
  { key: 'oauth', group: 'signIn', label: 'auth:loginForm.oauth', Icon: SignIn },
  { key: 'files', group: 'files', label: 'vaultFilter.withFiles', Icon: Paperclip },
  { key: 'weak', group: 'health', label: 'vaultFilter.weak', Icon: Warning, iconClass: 'text-danger' }, // not kinds: shown only while some match
  { key: 'leaked', group: 'health', label: 'vaultFilter.leaked', Icon: ShieldWarning, iconClass: 'text-danger' },
  { key: 'reused', group: 'health', label: 'vaultFilter.reused', Icon: Repeat, iconClass: 'text-warning' },
  { key: 'expired', group: 'health', label: 'shell:vaultItem.expired', Icon: CalendarX, iconClass: 'text-danger' },
  { key: 'expiring', group: 'health', label: 'vaultFilter.expiring', Icon: Clock, iconClass: 'text-warning' },
  { key: 'http', group: 'health', label: 'vaultFilter.http', Icon: GlobeSimple, iconClass: 'text-warning' },
  { key: 'noCode', group: 'health', label: 'vaultFilter.noCode', Icon: Shield, iconClass: 'text-warning' },
];

/**
 * The kind chips below the Vault search row (`KindChips`, ui-patterns.md sections 190 & 220).
 */
export function VaultKindChips({ filter, counts, onChange, tabIndex }: {
  filter: VaultFilter;
  counts: Record<VaultFilter, number> | null;
  onChange: (f: VaultFilter) => void;
  tabIndex?: number;
}) {
  const { t } = useTranslation('notes');
  const status = useSyncExternalStore(subscribeWeakLogins, vaultRatingStatus);
  const kinds = VAULT_KINDS.filter((k) => (k.key !== 'passkey' || passkeysReleased()) && (k.key !== 'persona' || personaChipShown(counts?.persona ?? 0))).map((k) => ({
    key: k.key,
    group: k.group,
    label: t(k.label, k.key === 'ssh-key' ? exemptOpts('notes:vaultFilter.keys') : {}),
    Icon: k.Icon, iconClass: k.iconClass,
    count: k.key === 'weak' && status ? undefined : counts?.[k.key],
  }));
  return (
    <>
      <VaultLeakCheck onShowLeaked={() => onChange('leaked')}>
        {(footer) => (
          <KindPicker
            label={t('vaultFilter.label')}
            kinds={kinds}
            value={filter}
            onChange={onChange}
            tabIndex={tabIndex}
            footer={footer}
            subGroups={{ health: { label: t('vaultFilter.healthChecks'), Icon: ShieldWarning } }}
          />
        )}
      </VaultLeakCheck>
      {status && (filter === 'weak' || status === 'failed') && (
        <p role="status" className="px-3 py-1 text-help text-pn-muted">{status === 'failed' ? t('vaultFilter.ratingFailed') : t('vaultFilter.ratingPending')}</p>
      )}
    </>
  );
}
