import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { setCheckInCardShown } from './checkInCardSwitch';
import { useSteppedWidth } from './useElementSize';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { closedMenuJustNow, type ContextMenuItem } from './ContextMenu';
import { HoverLabel } from './HoverLabel';
import { ArrowCounterClockwise, CalendarPlus, CaretLeft, CaretRight, CheckCircle, EyeSlash, Gear, Heartbeat, LockSimple, PencilSimple, SkipForward, SlidersHorizontal, X } from './icons';
import { MonthGrid } from './MonthGrid';
import { MoodScale } from './MoodScale';
import { Button, IconButton, Snackbar } from './ui';
import { TrackerPills } from './TrackerPills';
import type { TrackerSetupTab } from './TrackerConfig';
import type { HealthMetricId } from './healthSyncTypes';
import { useToday } from './ListGroupHeader';
import { formatDay } from './intlFormat';
import { journalDateOf } from './notesViewUtils';
import { shiftDay } from './schedule';
import { MoodMark } from './moodMark';
import { checkInEntry, checkInParts, checkInStreak, moodWord, setCheckInSkipped, useCheckInSkipped } from './checkIn';
import { rainConfetti } from './confettiRain';
import {
  BOOKKEEPING_KEYS,
  hasLoggedTrackers,
  hasManualTrackers,
  type FactorDef,
  type JournalTrackerData,
  type MedicationTemplate,
  type TrackerSettings,
} from './trackerTypes';
import type { CheckInSettings } from './userSettings';

/**
 * The daily check-in card at the top of Journals, and of All while Journals
 * is shown there (GitHub #439). Every tap moves the check-in forward; no tap
 * only reveals the next step:
 *
 *  - At rest the mood scale is there (`MoodScale`: 1 to 10 in the band
 *    colors), so one tap logs the mood.
 *  - That tap folds the scale into one line (the number on its chip, the
 *    band's word, Change to reopen the tiles) and opens the guided pass: the
 *    first tracker without a value opens its picker, a picker that commits
 *    opens the next one, and Next or Finish move on from the ones that take
 *    several values. The pass is always on; there is no switch for it.
 *  - Finish or Done fold the card to one line with what was
 *    logged and a short pop; a tap on that line opens the pass again.
 *
 * Every write goes through the editor's tracker handler (`onSave`), so the
 * entry, its history and its sync behave as if the entry's own pills were
 * used. An entry behind its PIN or set read-only is never read or written
 * here: the card shows a lock, and a tap opens the entry and its gate.
 * Spec: docs/internal/issues/0439.md (Spec), docs/internal/design/ui-patterns.md section 141
 */
type Props = {
  grid: boolean;
  /** On Home: every state keeps the tile, so the layout arranged in Customize
   *  is the one Home shows before and after a check-in. */
  home?: boolean;
  /** Home's placement of the tile in its grid. */
  style?: CSSProperties;
  /** Home's state of the tile: the fade while it is dragged, the ring while it is resized. */
  className?: string;
  /** Home's arranging tools (the grip tab, the resize corner), drawn in the tile. */
  controls?: ReactNode;
  /** Home's id for the tile, which its reorder finds by. */
  reorderId?: string;
  /** The live items of the open space; the card finds the day's entry here. */
  notes: readonly LocalNote[];
  /** The entry of the day the card shows, from where `onSave` looks it up:
   *  with Journals shut that is the whole store, so another day's hidden
   *  entry draws as its lock and no tap writes over it (beta #198). */
  entryOn?: (day: string) => LocalNote | undefined;
  /** Whether the PIN guards an entry right now. */
  isGated: (n: LocalNote) => boolean;
  settings: CheckInSettings;
  onSettingsChange: (next: CheckInSettings) => void;
  trackerSettings: TrackerSettings;
  onTrackerSettingsChange: (next: TrackerSettings) => void;
  medications: MedicationTemplate[];
  /** Optional controlled day (shared with a sibling MedicationCard so stepping
   *  to a past day switches both cards together). */
  day?: string;
  onDayChange?: (day: string) => void;
  /** The medication card shows under this one (MedicationCard.tsx), so the
   *  pass leaves the medication out. */
  medicationCard?: boolean;
  factors: FactorDef[];
  isPro: boolean;
  onOpenUpgrade?: () => void;
  /** Merge `patch` into the day's entry, creating the entry when there is none. */
  onSave: (day: string, patch: JournalTrackerData) => Promise<void>;
  /** Open the day's entry in the editor, creating it when there is none. */
  onOpenDay: (day: string) => void;
  onOpenSettings: () => void;
  /** Opens Settings > Trackers on a tab: the one tracker setup. */
  onOpenTrackers: (tab: TrackerSetupTab, metric?: HealthMetricId) => void;
  /** The app's context menu, so the gear's rows look like every other menu. */
  openMenu?: (
    e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void },
    items: ContextMenuItem[],
    keyboard?: boolean,
    clear?: () => { top: number; bottom: number },
    alignEnd?: boolean,
  ) => void;
};

