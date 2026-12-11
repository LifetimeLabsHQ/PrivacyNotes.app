import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import {
  canSaveGraphView,
  DEFAULT_GRAPH_VIEW_STATE,
  deleteGraphView,
  GRAPH_VIEW_NAME_MAX,
  graphViewStatesEqual,
  liveGraphViews,
  newGraphViewId,
  saveGraphView,
  type GraphViews,
  type GraphViewState,
  type SavedGraphView,
} from '../../graphViews';
import { readSavedGraphLayout, type GraphColorBy, type SavedGraphLayout } from '../graphModel';
import { readSavedActiveViewId, readSavedGraphLocked, writeSavedActiveViewId, writeSavedGraphLocked } from './storage';
import type { GraphToast } from './types';

export interface UseGraphViewsStateArgs {
  graphViews?: GraphViews;
  onGraphViewsChange?: (updater: (prev: GraphViews) => GraphViews) => void;
  initialFocusId: string | null;
  isTouch: boolean;
  searchQuery: string;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setPendingCanvasFocusId: Dispatch<SetStateAction<string | null>>;
  setToast: Dispatch<SetStateAction<GraphToast | null>>;
  t: TFunction;
}

export function useGraphViewsState({
  graphViews,
  onGraphViewsChange,
  initialFocusId,
  isTouch,
  searchQuery,
  setSearchQuery,
  setSelectedId,
  setPendingCanvasFocusId,
  setToast,
  t,
}: UseGraphViewsStateArgs) {
  // Saved graph views (synced encrypted settings when provided, with local state fallback for isolated tests)
  const [localGraphViews, setLocalGraphViews] = useState<GraphViews>({});
  const effectiveGraphViews = graphViews ?? localGraphViews;
  const updateGraphViews = useCallback(
    (updater: (prev: GraphViews) => GraphViews) => {
      if (onGraphViewsChange) onGraphViewsChange(updater);
      else setLocalGraphViews(updater);
    },
    [onGraphViewsChange],
  );
  const savedViewsList = useMemo(() => liveGraphViews(effectiveGraphViews), [effectiveGraphViews]);

  const initialRestoredView = useMemo<SavedGraphView | null>(() => {
    if (initialFocusId) return null;
    const savedId = readSavedActiveViewId();
    if (!savedId) return null;
    return liveGraphViews(graphViews ?? {}).find((v) => v.id === savedId) ?? null;
    // Only seed from the remembered saved view once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [activeViewId, setActiveViewId] = useState<string | null>(() => initialRestoredView?.id ?? null);
  const [viewsOpen, setViewsOpen] = useState(false);
  const viewsAnchorRef = useRef<HTMLSpanElement | null>(null);
  const [newViewName, setNewViewName] = useState('');
  const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  // A save, update or rename refused for size: the popover stays open with this line.
  const [viewTooLarge, setViewTooLarge] = useState(false);
  // However the popover closes (Escape, a picked view, Reset, the Views button), the line goes with it.
  useEffect(() => {
    if (!viewsOpen) setViewTooLarge(false);
  }, [viewsOpen]);

  // Graph lens controls state
  const [colorBy, setColorBy] = useState<GraphColorBy>(() => initialRestoredView?.state.colorBy ?? DEFAULT_GRAPH_VIEW_STATE.colorBy);
  const [showNotes, setShowNotes] = useState(() => initialRestoredView?.state.showNotes ?? DEFAULT_GRAPH_VIEW_STATE.showNotes);
  const [showJournals, setShowJournals] = useState(() => initialRestoredView?.state.showJournals ?? DEFAULT_GRAPH_VIEW_STATE.showJournals);
  const [showCheckIns, setShowCheckIns] = useState(() => initialRestoredView?.state.showCheckIns ?? DEFAULT_GRAPH_VIEW_STATE.showCheckIns);
  const [showMissing, setShowMissing] = useState(() => initialRestoredView?.state.showMissing ?? DEFAULT_GRAPH_VIEW_STATE.showMissing);
  const [showOrphans, setShowOrphans] = useState(() => initialRestoredView?.state.showOrphans ?? DEFAULT_GRAPH_VIEW_STATE.showOrphans);
  const [showSuggested, setShowSuggested] = useState(() => initialRestoredView?.state.showSuggested ?? DEFAULT_GRAPH_VIEW_STATE.showSuggested);
  const [showArrows, setShowArrows] = useState(() => initialRestoredView?.state.showArrows ?? DEFAULT_GRAPH_VIEW_STATE.showArrows);
  const [showAllLabels, setShowAllLabels] = useState(() => initialRestoredView?.state.showAllLabels ?? DEFAULT_GRAPH_VIEW_STATE.showAllLabels);
  const [collapseFolders, setCollapseFolders] = useState(() => initialRestoredView?.state.collapseFolders ?? DEFAULT_GRAPH_VIEW_STATE.collapseFolders);
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set(initialRestoredView?.state.expandedFolderIds ?? []),
  );
  const [focusNodeId, setFocusNodeId] = useState<string | null>(() => initialRestoredView?.state.focusNodeId ?? null);
  const [focusDepth, setFocusDepth] = useState<1 | 2>(() => initialRestoredView?.state.focusDepth ?? DEFAULT_GRAPH_VIEW_STATE.focusDepth);
  const [repelStrength, setRepelStrength] = useState(() => initialRestoredView?.state.repelStrength ?? DEFAULT_GRAPH_VIEW_STATE.repelStrength);
  const [layoutLocked, setLayoutLocked] = useState<boolean>(() => readSavedGraphLocked(isTouch));
  const [savedPositions, setSavedPositions] = useState<SavedGraphLayout>(() => readSavedGraphLayout());
  const [layoutEpoch, setLayoutEpoch] = useState(0);
  const [controlsOpen, setControlsOpen] = useState(false);
  const controlsAnchorRef = useRef<HTMLSpanElement | null>(null);

  // Restore search query from remembered view on mount (kept separate so initialFocusId stays clean).
  useEffect(() => {
    if (initialRestoredView?.state.searchQuery) {
      setSearchQuery(initialRestoredView.state.searchQuery);
    }
    if (initialRestoredView?.state.focusNodeId) {
      setPendingCanvasFocusId(initialRestoredView.state.focusNodeId);
    }
  }, [initialRestoredView, setSearchQuery, setPendingCanvasFocusId]);

  const toggleLayoutLocked = useCallback(() => {
    setLayoutLocked((prev) => {
      const next = !prev;
      writeSavedGraphLocked(next);
      return next;
    });
  }, []);

  const currentViewState = useMemo<GraphViewState>(
    () => ({
      searchQuery,
      colorBy,
      showNotes,
      showJournals,
      showCheckIns,
      showMissing,
      showOrphans,
      showSuggested,
      showArrows,
      showAllLabels,
      collapseFolders,
      expandedFolderIds: [...expandedFolderIds].sort(),
      focusNodeId,
      focusDepth,
      repelStrength,
    }),
    [
      searchQuery,
      colorBy,
      showNotes,
      showJournals,
      showCheckIns,
      showMissing,
      showOrphans,
      showSuggested,
      showArrows,
      showAllLabels,
      collapseFolders,
      expandedFolderIds,
      focusNodeId,
      focusDepth,
      repelStrength,
    ],
  );

  const activeView = useMemo(
    () => (activeViewId ? savedViewsList.find((v) => v.id === activeViewId) ?? null : null),
    [savedViewsList, activeViewId],
  );
  const isViewModified = useMemo(
    () => (activeView ? !graphViewStatesEqual(currentViewState, activeView.state) : false),
    [activeView, currentViewState],
  );
  const hasNonDefaultFilters = useMemo(
    () => !graphViewStatesEqual(currentViewState, DEFAULT_GRAPH_VIEW_STATE),
    [currentViewState],
  );
  const canCreateView = useMemo(() => canSaveGraphView(effectiveGraphViews), [effectiveGraphViews]);

  const applyViewState = useCallback((state: GraphViewState) => {
    setSearchQuery(state.searchQuery);
    setColorBy(state.colorBy);
    setShowNotes(state.showNotes);
    setShowJournals(state.showJournals);
    setShowCheckIns(state.showCheckIns);
    setShowMissing(state.showMissing);
    setShowOrphans(state.showOrphans);
    setShowSuggested(state.showSuggested);
    setShowArrows(state.showArrows);
    setShowAllLabels(state.showAllLabels);
    setCollapseFolders(state.collapseFolders);
    setExpandedFolderIds(new Set(state.expandedFolderIds));
    setFocusNodeId(state.focusNodeId);
    setFocusDepth(state.focusDepth);
    setRepelStrength(state.repelStrength);
    if (state.focusNodeId) {
      setSelectedId(state.focusNodeId);
      setPendingCanvasFocusId(state.focusNodeId);
    }
  }, [setSearchQuery, setSelectedId, setPendingCanvasFocusId]);

  const handleApplySavedView = useCallback(
    (view: SavedGraphView) => {
      applyViewState(view.state);
      setActiveViewId(view.id);
      writeSavedActiveViewId(view.id);
      setNewViewName('');
      setViewsOpen(false);
    },
    [applyViewState],
  );

  const handleResetFilters = useCallback(() => {
    applyViewState(DEFAULT_GRAPH_VIEW_STATE);
    setActiveViewId(null);
    writeSavedActiveViewId(null);
    setNewViewName('');
    setViewsOpen(false);
  }, [applyViewState]);

  const handleSaveNewView = useCallback(() => {
    const trimmed = newViewName.trim().slice(0, GRAPH_VIEW_NAME_MAX);
    if (!trimmed || !canSaveGraphView(effectiveGraphViews)) return;
    const id = newGraphViewId();
    if (saveGraphView(effectiveGraphViews, trimmed, currentViewState, id).id === null) {
      setViewTooLarge(true);
      return;
    }
    setViewTooLarge(false);
    updateGraphViews((prev) => saveGraphView(prev, trimmed, currentViewState, id).views);
    setActiveViewId(id);
    writeSavedActiveViewId(id);
    setNewViewName('');
    setViewsOpen(false);
    setToast({ message: t('notes:graph.viewSavedToast', { name: trimmed }) });
  }, [newViewName, effectiveGraphViews, currentViewState, updateGraphViews, setToast, t]);

  const handleUpdateActiveView = useCallback(() => {
    if (!activeView) return;
    if (saveGraphView(effectiveGraphViews, activeView.name, currentViewState, activeView.id).id === null) {
      setViewTooLarge(true);
      return;
    }
    setViewTooLarge(false);
    updateGraphViews((prev) => saveGraphView(prev, activeView.name, currentViewState, activeView.id).views);
    setViewsOpen(false);
    setToast({ message: t('notes:graph.viewUpdatedToast', { name: activeView.name }) });
  }, [activeView, effectiveGraphViews, currentViewState, updateGraphViews, setToast, t]);

  const handleDeleteView = useCallback(
    (view: SavedGraphView) => {
      updateGraphViews((prev) => deleteGraphView(prev, view.id));
      if (renamingViewId === view.id) setRenamingViewId(null);
      if (activeViewId === view.id) {
        setActiveViewId(null);
        writeSavedActiveViewId(null);
      }
      setToast({ message: t('notes:graph.viewDeletedToast', { name: view.name }) });
    },
    [activeViewId, renamingViewId, updateGraphViews, setToast, t],
  );

  const handleCommitRenameView = useCallback(
    (view: SavedGraphView) => {
      const trimmed = renameDraft.trim().slice(0, GRAPH_VIEW_NAME_MAX);
      if (trimmed && trimmed !== view.name && saveGraphView(effectiveGraphViews, trimmed, view.state, view.id).id === null) {
        setViewTooLarge(true);
        return;
      }
      setViewTooLarge(false);
      setRenamingViewId(null);
      if (!trimmed || trimmed === view.name) return;
      updateGraphViews((prev) => saveGraphView(prev, trimmed, view.state, view.id).views);
      setToast({ message: t('notes:graph.viewRenamedToast', { name: trimmed }) });
    },
    [renameDraft, effectiveGraphViews, updateGraphViews, setToast, t],
  );

  return {
    savedViewsList,
    viewsOpen,
    setViewsOpen,
    viewsAnchorRef,
    newViewName,
    setNewViewName,
    renamingViewId,
    setRenamingViewId,
    renameDraft,
    setRenameDraft,
    viewTooLarge,
    setViewTooLarge,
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
    showSuggested,
    setShowSuggested,
    showArrows,
    setShowArrows,
    showAllLabels,
    setShowAllLabels,
    collapseFolders,
    setCollapseFolders,
    expandedFolderIds,
    setExpandedFolderIds,
    focusNodeId,
    setFocusNodeId,
    focusDepth,
    setFocusDepth,
    repelStrength,
    setRepelStrength,
    layoutLocked,
    savedPositions,
    setSavedPositions,
    layoutEpoch,
    setLayoutEpoch,
    controlsOpen,
    setControlsOpen,
    controlsAnchorRef,
    toggleLayoutLocked,
    activeView,
    isViewModified,
    hasNonDefaultFilters,
    canCreateView,
    handleApplySavedView,
    handleResetFilters,
    handleSaveNewView,
    handleUpdateActiveView,
    handleDeleteView,
    handleCommitRenameView,
  };
}

export type GraphViewsState = ReturnType<typeof useGraphViewsState>;
