import { NinjaIcon } from './NinjaIcon';
import { useTranslation } from 'react-i18next';
import { ArrowLineDown, BellRinging, BellSimple, CalendarCheck, CalendarDots, Cake, Check, Clock, Devices, Hash, Eye, Globe, Lock, Sun } from './icons';
import { FeedSubscribeForm, SubscribedFeeds, type FeedsControl } from './calendarFeedUI';
import { ROW_TITLE, RowTitle, SectionEyebrow, SETTINGS_EYEBROW, SETTINGS_HELP, SETTINGS_ROW, SETTINGS_TRACK, settingsChipClass, settingsSegClass, ResetDefaultsButton } from './settingsUI';
import { Switch } from './Switch';
import { Button, Callout, ProMark, Select } from './ui';
import { formatDay, toLocalIso, weekdayDate, weekdayLabel, WEEK_STARTS, WEEK_START_DAY, type WeekStart } from './intlFormat';
import { intlLocale } from './languages';
import { firstWeekday } from './MonthGrid';
import { isTime } from './schedule';
import { TimeInput as TimeField } from './TimeInput';
import { alertLabel, ALL_DAY_ALERTS, TIMED_ALERTS } from './scheduleText';
import { VAULT_EXPIRY_ALERT_DAYS } from './vaultExpiry';
import type { CalendarSettings as Settings } from './userSettings';
import { defaultCalendarSettings, defaultReminderTitleKinds, defaultSettings, type ReminderTitleKind } from './userSettingsShape';
import { ReminderPermissionControl, useReminderPermission, useRemindersThrough, REMINDER_PLATFORM } from './notesView/useReminders';

/**
 * Settings › Date & Time › Calendar. Every value syncs, except where a
 * reminder rings, which is this device's own answer.
 */

const FIELD = 'w-[6.75rem] rounded-md bg-track border border-divider ps-2.5 py-1.5 text-body text-pn tabular-nums focus:border-accent focus:outline-none';
const NONE = 'none';

const REMINDER_TITLE_CHIPS: readonly { key: ReminderTitleKind; label: (t: ReturnType<typeof useTranslation<'settings'>>['t'], ts: ReturnType<typeof useTranslation<'shell'>>['t']) => string }[] = [
  { key: 'notes', label: (t) => t('calendar.reminderTitleNotes') },
  { key: 'tasks', label: (_, ts) => ts('tagsRail.tasks') },
  { key: 'birthdays', label: (_, ts) => ts('calendar.birthdays') },
  { key: 'vault', label: (t) => t('calendar.reminderTitleVault') },
  { key: 'medications', label: (t) => t('calendar.reminderTitleMedications') },
];

/** A time field of a settings row; it cannot be emptied. */
export function TimeInput({ value, onCommit, label }: { value: string; onCommit: (t: string) => void; label: string }) {
  return <TimeField value={value} label={label} onCommit={(t) => t && onCommit(t)} className={FIELD} />;
}

