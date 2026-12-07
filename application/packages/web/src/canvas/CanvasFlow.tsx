/**
 * Lazy-loaded React Flow Canvas engine (`CanvasFlow.tsx`).
 * THE SOLE runtime importer of `@xyflow/react` in the entire application so the
 * diagram bundle stays completely off the boot path and out of `NotesView`.
 * Never imports `NotesView`-chunk modules; all external integrations arrive
 * via props from `CanvasItem.tsx`.
 *
 * Spec: docs/internal/specs/canvas-xyflow.md (section 3)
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
  type Connection, type EdgeChangeset, type MarkerType as MarkerTypeValue,
  type NodeChangeset, type OnConnectEnd, type OnReconnect,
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
  absOrigin, cloneCanvasSubgraph, DEFAULT_SWATCH_HEX, MAX_CANVAS_EDGES, MAX_CANVAS_NODES,
  MAX_CANVAS_TREE_DEPTH, normalizeCanvasColor, parseCanvas, serializeCanvas,
  type CanvasBgStyle, type CanvasDoc, type CanvasEdgeCurve, type CanvasKind, type CanvasNodeType,
  type CanvasStoredEdge, type CanvasStoredEdgeData, type CanvasStoredNode, type CanvasStoredNodeData,
} from './doc';
import {
  addMindChild, addMindSibling, deleteMindNode, findMindNode, layoutMindTree,
  mindTreeStats, mindTreeToSpatial, navigateMindNode, reparentMindNode, setMindBranchAccent, updateMindNode,
} from './mindLayout';
import { CanvasCallbacksContext, type NoteEmbedPreview, type XyFlowRuntime } from './nodeContext';
import { accentVar, CANVAS_NODE_TYPES, type CanvasFlowNode } from './nodes';
import { CANVAS_EDGE_TYPES, type CanvasFlowEdge } from './SmartEdge';
import { CanvasToolbar, type SpatialCardOption } from './CanvasToolbar';

const SAVE_DEBOUNCE_MS = 500;
const MAX_UNDO_STEPS = 50;
const SNAP_STEP = 20;
const PHONE_BREAKPOINT = 640;

const XY_RUNTIME: XyFlowRuntime = {
  Handle,
  NodeResizer,
  NodeToolbar,
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  MarkerType,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
};

interface CanvasClipboard {
  sourceProtected: boolean;
  nodes: CanvasStoredNode[];
  edges: CanvasStoredEdge[];
  pasteCount: number;
}

let canvasClipboard: CanvasClipboard | null = null;

/** Test/security helper to wipe in-memory Canvas clipboard state. */
export function clearCanvasClipboard(): void {
  canvasClipboard = null;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pn-security-clear', clearCanvasClipboard);
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function defaultCardSize(type: SpatialCardOption): { width: number; height: number } {
  switch (type) {
    case 'sticky': return { width: 190, height: 140 };
    case 'checklist': return { width: 220, height: 180 };
    case 'embed': return { width: 220, height: 130 };
    case 'bookmark': return { width: 220, height: 100 };
    case 'media': return { width: 240, height: 180 };
    case 'swatch': return { width: 140, height: 132 };
    case 'pill': return { width: 140, height: 48 };
    case 'decision': return { width: 180, height: 96 };
    case 'groupBox': return { width: 320, height: 240 };
    default: return { width: 230, height: 130 };
  }
}

function defaultCardData(type: SpatialCardOption, t: (k: string) => string): CanvasStoredNodeData {
  switch (type) {
    case 'sticky': return { text: '', tone: 'yellow' };
    case 'checklist': return { title: t('canvas.tools.checklist'), items: [{ id: makeId('c'), text: '', done: false }] };
    case 'embed': return { noteTitle: '' };
    case 'bookmark': return { title: '', url: '' };
    case 'media': return {};
    case 'swatch': return { hex: DEFAULT_SWATCH_HEX, label: t('canvas.node.swatchLabelPlaceholder') };
    case 'pill': return { label: t('canvas.tools.pill'), accent: 'blue' };
    case 'decision': return { label: t('canvas.tools.decisionNode'), accent: 'yellow' };
    case 'groupBox': return { label: t('canvas.tools.groupBox') };
    default: return { title: t('canvas.node.titlePlaceholder'), body: '' };
  }
}

function defaultEdgeCurve(kind: CanvasKind): CanvasEdgeCurve {
  if (kind === 'flowchart' || kind === 'orgchart' || kind === 'familytree') return 'step';
  if (kind === 'storyboard' || kind === 'timeline') return 'straight';
  return 'bezier';
}

function oppositeHandle(handle: string | null | undefined): string {
  switch (handle) {
    case 'bottom': return 'top';
    case 'top': return 'bottom';
    case 'right': return 'left';
    case 'left': return 'right';
    default: return 'top';
  }
}

function storedNodeToFlow(n: CanvasStoredNode, selectedIds: ReadonlySet<string>, readOnly: boolean): CanvasFlowNode {
  return {
    id: n.id,
    type: n.type,
    position: { ...n.position },
    ...(n.width !== undefined ? { width: n.width } : {}),
    ...(n.height !== undefined ? { height: n.height } : {}),
    ...(n.parentId ? { parentId: n.parentId } : {}),
    ...(n.parentId && n.extent ? { extent: n.extent } : {}),
    data: { ...n.data },
    selected: selectedIds.has(n.id),
    draggable: !readOnly && !n.data.locked,
    selectable: true,
    zIndex: n.type === 'groupBox' ? -1 : 0,
  };
}

function storedEdgeToFlow(e: CanvasStoredEdge, selectedIds: ReadonlySet<string>, markerClosed: MarkerTypeValue): CanvasFlowEdge {
  const arrow = e.data?.arrow !== false;
  const selected = selectedIds.has(e.id);
  const arrowColor = selected
    ? 'rgb(var(--pn-accent))'
    : (accentVar(e.data?.accent) ?? 'rgb(var(--pn-text-muted) / 0.72)');
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    ...(e.sourceHandle !== undefined ? { sourceHandle: e.sourceHandle } : {}),
    ...(e.targetHandle !== undefined ? { targetHandle: e.targetHandle } : {}),
    type: 'smart',
    selected,
    animated: !!e.data?.animated,
    data: e.data ? { ...e.data } : { curve: 'bezier', arrow: true },
    markerEnd: arrow ? { type: markerClosed, width: 16, height: 16, color: arrowColor } : undefined,
  };
}

