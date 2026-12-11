import type { Dispatch, MouseEvent as ReactMouseEvent, MutableRefObject, PointerEvent as ReactPointerEvent, SetStateAction } from 'react';
import { parseGraphSelectionId, type SavedNodePosition } from '../graphModel';
import type { ForceSimulation } from '../graphPhysics';
import {
  DOUBLE_CLICK_MS,
  DRAG_THRESHOLD_MOUSE_PX,
  DRAG_THRESHOLD_TOUCH_PX,
  isLinkableNode,
  toPositionsMap,
} from './geometry';
import type { CameraAnimation, CameraState, CanvasNode, CursorStyle, GraphCanvasLiveProps, GraphLookup, HoverTipState, LastClickState, LinkDragState, LongPressState, NodeDragState, PanDragState, PinchState } from './types';

export interface CanvasPointerContext {
  canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  simRef: MutableRefObject<ForceSimulation | null>;
  cameraRef: MutableRefObject<CameraState>;
  cameraAnimRef: MutableRefObject<CameraAnimation | null>;
  propsRef: MutableRefObject<GraphCanvasLiveProps>;
  lookupRef: MutableRefObject<GraphLookup>;
  activePointersRef: MutableRefObject<Map<number, { x: number; y: number }>>;
  pinchRef: MutableRefObject<PinchState | null>;
  nodeDragRef: MutableRefObject<NodeDragState | null>;
  panDragRef: MutableRefObject<PanDragState | null>;
  linkDragRef: MutableRefObject<LinkDragState | null>;
  lastClickRef: MutableRefObject<LastClickState | null>;
  longPressRef: MutableRefObject<LongPressState | null>;
  longPressFiredRef: MutableRefObject<boolean>;
  hoverTipNodeIdRef: MutableRefObject<string | null>;
  scheduleDrawRef: MutableRefObject<() => void>;
  worldToScreen: (wx: number, wy: number) => { x: number; y: number };
  screenToWorld: (sx: number, sy: number) => { x: number; y: number };
  hitNodeAt: (sx: number, sy: number) => CanvasNode | null;
  zoomBy: (factor: number, centerX?: number, centerY?: number) => void;
  setHoveredTarget: (id: string | null) => void;
  cancelLongPress: () => void;
  clearHoverTip: () => void;
  abortNodeDrag: () => void;
  setHoverTip: Dispatch<SetStateAction<HoverTipState | null>>;
  setCursorStyle: Dispatch<SetStateAction<CursorStyle>>;
  onSelectNode: (id: string | null) => void;
  onOpenNode: (id: string, opts?: { newTab?: boolean }) => void;
  onExpandFolderHub?: (folderId: string) => void;
  onCreateLink?: (sourceId: string, targetId: string) => void;
  onNodeContextMenu?: (nodeId: string, clientX: number, clientY: number) => void;
  onPositionsSettled?: (positions: Map<string, SavedNodePosition>) => void;
}