type Notice = 'skipped' | 'hidden' | 'cleared' | null;

/** A card at least this wide puts the open tracker beside the pills, in a
 *  column of the panel's width, so Next stays at the panel's edge. */
const SPLIT = 900;

/** After Finish the card stays open this long with its success state, as
 *  long as the confetti falls, then folds to the streak line. */
const OPEN_MS = 5000;
/** How long the folded card shows the streak line after Finish, counted
 *  from the Finish. */
const CELEBRATE_MS = 10000;

export function CheckInCard(p: Props) {
  const { t } = useTranslation(['shell', 'common']);
  const today = useToday();
  const skipped = useCheckInSkipped(today);
  const [localDay, setLocalDay] = useState(today);
  const day = p.day ?? localDay;
  const setDay = (next: string) => {
    setLocalDay(next);
    p.onDayChange?.(next);
  };
  // `guided`: fresh check-in pass after picking a mood; `edit`: free-tap update
  // mode (reopening later in the day, or editing synced/no-mood trackers).
  const [flowMode, setFlowMode] = useState<'guided' | 'edit' | null>(null);
  // The tiles, reopened under the summary line with Change.
  const [scaleOpen, setScaleOpen] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  // What "Start over" cleared, so its Undo can write it back.
  const cleared = useRef<{ day: string; data: JournalTrackerData } | null>(null);
  const [popKey, setPopKey] = useState(0);
  // The reward after every Finish: the streak line on the folded card, and
  // its number moving up to today's count a beat after the fold. A counter,
  // so a Finish inside the window starts the line over.
  const [celebration, setCelebration] = useState(0);
  const [counted, setCounted] = useState(false);
  // The open success state of the first seconds, before the fold.
  const [cheering, setCheering] = useState(false);
  const [root, setRoot] = useState<HTMLLIElement | null>(null);
  const rootRef = useRef<HTMLLIElement | null>(null);
  // The prompt sits above the scale at every width. A grid tile keeps the
  // open tracker under the pills; the split layout is for the band across
  // the list.
  // Renewed only when it crosses SPLIT, so a pane resize does not redraw the card at every pixel.
  const [width] = useSteppedWidth(root, (w) => String(w >= SPLIT));
  const split = !p.grid && width >= SPLIT;

  useEffect(() => {
    if (celebration === 0) return;
    setCounted(false);
    setCheering(true);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const up = window.setTimeout(() => setCounted(true), still ? 0 : 420);
    const close = window.setTimeout(() => { setCheering(false); fold(); }, OPEN_MS);
    const end = window.setTimeout(() => { setCelebration(0); setCounted(false); }, CELEBRATE_MS);
    return () => { window.clearTimeout(up); window.clearTimeout(close); window.clearTimeout(end); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the timers belong to one celebration
  }, [celebration]);

  // A new day starts on today, at rest.
  useEffect(() => {
    setDay(today);
    setFlowMode(null);
    setCalOpen(false);
  }, [today]);

  function fold() {
    setFlowMode(null);
    setScaleOpen(false);
    setCalOpen(false);
  }

  function stepDay(delta: number) {
    const next = shiftDay(day, delta);
    if (next > today) return;
    setDay(next);
    setFlowMode(null);
    setScaleOpen(false);
    setCalOpen(false);
  }

  // Only Done and Finish fold the card. A tap outside or an Escape folded it
  // too, and a click elsewhere on the page or an Escape meant for a dialog
  // over it ended the pass the person was in the middle of.

  // A hide waits out its Undo and lands on unmount at the latest, on this
  // device's switch (checkInCardSwitch.ts).
  const pendingHide = useRef(false);
  const landHide = () => {
    if (!pendingHide.current) return;
    pendingHide.current = false;
    setCheckInCardShown(false);
  };
  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => {
      if (notice === 'hidden') landHide();
      pendingHide.current = false;
      setNotice(null);
    }, 6000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the timer belongs to the notice
  }, [notice]);
  useEffect(() => () => landHide(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only
    []);

  const journalDays = useMemo(() => {
    const days = new Set<string>();
    for (const n of p.notes) {
      if (n.type !== 'journal' || n.deleted !== 0 || n.trashed !== 0) continue;
      const d = journalDateOf(n);
      if (d) days.add(d);
    }
    return days;
  }, [p.notes]);

  // On Home a one-line state keeps its tile; `pn-checkin-line` lets a phone,
  // where nothing sits beside it, draw that tile one row tall (index.css).
  const shell = (children: ReactNode, line = false) => (
    <Shell grid={p.grid} line={line && !p.home} rootRef={rootRef} onRoot={setRoot} style={p.style} className={`${p.className ?? ''}${line && p.home ? ' pn-checkin-line' : ''}`} center={p.home} reorderId={p.reorderId}>{children}{p.controls}</Shell>
  );

  const noticeSnackbar = notice && (
    <Snackbar
      actionLabel={t('notes:editor.undo')}
      onAction={() => {
        if (notice === 'skipped') setCheckInSkipped(false);
        if (notice === 'cleared' && cleared.current) void p.onSave(cleared.current.day, cleared.current.data);
        pendingHide.current = false;
        setNotice(null);
      }}
    >
      {notice === 'skipped' ? t('checkIn.skipped') : notice === 'cleared' ? t('checkIn.cleared') : t('checkIn.hidden')}
    </Snackbar>
  );
  // Skip and hide take the card away, so the snackbar stands alone until Undo
  // runs out. Start over keeps the card so the next tap can log again at once.
  if (notice && notice !== 'cleared') return <li className="contents">{noticeSnackbar}</li>;
  if (skipped) return null;

  const entry = p.entryOn ? p.entryOn(day) : checkInEntry(p.notes, day);
  const guarded = !!entry && (p.isGated(entry) || entry.locked === 1);
  const data = (entry && !guarded ? (entry.trackers as JournalTrackerData | undefined) : undefined) ?? {};
  // While the medication card shows, the doses are that card's: a dose
  // logged there neither folds this card nor shows in its line, and Start
  // over leaves it.
  const { medications: _doses, ...rest } = data;
  const own: JournalTrackerData = p.medicationCard ? rest : data;
  const mood = typeof data.mood === 'number' ? data.mood : null;
  const logged = hasLoggedTrackers(own as Record<string, unknown>, false);
  const manualLogged = hasManualTrackers(own as Record<string, unknown>, false);
  const isToday = day === today;
  const dayLabel = formatDay(day, 'weekdayDate');
  const prompt = isToday ? t('checkIn.prompt') : t('checkIn.promptOn', { date: dayLabel });
  // The pass needs at least one tracker besides the mood (and the
  // medication, while its own card shows).
  const outOfPass: string[] = p.medicationCard ? ['mood', 'medication'] : ['mood'];
  const hasPass = p.trackerSettings.activeBuiltins.some((id) => !outOfPass.includes(id));

  const hasWrittenBody = Boolean(
    entry
      && !guarded
      && ((entry.body ?? '').trim() !== '' || (typeof data.weekReflection === 'string' && data.weekReflection.trim() !== '')),
  );

  async function pick(value: number) {
    if (mood === value) {
      // The chosen value again clears the mood: the card's undo.
      await p.onSave(day, { mood: undefined });
      return;
    }
    // A new pick ends the Undo of Start over: it would write the old day back.
    if (notice === 'cleared') setNotice(null);
    await p.onSave(day, { mood: value });
    setPopKey((k) => k + 1);
    setCalOpen(false);
    setScaleOpen(false);
    if (flowMode === 'edit') return;
    setFlowMode(hasPass ? 'guided' : null);
  }

  function finish() {
    setPopKey((k) => k + 1);
    // Only a check-in of today earns the reward: a day logged after the
    // fact builds the run but never celebrates it. The reward folds the
    // card itself, once the confetti has fallen.
    if (isToday && logged) {
      setCelebration((n) => n + 1);
      if (rootRef.current) rainConfetti(rootRef.current.getBoundingClientRect());
      return;
    }
    fold();
    if (!isToday) setDay(today);
  }

  function openGear(e: React.MouseEvent<HTMLButtonElement>) {
    if (closedMenuJustNow(e.currentTarget)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    // One menu for Journals and All. "Hide this card" is the one card switch
    // (Show check-in in the list options), off; the toast's Undo takes
    // it back.
    const items: ContextMenuItem[] = [
      { label: t('checkIn.skipToday'), icon: <SkipForward />, onSelect: () => { fold(); setCheckInSkipped(true); setNotice('skipped'); } },
      { label: t('checkIn.anotherDay'), icon: <CalendarPlus />, onSelect: () => setCalOpen(true) },
      { label: t('checkIn.chooseTrackers'), icon: <SlidersHorizontal />, onSelect: () => p.onOpenTrackers('trackers') },
      // Clears the mood and every tracker value of the day; the entry's text
      // and its bookkeeping (the date) stay. The notice offers Undo, which writes them back.
      ...(logged ? [{ label: t('checkIn.startOver'), icon: <ArrowCounterClockwise />, onSelect: () => {
        const keep = { ...own };
        const patch: JournalTrackerData = {};
        for (const key of Object.keys(own)) {
          if (BOOKKEEPING_KEYS.has(key)) delete (keep as Record<string, unknown>)[key];
          else (patch as Record<string, unknown>)[key] = undefined;
        }
        cleared.current = { day, data: keep };
        void p.onSave(day, patch);
        fold();
        setNotice('cleared');
      } }] : []),
      { type: 'separator' },
      { label: t('checkIn.hide'), icon: <EyeSlash />, onSelect: () => { fold(); pendingHide.current = true; setNotice('hidden'); } },
      { label: t('contextMenu.settings'), icon: <Gear />, onSelect: p.onOpenSettings },
    ];
    p.openMenu?.(
      { clientX: rtl ? r.left : r.right, clientY: r.bottom + 4, preventDefault: () => {}, stopPropagation: () => {} },
      items,
      e.detail === 0,
      undefined,
      !rtl,
    );
  }

  const gear = <CardGear label={t('checkIn.options')} onClick={openGear} />;

  // Another day: step back/forward one day in a tap, click the date chip to
  // pick any day from the month grid, or hit X to return to today.
  const dayChip = !isToday && (
    <span className="shrink-0 inline-flex items-center gap-0.5 rounded-full border border-accent/50 ps-2 pe-1 h-7 text-small font-medium text-accent whitespace-nowrap">
      <button
        type="button"
        onClick={() => setCalOpen((o) => !o)}
        aria-expanded={calOpen}
        aria-label={t('checkIn.anotherDay')}
        className="px-0.5 rounded hover:underline"
      >
        {dayLabel}
      </button>
      <button
        type="button"
        onClick={() => { setDay(today); fold(); }}
        aria-label={t('checkIn.backToToday')}
        className="inline-flex items-center justify-center w-5 h-5 rounded-full hover:bg-accent/15"
      >
        <X size={11} aria-hidden="true" />
      </button>
    </span>
  );

  const dayControls = (
    <span className="shrink-0 inline-flex items-center gap-0.5">
      <IconButton label={t('calendar.previousDay')} position="below" onClick={() => stepDay(-1)}>
        <CaretLeft aria-hidden="true" />
      </IconButton>
      {dayChip}
      {!isToday && (
        <IconButton label={t('calendar.nextDay')} position="below" onClick={() => stepDay(1)}>
          <CaretRight aria-hidden="true" />
        </IconButton>
      )}
    </span>
  );

  const calendar = calOpen && (
    <div className="mt-2 max-w-[300px]">
      <MonthGrid
        wide
        marked={{ has: (d) => journalDays.has(d) }}
        selected={day}
        initialMonth={day}
        weeks={6}
        wheelStep={false}
        onPick={(d) => { setDay(d); setCalOpen(false); setFlowMode(null); }}
      />
    </div>
  );

  const scale = (
    <MoodScale
      value={mood}
      onPick={(n) => void pick(n)}
      label={prompt}
      // Full width in the band across a list and in a Home card, whose size
      // is the person's choice; a grid tile keeps the cap.
      className={p.grid && !p.home ? 'w-full max-w-[420px]' : 'w-full'}
    />
  );

  // An entry the PIN or read-only guards: a lock, and the way to the entry.
  if (guarded) {
    return shell(
      <div className="flex items-center gap-2 min-h-8">
        <button
          type="button"
          onClick={() => p.onOpenDay(day)}
          className="min-w-0 flex-1 flex items-center gap-2 text-start text-compact text-pn-muted"
        >
          <span className="min-w-0 truncate">{isToday ? t('checkIn.locked') : t('checkIn.lockedOn', { date: dayLabel })}</span>
          <LockSimple aria-hidden="true" className="shrink-0" />
        </button>
        {dayControls}
        {gear}
      </div>,
      true,
    );
  }

  // The streak of the reward: today's count, and the last seven days as dots
  // with today last, so a run of any length keeps one width. The count and
  // today's dot move up a beat after Finish.
  const streak = celebration > 0 && isToday ? checkInStreak(p.notes, today, p.isGated) : null;
  const streakLabel = streak && (streak.run <= 1
    ? t('checkIn.streakFirst')
    : t('checkIn.streak', { n: counted ? streak.run : streak.run - 1 }));
  const streakDots = streak && (
    <span className="flex gap-1" aria-hidden="true">
      {streak.week.map((on, i) => {
        const lit = i === 6 ? on && counted : on;
        return <span key={i} className={`h-2 w-2 rounded-full ${lit ? 'bg-success' : 'bg-divider'} ${i === 6 && lit ? 'pn-pop' : ''}`} />;
      })}
    </span>
  );

  // Folded: what was logged, on one line, with an explicit Update button so
  // morning check-ins never read as finished or locked for the rest of the day.
  // A tap anywhere on the summary also opens free-edit mode (even with no mood).
  const parts = logged ? checkInParts(own, p.trackerSettings, p.factors) : [];
  if (flowMode === null && manualLogged && (mood !== null || parts.length > 0)) {
    return shell(
      <>
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-h-8">
            <button
              type="button"
              onClick={() => setFlowMode('edit')}
              aria-label={t('checkIn.edit')}
              className="min-w-[7rem] flex-1 flex items-center gap-2 text-start text-compact"
            >
              {mood !== null && <MoodMark mood={mood} size={p.home ? 36 : 26} />}
              {streak ? (
                <span className="min-w-0 leading-tight">
                  <span className="block truncate font-semibold text-pn">{streakLabel}</span>
                  <span className="mt-1 block">{streakDots}</span>
                </span>
              ) : (
                <>
                  {mood !== null && <span className="truncate font-semibold text-pn">{moodWord(mood)}</span>}
                  {mood === null && parts.length > 0 && <span className="min-w-0 truncate text-pn-muted">{parts.join(' · ')}</span>}
                </>
              )}
              <CheckCircle size={streak ? 22 : 16} weight="fill" aria-hidden="true" key={popKey} className={`shrink-0 text-success ${popKey ? 'pn-pop' : ''}`} />
            </button>
            <span className="ms-auto flex shrink-0 items-center gap-0.5">
              {!streak && (
                <IconButton
                  label={t('common:actions.edit')}
                  position="below-end"
                  onClick={() => setFlowMode('edit')}
                >
                  <PencilSimple aria-hidden="true" />
                </IconButton>
              )}
              {!streak && dayControls}
              {gear}
            </span>
          </div>
          {!streak && mood !== null && parts.length > 0 && (
            <button
              type="button"
              onClick={() => setFlowMode('edit')}
              aria-label={t('checkIn.edit')}
              className="min-w-0 text-start text-small text-pn-muted line-clamp-2 hover:text-pn transition"
            >
              {parts.join(' · ')}
            </button>
          )}
        </div>
        {calendar}
      </>,
      true,
    );
  }

  // At rest the scale is there to tap; when updating or in a pass, the link
  // opens the day's married journal entry (saying "Open" once text exists).
  const inPass = flowMode !== null && (mood !== null || flowMode === 'edit');
  const isEdit = flowMode === 'edit';
  const writeLink = inPass && (
    <button
      type="button"
      onClick={() => p.onOpenDay(day)}
      className="min-w-0 truncate text-compact text-accent hover:underline"
    >
      {hasWrittenBody
        ? (isToday ? t('checkIn.openJournalToday') : t('checkIn.openJournalOn', { date: dayLabel }))
        : (isToday ? t('checkIn.write') : t('checkIn.writeOn', { date: dayLabel }))}
    </button>
  );
  // The success state while the confetti falls: the big check, the words and
  // the streak, where the step bar and the open panel were.
  const cheer = cheering && streak && (
    <div role="status" className={`flex items-center gap-3.5 pb-1 ${split ? '' : 'mt-4 border-t border-divider pt-3'}`}>
      <CheckCircle size={56} weight="fill" aria-hidden="true" className="shrink-0 text-success pn-pop" />
      <span className="min-w-0 leading-tight">
        <span className="block text-title font-semibold text-pn">{t('checkIn.allDone')}</span>
        <span className="mt-0.5 block text-compact text-pn-muted">{t('checkIn.niceWork')}</span>
        <span className="mt-1.5 flex items-center gap-2 text-small text-pn-muted">
          <span key={counted ? 'now' : 'before'} className={`inline-block ${counted ? 'pn-pop' : ''}`}>{streakLabel}</span>
          {streakDots}
        </span>
      </span>
    </div>
  );
  // In guided mode the step bar carries Done beside Next; in free-edit mode
  // (or when there is no step bar) Done sits in the bottom footer row opposite
  // the journal link so the compact summary header stays uncluttered at every
  // pane and phone width.
  const pills = inPass && hasPass;
  const showFooterDone = inPass && (isEdit || !pills) && !cheering;
  const promptLine = <span className="min-w-0 text-compact font-medium text-pn leading-snug">{prompt}</span>;
  const summary = inPass && (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-h-8">
      {mood !== null ? (
        <div className="min-w-[7rem] flex-1 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setScaleOpen((o) => !o)}
            aria-expanded={scaleOpen}
            aria-label={t('checkIn.change')}
            className="shrink-0 rounded-md outline-none transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-accent"
          >
            <MoodMark mood={mood} size={28} className={scaleOpen ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface-2' : ''} />
          </button>
          <button
            type="button"
            onClick={() => setScaleOpen((o) => !o)}
            aria-expanded={scaleOpen}
            className="min-w-0 flex-1 text-start leading-tight"
          >
            <span className="block truncate text-compact font-semibold text-pn">{moodWord(mood)}</span>
            {isEdit ? (
              <span className="block truncate text-meta text-accent">{t('checkIn.change')}</span>
            ) : (
              <span className="flex items-center gap-1 text-meta text-success">
                <CheckCircle weight="fill" aria-hidden="true" key={popKey} className={popKey ? 'pn-pop' : ''} />
                {t('checkIn.saved')}
              </span>
            )}
          </button>
        </div>
      ) : (
        <div className="min-w-[7rem] flex-1 flex items-center gap-2">
          <Button action="add" variant="secondary" onClick={() => setScaleOpen((o) => !o)} className="whitespace-nowrap">
            {t('checkIn.addMood')}
          </Button>
        </div>
      )}
      <span className="ms-auto flex shrink-0 items-center gap-0.5">
        {!isToday && dayControls}
        {gear}
      </span>
    </div>
  );

  // Passive phone Health Sync metrics already on this day before manual check-in.
  const syncedStrip = !manualLogged && parts.length > 0 && (
    <div className="mt-2 pt-2 border-t border-divider flex items-center gap-2 min-w-0">
      <button
        type="button"
        onClick={() => setFlowMode('edit')}
        className="min-w-0 flex-1 flex items-center gap-1.5 rounded-md py-0.5 text-start text-small text-pn-muted hover:text-pn transition"
      >
        <Heartbeat aria-hidden="true" className="shrink-0 text-accent" />
        <span className="min-w-0 truncate">
          <span className="font-medium text-pn">{t('checkIn.syncedPrefix')}</span>{' '}
          {parts.join(' · ')}
        </span>
      </button>
      <IconButton
        label={t('common:actions.edit')}
        position="below-end"
        onClick={() => setFlowMode('edit')}
      >
        <PencilSimple aria-hidden="true" />
      </IconButton>
    </div>
  );

  return shell(
    <>
      {notice === 'cleared' && noticeSnackbar}
      {inPass ? (
        <>
          {summary}
          {scaleOpen && <div className="pt-2">{scale}</div>}
          {!pills && cheer}
        </>
      ) : (
        // The prompt, the scale and the gear sit as one block in the middle
        // of the card, the gear above the 10, like the calendar below it. On
        // Home the block takes the card's whole box, and the tiles grow with
        // its height (`pn-checkin-rest` in index.css); it never asks Home
        // for rows of its own (`data-fill-box`).
        <div
          data-fill-box={p.home ? '' : undefined}
          className={`@container/checkin group/checkin w-full ${p.home ? 'pn-checkin-rest flex min-h-0 flex-1 flex-col justify-center' : `mx-auto my-auto ${p.grid ? 'max-w-[420px]' : ''}`}`}
        >
          <div className="relative flex flex-wrap items-center gap-x-2 gap-y-1 min-h-8">
            {promptLine}
            <span className="ms-auto flex shrink-0 items-center gap-0.5">
              {dayControls}
              {gear}
            </span>
          </div>
          {/* At rest the tiles are one neutral color, so the bands do not sit
              on every theme all day; a hover or the keyboard on the card
              shows them, and so does the open card after a pick. */}
          <div className="pt-1.5 [--pn-tile-shown:var(--color-surface-0)] group-hover/checkin:[--pn-tile-shown:initial] group-focus-within/checkin:[--pn-tile-shown:initial]">{scale}</div>
          {syncedStrip}
        </div>
      )}
      {calendar}
      {pills && (
        // While the success state shows, the pills are there to look at only.
        <div className="pt-2.5" inert={cheering || undefined}>
          <TrackerPills
            key={`${day}:${flowMode}`}
            variant="card"
            exclude={outOfPass}
            data={data}
            onChange={(next) => void p.onSave(day, next)}
            trackerSettings={p.trackerSettings}
            onSettingsChange={p.onTrackerSettingsChange}
            medications={p.medications}
            factors={p.factors}
            isPro={p.isPro}
            onOpenUpgrade={p.onOpenUpgrade}
            flow={{
              onFinish: isEdit ? fold : finish,
              mode: isEdit ? 'free' : 'guided',
              extra: showFooterDone ? undefined : writeLink,
              done: cheer || undefined,
            }}
            onOpenSetup={p.onOpenTrackers}
            split={split}
          />
        </div>
      )}
      {showFooterDone && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
          {writeLink}
          <Button action="done" variant="secondary" onClick={isEdit ? fold : finish} className="ms-auto shrink-0">
            {t('common:actions.done')}
          </Button>
        </div>
      )}
    </>,
  );
}

/** The options button at the end of a card's top row. In a narrow prompt
 *  row (a `@container/checkin` under 240px) a mouse reveals it on hover, over
 *  the end of the prompt, so the question keeps the whole row; a finger
 *  always sees it. The negative end margin puts the glyph, not the button's
 *  padding, on the edge the tiles end at (8px of a 32px button, 12px of a
 *  40px one). */
export function CardGear({ label, onClick }: { label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <span className="shrink-0 -me-2 [@media(hover:none)]:-me-3 rounded-md bg-surface-2 transition-opacity @max-[239.98px]/checkin:[@media(hover:hover)]:absolute @max-[239.98px]/checkin:[@media(hover:hover)]:end-0 @max-[239.98px]/checkin:[@media(hover:hover)]:opacity-0 @max-[239.98px]/checkin:[@media(hover:hover)]:group-hover/checkin:opacity-100 @max-[239.98px]/checkin:[@media(hover:hover)]:focus-within:opacity-100">
      <HoverLabel label={label} position="below-end">
        <button
          type="button"
          onClick={onClick}
          aria-label={label}
          aria-haspopup="menu"
          className="inline-flex items-center justify-center w-8 h-8 [@media(hover:none)]:w-10 [@media(hover:none)]:h-10 rounded-md text-pn-muted hover:text-pn-soft hover:bg-pn/5 transition"
        >
          <Gear aria-hidden="true" />
        </button>
      </HoverLabel>
    </span>
  );
}


/** The card's frame, for this card and the medication card under it
 *  (MedicationCard.tsx): a band across the list. In the grid it is a tile two
 *  columns wide that the other tiles fill in around (the span is in
 *  index.css), and a one-line state is a strip across the grid, so a short
 *  line never sits in a tall empty tile. Home keeps the tile (`home`). */
export function Shell({ grid, line, rootRef, onRoot, style, className, center = false, reorderId, children }: { grid: boolean; line: boolean; rootRef: RefObject<HTMLLIElement | null>; onRoot: (el: HTMLLIElement | null) => void; style?: CSSProperties; className?: string; center?: boolean; reorderId?: string; children: ReactNode }) {
  return (
    <li
      style={style}
      data-reorder-id={reorderId}
      ref={(el) => {
        rootRef.current = el;
        onRoot(el);
      }}
      data-checkin-card=""
      className={
        grid
          ? `${line ? 'col-span-full' : 'pn-grid-checkin flex flex-col'} relative${center ? ' justify-center' : ''} min-w-0 rounded-xl border border-divider bg-surface-2 px-3 py-2.5 ${className ?? ''}`
          : 'min-w-0 px-4 py-2.5 bg-surface-2 border-b border-divider'
      }
    >
      {children}
    </li>
  );
}
