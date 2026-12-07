import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { ContextMenuItem } from '../ContextMenu';
import { ArrowsInLineHorizontal, CaretDown, Columns, PushPin, X, XSquare } from '../icons';
import { LooksContext, PathGlyph, useNoteIconPaths } from '../looks/LookGlyph';
import { resolveNoteLook, type NoteLook } from '../itemStyles';
import { noteFaviconDomain, typeGlyph } from '../NoteRow';
import { Favicon } from '../VaultItem';
import { OverflowTip } from '../OverflowTip';
import { HoverLabel } from '../HoverLabel';
import { isItemDrag, readItemDrag } from '../itemDrag';
import { MAC_DRAG_PROPS } from '../macTitlebar';
import { DRAG_SOURCE, DragPreview, DropLine, halfOf, nearestRow, usePointerReorder } from '../ui';

/** The width of a pinned tab, which is its icon alone (`w-10` on the tab). */
const PINNED_WIDTH = 40;

/**
 * The tabs above the editor. It owns no state: the list of tabs comes from
 * `useOpenTabs`, and the active tab is whichever one holds the open item, so
 * an item opened from the list leaves every tab unmarked. A pinned tab is its
 * icon alone. When the tabs do not fit, a count at the end names how many are
 * out of view and opens a list of them. In zen mode the strip is quiet
 * (titles only, on the editor surface, the active tab marked by its text and a
 * thin underline), with the same widths, count and list: only the look changes.
 * Spec: docs/internal/specs/note-tabs.md (section 3)
 */
