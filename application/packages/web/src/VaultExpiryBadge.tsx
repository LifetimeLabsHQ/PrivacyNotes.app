import { useTranslation } from 'react-i18next';
import { Badge } from './ui/feedback';
import type { VaultExpiryStatus } from './vaultExpiry';

/** Status pill for an expired or expiring-soon vault item (leaf: shared with extension). */
export function VaultExpiryBadge({ status }: { status: VaultExpiryStatus | null }) {
  const { t } = useTranslation('shell');
  if (!status || status.state === 'future') return null;
  const label = status.state === 'expired'
    ? t('vaultItem.expired')
    : status.state === 'today'
      ? t('vaultItem.expiresToday')
      : t('vaultItem.expiresIn', { count: status.daysDiff });
  return (
    <span className="inline-flex shrink-0 whitespace-nowrap">
      <Badge tone={status.state === 'expired' ? 'danger' : 'warning'}>
        {label}
      </Badge>
    </span>
  );
}
