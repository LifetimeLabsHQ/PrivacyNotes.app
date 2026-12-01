import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { isSoftKeyboardUp } from './softKeyboard';
import { NO_TEXT_ASSIST } from './formFields';

export type PinInputHandle = {
  focus: () => void;
  clear: () => void;
};

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Called when every box is filled. Receives the full value. */
  onComplete?: (value: string) => void;
  /** Auto-focus the field on mount. */
  autoFocus?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  /** Smaller boxes for a settings pane, where the PIN is one control on a
   *  dense form. The lock screen and the note gate keep the full size:
   *  there the PIN is the only thing on screen and the box is the target a
   *  thumb aims at. */
  compact?: boolean;
  /** The boxes share the whole width of the row at the lock screen's height:
   *  every PIN field of the browser extension, the same on every screen
   *  (owner, 2026-11-11). On phones (< sm) every PinInput fills its row width
   *  automatically; on wider screens callers without `fill` keep centered boxes. */
  fill?: boolean;
  /** Number of boxes. A PIN has 4; an authenticator code has 6. */
  length?: number;
  /** Paint the digits. Only for a one-time code, which expires in seconds and
   *  is read off another screen; a PIN is always masked. */
  reveal?: boolean;
};

/**
 * The field holds the digits and never paints them. The bullets (or digits
 * when `reveal` is true) in the visual boxes are ours instead.
 *
 * A password field is masked by the browser, but Android draws the character
 * first and masks it a second or two later, which is long enough for the
 * person behind you to read the whole PIN one key at a time (issue #254).
 * That reveal is drawn in the field's text colour, so a transparent one
 * leaves nothing to see, on every platform.
 *
 * An inline style rather than a utility class, because this is the only thing
 * standing between a shoulder and the PIN: a class list gets rewritten in
 * passing, and the loss would be invisible on a desktop browser, which masks
 * the character either way. `tests/pinInputMask.test.ts` watches it too.
 *
 * The field stays `type="password"` under the transparent text. If this style
 * is ever lost the app is back to the platform mask and this bug, rather than
 * a PIN in plain sight.
 */
const HIDDEN_TEXT = { color: 'transparent', caretColor: 'transparent' } as const;

/**
 * Move focus to the input without the browser's own scroll. iOS scrolls the
 * whole page to every input focus() lands on, even one already in view above
 * the keyboard, and the keyboard handler then scrolls it back: the page jumped
 * at each digit. With the keyboard up, `useKeyboardOpen` keeps the box in
 * view inside its own column; without one, it is brought into view here.
 * Spec: docs/contrib/mobile-dev-runbook.md (agent build on a physical iPhone)
 */
function focusBox(el: HTMLInputElement | null | undefined): void {
  if (!el) return;
  el.focus({ preventScroll: true });
  if (!isSoftKeyboardUp()) el.scrollIntoView?.({ block: 'nearest' });
}

function setRange(el: HTMLInputElement | null, start: number, end: number): void {
  if (!el) return;
  try {
    el.setSelectionRange(start, end);
  } catch {
    // Some environments throw when setting selection on unfocused or detached inputs.
  }
}

/**
 * One native input overlaid across visual digit boxes, for the 4-digit PIN
 * and the 6-digit authenticator code.
 *
 * Using a single input instead of one input per box means the field is never
 * empty while there are digits to delete. Android IMEs such as AOSP LatinIME
 * (/e/OS, LineageOS) implement Backspace via `deleteSurroundingText(1, 0)`
 * instead of `KEYCODE_DEL`: on a separate empty box that deletes nothing and
 * fires no DOM event (#1039). With one input, native Backspace, paste, and
 * one-time-code autofill work uniformly across every keyboard and OS.
 */
