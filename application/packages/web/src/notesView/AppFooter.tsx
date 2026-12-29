import { useState, type Dispatch, type PointerEvent, type ReactNode, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowCircleDown, ArrowCircleUp, ArrowsOutSimple, ChartBar, FilmStrip, Gear, Graph, List, LockKey, MapTrifold, Sun } from '../icons';
import { KATANA_LINE, NinjaIcon } from '../NinjaIcon';
import { TOUCH_ROW, TOUCH_TARGET } from '../touchTarget';
import { JournalCalendarButton, type JournalCalendarHandlers } from '../JournalCalendar';
import type { LocalNote } from '../db';
import { detectPlatform } from '../devices';
import { HoverLabel } from '../HoverLabel';
import { SyncStatus } from '../SyncStatus';
import { QuotaRingButton } from '../QuotaRing';
import { IconButton } from '../ui';
import { keyText } from '../shortcutMatch';
import { intlLocale } from '../languages';
import { HelpMenuButton, type HelpMenuActions } from '../HelpMenu';
import { SIDEBAR_ICON_PX } from '../sidebarUI';
import { useListTotalsPref } from '../editorPrefs';
import { useSharedSpacesContext } from '../collab/SharedSpacesContext';

// Desktop wrapper only (not web, not iOS/Android): the mini footer's lifted
// bottom padding exists for phone home-indicator/gesture areas, which the
// desktop webview never has - a narrow desktop window keeps the normal pad.
const IS_DESKTOP_APP = detectPlatform() === 'desktop';

/** What the status bar says about the open view: its row count under the
 *  view's own name, then at most one of a word total, a size total or a second
 *  count. */
export type FooterStats = {
  count: number;
  label: string;
  words?: number;
  size?: string;
  second?: { count: number; label: string };
};

/** The readout inside the stats button. `labels: 'wide'` hides the names
 *  when the middle group is too tight for them. */
function StatsReadout({ stats, labels }: { stats: FooterStats; labels: 'wide' | 'always' }) {
  const { t } = useTranslation('notes');
  const num = (n: number) => <span className="tabular-nums font-medium">{n.toLocaleString(intlLocale())}</span>;
  const name = (text: string) =>
    labels === 'wide' ? <span className="hidden @[19rem]/stats:inline">{' '}{text}</span> : <>{' '}{text}</>;
  return (
    <span>
      {num(stats.count)}{name(stats.label)}
      {stats.words !== undefined && <>{' · '}{num(stats.words)}{name(t('footer.words', { count: stats.words }))}</>}
      {stats.size && <>{' · '}<span className="tabular-nums font-medium">{stats.size}</span></>}
      {stats.second && <>{' · '}{num(stats.second.count)}{name(stats.second.label)}</>}
    </span>
  );
}

/** The one jump a long open note offers: to its end while it is read, to its
 *  top once the reader is near the end. `scrolling` and `keepShown` drive the
 *  desktop pill, which only shows while the note moves. */
export type NoteJump = {
  toTop: boolean;
  go: (where: 'top' | 'end') => void;
  scrolling: boolean;
  keepShown: (on: boolean) => void;
};

/** What the footer's journal calendar opens and creates. */
export type FooterCalendar = JournalCalendarHandlers;

/** What the storage ring needs; absent until the quota has loaded (or in demo). */
export type FooterStorage = { usedBytes: number; maxBytes: number; onOpen: () => void };

/** The account whose files may be in its own storage, and its tab (SyncStatus; a developer build only). */
export type FooterOwnStorage = { account: string; onOpen: () => void };

/**
 * The status pair of every footer: the storage ring (#791) and the sync
 * icon, icons only, each with its tip and its own place to open.
 */
function FooterStatus({ ready, onOpenSync, storage, ownStorage, size = 20, tipPosition, tipHostClassName }: {
  ready: boolean;
  onOpenSync: () => void;
  storage?: FooterStorage;
  ownStorage?: FooterOwnStorage;
  size?: number;
  tipPosition?: 'above-start' | 'above';
  tipHostClassName?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      {storage && <QuotaRingButton usedBytes={storage.usedBytes} maxBytes={storage.maxBytes} onOpen={storage.onOpen} size={size} tipPosition={tipPosition} tipHostClassName={tipHostClassName} />}
      <SyncStatus ready={ready} onOpen={onOpenSync} ownStorage={ownStorage} size={size} tipPosition={tipPosition} tipHostClassName={tipHostClassName} />
    </span>
  );
}

