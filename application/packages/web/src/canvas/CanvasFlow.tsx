/**
 * The only runtime importer of `@xyflow/react`, so the diagram bundle stays off the
 * boot path. Never imports `NotesView`-chunk modules; integrations arrive as props
 * from `CanvasItem.tsx`.
 */
import './canvas.css';
import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { flushSync } from 'react-dom';
import {
  Background, BackgroundVariant, BaseEdge, ConnectionMode, EdgeLabelRenderer, Handle,
  MarkerType, MiniMap, NodeResizer, NodeToolbar, Panel, Position, ReactFlow,
  ReactFlowProvider, SelectionMode,
  getBezierPath, getSmoothStepPath, getStraightPath, useReactFlow,
} from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import { Button, CanvasControlBar, IconButton, Popover } from '../ui';
import { COLOR_MENU_WIDTH, ColorSwatchRow } from '../ColorSwatch';
import { ContextMenu, isEditableTarget, type ContextMenuItem } from '../ContextMenu';
import {
  Clipboard, Copy, Lock, LockOpen, Palette, PencilSimple, Trash, BoundingBox, NotePencil, Sticker, CheckSquare,
  GitBranch, BookmarkSimple, Image as ImageIcon, Rectangle, Diamond, Swatches,
} from '../icons';
import {
  cloneCanvasSubgraph, MAX_CANVAS_EDGES, MAX_CANVAS_NODES,
  normalizeCanvasColor, parseCanvas, serializeCanvas,
  type CanvasBgStyle, type CanvasDoc, type CanvasEdgeCurve,
  type CanvasStoredEdge, type CanvasStoredNode,
} from './doc';
import {
  findMindNode, layoutMindTree, mindTreeToSpatial, navigateMindNode, setMindBranchAccent, updateMindNode,
} from './mindLayout';
import { BOARD_FIT, CanvasCallbacksContext, type NoteEmbedPreview, type XyFlowRuntime } from './nodeContext';
import { CANVAS_NODE_TYPES, type CanvasFlowNode } from './nodes';
import { CANVAS_EDGE_TYPES, type CanvasFlowEdge } from './SmartEdge';
import { CanvasToolbar, type SpatialCardOption } from './CanvasToolbar';
import { makeId, storedEdgeToFlow, storedNodeToFlow } from './flowConvert';
import { useCanvasBoardActions, useCanvasNodeActions } from './useCanvasActions';
import { useCanvasFlowHandlers, useCanvasSelection } from './useCanvasFlowHandlers';

const SAVE_DEBOUNCE_MS = 500;
const MAX_UNDO_STEPS = 50;
const SNAP_STEP = 20;
const PHONE_BREAKPOINT = 640;

const XY_RUNTIME: XyFlowRuntime = {
  Handle, NodeResizer, NodeToolbar, BaseEdge, EdgeLabelRenderer, Position, MarkerType,
  getBezierPath, getSmoothStepPath, getStraightPath,
};

interface CanvasClipboard {
  sourceProtected: boolean;
  nodes: CanvasStoredNode[];
  edges: CanvasStoredEdge[];
  pasteCount: number;
}

let canvasClipboard: CanvasClipboard | null = null;

function clearCanvasClipboard(): void {
  canvasClipboard = null;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pn-security-clear', clearCanvasClipboard);
  window.addEventListener('pn-pin-relock', () => {
    if (canvasClipboard?.sourceProtected) clearCanvasClipboard();
  });
}

export interface CanvasFlowCommands {
  escape: () => void;
  convertToBoard: () => void;
}

export interface CanvasFlowProps {
  noteId: string;
  body: string;
  readOnly: boolean;
  pinProtected?: boolean;
  onBodyChange: (noteId: string, nextBody: string) => void;
  loadPicture?: (src: string) => Promise<string | null>;
  storePicture?: (file: File) => Promise<string | null>;
  lookupNote?: (title: string) => NoteEmbedPreview | null;
  onOpenLink: (link: string) => void;
  onEscapeOwnedChange?: (owns: boolean) => void;
  onShowKeys?: () => void;
  onRequestConvert?: () => void;
  flushRef?: React.MutableRefObject<(() => void) | null>;
  commandsRef?: React.MutableRefObject<CanvasFlowCommands | null>;
  toolbarSlot?: HTMLElement | null;
}

export default function CanvasFlow(props: CanvasFlowProps) {
  return (
    <ReactFlowProvider>
      <CanvasFlowInner {...props} />
    </ReactFlowProvider>
  );
}