export function CalendarSettings({ onOpenQuickEvents, value, onChange, weekStart, onWeekStartChange, alertsUnlocked, showPro, onUpgrade, feeds, appLockEnabled = false, trackersVisible = true }: {
  onOpenQuickEvents: () => void;
  value: Settings;
  onChange: (next: Settings) => void;
  /** A top-level synced key, not part of `value`: an older client copies it through. */
  weekStart: WeekStart;
  onWeekStartChange: (weekStart: WeekStart) => void;
  alertsUnlocked: boolean;
  showPro: boolean;
  onUpgrade: () => void;
  /** The subscribed calendars, the same control the calendar's Subscribe window writes through. */
  feeds: FeedsControl;
  /** Whether app lock is on on this device, to surface the lock-screen reminder note. */
  appLockEnabled?: boolean;
  /** Whether trackers are visible in the current private space view. */
  trackersVisible?: boolean;
}) {
  const { t } = useTranslation('settings');
  const { t: ts } = useTranslation('shell');
  const today = toLocalIso(new Date());
  const through = useRemindersThrough();
  const permission = useReminderPermission();
  const set = (patch: Partial<Settings>) => onChange({ ...value, ...patch });
  const pro = showPro ? <ProMark /> : null;
  const guard = (fn: () => void) => () => (alertsUnlocked ? fn() : onUpgrade());
  // The weekday names come from Intl, so the choices need no strings of their own.
  const starts = WEEK_STARTS.map((v) => ({
    value: v,
    label: v === 'auto' ? t('language.automatic') : weekdayLabel(weekdayDate(WEEK_START_DAY[v]), 'long'),
  }));
  const firstDay = weekdayLabel(weekdayDate(firstWeekday(intlLocale(), weekStart)), 'long');

  const dayAlertRow = (
    icon: typeof Sun,
    title: string,
    current: { days: number; at: string } | null,
    write: (v: { days: number; at: string } | null) => void,
    options: readonly number[] = ALL_DAY_ALERTS,
  ) => (
    <div className={SETTINGS_ROW}>
      <RowTitle icon={icon}>{title}</RowTitle>
      <div className="flex flex-wrap items-center gap-2 text-body">
        <Select
          size="sm"
          className="max-lg:grow"
          value={current === null ? NONE : String(current.days)}
          onChange={(e) => guard(() => write(e.target.value === NONE ? null : { days: Number(e.target.value), at: current?.at ?? '09:00' }))()}
          aria-label={title}
        >
          <option value={NONE}>{ts('alerts.none')}</option>
          {options.map((days) => (
            <option key={days} value={days}>{days === 0 ? ts('alerts.onDay') : ts('alerts.daysBefore', { count: days })}</option>
          ))}
        </Select>
        {current && <span className="inline-flex items-center gap-2">
          <span className="text-pn-muted">{ts('alerts.at')}</span>
          <TimeInput value={current.at} label={title} onCommit={(at) => guard(() => write({ ...current, at }))()} />
        </span>}
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto text-pn">
      <div className="px-6 pt-4">
        <Button icon={<NinjaIcon />} onClick={onOpenQuickEvents}>{t('settings:ninjaGuide.eventsTab')}</Button>
      </div>
      <SectionEyebrow icon={Globe} className="px-6 pt-4">{t('importExport:webcal.subscribed')}</SectionEyebrow>
      <div data-setting="calendar.feeds" className="px-6 pt-1 space-y-3">
        <p className={SETTINGS_HELP}>{t('importExport:webcal.subscribeDesc')}</p>
        <FeedSubscribeForm feeds={feeds} />
        <SubscribedFeeds feeds={feeds} heading={false} />
      </div>
      <SectionEyebrow icon={CalendarDots} className="px-6 pt-6">{t('shell:listPrefs.view')}</SectionEyebrow>
      <div className="px-6 divide-y divide-divider">
        <div data-setting="calendar.weekStart" className={SETTINGS_ROW}>
          <div className="min-w-0">
            <RowTitle icon={CalendarCheck}>{t('calendar.weekStart')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('calendar.weekStartHelp', { day: firstDay })}</p>
          </div>
          <div className={`${SETTINGS_TRACK} max-sm:grid max-sm:grid-cols-2`}>
            {starts.map(({ value: v, label }) => (
              <button key={v} type="button" onClick={() => onWeekStartChange(v)} aria-pressed={weekStart === v} className={settingsSegClass(weekStart === v)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div data-setting="calendar.hours" className={SETTINGS_ROW}>
          <div className="min-w-0">
            <RowTitle icon={ArrowLineDown}>{t('calendar.hours')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('calendar.hoursHelp')}</p>
          </div>
          <TimeInput value={value.hourStart} label={t('calendar.hours')} onCommit={(v) => isTime(v) && set({ hourStart: v })} />
        </div>
        <Switch
          setting="calendar.weekNumbers"
          label={t('calendar.weekNumbers')}
          icon={<Hash className="text-accent" />}
          labelClassName={ROW_TITLE}
          description={t('calendar.weekNumbersHelp')}
          checked={value.weekNumbers}
          onChange={(on) => set({ weekNumbers: on })}
          className="py-3"
        />
      </div>
      <SectionEyebrow icon={BellRinging} className="px-6 pt-6">{t('calendar.groupReminders')}</SectionEyebrow>
      <div className="px-6 divide-y divide-divider">
        <div data-setting="calendar.where" className={`${SETTINGS_ROW}`}>
          <div className="min-w-0">
            <RowTitle icon={Devices}>{t('calendar.whereTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t(`calendar.reminderHint.${REMINDER_PLATFORM}`)}</p>
            {through && <p className={`${SETTINGS_HELP} mt-0.5`}>{t('calendar.scheduledThrough', { date: formatDay(through, 'date') })}</p>}
            {permission === 'denied' && <Callout className="mt-1.5">{t('calendar.permissionDenied')}</Callout>}
          </div>
          <ReminderPermissionControl />
        </div>
        {/* The daily check-in reminder lives in Settings > Trackers > Check-in. */}
        <div data-setting="calendar.reminderTitles" className="py-3">
          <Switch
            label={t('calendar.reminderTitles')}
            icon={<Eye className="text-accent" />}
            labelClassName={ROW_TITLE}
            description={t('calendar.reminderTitlesHelp')}
            checked={value.reminderTitles}
            onChange={(on) => {
              if (on && !Object.values(value.reminderTitleKinds).some(Boolean)) {
                const nextKinds = defaultReminderTitleKinds();
                set({ reminderTitles: true, reminderTitleKinds: nextKinds, privateVaultReminders: !nextKinds.vault });
              } else {
                set({ reminderTitles: on });
              }
            }}
          />
          {value.reminderTitles && (
            <div className="mt-3 flex flex-col gap-1.5">
              <span className={SETTINGS_EYEBROW}>{t('calendar.reminderTitlesFor')}</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('calendar.reminderTitlesFor')}>
                {REMINDER_TITLE_CHIPS.filter(({ key }) => trackersVisible || key !== 'medications').map(({ key, label }) => {
                  const on = value.reminderTitleKinds[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        const nextKinds = { ...value.reminderTitleKinds, [key]: !on };
                        const anyOn = Object.values(nextKinds).some(Boolean);
                        set({
                          reminderTitles: anyOn,
                          reminderTitleKinds: nextKinds,
                          privateVaultReminders: !nextKinds.vault,
                        });
                      }}
                      className={`${settingsChipClass(on)} gap-1.5`}
                    >
                      {on && <Check aria-hidden="true" />}
                      {label(t, ts)}
                    </button>
                  );
                })}
              </div>
              {appLockEnabled && (
                <p className={`${SETTINGS_HELP} mt-1`}>{t('calendar.reminderTitlesAppLockNote')}</p>
              )}
            </div>
          )}
        </div>
      </div>
      <SectionEyebrow icon={BellSimple} className="px-6 pt-6">{t('calendar.groupDefaults')} {pro}</SectionEyebrow>
      <p className={`${SETTINGS_HELP} px-6 mt-1`}>{t('calendar.alertsHelp')}</p>
      <div className="px-6 pb-4 divide-y divide-divider">
        <div data-setting="calendar.alertTimed" className={SETTINGS_ROW}>
          <RowTitle icon={Clock}>{t('calendar.alertTimed')}</RowTitle>
          <Select
            size="sm"
            value={value.alertTimed === null ? NONE : String(value.alertTimed)}
            onChange={(e) => guard(() => set({ alertTimed: e.target.value === NONE ? null : Number(e.target.value) }))()}
            aria-label={t('calendar.alertTimed')}
          >
            <option value={NONE}>{ts('alerts.none')}</option>
            {TIMED_ALERTS.map((before) => (
              <option key={before} value={before}>{alertLabel({ before }, today, ts)}</option>
            ))}
          </Select>
        </div>
        <div data-setting="calendar.alertAllDay">{dayAlertRow(Sun, t('calendar.alertAllDay'), value.alertAllDay, (v) => set({ alertAllDay: v }))}</div>
        <div data-setting="calendar.alertBirthday">{dayAlertRow(Cake, ts('calendar.birthdays'), value.alertBirthday, (v) => set({ alertBirthday: v }))}</div>
        <div data-setting="calendar.alertVaultExpiry">{dayAlertRow(Lock, ts('calendar.kinds.vault'), value.alertVaultExpiry, (v) => set({ alertVaultExpiry: v }), VAULT_EXPIRY_ALERT_DAYS)}</div>
      </div>
      {/* The device's own reminder switch is not a synced setting, so the reset leaves it. */}
      <div className="px-6 pb-6">
        <ResetDefaultsButton onReset={() => { onChange(defaultCalendarSettings()); onWeekStartChange(defaultSettings().weekStart); }} />
      </div>
    </div>
  );
}

