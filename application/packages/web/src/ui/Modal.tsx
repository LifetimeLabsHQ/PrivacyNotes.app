import { useEffect, useId, useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useEscapeToClose } from '../useEscapeToClose';
import { useIsPhoneLayout } from '../useIsMobile';
import { useSwipeDownDismiss } from '../useSwipeDownDismiss';
import { keyboardViewportHeightClass } from '../useKeyboardOpen';
import { HideKeyboardButton } from '../HideKeyboardButton';
import { needsInAppKeyboardDismiss } from '../softKeyboard';
import { ButtonRow, CloseButton } from './Button';

/**
 * @catalog Modal
 * use: every window over the app: the dark overlay, the panel, `role="dialog"` with `aria-modal`, Escape and a click outside, and the keyboard focus: in on open, Tab kept inside, back to the opener on close. `title` is required (with optional `icon` and `subtitle`): the part draws the header, an 18px semibold title with the close X at the end, inside the panel (`header="inline"`, a short window) or as a bar over a scrolling body (`header="bar"`). The X shows while `onClose` is set and `escape` is true. End the window with `ModalFooter`. Omit `onClose` for a window that must be answered (a device limit, an expired session). `embedded` draws the body alone inside Settings, which is the dialog there.
 * never: a `fixed inset-0 bg-black/50` overlay of your own; a hand-drawn window title or close X; a window without a close X that can be closed.
 */
