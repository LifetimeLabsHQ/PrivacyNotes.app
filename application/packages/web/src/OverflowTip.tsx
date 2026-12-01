import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePointMenuPosition } from './usePopoverPosition';
import { TIP_SKIN } from './HoverLabel';

/**
 * Truncation-gated tooltip: reveals the full `text` only when the wrapped
 * content's `.truncate` element actually overflows - names that fit never
 * get tooltip noise. Shows after a 500ms mouse hover, or instantly on
 * keyboard focus. The tip is fixed-positioned and viewport-clamped (via
 * usePointMenuPosition) so overflow-hidden scroll containers like the
 * sidebar can't clip it; like the row menus, it dismisses on scroll and
 * resize instead of floating detached. Touch taps never trigger it (they
 * select the row).
 *
 * Wrap the smallest element that CONTAINS the truncating node, e.g. a
 * tree row's name button. Complements HoverLabel (section 18), which is
 * CSS-only and unconditional.
 */

const HOVER_DELAY_MS = 500;
/** An end-anchored tip starts this far inside the content's end edge, so it
 *  reads as hanging off the content, not floating beside it. */
const END_OVERLAP_PX = 6;

export function OverflowTip({
  text,
  always = false,
  anchor = 'start',
  portal = false,
  className,
  children,
}: {
  text: string;
  /** Show it every time, for content with no visible text, such as an
   *  icon-only tab inside a strip whose scroll would cut a CSS tip. It then
   *  shows with no delay, like a HoverLabel. */
  always?: boolean;
  /** Where the tip starts under the content: at its start edge, or at its
   *  end edge and on from there (`end`), which keeps the tip off the line
   *  under the content, such as the next task of a list. */
  anchor?: 'start' | 'end';
  /** Draw the tip on the page's top layer. For content inside a faded
   *  parent (a checked task at 60%): opacity makes a layer of its own, so a
   *  tip left inside it is see-through and the next row paints over it. */
  portal?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | null>(null);
  const [point, setPoint] = useState<{ x: number; y: number; back?: boolean } | null>(null);
  const pos = usePointMenuPosition(point, tipRef);

  const show = () => {
    const el = always ? wrapRef.current : wrapRef.current?.querySelector('.truncate');
    if (!el || (!always && el.scrollWidth <= el.clientWidth)) return;
    const r = el.getBoundingClientRect();
    if (anchor === 'end') {
      // From the end edge on: in right-to-left that is leftward, so the tip
      // is drawn back from its point by its own width.
      const rtl = getComputedStyle(el).direction === 'rtl';
      setPoint({ x: rtl ? r.left + END_OVERLAP_PX : r.right - END_OVERLAP_PX, y: r.bottom + 4, back: rtl });
      return;
    }
    setPoint({ x: r.left, y: r.bottom + 4 });
  };

  const cancel = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    setPoint(null);
  };

  useEffect(() => cancel, []);

  // Fixed-positioned, so scrolling would leave the tip floating detached -
  // dismiss instead (same rule as the folder/tag row menus).
  useEffect(() => {
    if (!point) return;
    const close = () => setPoint(null);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [point]);

  return (
    <span
      ref={wrapRef}
      className={className}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return;
        if (timer.current !== null) window.clearTimeout(timer.current);
        if (always) { show(); return; }
        timer.current = window.setTimeout(show, HOVER_DELAY_MS);
      }}
      onPointerLeave={cancel}
      onFocusCapture={show}
      onBlurCapture={cancel}
    >
      {children}
      {point && (portal && typeof document !== 'undefined' ? createPortal(tip(point), document.body) : tip(point))}
    </span>
  );

  function tip(at: { x: number; y: number; back?: boolean }) {
    return (
      <span
        ref={tipRef}
        role="tooltip"
        // w-max: its own width, up to the cap. A fixed box near the right
        // edge otherwise shrinks to the room left there and wraps against
        // the edge before the clamp can move it.
        style={{
          top: pos?.top ?? at.y,
          left: pos?.left ?? at.x,
          translate: at.back ? '-100% 0' : undefined,
          visibility: pos ? 'visible' : 'hidden',
        }}
        className={`fixed ${portal ? 'z-[100]' : 'z-[60]'} pointer-events-none ${TIP_SKIN} w-max max-w-[280px] whitespace-normal break-words`}
      >
        {text}
      </span>
    );
  }
}
