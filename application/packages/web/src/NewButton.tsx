import { TOUCH_ROW, TOUCH_TARGET } from './touchTarget';
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref, type TouchEvent as ReactTouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { isTouchContextMenu } from './ContextMenu';
import { HoverLabel } from './HoverLabel';
import { IconUpgrade } from './proMark';
import { SectionEyebrow } from './settingsUI';
import { keyText } from './shortcutMatch';
import { isTouchOnly } from './touchOnly';
import { useEscapeToClose } from './useEscapeToClose';
import { useIsSmallScreen } from './useIsMobile';
import { Kbd, PhoneSheet } from './ui/misc';
import { CaretDown, Plus, PlusCircle } from './icons';
import { useTranslation } from 'react-i18next';

/** Delay before a touch hold on the docked phone-bar "+" opens the All menu (matches useLongPressContextMenu). */
const LONG_PRESS_MS = 500;
/** Finger travel that cancels the touch hold so drags never fire the menu. */
const LONG_PRESS_MOVE_PX = 10;
/** Window after touchend in which a synthetic click from the long press is dropped. */
const LONG_PRESS_CLICK_GUARD_MS = 500;

/** One entry in a "New" dropdown menu. */
export type NewMenuOption = {
  key: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  /** The key that runs it, drawn at the row's end. */
  keys?: string;
  /** Divider + uppercase section header drawn above this row. */
  sectionBefore?: string;
  /** Show the Pro rocket at the row's end (always clickable; opens the feature/teaser). */
  pro?: boolean;
  /** The group it sits in when the menu holds every type (`NEW_MENU_COLUMNS`).
   *  A menu whose options name groups is drawn in two columns; an option
   *  without one stays a full-width row above them (Quick add). */
  group?: NewMenuGroup;
  /** Column index (0 or 1) for pillar-specific two-column New menus (Canvas, Vault)
   *  that share the same grouped two-column layout as the All New menu. */
  column?: 0 | 1;
};

type NewMenuGroup = 'notes' | 'tasks' | 'web' | 'canvas' | 'vault' | 'plan';

/** The full New menu: its groups, their headings and the column each stands
 *  in. The same panel opens from the New button, the phone bar's long press
 *  and the right-click menu's New row.
 *  Spec: docs/internal/design/ui-patterns.md section 225 */
const NEW_MENU_COLUMNS: readonly (readonly { group: NewMenuGroup; label: string }[])[] = [
  [
    { group: 'notes', label: 'shell:tagsRail.notes' },
    { group: 'tasks', label: 'shell:tagsRail.tasks' },
    { group: 'web', label: 'notes:newMenu.groupWeb' },
  ],
  [
    { group: 'canvas', label: 'notes:newMenu.canvas' },
    { group: 'vault', label: 'shell:tagsRail.vault' },
    { group: 'plan', label: 'notes:newMenu.groupPlan' },
  ],
];

/**
 * Where a list's New button lives. On a phone it leaves the list header for
 * the end of the bottom bar, where a thumb reaches it; `slot` is the bar's
 * empty box for it, and null while the bar holds no New (an item is open, the
 * keyboard is up). From lg up it moves into the sidebar instead (`side`),
 * beside Ninja: `wide` in the open sidebar, `rail` on the collapsed one, and
 * `slot` is the sidebar's box. In between (a tablet in portrait, zen) the
 * button stays in the list header. Moved or not, it is the same button, so
 * it does in each section what that section's list gave it to do.
 *
 * `inPlace` draws the button where it is written, in the `side` look: the
 * sidebar's own stand-in for a view whose list sends no New over.
 *
 * `allOptions` is the full type picker (same array the All view uses). While
 * `docked`, a touch long-press on ANY list's bottom "+" button opens it so a
 * person can add another type without switching pillars first (GitHub #956).
 * Spec: docs/internal/design/ui-patterns.md section 137
 */
export const NewButtonDock = createContext<{
  docked: boolean;
  slot: HTMLElement | null;
  allOptions?: NewMenuOption[];
  side?: 'wide' | 'rail' | null;
  inPlace?: boolean;
}>({ docked: false, slot: null });

