import { useEffect, useRef, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy } from '../icons';
import { useCopyToClipboard } from '../clipboard';
import { useEscapeToClose } from '../useEscapeToClose';
import { usePopoverPosition } from '../usePopoverPosition';
import { CloseButton, IconButton } from './Button';
import type { Tone } from './feedback';

/**
 * @catalog Popover
 * use: a small panel anchored to the control that opened it (view options, a picker, a short form): it stays in the window, flips above when there is no room below, closes on Escape and a click outside. `title` adds a header with the close X.
 * never: a floating panel of your own (its own corners, shadow or layer); a popover without Escape and outside click.
 */
export function Popover({
  open,
  anchorRef,
  onClose,
  title,
  label,
  align = 'start',
  placement = 'vertical',
  gap,
  contentKey,
  ignoreRefs,
  panelRef,
  className = 'w-72',
  children,
}: {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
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
  /** The panel's width. */
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const pos = usePopoverPosition(open, anchorRef, ref, { align, placement, gap, contentKey, shrink: true });
  const isTop = useEscapeToClose(onClose, open);
  const ignoreRef = useRef(ignoreRefs);
  ignoreRef.current = ignoreRefs;
  useEffect(() => {
    if (!open) return;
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
  }, [open, onClose, anchorRef, isTop]);
  if (!open) return null;
  const layer = /\bz-/.test(className) ? '' : 'z-50 ';
  return createPortal(
    <div
      ref={(el) => {
        ref.current = el;
        if (panelRef) panelRef.current = el;
      }}
      role="dialog"
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      className={`fixed ${layer}overflow-y-auto rounded-lg border border-divider bg-surface-2 p-2 text-pn shadow-lg ${className}`}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, maxHeight: pos?.maxHeight }}
    >
      {title && (
        <div className="mb-1 flex items-center justify-between gap-2 ps-1.5">
          <p className="text-body font-semibold">{title}</p>
          <CloseButton onClick={onClose} />
        </div>
      )}
      {children}
    </div>,
    document.body,
  );
}

/**
 * @catalog Kbd
 * use: a key in running text or a list ("Press Esc", the shortcut beside a command): 11px, a framed key.
 * never: a <kbd> with its own border or font; a key cap inside a tooltip (HoverLabel `keys` draws those).
 */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex min-w-[1.25rem] items-center justify-center rounded border border-divider bg-surface-1 px-1 font-sans text-meta leading-5 text-pn-muted">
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
