import { TOUCH_ROW, TOUCH_TARGET } from './touchTarget';
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref, type RefObject, type TouchEvent as ReactTouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { isTouchContextMenu } from './ContextMenu';
import { HoverLabel } from './HoverLabel';
import { IconUpgrade } from './proMark';
import { SectionEyebrow } from './settingsUI';
import { keyText } from './shortcutMatch';
import { isTouchOnly } from './touchOnly';
import { useEscapeToClose } from './useEscapeToClose';
import { useIsPhoneLayout, useIsSmallScreen } from './useIsMobile';
import { usePopoverPosition } from './usePopoverPosition';
import { Kbd, PhoneSheet } from './ui/misc';
import { IconButton } from './ui';
import { useWindowFocus } from './ui/Modal';
import { ArrowLeft, BarePlus, CaretDown, CaretRight } from './icons';
import { filterSubpageOptions, menuKeys, NewMenuHeading, SubpageSearchBar, useNewMenuPages } from './newMenuSubpage';
import { useTranslation } from 'react-i18next';

/** Delay before a touch hold on the docked phone-bar "+" opens the All menu (matches useLongPressContextMenu). */
const LONG_PRESS_MS = 500;
/** Finger travel that cancels the touch hold so drags never fire the menu. */
const LONG_PRESS_MOVE_PX = 10;
/** Window after touchend in which a synthetic click from the long press is dropped. */
const LONG_PRESS_CLICK_GUARD_MS = 500;

/** Optional in-place subpage inside a New menu panel (never a cascading flyout). */
type NewMenuSubpage = {
  title: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  options: NewMenuOption[];
};

/** One entry in a "New" dropdown menu. */
export type NewMenuOption = {
  key: string;
  label: string;
  /** Accessible name override when visible text is terse (e.g. "More" -> "More Vault items"). */
  ariaLabel?: string;
  icon: ReactNode;
  onSelect: () => void;
  /** The key that runs it, drawn at the row's end. */
  keys?: string;
  /** Divider + uppercase section header drawn above this row. */
  sectionBefore?: string;
  /** Show the Pro rocket at the row's end (always clickable; opens the feature/teaser). */
  pro?: boolean;
  /** The full menu keeps actions that create no item in its ungrouped footer. */
  group?: NewMenuGroup;
  /** Column slot (`0` or `1`, or `'top'` for a full-width two-column band above
   *  the columns) for pillar-specific two-column New menus (Canvas, Vault). */
  column?: 0 | 1 | 'top';
  /** Opens a subpage in-place inside the same menu container instead of creating immediately. */
  subpage?: NewMenuSubpage;
  /** Additional lowercase search terms matched by a searchable subpage. */
  searchText?: string;
  /** Shown only while a non-empty search query is active inside a searchable subpage. */
  searchOnly?: boolean;
};

type NewMenuGroup = 'notes' | 'tasks' | 'web' | 'canvas' | 'vault' | 'plan' | 'templates';

/** The full New menu: its groups, their headings and the column each stands
 *  in. The same panel opens from the New button, the phone bar's long press
 *  and the right-click menu's New row. */
const NEW_MENU_COLUMNS: readonly (readonly { group: NewMenuGroup; label: string }[])[] = [
  [
    { group: 'notes', label: 'shell:tagsRail.notes' },
    { group: 'tasks', label: 'shell:tagsRail.tasks' },
    { group: 'web', label: 'notes:newMenu.groupWeb' },
  ],
  [
    { group: 'vault', label: 'shell:tagsRail.vault' },
    { group: 'canvas', label: 'notes:newMenu.canvas' },
    { group: 'plan', label: 'notes:newMenu.groupPlan' },
  ],
];

