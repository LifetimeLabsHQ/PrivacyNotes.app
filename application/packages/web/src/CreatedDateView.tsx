import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackRow } from './ui/BackRow';
import { EditRow } from './ui';
import { Clock } from './icons';
import { MonthGrid } from './MonthGrid';
import { TimeInput } from './TimeInput';
import { toLocalIso } from './intlFormat';
import { isLocalIsoDay } from './notesViewUtils';
import { isTime } from './schedule';

const NO_DAYS: ReadonlySet<string> = new Set();
const TIME_FIELD = 'w-[6.75rem] h-8 rounded-md border border-divider bg-track ps-2.5 text-body text-pn tabular-nums focus:border-accent outline-none';

/** Extract local calendar day (`YYYY-MM-DD`) and clock time (`HH:MM`) from an ISO instant. */
export function localDayAndTime(iso: string, fallback = new Date()): { day: string; time: string } {
  const parsed = Date.parse(iso);
  const d = Number.isFinite(parsed) ? new Date(parsed) : fallback;
  return {
    day: toLocalIso(d),
    time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
  };
}

/** Combine a local day (`YYYY-MM-DD`) and time (`HH:MM`) into a UTC ISO instant
 *  capped at `nowMs` (and within Postgres/JS years 1..9999). */
export function createdInstantOf(
  day: string,
  time: string,
  nowMs = Date.now(),
): { iso: string } | { error: 'invalid' | 'future' } {
  if (!isLocalIsoDay(day) || !isTime(time)) return { error: 'invalid' };
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const local = new Date(y!, m! - 1, d!, hh!, mm!, 0, 0);
  const ms = local.getTime();
  if (!Number.isFinite(ms)) return { error: 'invalid' };
  const utcYear = local.getUTCFullYear();
  if (utcYear < 1 || utcYear > 9999) return { error: 'invalid' };
  if (ms > nowMs) return { error: 'future' };
  return { iso: local.toISOString() };
}

/**
 * Lazy-loaded subview of `NoteOptionsMenu` (`... > Details > Edit`) for editing
 * an item's creation date and time using `MonthGrid` (capped at today) and
 * `TimeInput`, with explicit Cancel/Save via `EditRow`.
 */
export default function CreatedDateView({
  noteId,
  createdAt,
  onSave,
  onBack,
}: {
  noteId: string;
  createdAt: string;
  onSave: (iso: string) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation('shell');
  const initial = useMemo(() => localDayAndTime(createdAt), [createdAt]);
  const [day, setDay] = useState(initial.day);
  const [time, setTime] = useState(initial.time);
  const [typedTime, setTypedTime] = useState<string | null>(null);
  const now = new Date();
  const today = toLocalIso(now);
  const nowTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const activeTime = typedTime ?? time;
  const candidate = createdInstantOf(day, activeTime, now.getTime());
  const changed = day !== initial.day || activeTime !== initial.time;
  const canSave = 'iso' in candidate && changed;

  function handlePickDay(picked: string) {
    setDay(picked);
    // Picking today while an earlier evening time is selected clamps the time to now.
    if (picked === today && activeTime > nowTime) {
      setTime(nowTime);
      setTypedTime(null);
    }
  }

  function handleSave() {
    const check = createdInstantOf(day, activeTime);
    if ('iso' in check && changed) onSave(check.iso);
  }

  return (
    <>
      <BackRow title={t('listPrefs.dateCreated')} onBack={onBack} />
      <div className="px-3 pt-3 pb-2">
        <MonthGrid
          key={noteId}
          wide
          marked={NO_DAYS}
          selected={day}
          initialMonth={day}
          maxDay={today}
          onPick={handlePickDay}
        />
      </div>
      <div className="px-4 py-2 flex items-center gap-3 text-body text-pn">
        <Clock aria-hidden="true" className="shrink-0 text-accent" />
        <span className="flex-1 min-w-0 truncate">{t('quickAdd.syntax.time.label')}</span>
        <TimeInput
          day={day}
          value={time}
          label={t('quickAdd.syntax.time.label')}
          onCommit={(v) => {
            if (v) setTime(v);
            setTypedTime(null);
          }}
          onDraft={setTypedTime}
          className={TIME_FIELD}
        />
      </div>
      {'error' in candidate && candidate.error === 'future' && (
        <p role="alert" className="px-4 pb-2 text-small text-danger">
          {t('noteOptionsMenu.createdDateFuture')}
        </p>
      )}
      <div className="px-3 py-2.5">
        <EditRow onCancel={onBack} onSave={handleSave} canSave={canSave} />
      </div>
    </>
  );
}
