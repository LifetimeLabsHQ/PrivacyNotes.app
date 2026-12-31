import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LOCALES } from './i18n';
import { LANGUAGE_META as META, Flag, currentLanguageChoice, setLanguage, sortByNative } from './languages';
import { ArrowSquareOut, Bug, CalendarBlank, CaretRight, Check, Clock as ClockIcon, Ruler, TextAUnderline, Translate } from './icons';
import { HelpChip } from './HelpChip';
import { Switch } from './Switch';
import { useTheme } from './theme';
import { DeviceOnlyTip, EYEBROW_ICON_ROW, EyebrowGlyph, ROW_TITLE, RowTitle, SETTINGS_EYEBROW, SETTINGS_GROUP, SETTINGS_HELP, SETTINGS_ROW, SETTINGS_TRACK, settingsSegClass, ResetDefaultsButton } from './settingsUI';
import { TOUCH_ROW } from './touchTarget';
import { JournalTitles, type JournalTitlesProps } from './JournalsSheet';
import { defaultSettings } from './userSettingsShape';
import { formatInstantWith, type Clock, type DateOrder, type MeasurementUnits } from './intlFormat';

type Props = {
  /** Render inline as a settings pane (no popover chrome). */
  embedded?: boolean;
  /** Opens Settings > Calendar > Date & Time. */
  onOpenDateFormat?: () => void;
};

type DateProps = {
  /** The synced date and unit settings and their setters. */
  dateOrder: DateOrder;
  onDateOrderChange: (order: DateOrder) => void;
  clock: Clock;
  onClockChange: (clock: Clock) => void;
  measurementUnits: MeasurementUnits;
  onMeasurementUnitsChange: (units: MeasurementUnits) => void;
};

/**
 * The "Language" pane: spell check and the app language, both device-local.
 * The date settings have their own pane, `DateSheet` below.
 */