/**
 * The four utility icons that stay together whenever the expanded sidebar's
 * footer row is not on screen: storage, sync, Lock app, and Help, in the same
 * order as SidebarFooterRow.
 */
function FooterUtilityGroup({
  ready,
  onOpenSync,
  storage,
  ownStorage,
  lockReady,
  onLock,
  help,
}: {
  ready: boolean;
  onOpenSync: () => void;
  storage?: FooterStorage;
  ownStorage?: FooterOwnStorage;
  lockReady: boolean;
  onLock: () => void;
  help: HelpMenuActions;
}) {
  const { t } = useTranslation('notes');
  const { activeNav: sharedNav } = useSharedSpacesContext();
  return (
    <span className="inline-flex items-center gap-1">
      {!sharedNav && <FooterStatus ready={ready} onOpenSync={onOpenSync} storage={storage} ownStorage={ownStorage} tipPosition="above" />}
      {(!sharedNav || lockReady) && (
        <IconButton label={lockReady ? t('footer.lockApp') : t('footer.lockAppSetUp')} keys={lockReady ? keyText('lockApp') : undefined} position="above" onClick={onLock} className={TOUCH_TARGET}>
          <LockKey size={20} />
        </IconButton>
      )}
      <HelpMenuButton {...help} align="start" tipPosition="above" className={TOUCH_TARGET} />
    </span>
  );
}

/**
 * The sidebar's one footer row: Settings, the storage ring, the sync icon,
 * Lock app and Help, icons only. A word beside an icon is the first thing a
 * long language breaks, so each name lives in its tip. The desktop footer
 * draws the row in its sidebar zone; the phone drawer draws it at its foot,
 * with 44px targets (`touch`).
 */
