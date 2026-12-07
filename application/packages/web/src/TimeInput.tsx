import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { CaretDown, Check } from './icons';
import { isTime, minutesOf, timeFromMinutes } from './schedule';
import { formatDuration } from './scheduleText';
import { timeLabel } from './JournalCalendar';
import { toLocalIso } from './intlFormat';
import { parseTimeLabel } from './timeLabel';
import { NO_TEXT_ASSIST } from './formFields';
import { isTouchOnly } from './touchOnly';
import { detectDeviceOs } from './deviceFingerprint';
import { Popover } from './ui';

/** iPhone and iPad draw the time as a wheel that reports every step. */
const IOS_WHEEL = typeof navigator !== 'undefined' && ['iPhone', 'iPad'].includes(detectDeviceOs());

/** Every 30-minute slot of a day, in chronological order ("00:00" .. "23:30"). */
const HALF_HOUR_SLOTS: readonly string[] = Array.from({ length: 48 }, (_, i) => timeFromMinutes(i * 30));

/** What a native time input's value commits: an `HH:MM` time, `null` for a
 *  cleared field that may be cleared, or `undefined` for nothing to commit. */
export function nativeTimeCommit(raw: string, clearable: boolean): string | null | undefined {
  if (raw === '') return clearable ? null : undefined;
  return isTime(raw) ? raw : undefined;
}

/**
 * A time field. A phone or tablet gets the device's own time picker, which
 * reads and writes the stored `HH:MM` and shows the device's 12 or 24 hour
 * clock. A pointer device gets a text field paired with a 30-minute slot
 * dropdown: you can click a slot or type directly ("15:00", "3pm", "1430").
 * Both commit on pick, on Enter, on the picker's change (not on iOS, whose
 * wheel changes before its Done tick), or when the field loses focus.
 * Spec: docs/internal/issues/0550.md (Spec)
 */
