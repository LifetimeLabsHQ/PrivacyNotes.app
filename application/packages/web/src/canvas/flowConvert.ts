/**
 * Pure helpers of `CanvasFlow.tsx`, kept apart so the component file stays readable.
 * Type-only `@xyflow/react` imports here; the runtime import stays in `CanvasFlow.tsx`.
 */
import type { MarkerType as MarkerTypeValue } from '@xyflow/react';
import {
  DEFAULT_SWATCH_HEX,
  type CanvasEdgeCurve, type CanvasKind, type CanvasNodeType,
  type CanvasStoredEdge, type CanvasStoredNode, type CanvasStoredNodeData,
} from './doc';
import { accentVar, type CanvasFlowNode } from './nodes';
import type { CanvasFlowEdge } from './SmartEdge';
import type { SpatialCardOption } from './CanvasToolbar';

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function defaultCardSize(type: SpatialCardOption): { width: number; height: number } {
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

export function defaultCardData(type: SpatialCardOption, t: (k: string) => string): CanvasStoredNodeData {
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

export function defaultEdgeCurve(kind: CanvasKind): CanvasEdgeCurve {
  if (kind === 'flowchart' || kind === 'orgchart' || kind === 'familytree') return 'step';
  if (kind === 'storyboard' || kind === 'timeline') return 'straight';
  return 'bezier';
}

export function oppositeHandle(handle: string | null | undefined): string {
  switch (handle) {
    case 'bottom': return 'top';
    case 'top': return 'bottom';
    case 'right': return 'left';
    case 'left': return 'right';
    default: return 'top';
  }
}

export function storedNodeToFlow(n: CanvasStoredNode, selectedIds: ReadonlySet<string>, readOnly: boolean): CanvasFlowNode {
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

export function storedEdgeToFlow(e: CanvasStoredEdge, selectedIds: ReadonlySet<string>, markerClosed: MarkerTypeValue): CanvasFlowEdge {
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

export function flowNodesToStored(flowNodes: readonly CanvasFlowNode[], prevStored: readonly CanvasStoredNode[]): CanvasStoredNode[] {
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
