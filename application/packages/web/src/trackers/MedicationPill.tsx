import { useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SKIP_REASONS,
  activeMedications,
  type MedicationDose,
  type MedicationLogEntry,
  type MedicationStatus,
  type MedicationTemplate,
  type SkipReason,
} from '../trackerTypes';
import { PillShell } from './PillShell';
import { MedicationGlyph, TRACKER_ICONS } from './icons';
import { PanelQuestion, chipClass } from './panelUI';
import { ArrowCounterClockwise, CalendarBlank, Check, Clock, Gear, Plus, SkipForward, X } from '../icons';
import { HoverLabel } from '../HoverLabel';
import { ActionItem, Group, OptionsMenu } from '../OptionsMenu';
import { TimeInput } from '../TimeInput';
import { isTouchOnly } from '../touchOnly';
import { Badge, CloseButton } from '../ui';
import { formatDay, toLocalIso } from '../intlFormat';
import { hhmm } from '../localDate';
import { timeLabel } from '../JournalCalendar';
import { useTrackerHistory } from '../trackerLastLogged';
import {
  LOW_SUPPLY_DAYS,
  daysLeft,
  doseLogId,
  groupScheduledDoses,
  historyDaysOf,
  logsOf,
  medicationRowsOn,
  newDoseId,
  runsOutOn,
  setDoseTakenAt,
  shiftClockTime,
  splitScheduledGroups,
  supplyLeft,
  takenOfRows,
  upcomingAfterTaken,
  type ScheduledDoseItem,
} from '../medicationDoses';

type RowsProps = {
  value?: MedicationLogEntry[];
  /** The entry's day; today when the entry carries none. */
  day?: string;
  onChange: (v: MedicationLogEntry[]) => void;
  templates: MedicationTemplate[];
  /** Opens Settings > Trackers > Medication: the one place medications are
   *  added, edited and removed. */
  onEditMedications?: () => void;
  /** Pro or the demo: the low-supply badge shows (section 6.7). */
  supplyUnlocked?: boolean;
  readOnly?: boolean;
};

/**
 * Medication pill - flat checklist grouped by time of day (Morning, Afternoon,
 * Evening, Anytime, As needed), with a one-tap check circle, quiet Skip with
 * inline reason chips, Take all per time group, and inline low-supply badges.
 * It only logs: medications are added, edited and removed in Settings >
 * Trackers > Medication, which "Change these medications" opens.
 * Spec: docs/internal/mood-wellness-tracker.md section 6.7
 */
export function MedicationPill({ expanded, onToggle, ...rest }: RowsProps & { expanded: boolean; onToggle: () => void }) {
  const { t } = useTranslation('trackers');
  const history = useTrackerHistory();
  const today = toLocalIso(new Date());
  const entryDay = rest.day ?? today;
  const rows = medicationRowsOn(rest.templates, rest.value, entryDay, historyDaysOf(history), today);
  // The count on the pill.
  const { expected, taken } = takenOfRows(rows, rest.value);
  const filledLabel =
    expected === 0
      ? undefined
      : taken === expected
        ? t('medication.takenCount', { count: taken })
        : `${taken}/${expected}`;

  return (
    <PillShell
      label={t('labels.meds')}
      filled={rows.length > 0 && (rest.value?.length ?? 0) > 0}
      expanded={expanded}
      onToggle={onToggle}
      filledLabel={filledLabel}
      icon={TRACKER_ICONS.medication}
      readOnly={rest.readOnly}
    >
      <MedicationRows {...rest} />
    </PillShell>
  );
}

/** The pill's panel: the question, the time-grouped checklist and as-needed
 *  rows. The medication card shows it without the question (`bare`). */
