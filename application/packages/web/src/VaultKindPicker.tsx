import { useTranslation } from 'react-i18next';
import { exemptOpts } from './i18nExempt';
import { CalendarX, CreditCard, Fingerprint, IdentificationCard, Key, Repeat, ShieldWarning, Terminal, UserCircleDashed, WifiHigh, Warning, type Lock } from './icons';
import { passkeysReleased } from './passkeysRelease';
import { personaChipShown } from './personaLaunch';
import { KindPicker } from './ui';
import { VaultLeakCheck } from './VaultLeakCheck';
import type { VaultFilter } from './views';

/** The Vault's kinds in chip order, each with the glyph its rows wear (a
 *  login's Lock, as in the mini grid; a card's CreditCard; a key's Key) and
 *  Fingerprint for the logins that hold a passkey. All has no glyph: its
 *  label always shows. */
const VAULT_KINDS: { key: VaultFilter; label: string; Icon: typeof Lock | null; iconClass?: string }[] = [
  { key: 'all', label: 'vaultFilter.all', Icon: null },
  { key: 'login', label: 'vaultFilter.logins', Icon: Key },
  { key: 'passkey', label: 'vaultFilter.passkeys', Icon: Fingerprint },
  { key: 'card', label: 'vaultFilter.cards', Icon: CreditCard },
  { key: 'identity', label: 'vaultFilter.identities', Icon: IdentificationCard },
  { key: 'ssh-key', label: 'vaultFilter.keys', Icon: Terminal },
  { key: 'wifi', label: 'vaultFilter.wifi', Icon: WifiHigh },
  { key: 'persona', label: 'vaultFilter.personas', Icon: UserCircleDashed },
  { key: 'weak', label: 'vaultFilter.weak', Icon: Warning, iconClass: 'text-danger' }, // not kinds: shown only while some match
  { key: 'leaked', label: 'vaultFilter.leaked', Icon: ShieldWarning, iconClass: 'text-danger' },
  { key: 'reused', label: 'vaultFilter.reused', Icon: Repeat, iconClass: 'text-warning' },
  { key: 'expired', label: 'shell:vaultItem.expired', Icon: CalendarX, iconClass: 'text-danger' },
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
  const kinds = VAULT_KINDS.filter((k) => (k.key !== 'passkey' || passkeysReleased()) && (k.key !== 'persona' || personaChipShown(counts?.persona ?? 0))).map((k) => ({
    key: k.key,
    label: t(k.label, k.key === 'ssh-key' ? exemptOpts('notes:vaultFilter.keys') : {}),
    Icon: k.Icon, iconClass: k.iconClass,
    count: counts?.[k.key],
  }));
  return <VaultLeakCheck onShowLeaked={() => onChange('leaked')}>{(footer) => <KindPicker label={t('vaultFilter.label')} kinds={kinds} value={filter} onChange={onChange} tabIndex={tabIndex} footer={footer} />}</VaultLeakCheck>;
}
