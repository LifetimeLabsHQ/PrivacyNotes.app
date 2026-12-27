import type { ReactNode } from 'react';
import { AccentBar, HeadlineRule } from './settingsUI';
import { TOUCH_ROW, TOUCH_TARGET } from './touchTarget';

/**
 * What the four item forms share: the field box, the label over it, the
 * headline over a section, and the buttons beside a field. A form is the pane
 * with typeable values, so it takes its anatomy from the same place the pane does.
 * The item forms wear the detail pane's anatomy.
 */

export const FIELD_CLASS =
  `w-full rounded-md border border-divider bg-track px-3 py-2 ${TOUCH_ROW} text-body focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-60`;

/** A button that sits beside a field, outside it, so nothing covers the value. */
export const FIELD_BUTTON =
  `inline-flex items-center justify-center shrink-0 rounded-md p-2 ${TOUCH_TARGET} text-accent/70 hover:text-accent hover:bg-pn/5 transition`;

/**
 * Turns off OS autocorrect, auto-capitalization, and spellcheck on
 * case-sensitive or structured inputs: credentials (usernames, passwords,
 * URLs, TOTP keys, card details, SSH keys, hidden custom fields), search/find
 * boxes, tags, web/email/phone fields, codes, patterns, and hex colors.
 */
export const NO_TEXT_ASSIST = {
  autoCorrect: 'off',
  autoCapitalize: 'none',
  spellCheck: false,
} as const;

/**
 * Length caps for vault and bookmark form inputs (length only, never format
 * rules). Stops a runaway paste from crossing the 1 MB row sync limit; parsers
 * and imports never truncate.
 */
export const VAULT_MAX = {
  value: 300,
  url: 2_000,
  secret: 1_000,
  key: 32_000,
  note: 50_000,
  fieldName: 200,
  fieldValue: 1_000,
} as const;

/**
 * The headline over a section, the same one the panes draw: an accent bar,
 * the title, a rule to the end.
 */
export function GroupHeading({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 mb-2">
      <AccentBar />
      <h3 className="text-body font-semibold text-pn truncate" dir="auto">{children}</h3>
      <HeadlineRule />
    </div>
  );
}

/**
 * The label over a field: the accent glyph and the text, the same pair the
 * pane puts at the start of the row this field saves into. The glyph carries the
 * field's identity at a glance, in accent like every label glyph in the app.
 * `end` sits at the row's far end (a password's strength word).
 */
export function FieldLabel({ icon, children, htmlFor, end }: { icon?: ReactNode; children: ReactNode; htmlFor?: string; end?: ReactNode }) {
  return (
    <label
      htmlFor={htmlFor}
      className="flex items-center gap-1.5 text-small font-medium text-pn-muted mb-1"
      dir="auto"
    >
      {icon && <span className="shrink-0 text-accent" aria-hidden="true">{icon}</span>}
      {children}
      {end && <span className="ms-auto">{end}</span>}
    </label>
  );
}
