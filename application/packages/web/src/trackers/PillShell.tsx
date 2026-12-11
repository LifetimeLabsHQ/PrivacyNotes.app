import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Plus } from '../icons';
import { HoverLabel } from '../HoverLabel';

/**
 * Context providing the DOM node where expanded pill content renders inline
 * (below the pill row). Set by TrackerPills.
 */
export const PillExpandContext = createContext<HTMLDivElement | null>(null);

/** Whether a tap outside an open panel closes it. Off in the check-in card:
 *  there a pane resize, a dialog or a click elsewhere on the page closed the
 *  panel the person was filling in; the pills, Next and Done move on. */
export const PillCloseOutsideContext = createContext(true);

/**
 * Shared pill chrome for every tracker. When expanded, the picker portals
 * into the PillExpandContext container (below the pill row). Empty is a
 * dashed outline, logged a soft tint with its icon, open the accent.
 */
export function PillShell({
  label,
  filled,
  expanded,
  onToggle,
  filledLabel,
  icon,
  mark,
  ariaLabel,
  children,
  readOnly,
}: {
  label: string;
  filled: boolean;
  expanded: boolean;
  onToggle: () => void;
  filledLabel?: string;
  icon?: ReactNode;
  mark?: ReactNode;
  /** What a screen reader hears for the button; the visible text otherwise. */
  ariaLabel?: string;
  children?: ReactNode;
  readOnly?: boolean;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const expandTarget = useContext(PillExpandContext);
  const closeOutside = useContext(PillCloseOutsideContext);

  // Close on outside click - pointerdown for reliable mobile support.
  useEffect(() => {
    if (!expanded || !closeOutside) return;
    function handler(e: PointerEvent) {
      const target = e.target as Node;
      // A portaled OptionsMenu opened from inside a pill (e.g., editing a
      // medication's taken time) lives on document.body; interacting with it
      // must not collapse the pill underneath.
      if (target instanceof Element && target.closest('[data-pn-options-menu]')) return;
      if (
        btnRef.current && !btnRef.current.contains(target) &&
        contentRef.current && !contentRef.current.contains(target)
      ) {
        onToggle();
      }
    }
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [expanded, onToggle, closeOutside]);

  return (
    <>
      {/* A filled pill shows its value, not its name: the name moves to the
          hover tip, so the row still says which tracker each value is. */}
      <HoverLabel label={label} position="above" disabled={!filled || expanded} className="shrink-0">
        <button
          ref={btnRef}
          type="button"
          onPointerDown={(e) => {
            if (readOnly) return;
            e.preventDefault();
            e.stopPropagation();
            onToggle();
          }}
          // Enter and Space fire a click with no pointer before it (detail 0);
          // a pointer already toggled on pointerdown, so its click is ignored.
          onClick={(e) => {
            if (readOnly || e.detail !== 0) return;
            onToggle();
          }}
          aria-expanded={expanded}
          aria-label={ariaLabel}
          disabled={readOnly}
          className={`pn-pill inline-flex items-center gap-1.5 rounded-md border px-2 h-7 [@media(hover:none)]:h-8 text-small font-medium transition-colors ${
            filled
              ? 'border-transparent bg-success/10 text-success'
              : expanded
                ? 'border-accent text-accent bg-accent/10'
                : 'border-dashed border-pn-muted/50 text-pn-muted hover:border-pn-muted hover:text-pn-soft'
          } ${filled && expanded ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface-2' : ''} ${readOnly ? 'opacity-60 cursor-default' : 'cursor-pointer'}`}
        >
          {/* An empty pill shows its tracker's icon too, so the row reads the
              same filled or not; the dashed outline says it is empty. */}
          {filled ? (mark ?? icon) : (icon ?? <Plus size={11} aria-hidden="true" />)}
          <span className="truncate max-w-[200px]">{filled ? filledLabel ?? label : label}</span>
        </button>
      </HoverLabel>
      {expanded && !readOnly && expandTarget && createPortal(
        <div
          ref={contentRef}
          className="px-4 sm:px-6 py-3 border-t border-divider"
          style={{ touchAction: 'manipulation' }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {children}
        </div>,
        expandTarget
      )}
    </>
  );
}

/**
 * Save a picker's in-progress value when it closes. `PillShell` closes on
 * any outside pointerdown and React unmounts the input before blur fires,
 * so `onBlur` cannot save it; an effect cleanup runs for every way out.
 * `commit` is read through a ref so the cleanup sees the latest draft.
 */
export function useCommitOnCollapse(expanded: boolean, commit: () => void): void {
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => {
    if (!expanded) return;
    return () => { commitRef.current(); };
  }, [expanded]);
}