/**
 * Where a list's New button lives: the bottom bar on a phone (`slot`, null while
 * the bar holds no New), the sidebar from lg up (`side`: `wide` open, `rail`
 * collapsed), else the list header. While `docked`, a long-press on any "+" opens `allOptions`.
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
function NewMenuRow({
  option,
  onClose,
  onOpenSubpage,
}: {
  option: NewMenuOption;
  onClose: () => void;
  onOpenSubpage?: (option: NewMenuOption) => void;
}) {
  const { key, label, ariaLabel, icon, onSelect, keys, pro, subpage } = option;
  return (
    <button
      type="button"
      role="menuitem"
      aria-label={ariaLabel}
      aria-haspopup={subpage ? 'menu' : undefined}
      data-new-subpage={subpage ? key : undefined}
      onClick={() => {
        if (subpage && onOpenSubpage) {
          onOpenSubpage(option);
          return;
        }
        onSelect();
        onClose();
      }}
      onKeyDown={subpage && onOpenSubpage ? (e) => {
        const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
        if ((rtl && e.key === 'ArrowLeft') || (!rtl && e.key === 'ArrowRight')) {
          e.preventDefault();
          e.stopPropagation();
          onOpenSubpage(option);
        }
      } : undefined}
      className={`w-full flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 min-h-8 ${TOUCH_ROW} scroll-mt-12 text-body text-start text-pn-soft hover:bg-pn/5 focus-visible:bg-track transition cursor-pointer`}
    >
      {/* Accent, like every other menu that lists things to go to or
          make: the rail rows, the sidebar option menus and the view
          picker. Grey here made this the one menu whose glyphs read as
          decoration. The colour lives on the row rather than in
          NEW_GLYPHS, because the same glyphs are also drawn inside the
          New button itself, where they sit on an accent-tinted pill. */}
      <span className="shrink-0 text-accent">{icon}</span>
      <span className="min-w-0 leading-snug hyphens-auto [overflow-wrap:anywhere]">{label}</span>
      {pro && (
        <span className="ms-auto shrink-0 inline-flex items-center">
          <IconUpgrade size={13} />
        </span>
      )}
      {subpage && (
        <CaretRight aria-hidden="true" className="ms-auto shrink-0 text-pn-muted" />
      )}
      {!subpage && keys && !isTouchOnly() && <span className="ms-auto hidden sm:inline-flex shrink-0"><Kbd>{keys}</Kbd></span>}
    </button>
  );
}

/**
 * Keep the same two columns on the phone so the full picker stays short.
 */
