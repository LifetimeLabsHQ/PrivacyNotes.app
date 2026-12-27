/**
 * Node and board actions of `CanvasFlow.tsx`. Each hook is called where its hooks stood in
 * the component, so the hook order is unchanged; refs and setters come in from the shell.
 */
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { pictureDelivery } from '../pictureDelivery';
import type { ReactFlowInstance } from '@xyflow/react';
import type { TFunction } from 'i18next';
import {
  absOrigin, cloneCanvasSubgraph, MAX_CANVAS_EDGES, MAX_CANVAS_NODES, MAX_CANVAS_TREE_DEPTH,
  type CanvasDoc, type CanvasStoredEdgeData, type CanvasStoredNode, type CanvasStoredNodeData,
} from './doc';
import {
  addMindChild, addMindSibling, deleteMindNode, findMindNode, mindTreeStats, updateMindNode,
} from './mindLayout';
import { defaultCardData, defaultCardSize, makeId } from './flowConvert';
import type { CanvasFlowNode } from './nodes';
import type { CanvasFlowEdge } from './SmartEdge';
import type { SpatialCardOption } from './CanvasToolbar';

export interface CanvasDocState {
  doc: CanvasDoc | null;
  past: CanvasDoc[];
  future: CanvasDoc[];
}

export type ApplyDocUpdate = (updater: (cur: CanvasDoc) => CanvasDoc, recordUndo?: boolean) => void;

const useBoardPicture = pictureDelivery<{ id: string; previous?: string; src: string; alt: string }>();

export function useCanvasNodeActions({
  noteId, activeIdRef, flushRef, storePicture,
  readOnly,
  t,
  applyDocUpdate,
  docStateRef,
  setSelectedNodeIds,
  setEditingId,
}: {
  noteId: string;
  activeIdRef: RefObject<string>;
  flushRef?: RefObject<(() => void) | null>;
  storePicture?: (file: File) => Promise<string | null>;
  readOnly: boolean;
  t: TFunction<'notes'>;
  applyDocUpdate: ApplyDocUpdate;
  docStateRef: RefObject<CanvasDocState>;
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setEditingId: Dispatch<SetStateAction<string | null>>;
}) {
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
  }, [applyDocUpdate, readOnly, t, docStateRef, setSelectedNodeIds, setEditingId]);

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
  }, [applyDocUpdate, readOnly, t, docStateRef, setSelectedNodeIds, setEditingId]);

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
  }, [applyDocUpdate, readOnly, docStateRef, setSelectedNodeIds]);

  const beginPicture = useBoardPicture(flushRef, noteId, ({ id, previous, src, alt }) => {
    const target = docStateRef.current.doc?.nodes?.find(n => n.id === id);
    if (activeIdRef.current === noteId && target?.type === 'media' && target.data.src === previous) {
      patchNodeData(id, { src, alt });
    }
  });
  const setNodePicture = useCallback(async (id: string, file: File) => {
    const target = docStateRef.current.doc?.nodes?.find(n => n.id === id);
    if (!storePicture || readOnly || target?.type !== 'media') return;
    const finish = beginPicture(id);
    if (!finish) return;
    const src = await storePicture(file);
    finish(src ? { id, previous: target.data.src, src, alt: file.name } : undefined);
  }, [beginPicture, docStateRef, readOnly, storePicture]);

  return {
    updateMindLabel, addMindChildNode, addMindSiblingNode, toggleMindCollapse,
    patchNodeData, toggleNodeLock, duplicateNodes, setNodePicture,
  };
}

export function useCanvasBoardActions({
  readOnly,
  rf,
  t,
  applyDocUpdate,
  docStateRef,
  hostRef,
  selectedNodeIds,
  setSelectedNodeIds,
  setSelectedEdgeIds,
}: {
  readOnly: boolean;
  rf: ReactFlowInstance<CanvasFlowNode, CanvasFlowEdge>;
  t: TFunction<'notes'>;
  applyDocUpdate: ApplyDocUpdate;
  docStateRef: RefObject<CanvasDocState>;
  hostRef: RefObject<HTMLDivElement | null>;
  selectedNodeIds: string[];
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeIds: Dispatch<SetStateAction<string[]>>;
}) {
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
  }, [applyDocUpdate, readOnly, docStateRef, hostRef, setSelectedNodeIds, setSelectedEdgeIds]);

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
  }, [applyDocUpdate, readOnly, rf, t, docStateRef, hostRef, setSelectedNodeIds, setSelectedEdgeIds]);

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
  }, [selectedNodeIds, readOnly, applyDocUpdate, t, setSelectedNodeIds]);

  return { deleteByIds, patchEdgeData, addSpatialNodeAt, alignSelected, wrapSelectedInGroup };
}