export function LanguageSheet({ embedded = false, onOpenDateFormat }: Props) {
  const { t } = useTranslation('settings');
  // The pane subtitle lives in the notes catalog because the settings shell
  // owns the category list it was written for. It is rendered here, above the
  // grid it describes, rather than in the shell header - the pane holds two
  // settings now and the header line only ever covered one of them.
  const { t: tNotes } = useTranslation('notes');
  const { spellcheck, setSpellcheck } = useTheme();
  const [lang, setLang] = useState<string>(currentLanguageChoice);

  function choose(value: string) {
    setLang(value);
    setLanguage(value);
  }

  const tiles: Array<{ value: string; icon: ReactNode; title: string }> = [
    {
      value: 'system',
      icon: (
        <span className="flex items-center justify-center rounded-[3px] bg-accent/15 text-accent-strong" style={{ width: 26, height: 19, flexShrink: 0 }}>
          <Translate />
        </span>
      ),
      title: t('settings:language.automatic'),
    },
    ...sortByNative(SUPPORTED_LOCALES).map((code) => ({
      value: code,
      icon: <Flag code={code} />,
      title: META[code]?.native ?? code,
    })),
  ];

  const languageTab = (
    <>
      {/* Keep spell check above the language grid so it stays visible in short windows. */}
      <div data-setting="language.spellCheck" className="border-b border-divider pb-1">
        <Switch
          label={t('appearance.spellCheckTitle')}
          hint={<DeviceOnlyTip />}
          icon={<TextAUnderline className="text-accent" />}
          labelClassName={ROW_TITLE}
          description={t('appearance.spellCheckDesc')}
          checked={spellcheck}
          onChange={setSpellcheck}
          className="gap-x-5 py-2"
        />
      </div>

      <div data-setting="language.language" className="mt-4">
        <p className={`${SETTINGS_EYEBROW} ${EYEBROW_ICON_ROW} mb-0.5`}>
          <EyebrowGlyph icon={Translate} />
          {t('notes:settings.languageLabel')}
        </p>
        <p className={`${SETTINGS_HELP} mb-2`}>
          {tNotes('settings.languageDesc')}
        </p>
        {/* Leave room for the checkmark beside the language name on narrow screens. */}
        <div className="grid grid-cols-2 @xl:grid-cols-3 gap-1.5">
          {tiles.map((tile) => {
            const active = lang === tile.value;
            return (
              <button
                key={tile.value}
                type="button"
                aria-pressed={active}
                onClick={() => choose(tile.value)}
                className={`relative flex items-center gap-1.5 @max-[22rem]:gap-1 sm:gap-2.5 rounded-lg border px-2 @max-[22rem]:px-1 sm:px-2.5 py-2 text-start transition ${
                  active
                    ? 'border-accent ring-1 ring-accent/30'
                    : 'border-divider hover:border-pn-muted'
                }`}
              >
                {tile.icon}
                <span className="min-w-0 flex-1 text-compact sm:text-body font-medium leading-snug text-pn break-words">{tile.title}</span>
                {active && (
                  <span className="shrink-0 inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent/15 text-accent-strong">
                    <Check size={11} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {onOpenDateFormat && (
        <div className={`${SETTINGS_GROUP} bg-surface-2 overflow-hidden mt-4`}>
          <button
            type="button"
            onClick={onOpenDateFormat}
            className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-start text-body text-pn transition hover:text-accent ${TOUCH_ROW}`}
          >
            <CalendarBlank className="shrink-0 text-accent" aria-hidden="true" />
            <span className="min-w-0 flex-1 font-medium">{t('notes:settings.dateLabel')}</span>
            <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* The pane's two outbound links: why a translation may read oddly, and
          where to say so. The report link carries the same Bug mark
          as /changelog's own report link, so the two read as one action. */}
      <HelpChip surface="language" className="pt-4" />
      <a
        href="https://github.com/LifetimeLabsHQ/PrivacyNotes.app/issues/new?template=translation.yml"
        target="_blank"
        rel="noopener noreferrer"
        data-setting="language.reportMistake"
        className="mt-1.5 inline-flex items-center gap-2 max-w-full text-compact text-danger hover:underline"
      >
        <span className="flex h-5 shrink-0 items-center">
          <Bug weight="fill" aria-hidden="true" />
        </span>
        <span>{t('language.reportMistake')}</span>
        <ArrowSquareOut className="shrink-0 mt-1" aria-hidden="true" />
      </a>
    </>
  );

  return (
    <div className={embedded ? '@container flex-1 min-h-0 flex flex-col text-pn' : '@container text-pn'}>
      <div className={embedded ? 'flex-1 min-h-0 overflow-y-auto p-6' : 'p-4'}>{languageTab}</div>
    </div>
  );
}

/** The "Date" pane: one preview line, then the synced date format and clock,
 *  then the date titles new items get, which are written in that format.
 *  The preview is the only place a choice shows its result, so no option
 *  needs an example of its own. */
export function DateSheet({ journal, ...props }: DateProps & { journal: JournalTitlesProps }) {
  const now = new Date();
  const prefs = { order: props.dateOrder, clock: props.clock };
  // The picker can be open with an empty pattern, so clearing the value alone cannot reset it.
  const [titleReset, setTitleReset] = useState(0);
  return (
    <div className="@container flex-1 min-h-0 overflow-y-auto text-pn">
      <div className="px-6 pb-4 divide-y divide-divider">
        <DateTimeSection {...props} today={formatInstantWith(prefs, now, 'date')} now={formatInstantWith(prefs, now, 'time')} />
        <JournalTitles key={titleReset} {...journal} />
      </div>
      <div className="px-6 pb-6">
        <ResetDefaultsButton
          onReset={() => {
            const d = defaultSettings();
            props.onDateOrderChange(d.dateOrder);
            props.onClockChange(d.clock);
            props.onMeasurementUnitsChange(d.measurementUnits);
            journal.onFormatChange(d.journalTitleFormat);
            journal.onSuffixChange(d.journalTitleSuffix);
            journal.onPatternChange(d.journalTitlePattern);
            journal.onTypesChange(d.dateTitleTypes);
            setTitleReset(n => n + 1);
          }}
        />
      </div>
    </div>
  );
}

/**
 * "Date format" and "Clock": synced, while Automatic resolves on each device.
 * Each row's help line writes today, or now, in the shape the row picks.
 */
function DateTimeSection({
  dateOrder,
  onDateOrderChange,
  clock,
  onClockChange,
  measurementUnits,
  onMeasurementUnitsChange,
  today,
  now,
}: DateProps & { today: string; now: string }) {
  const { t } = useTranslation('settings');
  const orders: Array<{ value: DateOrder; label: string }> = [
    { value: 'auto', label: t('language.automatic') },
    { value: 'dmy', label: t('language.dayFirst') },
    { value: 'mdy', label: t('language.monthFirst') },
    { value: 'ymd', label: t('language.yearFirst') },
  ];
  const clocks: Array<{ value: Clock; label: string }> = [
    { value: 'auto', label: t('language.automatic') },
    { value: 'h23', label: t('language.hour24') },
    { value: 'h12', label: t('language.hour12') },
  ];
  const units: Array<{ value: MeasurementUnits; label: string }> = [
    { value: 'metric', label: t('language.unitsMetric') },
    { value: 'imperial', label: t('language.unitsImperial') },
  ];
  return (
    <>
      <div data-setting="language.dateFormat" className={SETTINGS_ROW}>
        <div className="min-w-0">
          <RowTitle icon={CalendarBlank}>{t('language.dateFormat')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('language.exampleDate', { date: today })}</p>
        </div>
        <div className={`${SETTINGS_TRACK} @max-xl:grid @max-xl:grid-cols-2`}>
          {orders.map(({ value, label }) => (
            <button key={value} type="button" onClick={() => onDateOrderChange(value)} aria-pressed={dateOrder === value} className={settingsSegClass(dateOrder === value)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div data-setting="language.clock" className={SETTINGS_ROW}>
        <div className="min-w-0">
          <RowTitle icon={ClockIcon}>{t('language.clock')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('language.exampleTime', { time: now })}</p>
        </div>
        <div className={SETTINGS_TRACK}>
          {clocks.map(({ value, label }) => (
            <button key={value} type="button" onClick={() => onClockChange(value)} aria-pressed={clock === value} className={settingsSegClass(clock === value)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div data-setting="language.units" className={SETTINGS_ROW}>
        <div className="min-w-0">
          <RowTitle icon={Ruler}>{t('language.units')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('language.unitsHelp')}</p>
        </div>
        <div className={SETTINGS_TRACK}>
          {units.map(({ value, label }) => (
            <button key={value} type="button" onClick={() => onMeasurementUnitsChange(value)} aria-pressed={measurementUnits === value} className={settingsSegClass(measurementUnits === value)}>
              {label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
