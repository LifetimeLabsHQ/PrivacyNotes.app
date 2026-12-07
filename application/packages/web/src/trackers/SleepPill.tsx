import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SLEEP_QUALITIES, type SleepQuality } from '../trackerTypes';
import { PillShell } from './PillShell';
import { useLastLogged } from '../trackerLastLogged';
import { TRACKER_ICONS } from './icons';
import { ChoiceGrid, NumberStepper, PanelQuestion } from './panelUI';
import { joinSleepHours, sleepHoursText, splitSleepHours } from '../trackerExport';
import { Button } from '../ui';

/** The hours the quick picks offer; the usual nights. */
const QUICK_HOURS = [6, 7, 8, 9] as const;
const QUICK_MINUTES = [0, 15, 30, 45] as const;
const DEFAULT_HOURS = 7.5;
const MIN_HOURS_ONLY = joinSleepHours(0, 5);

type SleepValue = { quality?: SleepQuality; hours?: number };

/**
 * Sleep pill - the night as two steppers side by side, hours (0 to 24) and
 * minutes (0 to 59, clamped to 0 at 24h), then the quality as one choice.
 * Supports hours-only values populated by Health Sync (preserving absent
 * quality when editing hours, and offering a Clear button when no quality tile
 * is active to tap-toggle). When `skipDefaultHours` is true (Health Sync for
 * sleep is on), tapping a quality before hours sync writes `{ quality }` only
 * so the watch's hours can fill in later without being blocked by a 7.5h stub.
 */
export function SleepPill({
  value,
  expanded,
  onToggle,
  onChange,
  readOnly,
  skipDefaultHours = false,
}: {
  value?: SleepValue;
  expanded: boolean;
  onToggle: () => void;
  /** `undefined` removes the night. */
  onChange: (v: SleepValue | undefined) => void;
  readOnly?: boolean;
  skipDefaultHours?: boolean;
}) {
  const { t } = useTranslation('trackers');
  const lastHours = useLastLogged((d) => d.sleep?.hours);
  const filledLabel = value
    ? value.quality && value.hours != null
      ? `${t(`sleep.quality.${value.quality}`)} (${sleepHoursText(value.hours)})`
      : value.quality
        ? t(`sleep.quality.${value.quality}`)
        : value.hours != null
          ? sleepHoursText(value.hours)
          : undefined
    : undefined;
  const qualities = SLEEP_QUALITIES.map((q) => ({ key: q, label: t(`sleep.quality.${q}`) }));
  const latest = useRef<SleepValue | undefined>(value);
  useEffect(() => { latest.current = value; }, [value]);
  const write = (v: SleepValue) => { latest.current = v; onChange(v); };
  const hintHours = splitSleepHours(lastHours ?? DEFAULT_HOURS).h;
  const night = value?.hours != null ? splitSleepHours(value.hours) : null;
  const defaulted = useRef(false);
  useEffect(() => { if (expanded) defaulted.current = false; }, [expanded]);
  const writeTime = (part: { h?: number; m?: number }) => {
    const held = latest.current?.hours != null && !defaulted.current ? splitSleepHours(latest.current.hours) : { h: hintHours, m: 0 };
    defaulted.current = false;
    const rawH = Math.min(24, Math.max(0, part.h ?? held.h));
    const rawM = rawH >= 24 ? 0 : Math.min(59, Math.max(0, part.m ?? held.m));
    const hadHoursOnly = latest.current != null && latest.current.quality == null;
    const nextQuality = hadHoursOnly ? undefined : (latest.current?.quality ?? 'okay');
    let nextHours = joinSleepHours(rawH, rawM);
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
        {/* The hours and minutes steppers sit side by side from 16rem; under it
            (the narrowest list pane) they stack, so neither number runs under a button. */}
        <div className="@container">
          <PanelQuestion>{t('sleep.hoursLabel')}</PanelQuestion>
          <div className="grid grid-cols-1 @[16rem]:grid-cols-2 gap-2">
            <NumberStepper
              value={night?.h ?? null}
              onChange={(h) => writeTime({ h })}
              min={0}
              max={24}
              step={1}
              unit={t('units.hoursSuffix')}
              quick={QUICK_HOURS}
              start={lastHours != null ? hintHours : undefined}
              placeholder={String(hintHours)}
              expanded={expanded}
            />
            <NumberStepper
              value={night?.m ?? null}
              onChange={(m) => writeTime({ m })}
              min={0}
              max={night?.h === 24 ? 0 : 59}
              step={5}
              unit={t('units.minutesSuffix')}
              quick={QUICK_MINUTES}
              start={0}
              expanded={expanded}
            />
          </div>
        </div>
        <div>
          <PanelQuestion>{t('sleep.prompt')}</PanelQuestion>
          <ChoiceGrid
            options={qualities}
            value={value?.quality}
            onPick={(q) => {
              const hasHours = latest.current?.hours != null;
              defaulted.current = !hasHours && !skipDefaultHours;
              if (hasHours) write({ quality: q, hours: latest.current!.hours });
              else if (skipDefaultHours) write({ quality: q });
              else write({ quality: q, hours: DEFAULT_HOURS });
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
