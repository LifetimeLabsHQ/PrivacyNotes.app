/**
 * React Context carrying live canvas callbacks and injected `@xyflow/react`
 * runtime primitives so custom node and edge components stay completely free
 * of direct `@xyflow/react` runtime imports and never place functions inside
 * `node.data` / `edge.data`. Keeps `nodeTypes` and `edgeTypes` as static
 * module constants that never remount mid-edit.
 */
import { createContext, useContext, useEffect, useRef } from 'react';
import type { CanvasStoredEdgeData, CanvasStoredNodeData } from './doc';

export interface NoteEmbedPreview {
  id: string;
  title: string;
  excerpt: string;
  locked: boolean;
}

export interface XyFlowRuntime {
  Handle: typeof import('@xyflow/react').Handle;
  NodeResizer: typeof import('@xyflow/react').NodeResizer;
  NodeToolbar: typeof import('@xyflow/react').NodeToolbar;
  BaseEdge: typeof import('@xyflow/react').BaseEdge;
  EdgeLabelRenderer: typeof import('@xyflow/react').EdgeLabelRenderer;
  Position: typeof import('@xyflow/react').Position;
  MarkerType: typeof import('@xyflow/react').MarkerType;
  getBezierPath: typeof import('@xyflow/react').getBezierPath;
  getSmoothStepPath: typeof import('@xyflow/react').getSmoothStepPath;
  getStraightPath: typeof import('@xyflow/react').getStraightPath;
}

export interface CanvasCallbacksValue {
  xy: XyFlowRuntime | null;
  readOnly: boolean;
  editingId: string | null;
  multiSelectCount: number;
  ctxMenuOpen: boolean;
  dropTargetId: string | null;
  startEdit: (targetKey: string) => void;
  stopEdit: () => void;
  registerActiveCommit: (editKey: string, fn: (() => void) | null) => void;

  // Mind map callbacks
  updateMindLabel: (id: string, label: string) => void;
  addMindChild: (parentId: string, preferredSide?: 'left' | 'right') => void;
  toggleMindCollapse: (id: string) => void;

  // Spatial node callbacks
  patchNodeData: (id: string, patch: Partial<CanvasStoredNodeData>) => void;
  duplicateNode: (id: string) => void;
  deleteNode: (id: string) => void;
  toggleNodeLock: (id: string) => void;

  // Edge callbacks
  patchEdgeData: (id: string, patch: Partial<CanvasStoredEdgeData>) => void;
  deleteEdge: (id: string) => void;

  // App integrations (handed down from CanvasItem -> NotesView, never imported by CanvasFlow)
  onOpenLink: (link: string) => void;
  lookupNote?: (title: string) => NoteEmbedPreview | null;
  loadPicture?: (src: string) => Promise<string | null>;
  setNodePicture?: (id: string, file: File) => Promise<void>;
}

/**
 * How the whole board fits the view: on open (the `fitViewOptions` prop) and
 * from the toolbar. One stable object, because xyflow copies a new prop
 * object into its store over the options of a fit `rf.fitView` queued, and an
 * inline one turned the zoom onto an edited card into a fit of the whole
 * board (#1255).
 */
export const BOARD_FIT = { padding: '14%', maxZoom: 1.15 } as const;

const noop = () => {};
const noopAsyncNull = async () => null;

export const CanvasCallbacksContext = createContext<CanvasCallbacksValue>({
  xy: null,
  readOnly: true,
  editingId: null,
  multiSelectCount: 0,
  ctxMenuOpen: false,
  dropTargetId: null,
  startEdit: noop,
  stopEdit: noop,
  registerActiveCommit: noop,
  updateMindLabel: noop,
  addMindChild: noop,
  toggleMindCollapse: noop,
  patchNodeData: noop,
  duplicateNode: noop,
  deleteNode: noop,
  toggleNodeLock: noop,
  patchEdgeData: noop,
  deleteEdge: noop,
  onOpenLink: noop,
  loadPicture: noopAsyncNull,
  setNodePicture: undefined,
});

export function useCanvasCallbacks(): CanvasCallbacksValue {
  return useContext(CanvasCallbacksContext);
}

/** Register the currently active node/edge commit callback so unmount/blur flushes capture mid-edit text. */
export function useRegisterActiveCommit(active: boolean, editKey: string, commitFn: () => void): void {
  const { registerActiveCommit } = useCanvasCallbacks();
  const latestRef = useRef(commitFn);
  latestRef.current = commitFn;
  useEffect(() => {
    if (!active) return;
    registerActiveCommit(editKey, () => latestRef.current());
    return () => registerActiveCommit(editKey, null);
  }, [active, editKey, registerActiveCommit]);
}
