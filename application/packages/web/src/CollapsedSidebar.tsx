import { TOUCH_TARGET } from './touchTarget';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { LogoIcon } from './LogoIcon';
import { HoverLabel } from './HoverLabel';
import { Folder, Gear, Hash, LockSimple, LockSimpleOpen, Sidebar, Trash, UserPlus, UsersThree } from './icons';
import { KATANA_LINE, NinjaIcon } from './NinjaIcon';
import { isViewShown, type View } from './views';
import { tabGestures } from './listItem';
import { viewTabIdFor } from './notesView/tabTargets';
import { isProtectableView, type SectionLockControls } from './sectionLock';
import { useLongPressContextMenu } from './ContextMenu';
import { hiddenAtZero, viewRows } from './viewRows';
import { SIDEBAR_ACTIVE, SIDEBAR_DROP_INSIDE, SIDEBAR_ICON_PX } from './sidebarUI';
import { keyText, sectionKeyText } from './shortcutMatch';
import { SpaceMenu } from './SpaceSwitch';
import { useSharedSpacesContext } from './collab/SharedSpacesContext';
import { useSpaces } from './SpacesContext';
import { SideNewFallback } from './NewButton';
import type { SpaceView } from './spaces';
import { CloseButton, IconButton, Popover } from './ui';
import { BrowseSortButton, SidebarBrowse, type SidebarBrowseData } from './SidebarBrowse';
import { useRailItemDrop } from './useRailItemDrop';
import { isItemDrag } from './itemDrag';
import { MAC_DRAG_PROPS } from './macTitlebar';
import { onRowListKeyDown } from './sidebarKeys';

type FlyoutMode = 'tags' | 'folders';

/** Rest duration before a dragged note springs open the Tags or Folders flyout.
 *  Matches `SPRING_MS` in `useRailItemDrop.ts`. */
const RAIL_SPRING_MS = 600;

interface CollapsedSidebarProps {
  view: View;
  /** View the sidebar logo opens: follows "Show when app opens", falling back to Home when "Reopen where I left off" is on. */
  logoTargetView?: View;
  /** Right-click menu on the sidebar logo. */
  onLogoContextMenu?: (e: React.MouseEvent) => void;
  handleSelectView: (next: View) => void;
  /** The box a list's New button moves into on the rail (see NewButton). */
  newSlotRef: (node: HTMLDivElement | null) => void;
  /** Opens the quick switcher. */
  onJump: () => void;
  /** The space switch, while spaces are on. */
  spaces?: { active: SpaceView; onChange: (view: SpaceView) => void; locked?: boolean; noAll?: boolean };
  onExpandToTags: () => void;
  /** Expand the sidebar in Folders mode. */
  onExpandToFolders: () => void;
  /** Shared Tags + Folders data and actions for the anchored flyout. */
  browse: SidebarBrowseData;
  /** Markdown folder's own flyout content when the Markdown pillar has a folder open,
   *  keeping the encrypted tags/folders unreachable while it is active. */
  markdownFlyout?: {
    render: (section: FlyoutMode, onPick: () => void) => React.ReactNode;
    hasSelectedDir: boolean;
    hasSelectedTag: boolean;
  };
  /** Item count per pillar row, for the hover labels. An absent entry draws
   *  no count, which is not a zero: the Markdown pillar scans nothing until a
   *  folder is chosen. */
  viewCounts: Partial<Record<View, number>>;
  trashedCount: number;
  /** Section lock state and the row menu. */
  sectionLock: SectionLockControls;
  onOpenViewTab?: (view: View) => void;
  /** Views switched off in the sidebar options menu; the wide rail hides the
   *  same rows. */
  hiddenViews: View[];
}


/** Collapsed rail glyph size: +2px over `SIDEBAR_ICON_PX` so unboxed outline
 *  icons keep optical balance inside the 36px rail boxes without growing them. */
const RAIL_ICON_PX = 22;

/**
 * Fit tiers, cheapest first: `shed` drops the `.pn-rail-optional` items,
 * `compact` shrinks the buttons and the gaps, and `scroll` is the floor - a
 * scrolling rail cannot paint over the footer below it. See `index.css`.
 */
