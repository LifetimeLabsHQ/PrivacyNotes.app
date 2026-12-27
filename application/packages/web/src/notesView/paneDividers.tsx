import type { TFunction } from 'i18next';
import { HoverLabel } from '../HoverLabel';
import { CaretRight } from '../icons';
import { keyText } from '../shortcutMatch';
import {
  SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX, LIST_WIDTH_MIN, LIST_WIDTH_MAX, EDITOR_DOCK_MIN, EDITOR_DOCK_STORE_MAX,
} from '../usePaneResize';
import type { useShellLayout } from './useShellLayout';

type Layout = ReturnType<typeof useShellLayout>;
type Divider = { t: TFunction<'notes'>; chromeHidden: boolean };
type SidebarDivider = Divider & Pick<Layout, 'sidebarCollapsed'>;
type ListDivider = Divider & Pick<Layout, 'notesListCollapsed'> & { listHidden: boolean; gridMode: boolean };
type GridDivider = Divider & Pick<Layout, 'notesListCollapsed'> & { gridMode: boolean; paneOccupied: boolean; tabsPane: boolean };

const strips = {
  sidebar: { wrapper: 'hidden lg:flex h-full', min: SIDEBAR_WIDTH_MIN, max: SIDEBAR_WIDTH_MAX },
  list: { wrapper: 'hidden md:flex h-full', min: LIST_WIDTH_MIN, max: LIST_WIDTH_MAX },
  grid: { wrapper: 'hidden min-[1400px]:flex h-full', min: EDITOR_DOCK_MIN, max: EDITOR_DOCK_STORE_MAX },
};
type Pane = keyof typeof strips;

function stripClass(pane: Pane) {
  const surface = pane === 'sidebar' ? 'bg-surface-0 hover:bg-surface-1' : 'bg-surface-1 hover:bg-surface-2';
  return 'pn-strip flex w-3 border-e border-divider shrink-0 items-center justify-center text-pn-muted hover:text-accent transition h-full ' + surface;
}

function resizeStrip(pane: Pane, t: Divider['t'], width: number, resize: Layout['sidebarResize']) {
  const { wrapper, min, max } = strips[pane];
  const keys = pane === 'sidebar' ? keyText('toggleSidebar') : undefined;
  return (
    <HoverLabel label={t('paneResize.hintCollapse')} keys={keys} position="end" className={wrapper}>
      <button
        type="button"
        role="separator"
        aria-orientation="vertical"
        aria-label={pane === 'sidebar' ? t('sidebar.collapse') : t('notesList.collapse')}
        aria-valuenow={width}
        aria-valuemin={min}
        aria-valuemax={max}
        {...resize.stripProps}
        className={stripClass(pane) + ' border-s'}
      >
        <span className="pn-strip-dots" />
      </button>
    </HoverLabel>
  );
}

// Collapsed panes open on a click or an outward drag past the snap distance.
function expandStrip(pane: Pane, t: Divider['t'], drag: Layout['sidebarExpandDrag']) {
  const label = pane === 'sidebar' ? t('shell:collapsedSidebar.expandSidebar') : t('notesList.expand');
  const keys = pane === 'sidebar' ? keyText('toggleSidebar') : undefined;
  return (
    <HoverLabel label={label} keys={keys} position="end" className={strips[pane].wrapper}>
      <button type="button" {...drag} aria-label={label} className={stripClass(pane)}>
        <CaretRight size={10} weight="bold" className="shrink-0 opacity-70" />
      </button>
    </HoverLabel>
  );
}

export function renderSidebarResizeStrip(args: SidebarDivider & Pick<Layout, 'sidebarWidth' | 'sidebarResize'>) {
  const { chromeHidden, sidebarCollapsed, t, sidebarWidth, sidebarResize } = args;
  return !chromeHidden && !sidebarCollapsed && resizeStrip('sidebar', t, sidebarWidth, sidebarResize);
}

export function renderSidebarExpandStrip(args: SidebarDivider & Pick<Layout, 'sidebarExpandDrag'>) {
  const { chromeHidden, sidebarCollapsed, t, sidebarExpandDrag } = args;
  return !chromeHidden && sidebarCollapsed && expandStrip('sidebar', t, sidebarExpandDrag);
}

export function ListPaneDivider(props: ListDivider & Pick<Layout, 'notesListWidth' | 'listResize' | 'listExpandDrag'>) {
  const { listHidden, chromeHidden, gridMode, notesListCollapsed, t, notesListWidth, listResize, listExpandDrag } = props;
  if (listHidden || chromeHidden || gridMode) return null;
  return notesListCollapsed
    ? expandStrip('list', t, listExpandDrag)
    : resizeStrip('list', t, notesListWidth, listResize);
}

export function renderGridResizeStrip(args: GridDivider & Pick<Layout, 'editorDockWidth' | 'editorResize'>) {
  const { chromeHidden, gridMode, paneOccupied, tabsPane, notesListCollapsed, t, editorDockWidth, editorResize } = args;
  return !chromeHidden && gridMode && (paneOccupied || tabsPane) && !notesListCollapsed
    && resizeStrip('grid', t, editorDockWidth, editorResize);
}

export function renderGridExpandStrip(args: GridDivider & Pick<Layout, 'gridExpandDrag'>) {
  const { chromeHidden, gridMode, paneOccupied, tabsPane, notesListCollapsed, t, gridExpandDrag } = args;
  return !chromeHidden && gridMode && (paneOccupied || tabsPane) && notesListCollapsed
    && expandStrip('grid', t, gridExpandDrag);
}