export function handleCanvasPointerDown(
  e: ReactPointerEvent<HTMLCanvasElement>,
  ctx: CanvasPointerContext,
): void {
  const {
    canvasRef,
    propsRef,
    activePointersRef,
    cancelLongPress,
    abortNodeDrag,
    panDragRef,
    linkDragRef,
    clearHoverTip,
    pinchRef,
    hitNodeAt,
    onCreateLink,
    setCursorStyle,
    scheduleDrawRef,
    longPressFiredRef,
    onNodeContextMenu,
    longPressRef,
    onSelectNode,
    cameraRef,
    nodeDragRef,
  } = ctx;

  const canvas = canvasRef.current;
  if (!canvas) return;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  // A finger that starts a page scroll on a card's graph does not leave
  // the keyboard's focus (and its ring) on it.
  if (!(propsRef.current.compact && e.pointerType === 'touch')) canvas.focus({ preventScroll: true });
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  activePointersRef.current.set(e.pointerId, { x: sx, y: sy });
  try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore synthetic events */ }

  // Two-finger touch pinch-zoom + pan
  if (activePointersRef.current.size === 2) {
    cancelLongPress();
    abortNodeDrag();
    panDragRef.current = null;
    linkDragRef.current = null;
    clearHoverTip();
    const pts = Array.from(activePointersRef.current.values());
    const a = pts[0]!;
    const b = pts[1]!;
    pinchRef.current = {
      dist: Math.hypot(b.x - a.x, b.y - a.y) || 1,
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
    return;
  }

  const hit = hitNodeAt(sx, sy);
  const locked = propsRef.current.layoutLocked;
  const pointerThreshold = e.pointerType === 'touch' ? DRAG_THRESHOLD_TOUCH_PX : DRAG_THRESHOLD_MOUSE_PX;
  if (hit) {
    if (!locked && e.altKey && isLinkableNode(hit) && onCreateLink) {
      linkDragRef.current = {
        sourceId: hit.id,
        pointerId: e.pointerId,
        startX: sx,
        startY: sy,
        x: sx,
        y: sy,
        moved: false,
        targetId: null,
      };
      clearHoverTip();
      setCursorStyle('crosshair');
      scheduleDrawRef.current();
      return;
    }
    longPressFiredRef.current = false;
    cancelLongPress();
    if (e.pointerType === 'touch' && onNodeContextMenu) {
      const cx = e.clientX;
      const cy = e.clientY;
      const hitId = hit.id;
      const pid = e.pointerId;
      const timer = window.setTimeout(() => {
        longPressRef.current = null;
        longPressFiredRef.current = true;
        abortNodeDrag();
        panDragRef.current = null;
        onSelectNode(hitId);
        onNodeContextMenu(hitId, cx, cy);
      }, 500);
      longPressRef.current = { timer, pointerId: pid, startX: sx, startY: sy };
    }
    if (locked) {
      // Layout locked: dragging anywhere (even starting on a node) pans safely, while a tap still selects/opens.
      panDragRef.current = {
        pointerId: e.pointerId,
        startX: sx,
        startY: sy,
        origPanX: cameraRef.current.panX,
        origPanY: cameraRef.current.panY,
        moved: false,
        threshold: pointerThreshold,
        hitNodeId: hit.id,
        altKey: e.altKey,
      };
    } else {
      nodeDragRef.current = {
        id: hit.id,
        pointerId: e.pointerId,
        startX: sx,
        startY: sy,
        moved: false,
        altKey: e.altKey,
        threshold: pointerThreshold,
      };
    }
    setCursorStyle('grabbing');
    scheduleDrawRef.current();
  } else {
    panDragRef.current = {
      pointerId: e.pointerId,
      startX: sx,
      startY: sy,
      origPanX: cameraRef.current.panX,
      origPanY: cameraRef.current.panY,
      moved: false,
      threshold: pointerThreshold,
      hitNodeId: null,
      altKey: false,
    };
    setCursorStyle('grabbing');
    scheduleDrawRef.current();
  }
}

