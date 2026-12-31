import { useEffect, useRef, type ComponentProps, type HTMLAttributes, type ReactNode, type Ref, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy } from '../icons';
import { useCopyToClipboard } from '../clipboard';
import { useEscapeToClose } from '../useEscapeToClose';
import { useIsSmallScreen } from '../useIsMobile';
import { keyboardViewportHeightClass } from '../useKeyboardOpen';
import { usePopoverPosition } from '../usePopoverPosition';
import { CloseButton, IconButton } from './Button';
import type { Tone } from './feedback';
import { keepTabInside, useWindowFocus } from './Modal';

/** The close button belongs to the sheet, outside its list of choices. */
export function moveMenuFocus(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled], [data-close-button])'),
  );
  if (items.length === 0) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
        : e.key === 'ArrowDown' ? (i + 1) % items.length
          : i <= 0 ? items.length - 1 : i - 1;
  items[next]?.focus();
}

/** Downward drag distance (px) or flick velocity (px/ms) that dismisses a PhoneSheet. */
const SHEET_DISMISS_PX = 80;
const SHEET_FLICK_VEL = 0.45;
const SHEET_FLICK_MIN_PX = 24;
const SHEET_DRAG_START_PX = 8;

/**
 * Full-width bottom sheet for narrow phone screens (< 640px): safe-area
 * padded, keyboard-aware, swipe down to dismiss. Desktop and tablet keep
 * their anchored popovers.
 */