function flowNodesToStored(flowNodes: readonly CanvasFlowNode[], prevStored: readonly CanvasStoredNode[]): CanvasStoredNode[] {
  const prevById = new Map(prevStored.map((n) => [n.id, n]));
  return flowNodes.map((fn) => {
    const prev = prevById.get(fn.id);
    const width = fn.width ?? fn.measured?.width ?? prev?.width;
    const height = fn.height ?? fn.measured?.height ?? prev?.height;
    const { parentId: _oldParent, extent: _oldExtent, ...restPrev } = prev ?? {};
    return {
      ...restPrev,
      id: fn.id,
      type: (fn.type as CanvasNodeType) ?? prev?.type ?? 'richNote',
      position: {
        x: Math.round(fn.position.x * 100) / 100,
        y: Math.round(fn.position.y * 100) / 100,
      },
      ...(width ? { width: Math.round(width) } : {}),
      ...(height ? { height: Math.round(height) } : {}),
      ...(fn.parentId
        ? {
            parentId: fn.parentId,
            ...(prev?.extent
              ? { extent: prev.extent }
              : fn.extent === 'parent'
                ? { extent: 'parent' as const }
                : {}),
          }
        : {}),
      data: prev?.data ?? (fn.data as CanvasStoredNodeData),
    };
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
  }, [noteId, body, runFlush]);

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

  // Ephemeral UI-only states (never written to doc JSON)
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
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
  }, [commandsRef, applyDocUpdate, commitActiveDraftSync]);

  // Derived Mind Map layout & Flow nodes/edges
  const collapsedSet = useMemo(() => new Set(doc?.collapsedIds ?? []), [doc?.collapsedIds]);
  const mindLayout = useMemo(() => {
    if (!doc || doc.kind !== 'mindmap' || !doc.mindTree) return null;
    return layoutMindTree(doc.mindTree, collapsedSet);
  }, [doc, collapsedSet]);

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

  // Mind map actions
  const updateMindLabel = useCallback((id: string, label: string) => {
    applyDocUpdate((cur) => {
      if (cur.kind !== 'mindmap' || !cur.mindTree) return cur;
      const existing = findMindNode(cur.mindTree, id);
      if (!existing || existing.label === label) return cur;
      return { ...cur, mindTree: updateMindNode(cur.mindTree, id, { label }) };
    });
  }, [applyDocUpdate]);

  const addMindChildNode = useCallback((parentId: string, preferredSide?: 'left' | 'right') => {
    const cur = docStateRef.current.doc;
    if (!cur || cur.kind !== 'mindmap' || !cur.mindTree || readOnly) return;
    const stats = mindTreeStats(cur.mindTree, parentId);
    if (stats.count >= MAX_CANVAS_NODES || stats.targetDepth < 0 || stats.targetDepth >= MAX_CANVAS_TREE_DEPTH) return;
    const newId = makeId('m');
    let added = false;
    applyDocUpdate((d) => {
      if (d.kind !== 'mindmap' || !d.mindTree) return d;
      const curStats = mindTreeStats(d.mindTree, parentId);
      if (curStats.count >= MAX_CANVAS_NODES || curStats.targetDepth < 0 || curStats.targetDepth >= MAX_CANVAS_TREE_DEPTH) return d;
      let nextTree = addMindChild(d.mindTree, parentId, newId, t('canvas.node.mindPlaceholder').replace(/…$/, ''));
      if (nextTree === d.mindTree) return d;
      added = true;
      if (parentId === d.mindTree.id && preferredSide) {
        nextTree = updateMindNode(nextTree, newId, { side: preferredSide });
      }
      const nextCollapsed = (d.collapsedIds ?? []).filter((cid) => cid !== parentId);
      return {
        ...d,
        mindTree: nextTree,
        ...(nextCollapsed.length ? { collapsedIds: nextCollapsed } : { collapsedIds: undefined }),
      };
    });
    if (added) {
      setSelectedNodeIds([newId]);
      setEditingId(`node:${newId}`);
    }
  }, [applyDocUpdate, readOnly, t]);

  const addMindSiblingNode = useCallback((siblingId: string) => {
    const cur = docStateRef.current.doc;
    if (!cur || cur.kind !== 'mindmap' || !cur.mindTree || readOnly) return;
    const stats = mindTreeStats(cur.mindTree, siblingId);
    if (stats.count >= MAX_CANVAS_NODES || stats.targetDepth < 0) return;
    const newId = makeId('m');
    let added = false;
    applyDocUpdate((d) => {
      if (d.kind !== 'mindmap' || !d.mindTree) return d;
      const curStats = mindTreeStats(d.mindTree, siblingId);
      if (curStats.count >= MAX_CANVAS_NODES || curStats.targetDepth < 0) return d;
      const nextTree = addMindSibling(d.mindTree, siblingId, newId, t('canvas.node.mindPlaceholder').replace(/…$/, ''));
      if (nextTree === d.mindTree) return d;
      added = true;
      return { ...d, mindTree: nextTree };
    });
    if (added) {
      setSelectedNodeIds([newId]);
      setEditingId(`node:${newId}`);
    }
  }, [applyDocUpdate, readOnly, t]);

  const toggleMindCollapse = useCallback((id: string) => {
    applyDocUpdate((cur) => {
      if (cur.kind !== 'mindmap' || !cur.mindTree || cur.mindTree.id === id) return cur;
      const list = cur.collapsedIds ?? [];
      const exists = list.includes(id);
      const next = exists ? list.filter((c) => c !== id) : [...list, id];
      return { ...cur, collapsedIds: next.length ? next : undefined };
    });
  }, [applyDocUpdate]);

  // Spatial actions
  const patchNodeData = useCallback((id: string, patch: Partial<CanvasStoredNodeData>) => {
    applyDocUpdate((cur) => {
      if (cur.kind === 'mindmap') return cur;
      const target = (cur.nodes ?? []).find((n) => n.id === id);
      if (!target) return cur;
      const keys = Object.keys(patch) as (keyof CanvasStoredNodeData)[];
      if (keys.every((k) => Object.is(target.data[k], patch[k]))) return cur;
      const nodes = (cur.nodes ?? []).map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n));
      return { ...cur, nodes };
    });
  }, [applyDocUpdate]);

  const toggleNodeLock = useCallback((id: string) => {
    applyDocUpdate((cur) => {
      if (cur.kind === 'mindmap') return cur;
      const nodes = (cur.nodes ?? []).map((n) =>
        n.id === id ? { ...n, data: { ...n.data, locked: n.data.locked ? undefined : true } } : n,
      );
      return { ...cur, nodes };
    });
  }, [applyDocUpdate]);

  const duplicateNodes = useCallback((ids: readonly string[]) => {
    const cur = docStateRef.current.doc;
    if (!cur || cur.kind === 'mindmap' || ids.length === 0 || readOnly) return;
    let createdIds: string[] = [];
    applyDocUpdate((d) => {
      const cloned = cloneCanvasSubgraph(
        d.nodes ?? [],
        d.edges ?? [],
        ids,
        { x: 28, y: 28 },
        () => makeId('n'),
        () => makeId('e'),
      );
      if (cloned.nodes.length === 0) return d;
      if ((d.nodes?.length ?? 0) + cloned.nodes.length > MAX_CANVAS_NODES) return d;
      if ((d.edges?.length ?? 0) + cloned.edges.length > MAX_CANVAS_EDGES) return d;
      createdIds = cloned.nodes.map((n) => n.id);
      return {
        ...d,
        nodes: [...(d.nodes ?? []), ...cloned.nodes],
        edges: [...(d.edges ?? []), ...cloned.edges],
      };
    });
    if (createdIds.length) setSelectedNodeIds(createdIds);
  }, [applyDocUpdate, readOnly]);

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
  }, [applyDocUpdate, readOnly, pinProtected]);

  const deleteByIds = useCallback((nodeIds: readonly string[], edgeIds: readonly string[]) => {
    if (readOnly) return;
    const cur = docStateRef.current.doc;
    if (!cur) return;
    const keepFocus =
      !document.activeElement ||
      document.activeElement === document.body ||
      !!hostRef.current?.contains(document.activeElement);
    if (cur.kind === 'mindmap') {
      const targets = nodeIds.filter((nid) => cur.mindTree && nid !== cur.mindTree.id);
      if (targets.length === 0 || !cur.mindTree) return;
      let focusId = cur.mindTree.id;
      applyDocUpdate((d) => {
        if (d.kind !== 'mindmap' || !d.mindTree) return d;
        let tree = d.mindTree;
        for (const target of targets) {
          const res = deleteMindNode(tree, target);
          tree = res.tree;
          focusId = res.focusId;
        }
        return { ...d, mindTree: tree };
      });
      setSelectedNodeIds([focusId]);
      if (keepFocus) hostRef.current?.focus({ preventScroll: true });
      return;
    }
    const delN = new Set(nodeIds);
    const delE = new Set(edgeIds);
    if (delN.size === 0 && delE.size === 0) return;
    applyDocUpdate((d) => {
      const stored = d.nodes ?? [];
      const byId = new Map(stored.map((n) => [n.id, n]));
      const remainingNodes = stored
        .filter((n) => !delN.has(n.id))
        .map((n) => {
          if (!n.parentId || !delN.has(n.parentId)) return n;
          const pos = absOrigin(n, byId);
          return {
            ...n,
            position: { x: Math.round(pos.x * 100) / 100, y: Math.round(pos.y * 100) / 100 },
            parentId: undefined,
            extent: undefined,
          };
        });
      const remainingEdges = (d.edges ?? []).filter(
        (e) => !delE.has(e.id) && !delN.has(e.source) && !delN.has(e.target),
      );
      return { ...d, nodes: remainingNodes, edges: remainingEdges };
    });
    setSelectedNodeIds([]);
    setSelectedEdgeIds([]);
    if (keepFocus) hostRef.current?.focus({ preventScroll: true });
  }, [applyDocUpdate, readOnly]);

  const patchEdgeData = useCallback((id: string, patch: Partial<CanvasStoredEdgeData>) => {
    applyDocUpdate((cur) => {
      if (cur.kind === 'mindmap') return cur;
      const target = (cur.edges ?? []).find((e) => e.id === id);
      if (!target) return cur;
      const curData = target.data ?? {};
      const keys = Object.keys(patch) as (keyof CanvasStoredEdgeData)[];
      if (keys.every((k) => Object.is(curData[k], patch[k]))) return cur;
      const edges = (cur.edges ?? []).map((e) =>
        e.id === id ? { ...e, data: { ...e.data, ...patch } } : e,
      );
      return { ...cur, edges };
    });
  }, [applyDocUpdate]);

  const addSpatialNodeAt = useCallback((type: SpatialCardOption, flowPos?: { x: number; y: number }) => {
    const cur = docStateRef.current.doc;
    if (!cur || cur.kind === 'mindmap' || readOnly) return;
    if ((cur.nodes?.length ?? 0) >= MAX_CANVAS_NODES) return;
    const size = defaultCardSize(type);
    const center = flowPos ?? (() => {
      const r = hostRef.current?.getBoundingClientRect();
      if (!r || !r.width || !r.height) return { x: 180, y: 140 };
      return rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    })();
    const nid = makeId('n');
    const newNode: CanvasStoredNode = {
      id: nid,
      type,
      position: {
        x: Math.round(center.x - size.width / 2),
        y: Math.round(center.y - size.height / 2),
      },
      width: size.width,
      height: size.height,
      data: defaultCardData(type, t),
    };
    let added = false;
    applyDocUpdate((d) => {
      if ((d.nodes?.length ?? 0) >= MAX_CANVAS_NODES) return d;
      added = true;
      return { ...d, nodes: [...(d.nodes ?? []), newNode] };
    });
    if (added) {
      setSelectedNodeIds([nid]);
      setSelectedEdgeIds([]);
    }
  }, [applyDocUpdate, readOnly, rf, t]);

  // Alignment & Group wrapping on multi-select
  const alignSelected = useCallback((axis: 'x' | 'y') => {
    if (selectedNodeIds.length < 2 || readOnly) return;
    const sel = new Set(selectedNodeIds);
    applyDocUpdate((d) => {
      const all = d.nodes ?? [];
      const byId = new Map(all.map((n) => [n.id, n]));
      const hasSelectedAncestor = (node: CanvasStoredNode): boolean => {
        let parentId = node.parentId;
        const seen = new Set<string>([node.id]);
        while (parentId && !seen.has(parentId)) {
          if (sel.has(parentId)) return true;
          seen.add(parentId);
          parentId = byId.get(parentId)?.parentId;
        }
        return false;
      };
      const targets = all.filter((n) => sel.has(n.id) && !n.data.locked && !hasSelectedAncestor(n));
      if (targets.length < 2) return d;
      const targetIds = new Set(targets.map((n) => n.id));
      const minAbs = Math.min(
        ...targets.map((n) => {
          const orig = absOrigin(n, byId);
          return axis === 'x' ? orig.x : orig.y;
        }),
      );
      const nodes = all.map((n) => {
        if (!targetIds.has(n.id)) return n;
        const parent = n.parentId ? byId.get(n.parentId) : undefined;
        const parentAbs = parent ? absOrigin(parent, byId) : { x: 0, y: 0 };
        const rawCoord = Math.round((minAbs - (axis === 'x' ? parentAbs.x : parentAbs.y)) * 100) / 100;
        const nextCoord = n.extent === 'parent' ? Math.max(0, rawCoord) : rawCoord;
        return { ...n, position: { ...n.position, [axis]: nextCoord } };
      });
      return { ...d, nodes };
    });
  }, [selectedNodeIds, readOnly, applyDocUpdate]);

  const wrapSelectedInGroup = useCallback(() => {
    if (selectedNodeIds.length < 2 || readOnly) return;
    const sel = new Set(selectedNodeIds);
    const gid = makeId('g');
    let wrapped = false;
    applyDocUpdate((d) => {
      if ((d.nodes?.length ?? 0) >= MAX_CANVAS_NODES) return d;
      const targets = (d.nodes ?? []).filter((n) => sel.has(n.id) && n.type !== 'groupBox' && !n.parentId);
      if (targets.length === 0) return d;
      wrapped = true;
      const minX = Math.min(...targets.map((n) => n.position.x)) - 28;
      const minY = Math.min(...targets.map((n) => n.position.y)) - 44;
      const maxX = Math.max(...targets.map((n) => n.position.x + (n.width ?? 220))) + 28;
      const maxY = Math.max(...targets.map((n) => n.position.y + (n.height ?? 130))) + 28;
      const groupNode: CanvasStoredNode = {
        id: gid,
        type: 'groupBox',
        position: { x: Math.round(minX), y: Math.round(minY) },
        width: Math.max(240, Math.round(maxX - minX)),
        height: Math.max(180, Math.round(maxY - minY)),
        data: { label: t('canvas.tools.groupBox') },
      };
      const updated = (d.nodes ?? []).map((n) =>
        targets.some((tn) => tn.id === n.id)
          ? {
              ...n,
              parentId: gid,
              extent: 'parent' as const,
              position: { x: Math.round(n.position.x - minX), y: Math.round(n.position.y - minY) },
            }
          : n,
      );
      return { ...d, nodes: [groupNode, ...updated] };
    });
    if (wrapped) setSelectedNodeIds([gid]);
  }, [selectedNodeIds, readOnly, applyDocUpdate, t]);

  // React Flow event handlers
  const resizingDirtyRef = useRef(false);

  const onNodesChange = useCallback((changes: NodeChangeset<CanvasFlowNode>) => {
    const selChanges = changes.getByType('select');
    if (selChanges.length > 0) {
      setSelectedNodeIds((prev) => {
        const s = new Set(prev);
        for (const sc of selChanges) {
          if (sc.selected) s.add(sc.id);
          else s.delete(sc.id);
        }
        return [...s];
      });
    }

    const removedIds = changes.getByType('remove').map((c) => c.id);
    if (removedIds.length > 0) {
      deleteByIds(removedIds, []);
      return;
    }

    const next = changes.applyTo(liveNodesRef.current);
    liveNodesRef.current = next;
    setLiveNodes(next);

    const dimChanges = changes.getByType('dimensions');
    if (dimChanges.some((c) => c.resizing === true)) {
      resizingDirtyRef.current = true;
    }
    const endedResize = dimChanges.some((c) => c.resizing === false);
    if (endedResize && resizingDirtyRef.current && docStateRef.current.doc?.kind !== 'mindmap') {
      resizingDirtyRef.current = false;
      applyDocUpdate((d) => ({ ...d, nodes: flowNodesToStored(next, d.nodes ?? []) }));
    }
  }, [deleteByIds, applyDocUpdate]);

  const onEdgesChange = useCallback((changes: EdgeChangeset<CanvasFlowEdge>) => {
    const selChanges = changes.getByType('select');
    if (selChanges.length > 0) {
      setSelectedEdgeIds((prev) => {
        const s = new Set(prev);
        for (const sc of selChanges) {
          if (sc.selected) s.add(sc.id);
          else s.delete(sc.id);
        }
        return [...s];
      });
    }
    const removed = changes.getByType('remove').map((c) => c.id);
    if (removed.length > 0) {
      deleteByIds([], removed);
    }
  }, [deleteByIds]);

  const onConnect = useCallback((connection: Connection) => {
    if (readOnly || !connection.source || !connection.target) return;
    applyDocUpdate((d) => {
      if (d.kind === 'mindmap' || (d.edges?.length ?? 0) >= MAX_CANVAS_EDGES) return d;
      const curve = defaultEdgeCurve(d.kind);
      const newEdge: CanvasStoredEdge = {
        id: makeId('e'),
        source: connection.source,
        target: connection.target,
        ...(connection.sourceHandle !== undefined ? { sourceHandle: connection.sourceHandle } : {}),
        ...(connection.targetHandle !== undefined ? { targetHandle: connection.targetHandle } : {}),
        type: 'smart',
        data: { curve, arrow: true },
      };
      return { ...d, edges: [...(d.edges ?? []), newEdge] };
    });
  }, [readOnly, applyDocUpdate]);

  const onConnectEnd: OnConnectEnd = useCallback((event, connectionState) => {
    setIsConnecting(false);
    const cur = docStateRef.current.doc;
    if (readOnly || !cur || cur.kind === 'mindmap') return;
    if ((cur.nodes?.length ?? 0) >= MAX_CANVAS_NODES || (cur.edges?.length ?? 0) >= MAX_CANVAS_EDGES) return;
    if (connectionState.isValid || !connectionState.fromNode) return;
    const fromId = connectionState.fromNode.id;
    const fromHandle = connectionState.fromHandle?.id;
    const target = event.target as Element | null;
    if (!target || !target.closest('.react-flow__pane')) return;

    const pt =
      'changedTouches' in event && event.changedTouches[0]
        ? { x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY }
        : 'clientX' in event
          ? { x: event.clientX, y: event.clientY }
          : null;
    if (!pt) return;

    const flowPos = rf.screenToFlowPosition(pt);
    const size = defaultCardSize('richNote');
    const newId = makeId('n');
    let added = false;
    applyDocUpdate((d) => {
      if (d.kind === 'mindmap' || (d.nodes?.length ?? 0) >= MAX_CANVAS_NODES || (d.edges?.length ?? 0) >= MAX_CANVAS_EDGES) return d;
      added = true;
      const newNode: CanvasStoredNode = {
        id: newId,
        type: 'richNote',
        position: { x: Math.round(flowPos.x - size.width / 2), y: Math.round(flowPos.y - size.height / 2) },
        width: size.width,
        height: size.height,
        data: defaultCardData('richNote', t),
      };
      const newEdge: CanvasStoredEdge = {
        id: makeId('e'),
        source: fromId,
        target: newId,
        ...(fromHandle ? { sourceHandle: fromHandle } : {}),
        targetHandle: oppositeHandle(fromHandle),
        type: 'smart',
        data: { curve: defaultEdgeCurve(d.kind), arrow: true },
      };
      return { ...d, nodes: [...(d.nodes ?? []), newNode], edges: [...(d.edges ?? []), newEdge] };
    });
    if (added) {
      setSelectedNodeIds([newId]);
      setEditingId(`node:${newId}:title`);
    }
  }, [readOnly, rf, applyDocUpdate, t]);

  const onReconnect: OnReconnect<CanvasFlowEdge> = useCallback((oldEdge, newConn) => {
    if (readOnly || !newConn.source || !newConn.target) return;
    applyDocUpdate((d) => {
      if (d.kind === 'mindmap') return d;
      const edges = (d.edges ?? []).map((e) =>
        e.id === oldEdge.id
          ? {
              ...e,
              source: newConn.source,
              target: newConn.target,
              ...(newConn.sourceHandle !== undefined ? { sourceHandle: newConn.sourceHandle } : {}),
              ...(newConn.targetHandle !== undefined ? { targetHandle: newConn.targetHandle } : {}),
            }
          : e,
      );
      return { ...d, edges };
    });
  }, [readOnly, applyDocUpdate]);

  const onNodeDrag = useCallback((_e: unknown, dragged: CanvasFlowNode) => {
    setIsDragging(true);
    const curDoc = docStateRef.current.doc;
    if (!curDoc) return;
    if (curDoc.kind === 'mindmap') {
      const dwMind = dragged.measured?.width ?? dragged.width ?? 140;
      const dhMind = dragged.measured?.height ?? dragged.height ?? 40;
      const cx = dragged.position.x + dwMind / 2;
      const cy = dragged.position.y + dhMind / 2;
      const hit = (mindLayout?.nodes ?? []).find((candidate) => {
        if (candidate.id === dragged.id) return false;
        return (
          cx >= candidate.x - 16 &&
          cx <= candidate.x + candidate.width + 16 &&
          cy >= candidate.y - 12 &&
          cy <= candidate.y + candidate.height + 12
        );
      });
      setDropTargetId(hit?.id ?? null);
      return;
    }

    // Magnetic alignment guides in spatial mode using absolute coordinates and measured dimensions.
    const currentNodes = liveNodesRef.current;
    const liveAsStored: CanvasStoredNode[] = currentNodes.map((fn) => ({
      id: fn.id,
      type: (fn.type as CanvasNodeType) ?? 'richNote',
      position: fn.position,
      width: fn.measured?.width ?? fn.width,
      height: fn.measured?.height ?? fn.height,
      parentId: fn.parentId,
      data: fn.data as CanvasStoredNodeData,
    }));
    const liveById = new Map(liveAsStored.map((n) => [n.id, n]));
    const draggedStored = liveById.get(dragged.id) ?? {
      id: dragged.id,
      type: 'richNote' as CanvasNodeType,
      position: dragged.position,
      parentId: dragged.parentId,
      data: {},
    };
    const dPos = absOrigin({ ...draggedStored, position: dragged.position }, liveById);
    const dw = dragged.measured?.width ?? dragged.width ?? 220;
    const dh = dragged.measured?.height ?? dragged.height ?? 130;
    const dcx = dPos.x + dw / 2;
    const dcy = dPos.y + dh / 2;
    let gx: number | undefined;
    let gy: number | undefined;
    const isDescendant = (candidateId: string): boolean => {
      let pid = liveById.get(candidateId)?.parentId;
      const seen = new Set<string>([candidateId]);
      while (pid && !seen.has(pid)) {
        if (pid === dragged.id) return true;
        seen.add(pid);
        pid = liveById.get(pid)?.parentId;
      }
      return false;
    };
    const rect = hostRef.current?.getBoundingClientRect();
    for (const other of currentNodes) {
      if (other.id === dragged.id || isDescendant(other.id)) continue;
      const oStored = liveById.get(other.id);
      const oPos = oStored ? absOrigin(oStored, liveById) : other.position;
      const ow = other.measured?.width ?? other.width ?? 220;
      const oh = other.measured?.height ?? other.height ?? 130;
      if (rect) {
        if (Math.abs(oPos.x - dPos.x) < 6) {
          gx = rf.flowToScreenPosition(oPos).x - rect.left;
        } else if (Math.abs(oPos.x + ow / 2 - dcx) < 6) {
          gx = rf.flowToScreenPosition({ x: oPos.x + ow / 2, y: oPos.y }).x - rect.left;
        }
        if (Math.abs(oPos.y - dPos.y) < 6) {
          gy = rf.flowToScreenPosition(oPos).y - rect.top;
        } else if (Math.abs(oPos.y + oh / 2 - dcy) < 6) {
          gy = rf.flowToScreenPosition({ x: oPos.x, y: oPos.y + oh / 2 }).y - rect.top;
        }
      }
    }
    setGuides(gx !== undefined || gy !== undefined ? { x: gx, y: gy } : {});
  }, [mindLayout, rf]);

  const onNodeDragStop = useCallback((_e: unknown, dragged: CanvasFlowNode) => {
    setIsDragging(false);
    setGuides({});
    const curDoc = docStateRef.current.doc;
    if (!curDoc || readOnly) {
      setDropTargetId(null);
      return;
    }
    if (curDoc.kind === 'mindmap') {
      const targetId = dropTargetId;
      setDropTargetId(null);
      if (targetId && targetId !== dragged.id && curDoc.mindTree) {
        const dwMind = dragged.measured?.width ?? dragged.width ?? 140;
        const dropSide = dragged.position.x + dwMind / 2 < 0 ? 'left' : 'right';
        let updated = false;
        applyDocUpdate((d) => {
          if (d.kind !== 'mindmap' || !d.mindTree) return d;
          const nextTree = reparentMindNode(d.mindTree, dragged.id, targetId, dropSide);
          if (nextTree === d.mindTree) return d;
          updated = true;
          const nextCollapsed = (d.collapsedIds ?? []).filter((cid) => cid !== targetId);
          return {
            ...d,
            mindTree: nextTree,
            ...(nextCollapsed.length ? { collapsedIds: nextCollapsed } : { collapsedIds: undefined }),
          };
        });
        if (!updated) setLiveNodes(computedFlowNodes);
      } else {
        // Snap node back cleanly to deterministic tree position
        setLiveNodes(computedFlowNodes);
      }
      return;
    }

    applyDocUpdate((d) => {
      const prev = d.nodes ?? [];
      const next = flowNodesToStored(liveNodesRef.current, prev);
      const unchanged =
        next.length === prev.length &&
        next.every((n, i) => {
          const p = prev[i];
          return (
            !!p &&
            n.id === p.id &&
            n.position.x === p.position.x &&
            n.position.y === p.position.y &&
            n.parentId === p.parentId
          );
        });
      return unchanged ? d : { ...d, nodes: next };
    });
  }, [readOnly, dropTargetId, applyDocUpdate, computedFlowNodes]);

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
      // Zoom in on the edited node when zoomed out so a phone user never types
      // inside a 49x14 px box (SE-31).
      const nodeId = targetKey.startsWith('node:') ? targetKey.split(':')[1] : null;
      if (nodeId && typeof rf.getZoom === 'function' && rf.getZoom() < 1) {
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
    storePicture,
  }), [
    readOnly, editingId, selectedNodeIds.length, ctxMenuOpen, dropTargetId,
    stopEdit, registerActiveCommit,
    updateMindLabel, addMindChildNode, toggleMindCollapse,
    patchNodeData, duplicateNodes, deleteByIds, toggleNodeLock,
    patchEdgeData, onOpenLink, lookupNote, loadPicture, storePicture,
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
        onFitView={() => void rf.fitView({ padding: '14%', maxZoom: 1.15, duration: 180 })}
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
          fitViewOptions={{ padding: '14%', maxZoom: 1.15 }}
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