export function handleCanvasPointerMove(
  e: ReactPointerEvent<HTMLCanvasElement>,
  ctx: CanvasPointerContext,
): void {
  const {
    canvasRef,
    activePointersRef,
    longPressRef,
    cancelLongPress,
    pinchRef,
    cameraRef,
    zoomBy,
    linkDragRef,
    hitNodeAt,
    setHoveredTarget,
    scheduleDrawRef,
    nodeDragRef,
    simRef,
    clearHoverTip,
    screenToWorld,
    panDragRef,
    propsRef,
    cameraAnimRef,
    setCursorStyle,
    hoverTipNodeIdRef,
    worldToScreen,
    setHoverTip,
  } = ctx;

  const canvas = canvasRef.current;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  if (activePointersRef.current.has(e.pointerId)) {
    activePointersRef.current.set(e.pointerId, { x: sx, y: sy });
  }

  const lp = longPressRef.current;
  if (lp && lp.pointerId === e.pointerId && Math.hypot(sx - lp.startX, sy - lp.startY) > DRAG_THRESHOLD_TOUCH_PX) {
    cancelLongPress();
  }

  // Two-finger pinch-zoom + pan
  if (activePointersRef.current.size === 2 && pinchRef.current) {
    const pts = Array.from(activePointersRef.current.values());
    const a = pts[0]!;
    const b = pts[1]!;
    const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const prev = pinchRef.current;
    const factor = dist / prev.dist;
    cameraRef.current.panX += midX - prev.midX;
    cameraRef.current.panY += midY - prev.midY;
    zoomBy(factor, midX, midY);
    pinchRef.current = { dist, midX, midY };
    return;
  }

  // Alt+Drag live link tether (tiny tap resolves to Alt+Click open in tab)
  const linkDrag = linkDragRef.current;
  if (linkDrag && linkDrag.pointerId === e.pointerId) {
    linkDrag.x = sx;
    linkDrag.y = sy;
    if (!linkDrag.moved && Math.hypot(sx - linkDrag.startX, sy - linkDrag.startY) > DRAG_THRESHOLD_MOUSE_PX) {
      linkDrag.moved = true;
    }
    if (linkDrag.moved) {
      const hit = hitNodeAt(sx, sy);
      const validTarget = hit && hit.id !== linkDrag.sourceId && isLinkableNode(hit) ? hit.id : null;
      linkDrag.targetId = validTarget;
      setHoveredTarget(validTarget);
      scheduleDrawRef.current();
    }
    return;
  }

  // Node drag
  const nodeDrag = nodeDragRef.current;
  if (nodeDrag && nodeDrag.pointerId === e.pointerId) {
    const dist = Math.hypot(sx - nodeDrag.startX, sy - nodeDrag.startY);
    if (!nodeDrag.moved && dist > nodeDrag.threshold) {
      nodeDrag.moved = true;
      cancelLongPress();
      simRef.current?.grab(nodeDrag.id);
      clearHoverTip();
    }
    if (nodeDrag.moved) {
      const w = screenToWorld(sx, sy);
      simRef.current?.drag(nodeDrag.id, w.x, w.y);
      scheduleDrawRef.current();
    }
    return;
  }

  // Canvas pan
  const panDrag = panDragRef.current;
  if (panDrag && panDrag.pointerId === e.pointerId) {
    const dist = Math.hypot(sx - panDrag.startX, sy - panDrag.startY);
    if (!panDrag.moved && dist > panDrag.threshold) {
      panDrag.moved = true;
      cancelLongPress();
      clearHoverTip();
    }
    // In a card one finger scrolls the page (`touch-action`), so it does
    // not also pull the nodes along before the browser takes the swipe.
    if (panDrag.moved && !(propsRef.current.compact && e.pointerType === 'touch')) {
      cameraAnimRef.current = null;
      cameraRef.current.panX = panDrag.origPanX + (sx - panDrag.startX);
      cameraRef.current.panY = panDrag.origPanY + (sy - panDrag.startY);
      scheduleDrawRef.current();
    }
    return;
  }

  // Passive hover: anchor tooltip to the node position so mouse jitter never causes 60Hz React re-renders.
  if (e.pointerType === 'touch') return;
  const hit = hitNodeAt(sx, sy);
  setHoveredTarget(hit ? hit.id : null);
  setCursorStyle(hit ? 'pointer' : 'grab');
  if (hit) {
    if (hoverTipNodeIdRef.current !== hit.id) {
      hoverTipNodeIdRef.current = hit.id;
      const body = simRef.current?.getPositions().get(hit.id);
      const anchor = body ? worldToScreen(body.x, body.y) : { x: sx, y: sy };
      setHoverTip({ node: hit, x: anchor.x, y: anchor.y });
    }
  } else {
    clearHoverTip();
  }
}

