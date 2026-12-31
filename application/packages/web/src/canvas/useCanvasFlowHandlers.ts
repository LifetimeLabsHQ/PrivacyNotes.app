/**
 * The xyflow event handlers of `CanvasFlow.tsx`, called where they stood in the component
 * so the hook order is unchanged. Type-only `@xyflow/react` imports; refs come from the shell.
 */
import { useCallback, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type {
  Connection, EdgeChangeset, NodeChangeset, OnConnectEnd, OnReconnect, ReactFlowInstance,
} from '@xyflow/react';
import type { TFunction } from 'i18next';
import {
  absOrigin, MAX_CANVAS_EDGES, MAX_CANVAS_NODES,
  type CanvasNodeType, type CanvasStoredEdge, type CanvasStoredNode, type CanvasStoredNodeData,
} from './doc';
import { reparentMindNode, type MindLayoutResult } from './mindLayout';
import {
  defaultCardData, defaultCardSize, defaultEdgeCurve, flowNodesToStored, makeId, oppositeHandle,
} from './flowConvert';
import type { CanvasFlowNode } from './nodes';
import type { CanvasFlowEdge } from './SmartEdge';
import type { ApplyDocUpdate, CanvasDocState } from './useCanvasActions';

// A collapsed child or undone copy no longer gets deselection events from xyflow.
// Forget its selection before another command can target it, even after Redo.
export function useCanvasSelection(items: readonly { id: string }[] | undefined) {
  const [ids, setIds] = useState<string[]>([]);
  const visible = useMemo(() => {
    if (!ids.length) return ids;
    const available = new Set(items?.map(item => item.id));
    const kept = ids.filter(id => available.has(id));
    return kept.length === ids.length ? ids : kept;
  }, [ids, items]);
  if (visible !== ids) setIds(visible);
  return [visible, setIds] as const;
}

export function useCanvasFlowHandlers({
  readOnly,
  rf,
  t,
  applyDocUpdate,
  deleteByIds,
  docStateRef,
  liveNodesRef,
  setLiveNodes,
  hostRef,
  mindLayout,
  computedFlowNodes,
  dropTargetId,
  setSelectedNodeIds,
  setSelectedEdgeIds,
  setEditingId,
  setIsConnecting,
  setIsDragging,
  setDropTargetId,
  setGuides,
}: {
  readOnly: boolean;
  rf: ReactFlowInstance<CanvasFlowNode, CanvasFlowEdge>;
  t: TFunction<'notes'>;
  applyDocUpdate: ApplyDocUpdate;
  deleteByIds: (nodeIds: readonly string[], edgeIds: readonly string[]) => void;
  docStateRef: RefObject<CanvasDocState>;
  liveNodesRef: RefObject<CanvasFlowNode[]>;
  setLiveNodes: Dispatch<SetStateAction<CanvasFlowNode[]>>;
  hostRef: RefObject<HTMLDivElement | null>;
  mindLayout: MindLayoutResult | null;
  computedFlowNodes: CanvasFlowNode[];
  dropTargetId: string | null;
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeIds: Dispatch<SetStateAction<string[]>>;
  setEditingId: Dispatch<SetStateAction<string | null>>;
  setIsConnecting: Dispatch<SetStateAction<boolean>>;
  setIsDragging: Dispatch<SetStateAction<boolean>>;
  setDropTargetId: Dispatch<SetStateAction<string | null>>;
  setGuides: Dispatch<SetStateAction<{ x?: number; y?: number }>>;
}) {
  // React Flow event handlers
  const resizingDirtyRef = useRef(false);

  const commitPositions = useCallback(() => {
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
  }, [applyDocUpdate, liveNodesRef]);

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
    } else if (!resizingDirtyRef.current && docStateRef.current.doc?.kind !== 'mindmap' &&
        changes.getByType('position').some(c => c.position && c.dragging === false)) {
      // Keyboard moves have no drag-stop callback. A matching pointer stop is a no-op.
      commitPositions();
    }
  }, [deleteByIds, applyDocUpdate, setSelectedNodeIds, liveNodesRef, setLiveNodes, docStateRef, commitPositions]);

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
  }, [deleteByIds, setSelectedEdgeIds]);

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
  }, [readOnly, rf, applyDocUpdate, t, setIsConnecting, docStateRef, setSelectedNodeIds, setEditingId]);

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
  }, [mindLayout, rf, setIsDragging, docStateRef, setDropTargetId, liveNodesRef, hostRef, setGuides]);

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
        setLiveNodes(computedFlowNodes);
      }
      return;
    }

    commitPositions();
  }, [readOnly, dropTargetId, applyDocUpdate, computedFlowNodes, setIsDragging, setGuides, docStateRef, setDropTargetId, setLiveNodes, commitPositions]);

  return { onNodesChange, onEdgesChange, onConnect, onConnectEnd, onReconnect, onNodeDrag, onNodeDragStop };
}
