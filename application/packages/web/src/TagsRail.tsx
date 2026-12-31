import { TOUCH_ROW, TOUCH_TARGET } from './touchTarget';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { VERSION } from './version';
import { isBetaHost } from './hosts';
import { LogoIcon } from './LogoIcon';
import { Brand } from './Brand';
import { HoverLabel } from './HoverLabel';
import { SidebarOptionsPopover } from './SidebarOptionsPopover';
import { allViewRows, hiddenAtZero, sidebarViewRows, viewRows } from './viewRows';
import { onRowListKeyDown, onSwitchKeyDown } from './sidebarKeys';
import { isShownInAll, type UserSettings } from './userSettings';
import { useRailItemDrop } from './useRailItemDrop';
import { Badge, CloseButton, IconButton, Kbd } from './ui';
import {
  BellSimple,
  CaretDown,
  Eye,
  Folder,
  FunnelSimple,
  Gear,
  Hash,
  LockSimple,
  LockSimpleOpen,
  PILLAR_GLYPHS,
  Trash,
  UserPlus,
  UsersThree,
} from './icons';
import { KATANA_LINE, NinjaIcon } from './NinjaIcon';
import { SideNewFallback } from './NewButton';
import { SpaceMenu } from './SpaceSwitch';
import { useSharedSpacesContext } from './collab/SharedSpacesContext';
import { useSpaces } from './SpacesContext';
import type { SpaceView } from './spaces';
import { keyText, sectionKeyText } from './shortcutMatch';
import { isViewShown, type View } from './views';
import { tabGestures } from './listItem';
import { viewTabIdFor } from './notesView/tabTargets';
import { isProtectableView, type SectionLockControls } from './sectionLock';
import { useLongPressContextMenu } from './ContextMenu';
import { exemptOpts } from './i18nExempt';
import { SIDEBAR_ACTIVE, SIDEBAR_ICON_PX } from './sidebarUI';
import { useKeyboardOpen } from './useKeyboardOpen';
import { useSidebarSplit } from './useSidebarSplit';
import { latestChangelogHref } from './latestRelease';
import { MAC_DRAG_PROPS } from './macTitlebar';
import { BrowseSortButton, SidebarBrowse, type SidebarBrowseData } from './SidebarBrowse';
import { SmartViewsRail } from './search/SmartViewsRail';

// ── Types ──────────────────────────────────────────────────────────────

export interface TagsRailProps {
  // View state
  view: View;
  /** View the sidebar logo opens: follows "Show when app opens", falling back to Home when "Reopen where I left off" is on. */
  logoTargetView?: View;
  /** Right-click menu on the sidebar logo (GitHub #1157). */
  onLogoContextMenu?: (e: React.MouseEvent) => void;
  handleSelectView: (next: View) => void;
  openUnseen?: () => void;

  // Drawer
  setDrawerOpen: (open: boolean) => void;

  /** Opens the quick switcher. */
  onJump: () => void;

  /** The space switch, and the root folder move while spaces are on. A free
   *  account gets the switch alone, as the upgrade door. */
  spaces?: {
    active: SpaceView;
    onChange: (view: SpaceView) => void;
    locked?: boolean;
    /** A free account: All is the only view, so the switch leaves it out. */
    noAll?: boolean;
  };

  // About modal

  /** The footer row of icons (SidebarFooterRow): Settings, storage, sync,
   *  Lock app and Help. Drawn here only where the desktop footer under the
   *  sidebar is absent: in the phone drawer, and in a window too short for
   *  that footer. */
  footer: React.ReactNode;

  /** The box a list's New button moves into from lg up (see NewButton). */
  newSlotRef: (node: HTMLDivElement | null) => void;

  // Views collapse
  viewsCollapsed: boolean;
  setViewsCollapsed: React.Dispatch<React.SetStateAction<boolean>>;

  /** Item count per pillar row, looked up by view. An absent entry draws no
   *  count at all, which is not the same as a zero: the Markdown pillar scans
   *  nothing until a folder is chosen, and a "0" there would read as an empty
   *  folder rather than an unconfigured one. */
  viewCounts: Partial<Record<View, number>>;
  trashedCount: number;

  // Browse mode - Tags vs Folders. Every account can SEE the folder tree
  // and browse it; the Pro gate sits on each folder ACTION (create,
  // rename, move, delete, file a note), not on the view.
  browseMode: 'tags' | 'folders';
  onBrowseChange: (mode: 'tags' | 'folders') => void;

  /** Shared Tags + Folders data and actions (also passed to CollapsedSidebar). */
  browse: SidebarBrowseData;