// No word in either home, so no locale has to squeeze its "New" into the
// header. In the header a filled square, 36px like the view picker and the
// quick switcher beside it. In the bar a solid plus with no box, so it sits
// among the bar's plain icons with a little more weight than they have; its
// 44px box is the smallest touch target either phone platform recommends.
// The two never show at once.
const HEADER_LOOK = `inline-flex h-9 items-center justify-center rounded-lg bg-accent-fill hover:bg-accent-fill-hover active:scale-95 text-white transition cursor-pointer ${TOUCH_TARGET}`;
const DOCKED_LOOK = 'inline-flex h-11 w-11 items-center justify-center rounded-lg text-accent hover:bg-pn/5 active:bg-pn/10 transition cursor-pointer select-none';
// In the open sidebar the button takes the room Ninja leaves and says "New":
// the row is the one place with room for the word. The height and the corner
// are Ninja's beside it, the fill is the header button's. On the rail it is
// the rail's 36px square.
const SIDE_LOOK = `flex h-8 w-full min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-md px-2 bg-accent-fill hover:bg-accent-fill-hover active:scale-[0.98] text-body font-semibold text-white transition cursor-pointer ${TOUCH_ROW}`;
const RAIL_LOOK = `inline-flex h-9 w-9 items-center justify-center rounded-lg bg-accent-fill hover:bg-accent-fill-hover active:scale-95 text-white transition cursor-pointer ${TOUCH_TARGET}`;

/** One row of a New menu. */
function NewMenuRow({ option: { label, icon, onSelect, keys, pro }, onClose }: { option: NewMenuOption; onClose: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => { onSelect(); onClose(); }}
      className={`w-full flex items-center gap-2.5 px-3 py-2 ${TOUCH_ROW} text-body text-start whitespace-nowrap text-pn-soft hover:bg-pn/5 transition cursor-pointer`}
    >
      {/* Accent, like every other menu that lists things to go to or
          make: the rail rows, the sidebar option menus and the view
          picker. Grey here made this the one menu whose glyphs read as
          decoration. The colour lives on the row rather than in
          NEW_GLYPHS, because the same glyphs are also drawn inside the
          New button itself, where they sit on an accent-tinted pill. */}
      <span className="text-accent">{icon}</span>
      {label}
      {pro && (
        <span className="ms-auto ps-3 shrink-0 inline-flex items-center">
          <IconUpgrade size={13} />
        </span>
      )}
      {keys && !isTouchOnly() && <span className="ms-auto ps-4"><Kbd>{keys}</Kbd></span>}
    </button>
  );
}

/**
 * The rows of a New menu. A menu of one section is a plain list, with its
 * `sectionBefore` headings. The menu of every type names a group on its
 * options and is drawn in two columns under the rows that have none, so the
 * whole of it is on screen at once and nothing costs a second step. A
 * column that finds no room beside the other drops under it.
 * Spec: docs/internal/design/ui-patterns.md section 225
 */
