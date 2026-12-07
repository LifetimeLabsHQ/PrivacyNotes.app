import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartBar, EyeSlash, Heartbeat } from './icons';
import { HoverLabel } from './HoverLabel';
import { Switch } from './Switch';
import { Button, ButtonRow, ListSearchInput, Popover, SETTINGS_EYEBROW, SETTINGS_HELP } from './ui';
import { PILL_TONE, type PillTone } from './trackerTone';
import { textMatcher } from './textMatch';
import { formatDay } from './intlFormat';
import { TrackerIcon } from './trackers/TrackerIcon';
import { moodColor } from './moodColors';
import { MoodScale } from './MoodScale';
import { TrackerPills } from './TrackerPills';
import type { DayMark, DayWellnessSummary } from './trackerFocus';
import type { TrackerDescriptor } from './wellnessTypes';
import type { FactorDef, JournalTrackerData, MedicationTemplate, TrackerSettings } from './trackerTypes';
import type { TrackerSetupTab } from './TrackerConfig';
import type { HealthMetricId } from './healthSyncTypes';

export type CalendarDayEdit = {
  dataOf: (day: string) => { data: JournalTrackerData; locked: boolean };
  onSave: (day: string, patch: JournalTrackerData) => Promise<void>;
  trackerSettings: TrackerSettings;
  onTrackerSettingsChange: (next: TrackerSettings) => void;
  medications: MedicationTemplate[];
  factors: FactorDef[];
  isPro: boolean;
  onOpenUpgrade?: () => void;
  onOpenSetup?: (tab: TrackerSetupTab, metric?: HealthMetricId) => void;
};

/**
 * The trackers the Calendar shows on its days. By default each tracked or
 * health-synced day shows one calm wellness mark beside its number (never a
 * wall of badges); pinning specific trackers in the Trackers menu shows those
 * icons/values instead. A tap opens the day's summary popover with inline
 * editing, Open/Write journal, and Statistics.
 * Spec: docs/internal/specs/tracker-focus-771.md (section 6)
 */
export type CalendarTrackers = {
  /** The trackers with data, newest logged first, stopped ones last. */
  choices: readonly { id: string; d: TrackerDescriptor; name: string; stopped: boolean }[];
  shown: readonly string[];
  onChange: (ids: string[]) => void;
  /** Single calm wellness mark per day when no specific trackers are pinned. */
  wellnessMark: boolean;
  onWellnessMarkChange: (on: boolean) => void;
  /** The marks of a day, in the order of `shown`. */
  marks: (day: string) => readonly DayMark[];
  /** Whole-day summary across all logged/synced trackers. */
  dayWellness: (day: string) => DayWellnessSummary | null;
  /** Opens Statistics, on the first tracker shown. */
  onOpenStats: () => void;
  /** Opens the journal entry a day's marks come from. */
  onOpenEntry: (id: string) => void;
  /** Opens (or creates) the day's married journal entry for writing. */
  onOpenDay: (day: string) => void;
  /** Inline editor for updating a day's check-in directly inside the popover. */
  dayEdit?: CalendarDayEdit;
};

const TONE_TEXT: Record<PillTone, string> = { good: 'text-success', bad: 'text-danger', warn: 'text-warning', neutral: 'text-pn' };

/** In a month cell, how many icons fit at each cell width: one, two from
 *  96 px, three from 124 px (the cell's inner width). The count after them says the rest. */
const CELL_STEPS = [
  { icon: '', count: '@min-[96px]/cell:hidden' },
  { icon: 'hidden @min-[96px]/cell:block', count: 'hidden @min-[96px]/cell:inline @min-[124px]/cell:hidden' },
  { icon: 'hidden @min-[124px]/cell:block', count: 'hidden @min-[124px]/cell:inline' },
] as const;

