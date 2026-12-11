import type { Dispatch, KeyboardEvent as ReactKeyboardEvent, MutableRefObject, SetStateAction } from 'react';
import { parseGraphSelectionId } from '../graphModel';
import type { ForceSimulation } from '../graphPhysics';
import { isLinkableNode } from './geometry';
import type { CameraState, CanvasNode, CanvasSize, CursorStyle, GraphLookup, LinkDragState } from './types';

export interface CanvasKeyboardContext {
  nodes: readonly CanvasNode[];
  selectedId: string | null;
  simRef: MutableRefObject<ForceSimulation | null>;
  lookupRef: MutableRefObject<GraphLookup>;
  linkDragRef: MutableRefObject<LinkDragState | null>;
  sizeRef: MutableRefObject<CanvasSize>;
  cameraRef: MutableRefObject<CameraState>;
  scheduleDrawRef: MutableRefObject<() => void>;
  zoomBy: (factor: number, centerX?: number, centerY?: number) => void;
  fitGraph: (animate?: boolean) => void;
  worldToScreen: (wx: number, wy: number) => { x: number; y: number };
  setHoveredTarget: (id: string | null) => void;
  setCursorStyle: Dispatch<SetStateAction<CursorStyle>>;
  onSelectNode: (id: string | null) => void;
  onOpenNode: (id: string, opts?: { newTab?: boolean }) => void;
  onExpandFolderHub?: (folderId: string) => void;
}

export function handleCanvasKeyDown(
  e: ReactKeyboardEvent<HTMLCanvasElement>,
  ctx: CanvasKeyboardContext,
): void {
  const {
    nodes,
    selectedId,
    simRef,
    lookupRef,
    linkDragRef,
    sizeRef,
    cameraRef,
    scheduleDrawRef,
    zoomBy,
    fitGraph,
    worldToScreen,
    setHoveredTarget,
    setCursorStyle,
    onSelectNode,
    onOpenNode,
    onExpandFolderHub,
  } = ctx;

  if (e.key === '+' || e.key === '=') {
    e.preventDefault();
    zoomBy(1.18);
    return;
  }
  if (e.key === '-' || e.key === '_') {
    e.preventDefault();
    zoomBy(0.84);
    return;
  }
  if (e.key === '0') {
    e.preventDefault();
    fitGraph(true);
    return;
  }
  if (e.key === 'Escape') {
    if (linkDragRef.current) {
      e.preventDefault();
      e.stopPropagation();
      linkDragRef.current = null;
      setHoveredTarget(null);
      setCursorStyle('grab');
      scheduleDrawRef.current();
      return;
    }
    if (selectedId !== null) {
      e.preventDefault();
      e.stopPropagation();
      onSelectNode(null);
    }
    return;
  }
  if (e.key === 'Enter' && selectedId) {
    const sel = lookupRef.current.byId.get(selectedId);
    if (!sel) return;
    e.preventDefault();
    if (sel.kind === 'folderHub') {
      const parsed = parseGraphSelectionId(sel.id);
      onExpandFolderHub?.(sel.folderId ?? (parsed.kind === 'folder' ? parsed.folderId : sel.id));
    } else if (isLinkableNode(sel)) {
      onOpenNode(sel.id, { newTab: e.altKey });
    }
    return;
  }

  const dirMap: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  const dir = dirMap[e.key];
  if (!dir) return;
  e.preventDefault();

  const sim = simRef.current;
  if (!sim || nodes.length === 0) return;

  if (!selectedId || !lookupRef.current.byId.has(selectedId)) {
    let best = nodes[0]!;
    for (const n of nodes) {
      if (n.degree > best.degree) best = n;
    }
    onSelectNode(best.id);
    return;
  }

  const curBody = sim.getPositions().get(selectedId);
  if (!curBody) return;
  const [dxDir, dyDir] = dir;

  const pickNearest = (candidateIds: Iterable<string>): string | null => {
    let bestId: string | null = null;
    let bestScore = Infinity;
    for (const cid of candidateIds) {
      if (cid === selectedId) continue;
      const b = sim.getPositions().get(cid);
      if (!b) continue;
      const vx = b.x - curBody.x;
      const vy = b.y - curBody.y;
      const dist = Math.hypot(vx, vy);
      if (dist < 0.001) continue;
      const cos = (vx * dxDir + vy * dyDir) / dist;
      if (cos < 0.25) continue;
      // Prefer tightly aligned and closer candidates
      const score = dist / (cos * cos);
      if (score < bestScore) {
        bestScore = score;
        bestId = cid;
      }
    }
    return bestId;
  };

  const connected = lookupRef.current.adj.get(selectedId);
  const nextId = (connected ? pickNearest(connected) : null) ?? pickNearest(nodes.map((n) => n.id));
  if (nextId) {
    onSelectNode(nextId);
    const nb = sim.getPositions().get(nextId);
    if (nb) {
      const s = worldToScreen(nb.x, nb.y);
      const { width, height } = sizeRef.current;
      if (s.x < 48 || s.x > width - 48 || s.y < 48 || s.y > height - 48) {
        cameraRef.current.panX -= s.x - width / 2;
        cameraRef.current.panY -= s.y - height / 2;
        scheduleDrawRef.current();
      }
    }
  }
}
