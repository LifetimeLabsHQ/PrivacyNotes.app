import type { TFunction } from 'i18next';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HoverLabel } from '../HoverLabel';
import { CaretRight } from '../icons';
import { keyText } from '../shortcutMatch';
import { useElementSize } from '../useElementSize';
import {
  SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX, LIST_WIDTH_MIN, LIST_WIDTH_MAX, EDITOR_DOCK_MIN, EDITOR_DOCK_STORE_MAX, usePaneResize,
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

// Leave space around Markdown's text and preview. Two full editors already
// have their own padding.
const EDITOR_GUTTER = 12;
const PREVIEW_GUTTER = 48;
const MIN_PANE = 240;

/** Keep the same children mounted when the second pane comes and goes.
 * The divider occupies the middle track even when CSS puts the preview first. */
export function EditorPanes({ children, split, stacked = false, markdown = false }: {
  children: ReactNode;
  split: boolean;
  stacked?: boolean;
  markdown?: boolean;
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const gutter = markdown ? PREVIEW_GUTTER : EDITOR_GUTTER;
  const tracks = `minmax(0, var(--pn-pane-start, 1fr)) ${gutter}px minmax(0, 1fr)`;
  const single = markdown ? 'contents' : 'flex min-h-0 flex-1';
  const grid = markdown ? 'grid min-w-0 flex-1' : 'grid min-w-0 min-h-0 flex-1';
  return (
    <div ref={split ? setRoot : undefined} className={split ? grid : single}
      style={split ? {
        gridTemplateColumns: stacked ? 'minmax(0, 1fr)' : tracks,
        gridTemplateRows: stacked ? tracks : markdown ? 'auto' : 'minmax(0, 1fr)',
      } : undefined}>
      {children}
      {split && root && <EditorDivider root={root} stacked={stacked} gutter={gutter} />}
    </div>
  );
}

function EditorDivider({ root, stacked, gutter }: { root: HTMLDivElement; stacked: boolean; gutter: number }) {
  const { t } = useTranslation('notes');
  const { width, height } = useElementSize(root);
  const [ratio, setRatio] = useState(0.5);
  const room = Math.max(1, (stacked ? height : width) - gutter);
  const min = Math.min(MIN_PANE, room / 2);
  const start = Math.max(min, Math.min(room - min, room * ratio));
  useLayoutEffect(() => {
    root.style.setProperty('--pn-pane-start', `${start}px`);
    return () => { root.style.removeProperty('--pn-pane-start'); };
  }, [root, start, stacked]);
  const reset = () => setRatio(0.5);
  const { stripProps } = usePaneResize({
    rootRef: { current: root }, cssVar: '--pn-pane-start', stacked,
    width: start, min, getMax: () => room - min, onCommitWidth: (px) => setRatio(px / room), onReset: reset,
  });
  const percent = (px: number) => Math.round(px * 100 / room);
  const label = t('paneResize.hintPair');
  return (
    <div
      {...stripProps}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={stacked ? 'horizontal' : 'vertical'}
      aria-valuenow={percent(start)}
      aria-valuemin={percent(min)}
      aria-valuemax={percent(room - min)}
      onDoubleClick={reset}
      className={`text-pn-muted hover:text-accent before:absolute before:inset-0 before:m-auto before:bg-divider after:pointer-events-none ${stacked
        ? 'pn-hstrip row-start-2 col-start-1 self-center h-3 [@media(hover:none)]:h-6 before:h-px'
        : 'pn-strip row-start-1 col-start-2 justify-self-center w-3 [@media(hover:none)]:w-6 before:w-px'}`}
    >
      <HoverLabel label={label} position={stacked ? 'above' : 'end'}
        className={stacked ? 'mx-auto h-full w-12 bg-surface-2' : 'sticky! top-[calc(50%-1.5rem)] h-12 bg-surface-2'}>
        <span className={stacked ? 'pn-hstrip-dots' : 'pn-strip-dots'} />
      </HoverLabel>
    </div>
  );
}

function stripClass(pane: Pane) {
  const surface = pane === 'sidebar' ? 'bg-surface-0 hover:bg-surface-1' : 'bg-surface-1 hover:bg-surface-2';
  return 'pn-strip flex w-3 border-e border-divider shrink-0 items-center justify-center text-pn-muted hover:text-accent transition h-full ' + surface;
}

function resizeStrip(pane: Pane, t: Divider['t'], width: number, resize: Layout['sidebarResize']) {
  const { wrapper, min, max } = strips[pane];
  const keys = pane === 'sidebar' ? keyText('toggleSidebar') : undefined;
  return (
    <HoverLabel key={`${pane}-resize`} label={t('paneResize.hintCollapse')} keys={keys} position="end" className={wrapper}>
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
    <HoverLabel key={`${pane}-expand`} label={label} keys={keys} position="end" className={strips[pane].wrapper}>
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
