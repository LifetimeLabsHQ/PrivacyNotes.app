import { forwardRef, type ReactNode } from 'react';
import { TOUCH_ROW } from '../touchTarget';

const BASE = 'shrink-0 inline-flex items-center gap-1 text-small font-medium px-2 py-0.5 rounded-md border text-accent-strong';

/**
 * @catalog RowChip
 * use: the one-per-note chip in the editor's tag row: the folder the note lives in, the place set on it, or the persona linked to a login. Square corners and a border, against the round pills of the tags, because the note has one of each. `empty` is the dashed "nothing here yet". Without `onClick` it is the read-only text a locked note shows. `icon` before the text, `trailing` after it (a caret, the Pro mark). Pass `onRemove` + `removeLabel` when the chip can be cleared in place (e.g. unlinking a persona).
 * never: a <button> or <span> in the tag row with its own accent border, rounded-md and padding.
 * Spec: docs/internal/design/ui-patterns.md (editor tag row)
 */
export const RowChip = forwardRef<HTMLButtonElement, {
  icon: ReactNode;
  children: ReactNode;
  empty?: boolean;
  onClick?: () => void;
  /** Optional inline clear action (×) beside the label, without nesting buttons. */
  onRemove?: () => void;
  removeLabel?: string;
  /** The accessible name when the text alone does not say what the chip does. */
  label?: string;
  expanded?: boolean;
  trailing?: ReactNode;
}>(function RowChip({ icon, children, empty = false, onClick, onRemove, removeLabel, label, expanded, trailing }, ref) {
  const body = (
    <>
      {icon}
      <span className="truncate max-w-[120px]">{children}</span>
      {trailing}
    </>
  );
  if (onRemove) {
    return (
      <span className={`shrink-0 inline-flex items-center ${TOUCH_ROW}`}>
        <span className="inline-flex items-center rounded-md border border-accent/40 bg-accent/15 text-small font-medium text-accent-strong [@media(hover:none)]:min-h-[30px]">
          {onClick ? (
            <button
              ref={ref}
              type="button"
              onClick={onClick}
              aria-label={label}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1 ps-2 pe-1 py-0.5 rounded-s-md hover:bg-accent/15 transition outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              {body}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 ps-2 pe-1 py-0.5">{body}</span>
          )}
          <button
            type="button"
            onClick={onRemove}
            aria-label={removeLabel}
            className="relative inline-flex items-center justify-center px-1.5 py-0.5 rounded-e-md text-accent/70 hover:text-danger hover:bg-accent/15 transition leading-none outline-none focus-visible:ring-2 focus-visible:ring-accent/40 [@media(hover:none)]:before:absolute [@media(hover:none)]:before:-inset-1.5 [@media(hover:none)]:before:content-['']"
          >
            ×
          </button>
        </span>
      </span>
    );
  }
  if (!onClick) {
    return (
      <span className={`${BASE} [@media(hover:none)]:min-h-[30px] ${empty ? 'border-dashed border-accent/40 bg-accent/8' : 'border-accent/40 bg-accent/15'}`}>
        {body}
      </span>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-expanded={expanded}
      className={`group shrink-0 inline-flex items-center ${TOUCH_ROW} rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent/40`}
    >
      <span
        className={`${BASE} [@media(hover:none)]:min-h-[30px] transition ${
          empty
            ? 'border-dashed border-accent/40 bg-accent/8 group-hover:bg-accent/15 group-hover:border-accent/60'
            : 'border-accent/40 bg-accent/15 group-hover:bg-accent/25'
        }`}
      >
        {body}
      </span>
    </button>
  );
});