export const PinInput = forwardRef<PinInputHandle, Props>(function PinInput(
  {
    value,
    onChange,
    onComplete,
    autoFocus = false,
    disabled = false,
    ariaLabel,
    compact = false,
    fill = false,
    length: LENGTH = 4,
    reveal = false,
  },
  ref,
) {
  const mask = !reveal;
  const { t } = useTranslation('security');
  const groupLabel = ariaLabel ?? t('security:modal.tabPin');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lastInternalValue = useRef(value);
  const [focused, setFocused] = useState(false);
  const [slot, setSlot] = useState(value.length);

  function focusInput() {
    const el = inputRef.current;
    if (!el || el.disabled) return;
    focusBox(el);
    // Re-sync the visual active state when refocusing an input that is already
    // `document.activeElement` (e.g. after a window blur or hidden-window mount,
    // where some webviews skip firing a second DOM `focus` event).
    if (document.activeElement === el && (typeof document.hasFocus !== 'function' || document.hasFocus())) {
      setFocused(true);
    }
  }

  useImperativeHandle(ref, () => ({
    focus: focusInput,
    // Callers are expected to set their `value` state to '' before invoking
    // `clear()` - `clear()` only refocuses the field. Notifying the parent via
    // `onChange('')` here would race with error-state setters (e.g.
    // `setErr('Incorrect PIN')` followed by `clear()`) because the parent's
    // onChange typically does `setErr(null)` to clear stale messages as the
    // user types.
    clear: () => {
      // A frame, not a microtask. Callers clear from an async submit, where the
      // same batch also drops the `busy` flag that disables the field - and
      // focusing a disabled input does nothing at all. A microtask can run
      // before React commits that flag, which left a wrong PIN needing a click
      // before the next attempt. A frame always lands after the commit.
      requestAnimationFrame(focusInput);
    },
  }));

  useEffect(() => {
    if (autoFocus) focusInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When `value` is updated from outside `handleChange`/`handlePaste` (for
  // example by a lock-screen keydown fallback or parent reset), advance the
  // active box and native caret to the end so the next keystroke appends in
  // order instead of inserting before an earlier digit.
  useEffect(() => {
    if (lastInternalValue.current === value) return;
    lastInternalValue.current = value;
    setSlot(value.length);
    const el = inputRef.current;
    if (el && document.activeElement === el) setRange(el, value.length, value.length);
  }, [value]);

  // Clamp the visual active box to the first empty slot (or the last box when
  // full), so clearing or shortening `value` from outside never leaves the
  // caret stranded in a later box.
  const activeSlot = Math.min(Math.max(slot, 0), value.length, LENGTH - 1);
  const digits = Array.from({ length: LENGTH }, (_, i) => value[i] ?? '');

  function selectSlot(el: HTMLInputElement, target: number) {
    const clamped = Math.min(Math.max(target, 0), value.length);
    setSlot(clamped);
    if (clamped < value.length) setRange(el, clamped, clamped + 1);
    else setRange(el, value.length, value.length);
  }

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value.replace(/\D/g, '').slice(0, LENGTH);
    const nextPos = Math.min(e.target.selectionStart ?? raw.length, raw.length);
    setSlot(nextPos);
    if (raw === value) return;
    lastInternalValue.current = raw;
    onChange(raw);
    if (raw.length === LENGTH) onComplete?.(raw);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectSlot(e.currentTarget, Math.max(0, activeSlot - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectSlot(e.currentTarget, Math.min(value.length, activeSlot + 1));
    }
  }

  function handleClick(e: MouseEvent<HTMLInputElement>) {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || (e.clientX === 0 && e.clientY === 0)) {
      selectSlot(e.currentTarget, value.length);
      return;
    }
    const ratio = (e.clientX - rect.left) / rect.width;
    const clicked = Math.min(Math.max(Math.floor(ratio * LENGTH), 0), LENGTH - 1);
    selectSlot(e.currentTarget, clicked);
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const raw = e.clipboardData.getData('text').replace(/\D/g, '');
    e.preventDefault();
    if (!raw) return;
    const el = e.currentTarget;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = raw.length >= LENGTH
      ? raw.slice(0, LENGTH)
      : (value.slice(0, start) + raw + value.slice(end)).slice(0, LENGTH);
    const nextPos = Math.min(raw.length >= LENGTH ? next.length : start + raw.length, next.length);
    setSlot(nextPos);
    if (next !== value) {
      lastInternalValue.current = next;
      onChange(next);
      if (next.length === LENGTH) onComplete?.(next);
    }
    requestAnimationFrame(() => setRange(inputRef.current, nextPos, nextPos));
  }

  const boxesAndInput = (
    <>
      {digits.map((d, i) => {
        const isActive = focused && activeSlot === i;
        return (
          <div
            key={i}
            data-pin-box=""
            aria-hidden="true"
            className={`relative flex items-center justify-center rounded-md bg-track border font-mono ${isActive ? 'border-accent dark:border-accent' : 'border-divider'} ${fill ? (compact ? 'h-12' : 'h-16') : compact ? 'h-12 sm:w-11' : 'h-16 sm:w-16'} ${disabled ? 'opacity-40' : ''}`}
          >
            {!d && isActive && (
              // The caret the field no longer draws: its own is transparent with
              // the text, and would sit beside a hidden digit, not in the middle.
              // Only in the active empty box, like a real caret.
              <span
                aria-hidden="true"
                className="pn-pin-caret pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <span className={`w-0.5 rounded-full bg-accent ${compact ? 'h-5' : 'h-7'}`} />
              </span>
            )}
            {d && mask && (
              // The bullet the field no longer draws. Same glyph, size and
              // family the browser used, so the boxes look untouched.
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 flex items-center justify-center text-pn font-mono ${compact ? 'text-display' : 'text-display-2'}`}
              >
                &bull;
              </span>
            )}
            {d && !mask && (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 flex items-center justify-center text-pn font-mono ${compact ? 'text-display' : 'text-display-2'}`}
              >
                {d}
              </span>
            )}
          </div>
        );
      })}
      <input
        ref={inputRef}
        type={mask ? 'password' : 'text'}
        inputMode="numeric"
        pattern="[0-9]*"
        // Only a real one-time code says so: a PIN is not one, and the
        // hint invites a password manager to offer its codes (#754).
        autoComplete={reveal ? 'one-time-code' : 'off'}
        {...NO_TEXT_ASSIST}
        maxLength={LENGTH}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onClick={handleClick}
        onPaste={handlePaste}
        onFocus={(e) => {
          setFocused(true);
          const pos = value.length;
          setSlot(pos);
          setRange(e.currentTarget, pos, pos);
        }}
        onBlur={() => setFocused(false)}
        onSelect={(e) => {
          const pos = e.currentTarget.selectionStart;
          if (pos !== null) setSlot(Math.min(pos, value.length));
        }}
        disabled={disabled}
        style={HIDDEN_TEXT}
        aria-label={groupLabel}
        className={`absolute inset-0 z-10 w-full h-full bg-transparent border-0 p-0 font-mono focus:outline-none disabled:cursor-not-allowed selection:bg-transparent selection:text-transparent ${compact ? 'text-display' : 'text-display-2'}`}
      />
    </>
  );

  if (fill) {
    return (
      // rtl-ok: PIN digit sequence stays LTR so ArrowLeft/ArrowRight focus movement matches spatial order
      <div
        ref={trackRef}
        role="group"
        aria-label={groupLabel}
        dir="ltr"
        className={`relative grid grid-flow-col auto-cols-fr ${compact ? 'gap-2' : 'gap-3'}`}
      >
        {boxesAndInput}
      </div>
    );
  }

  return (
    // rtl-ok: PIN digit sequence stays LTR so ArrowLeft/ArrowRight focus movement matches spatial order
    <div
      role="group"
      aria-label={groupLabel}
      dir="ltr"
      className="flex justify-center"
    >
      <div ref={trackRef} className={`relative w-full grid grid-flow-col auto-cols-fr sm:w-auto sm:inline-flex ${compact ? 'gap-2' : 'gap-3'}`}>
        {boxesAndInput}
      </div>
    </div>
  );
});