function NewMenuRows({
  options,
  onClose,
  onOpenSubpage,
}: {
  options: NewMenuOption[];
  onClose: () => void;
  onOpenSubpage?: (option: NewMenuOption) => void;
}) {
  const { t } = useTranslation('notes');
  if (options.some((o) => o.group)) {
    const templates = options.filter(o => o.group === 'templates');
    const tools = options.filter(o => !o.group);
    return (
      <div className="w-full md:w-[26.25rem] max-w-full [overflow-wrap:anywhere]">
        <div className="grid grid-cols-2">
          {NEW_MENU_COLUMNS.map((column, i) => (
            <div key={i} className="min-w-0">
              {column.map(({ group, label }) => {
                const rows = options.filter((o) => o.group === group);
                if (rows.length === 0) return null;
                return (
                  <div key={group} role="group" aria-label={t(label)}>
                    <SectionEyebrow className="px-2 sm:px-3 pt-2 pb-0.5">{t(label)}</SectionEyebrow>
                    {rows.map((option) => <NewMenuRow key={option.key} option={option} onClose={onClose} onOpenSubpage={onOpenSubpage} />)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {templates.length > 0 && (
          <div role="group" aria-label={t('templates.title')}>
            <SectionEyebrow className="px-2 sm:px-3 pt-2 pb-0.5">{t('templates.title')}</SectionEyebrow>
            <div className="grid grid-cols-2">
              {templates.map(option => <NewMenuRow key={option.key} option={option} onClose={onClose} onOpenSubpage={onOpenSubpage} />)}
            </div>
          </div>
        )}
        {tools.length > 0 && (
          <div className="mt-1 grid grid-cols-2 border-t border-divider pt-1">
            {tools.map(option => <NewMenuRow key={option.key} option={option} onClose={onClose} onOpenSubpage={onOpenSubpage} />)}
          </div>
        )}
      </div>
    );
  }
  if (options.some((o) => o.column !== undefined)) {
    const top: NewMenuOption[] = [];
    const columns: [NewMenuOption[], NewMenuOption[]] = [[], []];
    for (const o of options) {
      if (o.column === 'top') top.push(o);
      else columns[o.column ?? 0].push(o);
    }
    const groupSections = (list: NewMenuOption[]) => {
      const sections: { label?: string; rows: NewMenuOption[] }[] = [];
      for (const opt of list) {
        if (opt.sectionBefore || sections.length === 0) sections.push({ label: opt.sectionBefore, rows: [opt] });
        else sections[sections.length - 1]!.rows.push(opt);
      }
      return sections;
    };
    const populatedCols = columns.filter((col) => col.length > 0);
    return (
      <div className="w-full md:w-[26.25rem] max-w-full [overflow-wrap:anywhere]">
        {top.length > 0 && (
          <div className={populatedCols.length > 0 ? 'border-b border-divider pb-1 mb-0.5' : undefined}>
            {groupSections(top).map((sec, sIdx) => (
              <div key={sec.label ?? sIdx} role={sec.label ? 'group' : undefined} aria-label={sec.label}>
                {sec.label && <SectionEyebrow className="px-2 sm:px-3 pt-2 pb-0.5">{sec.label}</SectionEyebrow>}
                <div className={`grid ${sec.rows.length > 1 ? 'grid-cols-1 min-[340px]:grid-cols-2' : 'grid-cols-1'}`}>
                  {sec.rows.map((option) => <NewMenuRow key={option.key} option={option} onClose={onClose} onOpenSubpage={onOpenSubpage} />)}
                </div>
              </div>
            ))}
          </div>
        )}
        {populatedCols.length > 0 && (
          <div className={`grid ${populatedCols.length > 1 ? 'grid-cols-1 min-[340px]:grid-cols-2' : 'grid-cols-1'}`}>
            {populatedCols.map((col, colIdx) => (
              <div key={colIdx} className="min-w-0">
                {groupSections(col).map((sec, sIdx) => (
                  <div key={sec.label ?? sIdx} role={sec.label ? 'group' : undefined} aria-label={sec.label}>
                    {sec.label && <SectionEyebrow className="px-2 sm:px-3 pt-2 pb-0.5">{sec.label}</SectionEyebrow>}
                    {sec.rows.map((option) => <NewMenuRow key={option.key} option={option} onClose={onClose} onOpenSubpage={onOpenSubpage} />)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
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
          <NewMenuRow option={option} onClose={onClose} onOpenSubpage={onOpenSubpage} />
        </Fragment>
      ))}
    </>
  );
}

function NewMenuPanel({ panelRef, pages, options, title, onClose, isPhone, floating, style }: {
  panelRef: RefObject<HTMLDivElement | null>;
  pages: ReturnType<typeof useNewMenuPages>;
  options: NewMenuOption[];
  title?: string;
  onClose: () => void;
  isPhone: boolean;
  floating?: boolean;
  style: React.CSSProperties;
}) {
  const { t } = useTranslation(['notes', 'common']);
  const heading = title ?? t('header.new');
  const onBack = pages.active ? pages.goBack : undefined;
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => menuKeys(e, onBack);
  const onContextMenu = floating ? (e: ReactMouseEvent) => { e.preventDefault(); e.stopPropagation(); } : undefined;
  const activeTitle = pages.active ? pages.active.page.title : heading;
  const visibleOptions = pages.active ? filterSubpageOptions(pages.active.page.options, pages.query) : options;
  const body = (
    <>
      {pages.active?.page.searchable && (
        <SubpageSearchBar
          query={pages.query}
          placeholder={pages.active.page.searchPlaceholder ?? t('common:customForm.searchItems')}
          inputRef={pages.searchRef}
          onChange={pages.setQuery}
          onJumpFirst={pages.jumpFirst}
        />
      )}
      {pages.active && visibleOptions.length === 0 ? (
        <p className="px-4 py-6 text-center text-small text-pn-muted">
          {pages.active.page.emptyText ?? t('common:customForm.noMatchingItems')}
        </p>
      ) : (
        <NewMenuRows options={visibleOptions} onClose={onClose} onOpenSubpage={pages.openSubpage} />
      )}
    </>
  );

  if (isPhone) {
    return (
      <PhoneSheet
        onClose={onClose}
        title={activeTitle}
        layer="z-[1000]"
        role="menu"
        panelRef={panelRef}
        panelProps={{ tabIndex: -1, onKeyDown, onContextMenu }}
        bodyClassName="py-1"
      >
        {pages.active && (
          <div className="px-2 pb-1 border-b border-divider">
            <button
              type="button"
              onClick={pages.goBack}
              className={`inline-flex items-center gap-1.5 px-2 py-1 ${TOUCH_ROW} rounded-md text-small font-medium text-accent hover:bg-pn/5 cursor-pointer`}
            >
              <ArrowLeft aria-hidden="true" />
              <span>{t('common:actions.back')}</span>
            </button>
          </div>
        )}
        {body}
      </PhoneSheet>
    );
  }
  return createPortal(
    <div
      ref={panelRef}
      role="menu"
      aria-label={activeTitle}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={style}
      onContextMenu={onContextMenu}
      className={`w-max max-h-[calc(100dvh-1rem)] overflow-y-auto bg-surface-2 border border-divider rounded-lg shadow-lg pb-1 ${
        floating ? 'z-[1000] max-w-[calc(100vw-1rem)]' : 'z-50 max-w-[calc(100vw-1.5rem)]'
      }`}
    >
      <NewMenuHeading title={activeTitle} onBack={onBack} onClose={onClose} />
      {body}
    </div>,
    document.body,
  );
}

/**
 * The full New menu at a point of the window, for the right-click menu's New row.
 * With `beside` (the row's box) it opens next to it, on the side with room;
 * without it (the keyboard) at the point. Escape, a press outside or a pick closes it.
 */
export function FloatingNewMenu({ at, beside, options, title, onClose }: { at: { x: number; y: number }; beside?: DOMRect; options: NewMenuOption[]; title?: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const small = useIsSmallScreen();
  const phoneLayout = useIsPhoneLayout();
  const isPhone = small || (!!title && phoneLayout);
  const pages = useNewMenuPages(ref, isPhone);
  useEscapeToClose(onClose);
  // A hover submenu leaves the parent context menu in charge of the keys.
  useWindowFocus(ref, !beside && (isPhone || !!pos));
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
  }, [at.x, at.y, beside, isPhone, pages.active?.triggerKey]);
  useEffect(() => {
    if (isPhone) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [isPhone, onClose]);

  return (
    <NewMenuPanel
      panelRef={ref} pages={pages} options={options} title={title} onClose={onClose} isPhone={isPhone} floating
      style={{ position: 'fixed', left: pos?.left ?? at.x, top: pos?.top ?? at.y, visibility: pos ? 'visible' : 'hidden' }}
    />
  );
}

/** Shared menu list drawn by NewDropdown, NewSplitButton and NewButton's docked touch long-press. */
function NewMenuList({
  options,
  title,
  docked,
  side = null,
  anchorRef,
  onClose,
}: {
  options: NewMenuOption[];
  title?: string;
  docked: boolean;
  /** Where in the sidebar the button sits (`wide` open, `rail` collapsed), or null in a header/bar. */
  side?: 'wide' | 'rail' | null;
  /** Trigger wrapper kept out of outside-click dismissal and used to anchor the portal. */
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const isPhone = useIsSmallScreen();
  const ref = useRef<HTMLDivElement | null>(null);
  const pages = useNewMenuPages(ref, isPhone);
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  // Portal to document.body so a scrolling/compact collapsed rail (.pn-rail)
  // neither clips the menu with overflow-x:hidden nor crushes menuitem buttons.
  const pos = usePopoverPosition(!isPhone, anchorRef, ref, {
    placement: side === 'rail' ? 'side' : 'vertical',
    align: side ? (rtl ? 'end' : 'start') : (rtl ? 'start' : 'end'),
    preferAbove: docked,
    gap: docked || side === 'rail' ? 8 : 4,
    shrink: true,
    contentKey: `${options.length}:${pages.active?.triggerKey ?? ''}`,
  });
  useWindowFocus(ref, isPhone || !!pos);
  useEffect(() => {
    if (isPhone) return;
    const handler = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node | null;
      if (target instanceof Element && target.closest('[data-pn-sheet-backdrop]')) return;
      if (ref.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    const evt = typeof PointerEvent !== 'undefined' ? 'pointerdown' : 'mousedown';
    document.addEventListener(evt, handler as EventListener, true);
    return () => document.removeEventListener(evt, handler as EventListener, true);
  }, [isPhone, anchorRef, onClose]);

  return (
    <NewMenuPanel
      panelRef={ref} pages={pages} options={options} title={title} onClose={onClose} isPhone={isPhone}
      style={{
        position: 'fixed',
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        ...(pos?.maxHeight !== undefined ? { maxHeight: pos.maxHeight } : {}),
        visibility: pos ? 'visible' : 'hidden',
      }}
    />
  );
}

export function NewTabButton({ options }: { options: NewMenuOption[] }) {
  const { t } = useTranslation('shell');
  const title = t('tabStrip.newTab');
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEscapeToClose(() => setOpen(false), open);
  return (
    <>
      <IconButton
        ref={ref}
        label={title}
        position="below"
        className="align-top border-4 border-transparent !rounded-[10px] bg-clip-padding aria-expanded:bg-pn/10"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <BarePlus size={17} weight="regular" aria-hidden="true" />
      </IconButton>
      {open && <NewMenuList title={title} options={options} docked={false} anchorRef={ref} onClose={() => setOpen(false)} />}
    </>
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
          <BarePlus size={docked ? 22 : 20} weight="regular" className="shrink-0" aria-hidden="true" />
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
        <NewMenuList options={allOptions} docked={docked} side={side} anchorRef={internalWrapRef} onClose={() => setLongPressOpen(false)} />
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

  return (
    // Z-index tier system - the NewButton wrapper must not create a z-20 stacking context, or it traps the MobileHeader's z-50 pillar dropdown beneath it in the Vault view.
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
      {open && <NewMenuList options={options} docked={docked} side={side} anchorRef={ref} onClose={() => setOpen(false)} />}
    </NewButton>
  );
}

/**
 * Split "New" button for pillars whose primary creation stays 1-click (Notes,
 * Events) while a trailing caret keeps templates alongside the full menu. On the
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
  const { docked, slot, side, inPlace, allOptions } = useContext(NewButtonDock);
  const { t } = useTranslation('notes');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEscapeToClose(() => setOpen(false), open);
  useEffect(() => setOpen(false), [slot, label]);

  if ((!options.length && !allOptions?.length) || docked || side === 'rail') {
    return <NewButton label={label} keys={keys} onClick={onClick} />;
  }

  const moved = !inPlace && !!side;
  if (moved && !slot) return null;

  const caretLabel = allOptions?.length ? t('header.new') : menuLabel;
  // The full menu's Quick add already inherits Calendar's selected day.
  const choices = allOptions?.length
    ? [...allOptions, ...options.filter(o => o.key !== 'quickAddNinja').map(o => ({ ...o, group: 'templates' as const }))]
    : options;
  const isWide = side === 'wide';
  const body = (
    <div ref={ref} className={isWide ? 'relative flex flex-1 min-w-0' : 'relative shrink-0'}>
      <div
        className={
          // TOUCH_ROW here too: the halves grow to 44px on a touch screen, and
          // a box that stayed 32px cut them off with the content 6px low (#1272).
          isWide
            ? `flex h-8 w-full min-w-0 items-stretch rounded-md bg-accent-fill text-body font-semibold text-white ${TOUCH_ROW}`
            : `inline-flex h-9 items-stretch rounded-lg bg-accent-fill text-white ${TOUCH_ROW}`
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
                ? `flex h-full w-full min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-s-md px-2 hover:bg-accent-fill-hover active:scale-[0.98] transition cursor-pointer ${TOUCH_ROW}`
                : `inline-flex h-full w-9 items-center justify-center rounded-s-lg hover:bg-accent-fill-hover active:scale-95 transition cursor-pointer ${TOUCH_TARGET}`
            }
          >
            <BarePlus size={20} weight="regular" className="shrink-0" aria-hidden="true" />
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
          label={caretLabel}
          position={side ? 'below' : 'below-end'}
          disabled={open}
          className="inline-flex shrink-0"
        >
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={caretLabel}
            aria-haspopup="menu"
            aria-expanded={open}
            className={
              isWide
                ? `inline-flex h-full shrink-0 items-center justify-center rounded-e-md px-1.5 hover:bg-accent-fill-hover active:scale-[0.98] transition cursor-pointer ${TOUCH_TARGET}`
                : `inline-flex h-full shrink-0 items-center justify-center rounded-e-lg px-1.5 hover:bg-accent-fill-hover active:scale-95 transition cursor-pointer ${TOUCH_TARGET}`
            }
          >
            <CaretDown weight="bold" className="shrink-0" />
          </button>
        </HoverLabel>
      </div>
      {open && <NewMenuList options={choices} docked={false} side={side} anchorRef={ref} onClose={() => setOpen(false)} />}
    </div>
  );
  return moved && slot ? createPortal(body, slot) : body;
}
