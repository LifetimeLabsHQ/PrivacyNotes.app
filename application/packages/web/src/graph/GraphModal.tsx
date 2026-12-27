import { useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Compass, Graph, MapPin, Pause, Play } from '../icons';
import {
  Button,
  ContextMenu,
  IconUpgrade,
  ListSearchInput,
  ProTip,
  SettingsTabStrip,
  settingsTabClass,
  useContextMenu,
} from '../ui';
import { DockableWindow } from '../ui/DockableWindow';
import { proUnlocked } from '../demo';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import { activeLocale } from '../i18n';
import { formatDay, toLocalIso, useDateFormatKey, useMeasurementUnits } from '../intlFormat';
import { folderColor } from '../itemStyles';
import { CheckInUnitsContext } from '../checkIn';
import { deriveDisplayTitle } from '../notesViewUtils';
import { meaningHits } from '../onDeviceAi';
import { loadPlaces } from '../placeSearch';
import { areTrackersVisibleInView, folderSpaces, foldersIn, inSpace, type SpaceView } from '../spaces';
import { useSpaces } from '../SpacesContext';
import { SpaceMenu } from '../SpaceSwitch';
import { useTheme } from '../theme';
import { useIsTouchDevice } from '../useIsMobile';
import type { GraphCanvasHandle } from './GraphCanvas';
import {
  buildExploreInbox,
  buildGraphSnapshot,
  clearSavedGraphLayout,
  computeGraphSuggestions,
  isEligibleGraphItem,
  isSyntheticGraphId,
  parseGraphSelectionId,
  resolveMissingTarget,
  resolvePlacedItems,
  writeSavedGraphLayout,
  type GraphFilters,
  type PlacedItem,
  type SavedGraphLayout,
} from './graphModel';
import type { FocusPinRequest, GraphLens, GraphModalProps, GraphToast, PlacesLoadState } from './modal/types';
import {
  readSavedLens,
  readSavedPlacesPanelOpen,
  writeSavedLens,
  writeSavedPlacesPanelOpen,
} from './modal/storage';
import {
  buildColorByOptions,
  buildDepthOptions,
  buildKindColorLegend,
  collectReplayTimestamps,
  computeGraphStats,
  computeSelectedConnections,
  countAtOrBefore,
  filterExploreInbox,
  filterLinkPickerCandidates,
  formatAreaTrackSummary,
  INBOX_INITIAL_ROWS,
  REPLAY_DURATION_MS,
  REPLAY_GRAPH_MIN_MS,
  snapReplayCutoff,
  TOAST_MS,
  toCanvasEdges,
  toCanvasNodes,
  toMapItems,
} from './modal/derived';
import { resolveSpaceForNote, runDismissSuggestion, runLinkNotes, runUnlinkNotes } from './modal/graphActions';
import { useGraphViewsState } from './modal/useGraphViewsState';
import { renderGraphLinkPicker, renderGraphToastPortal } from './modal/parts';
import { buildNodeContextMenuItems } from './modal/nodeContextMenu';
import { renderGraphInspector } from './modal/inspector';
import { renderGraphLens } from './modal/graphLens';
import { renderPlacesLens } from './modal/placesLens';
import { renderInboxLens } from './modal/inboxLens';
import { GRAPH_DOCK_PREFIX } from '../ui/dockFront';


export type { GraphLens, GraphModalProps } from './modal/types';
export { GRAPH_ACTIVE_VIEW_STORAGE_KEY, GRAPH_LENS_STORAGE_KEY, GRAPH_LOCK_STORAGE_KEY, GRAPH_PLACES_PANEL_STORAGE_KEY } from './modal/storage';
export { resolveColorBy } from './modal/derived';