function CanvasFlowInner({
  noteId,
  body,
  readOnly,
  pinProtected = false,
  onBodyChange,
  loadPicture,
  storePicture,
  lookupNote,
  onOpenLink,
  onEscapeOwnedChange,
  onShowKeys,
  onRequestConvert,
  flushRef,
  commandsRef,
  toolbarSlot,
}: CanvasFlowProps) {
  const { t } = useTranslation('notes');
  const rf = useReactFlow<CanvasFlowNode, CanvasFlowEdge>();
  const hostRef = useRef<HTMLDivElement>(null);

  const [docState, setDocState] = useState<{
    doc: CanvasDoc | null;
    past: CanvasDoc[];
    future: CanvasDoc[];
  }>(() => ({
    doc: parseCanvas(body),
    past: [],
    future: [],
  }));
  const docStateRef = useRef(docState);
  docStateRef.current = docState;
  const doc = docState.doc;
  const collapsedSet = useMemo(() => new Set(doc?.collapsedIds ?? []), [doc?.collapsedIds]);
  const mindLayout = useMemo(() => {
    if (!doc || doc.kind !== 'mindmap' || !doc.mindTree) return null;
    return layoutMindTree(doc.mindTree, collapsedSet);
  }, [doc, collapsedSet]);

  // Ephemeral UI-only states (never written to doc JSON)
  const [selectedNodeIds, setSelectedNodeIds] = useCanvasSelection(mindLayout?.nodes ?? doc?.nodes);
  const [selectedEdgeIds, setSelectedEdgeIds] = useCanvasSelection(doc?.edges);

  const activeIdRef = useRef(noteId);
  const latestBodyRef = useRef(body);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const activeEditCommitRef = useRef<{ key: string; fn: () => void } | null>(null);
  const onBodyChangeRef = useRef(onBodyChange);
  onBodyChangeRef.current = onBodyChange;

  const commitWrite = useCallback((id: string, serialized: string) => {
    dirtyRef.current = false;
    latestBodyRef.current = serialized;
    onBodyChangeRef.current(id, serialized);
  }, []);

  const commitActiveDraftSync = useCallback((useSyncFlush: boolean) => {
    if (typeof document === 'undefined') return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && hostRef.current?.contains(active) && isEditableTarget(active)) {
      if (useSyncFlush) {
        try {
          flushSync(() => active.blur());
        } catch {
          active.blur();
        }
      } else {
        active.blur();
      }
    }
  }, []);

  const runFlush = useCallback((useSyncFlush: boolean) => {
    commitActiveDraftSync(useSyncFlush);
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return;
    commitWrite(activeIdRef.current, latestBodyRef.current);
  }, [commitActiveDraftSync, commitWrite]);

  const flush = useCallback(() => runFlush(true), [runFlush]);

  useEffect(() => {
    if (activeIdRef.current !== noteId) {
      runFlush(false);
      activeIdRef.current = noteId;
      const next = { doc: parseCanvas(body), past: [] as CanvasDoc[], future: [] as CanvasDoc[] };
      docStateRef.current = next;
      setDocState(next);
      latestBodyRef.current = body;
      dirtyRef.current = false;
      setSelectedNodeIds([]);
      setSelectedEdgeIds([]);
      setEditingId(null);
      return;
    }
    if (!dirtyRef.current && body !== latestBodyRef.current) {
      latestBodyRef.current = body;
      const next = { doc: parseCanvas(body), past: [] as CanvasDoc[], future: [] as CanvasDoc[] };
      docStateRef.current = next;
      setDocState(next);
    }
  }, [noteId, body, runFlush, setSelectedNodeIds, setSelectedEdgeIds]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeEditCommitRef.current?.fn();
      if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
      if (dirtyRef.current) onBodyChangeRef.current(activeIdRef.current, latestBodyRef.current);
    };
  }, []);

  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = flush;
    return () => {
      if (flushRef.current === flush) flushRef.current = null;
    };
  }, [flushRef, flush]);

  const scheduleSave = useCallback((nextDoc: CanvasDoc) => {
    latestBodyRef.current = serializeCanvas(nextDoc);
    dirtyRef.current = true;
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      if (dirtyRef.current) commitWrite(activeIdRef.current, latestBodyRef.current);
    }, SAVE_DEBOUNCE_MS);
  }, [commitWrite]);

  const applyDocUpdate = useCallback((updater: (cur: CanvasDoc) => CanvasDoc, recordUndo = true) => {
    if (readOnly) return;
    const { doc: cur, past } = docStateRef.current;
    if (!cur) return;
    const next = updater(cur);
    if (next === cur) return;
    const nextState = {
      doc: next,
      past: recordUndo ? [...past.slice(-(MAX_UNDO_STEPS - 1)), cur] : past,
      future: recordUndo ? [] : docStateRef.current.future,
    };
    docStateRef.current = nextState;
    if (mountedRef.current) setDocState(nextState);
    scheduleSave(next);
  }, [readOnly, scheduleSave]);

  const undo = useCallback(() => {
    if (readOnly) return;
    const { doc: cur, past, future } = docStateRef.current;
    if (!cur || past.length === 0) return;
    const prev = past[past.length - 1]!;
    const nextState = { doc: prev, past: past.slice(0, -1), future: [cur, ...future.slice(0, MAX_UNDO_STEPS - 1)] };
    docStateRef.current = nextState;
    if (mountedRef.current) setDocState(nextState);
    scheduleSave(prev);
  }, [readOnly, scheduleSave]);

  const redo = useCallback(() => {
    if (readOnly) return;
    const { doc: cur, past, future } = docStateRef.current;
    if (!cur || future.length === 0) return;
    const next = future[0]!;
    const nextState = { doc: next, past: [...past.slice(-(MAX_UNDO_STEPS - 1)), cur], future: future.slice(1) };
    docStateRef.current = nextState;
    if (mountedRef.current) setDocState(nextState);
    scheduleSave(next);
  }, [readOnly, scheduleSave]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<'pan' | 'lasso'>('pan');
  const [showMiniMap, setShowMiniMap] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= PHONE_BREAKPOINT : true,
  );
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [edgeColorOpen, setEdgeColorOpen] = useState(false);
  const edgeColorBtnRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    setEdgeColorOpen(false);
  }, [selectedEdgeIds, ctxMenu, readOnly]);

  // Clear protected clipboard when a protected canvas unmounts or locks read-only;
  // global `pn-security-clear` listener lives at module scope so locking while unmounted still wipes it.
  useEffect(() => {
    return () => {
      if (pinProtected && canvasClipboard?.sourceProtected) canvasClipboard = null;
    };
  }, [pinProtected]);

  const stopEdit = useCallback(() => {
    if (mountedRef.current) setEditingId(null);
  }, []);

  const registerActiveCommit = useCallback((editKey: string, fn: (() => void) | null) => {
    if (fn) {
      activeEditCommitRef.current = { key: editKey, fn };
    } else if (activeEditCommitRef.current?.key === editKey) {
      activeEditCommitRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (readOnly && canvasClipboard?.sourceProtected) canvasClipboard = null;
  }, [readOnly]);

  // Default MiniMap visibility synced smoothly on pane width crossing 640px once.
  const userToggledMiniMapRef = useRef(false);
  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver((entries) => {
      if (userToggledMiniMapRef.current) return;
      const w = entries[0]?.contentRect.width ?? window.innerWidth;
      setShowMiniMap(w >= PHONE_BREAKPOINT);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Prevent Safari macOS trackpad gesturestart from zooming the entire page instead of canvas.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const blockGesture = (e: Event) => e.preventDefault();
    el.addEventListener('gesturestart', blockGesture, { passive: false });
    return () => el.removeEventListener('gesturestart', blockGesture);
  }, []);

  // Escape ownership reporting & escape command handler (`Popover` & `ContextMenu` already own their own `escStack` entries).
  const ownsEscape = Boolean(editingId || isDragging);
  useEffect(() => {
    onEscapeOwnedChange?.(ownsEscape);
  }, [ownsEscape, onEscapeOwnedChange]);

  const prevEditingIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevEditingIdRef.current;
    prevEditingIdRef.current = editingId;
    if (prev !== null && editingId === null) {
      const active = document.activeElement;
      if (!active || active === document.body || hostRef.current?.contains(active)) {
        hostRef.current?.focus({ preventScroll: true });
      }
    }
  }, [editingId]);

  useEffect(() => {
    if (!commandsRef) return;
    commandsRef.current = {
      escape: () => {
        commitActiveDraftSync(true);
        setIsDragging(false);
        setEditingId(null);
        setCtxMenu(null);
        setGuides({});
        setDropTargetId(null);
      },
      convertToBoard: () => {
        applyDocUpdate((cur) => mindTreeToSpatial(cur));
        setSelectedNodeIds([]);
        setSelectedEdgeIds([]);
        requestAnimationFrame(() => hostRef.current?.focus({ preventScroll: true }));
      },
    };
    return () => {
      if (commandsRef.current) commandsRef.current = null;
    };
  }, [commandsRef, applyDocUpdate, commitActiveDraftSync, setSelectedNodeIds, setSelectedEdgeIds]);

  const selectedNodeSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const selectedEdgeSet = useMemo(() => new Set(selectedEdgeIds), [selectedEdgeIds]);

  const computedFlowNodes = useMemo((): CanvasFlowNode[] => {
    if (!doc) return [];
    if (doc.kind === 'mindmap' && mindLayout) {
      return mindLayout.nodes.map((ln) => ({
        id: ln.id,
        type: 'mind',
        position: { x: ln.x, y: ln.y },
        width: ln.width,
        height: ln.height,
        selected: selectedNodeSet.has(ln.id),
        draggable: !readOnly && ln.depth > 0,
        selectable: true,
        data: {
          label: ln.node.label,
          depth: ln.depth,
          side: ln.side,
          accent: ln.accent,
          link: ln.node.link,
          collapsed: ln.collapsed,
          hiddenDescendantCount: ln.hiddenDescendantCount,
          hasChildren: ln.node.children.length > 0,
        },
      }));
    }
    return (doc.nodes ?? []).map((n) => storedNodeToFlow(n, selectedNodeSet, readOnly));
  }, [doc, mindLayout, selectedNodeSet, readOnly]);

  const computedFlowEdges = useMemo((): CanvasFlowEdge[] => {
    if (!doc) return [];
    if (doc.kind === 'mindmap' && mindLayout) {
      return mindLayout.edges.map((le) => ({
        id: le.id,
        source: le.source,
        target: le.target,
        sourceHandle: le.sourceHandle,
        targetHandle: le.targetHandle,
        type: 'smart',
        selectable: false,
        data: { curve: 'bezier', arrow: false, accent: le.accent },
      }));
    }
    return (doc.edges ?? []).map((e) => storedEdgeToFlow(e, selectedEdgeSet, MarkerType.ArrowClosed));
  }, [doc, mindLayout, selectedEdgeSet]);

  // Smooth live node state while actively dragging or resizing without spamming saves.
  const [liveNodes, setLiveNodes] = useState<CanvasFlowNode[]>(computedFlowNodes);
  const liveNodesRef = useRef<CanvasFlowNode[]>(liveNodes);
  liveNodesRef.current = liveNodes;
  useEffect(() => {
    liveNodesRef.current = computedFlowNodes;
    setLiveNodes(computedFlowNodes);
  }, [computedFlowNodes]);

  const flowEdges = computedFlowEdges;

  const {
    updateMindLabel, addMindChildNode, addMindSiblingNode, toggleMindCollapse,
    patchNodeData, toggleNodeLock, duplicateNodes, setNodePicture,
  } = useCanvasNodeActions({
    noteId, activeIdRef, flushRef, storePicture,
    readOnly, t, applyDocUpdate, docStateRef, setSelectedNodeIds, setEditingId,
  });

  const copySelection = useCallback((ids: readonly string[]) => {
    const cur = docStateRef.current.doc;
    if (!cur || cur.kind === 'mindmap' || ids.length === 0) return;
    const snap = cloneCanvasSubgraph(
      cur.nodes ?? [],
      cur.edges ?? [],
      ids,
      { x: 0, y: 0 },
      () => makeId('clip_n'),
      () => makeId('clip_e'),
    );
    if (snap.nodes.length > 0) {
      canvasClipboard = { sourceProtected: pinProtected, nodes: snap.nodes, edges: snap.edges, pasteCount: 0 };
    }
  }, [pinProtected]);

  const pasteClipboard = useCallback((flowPos?: { x: number; y: number }) => {
    const cur = docStateRef.current.doc;
    if (
      !cur ||
      cur.kind === 'mindmap' ||
      readOnly ||
      !canvasClipboard ||
      canvasClipboard.nodes.length === 0 ||
      (canvasClipboard.sourceProtected && !pinProtected)
    ) {
      return;
    }
    const clip = canvasClipboard;
    let offset: { x: number; y: number };
    if (flowPos) {
      const topLevel = clip.nodes.filter((n) => !n.parentId);
      const refNodes = topLevel.length > 0 ? topLevel : clip.nodes;
      const minX = Math.min(...refNodes.map((n) => n.position.x));
      const minY = Math.min(...refNodes.map((n) => n.position.y));
      offset = { x: Math.round(flowPos.x - minX), y: Math.round(flowPos.y - minY) };
    } else {
      clip.pasteCount += 1;
      const step = 28 * clip.pasteCount;
      offset = { x: step, y: step };
    }
    let pastedIds: string[] = [];
    applyDocUpdate((d) => {
      const cloned = cloneCanvasSubgraph(
        clip.nodes,
        clip.edges,
        clip.nodes.map((n) => n.id),
        offset,
        () => makeId('n'),
        () => makeId('e'),
      );
      if (cloned.nodes.length === 0) return d;
      if ((d.nodes?.length ?? 0) + cloned.nodes.length > MAX_CANVAS_NODES) return d;
      if ((d.edges?.length ?? 0) + cloned.edges.length > MAX_CANVAS_EDGES) return d;
      pastedIds = cloned.nodes.map((n) => n.id);
      return {
        ...d,
        nodes: [...(d.nodes ?? []), ...cloned.nodes],
        edges: [...(d.edges ?? []), ...cloned.edges],
      };
    });
    if (pastedIds.length) {
      setSelectedNodeIds(pastedIds);
      setSelectedEdgeIds([]);
    }
  }, [applyDocUpdate, readOnly, pinProtected, setSelectedNodeIds, setSelectedEdgeIds]);

  const {
    deleteByIds, patchEdgeData, addSpatialNodeAt, alignSelected, wrapSelectedInGroup,
  } = useCanvasBoardActions({
    readOnly, rf, t, applyDocUpdate, docStateRef, hostRef,
    selectedNodeIds, setSelectedNodeIds, setSelectedEdgeIds,
  });

  const {
    onNodesChange, onEdgesChange, onConnect, onConnectEnd, onReconnect, onNodeDrag, onNodeDragStop,
  } = useCanvasFlowHandlers({
    readOnly, rf, t, applyDocUpdate, deleteByIds, docStateRef, liveNodesRef, setLiveNodes, hostRef,
    mindLayout, computedFlowNodes, dropTargetId, setSelectedNodeIds, setSelectedEdgeIds, setEditingId,
    setIsConnecting, setIsDragging, setDropTargetId, setGuides,
  });

  const editTargetKey = (node: CanvasStoredNode | undefined): string | null => {
    if (!node || node.type === 'media') return null;
    return node.type === 'richNote' || node.type === 'checklist' ? `node:${node.id}:title` : `node:${node.id}`;
  };

  // Keyboard shortcuts on `.pn-canvas-host`
  const onHostKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      editingId ||
      ctxMenu ||
      isEditableTarget(e.target) ||
      (e.target instanceof Element &&
        e.target.closest('button, a, [role="menuitem"], [role="menu"], [role="listbox"], [role="option"], [role="checkbox"], select, summary'))
    ) {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
      return;
    }
    if ((mod && e.key.toLowerCase() === 'z' && e.shiftKey) || (mod && e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'd' && doc?.kind !== 'mindmap') {
      e.preventDefault();
      duplicateNodes(selectedNodeIds);
      return;
    }
    if (mod && e.key.toLowerCase() === 'c' && doc?.kind !== 'mindmap' && selectedNodeIds.length > 0 && !window.getSelection()?.toString()) {
      e.preventDefault();
      copySelection(selectedNodeIds);
      return;
    }
    if (mod && e.key.toLowerCase() === 'v' && !readOnly && doc?.kind !== 'mindmap' && canvasClipboard && (!canvasClipboard.sourceProtected || pinProtected)) {
      e.preventDefault();
      pasteClipboard();
      return;
    }
    if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      onShowKeys?.();
      return;
    }

    if (!doc) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedNodeIds.length > 0 || selectedEdgeIds.length > 0) {
        e.preventDefault();
        deleteByIds(selectedNodeIds, selectedEdgeIds);
      }
      return;
    }

    if (doc.kind === 'mindmap' && doc.mindTree && mindLayout) {
      const activeId = selectedNodeIds[0] ?? doc.mindTree.id;
      if (e.key === 'Tab') {
        if (readOnly || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || selectedNodeIds.length === 0) return;
        e.preventDefault();
        addMindChildNode(activeId);
        return;
      }
      if (e.key === 'Enter') {
        if (readOnly || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        addMindSiblingNode(activeId);
        return;
      }
      if (e.key === 'F2') {
        if (readOnly) return;
        e.preventDefault();
        setEditingId(`node:${activeId}`);
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        toggleMindCollapse(activeId);
        return;
      }
      const arrowDir =
        e.key === 'ArrowUp' ? 'up' :
        e.key === 'ArrowDown' ? 'down' :
        e.key === 'ArrowLeft' ? 'left' :
        e.key === 'ArrowRight' ? 'right' : null;
      if (arrowDir) {
        e.preventDefault();
        const nextId = navigateMindNode(mindLayout, doc.mindTree, activeId, arrowDir);
        if (nextId) setSelectedNodeIds([nextId]);
      }
    } else if (e.key === 'F2' && !readOnly && selectedNodeIds[0]) {
      const firstId = selectedNodeIds[0];
      const key = editTargetKey((doc.nodes ?? []).find((n) => n.id === firstId));
      if (!key) return;
      e.preventDefault();
      setEditingId(key);
    }
  };

  // Context menu helpers
  const buildCardIcon = (type: SpatialCardOption) => {
    switch (type) {
      case 'sticky': return <Sticker size={14} />;
      case 'checklist': return <CheckSquare size={14} />;
      case 'embed': return <GitBranch size={14} />;
      case 'bookmark': return <BookmarkSimple size={14} />;
      case 'media': return <ImageIcon size={14} />;
      case 'swatch': return <Swatches size={14} />;
      case 'pill': return <Rectangle size={14} />;
      case 'decision': return <Diamond size={14} />;
      case 'groupBox': return <BoundingBox size={14} />;
      default: return <NotePencil size={14} />;
    }
  };

  const openPaneContextMenu = (e: MouseEvent | React.MouseEvent) => {
    if (readOnly || !doc || doc.kind === 'mindmap') return;
    e.preventDefault();
    setEditingId(null);
    const flowPos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const types: { type: SpatialCardOption; label: string }[] = [
      { type: 'richNote', label: t('canvas.tools.richNote') },
      { type: 'sticky', label: t('canvas.tools.sticky') },
      { type: 'checklist', label: t('canvas.tools.checklist') },
      { type: 'embed', label: t('canvas.tools.embed') },
      { type: 'bookmark', label: t('canvas.tools.bookmark') },
      { type: 'media', label: t('canvas.tools.media') },
      { type: 'swatch', label: t('canvas.tools.swatch') },
      { type: 'pill', label: t('canvas.tools.pill') },
      { type: 'decision', label: t('canvas.tools.decisionNode') },
      { type: 'groupBox', label: t('canvas.tools.groupBox') },
    ];
    const items: ContextMenuItem[] = types.map((it) => ({
      label: it.label,
      icon: buildCardIcon(it.type),
      onSelect: () => addSpatialNodeAt(it.type, flowPos),
    }));
    if (canvasClipboard && canvasClipboard.nodes.length > 0 && (!canvasClipboard.sourceProtected || pinProtected)) {
      items.push(
        { type: 'separator' },
        {
          label: t('canvas.tools.paste'),
          icon: <Clipboard size={14} />,
          onSelect: () => pasteClipboard(flowPos),
        },
      );
    }
    setCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items,
    });
  };

  const focusNodeEdit = useCallback((id: string, targetKey: string) => {
    if (readOnly) return;
    flushSync(() => setEditingId(targetKey));
    const inputs = hostRef.current?.querySelectorAll<HTMLElement>('[data-canvas-edit-input]');
    if (!inputs) return;
    for (const el of inputs) {
      if (el.getAttribute('data-canvas-edit-input') === id) {
        el.focus();
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.select();
        }
        break;
      }
    }
  }, [readOnly]);

  const openNodeContextMenu = (e: React.MouseEvent, node: CanvasFlowNode) => {
    if (readOnly || !doc) return;
    e.preventDefault();
    e.stopPropagation();
    setEditingId(null);
    setSelectedEdgeIds([]);
    const targetIds = selectedNodeIds.includes(node.id) ? selectedNodeIds : [node.id];
    if (!selectedNodeIds.includes(node.id)) {
      setSelectedNodeIds([node.id]);
    }
    if (doc.kind === 'mindmap') {
      const isRoot = (node.data.depth ?? 1) === 0;
      setCtxMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: t('common:actions.edit'), icon: <PencilSimple size={14} />, onSelect: () => focusNodeEdit(node.id, `node:${node.id}`) },
          { label: t('canvas.tools.addChild'), icon: <GitBranch size={14} />, onSelect: () => addMindChildNode(node.id) },
          ...(!isRoot ? [
            { label: t('canvas.tools.addSibling'), icon: <NotePencil size={14} />, onSelect: () => addMindSiblingNode(node.id) },
            { label: t('common:actions.delete'), icon: <Trash size={14} />, destructive: true, onSelect: () => deleteByIds([node.id], []) },
          ] : []),
        ],
      });
      return;
    }
    const locked = !!node.data.locked;
    setCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: t('common:actions.copy'), icon: <Copy size={14} />, onSelect: () => copySelection(targetIds) },
        { label: t('shell:contextMenu.duplicate'), icon: <Copy size={14} />, onSelect: () => duplicateNodes(targetIds) },
        { label: locked ? t('canvas.tools.unlockDrag') : t('canvas.tools.lockDrag'), icon: locked ? <LockOpen size={14} /> : <Lock size={14} />, onSelect: () => toggleNodeLock(node.id) },
        { type: 'separator' },
        { label: t('common:actions.delete'), icon: <Trash size={14} />, destructive: true, onSelect: () => deleteByIds(targetIds, []) },
      ],
    });
  };

  const ctxMenuOpen = Boolean(ctxMenu);
  const contextValue = useMemo(() => ({
    xy: XY_RUNTIME,
    readOnly,
    editingId,
    multiSelectCount: selectedNodeIds.length,
    ctxMenuOpen,
    dropTargetId,
    startEdit: (targetKey: string) => {
      setEditingId(targetKey);
      // Zoomed out on a phone-wide canvas, zoom in on the edited node so nobody types in a tiny
      // box; a wider canvas edits in place and keeps the view the person set.
      const nodeId = targetKey.startsWith('node:') ? targetKey.split(':')[1] : null;
      if (nodeId && (hostRef.current?.clientWidth ?? innerWidth) < PHONE_BREAKPOINT && typeof rf.getZoom === 'function' && rf.getZoom() < 1) {
        void rf.fitView?.({ nodes: [{ id: nodeId }], minZoom: 1, maxZoom: 1.25, padding: 0.4, duration: 180 });
      }
    },
    stopEdit,
    registerActiveCommit,
    updateMindLabel,
    addMindChild: addMindChildNode,
    toggleMindCollapse,
    patchNodeData,
    duplicateNode: (id: string) => duplicateNodes([id]),
    deleteNode: (id: string) => deleteByIds([id], []),
    toggleNodeLock,
    patchEdgeData,
    deleteEdge: (id: string) => deleteByIds([], [id]),
    onOpenLink,
    lookupNote,
    loadPicture,
    setNodePicture: storePicture ? setNodePicture : undefined,
  }), [
    readOnly, editingId, selectedNodeIds.length, ctxMenuOpen, dropTargetId,
    stopEdit, registerActiveCommit,
    updateMindLabel, addMindChildNode, toggleMindCollapse,
    patchNodeData, duplicateNodes, deleteByIds, toggleNodeLock,
    patchEdgeData, onOpenLink, lookupNote, loadPicture, storePicture, setNodePicture,
  ]);

  if (!doc) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center">
        <div className="max-w-md rounded-xl border border-divider bg-surface-2 p-6 shadow-sm">
          <p className="text-title font-semibold text-pn">{t('canvas.corruptTitle')}</p>
          <p className="mt-2 text-body text-pn-muted">{t('canvas.corruptBody')}</p>
        </div>
      </div>
    );
  }

  const primaryMindId = selectedNodeIds[0] ?? doc.mindTree?.id ?? 'root';
  const selectedMind = doc.kind === 'mindmap' && doc.mindTree ? findMindNode(doc.mindTree, primaryMindId) : null;
  const selectedMindLayout = doc.kind === 'mindmap' && mindLayout
    ? mindLayout.nodes.find((ln) => ln.id === primaryMindId) ?? null
    : null;
  const canCollapse = Boolean(
    doc.kind === 'mindmap' &&
    doc.mindTree &&
    selectedMind &&
    selectedMind.id !== doc.mindTree.id &&
    selectedMind.children.length > 0,
  );
  const canColorBranch = Boolean(
    doc.kind === 'mindmap' &&
    doc.mindTree &&
    selectedNodeIds.length > 0 &&
    selectedMind &&
    selectedMind.id !== doc.mindTree.id,
  );
  const selectedEdge =
    doc.kind !== 'mindmap' && selectedNodeIds.length === 0 && selectedEdgeIds.length === 1
      ? (doc.edges ?? []).find((e) => e.id === selectedEdgeIds[0]) ?? null
      : null;
  const selectedEdgeCurve: CanvasEdgeCurve = selectedEdge?.data?.curve ?? 'bezier';
  const selectedEdgeAccent = normalizeCanvasColor(selectedEdge?.data?.accent) ?? null;
  const nextEdgeCurve = (c: CanvasEdgeCurve): CanvasEdgeCurve =>
    c === 'bezier' ? 'step' : c === 'step' ? 'straight' : 'bezier';
  const bgStyle: CanvasBgStyle = doc.bg ?? 'dots';
  const bgVariant =
    bgStyle === 'lines' ? BackgroundVariant.Lines :
    bgStyle === 'cross' ? BackgroundVariant.Cross :
    bgStyle === 'dots' ? BackgroundVariant.Dots : null;

  return (
    <CanvasCallbacksContext.Provider value={contextValue}>
      <CanvasToolbar
        readOnly={readOnly}
        slot={toolbarSlot}
        state={{
          kind: doc.kind,
          hasSelection: selectedNodeIds.length > 0,
          canUndo: docState.past.length > 0,
          canRedo: docState.future.length > 0,
          canCollapse,
          canColorBranch,
          toolMode,
          snapGrid: doc.snapGrid ?? true,
          bg: bgStyle,
          showMiniMap,
          selectedAccent: normalizeCanvasColor(selectedMind?.accent) ?? null,
          selectedInheritedAccent: normalizeCanvasColor(selectedMindLayout?.accent) ?? null,
          selectedLink: selectedMind?.link,
        }}
        onAddMindChild={() => addMindChildNode(primaryMindId)}
        onAddMindSibling={() => addMindSiblingNode(primaryMindId)}
        onEditSelected={() => {
          if (readOnly) return;
          const id = selectedNodeIds[0] ?? (doc.kind === 'mindmap' ? doc.mindTree?.id : undefined);
          if (!id) return;
          const nextEdit =
            doc.kind === 'mindmap'
              ? `node:${id}`
              : editTargetKey((doc.nodes ?? []).find((n) => n.id === id));
          if (!nextEdit) return;
          focusNodeEdit(id, nextEdit);
        }}
        onToggleCollapse={() => toggleMindCollapse(primaryMindId)}
        onSetBranchAccent={(accent) => {
          if (!canColorBranch) return;
          const prevAccent = selectedMindLayout?.accent;
          applyDocUpdate((cur) => {
            if (cur.kind !== 'mindmap' || !cur.mindTree) return cur;
            return { ...cur, mindTree: setMindBranchAccent(cur.mindTree, primaryMindId, accent, prevAccent) };
          });
        }}
        onSetNodeLink={(link) => {
          applyDocUpdate((cur) => {
            if (cur.kind !== 'mindmap' || !cur.mindTree) return cur;
            return { ...cur, mindTree: updateMindNode(cur.mindTree, primaryMindId, { link }) };
          });
        }}
        onConvertToBoard={() => {
          if (onRequestConvert) onRequestConvert();
          else commandsRef?.current?.convertToBoard();
        }}
        onAddSpatialNode={(type) => addSpatialNodeAt(type)}
        onSetToolMode={setToolMode}
        onToggleSnapGrid={() => applyDocUpdate((cur) => ({ ...cur, snapGrid: !(cur.snapGrid ?? true) }))}
        onSetBg={(bg) => applyDocUpdate((cur) => ({ ...cur, bg }))}
        onToggleMiniMap={() => {
          userToggledMiniMapRef.current = true;
          setShowMiniMap((v) => !v);
        }}
        onUndo={undo}
        onRedo={redo}
        onZoomIn={() => void rf.zoomIn({ duration: 150 })}
        onZoomOut={() => void rf.zoomOut({ duration: 150 })}
        onFitView={() => void rf.fitView({ ...BOARD_FIT, duration: 180 })}
        onShowKeys={() => onShowKeys?.()}
      />

      <div
        ref={hostRef}
        dir="ltr"
        className={`pn-canvas-host flex-1 min-h-0 outline-none ${isConnecting ? 'pn-connecting' : ''}`}
        tabIndex={0}
        onKeyDown={onHostKeyDown}
      >
        <ReactFlow
          nodes={liveNodes}
          edges={flowEdges}
          nodeTypes={CANVAS_NODE_TYPES}
          edgeTypes={CANVAS_EDGE_TYPES}
          connectionMode={ConnectionMode.Loose}
          proOptions={{ hideAttribution: true }}
          fitView
          fitViewOptions={BOARD_FIT}
          minZoom={0.15}
          maxZoom={2.5}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly && doc.kind !== 'mindmap'}
          edgesReconnectable={!readOnly && doc.kind !== 'mindmap'}
          elementsSelectable
          deleteKeyCode={null}
          disableKeyboardA11y={!!ctxMenu || doc.kind === 'mindmap'}
          zoomOnDoubleClick={false}
          snapToGrid={doc.kind !== 'mindmap' && (doc.snapGrid ?? true)}
          snapGrid={[SNAP_STEP, SNAP_STEP]}
          panOnDrag={toolMode === 'lasso' ? [1, 2] : true}
          selectionOnDrag={toolMode === 'lasso' && doc.kind !== 'mindmap'}
          selectionMode={SelectionMode.Partial}
          selectionKeyCode="Shift"
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectStart={() => setIsConnecting(true)}
          onConnectEnd={onConnectEnd}
          onReconnect={onReconnect}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          onPaneContextMenu={openPaneContextMenu}
          onNodeContextMenu={openNodeContextMenu}
          onPaneClick={() => {
            setEditingId(null);
            setCtxMenu(null);
            hostRef.current?.focus({ preventScroll: true });
          }}
        >
          {bgVariant && <Background variant={bgVariant} gap={20} size={1.5} />}
          {showMiniMap && (
            <MiniMap
              pannable
              zoomable
              position="bottom-right"
            />
          )}
          {!readOnly && doc.kind !== 'mindmap' && !ctxMenu && selectedEdge && (
            <Panel position="bottom-center">
              <CanvasControlBar>
                <button
                  type="button"
                  className="pn-canvas-edge-pill"
                  onClick={() => patchEdgeData(selectedEdge.id, { curve: nextEdgeCurve(selectedEdgeCurve) })}
                >
                  {selectedEdgeCurve === 'bezier'
                    ? t('canvas.edge.curveBezier')
                    : selectedEdgeCurve === 'step'
                      ? t('canvas.edge.curveStep')
                      : t('canvas.edge.curveStraight')}
                </button>
                <button
                  type="button"
                  className="pn-canvas-edge-pill"
                  data-selected={selectedEdge.data?.dashed ? 'true' : undefined}
                  onClick={() => patchEdgeData(selectedEdge.id, { dashed: !selectedEdge.data?.dashed })}
                >
                  {t('canvas.edge.dashed')}
                </button>
                <button
                  type="button"
                  className="pn-canvas-edge-pill"
                  data-selected={selectedEdge.data?.animated ? 'true' : undefined}
                  onClick={() => patchEdgeData(selectedEdge.id, { animated: !selectedEdge.data?.animated })}
                >
                  {t('canvas.edge.animated')}
                </button>
                <button
                  type="button"
                  className="pn-canvas-edge-pill"
                  data-selected={selectedEdge.data?.arrow !== false ? 'true' : undefined}
                  onClick={() => patchEdgeData(selectedEdge.id, { arrow: selectedEdge.data?.arrow === false })}
                >
                  {t('canvas.edge.arrow')}
                </button>
                <span ref={edgeColorBtnRef} className="inline-flex">
                  <IconButton
                    label={t('shell:noteOptionsMenu.color')}
                    active={edgeColorOpen}
                    onClick={() => setEdgeColorOpen((o) => !o)}
                  >
                    {selectedEdgeAccent ? (
                      <span
                        aria-hidden="true"
                        className="block h-3.5 w-3.5 rounded-full border border-divider"
                        style={{ background: `var(--pn-label-${selectedEdgeAccent}-ink)` }}
                      />
                    ) : (
                      <Palette size={14} />
                    )}
                  </IconButton>
                </span>
                <IconButton
                  label={t('common:actions.edit')}
                  onClick={() => setEditingId(`edge:${selectedEdge.id}`)}
                >
                  <PencilSimple size={14} />
                </IconButton>
                <IconButton
                  label={t('common:actions.delete')}
                  tone="danger"
                  onClick={() => deleteByIds([], [selectedEdge.id])}
                >
                  <Trash size={14} />
                </IconButton>
              </CanvasControlBar>
              <Popover
                open={edgeColorOpen}
                anchorRef={edgeColorBtnRef}
                onClose={() => setEdgeColorOpen(false)}
                title={t('shell:noteOptionsMenu.color')}
                className={`${COLOR_MENU_WIDTH} z-[60] !overflow-visible`}
              >
                <div className="px-2 pb-1.5 pt-1">
                  <ColorSwatchRow
                    selected={selectedEdgeAccent ?? 'none'}
                    noneLabel={t('shell:noteOptionsMenu.colorNone')}
                    colorLabel={(c) => t(`editor:color.names.${c}`)}
                    labelSide="below"
                    onPick={(c) => {
                      patchEdgeData(selectedEdge.id, { accent: c ?? undefined });
                      setEdgeColorOpen(false);
                    }}
                  />
                </div>
              </Popover>
            </Panel>
          )}
          {!readOnly && doc.kind !== 'mindmap' && selectedNodeIds.length > 1 && (
            <Panel position="bottom-center">
              <CanvasControlBar>
                <span className="px-1.5 text-small font-medium text-pn-soft">
                  {t('canvas.tools.selectedCount', { count: selectedNodeIds.length })}
                </span>
                <Button icon={<BoundingBox size={14} />} variant="secondary" onClick={() => alignSelected('x')}>
                  {t('editor:align.left')}
                </Button>
                <Button icon={<BoundingBox size={14} />} variant="secondary" onClick={() => alignSelected('y')}>
                  {t('canvas.tools.alignTop')}
                </Button>
                <Button icon={<BoundingBox size={14} />} variant="secondary" onClick={wrapSelectedInGroup}>
                  {t('canvas.tools.wrapGroup')}
                </Button>
                <IconButton
                  label={t('common:actions.delete')}
                  tone="danger"
                  onClick={() => deleteByIds(selectedNodeIds, selectedEdgeIds)}
                >
                  <Trash size={15} />
                </IconButton>
              </CanvasControlBar>
            </Panel>
          )}
        </ReactFlow>

        {guides.x !== undefined && <div className="pn-canvas-guide-v" style={{ left: guides.x }} />}
        {guides.y !== undefined && <div className="pn-canvas-guide-h" style={{ top: guides.y }} />}

        {ctxMenu && (
          <ContextMenu
            state={ctxMenu}
            onClose={() => setCtxMenu(null)}
          />
        )}
      </div>
    </CanvasCallbacksContext.Provider>
  );
}
