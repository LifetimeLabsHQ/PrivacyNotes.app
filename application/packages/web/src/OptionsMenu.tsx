/**
 * The frame and rows of an options menu: the note's "..." menu and a Kanban
 * board's menu draw through here. A dropdown at its button that stays on
 * screen, closes on outside click, steps back on Escape, moves with arrow keys.
 */

import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useEscapeToClose } from './useEscapeToClose';
import { useIsSmallScreen } from './useIsMobile';
import { usePopoverPosition } from './usePopoverPosition';
import { CaretRight } from './icons';
import { ProBadge } from './proMark';
import { isTouchOnly } from './touchOnly';
import { Kbd, PhoneSheet } from './ui/misc';

export { ProBadge };

export function OptionsMenu({
  anchorRef,
  label,
  view,
  picker,
  focusPressed,
  ownClose,
  onClose,
  onEscape,
  align = 'end',
  className = 'w-80',
  footer,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  label: string;
  /** The open view; focus moves into the menu each time it changes. */
  view: string;
  picker?: string;
  focusPressed?: boolean;
  ownClose?: boolean;
  onClose: () => void;
  /** Escape: steps back from a second view, or closes. Defaults to close. */
  onEscape?: () => void;
  /** Which horizontal edge of the anchor the menu aligns to. Defaults to end. */
  align?: 'start' | 'end';
  /** The menu's width. */
  className?: string;
  /** Optional footer pinned below the scrolling body (e.g. Details, Archive, Delete). */
  footer?: ReactNode;
  children: ReactNode;
}) {
  useEscapeToClose(onEscape ?? onClose);
  const ref = useRef<HTMLDivElement | null>(null);
  const isPhone = useIsSmallScreen();
  // Dropdown at its anchor. The hook measures the menu (which changes height
  // as items toggle or views switch) and keeps it on-screen, flipping above
  // when there's no room below, placing beside a mid-screen trigger when the
  // full menu fits in the viewport, and shrinking to scroll when the viewport
  // itself is shorter than the menu.
  const pos = usePopoverPosition(!isPhone, anchorRef, ref, { align, shrink: true, contentKey: view });

  // Close on outside pointerdown (desktop popover only; PhoneSheet owns backdrop dismiss on phones).
  useEffect(() => {
    if (isPhone) return;
    function handler(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (ref.current && ref.current.contains(target)) return;
      if (anchorRef.current && anchorRef.current.contains(target)) return;
      if (target instanceof Element && target.closest('[data-pn-popover]')) return;
      onClose();
    }
    window.addEventListener('pointerdown', handler, true);
    return () => window.removeEventListener('pointerdown', handler, true);
  }, [isPhone, onClose, anchorRef]);

  // A hidden popover ignores focus. Position updates after it becomes
  // visible must not reset the user's scroll or arrow-key selection.
  const ready = isPhone || pos !== null;
  useEffect(() => {
    const menu = ref.current;
    if (!ready || !menu) return;
    menu.scrollTop = 0;
    if (menu.contains(document.activeElement)) return;
    const pressed = focusPressed && menu.querySelector<HTMLButtonElement>('button[aria-pressed=true]');
    if (pressed) pressed.focus();
    else menu.focus({ preventScroll: true });
  }, [view, isPhone, ready, focusPressed]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      ref.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled], [data-close-button])') ?? [],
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


  if (isPhone) {
    return (
      <PhoneSheet
        onClose={onClose}
        ownClose={ownClose}
        label={label}
        title={picker && view !== 'quick' ? label : undefined}
        panelRef={ref}
        panelProps={{ 'data-pn-options-menu': '', 'data-tasks-picker': picker, tabIndex: -1, onKeyDown }}
        bodyKey={view}
        bodyClassName="divide-y divide-divider"
        footer={footer}
      >
        {children}
      </PhoneSheet>
    );
  }

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      data-pn-options-menu=""
      data-tasks-picker={picker}
      tabIndex={-1}
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`fixed z-50 ${className} max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] ${footer ? 'flex flex-col overflow-hidden' : 'overflow-y-auto overscroll-contain divide-y divide-divider'} rounded-xl border border-divider bg-surface-2 shadow-lg outline-none`}
      style={{
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        maxHeight: pos?.maxHeight,
        visibility: ready ? 'visible' : 'hidden',
      }}
    >
      {footer ? (
        <>
          <div key={view} className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-divider">
            {children}
          </div>
          <div className="shrink-0 border-t border-divider">
            {footer}
          </div>
        </>
      ) : (
        children
      )}
    </div>,
    document.body,
  );
}