export default function TabStrip({
  tabs,
  activeId,
  pinnedIds,
  titleOf,
  isGated,
  onActivate,
  onClose,
  onCloseOthers,
  onCloseAll,
  onTogglePin,
  sideBySide,
  onMove,
  onOpenItems,
  onContextMenu,
  zen = false,
}: {
  tabs: LocalNote[];
  activeId: string | null;
  pinnedIds: Set<string>;
  titleOf: (n: LocalNote) => string;
  /** Behind the PIN right now: the tab then reads nothing from the body. */
  isGated: (n: LocalNote) => boolean;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onCloseAll: () => void;
  onTogglePin: (id: string) => void;
  /** Opens the tab's item beside the open one; absent where it cannot be
   *  offered, and `offers` is false for an item already on screen.
   *  Spec: docs/internal/specs/side-by-side-notes.md (section 2) */
  sideBySide?: { offers: (id: string) => boolean; open: (id: string) => void };
  onMove: (id: string, beforeId: string | null) => void;
  /** List items dropped on the strip: each opens as a tab before `beforeId`
   *  (null: at the end). The trackpad's way to open a tab where Alt-click is
   *  taken (#625), as a link dragged onto a browser's tab bar. */
  onOpenItems: (ids: string[], beforeId: string | null) => void;
  onContextMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  /** The zen look: no icons, pin marks, dividers, tints or raised card. */
  zen?: boolean;
}) {
  const { t } = useTranslation('shell');
  const stripRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef<HTMLDivElement | null>(null);
  // Pinned tabs come first in `tabs`, so they are its first `pinnedCount`.
  const pinnedCount = tabs.filter((n) => pinnedIds.has(n.id)).length;
  type Slot = { id: string; side: 'before' | 'after' };
  /** The tab a slot puts the dragged one in front of; null is the end. */
  const beforeIdOf = (slot: Slot | null): string | null => {
    if (!slot) return null;
    const at = tabs.findIndex((n) => n.id === slot.id);
    return slot.side === 'before' ? slot.id : (tabs[at + 1]?.id ?? null);
  };
  /**
   * Where a point over the strip lands. A tab never crosses the pinned
   * boundary, so over the other group the slot sits on that boundary, where
   * the tab will land. `dragPinned` is null for list items, which open as
   * unpinned tabs.
   */
  const slotAt = (x: number, y: number, dragPinned: boolean): Slot | null => {
    const el = nearestRow(stripRef.current, x, y, 'x');
    const id = el?.dataset.reorderId;
    if (!el || !id) return null;
    let slot: Slot = { id, side: halfOf(el, x, y, 'x') };
    if (pinnedIds.has(id) !== dragPinned) {
      const group = tabs.filter((n) => pinnedIds.has(n.id) === dragPinned);
      const edge = dragPinned ? group[group.length - 1] : group[0];
      if (edge) slot = { id: edge.id, side: dragPinned ? 'after' : 'before' };
    }
    return slot;
  };
  // A tab moves on the shared reorder engine (ui/reorder.tsx), like every
  // list a person arranges.
  const { drag, pressProps, endedDrag, preview } = usePointerReorder<Slot>({
    resolve: (id, x, y) => {
      const slot = slotAt(x, y, pinnedIds.has(id));
      const before = beforeIdOf(slot);
      const at = tabs.findIndex((n) => n.id === id);
      // A slot that leaves the tab where it is draws no line.
      return !slot || before === id || before === (tabs[at + 1]?.id ?? null) ? null : slot;
    },
    targetKey: (slot) => `${slot.id}:${slot.side}`,
    onDrop: (id, slot) => onMove(id, beforeIdOf(slot)),
  });
  /** Items from a list over the strip: an HTML5 drag, since its data comes
   *  from another part of the app. They open as unpinned tabs. */
  const [itemAt, setItemAt] = useState<Slot | null>(null);
  const takeItems = (e: React.DragEvent): boolean => {
    if (!isItemDrag(e.dataTransfer)) return false;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const next = slotAt(e.clientX, e.clientY, false);
    if (next?.id !== itemAt?.id || next?.side !== itemAt?.side) setItemAt(next);
    return true;
  };
  const dropAt = drag ? drag.target : itemAt;

  useEffect(() => {
    const strip = stripRef.current;
    if (!activeId || !strip) return;
    strip
      .querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // The active tab's extra pixel (-mb-px) makes block 'nearest' lift the
    // strip by 1 px; a strip only scrolls sideways.
    strip.scrollTop = 0;
  }, [activeId, tabs.length]);

  // A pinned tab offers no way to close it; the bulk rows appear only while
  // there is an unpinned tab for them to close.
  const menuFor = (id: string): ContextMenuItem[] => {
    const pinned = pinnedIds.has(id);
    const isTemplate = tabs.find((n) => n.id === id)?.type === 'template';
    const closable = tabs.filter((n) => !pinnedIds.has(n.id));
    const items: ContextMenuItem[] = isTemplate && !pinned
      ? []
      : [{ label: t(pinned ? 'contextMenu.unpinTab' : 'contextMenu.pinTab'), icon: <PushPin weight={pinned ? 'fill' : 'bold'} />, onSelect: () => onTogglePin(id) }];
    if (sideBySide?.offers(id)) items.push({ label: t('contextMenu.openSideBySide'), icon: <Columns />, onSelect: () => sideBySide.open(id) });
    if (!pinned) items.push({ label: t('contextMenu.closeTab'), icon: <X />, onSelect: () => onClose(id) });
    if (closable.some((n) => n.id !== id)) items.push({ label: t('contextMenu.closeOtherTabs'), icon: <ArrowsInLineHorizontal />, onSelect: () => onCloseOthers(id) });
    if (closable.length > 0) items.push({ label: t('contextMenu.closeAllTabs'), icon: <XSquare />, onSelect: onCloseAll });
    return items;
  };

  // The tabs wholly or partly out of view; the count at the end names how
  // many and lists them.
  const [hidden, setHidden] = useState<string[]>([]);
  /** Whether tabs continue past the start or the end of the view. */
  const [cut, setCut] = useState({ start: false, end: false, rtl: false });
  const measure = useCallback(() => {
    const el = stripRef.current;
    if (!el) return;
    // The pinned group stays in view and covers the start of the strip, so a
    // tab under it is out of view too.
    const box = el.getBoundingClientRect();
    let { left, right } = box;
    const pin = pinnedRef.current?.getBoundingClientRect();
    if (pin) {
      if (getComputedStyle(el).direction === 'rtl') right = pin.left;
      else left = pin.right;
    }
    const out: string[] = [];
    el.querySelectorAll<HTMLElement>('[role="tab"]').forEach((tab) => {
      if (pinnedRef.current?.contains(tab)) return;
      const r = tab.getBoundingClientRect();
      if ((r.left < left - 1 || r.right > right + 1) && tab.dataset.tabId) out.push(tab.dataset.tabId);
    });
    setHidden((prev) => (prev.length === out.length && prev.every((id, i) => id === out[i]) ? prev : out));
    // scrollLeft runs negative in a right-to-left strip.
    const past = Math.abs(el.scrollLeft);
    const next = { start: past > 1, end: past + el.clientWidth < el.scrollWidth - 1, rtl: getComputedStyle(el).direction === 'rtl' };
    setCut((prev) => (prev.start === next.start && prev.end === next.end && prev.rtl === next.rtl ? prev : next));
  }, []);
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', measure); };
  }, [measure, tabs.length, pinnedCount, activeId, zen]);

  const moreTabs = (): ContextMenuItem[] => tabs.filter((n) => hidden.includes(n.id)).map((n) => {
    const { Icon } = typeGlyph(n.type);
    return { label: titleOf(n), icon: <Icon />, onSelect: () => onActivate(n.id) };
  });

  const activeAt = tabs.findIndex((n) => n.id === activeId);
  // The row's own color rule (`useNoteColor` resolves the same way), read here
  // rather than per tab because a divider depends on both of its neighbours.
  const { styles, tintNotes, noteColorStyle, filter } = useContext(LooksContext);
  const looks = tabs.map((n) => resolveNoteLook(n.id, n.tags, n.folderId, styles, tintNotes, noteColorStyle, filter));
  // A hairline only between two plain resting tabs: the active tab and a
  // tinted tab each have their own edges, and a line against those reads as
  // a stray mark. An accent tab has no tint, so it keeps its line.
  const plain = (i: number) => i !== activeAt && looks[i]?.style !== 'background';

  const renderTab = (n: LocalNote, i: number) => (
        <Tab
          key={n.id}
          note={n}
          title={titleOf(n)}
          gated={isGated(n)}
          look={looks[i] ?? null}
          active={i === activeAt}
          pinned={pinnedIds.has(n.id)}
          divider={!zen && i < tabs.length - 1 && plain(i) && plain(i + 1)}
          zen={zen}
          cutOff={hidden.includes(n.id)}
          dragging={drag?.id === n.id}
          dropSide={dropAt?.id === n.id ? dropAt.side : null}
          closeLabel={t('tabStrip.close', { title: titleOf(n) })}
          onActivate={() => { if (!endedDrag()) onActivate(n.id); }}
          onClose={() => onClose(n.id)}
          onContextMenu={(e) => onContextMenu(e, menuFor(n.id))}
          press={pressProps(n.id)}
        />
  );

  // A tab cut by an edge of the view fades out there instead of ending in
  // the middle of a letter. Overlays in the strip's own color rather than a
  // mask, because a mask would also hide the title tips below the strip.
  const fade = (side: 'start' | 'end') => (
    <span
      aria-hidden="true"
      className={`absolute top-0 bottom-0 w-6 z-30 pointer-events-none ${side === 'start' ? '' : 'end-0'}`}
      style={{
        ...(side === 'start' ? { insetInlineStart: pinnedCount * PINNED_WIDTH } : {}),
        background: `linear-gradient(to ${(side === 'start') !== cut.rtl ? 'right' : 'left'}, rgb(var(${zen ? '--pn-surface-2' : '--pn-surface-1'})), transparent)`,
      }}
    />
  );

  return (
    <div {...MAC_DRAG_PROPS} data-zen={zen ? 'on' : undefined} className={`pn-mac-editor-tabs flex items-end shrink-0 select-none border-b border-divider ps-2 ${zen ? '' : 'bg-surface-1'}`}>
    <div className="relative flex-1 min-w-0 flex">
    {cut.start && fade('start')}
    {cut.end && fade('end')}
    <div
      ref={stripRef}
      role="tablist"
      aria-label={t('tabStrip.label')}
      // overflow-y stays hidden: overflow-x-auto alone makes it auto too, and
      // the active tab's extra pixel (-mb-px) then scrolls the strip by 1 px.
      className="flex-1 min-w-0 flex items-end overflow-x-auto overflow-y-hidden scrollbar-none pt-1"
      // A tab scrolled into view stops beside the pinned group, not under it.
      style={pinnedCount > 0 ? { scrollPaddingInlineStart: pinnedCount * PINNED_WIDTH } : undefined}
      onDragOver={takeItems}
      // Taken on entry too: a quick drop can come before the first dragover.
      onDragEnter={takeItems}
      // An item drag has no dragend here, so leaving the strip clears its marker.
      onDragLeave={(e) => {
        if (itemAt && !e.currentTarget.contains(e.relatedTarget as Node | null)) setItemAt(null);
      }}
      onDrop={(e) => {
        if (!isItemDrag(e.dataTransfer)) return;
        e.preventDefault();
        const ids = readItemDrag(e.dataTransfer);
        // No marker (a drop on the strip's bare end): the items go last.
        if (ids.length > 0) onOpenItems(ids, beforeIdOf(itemAt));
        setItemAt(null);
      }}
    >
      {pinnedCount > 0 && (
        // The pinned tabs stay at the start while the rest scroll, as in a
        // browser. The group is opaque, on the strip's own surface, so a tab
        // scrolling under it does not show through.
        <div ref={pinnedRef} className={`sticky start-0 z-20 flex items-end shrink-0 ${zen ? 'bg-surface-2' : 'bg-surface-1'}`}>
          {tabs.slice(0, pinnedCount).map((n, i) => renderTab(n, i))}
        </div>
      )}
      {tabs.slice(pinnedCount).map((n, i) => renderTab(n, i + pinnedCount))}
    </div>
    </div>
    {hidden.length > 0 && (
      <HoverLabel label={t('tabStrip.moreTabs')} position="below" className="shrink-0">
        <button
          type="button"
          aria-label={t('tabStrip.moreTabs')}
          onClick={(e) => onContextMenu(e, moreTabs())}
          className={`flex items-center gap-0.5 h-7 mb-0.5 mx-1 px-2 rounded-md text-small tabular-nums text-pn-muted hover:text-pn ${zen ? '' : 'hover:bg-pn/5'}`}
        >
          <CaretDown aria-hidden="true" />
          {hidden.length}
        </button>
      </HoverLabel>
    )}
    <DragPreview active={!!drag} preview={preview} variant="row">
      {(() => {
        const dragged = drag ? tabs.find((n) => n.id === drag.id) : null;
        if (!dragged) return null;
        return <span className="truncate font-medium" dir="auto">{titleOf(dragged)}</span>;
      })()}
    </DragPreview>
    </div>
  );
}

