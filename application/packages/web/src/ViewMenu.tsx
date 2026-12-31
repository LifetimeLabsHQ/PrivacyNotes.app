import { createContext, useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { usePopoverPosition } from './usePopoverPosition';
import { useEscapeToClose } from './useEscapeToClose';
import { useIsSmallScreen } from './useIsMobile';
import { useDismissCoveredListMenu } from './viewMode';
import { TOUCH_ROW } from './touchTarget';
import { moveMenuFocus, PhoneSheet } from './ui/misc';
import { BellSimple, LockSimple, LockSimpleOpen } from './icons';
import { useUnseenAlerts } from './reminders';
import type { SectionState } from './sectionLock';
import type { ViewRow } from './viewRows';
import type { View } from './views';

export type ViewCountsContextValue = {
  counts: Partial<Record<View, number>>;
  sectionStateOf?: (view: View) => SectionState;
};

/**
 * Counts and section-lock states for the list header's category switcher,
 * provided once by NotesView so every pillar list mirrors the sidebar totals
 * without threading count props through each list pane.
 */
export const ViewCountsContext = createContext<ViewCountsContextValue | null>(null);

// Focus only once the menu can scroll the checked row into view.
function focusViewRow(row: HTMLButtonElement | null) {
  row?.focus();
}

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
  counts,
  sectionStateOf,
}: {
  rows: ViewRow[];
  /** The row drawn as chosen. */
  current: View;
  onPick: (next: View) => void;
  /** The trigger this menu hangs from; also excluded from outside-click. */
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  align?: 'start' | 'end';
  /** Optional per-view item counts, matching TagsRail. Omitted in Settings. */
  counts?: Partial<Record<View, number>>;
  /** Section lock state per view so protected sections show a lock, never a count. */
  sectionStateOf?: (view: View) => SectionState;
}) {
  const { t } = useTranslation('shell');
  const calendarBell = useUnseenAlerts();
  const menuRef = useRef<HTMLDivElement>(null);
  const isPhone = useIsSmallScreen();
  const pos = usePopoverPosition(!isPhone, anchorRef, menuRef, { align, gap: 6, shrink: true });
  const ready = isPhone || pos !== null;
  useDismissCoveredListMenu(onClose);

  const focusKey = rows.some(r => r.key === current) ? current : rows[0]?.key;

  function dismiss() {
    anchorRef.current?.focus({ preventScroll: true });
    onClose();
  }
  useEscapeToClose(dismiss);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Tab') {
      e.preventDefault();
      dismiss();
      return;
    }
    moveMenuFocus(e);
  }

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

  const renderTrailing = (key: View) => {
    if (!counts) return null;
    const lock = sectionStateOf?.(key) ?? 'none';
    if (lock === 'shut') {
      return (
        <span className="shrink-0 ps-2 inline-flex text-pn-muted">
          <LockSimple size={16} aria-hidden="true" />
          <span className="sr-only">{t('tagsRail.sectionProtected')}</span>
        </span>
      );
    }
    if (lock === 'open') {
      return (
        <span className="shrink-0 ps-2 inline-flex text-accent">
          <LockSimpleOpen size={16} aria-hidden="true" />
        </span>
      );
    }
    const count = counts[key];
    if (key === 'calendar' && calendarBell) {
      return (
        <span className="shrink-0 ps-2 inline-flex">
          <span className="inline-flex items-center gap-0.5 rounded-full bg-accent-fill text-white px-1.5 text-small font-semibold tabular-nums">
            <BellSimple weight="fill" aria-hidden="true" />
            {count}
          </span>
        </span>
      );
    }
    if (count === undefined) return null;
    return (
      <span className={`shrink-0 ps-2 text-small tabular-nums ${count === 0 ? 'text-pn-muted/40' : 'text-pn-muted'}`}>
        {count}
      </span>
    );
  };

  const items = rows.map((r) => (
    <button
      key={r.key}
      ref={ready && r.key === focusKey ? focusViewRow : undefined}
      type="button"
      role="menuitemradio"
      aria-checked={current === r.key}
      onClick={() => { dismiss(); onPick(r.key); }}
      className={`flex items-center gap-2 w-full px-3 py-2 ${TOUCH_ROW} text-body text-start transition-colors ${
        current === r.key
          ? 'text-accent-strong bg-accent/10'
          : 'text-pn-muted hover:bg-pn/5'
      }`}
    >
      <r.icon size={16} className="shrink-0 text-accent" aria-hidden="true" />
      <span className="flex-1 min-w-0 truncate">{r.label}</span>
      {renderTrailing(r.key)}
    </button>
  ));

  if (isPhone) {
    return (
      <PhoneSheet onClose={dismiss} layer="z-[9999]" role="menu" panelRef={menuRef} panelProps={{ onKeyDown }} bodyClassName="py-1">
        {items}
      </PhoneSheet>
    );
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      onKeyDown={onKeyDown}
      className={`fixed overflow-y-auto overscroll-contain bg-surface-2 border border-divider rounded-xl shadow-lg py-1 ${counts ? 'min-w-[176px]' : 'min-w-[140px]'} z-[9999]`}
      style={{
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        maxHeight: pos?.maxHeight,
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      {items}
    </div>
  );
}