  // Global view mode
  userSettings: Pick<UserSettings, 'hiddenViews' | 'hiddenInAll' | 'archivedInAll'>;
  /** Owned by NotesView, because switching off the OPEN view also leaves it -
   *  a decision the rail cannot make on its own. Shared with the Appearance
   *  table so the two surfaces cannot drift.
   *  Moves the user to All first, so the row leaves at once. */
  onToggleHidden: (field: 'hiddenViews' | 'hiddenInAll', key: View, explain?: (message: string) => void) => void;
  /** Section lock: each row's state, "Lock now", and the row menu. Owned by
   *  NotesView, which holds the gate. */
  onOpenViewTab?: (view: View) => void;
  sectionLock: SectionLockControls;

  // Mobile tab index
  mobileTabIndex: number | undefined;

  /** Replaces everything below the view list when the Markdown pillar is open.
   *  Passed as an element so this file never learns what a Markdown folder is,
   *  and so the encrypted tag/folder data below is unreachable while it shows. */
  markdownRail?: React.ReactNode;
}

// ── Helpers ────────────────────────────────────────────────────────────

function viewBtnClass(active: boolean) {
  return `w-full text-start px-2 py-2 lg:py-1.5 rounded text-row font-medium transition flex justify-between items-center ${TOUCH_ROW} ${
    active
      ? SIDEBAR_ACTIVE
      : 'text-pn hover:bg-pn/5'
  }`;
}

// ── Component ──────────────────────────────────────────────────────────

