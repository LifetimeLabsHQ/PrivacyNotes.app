import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { BellSimple } from './icons';
import { ProMark, Select } from './ui';
import { FieldLabel } from './formFields';
import { useWeekStart } from './MonthGrid';
import { formatDay } from './intlFormat';
import { intlLocale } from './languages';
import { proUnlocked } from './demo';
import { askForRemindersOnce } from './notesView/useReminders';
import type { UpgradeTrigger } from './UpgradeModal';
import { VaultExpiryDateField } from './VaultExpiryDateField';
import {
  VAULT_EXPIRY_ALERT_DAYS,
  type VaultDayAlert,
} from './vaultExpiry';

const DEFAULT_VALUE = 'default';
const NONE_VALUE = 'none';

/** Label for one vault expiration alert lead time ("On the day", "7 days before"). */
export function vaultAlertLeadLabel(days: number, t: TFunction): string {
  return days === 0 ? t('alerts.onDay') : t('alerts.daysBefore', { count: days });
}

/**
 * Per-item expiration reminder override selector (LoginForm, SshKeyForm, CardForm).
 * - `alerts === undefined`: inherit Settings › Calendar default (`defaultAlert`)
 * - `alerts.length === 0`: explicitly muted for this item
 * - `alerts[0]`: custom lead time for this item
 */
export function VaultExpiryAlertField({
  alerts,
  defaultAlert,
  locked,
  isPro,
  onOpenUpgrade,
  onChange,
}: {
  alerts: VaultDayAlert[] | undefined;
  defaultAlert: VaultDayAlert | null;
  locked: boolean;
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  onChange: (next: VaultDayAlert[] | undefined) => void;
}) {
  const { t } = useTranslation('shell');
  const unlocked = proUnlocked(isPro);
  const currentValue = alerts === undefined
    ? DEFAULT_VALUE
    : alerts.length === 0
      ? NONE_VALUE
      : String(alerts[0]!.days);

  const defaultSummary = defaultAlert
    ? vaultAlertLeadLabel(defaultAlert.days, t)
    : t('alerts.none');
  const customDays = alerts && alerts.length > 0 && !VAULT_EXPIRY_ALERT_DAYS.includes(alerts[0]!.days as (typeof VAULT_EXPIRY_ALERT_DAYS)[number])
    ? alerts[0]!.days
    : null;
  const atTime = alerts?.[0]?.at ?? defaultAlert?.at ?? '09:00';

  const handleChange = (raw: string) => {
    if (!unlocked) {
      onOpenUpgrade('alerts');
      return;
    }
    if (raw === DEFAULT_VALUE) {
      onChange(undefined);
      return;
    }
    if (raw === NONE_VALUE) {
      onChange([]);
      return;
    }
    const days = Number(raw);
    if (!Number.isInteger(days) || days < 0) return;
    onChange([{ days, at: atTime }]);
    void askForRemindersOnce();
  };

  return (
    <div>
      <FieldLabel icon={<BellSimple />}>
        <span className="inline-flex items-center gap-1.5">
          {t('vaultItem.expiryReminder')}
          {!isPro && <ProMark />}
        </span>
      </FieldLabel>
      <Select
        value={currentValue}
        onChange={(e) => handleChange(e.target.value)}
        disabled={locked}
        aria-label={t('vaultItem.expiryReminder')}
        className="w-full"
      >
        <option value={DEFAULT_VALUE}>{t('vaultItem.expiryReminderDefault', { alert: defaultSummary })}</option>
        <option value={NONE_VALUE}>{t('vaultItem.expiryReminderNone')}</option>
        {VAULT_EXPIRY_ALERT_DAYS.map((days) => (
          <option key={days} value={String(days)}>
            {vaultAlertLeadLabel(days, t)}
          </option>
        ))}
        {customDays !== null && (
          <option value={String(customDays)}>
            {vaultAlertLeadLabel(customDays, t)}
          </option>
        )}
      </Select>
    </div>
  );
}

/**
 * Optional expiration date + reminder fields for LoginForm and SshKeyForm.
 */
export function VaultExpiryFields({
  paired = false,
  label,
  day,
  alerts,
  defaultAlert,
  locked,
  isPro,
  onOpenUpgrade,
  onDayChange,
  onAlertsChange,
}: {
  paired?: boolean;
  label?: string;
  day: string | null;
  alerts: VaultDayAlert[] | undefined;
  defaultAlert: VaultDayAlert | null;
  locked: boolean;
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  onDayChange: (day: string | null) => void;
  onAlertsChange: (alerts: VaultDayAlert[] | undefined) => void;
}) {
  const weekStart = useWeekStart();
  return (
    <div className={paired ? 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3' : 'space-y-3'}>
      <VaultExpiryDateField
        label={label}
        day={day}
        locked={locked}
        onDayChange={onDayChange}
        locale={intlLocale()}
        formatDate={(d) => formatDay(d, 'date')}
        weekStart={weekStart}
      />
      {day && (
        <VaultExpiryAlertField
          alerts={alerts}
          defaultAlert={defaultAlert}
          locked={locked}
          isPro={isPro}
          onOpenUpgrade={onOpenUpgrade}
          onChange={onAlertsChange}
        />
      )}
    </div>
  );
}