export function SidebarFooterRow({ onOpenSettings, onOpenDesign, ready, onOpenSync, storage, ownStorage, lockReady, onLock, help, touch = false, tabIndex }: {
  onOpenSettings: () => void;
  /** The drawer's copy also holds Design: under 1024 px the bottom bar starts
   *  with Menu and Ninja, so Design is one tap from the menu instead. */
  onOpenDesign?: () => void;
  /** The first read of this device's vault has finished (see SyncStatus's ready). */
  ready: boolean;
  onOpenSync: () => void;
  storage?: FooterStorage;
  ownStorage?: FooterOwnStorage;
  /** The device has a PIN, a passcode or biometric unlock, so Lock app locks at once. */
  lockReady: boolean;
  onLock: () => void;
  help: HelpMenuActions;
  /** The drawer's copy: the larger glyphs of the phone bar. */
  touch?: boolean;
  tabIndex?: number;
}) {
  const { t } = useTranslation('notes');
  const { activeNav: sharedNav } = useSharedSpacesContext();
  const size = touch ? 22 : 20;
  const utilityIcons = (
    <>
      {onOpenDesign && (
        <IconButton label={t('notes:settings.appearanceLabel')} position={touch ? 'above-start' : undefined} onClick={onOpenDesign} className={TOUCH_TARGET} tabIndex={tabIndex}>
          <Sun size={size} />
        </IconButton>
      )}
      {/* On a touch screen the ring is the one icon a sidebar dragged under
          230 px gives up: five finger-size targets need 220 px. Under a
          mouse the icons are 32 px and all of them fit. */}
      {!sharedNav && storage && <span className="flex [@media(hover:none)]:@max-[230px]/pn-sidebar:hidden"><QuotaRingButton usedBytes={storage.usedBytes} maxBytes={storage.maxBytes} onOpen={storage.onOpen} size={size} tipHostClassName="flex" /></span>}
      {!sharedNav && <SyncStatus ready={ready} onOpen={onOpenSync} ownStorage={ownStorage} size={size} tipPosition="above" tipHostClassName="flex" />}
      {(!sharedNav || lockReady) && (
        <IconButton label={lockReady ? t('footer.lockApp') : t('footer.lockAppSetUp')} keys={lockReady ? keyText('lockApp') : undefined} onClick={onLock} className={TOUCH_TARGET} tabIndex={tabIndex}>
          <LockKey size={size} />
        </IconButton>
      )}
      <HelpMenuButton {...help} iconSize={size} className={TOUCH_TARGET} tabIndex={tabIndex} />
    </>
  );
  if (touch) {
    // In the drawer, Settings sits above the icon row as a full labeled entry
    // so it is easy to reach with a thumb instead of buried in the bottom corner.
    return (
      <div className="flex flex-1 min-w-0 flex-col">
        <div className="border-b border-divider px-3 py-1">
          <button
            type="button"
            onClick={onOpenSettings}
            tabIndex={tabIndex}
            className={`w-full text-start px-2 py-2 lg:py-1.5 rounded text-row font-medium transition flex items-center gap-2 text-pn hover:bg-pn/5 active:bg-pn/10 ${TOUCH_ROW}`}
          >
            <span className="text-pn-muted inline-flex">
              <Gear size={SIDEBAR_ICON_PX} aria-hidden="true" />
            </span>
            {t('footer.settings')}
          </button>
        </div>
        <div className="flex items-center justify-between px-2 py-0.5">
          {utilityIcons}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-1 min-w-0 items-center justify-between">
      <IconButton label={t('footer.settings')} keys={keyText('openSettings')} position="above-start" onClick={onOpenSettings} className={TOUCH_TARGET} tabIndex={tabIndex}>
        <Gear size={size} />
      </IconButton>
      {utilityIcons}
    </div>
  );
}

/** A labeled tool of the desktop footer: borderless, a rounded hover wash,
 *  finger-size on a touch screen. */
const FOOT_BTN = `rounded-md inline-flex items-center justify-center gap-1.5 px-2 py-1 font-medium transition ${TOUCH_TARGET}`;

/**
 * The two buttons every bottom bar starts with wherever the sidebar is a
 * drawer (under 1024 px): Menu, which opens it, and Ninja. The thumb rests
 * here, and these are the two it reaches for; in the list header they sat
 * at the far end of the screen. The same pair in the phone bar, the short
 * bar and the desktop footer, so turning a phone never moves them.
 */
function BarStart({ onOpenDrawer, onJump, footer = false }: {
  onOpenDrawer: () => void;
  onJump: () => void;
  /** In the desktop footer (768 to 1023 px): its own 32px buttons, which a
   *  touch screen grows to 44; the phone bars draw 44px squares always. */
  footer?: boolean;
}) {
  const { t } = useTranslation('shell');
  const { activeSpace, activeNav: sharedNav } = useSharedSpacesContext();
  const menu = t('mobileHeader.openMenu');
  const [inColor, setInColor] = useState(false);
  const ninjaInteraction = {
    onPointerEnter: (e: PointerEvent) => setInColor(e.pointerType === 'mouse'),
    onPointerDown: () => setInColor(true),
    onPointerUp: (e: PointerEvent) => setInColor(e.pointerType === 'mouse'),
    onPointerLeave: () => setInColor(false),
    onPointerCancel: () => setInColor(false),
  };
  const ninjaClass = inColor ? '' : 'grayscale opacity-90';
  const jump = t('common:quickSwitcher.jumpTo');
  const jumpKeys = `${keyText('quickSwitcher')} · ${KATANA_LINE}`;
  if (footer) {
    return (
      <>
        <IconButton label={menu} position="above-start" onClick={onOpenDrawer} className={TOUCH_TARGET}>
          <List size={20} />
        </IconButton>
        {(!activeSpace || sharedNav) && (
          <IconButton label={jump} keys={jumpKeys} {...ninjaInteraction} onClick={() => (sharedNav ? sharedNav.onOpenNinja('') : onJump())} className={TOUCH_TARGET}>
            <NinjaIcon size={24} className={ninjaClass} />
          </IconButton>
        )}
      </>
    );
  }
  return (
    <>
      <BarButton label={menu} position="above" onClick={onOpenDrawer}>
        <List size={22} />
      </BarButton>
      {(!activeSpace || sharedNav) && (
        <BarButton label={jump} keys={jumpKeys} {...ninjaInteraction} position="above" onClick={() => (sharedNav ? sharedNav.onOpenNinja('') : onJump())}>
          <NinjaIcon size={28} className={`-translate-y-px ${ninjaClass}`} />
        </BarButton>
      )}
    </>
  );
}

export function FullFooter({
  zenMode,
  setZenMode,
  zenUnlocked,
  onOpenGraph,
  placesUnlocked,
  onOpenPlaces,
  sidebarCollapsed,
  gridMode,
  selected,
  openSyncVerify,
  ownStorage,
  localReadDone,
  storage,
  footerStats,
  calendar,
  auth,
  setShowSettings,
  onOpenStats,
  onOpenRewind,
  setShowAppearance,
  setShowUpgrade,
  lockReady,
  handleLockClick,
  help,
  sidebarFooter,
  onOpenDrawer,
  onJump,
}: {
  zenMode: boolean;
  setZenMode: Dispatch<SetStateAction<boolean>>;
  zenUnlocked: boolean;
  onOpenGraph: () => void;
  /** Pro (or demo): show the direct Places map shortcut beside Graph. */
  placesUnlocked: boolean;
  onOpenPlaces: () => void;
  sidebarCollapsed: boolean;
  gridMode: boolean;
  selected: LocalNote | null;
  openSyncVerify: () => void;
  /** The first read of this device's vault has finished (see SyncStatus's ready). */
  localReadDone: boolean;
  storage?: FooterStorage;
  ownStorage?: FooterOwnStorage;
  footerStats: FooterStats;
  calendar: FooterCalendar;
  auth: { isPro: boolean };
  setShowSettings: Dispatch<SetStateAction<boolean>>;
  onOpenStats: () => void;
  onOpenRewind: () => void;
  setShowAppearance: Dispatch<SetStateAction<boolean>>;
  setShowUpgrade: (next: { trigger: 'zen' }) => void;
  /** The device has a PIN, a passcode or biometric unlock, so Lock app
   *  locks at once. */
  lockReady: boolean;
  handleLockClick: () => void;
  /** Help menu actions, drawn beside Storage, Sync and Lock whenever the
   *  expanded sidebar's footer row is not on screen. */
  help: HelpMenuActions;
  /** The sidebar's footer row (SidebarFooterRow), drawn under the open
   *  sidebar. It holds Settings, storage, sync, Lock app and Help there, so
   *  this bar draws none of them a second time. */
  sidebarFooter: ReactNode;
  /** Opens the drawer, between 768 and 1023 px where the sidebar is one. */
  onOpenDrawer: () => void;
  /** Opens the quick switcher. */
  onJump: () => void;
}) {
  const { t } = useTranslation('notes');
  const listTotals = useListTotalsPref();
  const { activeNav: sharedNav } = useSharedSpacesContext();
  const sharedCount = sharedNav ? (sharedNav.viewCounts.home ?? 0) : null;
  const effectiveStats: FooterStats =
    sharedCount !== null
      ? { count: sharedCount, label: t('footerStats.items', { count: sharedCount }) }
      : footerStats;
  return (
      // Desktop footer actions keep text-compact labels with --ic-row (18px)
      // icons so the 20px left anchors (Gear, Storage, Sync) stay subtly
      // larger without a harsh size jump across the bar.
      <footer className="hidden [@media(min-width:768px)_and_(min-height:501px)]:flex shrink-0 select-none items-center border-t border-divider text-compact [--icon-size:var(--ic-row)] text-pn-muted">
        {/* The sidebar's zone, as wide as the sidebar above it. Open, it holds
            the sidebar's footer row; over the collapsed rail there is room
            for the Settings gear alone, and Storage, Sync, Lock and Help sit
            together right beside the divider below. */}
        {!zenMode && (
          <div className={`pn-sidebar shrink-0 self-stretch hidden lg:flex ${sidebarCollapsed ? 'w-[var(--pn-rail-w,52px)]' : `w-[var(--pn-sidebar-render)] ${gridMode && selected ? 'min-[1400px]:w-[var(--pn-sidebar-render-dock)]' : ''}`}`}>
            {/* px-3 plus the 32px buttons puts the first and last glyph 18px
                from the sidebar edges, over the sidebar rows' own icons. */}
            <div className={`flex flex-1 min-w-0 items-center py-0.5 ${sidebarCollapsed ? 'justify-center px-0' : 'px-3 [@media(hover:none)]:px-1'}`}>
              {sidebarCollapsed ? (
                <IconButton label={t('footer.settings')} keys={keyText('openSettings')} position="above-start" onClick={() => setShowSettings(true)} className={TOUCH_TARGET}>
                  <Gear size={20} />
                </IconButton>
              ) : sidebarFooter}
            </div>
          </div>
        )}
        {/* Main footer content. The divider is a border-s HERE (not a
            border-e on the zone) so it occupies the same pixel column
            as the sidebar collapse-handle's border-s above it. */}
        <div className={`flex-1 self-stretch flex items-center justify-between gap-4 px-5 py-1 ${!zenMode ? 'lg:border-s border-divider' : ''}`}>
          <div className="flex items-center gap-4 min-w-0">
            {/* md band: the sidebar is a drawer here, so the bar starts with
                Menu and Ninja, as the phone bar does; Settings sits in the
                drawer's footer row. At lg+ the sidebar-width zone above
                takes over. */}
            {/* Zen with no item open still shows the list, whose header
                gave Menu and Ninja to this bar: they stay, and only zen's
                own utility cluster below replaces this one. */}
            {(!zenMode || !selected) && (
              <span className="-my-1 flex lg:hidden items-center gap-1">
                <BarStart onOpenDrawer={onOpenDrawer} onJump={onJump} footer />
                {!zenMode && (
                  <FooterUtilityGroup
                    ready={localReadDone}
                    onOpenSync={openSyncVerify}
                    storage={storage}
                    ownStorage={ownStorage}
                    lockReady={lockReady}
                    onLock={handleLockClick}
                    help={help}
                  />
                )}
              </span>
            )}
            {(zenMode || sidebarCollapsed) && (
              <span className={zenMode ? '-my-1 flex' : '-my-1 hidden lg:flex'}>
                <FooterUtilityGroup
                  ready={localReadDone}
                  onOpenSync={openSyncVerify}
                  storage={storage}
                  ownStorage={ownStorage}
                  lockReady={lockReady}
                  onLock={handleLockClick}
                  help={help}
                />
              </span>
            )}
          </div>
          {/* The free space between the two groups, not the window width,
              decides what shows: a size container that takes that space and
              centers the stats in it, as justify-between did. Numbers from
              12rem, their labels from 19rem. The icons alone fit at 6rem. */}
          <div className="@container/stats flex flex-1 min-w-0 justify-center">
          <div className={`hidden items-center gap-1.5 ${listTotals ? '@[12rem]/stats:flex' : '@[6rem]/stats:flex'}`}>
          {sharedNav ? (
            listTotals && (
              <span className="inline-flex items-center gap-2 text-pn-muted whitespace-nowrap">
                <StatsReadout stats={effectiveStats} labels="wide" />
              </span>
            )
          ) : (
            <>
              <HoverLabel label={t('footer.openStats')} position="above">
                <button
                  onClick={onOpenStats}
                  aria-label={t('footer.openStats')}
                  className={`inline-flex items-center justify-center min-w-8 gap-2 text-pn-muted hover:text-accent transition whitespace-nowrap ${TOUCH_TARGET}`}
                >
                  <ChartBar />
                  {listTotals && <StatsReadout stats={footerStats} labels="wide" />}
                </button>
              </HoverLabel>
              <span className={`hidden ${listTotals ? '@[15rem]/stats:contents' : '@[9rem]/stats:contents'}`}>
                <IconButton label={t('stats:rewind.title')} position="above" onClick={onOpenRewind} className={TOUCH_TARGET}>
                  <FilmStrip />
                </IconButton>
              </span>
              <JournalCalendarButton {...calendar} />
            </>
          )}
          </div>
          </div>
          <div className="flex items-center gap-1">
            {/* Borderless text-style controls (the boxes read as a toolbar
                and fight the compact row); the rounded hover bg carries the
                affordance. Below xl the labels drop and the buttons
                are icon-only, so the HoverLabels carry the words there and
                only there - `hiddenAtXl` drops the tip at the width the
                label itself appears, where it would just repeat it. Zen's
                tip stays at every width, because it carries the key. */}
            {!zenMode && !sharedNav && (
              <HoverLabel label={t('footer.graphHover')} keys={keyText('graph')} position="above-end">
                <button
                  type="button"
                  onClick={onOpenGraph}
                  aria-label={t('footer.graphHover')}
                  className={`${FOOT_BTN} text-pn hover:bg-pn/5`}
                >
                  <Graph className="text-pn-muted" />
                  <span className="hidden xl:inline">{t('footer.graph')}</span>
                </button>
              </HoverLabel>
            )}
            {!zenMode && !sharedNav && placesUnlocked && (
              <HoverLabel hiddenAtXl label={t('common:ninja.features.placesMap.label')} position="above-end">
                <button
                  type="button"
                  onClick={onOpenPlaces}
                  aria-label={t('common:ninja.features.placesMap.label')}
                  className={`${FOOT_BTN} text-pn hover:bg-pn/5`}
                >
                  <MapTrifold className="text-pn-muted" />
                  <span className="hidden xl:inline">{t('graph.lensPlaces')}</span>
                </button>
              </HoverLabel>
            )}
            <HoverLabel label={zenMode ? t('zen.exitHover') : t('zen.enterHover')} keys={zenMode || zenUnlocked ? keyText('zen') : ''} pro={!auth.isPro && !zenMode} position="above-end">
              <button
                onClick={() => {
                  if (!zenUnlocked) { setShowUpgrade({ trigger: 'zen' }); return; }
                  setZenMode((z) => !z);
                }}
                aria-label={zenMode ? t('zen.exitHover') : t('zen.enterAriaShortcut', { keys: keyText('zen') })}
                aria-pressed={zenMode}
                className={`${FOOT_BTN} ${
                  zenMode
                    ? 'text-accent-strong bg-accent/10 hover:bg-accent/20'
                    : 'text-pn hover:bg-pn/5'
                }`}
              >
                <ArrowsOutSimple className={zenMode ? '' : 'text-pn-muted'} />
                <span className="hidden xl:inline">{t('footer.zen')}</span>
              </button>
            </HoverLabel>
            {/* Opens the Appearance sheet, nothing else. It used to flip
                light/dark on the way in, which quietly cancelled Auto for
                anyone who just wanted to look at the pane. ⌘⇧L is still
                the one-key flip. Same Sun glyph the Settings rail uses for
                this category, so the button reads as "open", not "toggle". */}
            <HoverLabel hiddenAtXl label={t('notes:settings.appearanceLabel')} position="above-end">
              <button
                onClick={() => setShowAppearance((open) => !open)}
                data-appearance-trigger
                aria-label={t('notes:settings.appearanceLabel')}
                className={`${FOOT_BTN} text-pn hover:bg-pn/5`}
              >
                <Sun className="text-pn-muted" />
                <span className="hidden xl:inline">{t('notes:settings.appearanceLabel')}</span>
              </button>
            </HoverLabel>
          </div>
        </div>
      </footer>
  );
}

/** Phone tab switcher button state in MiniFooter (below md). */
export type FooterMobileTabs = {
  count: number;
  open: boolean;
  onToggle: () => void;
};

/** One square touch target in the phone bar: 44px, the smallest either phone
 *  platform recommends, with a tip on devices that hover. */
function BarButton({
  label,
  keys,
  pro = false,
  position,
  onClick,
  pressed,
  expanded,
  hasPopup,
  active = false,
  appearanceTrigger,
  children,
  ...pointer
}: {
  label: string;
  keys?: string;
  pro?: boolean;
  position: 'above' | 'above-end';
  onClick: () => void;
  pressed?: boolean;
  expanded?: boolean;
  hasPopup?: 'dialog';
  active?: boolean;
  appearanceTrigger?: boolean;
  onPointerEnter?: (e: PointerEvent) => void;
  onPointerDown?: () => void;
  onPointerUp?: (e: PointerEvent) => void;
  onPointerLeave?: () => void;
  onPointerCancel?: () => void;
  children: ReactNode;
}) {
  return (
    <HoverLabel label={label} keys={keys} pro={pro} position={position}>
      <button
        type="button"
        {...pointer}
        onClick={onClick}
        aria-label={label}
        aria-pressed={pressed}
        aria-expanded={expanded}
        aria-haspopup={hasPopup}
        data-appearance-trigger={appearanceTrigger || undefined}
        className={`relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition ${
          active
            ? 'text-accent bg-accent/10 hover:bg-accent/15'
            : 'text-pn-muted hover:text-pn hover:bg-pn/5 active:bg-pn/10'
        }`}
      >
        {children}
      </button>
    </HoverLabel>
  );
}

export function MiniFooter({
  setZenMode,
  zenUnlocked,
  onOpenGraph,
  onOpenDrawer,
  onJump,
  selected,
  openSyncVerify,
  ownStorage,
  localReadDone,
  storage,
  footerStats,
  calendar,
  auth,
  newSlotRef,
  noteJump,
  mobileTabs,
  setShowSettings,
  onOpenStats,
  onOpenRewind,
  setShowAppearance,
  setShowUpgrade,
  lockReady,
  handleLockClick,
  help,
}: {
  setZenMode: Dispatch<SetStateAction<boolean>>;
  zenUnlocked: boolean;
  onOpenGraph: () => void;
  /** Opens the drawer, wherever the sidebar is one (under 1024 px). */
  onOpenDrawer: () => void;
  /** Opens the quick switcher. */
  onJump: () => void;
  selected: LocalNote | null;
  openSyncVerify: () => void;
  /** The first read of this device's vault has finished (see SyncStatus's ready). */
  localReadDone: boolean;
  storage?: FooterStorage;
  ownStorage?: FooterOwnStorage;
  footerStats: FooterStats;
  calendar: FooterCalendar;
  auth: { isPro: boolean };
  /** The box a list's New button moves into on a phone (see NewButton). */
  newSlotRef: (node: HTMLDivElement | null) => void;
  /** The one jump a long open note offers: to its end while it is read, to
   *  its top once the reader is near the end. Absent for a short note. */
  noteJump?: NoteJump;
  /** Phone tab switcher counter (< md). Shown whenever at least one tab exists. */
  mobileTabs?: FooterMobileTabs;
  setShowSettings: Dispatch<SetStateAction<boolean>>;
  onOpenStats: () => void;
  onOpenRewind: () => void;
  setShowAppearance: Dispatch<SetStateAction<boolean>>;
  setShowUpgrade: (next: { trigger: 'zen' }) => void;
  lockReady: boolean;
  handleLockClick: () => void;
  help: HelpMenuActions;
}) {
  const { t } = useTranslation('notes');
  const { activeNav: sharedNav } = useSharedSpacesContext();
  const sharedCount = sharedNav ? (sharedNav.viewCounts.home ?? 0) : null;
  const effectiveStats: FooterStats =
    sharedCount !== null
      ? { count: sharedCount, label: t('footerStats.items', { count: sharedCount }) }
      : footerStats;
  const showMobileTabs = !!mobileTabs && mobileTabs.count > 0;
  const mobileTabText = mobileTabs && mobileTabs.count > 99 ? '99+' : String(mobileTabs?.count ?? 0);
  const showJump = !!selected && !!noteJump;
  const tightLongNote = showMobileTabs && showJump;
  // The shell has already taken out both safe insets. Budget 44px per
  // target here, leaving Settings, Sync and Lock in the drawer when tight.
  const statsWidth = tightLongNote ? '@min-[456px]/bar:max-md:contents'
    : showMobileTabs || showJump ? '@min-[414px]/bar:max-md:contents' : '@min-[380px]/bar:max-md:contents';
  const graphWidth = tightLongNote ? '@min-[420px]/bar:contents' : showMobileTabs ? '@min-[380px]/bar:contents'
    : showJump ? '@min-[316px]/bar:contents' : '@min-[272px]/bar:contents';
  return (
    <div className="@container/bar shrink-0 [@media(min-width:768px)_and_(min-height:501px)]:hidden [@media(max-height:320px)]:hidden">
      <footer className={`select-none flex items-center justify-between md:gap-2 px-2 @max-[380px]/bar:px-1 pt-0.5 ${IS_DESKTOP_APP ? 'pb-0.5' : 'pb-[max(0.125rem,var(--pn-safe-bottom,0px))]'} border-t border-divider text-compact text-pn-muted`}>
        {/* On phones the wrappers disappear so the bar distributes the free
            space equally between all visible 44px targets, including Sync.
            Short tablet windows retain the readout between groups. */}
        <div className="contents md:flex items-center gap-1">
          <span className="contents lg:hidden">
            <BarStart onOpenDrawer={onOpenDrawer} onJump={onJump} />
          </span>
          {/* From 1024 px there is no drawer, and the sidebar beside this bar
              may be the rail, which holds neither: Settings and Design stay
              here. Design opens the sheet rather than flipping light and
              dark: a straight flip silently cancels Auto. */}
          <span className="hidden lg:contents">
            <BarButton label={t('footer.settings')} keys={keyText('openSettings')} position="above" onClick={() => setShowSettings(true)}>
              <Gear size={22} />
            </BarButton>
            <BarButton label={t('notes:settings.appearanceLabel')} position="above" onClick={() => setShowAppearance((open) => !open)} appearanceTrigger>
              <Sun size={22} />
            </BarButton>
          </span>
        </div>
        <span className="contents md:inline-flex shrink-0 items-center gap-1">
          <span className="contents @max-[272px]/bar:hidden lg:hidden">
            <BarButton label={t('footer.settings')} keys={keyText('openSettings')} position="above" onClick={() => setShowSettings(true)}>
              <Gear size={22} />
            </BarButton>
          </span>
          {(!sharedNav || lockReady) && (
            <span className="contents @max-[360px]/bar:hidden">
              <BarButton label={lockReady ? t('footer.lockApp') : t('footer.lockAppSetUp')} position="above" onClick={handleLockClick}>
                <LockKey size={22} />
              </BarButton>
            </span>
          )}
          {/* The storage ring only from 1024 px, for the same reason; under
              it the ring is in the drawer's footer row. Hidden in Shared Spaces. */}
          {!sharedNav && storage && (
            <span className="hidden lg:contents">
              <QuotaRingButton usedBytes={storage.usedBytes} maxBytes={storage.maxBytes} onOpen={storage.onOpen} size={22} tipHostClassName="flex h-11 items-center" />
            </span>
          )}
          {!sharedNav && (
            <span className={tightLongNote ? 'contents @max-[316px]/bar:hidden' : 'contents @max-[228px]/bar:hidden'}>
              <FooterStatus ready={localReadDone} onOpenSync={openSyncVerify} ownStorage={ownStorage} size={22} tipPosition="above" tipHostClassName="flex h-11 min-w-11 items-center justify-center" />
            </span>
          )}
          <span className="hidden lg:contents">
            <HelpMenuButton {...help} align="start" tipPosition="above" iconSize={22} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg" />
          </span>
          {!sharedNav && (
            <span className={`hidden ${graphWidth}`}>
              <BarButton label={t('footer.graphHover')} keys={keyText('graph')} position="above" onClick={onOpenGraph}>
                <Graph size={22} />
              </BarButton>
            </span>
          )}
          {!sharedNav && (
            <span className={`hidden ${statsWidth}`}>
              <BarButton label={t('footer.openStats')} position="above" onClick={onOpenStats}>
                <ChartBar size={22} />
              </BarButton>
            </span>
          )}
          {/* Phone tab switcher counter (< md only; md+ draws TabStrip). */}
          {!sharedNav && showMobileTabs && (
            <span className="contents md:hidden">
              <BarButton
                label={t('shell:tabStrip.buttonLabel', { count: mobileTabs.count })}
                position="above"
                active={mobileTabs.open}
                expanded={mobileTabs.open}
                hasPopup="dialog"
                onClick={mobileTabs.onToggle}
              >
                <span
                  dir="ltr"
                  aria-hidden="true"
                  className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-[5px] border-[1.75px] border-current px-0.5 text-meta font-semibold tabular-nums leading-none"
                >
                  {mobileTabText}
                </span>
              </BarButton>
            </span>
          )}
        </span>
        {/* Stats readout - md+ only. Below md the phone row is too tight;
            at md-lg the same three phone controls span a tablet-width row,
            so fill the middle like the desktop footer does. */}
        <span className="@container/stats hidden md:flex flex-1 min-w-0 items-center justify-center gap-1.5 [--icon-size:var(--ic-row)]">
        {sharedNav ? (
          <span className="inline-flex items-center gap-2 text-pn-muted whitespace-nowrap">
            <StatsReadout stats={effectiveStats} labels="always" />
          </span>
        ) : (
          <>
            <button
              onClick={onOpenStats}
              aria-label={t('footer.openStats')}
              className="inline-flex min-w-0 items-center gap-2 text-pn-muted hover:text-accent transition whitespace-nowrap [&>span]:truncate"
            >
              <ChartBar />
              <StatsReadout stats={footerStats} labels="wide" />
            </button>
            <IconButton label={t('stats:rewind.title')} position="above" onClick={onOpenRewind} className={TOUCH_TARGET}>
              <FilmStrip />
            </IconButton>
            <JournalCalendarButton {...calendar} />
          </>
        )}
        </span>
        <div className="contents md:flex shrink-0 items-center justify-end gap-1">
          {selected && !sharedNav && noteJump && (
            <span className="contents @max-[228px]/bar:hidden">
              {noteJump.toTop ? (
                <BarButton label={t('footer.goToTop')} position="above" onClick={() => noteJump.go('top')}>
                  <ArrowCircleUp size={22} />
                </BarButton>
              ) : (
                <BarButton label={t('footer.goToEnd')} position="above" onClick={() => noteJump.go('end')}>
                  <ArrowCircleDown size={22} />
                </BarButton>
              )}
            </span>
          )}
          {sharedNav ? (
            sharedNav.mobileEditorOpen ? null : <div ref={newSlotRef} className="flex md:hidden" />
          ) : selected ? (
            <BarButton
              label={t('zen.enterHover')}
              keys={zenUnlocked ? keyText('zen') : ''}
              pro={!auth.isPro}
              position="above-end"
              onClick={() => {
                if (!zenUnlocked) { setShowUpgrade({ trigger: 'zen' }); return; }
                setZenMode((z) => !z);
              }}
            >
              <ArrowsOutSimple size={22} />
            </BarButton>
          ) : (
            <div ref={newSlotRef} className="flex md:hidden" />
          )}
        </div>
      </footer>
    </div>
  );
}