export function TimeInput({ value, onCommit, onDraft, label, className, day, clearable = false, durationFrom, autoOpen = false }: {
  value: string | undefined;
  onCommit: (time: string | null) => void;
  /** The time as typed, before it commits: `HH:MM`, or `null` while the
   *  field holds no time it can read and once the draft ends. A button that
   *  depends on the time reads it, so it does not wait for the blur that the
   *  click on it causes (#833). */
  onDraft?: (time: string | null) => void;
  label: string;
  className: string;
  /** The day the time falls on, for the label of a day with a clock change. */
  day?: string;
  /** An emptied field commits `null`; otherwise it keeps the old time. */
  clearable?: boolean;
  /** Start time of a range: shows each upcoming slot's duration beside it (e.g. "1 h"). */
  durationFrom?: string;
  /** Focus the field and open its slot picker right after mount. */
  autoOpen?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const native = isTouchOnly();
  const ref = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollTargetRef = useRef<HTMLButtonElement>(null);
  const commitRef = useRef<(raw: string | null) => void>(() => {});

  const commitRaw = (raw: string | null) => {
    if (raw === null) return;
    setDraft(null);
    onDraft?.(null);
    const next = native
      ? nativeTimeCommit(raw, clearable)
      : raw.trim() === '' ? (clearable ? null : undefined) : parseTimeLabel(raw) ?? undefined;
    if (next !== undefined && next !== (value ?? null)) onCommit(next);
  };
  const commit = () => commitRaw(draft);
  commitRef.current = commitRaw;

  // The picker's own change event fires once a time is picked; React's
  // onChange follows every wheel step on iOS, which is too early to save.
  // This listener runs before React's, so it reads the value off the field.
  // On iOS the change fires when the wheel settles, before the picker's Done
  // tick, so a repeating event asked its question mid-pick (#696): there the
  // time saves on blur, which Done and a tap outside both cause.
  useEffect(() => {
    const el = ref.current;
    if (!native || !el || IOS_WHEEL) return;
    const onChange = () => commitRef.current(el.value);
    el.addEventListener('change', onChange);
    return () => el.removeEventListener('change', onChange);
  }, [native]);

  // Safari's Reset puts back the field's default value, which React keeps
  // equal to the current time; without it, Reset empties a clearable field.
  useEffect(() => {
    if (native && clearable) ref.current?.removeAttribute('value');
  });

  useEffect(() => {
    if (!autoOpen || native) return;
    ref.current?.focus();
    setOpen(true);
  }, [autoOpen, native]);

  useEffect(() => {
    if (!open) return;
    const center = () => {
      const list = listRef.current;
      const el = scrollTargetRef.current;
      if (list && el) list.scrollTop = Math.max(0, el.offsetTop - list.clientHeight / 2 + el.offsetHeight / 2);
    };
    const raf = requestAnimationFrame(center);
    return () => cancelAnimationFrame(raf);
  }, [open]);

  function pickSlot(slot: string) {
    setDraft(null);
    onDraft?.(null);
    setOpen(false);
    if (slot !== (value ?? null)) onCommit(slot);
    ref.current?.blur();
  }

  const shared = {
    ref,
    'aria-label': label,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      setDraft(raw);
      setOpen(false);
      onDraft?.((native ? nativeTimeCommit(raw, false) : parseTimeLabel(raw)) ?? null);
    },
    onBlur: () => {
      commit();
      setOpen(false);
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
        setOpen(false);
      } else if (!native && e.key === 'ArrowDown' && !open) {
        e.preventDefault();
        setOpen(true);
      }
      e.stopPropagation();
    },
    className,
  };

  // A tap on the field opens the picker, so Chrome's clock glyph inside the
  // box only takes room from the time.
  if (native) return <input type="time" value={draft ?? value ?? ''} {...shared} className={`${className} min-w-[6.5rem] [&::-webkit-calendar-picker-indicator]:hidden`} />;

  const shownDay = day ?? toLocalIso(new Date());
  const parsedDraft = draft !== null ? parseTimeLabel(draft) : null;
  const activeTime = parsedDraft ?? (value && isTime(value) ? value : null);
  const hasStart = !!durationFrom && isTime(durationFrom);
  const anchorTime = activeTime ?? (hasStart ? durationFrom : '09:00');
  const nearestSlot = HALF_HOUR_SLOTS[Math.min(47, Math.floor(minutesOf(anchorTime) / 30))];

  return (
    <span ref={wrapRef} className="relative inline-flex items-center">
      <input
        type="text"
        inputMode="text"
        autoComplete="off"
        {...NO_TEXT_ASSIST}
        value={draft ?? (value ? timeLabel(shownDay, value) : '')}
        placeholder="--:--"
        onFocus={(e) => {
          e.currentTarget.select();
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        {...shared}
        className={`${className} pe-6`}
      />
      <CaretDown aria-hidden="true" className="pointer-events-none absolute end-1.5 text-small text-pn-muted" />
      <Popover
        open={open}
        anchorRef={wrapRef}
        onClose={() => setOpen(false)}
        align="start"
        label={label}
        className={hasStart ? 'z-[70] w-48 !p-1 !overflow-hidden' : 'z-[70] w-32 !p-1 !overflow-hidden'}
      >
        <div ref={listRef} role="listbox" aria-label={label} className="relative max-h-56 overflow-y-auto overscroll-contain flex flex-col gap-0.5">
          {HALF_HOUR_SLOTS.map((slot) => {
            const selected = activeTime === slot;
            const isScrollTarget = slot === nearestSlot;
            const delta = hasStart ? (minutesOf(slot) - minutesOf(durationFrom!) + 1440) % 1440 : 0;
            const hint = hasStart && delta > 0 && delta <= 720 ? formatDuration(durationFrom, slot) : '';
            return (
              <button
                key={slot}
                ref={isScrollTarget ? scrollTargetRef : undefined}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickSlot(slot)}
                className={`w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-compact tabular-nums text-start transition-colors ${
                  selected ? 'bg-accent/15 text-accent font-semibold' : 'text-pn hover:bg-pn/5'
                }`}
              >
                <span className="truncate">{timeLabel(shownDay, slot)}</span>
                {hint && <span className="ms-auto shrink-0 text-small text-pn-muted">{hint}</span>}
                {selected && <Check aria-hidden="true" className={`${hint ? '' : 'ms-auto '}shrink-0 text-accent`} />}
              </button>
            );
          })}
        </div>
      </Popover>
    </span>
  );
}
