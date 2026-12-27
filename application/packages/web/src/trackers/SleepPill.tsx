import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SLEEP_QUALITIES, type SleepQuality } from '../trackerTypes';
import { PillShell } from './PillShell';
import { useLastLogged } from '../trackerLastLogged';
import { TRACKER_ICONS } from './icons';
import { ChoiceGrid, HoursMinutesSteppers, PanelQuestion, joinTimePart, type HoursMinutes } from './panelUI';
import { joinHours, hoursText, splitHours } from '../trackerExport';
import { Button } from '../ui';

/** The hours the quick picks offer; the usual nights. */
const QUICK_HOURS = [6, 7, 8, 9] as const;
const MIN_HOURS_ONLY = joinHours(0, 5);

type SleepValue = { quality?: SleepQuality; hours?: number };

export function SleepPill({
  value,
  expanded,
  onToggle,
  onChange,
  readOnly,
}: {
  value?: SleepValue;
  expanded: boolean;
  onToggle: () => void;
  /** `undefined` removes the night. */
  onChange: (v: SleepValue | undefined) => void;
  readOnly?: boolean;
}) {
  const { t } = useTranslation('trackers');
  const lastHours = useLastLogged((d) => d.sleep?.hours);
  const filledLabel = value
    ? value.quality && value.hours != null
      ? `${t(`sleep.quality.${value.quality}`)} (${hoursText(value.hours)})`
      : value.quality
        ? t(`sleep.quality.${value.quality}`)
        : value.hours != null
          ? hoursText(value.hours)
          : undefined
    : undefined;
  const qualities = SLEEP_QUALITIES.map((q) => ({ key: q, label: t(`sleep.quality.${q}`) }));
  const latest = useRef<SleepValue | undefined>(value);
  useEffect(() => { latest.current = value; }, [value]);
  const write = (v: SleepValue) => { latest.current = v; onChange(v); };
  const hintHours = lastHours != null ? splitHours(lastHours).h : 7;
  const night = value?.hours != null ? splitHours(value.hours) : null;
  const writeTime = (part: Partial<HoursMinutes>) => {
    const held = latest.current?.hours != null ? splitHours(latest.current.hours) : { h: hintHours, m: 0 };
    const { h: rawH, m: rawM } = joinTimePart(part, held);
    const hadHoursOnly = latest.current != null && latest.current.quality == null;
    const nextQuality = hadHoursOnly ? undefined : (latest.current?.quality ?? 'okay');
    let nextHours = joinHours(rawH, rawM);
    if (nextQuality == null && nextHours < MIN_HOURS_ONLY) nextHours = MIN_HOURS_ONLY;
    write(nextQuality != null ? { quality: nextQuality, hours: nextHours } : { hours: nextHours });
  };

  return (
    <PillShell
      label={t('labels.sleep')}
      filled={value != null}
      expanded={expanded}
      onToggle={onToggle}
      filledLabel={filledLabel}
      icon={TRACKER_ICONS.sleep}
      readOnly={readOnly}
    >
      <div className="flex flex-col gap-4 max-w-[420px]">
        <div>
          <PanelQuestion>{t('sleep.hoursLabel')}</PanelQuestion>
          <HoursMinutesSteppers
            value={night}
            onPart={writeTime}
            quickHours={QUICK_HOURS}
            startHours={lastHours != null ? hintHours : undefined}
            hoursPlaceholder={String(hintHours)}
            expanded={expanded}
          />
        </div>
        <div>
          <PanelQuestion>{t('sleep.prompt')}</PanelQuestion>
          <ChoiceGrid
            options={qualities}
            value={value?.quality}
            onPick={(q) => {
              write({ ...latest.current, quality: q });
              onToggle();
            }}
            onClear={() => { latest.current = undefined; onChange(undefined); }}
          />
          {value != null && value.quality == null && (
            <div className="mt-2">
              <Button
                action="remove"
                variant="secondary"
                onClick={() => { latest.current = undefined; onChange(undefined); }}
              />
            </div>
          )}
        </div>
      </div>
    </PillShell>
  );
}