/** A day's tracker button and its popover of values (plus inline update). */
export function DayMarks({
  day,
  marks,
  summary = null,
  wellnessMark = false,
  onOpenEntry,
  onOpenDay,
  onOpenStats,
  dayEdit,
  max = 3,
  cell = false,
}: {
  day: string;
  marks: readonly DayMark[];
  summary?: DayWellnessSummary | null;
  wellnessMark?: boolean;
  onOpenEntry: (id: string) => void;
  onOpenDay?: (day: string) => void;
  onOpenStats: () => void;
  dayEdit?: CalendarDayEdit;
  max?: number;
  cell?: boolean;
}) {
  const { t } = useTranslation(['shell', 'stats', 'notes', 'common']);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const anchor = useRef<HTMLButtonElement | null>(null);

  const pinnedMode = marks.length > 0;
  const calmMode = !pinnedMode && wellnessMark && summary !== null && summary.marks.length > 0;
  if (!pinnedMode && !calmMode) return null;

  // In the popover show every value recorded on this day (pinned ones first).
  const popoverMarks = (() => {
    if (!summary) return marks;
    if (!pinnedMode) return summary.marks;
    const seen = new Set(marks.map((m) => m.id));
    return [...marks, ...summary.marks.filter((m) => !seen.has(m.id))];
  })();

  const one = marks.length === 1 ? marks[0]! : null;
  const icons = marks.slice(0, max);
  const rest = marks.length - icons.length;
  const date = formatDay(day, 'date');
  const entryId = summary?.entryId ?? marks[0]?.entryId ?? null;
  const editState = open && editing && dayEdit ? dayEdit.dataOf(day) : null;
  const canEdit = Boolean(dayEdit && (!open || !dayEdit.dataOf(day).locked));
  const close = () => { setOpen(false); setEditing(false); };
  const openJournal = () => {
    close();
    if (onOpenDay) onOpenDay(day);
    else if (entryId) onOpenEntry(entryId);
  };
  const healthSourceLabel = summary?.healthSource === 'apple'
    ? t('shell:calendar.appleHealthImport')
    : summary?.healthSource === 'google'
      ? t('shell:calendar.googleHealthImport')
      : summary?.healthSource === 'health'
        ? t('shell:calendar.healthImport')
        : null;
  const heartTipLabel = healthSourceLabel ?? t('shell:calendar.wellnessCheckIn');

  const markButton = (
    <button
      ref={anchor}
      type="button"
      data-wellness-mark={calmMode ? '' : undefined}
      aria-label={calmMode ? `${heartTipLabel}, ${date}` : t('calendar.trackersOn', { date })}
      aria-expanded={open}
      onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); setEditing(false); }}
      className={`pointer-events-auto min-w-0 inline-flex items-center gap-1 h-6 px-1 rounded-md text-meta tabular-nums transition hover:bg-pn/10 ${open ? 'bg-pn/10' : ''}`}
    >
      {calmMode && summary ? (
        <Heartbeat
          aria-hidden="true"
          weight={summary.hasManual ? 'fill' : 'regular'}
          className={`shrink-0 ${summary.mood !== null ? '' : summary.hasManual ? 'text-accent' : 'text-pn-muted'}`}
          style={summary.mood !== null ? { color: moodColor(summary.mood) } : undefined}
        />
      ) : one ? (
        <>
          <TrackerIcon d={one.d} className="shrink-0" style={{ color: one.paint }} />
          <span className={`min-w-0 truncate font-semibold ${TONE_TEXT[one.tone]}`}>{one.text}</span>
        </>
      ) : (
        cell ? (
          <>
            {marks.slice(0, CELL_STEPS.length).map((m, i) => <TrackerIcon key={m.id} d={m.d} className={`shrink-0 ${CELL_STEPS[i]!.icon}`} style={{ color: m.paint }} />)}
            {CELL_STEPS.map((step, i) => marks.length > i + 1 && <span key={i} className={`shrink-0 text-pn-muted ${step.count}`}>+{marks.length - i - 1}</span>)}
          </>
        ) : (
          <>
            {icons.map((m) => <TrackerIcon key={m.id} d={m.d} className="shrink-0" style={{ color: m.paint }} />)}
            {rest > 0 && <span className="shrink-0 text-pn-muted">+{rest}</span>}
          </>
        )
      )}
    </button>
  );

  return (
    <>
      {calmMode && !open ? (
        <HoverLabel label={heartTipLabel} position="below" className="pointer-events-auto inline-flex">
          {markButton}
        </HoverLabel>
      ) : markButton}
      <Popover
        open={open}
        anchorRef={anchor}
        onClose={close}
        title={date}
        contentKey={editing ? 'edit' : 'view'}
        className={editing ? 'w-[360px] max-w-[calc(100vw-24px)]' : 'w-80 max-w-[calc(100vw-24px)]'}
      >
        {editing && dayEdit && editState && !editState.locked ? (
          <div className="max-h-[70dvh] overflow-y-auto space-y-3">
            <MoodScale
              value={typeof editState.data.mood === 'number' ? editState.data.mood : null}
              onPick={(n) => void dayEdit.onSave(day, { mood: editState.data.mood === n ? undefined : n })}
              label={t('shell:checkIn.promptOn', { date })}
              className="w-full"
            />
            <TrackerPills
              key={day}
              variant="card"
              exclude={['mood']}
              data={editState.data}
              onChange={(next) => void dayEdit.onSave(day, next)}
              trackerSettings={dayEdit.trackerSettings}
              onSettingsChange={dayEdit.onTrackerSettingsChange}
              medications={dayEdit.medications}
              factors={dayEdit.factors}
              isPro={dayEdit.isPro}
              onOpenUpgrade={dayEdit.onOpenUpgrade}
              flow={{ onFinish: () => setEditing(false), mode: 'free' }}
              onOpenSetup={dayEdit.onOpenSetup ? (tab, metric) => { close(); dayEdit.onOpenSetup?.(tab, metric); } : undefined}
            />
            <ButtonRow className="pt-2 border-t border-divider">
              <Button action="done" onClick={() => setEditing(false)} className="w-full" />
              <Button action="open" onClick={openJournal} className="w-full">
                {summary?.hasWritten ? t('shell:calendar.openJournal') : t('shell:calendar.writeJournal')}
              </Button>
            </ButtonRow>
          </div>
        ) : (
          <>
            {healthSourceLabel && (
              <div className="mb-2.5 flex items-center gap-1.5 rounded-md border border-divider bg-surface-1 px-2.5 py-1.5 text-meta font-medium text-pn-muted">
                <Heartbeat aria-hidden="true" weight="fill" className="shrink-0 text-accent" />
                <span className="truncate">{healthSourceLabel}</span>
              </div>
            )}
            <ul className="sm:max-h-72 sm:overflow-y-auto space-y-1">
              {/* Tag lists last: their longer badges end the list. */}
              {[...popoverMarks.filter((m) => !m.tags), ...popoverMarks.filter((m) => m.tags)].map((m) => (
                <li key={m.id} className="min-w-0 text-small">
                  <div className="flex items-center gap-2 min-w-0">
                    <TrackerIcon d={m.d} className="shrink-0" style={{ color: m.d.color }} />
                    <span className="flex-1 min-w-0 truncate text-pn">{m.name}</span>
                    {!m.tags && <span className={`shrink-0 max-w-[50%] truncate rounded px-1.5 font-semibold tabular-nums ${PILL_TONE[m.tone]}`}>{m.text}</span>}
                  </div>
                  {/* A tag list (emotions, factors) is one value badge on its own
                      line under the name, never squeezed into the value column. */}
                  {m.tags && (
                    <div className="pt-1 pb-0.5">
                      <span className={`inline-block max-w-full break-words rounded px-1.5 font-semibold ${PILL_TONE[m.tone]}`}>{m.tags.join(', ')}</span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {/* Two equal columns if both labels fit on one line, stacked below each other if not. */}
            <div className="mt-3 pt-2 border-t border-divider space-y-1.5">
              <ButtonRow>
                {canEdit ? (
                  <Button action="edit" onClick={() => setEditing(true)} className="w-full" />
                ) : (
                  <Button variant="secondary" icon={<ChartBar aria-hidden="true" />} onClick={() => { close(); onOpenStats(); }} className="w-full">
                    {t('notes:settings.statsLabel')}
                  </Button>
                )}
                {(entryId || onOpenDay) && (
                  <Button action="open" onClick={openJournal} className="w-full">
                    {summary?.hasWritten ? t('shell:calendar.openJournal') : t('shell:calendar.writeJournal')}
                  </Button>
                )}
              </ButtonRow>
              {canEdit && (
                <Button variant="secondary" icon={<ChartBar aria-hidden="true" />} onClick={() => { close(); onOpenStats(); }} className="w-full">
                  {t('notes:settings.statsLabel')}
                </Button>
              )}
            </div>
          </>
        )}
      </Popover>
    </>
  );
}

/** The legend's Trackers button and its list of switches. */
export function TrackersMenu({ trackers }: { trackers: CalendarTrackers }) {
  const { t } = useTranslation(['shell', 'notes', 'stats', 'trackers']);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const anchor = useRef<HTMLButtonElement | null>(null);
  const on = new Set(trackers.shown);
  const shownChoices = trackers.choices.filter((c) => on.has(c.id));
  const match = textMatcher(query);
  const list = query.trim() ? trackers.choices.filter((c) => match(c.name) !== null) : trackers.choices;
  const label = t('notes:settings.trackersLabel');
  // Grouped as Settings > Trackers groups them: the trackers, the habit
  // questions, the medicines, then what is stopped.
  const live = list.filter((c) => !c.stopped);
  const groups = [
    { key: 'trackers', title: label, items: live.filter((c) => c.d.source !== 'medication' && !c.d.id.startsWith('habit-')) },
    { key: 'habits', title: t('trackers:labels.habits'), items: live.filter((c) => c.d.id.startsWith('habit-')) },
    { key: 'medication', title: t('trackers:labels.medication'), items: live.filter((c) => c.d.source === 'medication') },
    { key: 'stopped', title: t('stats:wellness.trackers.stopped'), items: list.filter((c) => c.stopped) },
  ].filter((g) => g.items.length > 0);
  const row = (c: CalendarTrackers['choices'][number]) => (
    <Switch
      key={c.id}
      label={<span className="flex min-w-0 items-center gap-2"><TrackerIcon d={c.d} className="shrink-0" style={{ color: c.d.color }} /><span className="truncate">{c.name}</span></span>}
      checked={on.has(c.id)}
      onChange={(next) => trackers.onChange(next ? [...trackers.shown, c.id] : trackers.shown.filter((id) => id !== c.id))}
      className="gap-2 py-1"
      labelClassName="text-small text-pn min-w-0"
    />
  );
  const active = shownChoices.length > 0 || trackers.wellnessMark;
  return (
    <>
      <HoverLabel label={label} position="below" className="@min-[560px]/calhead:[&>:last-child]:hidden">
        <button
          ref={anchor}
          type="button"
          aria-label={label}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex items-center gap-1 min-h-6 text-small transition ${active ? 'text-pn' : 'text-pn-muted'} hover:text-pn`}
        >
          {shownChoices.length ? (
            shownChoices.slice(0, 3).map((c) => <TrackerIcon key={c.id} d={c.d} style={{ color: c.d.color }} />)
          ) : (
            <Heartbeat aria-hidden="true" weight={trackers.wellnessMark ? 'fill' : 'regular'} className={trackers.wellnessMark ? 'text-accent' : ''} />
          )}
          <span aria-hidden="true" className="hidden @min-[560px]/calhead:inline">{label}</span>
        </button>
      </HoverLabel>
      <Popover open={open} anchorRef={anchor} onClose={() => { setOpen(false); setQuery(''); }} title={label} align="end">
        <div className="pb-2 mb-2 border-b border-divider">
          <Switch
            label={t('calendar.wellnessMark')}
            description={t('calendar.wellnessMarkHelp')}
            checked={trackers.wellnessMark}
            onChange={trackers.onWellnessMarkChange}
            className="gap-2 py-0.5"
            labelClassName="text-small font-medium text-pn"
          />
          {trackers.shown.length === 0 && (
            <p className={`${SETTINGS_HELP} mt-1`}>{t('calendar.pinTrackersHint')}</p>
          )}
        </div>
        <div className="sm:max-h-72 sm:overflow-y-auto space-y-0.5">
          {trackers.choices.length > 8 && (
            <div className="mb-2">
              <ListSearchInput
                value={query}
                onChange={setQuery}
                placeholder={t('calendar.findTracker')}
                ariaLabel={t('calendar.findTracker')}
              />
            </div>
          )}
          {groups.map((g) => (
            <div key={g.key} className="pt-1">
              {groups.length > 1 && <p className={`pb-1 ${SETTINGS_EYEBROW}`}>{g.title}</p>}
              {g.items.map(row)}
            </div>
          ))}
        </div>
        {/* Two equal columns if both labels fit on one line, stacked below each other if not. */}
        <ButtonRow className="mt-2 pt-2 border-t border-divider">
          <Button variant="secondary" icon={<ChartBar aria-hidden="true" />} onClick={() => { setOpen(false); trackers.onOpenStats(); }} className="w-full">{t('notes:settings.statsLabel')}</Button>
          {(trackers.shown.length > 0 || trackers.wellnessMark) && (
            <Button variant="secondary" icon={<EyeSlash aria-hidden="true" />} onClick={() => { trackers.onChange([]); trackers.onWellnessMarkChange(false); }} className="w-full">{t('calendar.trackersOff')}</Button>
          )}
        </ButtonRow>
      </Popover>
    </>
  );
}