export function TagsRail(props: TagsRailProps) {
  const { t } = useTranslation('shell');
  const { activeSpace, activeNav: sharedNav } = useSharedSpacesContext();
  const {
    view: privateView,
    logoTargetView = 'home',
    onLogoContextMenu,
    handleSelectView: privateSelectView,
    setDrawerOpen,
    onJump,
    spaces,
    footer,
    newSlotRef,
    viewsCollapsed,
    setViewsCollapsed,
    viewCounts: privateViewCounts,
    trashedCount: privateTrashedCount,
    browseMode: storedBrowseMode,
    onBrowseChange,
    browse,
    userSettings,
    onToggleHidden,
    sectionLock, onOpenViewTab,
    mobileTabIndex,
    markdownRail: privateMarkdownRail,
  } = props;

  const view: View = sharedNav ? sharedNav.view : privateView;
  const handleSelectView = sharedNav
    ? (next: View) => {
        sharedNav.onSelectView(next);
        setDrawerOpen(false);
      }
    : privateSelectView;
  const viewCounts = sharedNav ? sharedNav.viewCounts : privateViewCounts;
  const trashedCount = sharedNav ? sharedNav.trashedCount : privateTrashedCount;
  const markdownRail = sharedNav ? undefined : privateMarkdownRail;

  // Drops of list items on the rows below, and the list a resting drag asks
  // for, which it shows for that drag only.
  const railDrop = useRailItemDrop({
    folders: browse.folders,
    browseMode: storedBrowseMode,
    unfiledSpace: browse.spaces?.active === 'all' ? undefined : browse.spaces?.active,
    onDropOnFolder: browse.onDropOnFolder,
    onDropOnTag: browse.onDropOnTag,
  });
  const browseMode = railDrop.shownMode;

  // The divider between Content and the tags or folders (useSidebarSplit).
  const contentSectionRef = useRef<HTMLDivElement | null>(null);
  const browseListRef = useRef<HTMLDivElement | null>(null);
  const split = useSidebarSplit(contentSectionRef, browseListRef);
  // A click on Tags or Folders hands focus to that list, so a letter jumps
  // at once (GitHub #535). The list may change only after the Pro gate in
  // onBrowseChange lets it, so the move waits for the mode to show.
  const focusListFor = useRef<{ mode: 'tags' | 'folders'; at: number; visible: boolean } | null>(null);
  const focusBrowseList = (visible: boolean) => {
    const rows = Array.from(browseListRef.current?.querySelectorAll<HTMLElement>('[data-row-name]') ?? []);
    const row = rows.find((r) => r.hasAttribute('aria-current')) ?? rows[0];
    if (!row) return;
    // A pointer click shows no ring; Enter or Space on the switch does.
    row.focus({ focusVisible: visible } as FocusOptions);
    row.scrollIntoView({ block: 'nearest' });
  };
  useEffect(() => {
    const want = focusListFor.current;
    if (!want || split.folded) return;
    focusListFor.current = null;
    if (want.mode === browseMode && Date.now() - want.at < 1000) focusBrowseList(want.visible);
  }, [browseMode, split.folded]);
  // A set height only applies while both parts are open; the Markdown pillar
  // has its own rail below the list and no divider.
  const splitActive = !markdownRail && !viewsCollapsed;
  // A phone keyboard takes half the drawer, and the only fields here are in
  // the tags and folders part (a new folder, a rename), so the Content part
  // and the drawer footer step aside while it is up instead of squeezing that
  // field to a sliver (#1469).
  const rawKeyboardUp = useKeyboardOpen();
  const keyboardUp = rawKeyboardUp && !markdownRail && !split.folded;

  // The two sidebar option menus: the eye beside the Content caption (which
  // rows the rail draws) and the funnel in the All row (which item types the
  // All list holds). One at a time - opening either closes the other.
  const [viewsMenuOpen, setViewsMenuOpen] = useState(false);
  const [allMenuOpen, setAllMenuOpen] = useState(false);
  const viewsMenuBtnRef = useRef<HTMLButtonElement>(null);
  // The list scrolls and its caption does not: a classic scrollbar (Firefox,
  // Windows) takes its width from the rows only, and the eye above stops
  // lining up with the funnel on the All row. The caption pads by that width.
  const viewsListRef = useRef<HTMLDivElement>(null);
  const viewsGutter = useScrollbarWidth(viewsListRef, !viewsCollapsed);
  const allMenuBtnRef = useRef<HTMLButtonElement>(null);

  const { spacesOn, effectiveHiddenViews } = useSpaces();
  const activeHiddenViews = spacesOn ? effectiveHiddenViews : userSettings.hiddenViews;

  /** A switched-off row still draws while it IS the open view. */
  const showRow = (v: View) => (sharedNav ? (v === 'starred' || sharedNav.allowedViews.has(v)) : isViewShown(v, activeHiddenViews, view));

  const sidebarOptionRows = sidebarViewRows(t);
  const allOptionRows = allViewRows(t);

  // Trash scrolls and folds with tags. Local recovery can still need the
  // row after the last regular item leaves the Trash.
  // Section lock: a protected row shows a lock where its count was. An open
  // one draws "Lock now" as a sibling button over that slot, because a button
  // inside the row's button is invalid.
  const lockSlot = (key: View, normal: React.ReactNode) => {
    if (sharedNav) return normal;
    const lock = sectionLock.stateOf(key);
    if (lock === 'shut') {
      return (
        <span className="inline-flex text-pn-muted">
          <LockSimple size={16} aria-hidden="true" />
          <span className="sr-only">{t('tagsRail.sectionProtected')}</span>
        </span>
      );
    }
    if (lock === 'open') return <span className="inline-block w-4 h-4" aria-hidden="true" />;
    return normal;
  };
  const lockNowButton = (key: View) => !sharedNav && sectionLock.stateOf(key) === 'open' && (
    // HoverLabel's host is `relative`, so the placement sits on a wrapper.
    <div className="absolute end-2 top-1/2 -translate-y-1/2 flex">
      <HoverLabel label={t('notes:editor.lockNow')} position="above" className="flex">
        <button
          type="button"
          onClick={() => sectionLock.lockNow(key)}
          aria-label={t('notes:editor.lockNow')}
          className="inline-flex rounded p-0.5 -m-0.5 text-accent hover:text-pn transition"
        >
          <LockSimpleOpen size={16} aria-hidden="true" />
        </button>
      </HoverLabel>
    </div>
  );

  const hasRowMenu = (v: View) => isProtectableView(v) || (!!onOpenViewTab && !sharedNav && !!viewTabIdFor(v));
  const sectionMenuProps = useLongPressContextMenu(sectionLock.openMenu, hasRowMenu);

  const trashRow = (trashedCount > 0 || view === 'trash' || (!sharedNav && sectionLock.stateOf('trash') !== 'none')) && (
    <div className="mt-2 -mx-3 px-3 border-t border-divider pt-2">
      <div className="relative select-none" style={{ WebkitTouchCallout: 'none' }} {...(sharedNav ? {} : sectionMenuProps('trash'))}>
        <button
          onClick={() => handleSelectView('trash')}
          className={viewBtnClass(view === 'trash')}
        >
          <span className="flex items-center gap-2">
            <span className={`${view === 'trash' ? 'text-accent' : 'text-pn-muted'} inline-flex`}>
              <Trash size={SIDEBAR_ICON_PX} weight={view === 'trash' ? 'fill' : undefined} />
            </span>
            {t('shell:pillars.trash')}
          </span>
          {lockSlot('trash', (
            <span className={`text-small tabular-nums ${trashedCount === 0 ? 'text-pn-muted/40' : 'text-pn-muted'}`}>
              {trashedCount}
            </span>
          ))}
        </button>
        {lockNowButton('trash')}
      </div>
    </div>
  );

  // ── Main render ────────────────────────────────────────────────────

  // The rows Mod+1 to 9 count, in the exact order drawn below (goToSection in
  // NotesView, matching CollapsedSidebar).
  const sectionRows = viewRows(t)
    .filter((r) => (r.key === 'home' || showRow(r.key)) && !hiddenAtZero(r.key, viewCounts[r.key], view))
    .map((r) => r.key);
  const effectiveLogoTarget: View = sharedNav ? 'home' : logoTargetView;
  const effectiveLogoContextMenu = sharedNav ? undefined : onLogoContextMenu;
  const logoLabel = effectiveLogoTarget === 'home'
    ? t('tagsRail.showAllItems')
    : (viewRows(t).find((r) => r.key === effectiveLogoTarget)?.label ?? t('tagsRail.showAllItems'));
  const logoKeyIndex = sharedNav ? 0 : sectionRows.indexOf(effectiveLogoTarget) + 1;
  const logoKeys = logoKeyIndex >= 1 && logoKeyIndex <= 9 ? sectionKeyText(logoKeyIndex) : undefined;

  const ensureTagsMode = () => {
    split.unfold();
    if (browseMode !== 'tags') onBrowseChange('tags');
  };

  const sharedStatusLabel = sharedNav
    ? sharedNav.syncState === 'live'
      ? t('collab:workspace.statusLive')
      : sharedNav.syncState === 'revoked'
        ? t('collab:workspace.statusRevoked')
        : sharedNav.syncState === 'offline'
          ? t('settings:syncStatus.offline')
          : t('collab:workspace.statusReconnecting')
    : '';

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Header row. While spaces are on (and on a free account, as the door
          to Pro) the open space's name stands where the wordmark stood, with
          the switch behind it; the logo alone still opens the start view.
          With spaces off the logo and the wordmark are one button, as before.
          On macOS overlay title bar (non-fullscreen, no top banner), the
          traffic lights sit on the left of this h-14 row and the logo hides
          so the space name / wordmark keeps full room beside them (#1067). */}
      <div {...MAC_DRAG_PROPS} className="pn-mac-sidebar-head shrink-0 min-h-[3.5rem] lg:min-h-0 lg:h-14 px-3 pt-[max(0.75rem,var(--pn-safe-top))] lg:pt-0 border-b border-divider flex items-center gap-1">
        {spaces ? (
          <>
            <HoverLabel label={logoLabel} keys={logoKeys} position="below-start" className="pn-mac-sidebar-logo flex shrink-0">
              <button
                type="button"
                onClick={() => handleSelectView(effectiveLogoTarget)}
                onContextMenu={effectiveLogoContextMenu}
                aria-label={logoLabel}
                tabIndex={mobileTabIndex}
                className={`pn-logo-host hover:opacity-80 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded flex items-center justify-center ${TOUCH_TARGET}`}
              >
                <LogoIcon size={40} tint />
              </button>
            </HoverLabel>
            <h1 className="sr-only text-heading"><Brand /></h1>
            <SpaceMenu active={spaces.active} onChange={spaces.onChange} locked={spaces.locked} noAll={spaces.noAll} tabIndex={mobileTabIndex} onBeforeAction={() => setDrawerOpen(false)} />
          </>
        ) : (
          <h1 className="text-heading tracking-tight min-w-0 m-0">
            <HoverLabel label={logoLabel} keys={logoKeys} position="end">
            <button
              type="button"
              onClick={() => handleSelectView(effectiveLogoTarget)}
              onContextMenu={effectiveLogoContextMenu}
              aria-label={logoLabel}
              tabIndex={mobileTabIndex}
              className={`pn-logo-host hover:opacity-80 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded flex items-center gap-2 max-w-full ${TOUCH_ROW}`}
            >
              <span className="pn-mac-sidebar-logo flex shrink-0"><LogoIcon size={40} tint /></span>
              <span className="truncate"><Brand /></span>
            </button>
            </HoverLabel>
          </h1>
        )}
        {/* The running version sits in the Help menu. The beta host keeps a
            stamp here, so nobody takes a beta build for the released app. */}
        {isBetaHost() && (
          <HoverLabel label={`${t('common:updateToast.changelog')} v${VERSION}`} position="below-end" className="hidden lg:flex shrink-0">
            <a
              href={latestChangelogHref()}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('common:updateToast.changelog')} v${VERSION}`}
              className="pn-sb-wide inline-flex rounded-full hover:opacity-80 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-warning/40"
            >
              <Badge tone="warning">Beta</Badge>
            </a>
          </HoverLabel>
        )}
        <span className="ms-auto lg:hidden shrink-0">
          <CloseButton onClick={() => setDrawerOpen(false)} label={t('tagsRail.closeMenu')} />
        </span>
      </div>
      {sharedNav && (
        <div className="shrink-0 flex items-center justify-between gap-1.5 px-3 py-1.5 border-b border-divider bg-accent/10">
          <HoverLabel
            label={sharedStatusLabel}
            position="below-start"
            className="min-w-0 flex-1 flex"
          >
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                sharedNav.onOpenPeople();
              }}
              tabIndex={mobileTabIndex}
              className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 -ms-1.5 text-small font-medium text-pn hover:bg-pn/5 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${TOUCH_ROW}`}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  sharedNav.syncState === 'live'
                    ? 'bg-success'
                    : sharedNav.syncState === 'revoked'
                      ? 'bg-danger'
                      : 'bg-warning'
                }`}
                aria-hidden="true"
              />
              {sharedNav.onlinePeers.length > 0 ? (
                <span className="inline-flex shrink-0 items-center -space-x-1" aria-hidden="true">
                  {sharedNav.onlinePeers.slice(0, 3).map((peer) => (
                    <span
                      key={peer.clientId}
                      className="inline-flex h-4 w-4 items-center justify-center rounded-full text-meta font-semibold text-white ring-1 ring-pn/10"
                      style={{ backgroundColor: peer.color }}
                    >
                      {peer.name.slice(0, 1).toUpperCase()}
                    </span>
                  ))}
                </span>
              ) : (
                <UsersThree size={15} className="shrink-0 text-accent" aria-hidden="true" />
              )}
              <span className="truncate tabular-nums">
                {t('collab:workspace.memberCount', { count: sharedNav.memberCount })}
              </span>
            </button>
          </HoverLabel>
          <div className="flex shrink-0 items-center gap-0.5">
            {sharedNav.canInvite && (
              <IconButton
                label={t('collab:workspace.invite')}
                tone="accent"
                position="below-end"
                tabIndex={mobileTabIndex}
                onClick={() => {
                  setDrawerOpen(false);
                  sharedNav.onOpenInvite();
                }}
                className={TOUCH_TARGET}
              >
                <UserPlus size={16} aria-hidden="true" />
              </IconButton>
            )}
            <IconButton
              label={t('shell:spaces.spaceSettings')}
              tone="quiet"
              position="below-end"
              tabIndex={mobileTabIndex}
              onClick={() => {
                setDrawerOpen(false);
                sharedNav.onOpenSettings();
              }}
              className={TOUCH_TARGET}
            >
              <Gear size={16} aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      )}
      {/* The app's two main actions in one row, from lg up: Ninja (the quick
          switcher, which also runs commands) and New. Below lg the list
          header carries Ninja (ListNav) and the phone bar carries New, so the
          drawer repeats neither. New is the open list's own button, moved
          here through NewButtonDock, so it does in every section what it did
          in the list header; SideNewFallback stands in where a view has none. */}
      <div className="pn-side-actions hidden lg:flex items-center gap-1.5 shrink-0 px-3 pt-3">
        {/* The key yields before a translated label and the separate touch
            caret run out of space. In Shared Spaces, Ninja stays hidden until
            the room is unlocked and routes strictly to room-scoped Ninja. */}
        {(!activeSpace || sharedNav) && (
          <HoverLabel label={t('common:quickSwitcher.jumpTo')} keys={`${keyText('quickSwitcher')} · ${KATANA_LINE}`} position="below-start" className="flex shrink-0">
            <button
              type="button"
              onClick={() => (sharedNav ? sharedNav.onOpenNinja('') : onJump())}
              aria-label={t('common:quickSwitcher.jumpTo')}
              className={`pn-jump h-8 flex items-center gap-1.5 rounded-md bg-track ps-1.5 pe-1.5 text-pn-soft hover:bg-pn/10 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${TOUCH_TARGET}`}
            >
              <span className="pn-jump-charge" aria-hidden="true" />
              <NinjaIcon size={24} className="shrink-0" />
              <span dir="ltr" className="hidden shrink-0 @min-[280px]/pn-sidebar:inline-flex">
                <Kbd>{keyText('quickSwitcher')}</Kbd>
              </span>
            </button>
          </HoverLabel>
        )}
        <div className="pn-new-side flex flex-1 min-w-0">
          <div ref={newSlotRef} className="pn-new-slot contents" />
          <div className="pn-new-fallback contents"><SideNewFallback label={t('notes:header.new')} /></div>
        </div>
      </div>
      {/* The caption row sits OUTSIDE the scrolling box below, and that is what
          lets it carry a tip at all. The row list is `overflow-y-auto`, and CSS
          forces overflow-x to `auto` with it, so that box clips on BOTH axes -
          no z-index escapes a scroll box (HoverLabel Trap 2, same reason the
          Markdown row inside opens its tip upwards). Inside the box the tip
          survived while the list was long and was cut the moment the list
          folded, because the box then shrank to the caption itself (reported
          2026-08-22). */}
      <div
        ref={contentSectionRef}
        className={`min-h-0 flex flex-col py-3 ${keyboardUp ? 'hidden' : ''} ${markdownRail ? 'shrink border-b border-divider' : split.folded ? 'flex-1' : `shrink${splitActive && split.height === null ? ' max-h-[54%]' : ''}`}`}
        style={splitActive && !split.folded && split.height !== null ? { flex: `0 1 ${split.height}px` } : undefined}
      >
        <div className="shrink-0 px-3" style={viewsGutter ? { paddingInlineEnd: `calc(0.75rem + ${viewsGutter}px)` } : undefined}>
        {/* Caption and eye are SIBLINGS. The caption is a button (it folds the
            list) and a button cannot contain another one. The eye sits outside
            the fold below, so the one control that brings a hidden row back
            never disappears together with the rows. */}
        <HoverLabel label={t('tagsRail.sidebarOptions')} position="below-end" disabled={viewsMenuOpen || Boolean(sharedNav)} className="w-full flex items-center gap-1 px-2 mb-1">
          <button
            type="button"
            onClick={() => setViewsCollapsed((v) => !v)}
            aria-expanded={!viewsCollapsed}
            className={`flex-1 min-w-0 flex items-center gap-1 text-compact font-bold text-pn-soft hover:text-accent dark:hover:text-accent transition ${TOUCH_ROW}`}
          >
            <CaretDown className={`transition-transform ${viewsCollapsed ? '-rotate-90 rtl:rotate-90' : ''}`} aria-hidden="true" />
            <span>{t('tagsRail.views')}</span>
          </button>
          {!sharedNav && (
            <>
              <button
                ref={viewsMenuBtnRef}
                type="button"
                onClick={() => { setAllMenuOpen(false); setViewsMenuOpen((o) => !o); }}
                aria-label={t('tagsRail.sidebarOptions')}
                aria-expanded={viewsMenuOpen}
                className={`shrink-0 -me-2 inline-flex items-center justify-end rounded ps-2 pe-2 py-0.5 transition ${TOUCH_TARGET} ${
                  viewsMenuOpen
                    ? 'text-accent'
                    : 'text-pn-muted hover:text-accent dark:hover:text-accent'
                }`}
              >
                <Eye aria-hidden="true" />
              </button>
              {viewsMenuOpen && (
                <SidebarOptionsPopover
                  title={t('tagsRail.showInSidebar')}
                  anchorRef={viewsMenuBtnRef}
                  onClose={() => setViewsMenuOpen(false)}
                  onToggle={(key, explain) => onToggleHidden('hiddenViews', key, explain)}
                  options={sidebarOptionRows.map((r) => ({
                    ...r,
                    checked: !activeHiddenViews.includes(r.key),
                  }))}
                />
              )}
            </>
          )}
        </HoverLabel>
        </div>
        {!viewsCollapsed && (
        <div ref={viewsListRef} className="min-h-0 overflow-y-auto px-3">
        {/* Source of truth for creatable-pillar ORDER. The two "New" menus
            (NotesView.tsx allNewOptions + contextMenus.tsx buildGlobalMenu) MUST
            list types in this same order. Reorder all three together, never one. */}
        {viewRows(t).map((r) => {
          if (r.key === 'home' ? (sharedNav && !sharedNav.allowedViews.has('home')) : !showRow(r.key)) return null;
          if (hiddenAtZero(r.key, viewCounts[r.key], view)) return null;
          const sectionKey = sharedNav ? undefined : sectionKeyText(sectionRows.indexOf(r.key) + 1);
          if (r.key === 'home') {
            const homeCount = sharedNav ? viewCounts.home : undefined;
            const openHomeTab = onOpenViewTab && !sharedNav ? () => onOpenViewTab('home') : undefined;
            return (
              <div key="home" className="relative group group/sec select-none" style={{ WebkitTouchCallout: 'none' }} {...(sharedNav ? {} : sectionMenuProps('home'))}>
                <button
                  {...openHomeTab && tabGestures(() => openHomeTab)}
                  onClick={() => handleSelectView('home')}
                  className={viewBtnClass(view === 'home')}
                >
                  <span className="flex items-center gap-2">
                    <span className={`${view === 'home' ? 'text-accent' : 'text-pn-muted'} inline-flex`}>
                      <PILLAR_GLYPHS.all size={SIDEBAR_ICON_PX} weight={view === 'home' ? 'fill' : undefined} />
                    </span>
                    {t('shell:tagsRail.allItems')}
                  </span>
                  {sectionKey && (
                    <span className="hidden [@media(hover:hover)]:group-hover/sec:inline ms-auto me-6 text-small text-pn-muted">
                      <span dir="ltr">{sectionKey}</span>
                    </span>
                  )}
                  {homeCount !== undefined && (
                    <span className={`text-small tabular-nums ${homeCount === 0 ? 'text-pn-muted/40' : 'text-pn-muted'}`}>
                      {homeCount}
                    </span>
                  )}
                </button>
                {!sharedNav && (
                  <>
                    <span className="absolute end-0 inset-y-0 flex items-center">
                    <HoverLabel label={t('tagsRail.allOptions')} position="below-end" disabled={allMenuOpen} className="flex h-full items-center">
                      <button
                        ref={allMenuBtnRef}
                        type="button"
                        onClick={() => { setViewsMenuOpen(false); setAllMenuOpen((o) => !o); }}
                        aria-label={t('tagsRail.allOptions')}
                        aria-expanded={allMenuOpen}
                        className={`inline-flex h-full items-center justify-end rounded ps-2 pe-2 transition ${TOUCH_TARGET} ${
                          allMenuOpen
                            ? 'text-accent'
                            : 'text-pn-muted group-hover:text-accent hover:text-accent dark:group-hover:text-accent dark:hover:text-accent'
                        }`}
                      >
                        <FunnelSimple aria-hidden="true" />
                      </button>
                    </HoverLabel>
                    </span>
                    {allMenuOpen && (
                      <SidebarOptionsPopover
                        title={t('tagsRail.showInAll')}
                        anchorRef={allMenuBtnRef}
                        onClose={() => setAllMenuOpen(false)}
                        onToggle={(key) => onToggleHidden('hiddenInAll', key)}
                        options={allOptionRows.map((o) => ({
                          ...o,
                          checked: isShownInAll(userSettings, o.key),
                        }))}
                      />
                    )}
                  </>
                )}
              </div>
            );
          }
          const count = viewCounts[r.key];
          const openTab = onOpenViewTab && !sharedNav && sectionLock.stateOf(r.key) !== 'shut' &&
            !!viewTabIdFor(r.key) ? () => onOpenViewTab(r.key) : undefined;
          const bell = r.key === 'calendar' && !sharedNav && sectionLock.stateOf(r.key) !== 'shut' && props.openUnseen;
          const row = (
            <div className="relative w-full group/sec select-none flex items-center" style={{ WebkitTouchCallout: 'none' }} {...(sharedNav ? {} : sectionMenuProps(r.key))}>
            <button
              {...openTab && tabGestures(() => openTab)}
              onClick={() => handleSelectView(r.key)}
              className={viewBtnClass(view === r.key)}
            >
              <span className="flex items-center gap-2">
                <span className={`${view === r.key ? 'text-accent' : 'text-pn-muted'} inline-flex`}>
                  <r.icon size={SIDEBAR_ICON_PX} weight={view === r.key ? 'fill' : undefined} />
                </span>
                {r.label}
              </span>
              {/* rtl-ok: a key sequence never reorders. The section key shows
                  on hover only, as a menu shows a shortcut. */}
              {sectionKey && (
                <span className="hidden [@media(hover:hover)]:group-hover/sec:inline ms-auto me-2 text-small text-pn-muted">
                  <span dir="ltr">{sectionKey}</span>
                </span>
              )}
              {lockSlot(r.key, count !== undefined && (
                <span className={`text-small tabular-nums ${count === 0 ? 'text-pn-muted/40' : 'text-pn-muted'}`}>
                  {count}
                </span>
              ))}
            </button>
            {bell && (
              <IconButton label={t('alerts.unseen')} position="above-end" tone="accent" onClick={bell}
                className={sectionLock.stateOf(r.key) === 'open' ? 'me-7' : ''}>
                <BellSimple weight="fill" aria-hidden="true" />
              </IconButton>
            )}
            {lockNowButton(r.key)}
            </div>
          );
          if (r.key === 'markdown') {
            return (
              <HoverLabel key={r.key} label={t('tagsRail.markdownTip')} position="above" className="flex">
                {row}
              </HoverLabel>
            );
          }
          return <Fragment key={r.key}>{row}</Fragment>;
        })}
        </div>
        )}
      </div>
      {/* The Markdown pillar brings its own browse rail and replaces everything
          below the view list. It reads a folder on disk, so the tag list and
          folder tree here - which read synced user settings and carry the Pro
          gate - are not merely irrelevant to it, they are the encrypted side's
          data and must not be reachable while that pillar is open. Passed in as
          an element so this file never learns what a Markdown folder is. */}
      {markdownRail ?? (<>
      {/* The divider: drag to share the height, drag to the bottom to fold
          the tags or folders, double-click to put it back. It draws the
          line the Content part used to carry as its bottom border. */}
      <HoverLabel
        label={t(split.folded ? 'notes:paneResize.hintExpand' : 'notes:paneResize.hintCollapse')}
        position="below"
        className={`shrink-0 flex flex-col${keyboardUp ? ' hidden' : ''}`}
      >
        <div
          {...split.separatorProps}
          aria-label={t('tagsRail.resizeSplit')}
          className="pn-hstrip shrink-0 h-3 [@media(hover:none)]:h-6 border-t border-b border-divider bg-surface-0 hover:bg-surface-1 text-pn-muted hover:text-accent transition"
        >
          <span className="pn-hstrip-dots" aria-hidden="true" />
        </div>
      </HoverLabel>
      {/* Browse toggle (Tags | Folders) + sort popover - pinned (shrink-0)
         above the scrollable list so its height is always reserved. */}
      <div className={`shrink-0 relative px-3 ${keyboardUp ? 'pt-1.5' : 'pt-3'}`}>
        <div className="flex items-center gap-1.5 mb-1">
          {!sharedNav && (
            <BrowseSortButton
              browseMode={browseMode}
              browse={browse}
              onBeforeOpen={split.unfold}
            />
          )}
          <div
            role="group"
            aria-label={t('browseToggle.label')}
            onKeyDown={onSwitchKeyDown}
            className="pn-browse flex-1 min-w-0 flex gap-0.5 rounded-md bg-track p-0.5"
          >
            {(['tags', 'folders'] as const).map((mode) => {
              // Folded, neither shows as open: the list it would name is away.
              const on = browseMode === mode && !split.folded;
              const label = t(`browseToggle.${mode}`, exemptOpts(`shell:browseToggle.${mode}`));
              const ModeIcon = mode === 'tags' ? Hash : Folder;
              return (
                <HoverLabel key={mode} label={label} position="below" className={`pn-sb-tip pn-browse-seg${on ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    onClick={(e) => {
                      if (e.isTrusted) {
                        const visible = e.detail === 0;
                        if (browseMode === mode && !split.folded) focusBrowseList(visible);
                        else focusListFor.current = { mode, at: Date.now(), visible };
                      }
                      split.unfold();
                      onBrowseChange(mode);
                    }}
                    {...railDrop.switchProps(mode)}
                    aria-pressed={on}
                    aria-label={label}
                    className={`group w-full min-w-0 h-7 flex items-center justify-center px-1.5 rounded transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 [@media(hover:none)]:min-h-10 ${
                      on ? 'bg-surface-2 text-pn shadow-xs' : 'text-pn-muted hover:text-pn hover:bg-surface-2/60'
                    }`}
                  >
                    <ModeIcon size={18} weight={on && mode === 'folders' ? 'fill' : undefined} className={on ? 'text-pn-muted' : undefined} aria-hidden="true" />
                    <span aria-hidden="true" className="pn-sb-wide pn-browse-name">
                      <span className="text-compact font-semibold">{label}</span>
                    </span>
                  </button>
                </HoverLabel>
              );
            })}
          </div>
        </div>
      </div>
      {split.folded ? (
        !sharedNav && (
          <SidebarBrowse
            browseMode={browseMode}
            browse={browse}
            dropOver={null}
            mobileTabIndex={mobileTabIndex}
            onEnsureTagsMode={ensureTagsMode}
            renderList={false}
          />
        )
      ) : sharedNav ? (
        <div ref={browseListRef} className="flex-1 overflow-y-auto overflow-x-hidden px-3 pb-2 min-h-0">
          {sharedNav.renderBrowse(browseMode, () => setDrawerOpen(false))}
          {trashRow}
        </div>
      ) : (
        // pb-1, not more: the bottom padding counts as content, so a deeper one
        // shows the scrollbar while Trash still has room under it.
        <div ref={browseListRef} onKeyDown={onRowListKeyDown} {...railDrop.listProps} className="flex-1 overflow-y-auto overflow-x-hidden px-3 pb-1 min-h-0">
          {/* Saved searches: sealed settings, never beside the disk folder. */}
          {view !== 'markdown' && <SmartViewsRail />}
          <SidebarBrowse
            browseMode={browseMode}
            browse={browse}
            dropOver={railDrop.over}
            mobileTabIndex={mobileTabIndex}
            onEnsureTagsMode={ensureTagsMode}
          />
          {trashRow}
        </div>
      )}
      </>)}

      {/* The footer row of icons. From lg up the desktop footer draws it
          under the sidebar, so this copy shows only in the phone drawer and
          in a window too short for that footer (pn-sb-foot in index.css).
          Hidden while the soft keyboard is up so inline tag/folder inputs keep
          vertical room above the keyboard (#1469). */}
      <div className={`pn-sb-foot shrink-0 border-t border-divider${rawKeyboardUp ? ' max-lg:!hidden' : ''}`}>
        {footer}
      </div>
    </div>
  );
}

/**
 * The width a classic scrollbar takes from the element's content, or 0 for an
 * overlay scrollbar (macOS Chrome and Safari) and while nothing overflows.
 * The ResizeObserver fires when the scrollbar appears or goes, because the
 * content box changes width with it.
 */
function useScrollbarWidth(ref: React.RefObject<HTMLElement | null>, active: boolean): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) {
      setWidth(0);
      return;
    }
    const measure = () => setWidth(el.offsetWidth - el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, active]);
  return width;
}
