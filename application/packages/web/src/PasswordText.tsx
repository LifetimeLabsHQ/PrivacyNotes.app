import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type RefObject } from 'react';
import { passwordCharClass, type PasswordCharClass, type Strength } from './passwordGen';
import { StrengthLine } from './PasswordStrengthLine';

export { passwordCharClass, type PasswordCharClass };

/* ────────────────────────────────────────────────────────────────
 * Painting a password by character class.
 *
 * A password is read one glyph at a time, and a single text colour leaves
 * the pairs a face cannot separate: the digit 1 against a lowercase l, the
 * capital I against both, a symbol against a letter. Colour carries the
 * class the glyph is ambiguous about, so somebody typing a password into
 * another device can check what they read (issue #315).
 *
 * The glyph itself still says which character it is, so nothing here is the
 * only carrier of anything - a reader who sees no colour at all loses no
 * information.
 * ──────────────────────────────────────────────────────────────── */

/** Fixed-length mask for hidden vault secrets (passwords, CVVs, passphrases,
 *  hidden custom fields) so the rendered dots never leak the secret's length
 *  and every secret row looks consistent. */
export const MASKED_SECRET = '••••••••••';

/**
 * Lowercase keeps the surrounding text colour. It is the bulk of a password
 * and the strongest contrast the page has, so spending a colour on it would
 * dim most of the characters to mark the one class that needs no mark:
 * nothing else on the line looks like a lowercase letter.
 *
 * The light shades sit a step or two darker than the usual pairing, because
 * the palest surface any theme paints has to clear 4.5 to 1 against all
 * three: these are small monospace glyphs somebody is already squinting at.
 */
const CLASS_COLOR: Record<PasswordCharClass, string> = {
  plain: '',
  upper: 'text-purple-700 dark:text-purple-400',
  digit: 'text-blue-700 dark:text-blue-400',
  symbol: 'text-orange-800 dark:text-orange-400',
};

/** Text color utility for one character class (shared by PasswordText and LargeSecretModal). */
export function passwordCharColor(cls: PasswordCharClass): string {
  return CLASS_COLOR[cls];
}

/** A password string, each character painted by its class. */
export function PasswordText({ value }: { value: string }) {
  // Array.from walks code points, so an astral character stays one span
  // rather than splitting into two halves of a surrogate pair.
  return (
    <>
      {Array.from(value).map((ch, i) => (
        <span key={i} className={CLASS_COLOR[passwordCharClass(ch)]}>{ch}</span>
      ))}
    </>
  );
}

/* ────────────────────────────────────────────────────────────────
 * PasswordField - an editable field that paints its own value.
 *
 * A native input paints all of its text in one colour, so the classes
 * cannot be told apart inside it. The input keeps the value, the caret, the
 * selection and the platform mask; while the value is shown its own text
 * goes transparent and a copy above it draws the characters in colour.
 *
 * ──────────────────────────────────────────────────────────────── */

/** The caret is spelled out because `caret-color` follows `color`, and the
 *  selection colour because a browser paints selected text in the highlight
 *  foreground, which would show a second copy of the glyphs underneath. */
const PAINTED_OVER = {
  color: 'transparent',
  caretColor: 'rgb(var(--pn-text))',
} as const;

/** Both layers need identical spacing. Keep important background styles
 *  off their shared classes so the copy cannot hide the caret or selection. */
const COPY_PAINT = { borderColor: 'transparent', background: 'transparent' } as const;

/** Reveal and Apply hand the keyboard back to the field, even when
 *  closing the generator has to mount the form again. */
export function usePasswordReveal() {
  const [revealed, setRevealed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const focusRequested = useRef(false);
  useLayoutEffect(() => {
    if (!focusRequested.current) return;
    focusRequested.current = false;
    input.current?.focus({ preventScroll: true });
  });
  return [revealed, (show: boolean) => {
    focusRequested.current = true;
    setRevealed(show);
  }, input] as const;
}

export function PasswordField({
  inputRef: externalRef,
  value,
  onChange,
  onPaste,
  revealed,
  disabled,
  placeholder,
  fieldClass,
  id,
  maxLength,
  strength,
}: {
  inputRef?: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onPaste?: (e: ClipboardEvent<HTMLInputElement>) => void;
  revealed: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** The form's own input styling: border, background, padding, focus ring. */
  fieldClass: string;
  /** For a FieldLabel's htmlFor. */
  id?: string;
  maxLength?: number;
  /** A login's password rating, drawn as a line inside the field's bottom edge. */
  strength?: Strength | null;
}) {
  const localRef = useRef<HTMLInputElement>(null);
  const inputRef = externalRef ?? localRef;
  const copyRef = useRef<HTMLDivElement>(null);
  const box = `${fieldClass} font-mono`;

  // A long value scrolls inside the input, and the copy has to follow it.
  const followScroll = () => {
    const input = inputRef.current;
    const copy = copyRef.current;
    if (input && copy) copy.scrollLeft = input.scrollLeft;
  };
  useEffect(followScroll, [value, revealed, inputRef]);

  return (
    <div className="relative flex-1 min-w-0">
      <input
        ref={inputRef}
        id={id}
        type={revealed ? 'text' : 'password'}
        dir="ltr" /* rtl-ok: a secret is a code, never reordered */
        value={value}
        onChange={onChange}
        onPaste={onPaste}
        onScroll={followScroll}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={maxLength}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        style={revealed ? PAINTED_OVER : undefined}
        // The copy on top draws the text, so the selected text stays clear here;
        // a ::selection color alone drops the highlight, so it is painted too.
        className={`${box} ${revealed ? 'selection:text-transparent selection:bg-accent/25' : ''}`}
      />
      {revealed && (
        <div
          aria-hidden="true"
          dir="ltr" /* rtl-ok: a secret is a code, never reordered */
          style={COPY_PAINT}
          className={`pn-password-mirror ${box} pointer-events-none absolute inset-0 ${disabled ? 'opacity-60' : ''}`}
        >
          {/* The text sits in a block the size of the content box, and that
              block is what scrolls: `overflow-hidden` clips at the padding
              edge, so text on the outer box would paint across the field's
              padding, where the input's own text never goes. */}
          <div ref={copyRef} className="h-full overflow-hidden whitespace-pre">
            <PasswordText value={value} />
          </div>
        </div>
      )}
      <StrengthLine strength={strength ?? null} />
    </div>
  );
}