export function MedicationRows({
  value,
  day,
  onChange,
  templates,
  onEditMedications,
  supplyUnlocked = false,
  readOnly,
  bare = false,
}: RowsProps & { bare?: boolean }) {
  const { t } = useTranslation('trackers');
  const history = useTrackerHistory();
  const [editing, setEditing] = useState<{ logId: string; scheduledTime?: string } | null>(null);
  const timeAnchorRef = useRef<HTMLElement | null>(null);

  const today = toLocalIso(new Date());
  const entryDay = day ?? today;
  const isToday = entryDay === today;
  const supplyDays = historyDaysOf(history);
  const rows = medicationRowsOn(templates, value, entryDay, supplyDays, today);
  const upcoming = upcomingAfterTaken(templates, entryDay, supplyDays, value, today);
  const hasAny = activeMedications(templates).length > 0;
  const scheduledGroups = groupScheduledDoses(rows);
  const prnRows = rows.filter((r) => r.asNeeded);

  const toggleTimeMenu = (logId: string, anchor: HTMLButtonElement, scheduledTime?: string) => {
    if (editing?.logId === logId) {
      setEditing(null);
      return;
    }
    timeAnchorRef.current = anchor;
    setEditing({ logId, scheduledTime });
  };

  const setTakenAt = (logId: string, at: string | null) => {
    const next = setDoseTakenAt(value, logId, at);
    if (next !== value) onChange(next);
  };

  const editingLog = editing && !readOnly
    ? value?.find((e) => e.medicationId === editing.logId && e.status === 'taken')
    : undefined;

  const setStatus = (logId: string, status: MedicationStatus) => {
    const current = value ?? [];
    const idx = current.findIndex((e) => e.medicationId === logId);
    // A Taken tap on today's entry records when; a tap on another day does
    // not, because the time it happened is unknown.
    // `ts` lets the merge keep the newer of two taps on one dose.
    const entry: MedicationLogEntry = { medicationId: logId, status, ...(status === 'taken' && isToday ? { at: hhmm(new Date()) } : {}), ts: new Date().toISOString() };
    if (idx < 0) {
      onChange([...current, entry]);
      return;
    }
    // Tapping the status a medication already carries clears it.
    const next = [...current];
    if (current[idx]!.status === status) {
      next.splice(idx, 1);
    } else {
      next[idx] = entry;
    }
    onChange(next);
  };

  /** Mark every untaken dose in a time group as taken in one atomic write,
   *  leaving already-taken doses and their timestamps untouched. */
  const takeGroup = (items: readonly ScheduledDoseItem[]) => {
    const now = new Date();
    const at = isToday ? hhmm(now) : undefined;
    const ts = now.toISOString();
    const next = [...(value ?? [])];
    let changed = false;
    for (const item of items) {
      const idx = next.findIndex((e) => e.medicationId === item.logId);
      if (idx >= 0 && next[idx]!.status === 'taken') continue;
      const entry: MedicationLogEntry = { medicationId: item.logId, status: 'taken', ...(at ? { at } : {}), ts };
      if (idx < 0) next.push(entry);
      else next[idx] = entry;
      changed = true;
    }
    if (changed) onChange(next);
  };

  const setReason = (logId: string, reason: SkipReason) => {
    const current = value ?? [];
    onChange(current.map((e) => {
      if (e.medicationId !== logId) return e;
      const ts = new Date().toISOString();
      if (e.reason === reason) { const { reason: _, ...rest } = e; return { ...rest, ts }; }
      return { ...e, reason, ts };
    }));
  };

  // An as-needed dose is a fact of its own, with its own id, so two devices
  // that each log one keep both.
  const logDose = (medId: string) => {
    onChange([...(value ?? []), { medicationId: doseLogId(medId, newDoseId()), status: 'taken', ...(isToday ? { at: hhmm(new Date()) } : {}), ts: new Date().toISOString() }]);
  };
  const removeDose = (logId: string) => onChange((value ?? []).filter((e) => e.medicationId !== logId));

  /** Log an after-last-dose medication early on `entryDay`, resetting its interval from this day. */
  const takeEarly = (med: MedicationTemplate, doses: readonly MedicationDose[]) => {
    const now = new Date();
    const at = isToday ? hhmm(now) : undefined;
    const ts = now.toISOString();
    const next = [...(value ?? [])];
    for (const d of doses) {
      const logId = doseLogId(med.id, d.id);
      const entry: MedicationLogEntry = { medicationId: logId, status: 'taken', ...(at ? { at } : {}), ts };
      const idx = next.findIndex((e) => e.medicationId === logId);
      if (idx < 0) next.push(entry);
      else next[idx] = entry;
    }
    onChange(next);
  };

  // Low-supply map (Pro or demo): attached inline to the medication's first
  // scheduled dose row so the warning sits right on the medication it names.
  const lowByMed = new Map<string, { left: number; tip: string }>();
  if (supplyUnlocked) {
    for (const { med } of rows) {
      if (lowByMed.has(med.id)) continue;
      const count = supplyLeft(med, supplyDays);
      const left = daysLeft(med, count);
      if (left !== null && left < LOW_SUPPLY_DAYS) {
        const date = runsOutOn(med, count, today);
        const tip = date
          ? t('medication.lowSupplyOn', { name: med.name, count: left, date: formatDay(date, 'date') })
          : t('medication.lowSupply', { name: med.name, count: left });
        lowByMed.set(med.id, { left, tip });
      }
    }
  }
  const shownLow = new Set<string>();

  // Hide the redundant "Anytime" label when a single untimed medication is the
  // only thing in the list; show headers whenever timed groups, Take all, or
  // multiple sections exist.
  const showScheduledHeader = (group: ScheduledDoseItem['group'], count: number) =>
    group !== 'anytime' || scheduledGroups.length > 1 || prnRows.length > 0 || count > 1;

  const twoColGroups = scheduledGroups.length >= 2;
  const twoColSingleGroup = scheduledGroups.length === 1 && scheduledGroups[0]!.items.length >= 2;
  const twoColPrn = prnRows.length >= 2;
  const [leftGroups, rightGroups] = twoColGroups ? splitScheduledGroups(scheduledGroups) : [scheduledGroups, []];

  const renderGroup = ({ group, items }: { group: ScheduledDoseItem['group']; items: ScheduledDoseItem[] }, itemGrid: boolean) => {
    const untaken = items.filter((item) => value?.find((e) => e.medicationId === item.logId)?.status !== 'taken').length;
    const header = showScheduledHeader(group, items.length);
    const compactWide = twoColGroups || itemGrid;
    return (
      <div key={group} className="flex flex-col min-w-0">
        {header && (
          <div className="flex items-center justify-between gap-2 pb-1">
            <span className="text-meta font-semibold text-pn-muted">{t(`medication.groups.${group}`)}</span>
            {!readOnly && items.length > 1 && untaken > 0 && (
              <button
                type="button"
                onClick={() => takeGroup(items)}
                className="text-meta font-medium text-accent hover:underline shrink-0"
              >
                {t('medication.takeAll')}
              </button>
            )}
          </div>
        )}
        <div className={itemGrid ? 'grid grid-cols-1 @[28rem]/meds:grid-cols-2 @[28rem]/meds:gap-x-6 divide-y divide-divider/60 @[28rem]/meds:divide-y-0' : 'flex flex-col divide-y divide-divider/60'}>
          {items.map((item, idx) => {
            const { med, dose, index, total, logId, afterTaken } = item;
            const log = value?.find((e) => e.medicationId === logId);
            const taken = log?.status === 'taken';
            const skipped = log?.status === 'skipped';
            const strength = strengthOn(med, entryDay);
            const when = dose.time ? timeLabel(entryDay, dose.time) : total > 1 ? t('medication.doseN', { n: index + 1 }) : '';
            const afterOverdue = !taken && !!afterTaken && afterTaken.overdueDays > 0;
            const afterNext = taken && !!afterTaken && afterTaken.takenOnDay && afterTaken.nextDay && index === 0;
            const sub = [
              strength,
              taken && log?.at
                ? t('medication.takenAt', { time: timeLabel(entryDay, log.at) })
                : [
                    afterOverdue ? t('medication.dueDate', { date: formatDay(afterTaken.dueDay, 'tile') }) : '',
                    when,
                    !taken && afterTaken ? t('medication.resetsTimer', { count: afterTaken.interval }) : '',
                  ].filter(Boolean).join(' · '),
            ].filter(Boolean).join(' · ');
            const low = !shownLow.has(med.id) ? lowByMed.get(med.id) : undefined;
            if (low) shownLow.add(med.id);
            const doseAria = when ? `${med.name}, ${when}` : med.name;
            const isEditingTime = editing?.logId === logId && !!editingLog;
            const circleStyle: CSSProperties | undefined = !taken && !skipped && med.color
              ? { borderColor: med.color, backgroundColor: `color-mix(in srgb, ${med.color} 14%, transparent)`, color: med.color }
              : undefined;

            return (
              <div key={logId} className={`group/med min-w-0 ${itemGrid && idx >= 2 ? '@[28rem]/meds:border-t @[28rem]/meds:border-divider/60' : ''}`}>
                <div className="flex items-center gap-2.5 py-1.5 px-1 -mx-1 rounded-lg transition-colors hover:bg-pn/[0.04]">
                  <button
                    type="button"
                    disabled={readOnly}
                    aria-pressed={taken}
                    aria-label={`${doseAria} - ${t('medication.taken')}`}
                    onClick={() => !readOnly && setStatus(logId, 'taken')}
                    style={circleStyle}
                    className={`w-[22px] h-[22px] shrink-0 rounded-full border-[1.75px] inline-flex items-center justify-center transition ${
                      taken
                        ? 'border-success bg-success text-white'
                        : skipped
                          ? 'border-warning bg-warning/15 text-warning'
                          : med.color
                            ? ''
                            : 'border-accent bg-accent/10 text-accent'
                    } ${readOnly ? 'cursor-default' : 'active:scale-90'}`}
                  >
                    {taken ? (
                      <Check weight="bold" size={12} aria-hidden="true" />
                    ) : skipped ? (
                      <SkipForward size={11} aria-hidden="true" />
                    ) : !readOnly ? (
                      <Check weight="bold" size={11} aria-hidden="true" className="opacity-0 group-hover/med:opacity-45 transition-opacity" />
                    ) : null}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        disabled={readOnly}
                        aria-pressed={taken}
                        onClick={() => !readOnly && setStatus(logId, 'taken')}
                        className={`min-w-0 truncate text-start text-compact font-medium ${taken ? 'text-pn-muted line-through decoration-pn-muted/45' : skipped ? 'text-pn-muted' : 'text-pn'} ${readOnly ? 'cursor-default' : ''}`}
                      >
                        {med.name}
                      </button>
                      {afterOverdue && (
                        <Badge tone="warning">
                          <span className="whitespace-nowrap">{t('medication.overdueShort', { count: afterTaken.overdueDays })}</span>
                        </Badge>
                      )}
                      {afterNext && (
                        <Badge tone="success">
                          <span className="whitespace-nowrap">{t('medication.nextInDays', { count: afterTaken.daysUntil, date: formatDay(afterTaken.nextDay!, 'tile') })}</span>
                        </Badge>
                      )}
                      {low && (
                        <HoverLabel label={low.tip} className="shrink-0">
                          <Badge tone="warning">
                            <span className="whitespace-nowrap">{t('medication.daysLeftShort', { count: low.left })}</span>
                          </Badge>
                        </HoverLabel>
                      )}
                    </div>
                    {taken && !readOnly ? (
                      <div className="flex items-center gap-1 min-w-0 text-meta text-pn-muted">
                        {strength && (
                          <>
                            <span className="min-w-0 truncate">{strength}</span>
                            <span aria-hidden="true" className="shrink-0">·</span>
                          </>
                        )}
                        <button
                          type="button"
                          aria-expanded={isEditingTime}
                          aria-haspopup="dialog"
                          aria-label={log?.at ? t('medication.editTakenTime', { name: med.name, time: timeLabel(entryDay, log.at) }) : t('medication.addTakenTime', { name: med.name })}
                          onClick={(e) => toggleTimeMenu(logId, e.currentTarget, dose.time)}
                          className={`shrink-0 inline-flex items-center gap-1 px-1 -ms-1 rounded text-meta tabular-nums transition-colors ${
                            isEditingTime
                              ? 'bg-accent/10 text-accent'
                              : log?.at
                                ? 'text-pn-soft font-medium underline decoration-dotted decoration-pn-muted/50 underline-offset-2 hover:bg-accent/10 hover:text-accent hover:no-underline'
                                : 'text-pn-muted hover:bg-accent/10 hover:text-accent'
                          }`}
                        >
                          <Clock size={12} aria-hidden="true" className="shrink-0" />
                          <span>{log?.at ? timeLabel(entryDay, log.at) : t('medication.addTimeShort')}</span>
                        </button>
                      </div>
                    ) : sub ? (
                      <button
                        type="button"
                        disabled={readOnly}
                        aria-pressed={taken}
                        onClick={() => !readOnly && setStatus(logId, 'taken')}
                        className={`block max-w-full truncate text-start text-meta text-pn-muted ${readOnly ? 'cursor-default' : ''}`}
                      >
                        {sub}
                      </button>
                    ) : null}
                  </div>
                  {!readOnly && (
                    <HoverLabel label={skipped ? t('medication.skipped') : t('medication.skip')} position="above-end">
                      <button
                        type="button"
                        aria-pressed={skipped}
                        aria-label={`${doseAria} - ${skipped ? t('medication.skipped') : t('medication.skip')}`}
                        onClick={() => setStatus(logId, 'skipped')}
                        className={`shrink-0 inline-flex items-center justify-center gap-1 h-7 px-1.5 ${compactWide ? '@[18rem]/meds:px-2 @[28rem]/meds:px-1.5' : '@[18rem]/meds:px-2'} rounded-md text-meta font-medium transition ${
                          skipped
                            ? 'bg-warning/15 text-warning'
                            : 'text-pn-muted opacity-65 group-hover/med:opacity-100 [@media(hover:none)]:opacity-90 hover:bg-pn/10 hover:text-pn'
                        }`}
                      >
                        <SkipForward aria-hidden="true" />
                        <span className={`hidden @[18rem]/meds:inline ${compactWide ? '@[28rem]/meds:hidden' : ''}`}>{skipped ? t('medication.skipped') : t('medication.skip')}</span>
                      </button>
                    </HoverLabel>
                  )}
                </div>
                {skipped && !readOnly && (
                  <div role="group" aria-label={t('medication.skipWhy')} className="flex flex-wrap items-center gap-1.5 pb-2 ps-8 @max-[16rem]/meds:ps-1">
                    <span className="text-meta text-pn-muted me-0.5">{t('medication.skipWhy')}</span>
                    {SKIP_REASONS.map((r) => (
                      <button key={r} type="button" aria-pressed={log.reason === r} onClick={() => setReason(logId, r)} className={chipClass(log.reason === r)}>
                        {t(`medication.reasons.${r}`)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className={`@container/meds flex flex-col gap-2.5 ${bare ? '' : 'max-w-[460px]'}`}>
      {!bare && <PanelQuestion>{t('medication.prompt')}</PanelQuestion>}
      {onEditMedications && !readOnly && !bare && (
        <button
          type="button"
          onClick={onEditMedications}
          className="-mt-3 mb-0.5 self-start inline-flex items-center gap-1.5 text-small font-medium text-accent hover:underline"
        >
          <Gear aria-hidden="true" />
          {t(hasAny ? 'medication.editList' : 'medication.add')}
        </button>
      )}
      {/* No row: either no medication at all, or none is due on this day
          (before its start, after its end, a day its repeat skips). */}
      {rows.length === 0 && upcoming.length === 0 && (
        <p className="text-small text-pn-muted">{t(hasAny ? 'medication.noneThisDay' : onEditMedications ? 'medication.emptyAdd' : 'medication.empty')}</p>
      )}
      {twoColGroups ? (
        <div className="grid grid-cols-1 @[28rem]/meds:grid-cols-2 gap-y-2.5 @[28rem]/meds:gap-x-6 items-start">
          <div className="flex flex-col gap-2.5 min-w-0">
            {leftGroups.map((g) => renderGroup(g, false))}
          </div>
          <div className="flex flex-col gap-2.5 min-w-0">
            {rightGroups.map((g) => renderGroup(g, false))}
          </div>
        </div>
      ) : (
        scheduledGroups.map((g) => renderGroup(g, twoColSingleGroup))
      )}
      {prnRows.length > 0 && (
        <div className={`flex flex-col ${scheduledGroups.length > 0 ? '@[28rem]/meds:border-t @[28rem]/meds:border-divider/60 @[28rem]/meds:pt-2' : ''}`}>
          <div className="flex items-center justify-between gap-2 pb-1">
            <span className="text-meta font-semibold text-pn-muted">{t('medication.asNeeded')}</span>
          </div>
          <div className={twoColPrn ? 'grid grid-cols-1 @[28rem]/meds:grid-cols-2 @[28rem]/meds:gap-x-6 divide-y divide-divider/60 @[28rem]/meds:divide-y-0' : 'flex flex-col divide-y divide-divider/60'}>
            {prnRows.map(({ med }, idx) => {
              const logged = logsOf(value, med.id).filter((l) => l.status === 'taken');
              const max = med.maxPerDay;
              const sub = [strengthOn(med, entryDay), max ? t('medication.todayCount', { count: logged.length, max }) : t('medication.asNeeded')].filter(Boolean).join(' · ');
              const glyphStyle: CSSProperties | undefined = med.color
                ? { backgroundColor: `color-mix(in srgb, ${med.color} 14%, transparent)`, color: med.color }
                : undefined;
              return (
                <div key={med.id} className={`min-w-0 ${twoColPrn && idx >= 2 ? '@[28rem]/meds:border-t @[28rem]/meds:border-divider/60' : ''}`}>
                  <div className="flex items-center gap-2.5 py-1.5 px-1 -mx-1 rounded-lg transition-colors hover:bg-pn/[0.04]">
                    <span
                      aria-hidden="true"
                      style={glyphStyle}
                      className={`w-[22px] h-[22px] shrink-0 rounded-md inline-flex items-center justify-center ${med.color ? '' : 'bg-accent/10 text-accent'}`}
                    >
                      <MedicationGlyph form={med.form} size={13} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-compact font-medium text-pn">{med.name}</span>
                      <span className="block truncate text-meta text-pn-muted">{sub}</span>
                    </div>
                    {!readOnly && (
                      <HoverLabel label={t('medication.logDose')} position="above-end">
                        <button
                          type="button"
                          onClick={() => logDose(med.id)}
                          aria-label={`${t('medication.logDose')} - ${med.name}`}
                          className="shrink-0 inline-flex items-center justify-center gap-1 h-7 px-2 @[17rem]/meds:px-2.5 rounded-md bg-surface-0 text-small font-medium text-pn-soft hover:bg-accent/10 hover:text-accent transition"
                        >
                          <Plus size={12} aria-hidden="true" />
                          <span className="hidden @[17rem]/meds:inline">{t('medication.logShort')}</span>
                        </button>
                      </HoverLabel>
                    )}
                  </div>
                  {logged.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pb-2 ps-8 @max-[16rem]/meds:ps-1">
                      {logged.map((l) => {
                        const label = l.at ? timeLabel(entryDay, l.at) : t('medication.dose');
                        const isEditingChip = editing?.logId === l.medicationId && !!editingLog;
                        return (
                          <span key={l.medicationId} className={`${chipClass(true)} gap-1 tabular-nums ${isEditingChip ? 'ring-1 ring-accent border-accent' : ''}`}>
                            {readOnly ? (
                              label
                            ) : (
                              <>
                                <button
                                  type="button"
                                  aria-expanded={isEditingChip}
                                  aria-haspopup="dialog"
                                  aria-label={l.at ? t('medication.editTakenTime', { name: med.name, time: label }) : t('medication.addTakenTime', { name: med.name })}
                                  onClick={(e) => toggleTimeMenu(l.medicationId, e.currentTarget)}
                                  className="-ms-1.5 ps-1.5 pe-1 h-full inline-flex items-center gap-1 rounded-s hover:bg-pn/10 transition-colors"
                                >
                                  <Clock size={12} aria-hidden="true" className="shrink-0" />
                                  <span>{l.at ? label : t('medication.addTimeShort')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeDose(l.medicationId)}
                                  aria-label={t('medication.removeDose', { time: label })}
                                  className="-me-1.5 inline-flex items-center justify-center w-5 h-5 rounded hover:bg-pn/10 transition-colors"
                                >
                                  <X size={10} aria-hidden="true" />
                                </button>
                              </>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {max !== undefined && logged.length >= max && (
                    <p className="pb-1.5 ps-8 @max-[16rem]/meds:ps-1 text-meta text-warning">{t('medication.limitReached')}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {upcoming.length > 0 && (
        <div className={`flex flex-col ${scheduledGroups.length > 0 || prnRows.length > 0 ? 'border-t border-divider/60 pt-2' : ''}`}>
          {(scheduledGroups.length > 0 || prnRows.length > 0) && (
            <div className="flex items-center justify-between gap-2 pb-1">
              <span className="text-meta font-semibold text-pn-muted">{t('medication.nextDoses')}</span>
            </div>
          )}
          <div className="flex flex-col divide-y divide-divider/60">
            {upcoming.map(({ med, doses, state }) => {
              const strength = strengthOn(med, entryDay);
              const firstTime = doses.find((d) => d.time)?.time;
              const nextDate = formatDay(state.nextDay!, 'tile');
              const nextPart = firstTime
                ? t('medication.nextDueAt', { date: nextDate, time: timeLabel(state.nextDay!, firstTime) })
                : t('medication.nextDue', { date: nextDate });
              const sub = [
                state.lastTaken ? t('medication.lastTaken', { date: formatDay(state.lastTaken, 'tile') }) : '',
                nextPart,
              ].filter(Boolean).join(' · ');
              return (
                <div key={med.id} className="flex items-center gap-2.5 py-1.5 px-1 -mx-1 rounded-lg">
                  <span
                    aria-hidden="true"
                    style={med.color ? { backgroundColor: med.color } : undefined}
                    className={`w-2.5 h-2.5 mx-1.5 shrink-0 rounded-full ${med.color ? '' : 'bg-accent'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="min-w-0 truncate text-compact font-medium text-pn">{med.name}</span>
                      {strength && <span className="shrink-0 text-meta text-pn-muted">{strength}</span>}
                    </div>
                    <span className="block truncate text-meta text-pn-muted">{sub}</span>
                  </div>
                  <Badge tone="info">
                    <span className="whitespace-nowrap">{t('medication.daysLeftShort', { count: state.daysUntil })}</span>
                  </Badge>
                  {!readOnly && (
                    <HoverLabel label={t('medication.takeEarly')} position="above-end">
                      <button
                        type="button"
                        onClick={() => takeEarly(med, doses)}
                        aria-label={t('medication.takeEarlyAria', { name: med.name })}
                        className="shrink-0 inline-flex items-center justify-center gap-1 h-7 px-2 @[17rem]/meds:px-2.5 rounded-md bg-surface-0 text-small font-medium text-pn-soft hover:bg-accent/10 hover:text-accent transition whitespace-nowrap"
                      >
                        <Check size={12} weight="bold" aria-hidden="true" />
                        <span className="hidden @[17rem]/meds:inline">{t('medication.takeEarly')}</span>
                      </button>
                    </HoverLabel>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {editing && editingLog && !readOnly && (
        <MedicationTimeMenu
          anchorRef={timeAnchorRef}
          entryDay={entryDay}
          currentAt={editingLog.at}
          scheduledTime={editing.scheduledTime}
          onSave={(at) => setTakenAt(editing.logId, at)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/**
 * Clean OptionsMenu for adjusting when a taken dose happened. Uses the shared
 * `TimeInput` (typed 12h/24h text on desktop, native iOS wheel / Android clock
 * picker on touch) plus one-tap rows for the scheduled time and common earlier
 * offsets.
 */
function MedicationTimeMenu({
  anchorRef,
  entryDay,
  currentAt,
  scheduledTime,
  onSave,
  onClose,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  entryDay: string;
  currentAt: string | undefined;
  scheduledTime?: string;
  onSave: (at: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('trackers');
  const inputWrapRef = useRef<HTMLDivElement | null>(null);
  // Tracks a valid typed HH:MM before blur so clicking outside the menu
  // commits what the user typed instead of discarding it on unmount.
  const draftTimeRef = useRef<string | null>(null);

  const handleOutsideClose = () => {
    const pending = draftTimeRef.current;
    draftTimeRef.current = null;
    if (pending && pending !== currentAt) onSave(pending);
    onClose();
  };

  const handleCommit = (next: string | null) => {
    draftTimeRef.current = null;
    onSave(next);
    // Close immediately on touch (native picker Done/OK) or when Enter was
    // pressed in the desktop input (input still holds focus). On desktop blur
    // into a menu button (e.g. clicking "Scheduled time"), keep the menu open
    // so the button's click runs cleanly.
    if (isTouchOnly() || inputWrapRef.current?.contains(document.activeElement)) {
      onClose();
    }
  };

  const scheduledPreset = scheduledTime && scheduledTime !== currentAt ? scheduledTime : null;
  const earlier30Raw = currentAt ? shiftClockTime(currentAt, -30) : null;
  const earlier30 = earlier30Raw && earlier30Raw !== scheduledPreset ? earlier30Raw : null;
  const earlier60Raw = currentAt ? shiftClockTime(currentAt, -60) : null;
  const earlier60 = earlier60Raw && earlier60Raw !== scheduledPreset ? earlier60Raw : null;
  const hasPresets = !!(scheduledPreset || earlier30 || earlier60);

  return (
    <OptionsMenu
      anchorRef={anchorRef}
      align="start"
      label={t('medication.timeTaken')}
      view="time"
      onClose={handleOutsideClose}
      onEscape={onClose}
      className="w-64"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-2.5">
        <span className="inline-flex items-center gap-2 text-body font-semibold text-pn">
          <Clock className="shrink-0 text-accent" aria-hidden="true" />
          <span>{t('medication.timeTaken')}</span>
        </span>
        <CloseButton onClick={onClose} />
      </div>

      <Group>
        <div ref={inputWrapRef} className="flex items-center gap-3 px-4 py-1.5 text-body text-pn">
          <span className="flex-1 min-w-0 truncate">{t('shell:quickAdd.syntax.time.label')}</span>
          <TimeInput
            day={entryDay}
            value={currentAt}
            clearable
            label={t('shell:quickAdd.syntax.time.label')}
            onDraft={(v) => { draftTimeRef.current = v; }}
            onCommit={handleCommit}
            className="w-[5.5rem] h-8 rounded-md border border-divider bg-track px-2 text-body text-pn tabular-nums text-center focus:border-accent outline-none"
          />
        </div>
      </Group>

      {hasPresets && (
        <Group>
          {scheduledPreset && (
            <ActionItem
              label={t('medication.scheduledTime')}
              icon={<CalendarBlank aria-hidden="true" />}
              value={timeLabel(entryDay, scheduledPreset)}
              onClick={() => { draftTimeRef.current = null; onSave(scheduledPreset); onClose(); }}
            />
          )}
          {earlier30 && (
            <ActionItem
              label={t('medication.earlier30m')}
              icon={<ArrowCounterClockwise aria-hidden="true" />}
              value={timeLabel(entryDay, earlier30)}
              tone="muted"
              onClick={() => { draftTimeRef.current = null; onSave(earlier30); onClose(); }}
            />
          )}
          {earlier60 && (
            <ActionItem
              label={t('medication.earlier1h')}
              icon={<ArrowCounterClockwise aria-hidden="true" />}
              value={timeLabel(entryDay, earlier60)}
              tone="muted"
              onClick={() => { draftTimeRef.current = null; onSave(earlier60); onClose(); }}
            />
          )}
        </Group>
      )}

      {currentAt && (
        <Group>
          <ActionItem
            label={t('medication.removeTakenTime')}
            icon={<X aria-hidden="true" />}
            tone="danger"
            onClick={() => { draftTimeRef.current = null; onSave(null); onClose(); }}
          />
        </Group>
      )}
    </OptionsMenu>
  );
}

/** The strength a day was taken at: the last dose change on or before it,
 *  so a past entry keeps the dose of its day after a change. */
function strengthOn(med: MedicationTemplate, day: string): string {
  let at = '';
  for (const h of med.dosageHistory) if (h.changedAt <= day) at = h.dosage;
  return at || med.dosage;
}
