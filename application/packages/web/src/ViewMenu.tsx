import { useEffect, useRef, type RefObject } from 'react';
import { usePopoverPosition } from './usePopoverPosition';
import { useEscapeToClose } from './useEscapeToClose';
import { useIsSmallScreen } from './useIsMobile';
import { TOUCH_ROW } from './touchTarget';
import { PhoneSheet } from './ui/misc';
import type { ViewRow } from './viewRows';
import type { View } from './views';

/**
 * The dropdown behind every "pick one view" control. Only the menu is shared:
 * each caller keeps its own trigger, as a variant prop would branch the whole
 * button. Position is `fixed` because both hosts clip (row overflow, scrolling pane).
 */
export function ViewMenu({
  rows,
  current,
  onPick,
  anchorRef,
  onClose,
  align = 'start',
}: {
  rows: ViewRow[];
  /** The row drawn as chosen. */
  current: View;
  onPick: (next: View) => void;
  /** The trigger this menu hangs from; also excluded from outside-click. */
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  align?: 'start' | 'end';
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const isPhone = useIsSmallScreen();
  const pos = usePopoverPosition(!isPhone, anchorRef, menuRef, { align, gap: 6 });

  useEscapeToClose(onClose, true);

  useEffect(() => {
    if (isPhone) return;
    function handler(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      // The trigger toggles the menu itself; closing here too would reopen it.
      if (anchorRef.current?.contains(target)) return;
      onClose();
    }
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [isPhone, anchorRef, onClose]);

  const items = rows.map((r) => (
    <button
      key={r.key}
      type="button"
      role="menuitemradio"
      aria-checked={current === r.key}
      onClick={() => { onPick(r.key); onClose(); }}
      className={`flex items-center gap-2 w-full px-3 py-2 ${TOUCH_ROW} text-body transition-colors ${
        current === r.key
          ? 'text-accent-strong bg-accent/10'
          : 'text-pn-muted hover:bg-pn/5'
      }`}
    >
      <r.icon size={16} className="shrink-0 text-accent" aria-hidden="true" />
      {r.label}
    </button>
  ));

  if (isPhone) {
    return (
      <PhoneSheet onClose={onClose} layer="z-[9999]" role="menu" panelRef={menuRef} bodyClassName="py-1">
        {items}
      </PhoneSheet>
    );
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      className="fixed bg-surface-2 border border-divider rounded-xl shadow-lg py-1 min-w-[140px] z-[9999]"
      style={{
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      {items}
    </div>
  );
}
