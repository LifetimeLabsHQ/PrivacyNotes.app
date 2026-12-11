import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
import { Trans } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  ClockCounterClockwise,
  FolderSimple,
  Graph,
  LockSimple,
  LockSimpleOpen,
  Sparkle,
  Stack,
  X,
} from '../../icons';
import {
  Button,
  EmptyState,
  IconButton,
  Kbd,
  RangeSlider,
  SettingsSegmented,
} from '../../ui';
import { KEY_OS } from '../../shortcutMatch';
import type { SpaceView } from '../../spaces';
import { GraphCanvas, type CanvasEdge, type CanvasNode, type GraphCanvasHandle } from '../GraphCanvas';
import { isSyntheticGraphId, type GraphColorBy, type SavedGraphLayout } from '../graphModel';
import { renderGraphControlsPopover, renderSavedViewsPopover } from './graphPopovers';
import type { KindColorLegendItem, OpenNoteFn, OptionItem, RenderInspectorFn } from './types';
import type { GraphViewsState } from './useGraphViewsState';

export interface GraphLensContext {
  compact: boolean;
  docked: boolean;
  dark: boolean;
  isTouch: boolean;
  searchField: ReactNode;
  views: GraphViewsState;
  focusNodeTitle: string;
  depthOptions: readonly OptionItem<'1' | '2'>[];
  linkSuggestions: boolean;
  hasTimeline: boolean;
  replayOpen: boolean;
  toggleReplay: () => void;
  spacesEnabled: boolean;
  spaceFilter: SpaceView;
  spaceOptions: readonly OptionItem<SpaceView>[];
  colorByOptions: readonly OptionItem<GraphColorBy>[];
  kindColorLegend: readonly KindColorLegendItem[];
  handleResetLayout: () => void;
  timeRange: { min: number; max: number } | null;
  replayPlayButton: ReactNode;
  replayDateElRef: RefObject<HTMLSpanElement | null>;
  replaySliderRef: RefObject<HTMLInputElement | null>;
  replayDateLabel: string;
  effectiveReplayMs: number | null;
  handleReplayScrub: (next: number) => void;
  canvasRef: RefObject<GraphCanvasHandle | null>;
  canvasNodes: readonly CanvasNode[];
  canvasEdges: readonly CanvasEdge[];
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  openNote: OpenNoteFn;
  handleLinkNotes: (sourceId: string, targetId: string, suggested?: boolean) => Promise<boolean>;
  openNodeContextMenu: (nodeId: string, clientX: number, clientY: number) => void;
  folderLabels: ReadonlyMap<string, { label: string; colorKey: string | null }>;
  searchMatchIds: ReadonlySet<string> | null;
  effectiveSavedPositions: SavedGraphLayout;
  handlePositionsSettled: (positions: Map<string, { x: number; y: number; pinned: boolean }>) => void;
  snapshotNodeCount: number;
  protectedHiddenCount: number;
  hasItemsInOtherSpace: boolean;
  handleSpaceFilterChange: (next: SpaceView) => void;
  renderInspector: RenderInspectorFn;
  graphStats: { realCount: number; linkCount: number; smartCount: number };
  t: TFunction;
}

