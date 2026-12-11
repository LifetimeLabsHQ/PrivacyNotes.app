import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import {
  ArrowCounterClockwise,
  Check,
  PencilSimple,
  SlidersHorizontal,
  Stack,
} from '../../icons';
import {
  Badge,
  Button,
  DeleteButton,
  Divider,
  IconButton,
  InlineRenameField,
  Popover,
  RangeSlider,
  SETTINGS_HELP,
  SETTINGS_TRACK,
  SectionEyebrow,
  Select,
  StatusLine,
  Switch,
  TextField,
  settingsSegClass,
} from '../../ui';
import { GRAPH_VIEW_MAX, GRAPH_VIEW_NAME_MAX } from '../../graphViews';
import type { SpaceView } from '../../spaces';
import type { GraphColorBy } from '../graphModel';
import type { KindColorLegendItem, OptionItem } from './types';
import type { GraphViewsState } from './useGraphViewsState';

export interface SavedViewsPopoverContext {
  compact: boolean;
  views: GraphViewsState;
  t: TFunction;
}

export function renderSavedViewsPopover({ compact, views, t }: SavedViewsPopoverContext): ReactNode {
  const {
    viewsAnchorRef,
    viewsOpen,
    setViewsOpen,
    setControlsOpen,
    savedViewsList,
    activeView,
    isViewModified,
    hasNonDefaultFilters,
    canCreateView,
    newViewName,
    setNewViewName,
    renamingViewId,
    setRenamingViewId,
    renameDraft,
    setRenameDraft,
    viewTooLarge,
    setViewTooLarge,
    handleApplySavedView,
    handleResetFilters,
    handleSaveNewView,
    handleUpdateActiveView,
    handleDeleteView,
    handleCommitRenameView,
  } = views;

  return (
    <>
      <span ref={viewsAnchorRef}>
        {compact ? (
          <IconButton
            label={activeView ? `${t('notes:graph.savedViews')}: ${activeView.name}` : t('notes:graph.savedViews')}
            tone={viewsOpen || activeView ? 'accent' : 'quiet'}
            aria-expanded={viewsOpen}
            aria-pressed={Boolean(activeView)}
            className={viewsOpen || activeView ? 'bg-accent/12' : ''}
            onClick={() => {
              setControlsOpen(false);
              setViewsOpen((o) => !o);
            }}
          >
            <Stack weight={activeView ? 'fill' : 'bold'} aria-hidden="true" />
          </IconButton>
        ) : (
          <Button
            icon={<Stack weight={activeView ? 'fill' : 'bold'} aria-hidden="true" />}
            variant={viewsOpen || activeView ? 'primary' : 'secondary'}
            aria-expanded={viewsOpen}
            onClick={() => {
              setControlsOpen(false);
              setViewsOpen((o) => !o);
            }}
          >
            <span className="max-w-[9rem] truncate" dir="auto">
              {activeView ? activeView.name : t('notes:graph.views')}
            </span>
            {activeView && isViewModified && (
              <span className="ms-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
            )}
          </Button>
        )}
      </span>
      <Popover
        open={viewsOpen}
        anchorRef={viewsAnchorRef}
        onClose={() => {
          setViewsOpen(false);
          setNewViewName('');
          setRenamingViewId(null);
        }}
        title={t('notes:graph.savedViews')}
        align="end"
        className="w-80 max-w-[calc(100vw-1rem)]"
      >
        <div className="flex flex-col gap-2.5 p-1">
          {savedViewsList.length === 0 ? (
            <p className={SETTINGS_HELP}>{t('notes:graph.savedViewsEmpty')}</p>
          ) : (
            <ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
              {savedViewsList.map((view) => {
                const isActive = view.id === activeView?.id;
                const isRenaming = renamingViewId === view.id;
                return (
                  <li key={view.id} className="flex items-center gap-1">
                    {isRenaming ? (
                      <InlineRenameField
                        value={renameDraft}
                        onValueChange={setRenameDraft}
                        onCommit={() => handleCommitRenameView(view)}
                        onCancel={() => {
                          setRenamingViewId(null);
                          setViewTooLarge(false);
                        }}
                        onFocus={(e) => e.currentTarget.select()}
                        maxLength={GRAPH_VIEW_NAME_MAX}
                        aria-label={t('common:actions.rename')}
                        className="min-w-0 flex-1 border-b border-accent/50 bg-transparent px-2 py-1 text-small font-medium text-pn outline-none focus:border-accent"
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleApplySavedView(view)}
                          className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-start text-small transition ${
                            isActive
                              ? 'bg-accent/10 font-medium text-accent-strong'
                              : 'text-pn hover:bg-pn/5'
                          }`}
                        >
                          <Check
                            aria-hidden="true"
                            className={`shrink-0 ${isActive ? 'text-accent opacity-100' : 'opacity-0'}`}
                          />
                          <span className="min-w-0 flex-1 truncate" dir="auto">
                            {view.name}
                          </span>
                          {isActive && isViewModified && (
                            <Badge tone="neutral">{t('notes:graph.viewEdited')}</Badge>
                          )}
                        </button>
                        <IconButton
                          label={t('common:actions.rename')}
                          position="above-end"
                          onClick={() => {
                            setRenamingViewId(view.id);
                            setRenameDraft(view.name);
                          }}
                        >
                          <PencilSimple aria-hidden="true" />
                        </IconButton>
                        <DeleteButton
                          label={t('notes:graph.deleteView', { name: view.name })}
                          position="above-end"
                          onConfirm={() => handleDeleteView(view)}
                        />
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <Divider />
          {activeView && isViewModified && (
            <Button
              action="save"
              className="w-full justify-center"
              onClick={handleUpdateActiveView}
            >
              {t('notes:graph.updateView', { name: activeView.name })}
            </Button>
          )}
          {canCreateView ? (
            <div className="flex flex-col gap-2">
              <TextField
                autoFocus={savedViewsList.length === 0}
                value={newViewName}
                maxLength={GRAPH_VIEW_NAME_MAX}
                onChange={(e) => setNewViewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveNewView();
                  }
                }}
                label={t('notes:graph.viewNameLabel')}
                placeholder={t('notes:graph.viewNamePlaceholder')}
              />
              <Button
                action="save"
                className="w-full justify-center"
                disabled={newViewName.trim().length === 0}
                onClick={handleSaveNewView}
              >
                {t('notes:graph.saveCurrentView')}
              </Button>
            </div>
          ) : (
            <p className={SETTINGS_HELP}>
              {t('notes:graph.viewLimitReached', { count: GRAPH_VIEW_MAX })}
            </p>
          )}
          {viewTooLarge && <StatusLine tone="danger">{t('notes:graph.viewTooLarge')}</StatusLine>}
          {(activeView || hasNonDefaultFilters) && (
            <Button
              icon={<ArrowCounterClockwise aria-hidden="true" />}
              className="w-full justify-center"
              onClick={handleResetFilters}
            >
              {t('notes:graph.resetFilters')}
            </Button>
          )}
        </div>
      </Popover>
    </>
  );
}

export interface GraphControlsPopoverContext {
  views: GraphViewsState;
  spacesEnabled: boolean;
  spaceFilter: SpaceView;
  spaceOptions: readonly OptionItem<SpaceView>[];
  handleSpaceFilterChange: (next: SpaceView) => void;
  colorByOptions: readonly OptionItem<GraphColorBy>[];
  kindColorLegend: readonly KindColorLegendItem[];
  handleResetLayout: () => void;
  t: TFunction;
}

export function renderGraphControlsPopover(ctx: GraphControlsPopoverContext): ReactNode {
  const {
    views,
    spacesEnabled,
    spaceFilter,
    spaceOptions,
    handleSpaceFilterChange,
    colorByOptions,
    kindColorLegend,
    handleResetLayout,
    t,
  } = ctx;
  const {
    controlsAnchorRef,
    controlsOpen,
    setControlsOpen,
    setViewsOpen,
    colorBy,
    setColorBy,
    showNotes,
    setShowNotes,
    showJournals,
    setShowJournals,
    showCheckIns,
    setShowCheckIns,
    showMissing,
    setShowMissing,
    showOrphans,
    setShowOrphans,
    showArrows,
    setShowArrows,
    showAllLabels,
    setShowAllLabels,
    repelStrength,
    setRepelStrength,
  } = views;

  return (
    <>
      <span ref={controlsAnchorRef}>
        <Button
          icon={<SlidersHorizontal aria-hidden="true" />}
          variant={controlsOpen ? 'primary' : 'secondary'}
          aria-expanded={controlsOpen}
          onClick={() => {
            setViewsOpen(false);
            setControlsOpen((o) => !o);
          }}
        >
          {t('notes:graph.controls')}
        </Button>
      </span>
      <Popover
        open={controlsOpen}
        anchorRef={controlsAnchorRef}
        onClose={() => setControlsOpen(false)}
        title={t('notes:graph.controls')}
        align="end"
        className="w-80 max-w-[calc(100vw-1rem)]"
      >
        <div className="flex flex-col gap-2.5 p-1">
          {spacesEnabled && (
            <>
              <div className="flex flex-col gap-1.5">
                <SectionEyebrow>{t('shell:spaces.label')}</SectionEyebrow>
                <Select
                  size="sm"
                  aria-label={t('shell:spaces.label')}
                  value={spaceFilter}
                  onChange={(e) => handleSpaceFilterChange(e.target.value as SpaceView)}
                  className="w-full"
                >
                  {spaceOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </Select>
              </div>
              <Divider />
            </>
          )}
          <div className="flex flex-col gap-1.5">
            <SectionEyebrow>{t('notes:graph.colorBy')}</SectionEyebrow>
            <div role="group" aria-label={t('notes:graph.colorBy')} className={SETTINGS_TRACK}>
              {colorByOptions.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={colorBy === o.value}
                  onClick={() => setColorBy(o.value)}
                  className={settingsSegClass(colorBy === o.value, true)}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {colorBy === 'kind' && (
              <ul className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1" aria-label={t('notes:graph.colorKind')}>
                {kindColorLegend.map((item) => (
                  <li key={item.kind} className="flex min-w-0 items-center gap-1.5 text-meta text-pn-soft">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: `var(--pn-label-${item.color}-ink)` }}
                    />
                    <span className="truncate">{item.label}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Divider />
          <div className="flex flex-col gap-1.5">
            <SectionEyebrow>{t('notes:graph.include')}</SectionEyebrow>
            <Switch
              label={t('shell:tagsRail.notes')}
              checked={showNotes}
              onChange={setShowNotes}
              className="py-1"
            />
            <Switch
              label={t('shell:tagsRail.journals')}
              checked={showJournals}
              onChange={setShowJournals}
              className="py-1"
            />
            <Switch
              label={t('stats:overview.checkIns')}
              checked={showCheckIns}
              onChange={setShowCheckIns}
              disabled={!showJournals}
              className="py-1"
            />
            <Switch
              label={t('notes:graph.missingLinks')}
              checked={showMissing}
              onChange={setShowMissing}
              className="py-1"
            />
            <Switch
              label={t('notes:graph.unconnected')}
              checked={showOrphans}
              onChange={setShowOrphans}
              className="py-1"
            />
            <Switch
              label={t('notes:graph.linkArrows')}
              checked={showArrows}
              onChange={setShowArrows}
              className="py-1"
            />
            <Switch
              label={t('notes:graph.allTitles')}
              checked={showAllLabels}
              onChange={setShowAllLabels}
              className="py-1"
            />
          </div>
          <Divider />
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-small text-pn-soft">
              <span>{t('notes:graph.spread')}</span>
              <span className="tabular-nums text-meta text-pn-muted">{repelStrength}</span>
            </div>
            <RangeSlider
              min={40}
              max={180}
              value={repelStrength}
              onChange={(e) => setRepelStrength(Number(e.target.value))}
              aria-label={t('notes:graph.spread')}
              className="w-full"
            />
          </div>
          <Divider />
          <Button
            icon={<ArrowCounterClockwise aria-hidden="true" />}
            className="w-full justify-center"
            onClick={handleResetLayout}
          >
            {t('notes:graph.resetLayout')}
          </Button>
        </div>
      </Popover>
    </>
  );
}