export function Modal({
  onClose,
  title,
  icon,
  subtitle,
  header = 'inline',
  placement = 'center',
  className = '',
  layer = 'z-50',
  escape = true,
  closeOnBackdrop = true,
  embedded = false,
  embeddedClassName = '',
  children,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'onClick' | 'children' | 'title'> & {
  /** Escape and a click outside the panel call it. */
  onClose?: () => void;
  /** The window's title: the part draws the header and the close X, so no window draws its own. */
  title: ReactNode;
  /** A 16px glyph before the title, in the accent. */
  icon?: ReactNode;
  /** One line under the title. */
  subtitle?: ReactNode;
  /** `inline`: the title inside the padded panel. `bar`: a title bar with a rule under it, over a body that scrolls. */
  header?: 'inline' | 'bar';
  placement?: 'center' | 'end';
  /** The panel's own size, padding and layout (`max-w-md p-6 space-y-4`). */
  className?: string;
  /** The stacking layer: a window over another window takes a higher one. */
  layer?: 'z-50' | 'z-[60]' | 'z-[70]' | 'z-[100]';
  /** False while Escape must not close it (a step is busy). */
  escape?: boolean;
  /** False while a click outside must not close it. */
  closeOnBackdrop?: boolean;
  embedded?: boolean;
  /** The body's classes inside Settings. */
  embeddedClassName?: string;
  children: ReactNode;
}) {
  const autoId = useId();
  const titleId = autoId;
  const backdropRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const backdropPress = useRef<{ id: number; released: boolean } | null>(null);
  const isPhoneLayout = useIsPhoneLayout();
  const dismissible = Boolean(onClose) && escape && !embedded;
  const onTop = useEscapeToClose(onClose ?? noop, dismissible);
  useWindowFocus(panelRef, !embedded);
  useSwipeDownDismiss({
    enabled: dismissible && isPhoneLayout,
    panelRef,
    backdropRef,
    isBlocked: () => !onTop(),
    onDismiss: onClose ?? noop,
  });
  if (embedded) return <div {...rest} className={embeddedClassName}>{children}</div>;
  // Removing the X from a title bar can move the drawing canvas mid-stroke.
  const closeButton = onClose && (escape || header === 'bar') && (
    <CloseButton onClick={onClose} disabled={!escape} className={escape ? '' : 'invisible'} />
  );
  const head = (
    <div data-sheet-handle="" className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3${header === 'bar' ? ' shrink-0 border-b border-divider px-4 py-3 sm:px-6 sm:py-4' : ''}`}>
      <h2 id={titleId} className="flex min-w-0 items-center gap-2 text-heading font-semibold text-pn">
        {icon && <span className="shrink-0 text-accent" aria-hidden="true">{icon}</span>}
        <span className="min-w-0">{title}</span>
      </h2>
      {(closeButton || needsInAppKeyboardDismiss()) && (
        <div className="flex items-center gap-0.5 -me-2 -my-1">
          <HideKeyboardButton />
          {closeButton}
        </div>
      )}
      {subtitle && <p className="col-span-2 mt-0.5 text-body text-pn-muted">{subtitle}</p>}
    </div>
  );
  const callerOwnsOverflow = /\b(overflow-hidden|overflow-y-auto|flex-col)\b/.test(className);
  return (
    <div
      ref={backdropRef}
      {...rest}
      className={`pn-mac-modal-backdrop fixed top-0 inset-x-0 ${keyboardViewportHeightClass()} bg-black/50 dark:bg-black/70 flex items-center justify-center ${placement === 'end' ? 'pt-[var(--pn-safe-top)] pb-[var(--pn-safe-bottom)] pl-[var(--pn-safe-left)] pr-[var(--pn-safe-right)]' : 'pt-[max(1rem,calc(var(--pn-safe-top)+0.5rem))] pb-[max(1rem,calc(var(--pn-safe-bottom)+0.5rem))] pl-[max(1rem,calc(var(--pn-safe-left)+0.5rem))] pr-[max(1rem,calc(var(--pn-safe-right)+0.5rem))] sm:pt-[max(1.5rem,calc(var(--pn-safe-top)+0.5rem))] sm:pb-[max(1.5rem,calc(var(--pn-safe-bottom)+0.5rem))] sm:pl-[max(1.5rem,calc(var(--pn-safe-left)+0.5rem))] sm:pr-[max(1.5rem,calc(var(--pn-safe-right)+0.5rem))]'} ${layer}`} /* rtl-ok: physical screen safe-area insets */
      // A selection dragged out of the panel can produce a click on its common ancestor.
      onPointerDownCapture={(e) => {
        backdropPress.current = e.target === e.currentTarget ? { id: e.pointerId, released: false } : null;
        rest.onPointerDownCapture?.(e);
      }}
      onPointerUpCapture={(e) => {
        const press = backdropPress.current;
        if (press) press.released = press.id === e.pointerId && e.target === e.currentTarget;
        rest.onPointerUpCapture?.(e);
      }}
      onPointerCancelCapture={(e) => {
        backdropPress.current = null;
        rest.onPointerCancelCapture?.(e);
      }}
      onClick={(e) => {
        const press = backdropPress.current;
        backdropPress.current = null;
        if (closeOnBackdrop && press?.released && e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => keepTabInside(e, panelRef.current)}
        className={`group/window bg-surface-2 border border-divider text-pn ${placement === 'end' ? 'ms-auto h-full border-y-0 border-e-0' : 'rounded-lg'} w-full max-h-full${callerOwnsOverflow ? '' : ' overflow-y-auto'} outline-none${className ? ` ${className}` : ''}`}
      >
        {head}
        {children}
      </div>
    </div>
  );
}

/**
 * @catalog ModalFooter
 * use: the last row of every window: `<Button action="cancel" />` then the primary action, each from the action map. Uses `ButtonRow`: full-width two-column equal halves whenever every button fits on one line, automatically stacking below each other at full width whenever a label would squeeze or wrap (a single button or odd last button spans full width). `bar` puts a rule over it, for a window with a title bar. `compact` uses a single row where the actions fit in a short window. Cancel is the only secondary a footer has: Close is the X at the top, and an information window has no footer.
 * never: a footer "Close" (the X closes); actions at the start; a footer row of your own.
 */
export function ModalFooter({ bar = false, compact = false, children }: { bar?: boolean; compact?: boolean; children: ReactNode }) {
  const padding = compact ? 'px-3 py-1' : 'px-4 py-3 sm:px-6 sm:py-4';
  return (
    <ButtonRow balanced={compact} className={bar ? `shrink-0 border-t border-divider ${padding}` : 'pt-2'}>
      {children}
    </ButtonRow>
  );
}

function noop() {}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), details > summary:first-of-type, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/**
 * The keyboard belongs to the open window (WAI-ARIA dialog pattern). On open
 * the focus moves into the panel, unless a field in it already took it
 * (`autoFocus`); on close it goes back to what had it before, the row a
 * shortcut acted on, so the arrow keys carry on from there.
 */
export function useWindowFocus(panel: RefObject<HTMLDivElement | null>, on: boolean) {
  useEffect(() => {
    const el = panel.current;
    if (!on || !el) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    return () => {
      // Only when the focus went down with the window: a window that hands
      // the keyboard on (opens a note, a second window) keeps that choice.
      const now = document.activeElement;
      if (now && now !== document.body && !el.contains(now)) return;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [panel, on]);
}

/** Tab and Shift+Tab go round the controls of the panel, never to the page under it. */
export function keepTabInside(e: KeyboardEvent<HTMLDivElement>, panel: HTMLDivElement | null) {
  if (e.key !== 'Tab' || !panel || e.defaultPrevented || e.ctrlKey || e.metaKey) return;
  // A window opened from inside this one handles its own Tab.
  if ((e.target as HTMLElement).closest('[role="dialog"]') !== panel) return;
  // WebKit can skip every button, including both ends of a dialog. Walk
  // the visible controls on each press so focus never lands behind it.
  e.preventDefault();
  const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (n) => !n.matches(':disabled, [tabindex="-1"]') && !n.closest('[inert]')
      && n.closest('[role="dialog"]') === panel && n.getClientRects().length > 0,
  );
  if (e.shiftKey) items.reverse();
  const active = document.activeElement;
  const start = items.findIndex((n) => n === active);
  for (let step = 1; step <= items.length; step++) {
    const next = items[(start + step) % items.length]!;
    // A named radio group is one stop. Arrow keys change its choice.
    if (next instanceof HTMLInputElement && next.type === 'radio' && next.name && !next.checked
      && items.some((n) => n instanceof HTMLInputElement && n.type === 'radio' && n.form === next.form
        && n.name === next.name && (n.checked || n === active))) continue;
    next.focus();
    if (document.activeElement === next) {
      // Firefox and WebKit can stop with part of the control still clipped.
      next.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      return;
    }
  }
}