export function renderGraphLens(ctx: GraphLensContext): ReactNode {
  const {
    compact,
    docked,
    dark,
    isTouch,
    searchField,
    views,
    focusNodeTitle,
    depthOptions,
    linkSuggestions,
    hasTimeline,
    replayOpen,
    toggleReplay,
    spacesEnabled,
    spaceFilter,
    spaceOptions,
    colorByOptions,
    kindColorLegend,
    handleResetLayout,
    timeRange,
    replayPlayButton,
    replayDateElRef,
    replaySliderRef,
    replayDateLabel,
    effectiveReplayMs,
    handleReplayScrub,
    canvasRef,
    canvasNodes,
    canvasEdges,
    selectedId,
    setSelectedId,
    openNote,
    handleLinkNotes,
    openNodeContextMenu,
    folderLabels,
    searchMatchIds,
    effectiveSavedPositions,
    handlePositionsSettled,
    snapshotNodeCount,
    protectedHiddenCount,
    hasItemsInOtherSpace,
    handleSpaceFilterChange,
    renderInspector,
    graphStats,
    t,
  } = ctx;
  const {
    focusNodeId,
    focusDepth,
    setFocusDepth,
    setFocusNodeId,
    showSuggested,
    setShowSuggested,
    collapseFolders,
    setCollapseFolders,
    setExpandedFolderIds,
    layoutLocked,
    toggleLayoutLocked,
    showArrows,
    showAllLabels,
    repelStrength,
    layoutEpoch,
  } = views;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Focus badge strip (dedicated row when active so toolbar stays clean) */}
      {focusNodeId && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-divider bg-accent/8 px-4 py-1.5">
          <span className="min-w-0 flex-1 truncate text-small font-medium text-accent-strong" dir="auto">
            {t('notes:graph.focusBadge', { depth: focusDepth, title: focusNodeTitle })}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <SettingsSegmented
              value={focusDepth === 1 ? '1' : '2'}
              options={depthOptions}
              onChange={(v) => setFocusDepth(v === '1' ? 1 : 2)}
              label={t('notes:graph.depthLabel')}
            />
            <IconButton
              label={t('notes:graph.clearFocus')}
              position="below-end"
              onClick={() => setFocusNodeId(null)}
            >
              <X aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      )}

      {/* Search + Graph toolbar strip */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-divider bg-surface-2 px-4 py-2">
        {searchField}
        <div className="flex min-w-0 items-center gap-1.5">
          {linkSuggestions && (
            compact ? (
              <IconButton
                label={t('notes:graph.suggestedToggle')}
                tone={showSuggested ? 'accent' : 'quiet'}
                aria-pressed={showSuggested}
                className={showSuggested ? 'bg-accent/12' : ''}
                onClick={() => setShowSuggested((v) => !v)}
              >
                <Sparkle aria-hidden="true" />
              </IconButton>
            ) : (
              <Button
                variant={showSuggested ? 'primary' : 'secondary'}
                aria-pressed={showSuggested}
                icon={<Sparkle aria-hidden="true" />}
                onClick={() => setShowSuggested((v) => !v)}
              >
                {t('notes:graph.suggestedToggle')}
              </Button>
            )
          )}
          {compact ? (
            <IconButton
              label={t('notes:graph.collapseFolders')}
              tone={collapseFolders ? 'accent' : 'quiet'}
              aria-pressed={collapseFolders}
              className={collapseFolders ? 'bg-accent/12' : ''}
              onClick={() => {
                setCollapseFolders((v) => !v);
                setExpandedFolderIds(new Set());
              }}
            >
              <FolderSimple aria-hidden="true" />
            </IconButton>
          ) : (
            <Button
              variant={collapseFolders ? 'primary' : 'secondary'}
              aria-pressed={collapseFolders}
              icon={<FolderSimple aria-hidden="true" />}
              onClick={() => {
                setCollapseFolders((v) => !v);
                setExpandedFolderIds(new Set());
              }}
            >
              {t('notes:graph.collapseFolders')}
            </Button>
          )}
          {hasTimeline && (
            compact ? (
              <IconButton
                label={t('notes:graph.replay')}
                tone={replayOpen ? 'accent' : 'quiet'}
                aria-pressed={replayOpen}
                className={replayOpen ? 'bg-accent/12' : ''}
                onClick={toggleReplay}
              >
                <ClockCounterClockwise aria-hidden="true" />
              </IconButton>
            ) : (
              <Button
                variant={replayOpen ? 'primary' : 'secondary'}
                aria-pressed={replayOpen}
                icon={<ClockCounterClockwise aria-hidden="true" />}
                onClick={toggleReplay}
              >
                {t('notes:graph.replay')}
              </Button>
            )
          )}
          {compact ? (
            <IconButton
              label={layoutLocked ? t('notes:graph.unlockLayout') : t('notes:graph.lockLayout')}
              tone={layoutLocked ? 'accent' : 'quiet'}
              aria-pressed={layoutLocked}
              className={layoutLocked ? 'bg-accent/12' : ''}
              onClick={toggleLayoutLocked}
            >
              {layoutLocked ? (
                <LockSimple weight="fill" aria-hidden="true" />
              ) : (
                <LockSimpleOpen aria-hidden="true" />
              )}
            </IconButton>
          ) : (
            <Button
              variant={layoutLocked ? 'primary' : 'secondary'}
              aria-pressed={layoutLocked}
              icon={
                layoutLocked ? (
                  <LockSimple weight="fill" aria-hidden="true" />
                ) : (
                  <LockSimpleOpen aria-hidden="true" />
                )
              }
              onClick={toggleLayoutLocked}
            >
              {layoutLocked ? t('notes:graph.layoutLocked') : t('notes:graph.lockLayout')}
            </Button>
          )}
        </div>

        <div className="ms-auto flex items-center gap-1.5">
          {renderSavedViewsPopover({ compact, views, t })}
          {renderGraphControlsPopover({
            views,
            spacesEnabled,
            spaceFilter,
            spaceOptions,
            handleSpaceFilterChange,
            colorByOptions,
            kindColorLegend,
            handleResetLayout,
            t,
          })}
        </div>
      </div>

      {/* Chronological replay bar (fixed row structure per viewport mode so changing date widths never wrap or resize the canvas) */}
      {replayOpen && timeRange && timeRange.min < timeRange.max && (
        compact ? (
          <div className="flex shrink-0 flex-col gap-2 border-b border-divider bg-surface-2 px-4 py-2">
            <div className="flex items-center justify-between gap-2">
              {replayPlayButton}
              <span
                ref={replayDateElRef}
                className="min-w-0 truncate text-end text-small tabular-nums text-pn-soft"
              >
                {t('notes:graph.upToDate', { date: replayDateLabel })}
              </span>
            </div>
            <RangeSlider
              ref={replaySliderRef}
              min={timeRange.min}
              max={timeRange.max}
              value={effectiveReplayMs ?? timeRange.max}
              onChange={(e) => handleReplayScrub(Number(e.target.value))}
              aria-label={t('notes:graph.replay')}
              className="w-full"
            />
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-3 border-b border-divider bg-surface-2 px-4 py-2">
            {replayPlayButton}
            <RangeSlider
              ref={replaySliderRef}
              min={timeRange.min}
              max={timeRange.max}
              value={effectiveReplayMs ?? timeRange.max}
              onChange={(e) => handleReplayScrub(Number(e.target.value))}
              aria-label={t('notes:graph.replay')}
              className="min-w-0 flex-1"
            />
            <span
              ref={replayDateElRef}
              className="min-w-[10.5rem] shrink-0 whitespace-nowrap text-end text-small tabular-nums text-pn-soft"
            >
              {t('notes:graph.upToDate', { date: replayDateLabel })}
            </span>
          </div>
        )
      )}

      {/* Graph canvas stage + floating inspector (keep GraphCanvas mounted across empty search so camera & physics stay intact) */}
      <div className="relative min-h-0 flex-1 bg-surface-0">
        <GraphCanvas
          ref={canvasRef}
          nodes={canvasNodes}
          edges={canvasEdges}
          selectedId={selectedId}
          onSelectNode={setSelectedId}
          onOpenNode={(id, opts) => {
            if (!isSyntheticGraphId(id)) openNote(id, opts);
          }}
          onExpandFolderHub={(fid) => setExpandedFolderIds((prev) => new Set(prev).add(fid))}
          onCreateLink={(src, tgt) => {
            if (!isSyntheticGraphId(src) && !isSyntheticGraphId(tgt)) {
              void handleLinkNotes(src, tgt, false);
            }
          }}
          onNodeContextMenu={openNodeContextMenu}
          showArrows={showArrows}
          showAllLabels={showAllLabels}
          showFolderHalos={!collapseFolders}
          folderLabels={folderLabels}
          repelStrength={repelStrength}
          searchMatchIds={searchMatchIds}
          savedPositions={effectiveSavedPositions}
          onPositionsSettled={handlePositionsSettled}
          layoutEpoch={layoutEpoch}
          layoutLocked={layoutLocked}
          canvasUnavailableLabel={t('notes:graph.canvasUnavailable')}
          dark={dark}
          ariaLabel={t('notes:graph.canvasAria')}
        />
        {snapshotNodeCount === 0 && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface-0/90">
            <EmptyState
              icon={<Graph weight="duotone" aria-hidden="true" />}
              title={t('notes:graph.emptyGraphTitle')}
              actions={
                hasItemsInOtherSpace ? (
                  <Button icon={<Stack aria-hidden="true" />} onClick={() => handleSpaceFilterChange('all')}>
                    {t('shell:spaces.switchToAll')}
                  </Button>
                ) : undefined
              }
            >
              {t('notes:graph.emptyGraphHint')}
            </EmptyState>
          </div>
        )}
        {renderInspector('overlay', compact, docked)}
      </div>

      {/* Bottom status bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-divider bg-surface-2 px-4 py-1.5 text-small text-pn-muted">
        <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
          <span>{t('common:quickSwitcher.tagItems', { count: graphStats.realCount })}</span>
          <span aria-hidden="true">·</span>
          <span>{t('notes:graph.statsLinks', { count: graphStats.linkCount })}</span>
          {graphStats.smartCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{t('notes:graph.statsSmart', { count: graphStats.smartCount })}</span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {!compact && !isTouch && (
            <span className="inline-flex flex-wrap items-center gap-2 text-meta text-pn-muted">
              {layoutLocked ? (
                <span className="inline-flex items-center gap-1">
                  <LockSimple aria-hidden="true" />
                  <span>{t('notes:graph.lockedBrowseHint')}</span>
                </span>
              ) : (
                <>
                  <span>{t('notes:graph.dragPinHint')}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Trans
                      i18nKey={KEY_OS === 'mac' ? 'notes:graph.dragLinkHintMac' : 'notes:graph.dragLinkHintPc'}
                      components={{ kbd: <Kbd>{null}</Kbd> }}
                    />
                  </span>
                </>
              )}
            </span>
          )}
          {protectedHiddenCount > 0 && (
            <span className="flex items-center gap-1.5 text-small text-pn-muted">
              <LockSimple aria-hidden="true" className="shrink-0" />
              {t('notes:connections.protectedHidden', { count: protectedHiddenCount })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
