import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, EyeSlash } from './icons';
import { isImeComposing } from './imeComposing';
import { dismissLockKeyboard, requestLockKeyboard, subscribeLockKeyboard } from './lockKeyboard';
import { PinInput, type PinInputHandle } from './PinInput';
import type { SecretKind } from './secretKind';

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Enter, or the caller's button. Never fired by the field on its own. */
  onSubmit?: (value: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  /** The settings pane size; the lock screen and the note gate keep the full one. */
  compact?: boolean;
  /** PIN boxes only (PinInput): the passcode field fills its row already. */
  fill?: boolean;
  /** True while the iOS native lock-screen keyboard helper owns first responder. */
  nativeFocused?: boolean;
};

/**
 * The same mask as the PIN boxes (PinInput.tsx, issue #254): the field never
 * paints a character, so the Android reveal of the last key typed is drawn in
 * a transparent colour, and the bullets over it are ours. Inline for the same
 * reason as there; `tests/passcode.test.ts` reads the file for it.
 */
const HIDDEN_TEXT = { color: 'transparent', caretColor: 'transparent' } as const;

/**
 * One masked field for the longer app lock passcode, with a show button. The
 * choice to show is not remembered: every field starts masked.
 */
export const PasscodeInput = forwardRef<PinInputHandle, Props>(function PasscodeInput(
  { value, onChange, onSubmit, autoFocus = false, disabled = false, ariaLabel, compact = false, nativeFocused = false },
  ref,
) {
  const { t } = useTranslation('security');
  const [shown, setShown] = useState(false);
  const mask = !shown;
  const input = useRef<HTMLInputElement>(null);
  const lastInternalValue = useRef(value);

  function focusField() {
    const el = input.current;
    if (!el || el.disabled) return;
    el.focus({ preventScroll: true });
  }

  useImperativeHandle(ref, () => ({
    focus: focusField,
    // A frame, as in PinInput: the caller clears from an async submit whose
    // batch also re-enables the field, and a disabled field takes no focus.
    clear: () => {
      requestAnimationFrame(focusField);
    },
  }));

  useEffect(() => {
    if (autoFocus) focusField();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (lastInternalValue.current === value) return;
    lastInternalValue.current = value;
    const el = input.current;
    if (!el || document.activeElement !== el) return;
    try {
      el.setSelectionRange(value.length, value.length);
    } catch {
      /* ignore when selection is unavailable */
    }
  }, [value]);

  const textSize = compact ? 'text-title' : 'text-heading';

  return (
    // rtl-ok: the masked text has no reading direction, and the bullets must sit where the field draws its text
    <div dir="ltr" className={`relative ${disabled ? 'opacity-40' : ''}`}>
      <input
        ref={input}
        type={mask ? 'password' : 'text'}
        value={value}
        onChange={(e) => {
          lastInternalValue.current = e.target.value;
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          // An Enter that commits an input method's composition (Japanese,
          // Chinese, Korean) is not a submit.
          if (isImeComposing(e)) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            onSubmit?.(value);
          }
        }}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="go"
        disabled={disabled}
        style={mask ? HIDDEN_TEXT : undefined}
        aria-label={ariaLabel ?? t('security:pinTab.kindPasscode')}
        className={`peer w-full rounded-md bg-track text-pn border ${nativeFocused ? 'border-accent dark:border-accent' : 'border-divider focus:border-accent dark:focus:border-accent'} font-mono focus:outline-none disabled:cursor-not-allowed ps-3 pe-11 ${compact ? 'h-12' : 'h-14'} ${textSize}`}
      />
      {mask && (
        // The bullets the field no longer draws, one per character, and the
        // caret after them while the field has focus: its own is transparent
        // with the text, as in the PIN boxes.
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 start-0 end-11 flex items-center ps-3 overflow-hidden whitespace-nowrap text-pn font-mono peer-focus:[&>.pn-caret-blink]:inline-block ${textSize}`}
        >
          {'•'.repeat([...value].length)}
          <span className={`pn-caret-blink ${nativeFocused ? 'inline-block' : 'hidden'} w-0.5 shrink-0 rounded-full bg-accent ${compact ? 'h-5' : 'h-6'}`} />
        </span>
      )}
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShown((s) => !s)}
        disabled={disabled}
        aria-pressed={shown}
        aria-label={shown ? t('passcodeInput.hide') : t('passcodeInput.show')}
        title={shown ? t('passcodeInput.hide') : t('passcodeInput.show')}
        className="absolute inset-y-0 end-0 w-11 flex items-center justify-center rounded-e-md text-pn-muted hover:text-pn focus:outline-none focus-visible:text-accent disabled:cursor-not-allowed"
      >
        {shown ? <EyeSlash /> : <Eye />}
      </button>
    </div>
  );
});

/**
 * The PIN boxes or the passcode field, by the kind of secret the account
 * holds. A surface swaps its PinInput for this and keeps its layout. For a
 * PIN, `onComplete` fires when the fourth digit lands; for a passcode, on
 * Enter.
 */
export const SecretInput = forwardRef<PinInputHandle, Omit<Props, 'onSubmit'> & {
  kind: SecretKind;
  onComplete?: (value: string) => void;
}>(function SecretInput({ kind, onComplete, ...rest }, ref) {
  return kind === 'passcode'
    ? <PasscodeInput ref={ref} {...rest} onSubmit={onComplete} />
    : <PinInput ref={ref} {...rest} onComplete={onComplete} />;
});

const INTERACTIVE_TARGET = 'button, a, input, textarea, select, label, [role="button"], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const EDITABLE_TARGET = 'input, textarea, select, [contenteditable="true"]';
const PIN_LENGTH = 4;

function eventElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

/**
 * Keeps a lock-screen PIN or passcode field ready to type whenever the lock
 * surface is open and active (GitHub #1064):
 *
 * - Focuses on mount and whenever `enabled` flips true (e.g. after biometric
 *   cancel/failure, submit completion, or lockout countdown expiry).
 * - Refocuses when returning to the app on any platform (`window` focus,
 *   `visibilitychange`, `pageshow`, plus native window activation via
 *   `onExternalActivate`).
 * - Clicking or tapping non-interactive space beside the field keeps/restores
 *   focus (and raises the soft keyboard on iOS/Android from the tap gesture)
 *   without breaking buttons, links, or keyboard Tab navigation.
 * - Typing while focus sits outside an input focuses the field and captures
 *   the first keystroke so no digit or character is dropped.
 */
export function useKeepSecretFocused({
  enabled,
  nativeKeyboard = false,
  kind,
  inputRef,
  valueRef,
  onChange,
  onComplete,
  onExternalActivate,
}: {
  enabled: boolean;
  /** Keep the mobile native lock keyboard open while true (e.g. across brief verify busy states). */
  nativeKeyboard?: boolean;
  kind: SecretKind;
  inputRef: RefObject<PinInputHandle | null>;
  valueRef: RefObject<string>;
  onChange: (next: string) => void;
  onComplete: (next: string) => void;
  onExternalActivate?: (focus: () => void) => (() => void) | void;
}): boolean {
  const callbacks = useRef({ onChange, onComplete, onExternalActivate });
  callbacks.current = { onChange, onComplete, onExternalActivate };
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const nativeKeyboardRef = useRef(nativeKeyboard);
  nativeKeyboardRef.current = nativeKeyboard;
  const [nativeActive, setNativeActive] = useState(false);

  // Mobile native lock-screen keyboard lifecycle (Android __pnKeyboard + iOS
  // PNLockKeyboardField, #1103). Runs on `nativeKeyboard` so brief PBKDF2 busy
  // checks do not drop and re-raise the keyboard between wrong-PIN retries.
  useEffect(() => {
    if (!nativeKeyboard) {
      setNativeActive(false);
      dismissLockKeyboard();
      return;
    }

    const unsub = subscribeLockKeyboard((event) => {
      if (event.op === 'start') {
        setNativeActive(true);
        return;
      }
      if (event.op === 'end') {
        setNativeActive(false);
        return;
      }
      if (!enabledRef.current) return;
      if (event.op === 'insert') {
        const cur = valueRef.current;
        if (kind === 'pin') {
          const digits = event.text.replace(/\D/g, '');
          if (!digits || cur.length >= PIN_LENGTH) return;
          const next = (cur + digits).slice(0, PIN_LENGTH);
          valueRef.current = next;
          callbacks.current.onChange(next);
          if (next.length === PIN_LENGTH) callbacks.current.onComplete(next);
        } else {
          const next = cur + event.text;
          valueRef.current = next;
          callbacks.current.onChange(next);
        }
      } else if (event.op === 'backspace') {
        const cur = valueRef.current;
        if (!cur) return;
        const next = kind === 'pin' ? cur.slice(0, -1) : [...cur].slice(0, -1).join('');
        valueRef.current = next;
        callbacks.current.onChange(next);
      } else if (event.op === 'submit' && kind === 'passcode') {
        callbacks.current.onComplete(valueRef.current);
      }
    });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') requestLockKeyboard(kind);
    };
    const onFocus = () => requestLockKeyboard(kind);

    requestLockKeyboard(kind);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      unsub();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      setNativeActive(false);
      dismissLockKeyboard();
    };
  }, [nativeKeyboard, kind, valueRef]);

  useEffect(() => {
    if (!enabled) return;

    let rafId = 0;
    const cancelRaf = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
    const focusNow = () => {
      inputRef.current?.focus();
    };
    const scheduleFocus = () => {
      focusNow();
      if (nativeKeyboardRef.current) requestLockKeyboard(kind);
      cancelRaf();
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        focusNow();
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') scheduleFocus();
    };

    const onPointerDown = (e: PointerEvent) => {
      // If the user is clicking a button/link (or the input itself, e.g. to
      // pick a specific digit box), don't let a pending frame-deferred refocus
      // pull focus away after their click.
      if (eventElement(e.target)?.closest(INTERACTIVE_TARGET)) cancelRaf();
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (eventElement(e.target)?.closest(INTERACTIVE_TARGET)) return;
      e.preventDefault();
      focusNow();
    };

    const onClick = (e: MouseEvent) => {
      if (eventElement(e.target)?.closest(INTERACTIVE_TARGET)) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      focusNow();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isImeComposing(e)) return;
      if (eventElement(e.target)?.closest(EDITABLE_TARGET)) return;
      if (kind === 'pin') {
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          focusNow();
          const cur = valueRef.current;
          if (cur.length < PIN_LENGTH) {
            const next = cur + e.key;
            callbacks.current.onChange(next);
            if (next.length === PIN_LENGTH) callbacks.current.onComplete(next);
          }
        } else if (e.key === 'Backspace' && valueRef.current.length > 0) {
          e.preventDefault();
          focusNow();
          callbacks.current.onChange(valueRef.current.slice(0, -1));
        }
        return;
      }
      if (e.key.length === 1) {
        if (e.key === ' ' && document.activeElement?.closest('button, a, [role="button"]')) return;
        e.preventDefault();
        focusNow();
        callbacks.current.onChange(valueRef.current + e.key);
      } else if (e.key === 'Backspace' && valueRef.current.length > 0) {
        e.preventDefault();
        focusNow();
        callbacks.current.onChange([...valueRef.current].slice(0, -1).join(''));
      }
    };

    scheduleFocus();
    window.addEventListener('focus', scheduleFocus);
    window.addEventListener('pageshow', scheduleFocus);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('click', onClick);
    window.addEventListener('keydown', onKeyDown);
    const externalCleanup = callbacks.current.onExternalActivate?.(scheduleFocus);

    return () => {
      cancelRaf();
      window.removeEventListener('focus', scheduleFocus);
      window.removeEventListener('pageshow', scheduleFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKeyDown);
      externalCleanup?.();
    };
  }, [enabled, kind, inputRef, valueRef]);

  return nativeActive;
}
