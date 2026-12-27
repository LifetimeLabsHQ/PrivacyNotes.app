import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PILLAR_GLYPHS, TextAa } from './icons';
import { SettingsTabStrip, settingsTabClass } from './settingsUI';
import { usePaneTab } from './settingsPaneTab';

type DateTimeTab = 'calendar' | 'format';

export function DateTimePane({
  initialTab,
  format,
  calendar,
}: {
  initialTab?: string;
  format: ReactNode;
  calendar: ReactNode;
}) {
  const { t } = useTranslation('notes');
  const [tab, setTab] = usePaneTab<DateTimeTab>(
    'dateTime',
    initialTab === 'format' ? 'format' : 'calendar',
  );
  const CalendarGlyph = PILLAR_GLYPHS.calendar;
  const tabs: { id: DateTimeTab; label: string; icon: ReactNode }[] = [
    { id: 'calendar', label: t('settings:appearance.listsTabGeneral'), icon: <CalendarGlyph aria-hidden="true" /> },
    { id: 'format', label: t('settings.dateLabel'), icon: <TextAa aria-hidden="true" /> },
  ];
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <SettingsTabStrip role="tablist" aria-label={t('settings.calendarLabel')} className="shrink-0 px-4 sm:px-6">
        {tabs.map((tb) => (
          <button key={tb.id} type="button" data-setting={`date.${tb.id}`} role="tab" aria-selected={tab === tb.id}
            onClick={() => setTab(tb.id)} className={settingsTabClass(tab === tb.id)}>
            {tb.icon}
            <span>{tb.label}</span>
          </button>
        ))}
      </SettingsTabStrip>
      {tab === 'format' ? format : calendar}
    </div>
  );
}