/**
 * One tab. The item's type glyph (or its site's icon) and its color come from
 * the same helpers the list row uses, so a tab and its row always match.
 */
function Tab({
  note: n, title, gated, look, active, pinned, divider, zen, cutOff, dragging, dropSide, closeLabel,
  onActivate, onClose, onContextMenu, press,
}: {
  note: LocalNote;
  title: string;
  gated: boolean;
  look: NoteLook | null;
  active: boolean;
  /** Its icon alone, no X, and deaf to the middle button. */
  pinned: boolean;
  divider: boolean;
  zen: boolean;
  /** Partly out of view: it offers no X, so a click on the sliver that shows
   *  only opens it (and scrolls it into view) and never closes it. */
  cutOff: boolean;
  dragging: boolean;
  dropSide: 'before' | 'after' | null;
  closeLabel: string;
  onActivate: () => void;
  onClose: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  /** The press that starts a reorder drag (ui/reorder.tsx). */
  press: Record<string, unknown>;
}) {
  const { Icon, color: glyphColor } = typeGlyph(n.type);
  // The note's own icon wins over its site icon, so a pinned tab can be told
  // apart from the next one.
  const iconPaths = useNoteIconPaths(n.id, n);
  const domain = gated || iconPaths ? '' : noteFaviconDomain(n);
  // While a site has no icon to show, the tab draws its type glyph, as a
  // list row draws its themed placeholder; the Favicon stays mounted
  // (hidden) so it can still load and report back.
  const [noIcon, setNoIcon] = useState(false);
  const onMissing = useCallback((m: boolean) => setNoIcon(m), []);
  const color = look?.color ?? null;
  // Only a background look tints the tab; an accent keeps it plain and
  // colors the icon alone.
  const tint = look?.style === 'background' ? `var(--pn-label-${look.color}-tint)` : null;
  const ink = color ? `var(--pn-label-${color}-ink)` : 'var(--color-accent)';

  // In zen the icon only marks a pinned tab, so it drops the item color.
  const plainGlyph = zen;
  const glyph = (
    <>
      {domain && (
        <span
          className={noIcon ? 'hidden' : 'shrink-0 flex rounded-[4px]'}
          aria-hidden="true"
          // A site icon cannot take the ink, so an accent lays the tint
          // behind it instead.
          style={!plainGlyph && look?.style === 'accent' ? { padding: 2, margin: -2, background: `var(--pn-label-${look.color}-tint)` } : undefined}
        >
          <Favicon domain={domain} size={16} onMissing={onMissing} />
        </span>
      )}
      {iconPaths ? (
        <PathGlyph
          paths={iconPaths}
          className={`shrink-0 ${plainGlyph ? '' : color ? '' : active ? glyphColor : 'opacity-80'}`}
          style={!plainGlyph && color ? { color: ink } : undefined}
        />
      ) : (!domain || noIcon) && (
        <Icon
          aria-hidden="true"
          className={`shrink-0 ${plainGlyph ? '' : color ? '' : active ? glyphColor : 'opacity-80'}`}
          style={!plainGlyph && color ? { color: ink } : undefined}
        />
      )}
    </>
  );

  return (
    <div
      role="tab"
      data-tauri-drag-region="false"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      data-tab-id={n.id}
      data-reorder-id={n.id}
      aria-label={title}
      {...press}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); }
      }}
      // Middle button: the browser's own "close this tab".
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
      onAuxClick={(e) => { if (e.button === 1 && !pinned) { e.preventDefault(); onClose(); } }}
      onContextMenu={onContextMenu}
      style={zen ? undefined : {
        // The tint is drawn as an image, so the surface underneath (active,
        // hover) still shows through it, the way a colored list row does.
        ...(tint ? { backgroundImage: `linear-gradient(${tint}, ${tint})` } : {}),
        // One soft line for every active tab, colored or not.
        ...(active ? { boxShadow: `inset 0 2px 0 color-mix(in srgb, ${ink} 55%, transparent)` } : {}),
      }}
      className={`group relative flex items-center gap-2 h-8 ${pinned ? 'w-10 flex-none justify-center' : 'min-w-[110px] max-w-[220px] flex-[0_1_220px] ps-3 pe-1.5'} rounded-t-[9px] text-compact cursor-pointer select-none transition-colors ${
        zen
          ? active ? 'text-pn' : 'text-pn-muted hover:text-pn'
          : active
            ? 'bg-surface-2 border border-b-0 border-divider text-pn -mb-px h-[calc(2rem+1px)] z-10'
            : 'border border-transparent border-b-0 text-pn-muted hover:bg-pn/5 hover:text-pn'
      } ${dragging ? DRAG_SOURCE : ''}`}
    >
      {pinned ? (
        // A pinned tab is its icon alone, as in a browser, in zen too, so
        // both looks share one width; its title shows in the tip every time.
        // The wrapper covers the tab's 1 px border, so the tip lines up with
        // the tab's outer edge.
        <OverflowTip text={title} always className="flex items-center justify-center -mx-px w-[calc(100%+2px)] h-full">
          {glyph}
        </OverflowTip>
      ) : (
        <>
          {!zen && glyph}
          {/* The full title in the app's own tip, and only when it is cut
              off. On a resting tab the X takes no room until hover, when
              the title gives way to it. */}
          <OverflowTip text={title} className={`flex-1 min-w-0 flex ${active || cutOff ? '' : 'group-hover:pe-6 group-focus-within:pe-6'}`}>
            <span dir="auto" className={`min-w-0 truncate ${active && !zen ? 'font-medium' : ''}`}>{title}</span>
          </OverflowTip>
          {!cutOff && <button
            type="button"
            aria-label={closeLabel}
            data-no-drag
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            className={`flex items-center justify-center w-5 h-5 rounded-md hover:bg-pn/10 ${
              active ? 'shrink-0' : 'absolute end-1.5 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
            }`}
          >
            <X size={11} />
          </button>}
        </>
      )}
      {dropSide && <DropLine edge={dropSide === 'before' ? 'start' : 'end'} />}
      {/* The zen mark of the active tab: inside the tab, because the strip
          scrolls sideways and so cuts anything drawn over its hairline. */}
      {zen && active && (
        <span aria-hidden="true" className="absolute inset-x-3 bottom-0 h-px bg-current opacity-40 pointer-events-none" />
      )}
      {divider && !dropSide && (
        <span
          aria-hidden="true"
          className="absolute end-0 top-1/2 -translate-y-1/2 h-4 w-px bg-divider group-hover:opacity-0"
        />
      )}
    </div>
  );
}