function NewMenuRows({ options, onClose }: { options: NewMenuOption[]; onClose: () => void }) {
  const { t } = useTranslation('notes');
  if (options.some((o) => o.group)) {
    return (
      <>
        {options.filter((o) => !o.group).map((option) => <NewMenuRow key={option.key} option={option} onClose={onClose} />)}
        <div className="flex flex-wrap">
          {NEW_MENU_COLUMNS.map((column, i) => (
            <div key={i} className="min-w-max flex-1">
              {column.map(({ group, label }) => {
                const rows = options.filter((o) => o.group === group);
                if (rows.length === 0) return null;
                return (
                  <div key={group} role="group" aria-label={t(label)}>
                    <SectionEyebrow className="px-3 pt-2 pb-0.5">{t(label)}</SectionEyebrow>
                    {rows.map((option) => <NewMenuRow key={option.key} option={option} onClose={onClose} />)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </>
    );
  }
  if (options.some((o) => o.column !== undefined)) {
    const columns: [NewMenuOption[], NewMenuOption[]] = [[], []];
    for (const o of options) columns[o.column ?? 0].push(o);
    return (
      <div className="flex flex-wrap">
        {columns.map((col, colIdx) => {
          if (col.length === 0) return null;
          const sections: { label?: string; rows: NewMenuOption[] }[] = [];
          for (const opt of col) {
            if (opt.sectionBefore || sections.length === 0) {
              sections.push({ label: opt.sectionBefore, rows: [opt] });
            } else {
              sections[sections.length - 1]!.rows.push(opt);
            }
          }
          return (
            <div key={colIdx} className="min-w-max flex-1">
              {sections.map((sec, sIdx) => (
                <div key={sec.label ?? sIdx} role={sec.label ? 'group' : undefined} aria-label={sec.label}>
                  {sec.label && <SectionEyebrow className="px-3 pt-2 pb-0.5">{sec.label}</SectionEyebrow>}
                  {sec.rows.map((option) => <NewMenuRow key={option.key} option={option} onClose={onClose} />)}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <>
      {options.map((option, index) => (
        <Fragment key={option.key}>
          {option.sectionBefore && (
            <>
              {index > 0 && <div className="my-1 border-t border-divider" role="separator" />}
              <SectionEyebrow className="px-3 pt-1 pb-0.5">{option.sectionBefore}</SectionEyebrow>
            </>
          )}
          <NewMenuRow option={option} onClose={onClose} />
        </Fragment>
      ))}
    </>
  );
}

/**
 * The full New menu at a point of the window, for the right-click menu's New
 * row. With `beside` (the row's box) it opens next to the row, on the side
 * with room, as a menu's further menu does; without it (the keyboard) at the
 * point. Escape, a press outside or a pick closes it.
 * Spec: docs/internal/design/ui-patterns.md section 225
 */
export function FloatingNewMenu({ at, beside, options, onClose }: { at: { x: number; y: number }; beside?: DOMRect; options: NewMenuOption[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const isPhone = useIsSmallScreen();
  useEscapeToClose(onClose);
  // Measured once it has a size, then kept inside the window.
  useLayoutEffect(() => {
    if (isPhone) return;
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const rtl = document.documentElement.dir === 'rtl';
    const after = beside ? (rtl ? beside.left - box.width - 2 : beside.right + 2) : at.x;
    const before = beside ? (rtl ? beside.right + 2 : beside.left - box.width - 2) : at.x;
    const fits = (x: number) => x >= 8 && x + box.width <= window.innerWidth - 8;
    const x = fits(after) ? after : fits(before) ? before : after;
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(beside ? beside.top - 5 : at.y, window.innerHeight - box.height - 8)),
    });
  }, [at.x, at.y, beside, isPhone]);
  useEffect(() => {
    if (isPhone) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [isPhone, onClose]);
  if (isPhone) {
    return (
      <PhoneSheet
        onClose={onClose}
        layer="z-[1000]"
        role="menu"
        panelRef={ref}
        panelProps={{ onContextMenu: (e) => { e.preventDefault(); e.stopPropagation(); } }}
        bodyClassName="py-1"
      >
        <NewMenuRows options={options} onClose={onClose} />
      </PhoneSheet>
    );
  }
  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={{ position: 'fixed', left: pos?.left ?? at.x, top: pos?.top ?? at.y, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      className="z-[1000] w-max max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] overflow-y-auto bg-surface-2 border border-divider rounded-lg shadow-lg py-1"
    >
      <NewMenuRows options={options} onClose={onClose} />
    </div>,
    document.body,
  );
}

/** Shared menu list drawn by NewDropdown and by NewButton's docked touch long-press. */
function NewMenuList({
  options,
  docked,
  side = false,
  onClose,
}: {
  options: NewMenuOption[];
  docked: boolean;
  /** In the sidebar the button sits at the window's start edge, so the menu
   *  hangs from its start and grows over the list. */
  side?: boolean;
  onClose: () => void;
}) {
  const isPhone = useIsSmallScreen();
  if (isPhone) {
    return (
      <PhoneSheet onClose={onClose} layer="z-[1000]" role="menu" bodyClassName="py-1">
        <NewMenuRows options={options} onClose={onClose} />
      </PhoneSheet>
    );
  }
  return (
    /*
      `w-max` on the menu below is load-bearing, not decoration. The menu is
      absolutely positioned inside a `relative` wrapper that is only as wide as
      the "New" button, and an auto-width absolute box with `end-0` and no
      `start` shrink-to-fits against its CONTAINING BLOCK, not the viewport. So
      the menu was capped at the button's ~110px and every label longer than
      that wrapped onto two lines. English never showed it ("Credit Card", 11
      chars, fits); es "Tarjeta de credito" (18), pt "Cartao de Credito" (17),
      ca (17), it (16), pl (15), fr (14) and cs (18) all wrapped, and had done
      since each locale shipped. `w-max` opts out of the containing-block cap;
      `max-w` keeps a pathological string from running off a narrow viewport;
      `whitespace-nowrap` on the rows stops a two-word label breaking anyway.
      Spec: docs/internal/design/ui-patterns.md section 45.
    */
    <div
      role="menu"
      className={`absolute ${side ? 'start-0' : 'end-0'} ${docked ? 'bottom-full mb-2' : 'top-full mt-1'} max-h-[calc(100dvh-5rem)] overflow-y-auto z-50 w-max max-w-[calc(100vw-1.5rem)] bg-surface-2 border border-divider rounded-lg shadow-lg py-1`}
    >
      <NewMenuRows options={options} onClose={onClose} />
    </div>
  );
}

/** The New button of every list pane. `label` names it for screen readers and the tip. */
export function NewButton({
  label,
  keys,
  onClick,
  onLongPress,
  onLongPressOpen,
  buttonRef,
  wrapRef,
  popup,
  expanded,
  tabIndex,
  children,
}: {
  label: string;
  /** The shortcut that does the same, for the tip. */
  keys?: string;
  onClick: () => void;
  /** Replaces the default docked long-press menu (used when this button's own dropdown IS allOptions). */
  onLongPress?: () => void;
  /** Called right before the docked long-press menu opens so a sibling popup (Vault, Tasks, Journal) closes. */
  onLongPressOpen?: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  /** The box that holds the button and its menu, for an outside-click test. */
  wrapRef?: Ref<HTMLDivElement>;
  popup?: 'menu' | 'dialog';
  expanded?: boolean;
  tabIndex?: number;
  /** A menu or popover hung off the button. */
  children?: ReactNode;
}) {
  const { docked, slot, allOptions, side, inPlace } = useContext(NewButtonDock);
  const { t } = useTranslation('notes');
  const [longPressOpen, setLongPressOpen] = useState(false);
  const internalWrapRef = useRef<HTMLDivElement | null>(null);
  const pressRef = useRef<{
    timer: number | null;
    touchId: number | null;
    startX: number;
    startY: number;
    fired: boolean;
    suppressClickUntil: number;
  }>({
    timer: null,
    touchId: null,
    startX: 0,
    startY: 0,
    fired: false,
    suppressClickUntil: 0,
  });

  const canLongPress = docked && (!!onLongPress || !!allOptions?.length);

  const cancelLongPressTimer = () => {
    const s = pressRef.current;
    if (s.timer !== null) {
      window.clearTimeout(s.timer);
      s.timer = null;
    }
    s.touchId = null;
  };

  useEffect(() => cancelLongPressTimer, []);
  useEffect(() => setLongPressOpen(false), [slot, docked, label, onLongPress]);
  useEscapeToClose(() => setLongPressOpen(false), !onLongPress && longPressOpen);

  useEffect(() => {
    if (!longPressOpen) return;
    const handler = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node | null;
      // On phones NewMenuList portals into PhoneSheet (document.body), which
      // owns its own backdrop dismiss and sits outside internalWrapRef.
      if (target instanceof Element && target.closest('[data-pn-sheet-backdrop]')) return;
      if (internalWrapRef.current && target && !internalWrapRef.current.contains(target)) {
        setLongPressOpen(false);
      }
    };
    const evt = typeof PointerEvent !== 'undefined' ? 'pointerdown' : 'mousedown';
    document.addEventListener(evt, handler as EventListener);
    return () => document.removeEventListener(evt, handler as EventListener);
  }, [longPressOpen]);

  const setWrapEl = (node: HTMLDivElement | null) => {
    internalWrapRef.current = node;
    if (typeof wrapRef === 'function') wrapRef(node);
    else if (wrapRef && 'current' in wrapRef) (wrapRef as { current: HTMLDivElement | null }).current = node;
  };

  const triggerLongPress = () => {
    if (onLongPress) {
      onLongPress();
      return;
    }
    onLongPressOpen?.();
    setLongPressOpen(true);
  };

  const longPressHandlers = canLongPress
    ? {
        onContextMenu: (e: ReactMouseEvent<HTMLButtonElement>) => {
          const s = pressRef.current;
          if (s.fired || performance.now() < s.suppressClickUntil) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (!isTouchContextMenu(e)) return;
          const activeTouch = s.touchId !== null;
          cancelLongPressTimer();
          e.preventDefault();
          e.stopPropagation();
          s.fired = activeTouch;
          s.suppressClickUntil = activeTouch ? Infinity : performance.now() + LONG_PRESS_CLICK_GUARD_MS;
          triggerLongPress();
        },
        onTouchStart: (e: ReactTouchEvent<HTMLButtonElement>) => {
          cancelLongPressTimer();
          const s = pressRef.current;
          s.fired = false;
          s.suppressClickUntil = 0;
          if (e.touches.length !== 1) return;
          const touch = e.touches[0];
          if (!touch) return;
          s.touchId = touch.identifier;
          s.startX = touch.clientX;
          s.startY = touch.clientY;
          s.timer = window.setTimeout(() => {
            s.timer = null;
            s.fired = true;
            s.suppressClickUntil = Infinity;
            triggerLongPress();
          }, LONG_PRESS_MS);
        },
        onTouchMove: (e: ReactTouchEvent<HTMLButtonElement>) => {
          const s = pressRef.current;
          if (s.timer === null || s.touchId === null) return;
          if (e.touches.length > 1) {
            cancelLongPressTimer();
            return;
          }
          let touch: React.Touch | undefined;
          for (let i = 0; i < e.touches.length; i++) {
            if (e.touches[i]?.identifier === s.touchId) {
              touch = e.touches[i];
              break;
            }
          }
          if (!touch) {
            cancelLongPressTimer();
            return;
          }
          const dx = touch.clientX - s.startX;
          const dy = touch.clientY - s.startY;
          if (dx * dx + dy * dy > LONG_PRESS_MOVE_PX * LONG_PRESS_MOVE_PX) {
            cancelLongPressTimer();
          }
        },
        onTouchEnd: (e: ReactTouchEvent<HTMLButtonElement>) => {
          cancelLongPressTimer();
          const s = pressRef.current;
          if (s.fired) {
            s.fired = false;
            s.suppressClickUntil = performance.now() + LONG_PRESS_CLICK_GUARD_MS;
            if (e.cancelable) e.preventDefault();
          }
        },
        onTouchCancel: () => {
          cancelLongPressTimer();
          const s = pressRef.current;
          if (s.fired) {
            s.fired = false;
            s.suppressClickUntil = performance.now() + LONG_PRESS_CLICK_GUARD_MS;
          }
        },
        onClickCapture: (e: ReactMouseEvent<HTMLButtonElement>) => {
          const s = pressRef.current;
          if (performance.now() < s.suppressClickUntil) {
            s.suppressClickUntil = 0;
            e.preventDefault();
            e.stopPropagation();
          }
        },
      }
    : undefined;

  const moved = !inPlace && (docked || !!side);
  if (moved && !slot) return null;
  const body = (
    <div ref={setWrapEl} className={side === 'wide' ? 'relative flex flex-1 min-w-0' : 'relative shrink-0'}>
      <HoverLabel label={label} keys={keys} position={docked ? 'above-end' : side === 'rail' ? 'end' : side ? 'below' : 'below-end'} className={side === 'wide' ? 'flex flex-1 min-w-0' : undefined}>
        <button
          ref={buttonRef}
          type="button"
          onClick={() => {
            if (longPressOpen) {
              setLongPressOpen(false);
              return;
            }
            onClick();
          }}
          {...longPressHandlers}
          data-pn-no-touch-tip={canLongPress ? '' : undefined}
          style={canLongPress ? { WebkitTouchCallout: 'none' } : undefined}
          aria-label={label}
          aria-haspopup={popup ?? (longPressOpen ? 'menu' : undefined)}
          aria-expanded={longPressOpen ? true : popup ? expanded : undefined}
          tabIndex={tabIndex}
          className={docked ? DOCKED_LOOK : side === 'wide' ? SIDE_LOOK : side === 'rail' ? RAIL_LOOK : `${HEADER_LOOK} ${popup ? 'gap-1 px-2' : 'w-9'}`}
        >
          {docked ? <PlusCircle size={32} weight="fill" /> : side === 'wide' ? <Plus weight="bold" className="shrink-0" /> : <PlusCircle size={22} weight="bold" />}
          {/* The word shows whole or not at all, in every language and at
              every sidebar width, with no script measuring it: its box is one
              line high and wraps, so a word wider than the room left for it
              drops to a second line that the box cuts off, and the plus
              stands alone. The empty first item is what lets a single word
              wrap (a lone item never leaves its line). */}
          {side === 'wide' && (
            <span className="flex h-5 min-w-0 flex-wrap overflow-hidden leading-5">
              <span aria-hidden="true" className="h-5 w-0" />
              <span className="whitespace-nowrap">{t('footer.newNote')}</span>
            </span>
          )}
          {/* In the header and the open sidebar a caret marks the buttons
              that open a menu or a calendar. The bar's button and the rail's
              stay plain squares. */}
          {popup && !docked && side !== 'rail' && <CaretDown weight="bold" className="shrink-0" />}
        </button>
      </HoverLabel>
      {children}
      {!onLongPress && longPressOpen && allOptions && allOptions.length > 0 && (
        <NewMenuList options={allOptions} docked={docked} onClose={() => setLongPressOpen(false)} />
      )}
    </div>
  );
  return moved && slot ? createPortal(body, slot) : body;
}

/**
 * The sidebar's own New, for a view whose list sends none over: the Trash,
 * the Archive, a collapsed list. It offers every type, as the All list does.
 * The sidebar shows it only while its New box is empty (pn-new-slot in
 * index.css), and it draws nothing where no dock names the types.
 */
export function SideNewFallback({ label }: { label: string }) {
  const { allOptions } = useContext(NewButtonDock);
  if (!allOptions?.length) return null;
  return <NewDropdown options={allOptions} label={label} />;
}

/* ── Shared "New" dropdown ──────────────────────────────────────────
 * One menu, reused by the Vault view (login / card / ssh-key), the All
 * view (every type) and the Tasks view (task list / Kanban board) so they can't drift in
 * style or behaviour. Callers pass fully-built, already-translated options;
 * the button label ("New") is the only string this component owns. */
export function NewDropdown({ options, label }: { options: NewMenuOption[]; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { docked, slot, allOptions, side } = useContext(NewButtonDock);
  const isAllMenu = !!allOptions && options === allOptions;
  useEscapeToClose(() => setOpen(false), open);
  // The bar's slot comes and goes with an open item; a menu left open would
  // greet the person on the way back.
  useEffect(() => setOpen(false), [slot]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node | null;
      // On phones NewMenuList portals into PhoneSheet (document.body), which
      // owns its own backdrop dismiss and sits outside ref.
      if (target instanceof Element && target.closest('[data-pn-sheet-backdrop]')) return;
      if (ref.current && target && !ref.current.contains(target)) setOpen(false);
    };
    // Use pointerdown for reliable mobile touch support; fall back to
    // mousedown for environments where PointerEvent isn't available.
    const evt = typeof PointerEvent !== 'undefined' ? 'pointerdown' : 'mousedown';
    document.addEventListener(evt, handler as EventListener);
    return () => document.removeEventListener(evt, handler as EventListener);
  }, [open]);

  return (
    // Spec: docs/internal/design/ui-patterns.md section 45 (z-index tier system - the
    // NewButton wrapper must not create a z-20 stacking context, or it traps the
    // MobileHeader's z-50 pillar dropdown beneath it in the Vault view).
    <NewButton
      wrapRef={ref}
      onClick={() => setOpen(!open)}
      onLongPress={isAllMenu ? () => setOpen(true) : undefined}
      onLongPressOpen={isAllMenu ? undefined : () => setOpen(false)}
      label={label}
      // A browser keeps the menu's key for itself; the tip then names the
      // key that makes a new item here.
      keys={keyText('newMenu') || keyText('newNote')}
      popup="menu"
      expanded={open}
    >
      {open && <NewMenuList options={options} docked={docked} side={!!side} onClose={() => setOpen(false)} />}
    </NewButton>
  );
}

/**
 * Split "New" button for pillars whose primary creation stays 1-click (Notes,
 * Events) while a trailing caret opens that pillar's template menu. On the
 * collapsed rail and the phone bottom bar it renders as a plain `NewButton`
 * (the phone bar's long-press already opens the full type + template picker).
 */
export function NewSplitButton({
  label,
  keys,
  onClick,
  menuLabel,
  options,
}: {
  label: string;
  keys?: string;
  onClick: () => void;
  menuLabel: string;
  options: NewMenuOption[];
}) {
  const { docked, slot, side, inPlace } = useContext(NewButtonDock);
  const { t } = useTranslation('notes');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEscapeToClose(() => setOpen(false), open);
  useEffect(() => setOpen(false), [slot, label]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node | null;
      // On phones NewMenuList portals into PhoneSheet (document.body), which
      // owns its own backdrop dismiss and sits outside ref.
      if (target instanceof Element && target.closest('[data-pn-sheet-backdrop]')) return;
      if (ref.current && target && !ref.current.contains(target)) setOpen(false);
    };
    const evt = typeof PointerEvent !== 'undefined' ? 'pointerdown' : 'mousedown';
    document.addEventListener(evt, handler as EventListener);
    return () => document.removeEventListener(evt, handler as EventListener);
  }, [open]);

  if (options.length === 0 || docked || side === 'rail') {
    return <NewButton label={label} keys={keys} onClick={onClick} />;
  }

  const moved = !inPlace && !!side;
  if (moved && !slot) return null;

  const isWide = side === 'wide';
  const body = (
    <div ref={ref} className={isWide ? 'relative flex flex-1 min-w-0' : 'relative shrink-0'}>
      <div
        className={
          isWide
            ? 'flex h-8 w-full min-w-0 items-stretch overflow-hidden rounded-md bg-accent-fill text-body font-semibold text-white'
            : 'inline-flex h-9 items-stretch overflow-hidden rounded-lg bg-accent-fill text-white'
        }
      >
        <HoverLabel
          label={label}
          keys={keys}
          position={side ? 'below' : 'below-end'}
          className={isWide ? 'flex flex-1 min-w-0' : 'inline-flex'}
        >
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onClick();
            }}
            aria-label={label}
            className={
              isWide
                ? `flex h-full w-full min-w-0 items-center justify-center gap-1.5 overflow-hidden px-2 hover:bg-accent-fill-hover active:scale-[0.98] transition cursor-pointer ${TOUCH_ROW}`
                : `inline-flex h-full w-9 items-center justify-center hover:bg-accent-fill-hover active:scale-95 transition cursor-pointer ${TOUCH_TARGET}`
            }
          >
            {isWide ? <Plus weight="bold" className="shrink-0" /> : <PlusCircle size={22} weight="bold" />}
            {isWide && (
              <span className="flex h-5 min-w-0 flex-wrap overflow-hidden leading-5">
                <span aria-hidden="true" className="h-5 w-0" />
                <span className="whitespace-nowrap">{t('footer.newNote')}</span>
              </span>
            )}
          </button>
        </HoverLabel>
        <span aria-hidden="true" className="w-px self-stretch bg-white/20 shrink-0" />
        <HoverLabel
          label={menuLabel}
          position={side ? 'below' : 'below-end'}
          disabled={open}
          className="inline-flex shrink-0"
        >
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={menuLabel}
            aria-haspopup="menu"
            aria-expanded={open}
            className={
              isWide
                ? `inline-flex h-full shrink-0 items-center justify-center px-1.5 hover:bg-accent-fill-hover active:scale-[0.98] transition cursor-pointer ${TOUCH_ROW}`
                : `inline-flex h-full shrink-0 items-center justify-center px-1.5 hover:bg-accent-fill-hover active:scale-95 transition cursor-pointer ${TOUCH_TARGET}`
            }
          >
            <CaretDown weight="bold" className="shrink-0" />
          </button>
        </HoverLabel>
      </div>
      {open && <NewMenuList options={options} docked={false} side={!!side} onClose={() => setOpen(false)} />}
    </div>
  );
  return moved && slot ? createPortal(body, slot) : body;
}