export function GraphModal({
  notes,
  linkIndex,
  isNoteLocked,
  itemStyles,
  folders,
  relatedIndexVersion,
  linkSuggestions,
  dismissedSuggestions,
  graphViews,
  onGraphViewsChange,
  initialLens,
  initialFocusId = null,
  initialRequestTick = 0,
  spacesEnabled = false,
  activeSpace = 'all',
  isPro = true,
  canNewTab = false,
  canSideBySide,
  onOpenPlacesUpgrade,
  onAddTag,
  onOpenNote,
  onLinkNotes,
  onUnlinkNotes,
  onCreateMissingNote,
  onDismissSuggestion,
  onUndismissSuggestion,
  onSetItemLocation,
  onClose,
}: GraphModalProps) {
  const { t } = useTranslation(['notes', 'common', 'shell', 'media', 'stats', 'auth']);
  const units = useMeasurementUnits();
  const checkInUnits = useContext(CheckInUnitsContext);
  const { theme } = useTheme();
  const dark = theme !== 'light';
  const dateFormatKey = useDateFormatKey();
  const locale = activeLocale();
  const isTouch = useIsTouchDevice();
  const placesUnlocked = proUnlocked(isPro);
  const { liveIds, liveSpaces, spaceSlots } = useSpaces();

  const canvasRef = useRef<GraphCanvasHandle | null>(null);
  const focusPinNonceRef = useRef(1);
  const spaceOfFolder = useMemo(
    () => folderSpaces(folders, itemStyles, liveIds),
    [folders, itemStyles, liveIds],
  );
  const [spaceFilter, setSpaceFilter] = useState<SpaceView>(() => {
    if (!spacesEnabled) return 'all';
    if (initialFocusId) {
      const targetSpace = resolveSpaceForNote(initialFocusId, activeSpace, notes, spaceOfFolder);
      if (targetSpace) return targetSpace;
    }
    return activeSpace;
  });
  const effectiveSpace: SpaceView = spacesEnabled ? spaceFilter : 'all';
  const graphTrackersVisible = areTrackersVisibleInView(spaceSlots, effectiveSpace, spacesEnabled);

  // Keep spaceFilter in sync when the app's open space or Spaces setting changes (e.g. while docked).
  const prevSpacePropsRef = useRef({ spacesEnabled, activeSpace });
  useEffect(() => {
    const prev = prevSpacePropsRef.current;
    prevSpacePropsRef.current = { spacesEnabled, activeSpace };
    if (prev.spacesEnabled !== spacesEnabled || prev.activeSpace !== activeSpace) {
      setSpaceFilter(spacesEnabled ? activeSpace : 'all');
    }
  }, [spacesEnabled, activeSpace]);

  useEffect(() => {
    if (spaceFilter !== 'all' && !liveIds.has(spaceFilter)) setSpaceFilter('all');
  }, [spaceFilter, liveIds]);

  const [lens, setLensState] = useState<GraphLens>(() => {
    const start = initialLens ?? readSavedLens();
    return start === 'places' && !placesUnlocked ? 'graph' : start;
  });

  const nodeCtx = useContextMenu();
  const [linkPickerSourceId, setLinkPickerSourceId] = useState<string | null>(null);
  const [linkPickerQuery, setLinkPickerQuery] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedId, setSelectedId] = useState<string | null>(initialFocusId ?? null);
  const [focusPinRequest, setFocusPinRequest] = useState<FocusPinRequest | null>(
    initialFocusId ? { id: initialFocusId, nonce: 1 } : null,
  );
  const [pendingCanvasFocusId, setPendingCanvasFocusId] = useState<string | null>(initialFocusId ?? null);

  const requestFocusPin = useCallback((id: string | null) => {
    if (!id) {
      setFocusPinRequest(null);
      return;
    }
    focusPinNonceRef.current += 1;
    setFocusPinRequest({ id, nonce: focusPinNonceRef.current });
  }, []);

  const setLens = useCallback((next: GraphLens) => {
    if (next === 'places' && !placesUnlocked) {
      onOpenPlacesUpgrade?.();
      return;
    }
    setCoLocatedIds(null);
    setEditingPlaceForId(null);
    if (next === 'places') {
      setSelectedId((prev) => (prev && isSyntheticGraphId(prev) ? null : prev));
    }
    setLensState(next);
    writeSavedLens(next);
  }, [placesUnlocked, onOpenPlacesUpgrade]);

  // Sync lens & focus whenever caller explicitly opens or re-targets while mounted (e.g. docked).
  const lastRequestTickRef = useRef(initialRequestTick);
  const mountedWithLensRef = useRef(false);
  useEffect(() => {
    if (mountedWithLensRef.current) return;
    mountedWithLensRef.current = true;
    if (initialLens) {
      writeSavedLens(initialLens === 'places' && !placesUnlocked ? 'graph' : initialLens);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- record explicit initialLens once on mount.
  }, []);
  useEffect(() => {
    const tickChanged = initialRequestTick !== lastRequestTickRef.current;
    lastRequestTickRef.current = initialRequestTick;
    if (tickChanged && initialLens) {
      const targetLens = initialLens === 'places' && !placesUnlocked ? 'graph' : initialLens;
      setLensState(targetLens);
      writeSavedLens(targetLens);
      setCoLocatedIds(null);
      setEditingPlaceForId(null);
    }
    if (initialFocusId && (tickChanged || initialFocusId !== selectedId)) {
      if (spacesEnabled) {
        const targetSpace = resolveSpaceForNote(initialFocusId, spaceFilter, notes, spaceOfFolder);
        if (targetSpace) setSpaceFilter(targetSpace);
      }
      setSelectedId(initialFocusId);
      requestFocusPin(initialFocusId);
      if (initialLens !== 'places') setPendingCanvasFocusId(initialFocusId);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only respond to external open/re-target signals.
  }, [initialLens, initialFocusId, initialRequestTick, placesUnlocked, requestFocusPin]);

  // Brief feedback toast for link / copy / dismiss actions, with optional Undo.
  const [toast, setToast] = useState<GraphToast | null>(null);

  const views = useGraphViewsState({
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
  });
  const {
    colorBy,
    showNotes,
    showJournals,
    showCheckIns,
    showMissing,
    showOrphans,
    setShowOrphans,
    showSuggested,
    collapseFolders,
    expandedFolderIds,
    setExpandedFolderIds,
    focusNodeId,
    setFocusNodeId,
    focusDepth,
    setFocusDepth,
    savedPositions,
    setSavedPositions,
    setLayoutEpoch,
  } = views;

  // Chronological replay state
  const [replayOpen, setReplayOpen] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayCutoffMs, setReplayCutoffMs] = useState<number | null>(null);
  const [replayLayoutSnapshot, setReplayLayoutSnapshot] = useState<SavedGraphLayout | null>(null);
  const replaySliderRef = useRef<HTMLInputElement | null>(null);
  const replayDateElRef = useRef<HTMLSpanElement | null>(null);
  const replayLiveMsRef = useRef<number | null>(null);

  // Places lens state
  const [placesState, setPlacesState] = useState<PlacesLoadState>({ locale, status: 'idle', rows: null });
  const [placesRetryTick, setPlacesRetryTick] = useState(0);
  const [placesNotes, setPlacesNotes] = useState(true);
  const [placesJournals, setPlacesJournals] = useState(true);
  const [placesTasks, setPlacesTasks] = useState(true);
  const [placesFiles, setPlacesFiles] = useState(true);
  const [placesContacts, setPlacesContacts] = useState(true);
  const [placesTracks, setPlacesTracks] = useState(true);
  const [placesPanelOpen, setPlacesPanelOpen] = useState<boolean>(() => readSavedPlacesPanelOpen());
  const togglePlacesPanel = useCallback(() => {
    setPlacesPanelOpen((prev) => {
      const next = !prev;
      writeSavedPlacesPanelOpen(next);
      return next;
    });
  }, []);
  const [visibleMapIds, setVisibleMapIds] = useState<Set<string> | null>(null);
  const [coLocatedIds, setCoLocatedIds] = useState<Set<string> | null>(null);
  const [notOnMapOpen, setNotOnMapOpen] = useState(false);
  const [editingPlaceForId, setEditingPlaceForId] = useState<string | null>(null);

  // Explore list pagination state
  const [orphanLimit, setOrphanLimit] = useState(INBOX_INITIAL_ROWS);
  const [missingLimit, setMissingLimit] = useState(INBOX_INITIAL_ROWS);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), toast.undo ? 6000 : TOAST_MS);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Load offline place list when Places lens opens (reloads on locale change or manual retry).
  useEffect(() => {
    if (lens !== 'places') return;
    if (placesState.locale === locale && placesState.status === 'ready') return;
    let live = true;
    setPlacesState({ locale, status: 'loading', rows: null });
    loadPlaces(locale).then(
      (rows) => {
        if (live) setPlacesState({ locale, status: 'ready', rows });
      },
      () => {
        if (live) setPlacesState({ locale, status: 'error', rows: null });
      },
    );
    return () => {
      live = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- triggers on lens, locale, or retry tick.
  }, [lens, locale, placesRetryTick]);

  const placeRows = placesState.locale === locale && placesState.status === 'ready' ? placesState.rows : null;

  const scopedNotes = useMemo(
    () => (effectiveSpace === 'all' ? notes : notes.filter((n) => inSpace(n, effectiveSpace, spaceOfFolder))),
    [notes, effectiveSpace, spaceOfFolder],
  );
  const scopedFolders = useMemo(
    () => (effectiveSpace === 'all' ? folders : foldersIn(folders as FolderDef[], spaceOfFolder, effectiveSpace)),
    [folders, effectiveSpace, spaceOfFolder],
  );
  const hasItemsInOtherSpace = useMemo(() => {
    if (effectiveSpace === 'all') return false;
    return notes.some((n) => isEligibleGraphItem(n, isNoteLocked) && !inSpace(n, effectiveSpace, spaceOfFolder));
  }, [effectiveSpace, notes, isNoteLocked, spaceOfFolder]);

  const handleSpaceFilterChange = useCallback(
    (next: SpaceView) => {
      setSpaceFilter(next);
      setCoLocatedIds(null);
      setEditingPlaceForId(null);
      if (focusNodeId && next !== 'all') {
        const parsed = parseGraphSelectionId(focusNodeId);
        if (parsed.kind === 'note') {
          const target = notes.find((n) => n.id === parsed.noteId);
          if (!target || !inSpace(target, next, spaceOfFolder)) setFocusNodeId(null);
        } else if (parsed.kind === 'folder') {
          if ((spaceOfFolder.get(parsed.folderId) ?? 'personal') !== next) setFocusNodeId(null);
        }
      }
    },
    [focusNodeId, notes, spaceOfFolder, setFocusNodeId],
  );

  const notesById = useMemo(() => new Map(scopedNotes.map((n) => [n.id, n])), [scopedNotes]);
  const foldersById = useMemo(() => new Map(scopedFolders.map((f) => [f.id, f])), [scopedFolders]);

  const folderLabels = useMemo(() => {
    const map = new Map<string, { label: string; colorKey: string | null }>();
    for (const f of scopedFolders) {
      map.set(f.id, { label: f.name, colorKey: folderColor(f.id, itemStyles) });
    }
    return map;
  }, [scopedFolders, itemStyles]);

  const suggestedEdges = useMemo(() => {
    if (!linkSuggestions) return [];
    return computeGraphSuggestions(
      scopedNotes,
      linkIndex,
      isNoteLocked,
      dismissedSuggestions,
      (n, skip, limit) => meaningHits(n, skip, limit),
    );
    // relatedIndexVersion triggers recomputation after the in-memory index finishes building.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedNotes, linkIndex, isNoteLocked, dismissedSuggestions, linkSuggestions, relatedIndexVersion]);

  const keepCheckInId = initialFocusId && selectedId === initialFocusId ? initialFocusId : null;

  const replayTimestamps = useMemo(
    () =>
      collectReplayTimestamps(
        scopedNotes,
        linkIndex,
        isNoteLocked,
        showNotes,
        showJournals,
        showCheckIns,
        focusNodeId,
        keepCheckInId,
      ),
    [scopedNotes, linkIndex, isNoteLocked, showNotes, showJournals, showCheckIns, focusNodeId, keepCheckInId],
  );

  // Snap the snapshot cutoff to the latest matching note timestamp so playback frames
  // between note creation dates skip rebuilding the graph snapshot and lookup tables.
  const graphCutoffMs = useMemo(
    () => snapReplayCutoff(replayOpen, replayCutoffMs, replayTimestamps),
    [replayOpen, replayCutoffMs, replayTimestamps],
  );

  const filters = useMemo<GraphFilters>(
    () => ({
      searchQuery: lens === 'graph' ? deferredSearchQuery : '',
      colorBy,
      showNotes,
      showJournals,
      showCheckIns,
      keepCheckInId,
      showMissing,
      showOrphans,
      showSuggested: linkSuggestions && showSuggested,
      collapseFolders,
      expandedFolderIds,
      focusNodeId,
      focusDepth,
      maxCreatedAt: graphCutoffMs,
    }),
    [
      lens,
      deferredSearchQuery,
      colorBy,
      showNotes,
      showJournals,
      showCheckIns,
      keepCheckInId,
      showMissing,
      showOrphans,
      linkSuggestions,
      showSuggested,
      collapseFolders,
      expandedFolderIds,
      focusNodeId,
      focusDepth,
      graphCutoffMs,
    ],
  );

  // Only persist settled layout coordinates when the full unfiltered graph is visible,
  // so filtered/replay/collapsed views never wipe saved or pinned positions of hidden notes.
  const canPersistFullLayout =
    lens === 'graph' &&
    !replayOpen &&
    !collapseFolders &&
    !focusNodeId &&
    !deferredSearchQuery.trim() &&
    showNotes &&
    showJournals &&
    showOrphans &&
    showMissing;
  const canPersistFullLayoutRef = useRef(canPersistFullLayout);
  canPersistFullLayoutRef.current = canPersistFullLayout;

  const snapshot = useMemo(
    () =>
      buildGraphSnapshot({
        notes: scopedNotes,
        linkIndex,
        isNoteLocked,
        itemStyles,
        folders: scopedFolders,
        suggestedEdges,
        filters,
      }),
    [scopedNotes, linkIndex, isNoteLocked, itemStyles, scopedFolders, suggestedEdges, filters],
  );

  const timeRange = snapshot.timeRange;
  const hasTimeline = Boolean(timeRange && timeRange.min < timeRange.max);

  // Focus a requested node on the Graph canvas after lens/filters settle.
  useEffect(() => {
    if (lens !== 'graph' || !pendingCanvasFocusId) return;
    if (!snapshot.nodes.some((n) => n.id === pendingCanvasFocusId)) return;
    const frame = requestAnimationFrame(() => {
      canvasRef.current?.focusNode(pendingCanvasFocusId, true);
      setPendingCanvasFocusId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [lens, pendingCanvasFocusId, snapshot.nodes]);

  const replayTimestampsRef = useRef(replayTimestamps);
  replayTimestampsRef.current = replayTimestamps;
  const replayFormatDateRef = useRef((ms: number) =>
    t('notes:graph.upToDate', { date: formatDay(toLocalIso(new Date(ms)), 'date') }),
  );
  replayFormatDateRef.current = (ms: number) => {
    void dateFormatKey;
    return t('notes:graph.upToDate', { date: formatDay(toLocalIso(new Date(ms)), 'date') });
  };

  // Smooth chronological replay over ~6 seconds: advance the slider and date label at
  // native refresh rate without React churn, committing graph snapshot updates only when
  // the cutoff crosses a note creation timestamp (and anchoring on the rAF clock so frame 1
  // never dips below timeRange.min).
  useEffect(() => {
    if (!replayOpen || !replayPlaying || !timeRange || timeRange.min >= timeRange.max) return;
    const span = timeRange.max - timeRange.min;
    const restarting = replayCutoffMs === null || replayCutoffMs >= timeRange.max;
    const startCutoff = restarting ? timeRange.min : replayCutoffMs;
    const startOffsetFraction = Math.max(0, Math.min(1, (startCutoff - timeRange.min) / span));
    let startTime: number | null = null;
    let raf = 0;
    let lastGraphCommit = -Infinity;
    let lastDayIso = '';
    let lastCommittedCount = restarting
      ? -1
      : countAtOrBefore(replayTimestampsRef.current, startCutoff);

    const tick = (now: number) => {
      if (startTime === null) {
        startTime = now - startOffsetFraction * REPLAY_DURATION_MS;
      }
      const progress = Math.max(0, Math.min(1, (now - startTime) / REPLAY_DURATION_MS));
      const nextMs = Math.max(
        timeRange.min,
        Math.min(timeRange.max, Math.round(timeRange.min + span * progress)),
      );
      replayLiveMsRef.current = nextMs;

      const slider = replaySliderRef.current;
      if (slider) slider.value = String(nextMs);

      const dayIso = toLocalIso(new Date(nextMs));
      if (dayIso !== lastDayIso) {
        lastDayIso = dayIso;
        const dateEl = replayDateElRef.current;
        if (dateEl) dateEl.textContent = replayFormatDateRef.current(nextMs);
      }

      const nextCount = countAtOrBefore(replayTimestampsRef.current, nextMs);
      if (
        progress >= 1 ||
        (nextCount !== lastCommittedCount && now - lastGraphCommit >= REPLAY_GRAPH_MIN_MS)
      ) {
        lastCommittedCount = nextCount;
        lastGraphCommit = now;
        setReplayCutoffMs(nextMs);
      }

      if (progress < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setReplayPlaying(false);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // Only restart the animation loop when playback toggles or range bounds change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayOpen, replayPlaying, timeRange?.min, timeRange?.max]);

  const canvasNodes = useMemo(() => toCanvasNodes(snapshot.nodes, colorBy), [snapshot.nodes, colorBy]);
  const canvasEdges = useMemo(() => toCanvasEdges(snapshot.edges, t), [snapshot.edges, t]);

  const searchMatchIds = useMemo<ReadonlySet<string> | null>(() => {
    if (lens !== 'graph' || !deferredSearchQuery.trim()) return null;
    return new Set(snapshot.nodes.map((n) => n.id));
  }, [lens, deferredSearchQuery, snapshot.nodes]);

  // Places resolution (also used to show a place chip on matched contacts in Graph inspector)
  const placesResult = useMemo(
    () =>
      resolvePlacedItems(scopedNotes, isNoteLocked, itemStyles, placeRows, {
        showNotes: lens === 'places' ? placesNotes : true,
        showJournals: lens === 'places' ? placesJournals : true,
        showTasks: lens === 'places' ? placesTasks : true,
        showFiles: lens === 'places' ? placesFiles : true,
        showContacts: lens === 'places' ? placesContacts : true,
        showTracks: lens === 'places' ? placesTracks : true,
        searchQuery: lens === 'places' ? deferredSearchQuery : '',
      }),
    [scopedNotes, isNoteLocked, itemStyles, placeRows, lens, placesNotes, placesJournals, placesTasks, placesFiles, placesContacts, placesTracks, deferredSearchQuery],
  );

  const placedById = useMemo(
    () => new Map<string, PlacedItem>(placesResult.placed.map((p) => [p.id, p])),
    [placesResult.placed],
  );

  // Clear stale selection in Places when the active item is not a placed pin (e.g. filtered out or unplaced note from Graph).
  useEffect(() => {
    if (lens !== 'places' || !selectedId) return;
    if (editingPlaceForId === selectedId) return;
    if (placesState.locale !== locale || placesState.status === 'idle' || placesState.status === 'loading') return;
    if (!placedById.has(selectedId)) {
      if (placesResult.unplacedContacts.some((c) => c.id === selectedId)) {
        setNotOnMapOpen(true);
      }
      setSelectedId(null);
    }
  }, [lens, selectedId, editingPlaceForId, placesState.locale, placesState.status, locale, placedById, placesResult.unplacedContacts]);

  // Clear co-located filter whenever Places search, space, or filter toggles change.
  useEffect(() => {
    if (lens === 'places') setCoLocatedIds(null);
  }, [lens, effectiveSpace, deferredSearchQuery, placesNotes, placesJournals, placesTasks, placesFiles, placesContacts, placesTracks]);

  const mapItems = useMemo(() => toMapItems(placesResult.placed), [placesResult.placed]);

  const areaItems = useMemo(() => {
    const activeSet = coLocatedIds ?? visibleMapIds;
    if (!activeSet) return placesResult.placed;
    return placesResult.placed.filter((item) => activeSet.has(item.id));
  }, [placesResult.placed, coLocatedIds, visibleMapIds]);

  const areaTrackSummary = useMemo(() => formatAreaTrackSummary(areaItems, units), [areaItems, units]);

  // Explore inbox lists (computed only when the Explore lens is open so Graph filter/replay ticks stay single-pass)
  const exploreInbox = useMemo(
    () =>
      lens === 'inbox'
        ? buildExploreInbox({
            notes: scopedNotes,
            linkIndex,
            isNoteLocked,
            itemStyles,
            suggestedEdges,
          })
        : null,
    [lens, scopedNotes, linkIndex, isNoteLocked, itemStyles, suggestedEdges],
  );

  const filteredInbox = useMemo(
    () => filterExploreInbox(exploreInbox, deferredSearchQuery, t),
    [exploreInbox, deferredSearchQuery, t],
  );

  useEffect(() => {
    setOrphanLimit(INBOX_INITIAL_ROWS);
    setMissingLimit(INBOX_INITIAL_ROWS);
  }, [deferredSearchQuery, lens]);

  const handleUnlinkNotes = useCallback(
    (sourceId: string, targetId: string, allowUndo = true) =>
      runUnlinkNotes({
        sourceId,
        targetId,
        allowUndo,
        onUnlinkNotes,
        notesById,
        isNoteLocked,
        setToast,
        t,
      }),
    [onUnlinkNotes, notesById, isNoteLocked, t],
  );

  const handleLinkNotes = useCallback(
    (sourceId: string, targetId: string, suggested = false) =>
      runLinkNotes({
        sourceId,
        targetId,
        suggested,
        onLinkNotes,
        onUnlinkNotes,
        handleUnlinkNotes,
        notesById,
        isNoteLocked,
        setToast,
        t,
      }),
    [onLinkNotes, onUnlinkNotes, handleUnlinkNotes, notesById, isNoteLocked, t],
  );

  const handleDismissSuggestion = useCallback(
    (sourceId: string, targetId: string) =>
      runDismissSuggestion({
        sourceId,
        targetId,
        onDismissSuggestion,
        onUndismissSuggestion,
        notesById,
        isNoteLocked,
        setToast,
        t,
      }),
    [onDismissSuggestion, onUndismissSuggestion, notesById, isNoteLocked, t],
  );

  const handleResetLayout = useCallback(() => {
    clearSavedGraphLayout();
    setSavedPositions({});
    setReplayLayoutSnapshot(null);
    setLayoutEpoch((e) => e + 1);
  }, [setSavedPositions, setLayoutEpoch]);

  const effectiveSavedPositions = useMemo(
    () => (replayOpen && replayLayoutSnapshot ? { ...savedPositions, ...replayLayoutSnapshot } : savedPositions),
    [replayOpen, replayLayoutSnapshot, savedPositions],
  );

  const handlePositionsSettled = useCallback((positions: Map<string, { x: number; y: number; pinned: boolean }>) => {
    if (!canPersistFullLayoutRef.current) return;
    setSavedPositions((prev) => {
      const merged: SavedGraphLayout = { ...prev };
      for (const [id, pos] of positions) {
        merged[id] = { x: Math.round(pos.x), y: Math.round(pos.y), pinned: Boolean(pos.pinned) };
      }
      writeSavedGraphLayout(merged);
      return merged;
    });
  }, [setSavedPositions]);

  const handleTogglePinNode = useCallback((id: string, pinned: boolean) => {
    const live = canvasRef.current?.getNodePosition(id);
    setSavedPositions((prev) => {
      const existing = live ?? prev[id] ?? { x: 0, y: 0, pinned: false };
      const next: SavedGraphLayout = { ...prev, [id]: { x: existing.x, y: existing.y, pinned } };
      writeSavedGraphLayout(next);
      return next;
    });
  }, [setSavedPositions]);

  const handleUnpinNode = useCallback((id: string) => handleTogglePinNode(id, false), [handleTogglePinNode]);

  const jumpToPlace = useCallback(
    (id: string) => {
      if (!placesUnlocked) {
        onOpenPlacesUpgrade?.();
        return;
      }
      setCoLocatedIds(null);
      setSelectedId(id);
      requestFocusPin(id);
      setEditingPlaceForId(null);
      setLens('places');
    },
    [placesUnlocked, onOpenPlacesUpgrade, requestFocusPin, setLens],
  );

  const focusGraphNode = useCallback(
    (id: string, depth: 1 | 2 = 2) => {
      setFocusNodeId(id);
      setFocusDepth(depth);
      setSelectedId(id);
      setPendingCanvasFocusId(id);
      setLens('graph');
    },
    [setFocusNodeId, setFocusDepth, setLens],
  );

  const jumpToGraphNode = useCallback(
    (id: string, ensureOrphans = false) => {
      if (ensureOrphans) setShowOrphans(true);
      setFocusNodeId(null);
      setSelectedId(id);
      setPendingCanvasFocusId(id);
      setLens('graph');
    },
    [setShowOrphans, setFocusNodeId, setLens],
  );

  const handleEscape = useCallback(() => {
    if (editingPlaceForId) {
      setEditingPlaceForId(null);
      return;
    }
    if (searchQuery.trim()) {
      setSearchQuery('');
      return;
    }
    if (selectedId) {
      setSelectedId(null);
      return;
    }
    onClose();
  }, [editingPlaceForId, searchQuery, selectedId, onClose]);

  const graphStats = useMemo(
    () => computeGraphStats(snapshot.nodes, snapshot.edges),
    [snapshot.nodes, snapshot.edges],
  );

  const parsedSelection = useMemo(
    () => (selectedId ? parseGraphSelectionId(selectedId) : null),
    [selectedId],
  );

  // Selected entity resolution for shared Inspector card
  const selectedGraphNode = useMemo(
    () => (selectedId ? snapshot.nodes.find((n) => n.id === selectedId) ?? null : null),
    [snapshot.nodes, selectedId],
  );

  const selectedMissing = useMemo(
    () =>
      parsedSelection?.kind === 'missing'
        ? resolveMissingTarget(parsedSelection.key, scopedNotes, linkIndex, isNoteLocked)
        : null,
    [parsedSelection, scopedNotes, linkIndex, isNoteLocked],
  );

  const selectedRealNote = useMemo(() => {
    if (parsedSelection?.kind !== 'note') return null;
    const note = notesById.get(parsedSelection.noteId);
    if (!note || !isEligibleGraphItem(note, isNoteLocked)) return null;
    return note;
  }, [parsedSelection, notesById, isNoteLocked]);

  const selectedConnections = useMemo(
    () => computeSelectedConnections(selectedRealNote, linkIndex, notesById, isNoteLocked, suggestedEdges, t),
    [selectedRealNote, linkIndex, notesById, isNoteLocked, suggestedEdges, t],
  );

  const focusNodeTitle = useMemo(() => {
    if (!focusNodeId) return '';
    const n = notesById.get(focusNodeId);
    if (n && isEligibleGraphItem(n, isNoteLocked)) return deriveDisplayTitle(n, false);
    const g = snapshot.nodes.find((node) => node.id === focusNodeId);
    return g?.title ?? '';
  }, [focusNodeId, notesById, isNoteLocked, snapshot.nodes]);

  const effectiveReplayMs = timeRange ? (replayCutoffMs ?? timeRange.max) : null;
  const replayDateLabel = useMemo(() => {
    if (effectiveReplayMs === null) return '';
    // Referencing dateFormatKey ensures the formatted label updates if date preferences change.
    void dateFormatKey;
    return formatDay(toLocalIso(new Date(effectiveReplayMs)), 'date');
  }, [effectiveReplayMs, dateFormatKey]);

  const spaceOptions = useMemo(
    () => [
      { value: 'all' as SpaceView, label: t('shell:spaces.allSpaces') },
      ...liveSpaces.map((s) => ({ value: s.id as SpaceView, label: s.name })),
    ],
    [liveSpaces, t],
  );

  const colorByOptions = useMemo(() => buildColorByOptions(t), [t]);
  const kindColorLegend = useMemo(() => buildKindColorLegend(t), [t]);
  const depthOptions = useMemo(() => buildDepthOptions(t), [t]);

  const renderInspector = (placement: 'overlay' | 'inline', compact: boolean, docked: boolean) =>
    renderGraphInspector(placement, compact, docked, {
      parsedSelection,
      lens,
      isPro,
      units,
      checkInUnits,
      trackersVisible: graphTrackersVisible,
      selectedMissing,
      selectedGraphNode,
      selectedRealNote,
      selectedConnections,
      notesById,
      foldersById,
      placedById,
      isNoteLocked,
      focusNodeId,
      savedPositions,
      editingPlaceForId,
      setSelectedId,
      setEditingPlaceForId,
      setExpandedFolderIds,
      setFocusNodeId,
      setFocusDepth,
      requestFocusPin,
      jumpToPlace,
      handleUnpinNode,
      handleLinkNotes,
      handleDismissSuggestion,
      onOpenNote,
      onCreateMissingNote,
      onSetItemLocation,
      t,
    });

  return (
    <DockableWindow
      storagePrefix={GRAPH_DOCK_PREFIX}
      title={t('notes:graph.workspaceTitle')}
      headerExtra={
        spacesEnabled ? (
          <SpaceMenu active={spaceFilter} onChange={handleSpaceFilterChange} locked={!isPro} footer={false} compact />
        ) : undefined
      }
      onClose={onClose}
      onEscape={handleEscape}
      noAppMenu
      normalClassName="h-[min(90vh,56rem)] max-w-6xl"
    >
      {({ docked, isMobile }) => {
        const compact = isMobile || docked;
        const openNote = (noteId: string, opts?: { newTab?: boolean; sideBySide?: boolean }) => {
          if (docked) onOpenNote(noteId, { ...opts, keepOpen: true });
          else if (opts) onOpenNote(noteId, opts);
          else onOpenNote(noteId);
        };
        const openNodeContextMenu = (nodeId: string, clientX: number, clientY: number) => {
          const synth = { clientX, clientY, preventDefault() {}, stopPropagation() {} };
          const items = buildNodeContextMenuItems({
            nodeId,
            docked,
            scopedNotes,
            notesById,
            foldersById,
            linkIndex,
            isNoteLocked,
            focusNodeId,
            savedPositions,
            placedById,
            isPro,
            canNewTab,
            canSideBySide,
            onAddTag,
            onUnlinkNotes,
            onCreateMissingNote,
            openNote,
            setExpandedFolderIds,
            setFocusNodeId,
            setFocusDepth,
            setLinkPickerQuery,
            setLinkPickerSourceId,
            handleTogglePinNode,
            handleUnlinkNotes,
            jumpToPlace,
            setToast,
            t,
          });
          if (items) nodeCtx.open(synth, items);
        };

        const toggleReplayPlaying = () => {
          if (!timeRange) return;
          if (replayPlaying) {
            if (replayLiveMsRef.current !== null) setReplayCutoffMs(replayLiveMsRef.current);
            setReplayPlaying(false);
          } else {
            if (replayCutoffMs === null || replayCutoffMs >= timeRange.max) {
              const liveLayout = canvasRef.current?.exportPositions();
              if (liveLayout && Object.keys(liveLayout).length > 0) {
                setReplayLayoutSnapshot((prev) => (prev ? { ...prev, ...liveLayout } : liveLayout));
              }
            }
            setReplayPlaying(true);
          }
        };

        const handleReplayScrub = (next: number) => {
          replayLiveMsRef.current = next;
          setReplayPlaying(false);
          setReplayCutoffMs(next);
        };

        const replayPlayButton = (
          <Button
            variant={replayPlaying ? 'secondary' : 'primary'}
            icon={replayPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            className="min-w-[5.75rem] shrink-0 justify-center"
            onClick={toggleReplayPlaying}
          >
            {replayPlaying ? t('media:attachment.pause') : t('media:attachment.play')}
          </Button>
        );

        const toggleReplay = () => {
          if (replayOpen) {
            replayLiveMsRef.current = null;
            setReplayOpen(false);
            setReplayPlaying(false);
            setReplayCutoffMs(null);
            setReplayLayoutSnapshot(null);
          } else {
            const liveLayout = canvasRef.current?.exportPositions();
            if (liveLayout && Object.keys(liveLayout).length > 0) {
              setReplayLayoutSnapshot(liveLayout);
            }
            setReplayOpen(true);
            if (timeRange) {
              replayLiveMsRef.current = timeRange.max;
              setReplayCutoffMs(timeRange.max);
            }
          }
        };

        const linkPickerSource: LocalNote | null = linkPickerSourceId ? notesById.get(linkPickerSourceId) ?? null : null;
        const linkPickerCandidates = filterLinkPickerCandidates(
          linkPickerSource,
          linkIndex,
          linkPickerQuery,
          scopedNotes,
          isNoteLocked,
        );

        const searchField = (
          <div className={compact ? 'w-full' : 'min-w-[11rem] max-w-xs flex-1'}>
            <ListSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder={
                lens === 'places'
                  ? t('notes:graph.searchPlacesPlaceholder')
                  : t('notes:graph.searchGraphPlaceholder')
              }
              ariaLabel={
                lens === 'places'
                  ? t('notes:graph.searchPlacesPlaceholder')
                  : t('notes:graph.searchGraphPlaceholder')
              }
            />
          </div>
        );

        return (
          <>
            {/* Full-width underline lens tab strip (SettingsTabStrip pattern) */}
            <SettingsTabStrip
              aria-label={t('notes:graph.workspaceTitle')}
              className="shrink-0 bg-surface-2 px-4"
            >
              <button
                type="button"
                aria-pressed={lens === 'graph'}
                className={settingsTabClass(lens === 'graph')}
                onClick={() => setLens('graph')}
              >
                <Graph aria-hidden="true" />
                <span>{t('notes:footer.graph')}</span>
              </button>
              <ProTip pro={!isPro} position="below">
                <button
                  type="button"
                  aria-pressed={lens === 'places'}
                  className={settingsTabClass(lens === 'places')}
                  onClick={() => setLens('places')}
                >
                  <MapPin aria-hidden="true" />
                  <span className="inline-flex items-center gap-1">
                    {t('notes:graph.lensPlaces')}
                    {!isPro && <IconUpgrade size={10} />}
                  </span>
                </button>
              </ProTip>
              <button
                type="button"
                aria-pressed={lens === 'inbox'}
                className={settingsTabClass(lens === 'inbox')}
                onClick={() => setLens('inbox')}
              >
                <Compass aria-hidden="true" />
                <span>{t('stats:wellness.subTabs.explore')}</span>
              </button>
            </SettingsTabStrip>

            {/* Lens 1: Graph */}
            {lens === 'graph' && renderGraphLens({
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
              snapshotNodeCount: snapshot.nodes.length,
              protectedHiddenCount: snapshot.protectedHiddenCount,
              hasItemsInOtherSpace,
              handleSpaceFilterChange,
              renderInspector,
              graphStats,
              t,
            })}

            {/* Lens 2: Places */}
            {lens === 'places' && renderPlacesLens({
              compact,
              docked,
              dark,
              locale,
              units,
              searchField,
              placesNotes,
              setPlacesNotes,
              placesJournals,
              setPlacesJournals,
              placesTasks,
              setPlacesTasks,
              placesFiles,
              setPlacesFiles,
              placesContacts,
              setPlacesContacts,
              placesTracks,
              setPlacesTracks,
              placesPanelOpen,
              setPlacesPanelOpen,
              togglePlacesPanel,
              placesState,
              setPlacesRetryTick,
              placesResult,
              mapItems,
              areaItems,
              areaTrackSummary,
              coLocatedIds,
              setCoLocatedIds,
              setVisibleMapIds,
              selectedId,
              setSelectedId,
              selectedRealNote,
              focusPinRequest,
              requestFocusPin,
              notOnMapOpen,
              setNotOnMapOpen,
              editingPlaceForId,
              setEditingPlaceForId,
              hasItemsInOtherSpace,
              handleSpaceFilterChange,
              openNote,
              onSetItemLocation,
              renderInspector,
              t,
            })}

            {/* Lens 3: Inbox */}
            {lens === 'inbox' && renderInboxLens({
              compact,
              docked,
              searchQuery,
              setSearchQuery,
              filteredInbox,
              missingLimit,
              setMissingLimit,
              orphanLimit,
              setOrphanLimit,
              notesById,
              jumpToGraphNode,
              focusGraphNode,
              openNote,
              handleLinkNotes,
              handleDismissSuggestion,
              onCreateMissingNote,
              t,
            })}

            <ContextMenu state={nodeCtx.state} onClose={nodeCtx.close} />
            {renderGraphLinkPicker({
              linkPickerSource,
              linkPickerQuery,
              setLinkPickerQuery,
              linkPickerCandidates,
              onClose: () => setLinkPickerSourceId(null),
              onPickCandidate: (srcId, candId) => void handleLinkNotes(srcId, candId, false),
              t,
            })}
            {renderGraphToastPortal({ toast, setToast, t, onUnlinkNotes })}
          </>
        );
      }}
    </DockableWindow>
  );
}