const RAIL_FIT_TIERS = ['full', 'shed', 'compact', 'scroll'] as const;

/**
 * Escalate the rail through the fit tiers until its content stops overflowing.
 * The rail's height and its content height both vary, so nothing can compare
 * them up front. `scrollHeight` is read straight after each tier's write, which
 * flushes it, so the loop reads the layout that tier produced.
 */
function useRailFit(ref: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const rail = ref.current;
    if (!rail) return;
    const fit = () => {
      for (const tier of RAIL_FIT_TIERS) {
        rail.dataset.fit = tier;
        // 1px of slack: both numbers are integers rounded off a fractional
        // rail height, so an exact fit can still read as one pixel over.
        if (tier === 'scroll' || rail.scrollHeight - rail.clientHeight <= 1) return;
      }
    };
    fit();
    // Height changes (window resize, a banner appearing) and row changes (a
    // count crossing zero, a pillar switched off) are the two things that can
    // break the fit, and the second one is watched as a DOM mutation rather
    // than as a dependency list so a row added later is covered for free.
    const ro = new ResizeObserver(fit);
    ro.observe(rail);
    const mo = new MutationObserver(fit);
    mo.observe(rail, { childList: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [ref]);
}

const iconBtn = (active: boolean) =>
  `w-9 h-9 flex items-center justify-center rounded-lg transition shrink-0 ${TOUCH_TARGET} ${
    active
      ? SIDEBAR_ACTIVE
      : 'text-pn-muted hover:bg-pn/5 hover:text-accent dark:hover:text-accent'
  }`;

const dimIconBtn = (active: boolean) =>
  `w-9 h-9 flex items-center justify-center rounded-lg transition shrink-0 ${TOUCH_TARGET} ${
    active
      ? SIDEBAR_ACTIVE
      : 'text-pn-muted hover:bg-pn/5 hover:text-pn-soft'
  }`;

export function CollapsedSidebar({
  view: privateView,
  logoTargetView = 'home',
  onLogoContextMenu,
  handleSelectView: privateSelectView,
  newSlotRef,
  onJump,
  spaces,
  onExpandToTags,
  onExpandToFolders,
  browse,
  markdownFlyout: privateMarkdownFlyout,
  viewCounts: privateViewCounts,
  trashedCount: privateTrashedCount,
  sectionLock,
  onOpenViewTab,
  hiddenViews,
}: CollapsedSidebarProps) {
  const { t } = useTranslation('shell');
  const { activeSpace, activeNav: sharedNav } = useSharedSpacesContext();
  const view: View = sharedNav ? sharedNav.view : privateView;
  const handleSelectView = sharedNav ? sharedNav.onSelectView : privateSelectView;
  const viewCounts = sharedNav ? sharedNav.viewCounts : privateViewCounts;
  const trashedCount = sharedNav ? sharedNav.trashedCount : privateTrashedCount;
  const markdownFlyout = sharedNav
    ? {
        render: (section: FlyoutMode, onPick: () => void) => (
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2 py-2">
            {sharedNav.renderBrowse(section, onPick)}
          </div>
        ),
        hasSelectedDir: sharedNav.hasSelectedFolder,
        hasSelectedTag: sharedNav.hasSelectedTag,
      }
    : privateMarkdownFlyout;
  const { spacesOn, effectiveHiddenViews } = useSpaces();
  const activeHiddenViews = spacesOn ? effectiveHiddenViews : hiddenViews;
  /** A switched-off row still draws while it IS the open view. */
  const showRow = (v: View) => (sharedNav ? (v === 'starred' || sharedNav.allowedViews.has(v)) : isViewShown(v, activeHiddenViews, view));
  const railRef = useRef<HTMLDivElement>(null);
  useRailFit(railRef);
  const hasRowMenu = (v: View) => isProtectableView(v) || (!!onOpenViewTab && !sharedNav && !!viewTabIdFor(v));
  const sectionMenuProps = useLongPressContextMenu(sectionLock.openMenu, hasRowMenu);
  const effectiveLogoTarget: View = sharedNav
    ? (sharedNav.allowedViews.has('home') ? 'home' : ([...sharedNav.allowedViews][0] ?? 'home'))
    : logoTargetView;
  const effectiveLogoContextMenu = sharedNav ? undefined : onLogoContextMenu;
  const logoLabel = effectiveLogoTarget === 'home'
    ? t('tagsRail.showAllItems')
    : (viewRows(t).find((r) => r.key === effectiveLogoTarget)?.label ?? t('tagsRail.showAllItems'));

  // Anchored flyout for Tags / Folders: lets users browse,
  // filter, sort, create, rename and drop items onto tags or folders without
  // expanding the full sidebar.
  const [flyout, setFlyout] = useState<FlyoutMode | null>(null);
  const [dragOverTrigger, setDragOverTrigger] = useState<FlyoutMode | null>(null);
  const tagsBtnRef = useRef<HTMLButtonElement | null>(null);
  const foldersBtnRef = useRef<HTMLButtonElement | null>(null);
  const flyoutPanelRef = useRef<HTMLDivElement | null>(null);
  const flyoutListRef = useRef<HTMLDivElement | null>(null);
  const springTimerRef = useRef<{ mode: FlyoutMode; timer: number } | null>(null);
  const springOpenedRef = useRef(false);
  const openedByKeyboardRef = useRef(false);
  const flyoutRef = useRef<FlyoutMode | null>(null);
  flyoutRef.current = flyout;
  const ignoreRefs = useMemo(() => [tagsBtnRef, foldersBtnRef], []);

  const browseCleanupRef = useRef(browse);
  browseCleanupRef.current = browse;

  const cancelSpringTimer = useCallback(() => {
    if (springTimerRef.current) {
      window.clearTimeout(springTimerRef.current.timer);
      springTimerRef.current = null;
    }
    setDragOverTrigger(null);
  }, []);

  const closeFlyout = useCallback((returnFocus = false) => {
    const prev = flyoutRef.current;
    if (!prev) return;
    const focusInside = !!flyoutPanelRef.current?.contains(document.activeElement);
    springOpenedRef.current = false;
    setFlyout(null);
    browseCleanupRef.current.setCreatingTag(false);
    browseCleanupRef.current.setRenamingTag(null);
    browseCleanupRef.current.setOpenTagMenu(null);
    if (returnFocus && focusInside) {
      const trigger = prev === 'folders' ? foldersBtnRef.current : tagsBtnRef.current;
      trigger?.focus({ preventScroll: true });
    }
  }, []);

  // Close the flyout if the open pillar changes or the window drops below lg
  // (where the collapsed rail itself hides behind `hidden lg:flex`).
  const prevViewRef = useRef(view);
  useEffect(() => {
    if (prevViewRef.current !== view) {
      prevViewRef.current = view;
      closeFlyout(false);
    }
  }, [view, closeFlyout]);

  const sharedModeKey = sharedNav ? `shared:${sharedNav.spaceName}` : 'private';
  const prevSharedModeRef = useRef(sharedModeKey);
  useEffect(() => {
    if (prevSharedModeRef.current !== sharedModeKey) {
      prevSharedModeRef.current = sharedModeKey;
      closeFlyout(false);
    }
  }, [sharedModeKey, closeFlyout]);

  useEffect(() => {
    if (!flyout || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => {
      if (!mq.matches) closeFlyout(false);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [flyout, closeFlyout]);

  // Move focus to the active or first row when the flyout opens (not on a
  // drag spring-open) so arrow keys and type-ahead letter jumps work at once.
  useEffect(() => {
    if (!flyout || springOpenedRef.current) return;
    const list = flyoutListRef.current;
    if (!list) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-row-name]'));
    const row = rows.find((r) => r.hasAttribute('aria-current')) ?? rows[0];
    if (!row) return;
    row.focus({ focusVisible: openedByKeyboardRef.current, preventScroll: true } as FocusOptions);
    row.scrollIntoView({ block: 'nearest' });
  }, [flyout]);

  // End-of-drag cleanup: cancels pending spring timers and closes a flyout
  // that was only opened by dragging an item over `#` or `Folder`.
  const dragWatchActive = dragOverTrigger !== null || (flyout !== null && springOpenedRef.current);
  useEffect(() => {
    if (!dragWatchActive) return;
    const end = (e: Event) => {
      if (e.type === 'pointermove' && (e as PointerEvent).buttons !== 0) return;
      cancelSpringTimer();
      if (springOpenedRef.current) closeFlyout(false);
    };
    window.addEventListener('dragend', end);
    window.addEventListener('drop', end);
    window.addEventListener('pointermove', end);
    return () => {
      window.removeEventListener('dragend', end);
      window.removeEventListener('drop', end);
      window.removeEventListener('pointermove', end);
    };
  }, [dragWatchActive, cancelSpringTimer, closeFlyout]);

  useEffect(() => cancelSpringTimer, [cancelSpringTimer]);

  const toggleFlyout = (mode: FlyoutMode, e: React.MouseEvent<HTMLButtonElement>) => {
    if (flyout === mode) {
      closeFlyout(false);
      return;
    }
    springOpenedRef.current = false;
    openedByKeyboardRef.current = e.detail === 0;
    // Clear any leftover inline tag edit state when switching modes.
    browse.setCreatingTag(false);
    browse.setRenamingTag(null);
    browse.setOpenTagMenu(null);
    setFlyout(mode);
  };

  const triggerSpringProps = (mode: FlyoutMode) => {
    if (markdownFlyout) return {};
    const rest = (e: React.DragEvent<HTMLButtonElement>) => {
      if (!isItemDrag(e.dataTransfer)) return;
      if (flyoutRef.current === mode) {
        if (springTimerRef.current?.mode === mode) cancelSpringTimer();
        return;
      }
      setDragOverTrigger(mode);
      if (springTimerRef.current?.mode === mode) return;
      if (springTimerRef.current) window.clearTimeout(springTimerRef.current.timer);
      springTimerRef.current = {
        mode,
        timer: window.setTimeout(() => {
          springTimerRef.current = null;
          setDragOverTrigger(null);
          springOpenedRef.current = true;
          openedByKeyboardRef.current = false;
          setFlyout(mode);
        }, RAIL_SPRING_MS),
      };
    };
    const leave = (e: React.DragEvent<HTMLButtonElement>) => {
      if (!isItemDrag(e.dataTransfer)) return;
      const box = e.currentTarget.getBoundingClientRect();
      if (e.clientX > box.left && e.clientX < box.right && e.clientY > box.top && e.clientY < box.bottom) return;
      if (springTimerRef.current?.mode === mode) cancelSpringTimer();
      else setDragOverTrigger((cur) => (cur === mode ? null : cur));
    };
    return { onDragEnter: rest, onDragOver: rest, onDragLeave: leave };
  };

  // Drag-and-drop onto tag and folder rows inside the open flyout.
  const railDrop = useRailItemDrop({
    folders: browse.folders,
    browseMode: flyout ?? 'tags',
    onDropOnFolder: (ids, folderId) => {
      browse.onDropOnFolder(ids, folderId);
      closeFlyout(false);
    },
    onDropOnTag: (ids, tag) => {
      browse.onDropOnTag(ids, tag);
      closeFlyout(false);
    },
  });

  const tagsLabel = !sharedNav && markdownFlyout ? t('markdown.railTags') : t('tagsRail.tags');
  const foldersLabel = !sharedNav && markdownFlyout ? t('markdown.railFolders') : t('browseToggle.folders');
  const tagsActive = flyout === 'tags' || (markdownFlyout ? markdownFlyout.hasSelectedTag : browse.selectedTag !== null);
  const foldersActive = flyout === 'folders' || (markdownFlyout ? markdownFlyout.hasSelectedDir : browse.selectedFolder !== null);
  const flyoutTitle = flyout === 'folders' ? foldersLabel : tagsLabel;

  return (
    <div ref={railRef} className="pn-rail h-full flex flex-col items-center gap-1 w-[var(--pn-rail-w,52px)]">
      {/* Logo - h-14 + border-b matches expanded sidebar brand row. On macOS
          overlay title bar (non-fullscreen), the h-14 slot holds the traffic
          lights and drag strip while the logo sits cleanly just below it so
          custom theme icons stay visible on the rail. */}
      <div {...MAC_DRAG_PROPS} className="shrink-0 h-14 w-full flex items-center justify-center border-b border-divider">
        <HoverLabel label={logoLabel} className="pn-mac-rail-logo-top">
          <button
            type="button"
            onClick={() => handleSelectView(effectiveLogoTarget)}
            onContextMenu={effectiveLogoContextMenu}
            aria-label={logoLabel}
            className="pn-logo-host hover:opacity-80 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded"
          >
            <LogoIcon size={40} tint />
          </button>
        </HoverLabel>
      </div>
      <div className="pn-mac-rail-logo-below shrink-0 items-center justify-center pt-1.5 pb-0.5">
        <HoverLabel label={logoLabel}>
          <button
            type="button"
            onClick={() => handleSelectView(effectiveLogoTarget)}
            onContextMenu={effectiveLogoContextMenu}
            aria-label={logoLabel}
            className="pn-logo-host hover:opacity-80 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded"
          >
            <LogoIcon size={40} tint />
          </button>
        </HoverLabel>
      </div>

      {/* One icon for the space switch, the open space's glyph, with the
          header's menu beside it. */}
      {spaces && <SpaceMenu active={spaces.active} onChange={spaces.onChange} locked={spaces.locked} noAll={spaces.noAll} rail />}

      {sharedNav && (
        <>
          <HoverLabel
            label={`${t('collab:workspace.peopleButton')} (${sharedNav.memberCount}) · ${
              sharedNav.syncState === 'live'
                ? t('collab:workspace.statusLive')
                : sharedNav.syncState === 'revoked'
                  ? t('collab:workspace.statusRevoked')
                  : sharedNav.syncState === 'offline'
                    ? t('settings:syncStatus.offline')
                    : t('collab:workspace.statusReconnecting')
            } · ${t('collab:workspace.keyVersion', { version: sharedNav.keyVersion })}`}
            position="end"
          >
            <button
              type="button"
              onClick={sharedNav.onOpenPeople}
              aria-label={t('collab:workspace.peopleButton')}
              className={`relative ${dimIconBtn(false)}`}
            >
              <UsersThree size={SIDEBAR_ICON_PX} aria-hidden="true" />
              <span
                className={`absolute bottom-1.5 end-1.5 h-2 w-2 rounded-full ring-1 ring-pn/10 ${
                  sharedNav.syncState === 'live'
                    ? 'bg-success'
                    : sharedNav.syncState === 'revoked'
                      ? 'bg-danger'
                      : 'bg-warning'
                }`}
                aria-hidden="true"
              />
            </button>
          </HoverLabel>
          {sharedNav.canInvite && (
            <HoverLabel label={t('collab:workspace.invite')} position="end" className="pn-rail-optional">
              <button
                type="button"
                onClick={sharedNav.onOpenInvite}
                aria-label={t('collab:workspace.invite')}
                className={dimIconBtn(false)}
              >
                <UserPlus size={SIDEBAR_ICON_PX} aria-hidden="true" />
              </button>
            </HoverLabel>
          )}
          <HoverLabel label={t('shell:spaces.spaceSettings')} position="end">
            <button
              type="button"
              onClick={sharedNav.onOpenSettings}
              aria-label={t('shell:spaces.spaceSettings')}
              className={dimIconBtn(false)}
            >
              <Gear size={SIDEBAR_ICON_PX} aria-hidden="true" />
            </button>
          </HoverLabel>
        </>
      )}

      {/* The quick switcher, as the wide rail's "Jump to" row. In Shared Spaces,
          waits until the room is unlocked and opens room-scoped Ninja. */}
      {(!activeSpace || sharedNav) && (
        <HoverLabel label={t('common:quickSwitcher.jumpTo')} keys={`${keyText('quickSwitcher')} · ${KATANA_LINE}`}>
          <button
            type="button"
            onClick={() => (sharedNav ? sharedNav.onOpenNinja('') : onJump())}
            aria-label={t('common:quickSwitcher.jumpTo')}
            className={`pn-jump pn-rail-ninja w-9 h-9 flex items-center justify-center rounded-lg text-pn-soft hover:bg-track transition ${TOUCH_TARGET}`}
          >
            <span className="pn-jump-charge" aria-hidden="true" />
            <NinjaIcon size={24} />
          </button>
        </HoverLabel>
      )}

      {/* New: the open list's own button, moved here through NewButtonDock,
          with the sidebar's stand-in for a view that has none. */}
      <div className="pn-new-side contents">
        <div ref={newSlotRef} className="pn-new-slot contents" />
        <div className="pn-new-fallback contents"><SideNewFallback label={t('notes:header.new')} /></div>
      </div>

      <div className="w-7 border-t border-divider my-1 shrink-0" />

      {/* Views, from the same shared list the wide rail draws. Collapsing the
          sidebar must not change which rows exist or what they are called, so
          neither surface keeps a list of its own. */}
      {viewRows(t)
        // All is never hideable in private spaces - the logo above goes there too.
        // Shared Spaces omit All when only one section is enabled.
        .filter((r) => (r.key === 'home' ? (!sharedNav || sharedNav.allowedViews.has('home')) : showRow(r.key)) && !hiddenAtZero(r.key, viewCounts[r.key], view))
        // Mod+1 to 9 count these rows in this order (goToSection in
        // NotesView), so the tip numbers them the same way.
        .map((r, i) => {
          // A protected row shows no count, and a lock badge on its icon.
          const lock = sharedNav ? 'none' : sectionLock.stateOf(r.key);
          const active = view === r.key;
          const openTab = onOpenViewTab && !sharedNav && lock !== 'shut' && !!viewTabIdFor(r.key) ? () => onOpenViewTab(r.key) : undefined;
          return (
            <HoverLabel key={r.key} label={r.label} keys={sharedNav ? undefined : sectionKeyText(i + 1)} count={lock === 'none' ? viewCounts[r.key] : undefined}>
              <button
                type="button"
                {...openTab && tabGestures(() => openTab)}
                onClick={() => handleSelectView(r.key)}
                {...(sharedNav ? {} : sectionMenuProps(r.key))}
                style={{ WebkitTouchCallout: 'none' }}
                className={`relative select-none ${iconBtn(active)}`}
                aria-label={r.label}
              >
                <span className="pn-rail-glyph relative inline-flex shrink-0">
                  <r.icon size={RAIL_ICON_PX} weight={active ? 'fill' : undefined} className={active ? 'text-accent' : undefined} />
                  {lock !== 'none' && <LockBadge open={lock === 'open'} />}
                </span>
              </button>
            </HoverLabel>
          );
        })}

      <div className="w-7 border-t border-divider my-1 shrink-0" />

      {/* Tags - opens an anchored flyout beside the rail without expanding the sidebar. */}
      <HoverLabel label={tagsLabel} disabled={flyout === 'tags'}>
        <button
          ref={tagsBtnRef}
          type="button"
          onClick={(e) => toggleFlyout('tags', e)}
          {...triggerSpringProps('tags')}
          aria-label={tagsLabel}
          aria-haspopup="dialog"
          aria-expanded={flyout === 'tags'}
          className={
            dragOverTrigger === 'tags'
              ? `w-9 h-9 flex items-center justify-center rounded-lg transition shrink-0 ${TOUCH_TARGET} ${SIDEBAR_DROP_INSIDE} text-accent`
              : iconBtn(tagsActive)
          }
        >
          <Hash size={RAIL_ICON_PX} className={tagsActive || dragOverTrigger === 'tags' ? 'text-accent' : undefined} />
        </button>
      </HoverLabel>

      {/* Folders - opens an anchored flyout beside the rail without expanding the sidebar. */}
      <HoverLabel label={foldersLabel} disabled={flyout === 'folders'}>
        <button
          ref={foldersBtnRef}
          type="button"
          onClick={(e) => toggleFlyout('folders', e)}
          {...triggerSpringProps('folders')}
          aria-label={foldersLabel}
          aria-haspopup="dialog"
          aria-expanded={flyout === 'folders'}
          className={
            dragOverTrigger === 'folders'
              ? `w-9 h-9 flex items-center justify-center rounded-lg transition shrink-0 ${TOUCH_TARGET} ${SIDEBAR_DROP_INSIDE} text-accent`
              : iconBtn(foldersActive)
          }
        >
          <Folder size={RAIL_ICON_PX} weight={foldersActive ? 'fill' : undefined} className={foldersActive || dragOverTrigger === 'folders' ? 'text-accent' : undefined} />
        </button>
      </HoverLabel>

      {(!sharedNav || trashedCount > 0 || view === 'trash') && (
        <>
          <div className="w-7 border-t border-divider my-1 shrink-0" />

          {/* Trash */}
          <HoverLabel label={t('pillars.trash')} count={sharedNav || sectionLock.stateOf('trash') === 'none' ? trashedCount : undefined}>
            <button
              type="button"
              onClick={() => handleSelectView('trash')}
              {...(sharedNav ? {} : sectionMenuProps('trash'))}
              style={{ WebkitTouchCallout: 'none' }}
              className={`relative select-none ${dimIconBtn(view === 'trash')}`}
              aria-label={t('pillars.trash')}
            >
              <span className="pn-rail-glyph relative inline-flex shrink-0">
                <Trash size={RAIL_ICON_PX} weight={view === 'trash' ? 'fill' : undefined} className={view === 'trash' ? 'text-accent' : undefined} />
                {!sharedNav && sectionLock.stateOf('trash') !== 'none' && <LockBadge open={sectionLock.stateOf('trash') === 'open'} />}
              </span>
            </button>
          </HoverLabel>
        </>
      )}

      {/* Spacer to keep items top-aligned when the rail has spare height */}
      <div className="flex-1" />

      {/* Anchored Tags / Folders flyout beside the collapsed rail (GitHub #1065).
          z-40 keeps the flyout below z-50 HoverLabel rail tooltips and nested
          popovers/menus. */}
      <Popover
        open={flyout !== null}
        ownClose
        anchorRef={flyout === 'folders' ? foldersBtnRef : tagsBtnRef}
        ignoreRefs={ignoreRefs}
        panelRef={flyoutPanelRef}
        placement="side"
        gap={16}
        contentKey={flyout ?? undefined}
        onClose={() => closeFlyout(openedByKeyboardRef.current)}
        label={flyoutTitle}
        className="z-40 w-64 max-w-[calc(100vw-72px)] max-h-[min(34rem,calc(100dvh-24px))] !p-0 flex flex-col !overflow-visible"
      >
        {flyout && (
          <div data-no-app-menu="" className="flex flex-col min-h-0 flex-1">
            <div className="shrink-0 flex items-center gap-1.5 border-b border-divider ps-3 pe-1.5 py-1.5">
              <span className="inline-flex shrink-0 text-accent" aria-hidden="true">
                {flyout === 'folders' ? <Folder weight="fill" /> : <Hash />}
              </span>
              <span className="min-w-0 flex-1 truncate text-body font-semibold text-pn">
                {flyoutTitle}
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                {!markdownFlyout && (
                  <BrowseSortButton browseMode={flyout} browse={browse} variant="header" />
                )}
                <IconButton
                  label={t('collapsedSidebar.expandSidebar')}
                  keys={keyText('toggleSidebar')}
                  position="below-end"
                  onClick={() => {
                    const mode = flyout;
                    closeFlyout(false);
                    if (mode === 'folders') onExpandToFolders();
                    else onExpandToTags();
                  }}
                >
                  <Sidebar aria-hidden="true" />
                </IconButton>
                <CloseButton onClick={() => closeFlyout(true)} />
              </div>
            </div>
            {markdownFlyout ? (
              markdownFlyout.render(flyout, () => closeFlyout(false))
            ) : (
              <div
                ref={flyoutListRef}
                onKeyDown={onRowListKeyDown}
                {...railDrop.listProps}
                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2 py-2"
              >
                <SidebarBrowse
                  browseMode={flyout}
                  browse={browse}
                  dropOver={railDrop.over}
                  onPick={() => closeFlyout(false)}
                />
              </div>
            )}
          </div>
        )}
      </Popover>
    </div>
  );
}

/** The small lock on a protected section's icon in the strip. */
function LockBadge({ open }: { open: boolean }) {
  const Glyph = open ? LockSimpleOpen : LockSimple;
  return (
    <span className="pn-rail-lock-badge absolute -bottom-1 -end-1.5 inline-flex rounded-full bg-surface-1 p-px text-pn-muted" aria-hidden="true">
      <Glyph size={11} weight="bold" />
    </span>
  );
}