export function PhoneSheet({
  onClose,
  ownClose,
  layer = 'z-50',
  title,
  label,
  role = 'dialog',
  panelRef,
  panelProps,
  panelClassName = '',
  bodyKey,
  bodyClassName = '',
  footer,
  children,
}: {
  onClose: () => void;
  /** A custom header in the body already provides its own CloseButton. */
  ownClose?: boolean;
  layer?: string;
  title?: ReactNode;
  label?: string;
  role?: 'dialog' | 'menu';
  panelRef?: Ref<HTMLDivElement>;
  panelProps?: HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
  panelClassName?: string;
  /** Start a new page at the top without remounting the sheet or its swipe handler. */
  bodyKey?: string;
  bodyClassName?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const localPanelRef = useRef<HTMLDivElement | null>(null);
  useWindowFocus(localPanelRef, role === 'dialog');
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const downOnBackdrop = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Swipe-down-to-dismiss across the whole grey sheet (grabber, header, or body
  // when scrolled to top). Follows the finger 1:1 and dismisses past threshold
  // or on a quick downward flick; snaps back cleanly otherwise.
  useEffect(() => {
    const panel = localPanelRef.current;
    if (!panel) return;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let dy = 0;
    let tracking = false;
    let dragging = false;
    let closing = false;
    let transitionTimer = 0;

    const resetStyle = () => {
      panel.style.transition = '';
      panel.style.transform = '';
    };

    const onTouchStart = (e: TouchEvent) => {
      if (closing || e.touches.length !== 1) return;
      const target = e.target as Element | null;
      if (target?.closest('canvas, input, textarea, select, [data-pn-no-sheet-drag]')) return;
      const body = bodyRef.current;
      const inBody = !!body && !!target && body.contains(target);
      if (inBody && body.scrollTop > 0) return;
      const touch = e.touches[0]!;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = e.timeStamp || Date.now();
      dy = 0;
      tracking = true;
      dragging = false;
      window.clearTimeout(transitionTimer);
      resetStyle();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || closing || e.touches.length !== 1) return;
      const touch = e.touches[0]!;
      const dx = touch.clientX - startX;
      const deltaY = touch.clientY - startY;
      if (!dragging) {
        if (Math.abs(dx) > SHEET_DRAG_START_PX && Math.abs(dx) > Math.abs(deltaY)) {
          tracking = false;
          return;
        }
        if (deltaY <= -SHEET_DRAG_START_PX) {
          tracking = false;
          return;
        }
        if (deltaY < SHEET_DRAG_START_PX) return;
        const body = bodyRef.current;
        if (body && body.scrollTop > 0) {
          tracking = false;
          return;
        }
        dragging = true;
      }
      dy = Math.max(0, deltaY);
      if (e.cancelable) e.preventDefault();
      panel.style.transform = `translateY(${dy}px)`;
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!tracking) return;
      tracking = false;
      if (!dragging) return;
      dragging = false;
      const elapsed = Math.max(1, (e.timeStamp || Date.now()) - startTime);
      const velocity = dy / elapsed;
      const shouldClose = dy >= SHEET_DISMISS_PX || (dy >= SHEET_FLICK_MIN_PX && velocity >= SHEET_FLICK_VEL);
      if (shouldClose) {
        closing = true;
        panel.style.transition = 'transform 140ms ease-out';
        panel.style.transform = 'translateY(100%)';
        transitionTimer = window.setTimeout(() => onCloseRef.current(), 140);
      } else {
        panel.style.transition = 'transform 180ms cubic-bezier(0.2, 0.9, 0.3, 1)';
        panel.style.transform = 'translateY(0)';
        transitionTimer = window.setTimeout(resetStyle, 190);
      }
    };

    panel.addEventListener('touchstart', onTouchStart, { passive: true });
    panel.addEventListener('touchmove', onTouchMove, { passive: false });
    panel.addEventListener('touchend', onTouchEnd, { passive: true });
    panel.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      window.clearTimeout(transitionTimer);
      panel.removeEventListener('touchstart', onTouchStart);
      panel.removeEventListener('touchmove', onTouchMove);
      panel.removeEventListener('touchend', onTouchEnd);
      panel.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  return createPortal(
    <div
      data-pn-sheet-backdrop=""
      className={`fixed top-0 inset-x-0 ${keyboardViewportHeightClass()} bg-black/50 dark:bg-black/70 flex items-end justify-center pt-[max(2.5rem,calc(var(--pn-safe-top)+1rem))] ${layer}`}
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Stop React portal event bubbling so taps inside a PhoneSheet (or on
        // its backdrop) never activate clickable ancestors underneath.
        e.stopPropagation();
        if (downOnBackdrop.current && e.target === e.currentTarget) onClose();
        downOnBackdrop.current = false;
      }}
    >
      <div
        tabIndex={role === 'dialog' ? -1 : undefined}
        {...panelProps}
        onKeyDown={(event) => {
          panelProps?.onKeyDown?.(event);
          if (role === 'dialog') keepTabInside(event, localPanelRef.current);
        }}
        ref={(el) => {
          localPanelRef.current = el;
          if (typeof panelRef === 'function') panelRef(el);
          else if (panelRef) (panelRef as { current: HTMLDivElement | null }).current = el;
        }}
        role={role}
        aria-modal="true"
        aria-label={label ?? (typeof title === 'string' ? title : undefined)}
        className={`w-full max-w-lg max-h-full flex flex-col overflow-hidden rounded-t-2xl border-t border-x border-divider bg-surface-2 text-pn shadow-2xl outline-none will-change-transform${panelClassName ? ` ${panelClassName}` : ''}`}
      >
        <div className={`relative min-h-4 shrink-0 flex items-center justify-end gap-2 ${title ? 'px-4 pt-4 pb-2 border-b border-divider' : 'px-2'}`}>
          <span aria-hidden="true" className="absolute top-2 inset-x-0 mx-auto h-1 w-9 rounded-full bg-pn-muted/30" />
          {title && <p className="me-auto text-body font-semibold truncate">{title}</p>}
          {!ownClose && <CloseButton onClick={onClose} />}
        </div>
        <div key={bodyKey} ref={bodyRef} className={`flex-1 min-h-0 overflow-y-auto overscroll-contain${footer ? '' : ' pb-[max(0.75rem,var(--pn-safe-bottom))]'}${bodyClassName ? ` ${bodyClassName}` : ''}`}>
          {children}
        </div>
        {footer && (
          <div className="shrink-0 pb-[var(--pn-safe-bottom)]">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * @catalog Popover
 * use: a small panel anchored to the control that opened it (view options, a picker, a short form): it stays in the window, flips above when there is no room below, closes on Escape and a click outside. On narrow phone screens (< 640px) it opens as a full-width bottom sheet inside the safe area. `title` adds a header with the close X.
 * never: a floating panel of your own (its own corners, shadow or layer); a popover without Escape and outside click.
 */
export function Popover({
  open,
  anchorRef,
  onClose,
  ownClose,
  title,
  label,
  align = 'start',
  placement = 'vertical',
  gap,
  contentKey,
  ignoreRefs,
  panelRef,
  matchAnchorWidth = false,
  stickyTitle = false,
  containFocus = false,
  className = 'w-72',
  children,
}: {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  ownClose?: boolean;
  title?: ReactNode;
  /** Accessible dialog label when `title` is omitted. */
  label?: string;
  align?: 'start' | 'end';
  /** 'vertical' (default) opens below/above; 'side' opens beside the trigger (e.g. a collapsed rail flyout). */
  placement?: 'vertical' | 'side';
  /** Gap between the trigger and the popover, in px. */
  gap?: number;
  /** Changing this key recomputes placement synchronously before paint. */
  contentKey?: string | number;
  /** Additional refs treated as inside for outside-click dismissal (e.g. sibling rail triggers). */
  ignoreRefs?: readonly RefObject<HTMLElement | null>[];
  /** Optional ref to the rendered popover panel element. */
  panelRef?: RefObject<HTMLDivElement | null>;
  /** At least the trigger element's width on desktop, growing to fit its labels (dropdown pickers). */
  matchAnchorWidth?: boolean;
  /** Keep the heading and Close button visible in a long picker. */
  stickyTitle?: boolean;
  /** Move the keyboard into a desktop dialog and return it to its opener. */
  containFocus?: boolean;
  /** The panel's width. */
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const isPhone = useIsSmallScreen();
  const pos = usePopoverPosition(open && !isPhone, anchorRef, ref, { align, placement, gap, contentKey, shrink: true });
  const isTop = useEscapeToClose(onClose, open);
  useWindowFocus(ref, containFocus && open && !isPhone && !!pos);
  const ignoreRef = useRef(ignoreRefs);
  ignoreRef.current = ignoreRefs;
  useEffect(() => {
    if (!open || isPhone) return;
    const down = (e: PointerEvent) => {
      // A nested popover, context menu, or modal on top owns the press.
      if (!isTop()) return;
      const target = e.target as Node;
      if (
        ref.current?.contains(target) ||
        anchorRef.current?.contains(target) ||
        ignoreRef.current?.some((r) => r.current?.contains(target))
      ) {
        return;
      }
      onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [open, isPhone, onClose, anchorRef, isTop]);
  if (!open) return null;
  const layerMatch = className.match(/\bz-(?:\[\d+\]|\d+)\b/);
  const sheetLayer = layerMatch ? layerMatch[0] : 'z-50';
  if (isPhone) {
    return (
      <PhoneSheet
        onClose={onClose}
        ownClose={ownClose}
        layer={sheetLayer}
        title={title}
        label={label}
        panelRef={(el) => {
          ref.current = el;
          if (panelRef) panelRef.current = el;
        }}
        panelProps={{ 'data-pn-popover': '' }}
        bodyClassName="p-3"
      >
        {children}
      </PhoneSheet>
    );
  }
  const layer = layerMatch ? '' : 'z-50 ';
  const anchorWidth = matchAnchorWidth ? anchorRef.current?.getBoundingClientRect().width : undefined;
  return createPortal(
    <div
      ref={(el) => {
        ref.current = el;
        if (panelRef) panelRef.current = el;
      }}
      role="dialog"
      tabIndex={containFocus ? -1 : undefined}
      onKeyDown={containFocus ? (event) => keepTabInside(event, ref.current) : undefined}
      data-pn-popover=""
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      className={`fixed ${layer}overflow-y-auto rounded-lg border border-divider bg-surface-2 p-2 text-pn shadow-lg ${stickyTitle ? 'scroll-pt-14' : ''} ${className}`}
      style={{
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        maxHeight: pos?.maxHeight,
        // At least the trigger's width; wider when a label needs it (a narrow list pane), never past 20rem or the window.
        ...(anchorWidth ? { minWidth: Math.max(anchorWidth, 168), width: 'max-content', maxWidth: 'min(20rem, calc(100vw - 16px))' } : {}),
      }}
    >
      {title && (
        // Pinned to the top of a panel that scrolls, on the panel's own fill, so the title and its X stay in reach.
        <div className={stickyTitle
          ? 'sticky -top-2 z-10 -mx-2 -mt-2 mb-1 flex items-center justify-between gap-2 rounded-t-lg border-b border-divider/50 bg-surface-2 ps-3.5 pe-2 pt-2 pb-1.5'
          : 'mb-1 flex items-center justify-between gap-2 ps-1.5'}>
          <p className="text-body font-semibold">{title}</p>
          <CloseButton onClick={onClose} position="start" />
        </div>
      )}
      {children}
    </div>,
    document.body,
  );
}

const KBD_INLINE = 'inline-flex min-w-[1.25rem] items-center justify-center rounded border border-divider bg-surface-1 px-1 font-sans text-meta leading-5 text-pn-muted';
const KBD_KEYCAP = 'inline-flex min-w-6 h-6 shrink-0 items-center justify-center rounded-md border border-b-2 border-divider bg-surface-1 px-1.5 font-sans text-compact font-medium leading-none text-pn';

/**
 * @catalog Kbd
 * use: a key in running text or a list ("Press Esc", the shortcut beside a command): 11px, a framed key. `variant="keycap"` draws the taller raised key cap used in the quick switcher.
 * never: a <kbd> with its own border or font; a key cap inside a tooltip (HoverLabel `keys` draws those).
 */
export function Kbd({
  variant = 'inline',
  className = '',
  children,
  ...rest
}: ComponentProps<'kbd'> & {
  variant?: 'inline' | 'keycap';
  children: ReactNode;
}) {
  const base = variant === 'keycap' ? KBD_KEYCAP : KBD_INLINE;
  return (
    <kbd {...rest} className={className ? `${base} ${className}` : base}>
      {children}
    </kbd>
  );
}

/**
 * @catalog Divider
 * use: a rule between groups in a menu, a toolbar or a panel: horizontal by default, `vertical` between toolbar groups.
 * never: a border-t or a w-px of your own between groups.
 */
export function Divider({ vertical = false }: { vertical?: boolean }) {
  return <div role="separator" aria-orientation={vertical ? 'vertical' : 'horizontal'} className={vertical ? 'mx-1 h-4 w-px shrink-0 bg-divider' : 'my-1 h-px w-full bg-divider'} />;
}

/**
 * @catalog CopyButton
 * use: copy a value with one click (a code, a link, an address): the copy glyph, a green check for two seconds after it worked, the label as the tooltip.
 * never: a copy button of your own with another check color or timing.
 */
export function CopyButton({
  value,
  label,
  position,
  className,
}: {
  value: string;
  label: string;
  position?: ComponentProps<typeof IconButton>['position'];
  /** For a dark surface (TerminalBlock). */
  className?: string;
}) {
  const { copy, copied } = useCopyToClipboard();
  return (
    <IconButton label={label} position={position} onClick={() => copy(value, 'value')} className={className}>
      {copied ? <Check className="text-success" aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </IconButton>
  );
}

const TILE: Record<Tone, string> = {
  info: 'bg-accent/10 text-accent',
  warning: 'bg-warning/10 text-warning',
  danger: 'bg-danger/10 text-danger',
  success: 'bg-success/10 text-success',
};

/**
 * @catalog IconTile
 * use: the round tinted tile with a 20px glyph at the start of a confirm, a toast or a short window head, in a tone. `size="sm"` is the 28px tile with a 16px glyph, for a callout card or a one-line message.
 * never: a round or square tint of your own; a fixed red-500 or amber-500.
 */
export function IconTile({ tone = 'info', size = 'md', children }: { tone?: Tone; size?: 'md' | 'sm'; children: ReactNode }) {
  const box = size === 'sm' ? 'h-7 w-7 [&>svg]:h-4 [&>svg]:w-4' : 'h-10 w-10 [&>svg]:h-5 [&>svg]:w-5';
  return <div className={`flex shrink-0 items-center justify-center rounded-full ${box} ${TILE[tone]}`}>{children}</div>;
}