export function finishCanvasPointer(
  e: ReactPointerEvent<HTMLCanvasElement>,
  cancelled: boolean,
  ctx: CanvasPointerContext,
): void {
  const {
    canvasRef,
    cancelLongPress,
    longPressFiredRef,
    activePointersRef,
    pinchRef,
    linkDragRef,
    setHoveredTarget,
    setCursorStyle,
    onOpenNode,
    hitNodeAt,
    onCreateLink,
    scheduleDrawRef,
    lookupRef,
    onExpandFolderHub,
    lastClickRef,
    onSelectNode,
    nodeDragRef,
    simRef,
    onPositionsSettled,
    panDragRef,
  } = ctx;

  const canvas = canvasRef.current;
  cancelLongPress();
  if (longPressFiredRef.current) {
    longPressFiredRef.current = false;
    activePointersRef.current.delete(e.pointerId);
    return;
  }
  activePointersRef.current.delete(e.pointerId);
  if (activePointersRef.current.size < 2) pinchRef.current = null;

  if (canvas) {
    try {
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    } catch { /* ignore */ }
  }

  const rect = canvas?.getBoundingClientRect();
  const sx = rect ? e.clientX - rect.left : 0;
  const sy = rect ? e.clientY - rect.top : 0;

  // Alt+Drag link completion (or Alt+Click open in tab when not dragged)
  const linkDrag = linkDragRef.current;
  if (linkDrag && linkDrag.pointerId === e.pointerId) {
    linkDragRef.current = null;
    setHoveredTarget(null);
    setCursorStyle('grab');
    if (!cancelled) {
      if (!linkDrag.moved) {
        onOpenNode(linkDrag.sourceId, { newTab: true });
      } else {
        const target = hitNodeAt(sx, sy);
        if (target && target.id !== linkDrag.sourceId && isLinkableNode(target)) {
          onCreateLink?.(linkDrag.sourceId, target.id);
        }
      }
    }
    scheduleDrawRef.current();
    return;
  }

  const activateClickedNode = (nodeId: string, altKey: boolean) => {
    const clicked = lookupRef.current.byId.get(nodeId);
    if (!clicked) return;
    if (clicked.kind === 'folderHub') {
      const parsed = parseGraphSelectionId(clicked.id);
      const fId = clicked.folderId ?? (parsed.kind === 'folder' ? parsed.folderId : clicked.id);
      onExpandFolderHub?.(fId);
    } else if (altKey && isLinkableNode(clicked)) {
      onOpenNode(clicked.id, { newTab: true });
    } else {
      const now = performance.now();
      const prev = lastClickRef.current;
      if (prev && prev.id === clicked.id && now - prev.time <= DOUBLE_CLICK_MS) {
        lastClickRef.current = null;
        if (isLinkableNode(clicked)) onOpenNode(clicked.id);
        else onSelectNode(clicked.id);
      } else {
        lastClickRef.current = { id: clicked.id, time: now };
        onSelectNode(clicked.id);
      }
    }
  };

  // Node click or drag end
  const nodeDrag = nodeDragRef.current;
  if (nodeDrag && nodeDrag.pointerId === e.pointerId) {
    nodeDragRef.current = null;
    setCursorStyle('pointer');
    if (nodeDrag.moved) {
      simRef.current?.release(nodeDrag.id, !cancelled);
      if (!cancelled && simRef.current) onPositionsSettled?.(toPositionsMap(simRef.current.exportPositions()));
    } else if (!cancelled) {
      simRef.current?.release(nodeDrag.id, false);
      activateClickedNode(nodeDrag.id, nodeDrag.altKey);
    } else {
      simRef.current?.release(nodeDrag.id, false);
    }
    scheduleDrawRef.current();
    return;
  }

  // Pan end (or tap on a node while layout is locked)
  const panDrag = panDragRef.current;
  if (panDrag && panDrag.pointerId === e.pointerId) {
    panDragRef.current = null;
    setCursorStyle(panDrag.hitNodeId && !panDrag.moved ? 'pointer' : 'grab');
    if (!panDrag.moved && !cancelled) {
      if (panDrag.hitNodeId) {
        activateClickedNode(panDrag.hitNodeId, panDrag.altKey);
      } else {
        lastClickRef.current = null;
        onSelectNode(null);
      }
    }
    scheduleDrawRef.current();
  }
}

export function handleCanvasPointerLeave(ctx: CanvasPointerContext): void {
  if (!ctx.nodeDragRef.current && !ctx.linkDragRef.current) {
    ctx.setHoveredTarget(null);
    ctx.clearHoverTip();
  }
}

export function handleCanvasContextMenu(
  e: ReactMouseEvent<HTMLCanvasElement>,
  ctx: CanvasPointerContext,
): void {
  if (!ctx.onNodeContextMenu) return;
  const canvas = ctx.canvasRef.current;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const hit = ctx.hitNodeAt(e.clientX - rect.left, e.clientY - rect.top);
  if (!hit) return;
  e.preventDefault();
  e.stopPropagation();
  ctx.clearHoverTip();
  ctx.onSelectNode(hit.id);
  ctx.onNodeContextMenu(hit.id, e.clientX, e.clientY);
}