/**
 * Colour of an item's icon. Blue is the standard; burn keeps the amber
 * it wears elsewhere, and anything that destroys keeps its red, so the
 * two actions worth a second thought are the two that stand out.
 */
export type Tone = 'accent' | 'burn' | 'danger' | 'success' | 'muted';

export const TONE_TEXT: Record<Tone, string> = {
  accent: 'text-accent',
  burn: 'text-orange-800 dark:text-orange-300',
  danger: 'text-danger',
  success: 'text-success',
  muted: 'text-pn-muted',
};

const ROW_TEXT: Record<Tone, string> = {
  accent: 'text-pn hover:bg-surface-1 focus-visible:bg-surface-1',
  burn: 'text-pn hover:bg-surface-1 focus-visible:bg-surface-1',
  muted: 'text-pn-muted hover:bg-surface-1 focus-visible:bg-surface-1',
  danger: 'text-danger hover:bg-danger/10 focus-visible:bg-danger/10',
  success: 'text-success hover:bg-emerald-50 dark:hover:bg-emerald-950/30 focus-visible:bg-emerald-50 dark:focus-visible:bg-emerald-950/30',
};

/** Compact with a mouse, a full 44px finger target on a touch screen. */
const ROW = 'w-full flex items-center gap-3 px-4 min-h-9 py-1.5 [@media(hover:none)]:min-h-11 text-start text-body outline-none transition';

/** One block between two hairlines. The dividers come from the parent. */
export function Group({ children }: { children: React.ReactNode }) {
  return <div className="py-1">{children}</div>;
}

/** The compact switch pill drawn at the end of a `ToggleItem` or menu toggle card. */
export function ToggleTrack({ checked, tone = 'accent' }: { checked: boolean; tone?: 'accent' | 'success' }) {
  return (
    <span
      aria-hidden
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-100 ${
        checked ? (tone === 'success' ? 'bg-success' : 'bg-accent-fill') : 'bg-pn-muted/35'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-100 ${
          checked ? 'translate-x-4 rtl:-translate-x-4' : 'translate-x-0.5 rtl:-translate-x-0.5'
        }`}
      />
    </span>
  );
}

export function ToggleItem({
  label,
  icon,
  checked,
  pro,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  checked: boolean;
  /** When true, the feature is Pro-gated for this user. Shown as a badge. */
  pro?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={checked} className={`${ROW} ${ROW_TEXT.accent}`}>
      <span className={`shrink-0 ${TONE_TEXT.accent}`}>{icon}</span>
      <span className="flex-1 min-w-0 truncate">{label}</span>
      {pro && <ProBadge />}
      <ToggleTrack checked={checked} />
    </button>
  );
}

export function ActionItem({
  label,
  icon,
  onClick,
  pro,
  shortcut,
  taskChoice,
  disabled,
  value,
  chevron,
  tone = 'accent',
}: {
  label: React.ReactNode;
  icon: React.ReactNode;
  onClick: () => void;
  pro?: boolean;
  /** Keyboard shortcut shown at the end of the row on devices with a keyboard. */
  shortcut?: string;
  taskChoice?: string;
  disabled?: boolean;
  /** A short value at the end of the row: a size, a color. */
  value?: React.ReactNode;
  /** The row opens a second view of this menu. */
  chevron?: boolean;
  tone?: Tone;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-tasks-choice={taskChoice}
      disabled={disabled}
      className={`${ROW} ${ROW_TEXT[tone]} disabled:opacity-50 disabled:cursor-not-allowed`}
    >
      {icon && <span className={`shrink-0 ${TONE_TEXT[tone]}`}>{icon}</span>}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 [overflow-wrap:anywhere]">
        <span className="min-w-0 flex-auto">{label}</span>
        {pro && <ProBadge />}
        {shortcut && !isTouchOnly() && (
          <span dir="ltr" className="shrink-0 inline-flex"> {/* rtl-ok: modifier-key sequence never reorders */}
            <Kbd>{shortcut}</Kbd>
          </span>
        )}
        {value !== undefined && <span className="min-w-0 text-compact text-pn-muted">{value}</span>}
      </span>
      {chevron && <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />}
    </button>
  );
}
