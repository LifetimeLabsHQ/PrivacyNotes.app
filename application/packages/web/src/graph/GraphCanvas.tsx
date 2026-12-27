import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { nativeDevicePixelRatio, subscribeAppZoom } from '../appZoom';
import { CornersOut, Graph, MagnifyingGlassMinus, MagnifyingGlassPlus } from '../icons';
import { isItemMark, TypeMark } from '../typeMark';
import { Badge, CanvasControlBar, EmptyState, IconButton } from '../ui';
import type { SavedNodePosition } from './graphModel';
import { createForceSimulation, type ForceSimulation } from './graphPhysics';
import { createTextWidthMeasurer, renderCanvasFrame } from './canvas/drawFrame';
import {
  buildGraphLookup,
  computeTooltipPosition,
  MAX_ZOOM,
  MIN_ZOOM,
  nodeRadius,
  prewarmSimulation,
  toPhysicsRepel,
  toSavedLayoutRecord,
} from './canvas/geometry';
import { handleCanvasKeyDown, type CanvasKeyboardContext } from './canvas/keyboardHandler';
import {
  finishCanvasPointer,
  handleCanvasContextMenu,
  handleCanvasPointerDown,
  handleCanvasPointerLeave,
  handleCanvasPointerMove,
  type CanvasPointerContext,
} from './canvas/pointerHandlers';
import {
  kindLookColor,
  resolveGraphCanvasFonts,
  resolveGraphThemePalette,
  resolveNodeColor,
  truncateGraphLabel,
} from './canvas/theme';
import type { CameraAnimation, CameraState, CanvasEdge, CanvasNode, CanvasNodeKind, CanvasSize, CursorStyle, GraphCanvasFonts, GraphCanvasHandle, GraphCanvasLiveProps, GraphCanvasProps, GraphLookup, GraphThemePalette, HoverAnimationState, HoverTipState, LastClickState, LinkDragState, LongPressState, NodeDragState, PanDragState, PinchState } from './canvas/types';


export type { CanvasEdge, CanvasNode, CanvasNodeKind, GraphCanvasFonts, GraphCanvasHandle, GraphCanvasProps, GraphThemePalette, SavedNodePosition };
export { kindLookColor, resolveGraphCanvasFonts, resolveGraphThemePalette, resolveNodeColor, truncateGraphLabel };

// In WebKitGTK, app zoom can change the backing resolution without changing
// either the canvas's CSS size or the monitor's resolution media query.
export function subscribeGraphPixelRatio(redraw: () => void) {
  let query: MediaQueryList | undefined;
  const watchDisplay = () => {
    query?.removeEventListener?.('change', onDisplayChange);
    query = window.matchMedia?.(`(resolution: ${nativeDevicePixelRatio()}dppx)`);
    query?.addEventListener?.('change', onDisplayChange);
  };
  const onDisplayChange = () => {
    watchDisplay();
    redraw();
  };
  watchDisplay();
  const unsubscribe = subscribeAppZoom(redraw);
  return () => {
    unsubscribe();
    query?.removeEventListener?.('change', onDisplayChange);
  };
}

export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas({
  nodes,
  edges,
  selectedId,
  onSelectNode,
  onOpenNode,
  onExpandFolderHub,
  onCreateLink,
  onNodeContextMenu,
  showArrows,
  showAllLabels,
  showFolderHalos,
  folderLabels,
  repelStrength,
  searchMatchIds = null,
  savedPositions,
  onPositionsSettled,
  layoutEpoch = 0,
  layoutLocked = false,
  compact = false,
  canvasUnavailableLabel,
  dark,
  ariaLabel,
}, ref) {
  const { t } = useTranslation(['notes', 'shell', 'media']);
  const kindLabel = useCallback((kind: CanvasNodeKind): string => {
    switch (kind) {
      case 'folderHub': return t('shell:folders.chipUnfiled');
      case 'missing': return t('notes:connections.missing');
      case 'journal': return t('notes:newMenu.journal');
      case 'task': return t('notes:newMenu.task');
      case 'contact': return t('notes:newMenu.contact');
      case 'link': return t('notes:newMenu.bookmark');
      case 'file': return t('shell:fileTypes.file');
      case 'drawing': return t('notes:newMenu.drawing');
      case 'event': return t('notes:newMenu.event');
      default: return t('notes:newMenu.note');
    }
  }, [t]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<ForceSimulation | null>(null);
  if (!simRef.current) simRef.current = createForceSimulation({ repelStrength: toPhysicsRepel(repelStrength) });

  const paletteRef = useRef<GraphThemePalette | null>(null);
  const fontsRef = useRef<GraphCanvasFonts | null>(null);
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const textWidthCacheRef = useRef<Map<string, number>>(new Map());
  const cameraRef = useRef<CameraState>({ panX: 0, panY: 0, zoom: 1 });
  const cameraAnimRef = useRef<CameraAnimation | null>(null);
  const hasAutoFitRef = useRef(false);
  const lastLayoutEpochRef = useRef(layoutEpoch);

  // Hover spotlight fade state (200ms easeOutQuad)
  const hoverAnimRef = useRef<HoverAnimationState>({
    targetId: null,
    displayId: null,
    progress: 0,
    startProgress: 0,
    startTime: 0,
  });

  const [hoverTip, setHoverTip] = useState<HoverTipState | null>(null);
  const hoverTipNodeIdRef = useRef<string | null>(null);
  const [cursorStyle, setCursorStyle] = useState<CursorStyle>('grab');
  const [canvasUnavailable, setCanvasUnavailable] = useState(false);

  // Interaction state refs
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<PinchState | null>(null);
  const nodeDragRef = useRef<NodeDragState | null>(null);
  const panDragRef = useRef<PanDragState | null>(null);
  const linkDragRef = useRef<LinkDragState | null>(null);
  const lastClickRef = useRef<LastClickState | null>(null);
  const longPressRef = useRef<LongPressState | null>(null);
  const longPressFiredRef = useRef(false);
  const cancelLongPress = useCallback(() => {
    const lp = longPressRef.current;
    if (lp) {
      window.clearTimeout(lp.timer);
      longPressRef.current = null;
    }
  }, []);
  const clearHoverTip = useCallback(() => {
    if (hoverTipNodeIdRef.current !== null) {
      hoverTipNodeIdRef.current = null;
      setHoverTip(null);
    }
  }, []);
  const abortNodeDrag = useCallback(() => {
    const nd = nodeDragRef.current;
    if (nd) {
      nodeDragRef.current = null;
      simRef.current?.release(nd.id, false);
    }
  }, []);
  useEffect(() => () => {
    cancelLongPress();
    abortNodeDrag();
  }, [cancelLongPress, abortNodeDrag]);
  useEffect(() => {
    if (!layoutLocked) return;
    abortNodeDrag();
    if (linkDragRef.current) {
      linkDragRef.current = null;
      setCursorStyle('grab');
    }
  }, [layoutLocked, abortNodeDrag]);
  const wasMovingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const sizeRef = useRef<CanvasSize>({ width: 0, height: 0 });

  // Latest props ref for stable rAF draw loop
  const propsRef = useRef<GraphCanvasLiveProps>({
    nodes,
    edges,
    selectedId,
    showArrows,
    showAllLabels,
    showFolderHalos,
    folderLabels,
    searchMatchIds,
    onPositionsSettled,
    layoutLocked,
    compact,
  });
  propsRef.current = {
    nodes,
    edges,
    selectedId,
    showArrows,
    showAllLabels,
    showFolderHalos,
    folderLabels,
    searchMatchIds,
    onPositionsSettled,
    layoutLocked,
    compact,
  };

  // Precomputed node, neighbor, and bidirectional-link maps for O(1) lookup per frame
  const graphLookup = useMemo(() => buildGraphLookup(nodes, edges), [nodes, edges]);
  const lookupRef = useRef<GraphLookup>(graphLookup);
  lookupRef.current = graphLookup;

  const worldToScreen = useCallback((wx: number, wy: number) => {
    const { width, height } = sizeRef.current;
    const { panX, panY, zoom } = cameraRef.current;
    return {
      x: width / 2 + panX + wx * zoom,
      y: height / 2 + panY + wy * zoom,
    };
  }, []);

  const screenToWorld = useCallback((sx: number, sy: number) => {
    const { width, height } = sizeRef.current;
    const { panX, panY, zoom } = cameraRef.current;
    return {
      x: (sx - width / 2 - panX) / zoom,
      y: (sy - height / 2 - panY) / zoom,
    };
  }, []);

  const hitNodeAt = useCallback((sx: number, sy: number): CanvasNode | null => {
    const sim = simRef.current;
    if (!sim) return null;
    const { nodes: curNodes } = propsRef.current;
    const zoom = cameraRef.current.zoom;
    for (let i = curNodes.length - 1; i >= 0; i--) {
      const node = curNodes[i]!;
      const body = sim.getPositions().get(node.id);
      if (!body) continue;
      const pos = worldToScreen(body.x, body.y);
      const r = Math.max(10, nodeRadius(node) * zoom + 5);
      const dx = sx - pos.x;
      const dy = sy - pos.y;
      if (dx * dx + dy * dy <= r * r) return node;
    }
    return null;
  }, [worldToScreen]);

  const scheduleDrawRef = useRef<() => void>(() => {});

  const fitGraph = useCallback((animate = true) => {
    const sim = simRef.current;
    const { nodes: curNodes } = propsRef.current;
    const { width, height } = sizeRef.current;
    if (!sim || curNodes.length === 0 || width === 0 || height === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of curNodes) {
      const b = sim.getPositions().get(n.id);
      if (!b) continue;
      if (b.x < minX) minX = b.x;
      if (b.x > maxX) maxX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.y > maxY) maxY = b.y;
    }
    if (!Number.isFinite(minX)) return;

    const tight = propsRef.current.compact;
    const spanX = Math.max(120, maxX - minX + (tight ? 36 : 96));
    const spanY = Math.max(100, maxY - minY + (tight ? 36 : 96));
    const padX = tight ? 10 : Math.max(36, width * 0.08);
    const padY = tight ? 10 : Math.max(36, height * 0.09);
    const availW = Math.max(80, width - padX * 2);
    const availH = Math.max(80, height - padY * 2);
    const targetZoom = Math.max(MIN_ZOOM, Math.min(1.65, Math.min(availW / spanX, availH / spanY)));
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const targetPanX = -midX * targetZoom;
    const targetPanY = -midY * targetZoom;

    if (!animate) {
      cameraAnimRef.current = null;
      cameraRef.current = { panX: targetPanX, panY: targetPanY, zoom: targetZoom };
    } else {
      const cur = cameraRef.current;
      cameraAnimRef.current = {
        fromPanX: cur.panX,
        fromPanY: cur.panY,
        fromZoom: cur.zoom,
        toPanX: targetPanX,
        toPanY: targetPanY,
        toZoom: targetZoom,
        start: performance.now(),
        duration: 240,
      };
    }
    scheduleDrawRef.current();
  }, []);

  const focusNode = useCallback((id: string, animate = true) => {
    const sim = simRef.current;
    if (!sim) return;
    const body = sim.getPositions().get(id);
    if (!body) return;
    const cur = cameraRef.current;
    const targetZoom = Math.max(cur.zoom, Math.min(1.25, 0.95));
    const targetPanX = -body.x * targetZoom;
    const targetPanY = -body.y * targetZoom;
    if (!animate) {
      cameraAnimRef.current = null;
      cameraRef.current = { panX: targetPanX, panY: targetPanY, zoom: targetZoom };
    } else {
      cameraAnimRef.current = {
        fromPanX: cur.panX,
        fromPanY: cur.panY,
        fromZoom: cur.zoom,
        toPanX: targetPanX,
        toPanY: targetPanY,
        toZoom: targetZoom,
        start: performance.now(),
        duration: 260,
      };
    }
    scheduleDrawRef.current();
  }, []);

  useImperativeHandle(ref, () => ({
    focusNode,
    getNodePosition(id: string): SavedNodePosition | null {
      const b = simRef.current?.getPositions().get(id);
      if (!b) return null;
      return { x: Math.round(b.x), y: Math.round(b.y), pinned: b.pinned };
    },
    exportPositions() {
      return simRef.current ? simRef.current.exportPositions() : {};
    },
  }), [focusNode]);

  const zoomBy = useCallback((factor: number, centerX?: number, centerY?: number) => {
    const { width, height } = sizeRef.current;
    const cx = centerX ?? width / 2;
    const cy = centerY ?? height / 2;
    const cam = cameraRef.current;
    cameraAnimRef.current = null;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * factor));
    const ratio = nextZoom / cam.zoom;
    const ox = cx - width / 2;
    const oy = cy - height / 2;
    cam.panX = ox - (ox - cam.panX) * ratio;
    cam.panY = oy - (oy - cam.panY) * ratio;
    cam.zoom = nextZoom;
    clearHoverTip();
    scheduleDrawRef.current();
  }, [clearHoverTip]);

  const setHoveredTarget = useCallback((id: string | null) => {
    const h = hoverAnimRef.current;
    if (h.targetId === id) return;
    const now = performance.now();
    h.startProgress = h.progress;
    h.startTime = now;
    h.targetId = id;
    if (id !== null) h.displayId = id;
    scheduleDrawRef.current();
  }, []);

  // Re-resolve CSS tokens whenever theme switches
  useEffect(() => {
    paletteRef.current = resolveGraphThemePalette(containerRef.current, dark);
    fontsRef.current = resolveGraphCanvasFonts(containerRef.current);
    textWidthCacheRef.current.clear();
    scheduleDrawRef.current();
  }, [dark]);

  // Sync physics on nodes/edges/savedPositions changes
  useEffect(() => {
    const sim = simRef.current;
    if (!sim) return;
    sim.sync(nodes, edges, toSavedLayoutRecord(savedPositions));
    if (hoverTipNodeIdRef.current && !lookupRef.current.byId.has(hoverTipNodeIdRef.current)) {
      clearHoverTip();
    }
    if (!hasAutoFitRef.current && nodes.length > 0 && sizeRef.current.width > 0) {
      // Pre-warm cold layouts before the initial fit so clusters reach a clean resting spread.
      prewarmSimulation(sim);
      hasAutoFitRef.current = true;
      fitGraph(false);
    }
    scheduleDrawRef.current();
  }, [nodes, edges, savedPositions, fitGraph, clearHoverTip]);

  // Repel strength change
  useEffect(() => {
    simRef.current?.setRepel(toPhysicsRepel(repelStrength));
    scheduleDrawRef.current();
  }, [repelStrength]);

  // Layout epoch reset
  useEffect(() => {
    if (layoutEpoch === lastLayoutEpochRef.current) return;
    lastLayoutEpochRef.current = layoutEpoch;
    const sim = simRef.current;
    if (sim) {
      sim.relayout();
      prewarmSimulation(sim);
    }
    fitGraph(true);
    scheduleDrawRef.current();
  }, [layoutEpoch, fitGraph]);

  // Redraw when purely visual props change
  useEffect(() => {
    scheduleDrawRef.current();
  }, [selectedId, showArrows, showAllLabels, showFolderHalos, folderLabels, searchMatchIds]);

  // Main demand-driven canvas render loop + ResizeObserver + non-passive wheel listener
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCanvasUnavailable(true);
      return;
    }
    setCanvasUnavailable(false);

    paletteRef.current = resolveGraphThemePalette(container, darkRef.current);
    fontsRef.current = resolveGraphCanvasFonts(container);

    const measureCached = createTextWidthMeasurer(ctx, textWidthCacheRef);
    const frameArgs = {
      canvas,
      container,
      ctx,
      simRef,
      sizeRef,
      cameraRef,
      cameraAnimRef,
      hoverAnimRef,
      wasMovingRef,
      hasAutoFitRef,
      propsRef,
      lookupRef,
      paletteRef,
      fontsRef,
      darkRef,
      linkDragRef,
      measureCached,
      fitGraph,
    };

    const drawFrame = (now: number) => {
      rafRef.current = null;
      if (renderCanvasFrame(frameArgs, now)) {
        rafRef.current = requestAnimationFrame(drawFrame);
      }
    };

    const schedule = () => {
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(drawFrame);
      }
    };
    scheduleDrawRef.current = schedule;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const before = sizeRef.current;
      sizeRef.current = { width: rect.width, height: rect.height };
      if (!hasAutoFitRef.current && propsRef.current.nodes.length > 0 && rect.width > 0 && rect.height > 0) {
        const sim = simRef.current;
        if (sim) prewarmSimulation(sim);
        hasAutoFitRef.current = true;
        fitGraph(false);
      } else if (propsRef.current.compact && hasAutoFitRef.current && (Math.abs(rect.width - before.width) > 8 || Math.abs(rect.height - before.height) > 8)) {
        // A card made larger or smaller: the nodes take the new box.
        fitGraph(false);
      }
      schedule();
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);

    const stopWatchingRatio = subscribeGraphPixelRatio(() => {
      textWidthCacheRef.current.clear();
      schedule();
    });

    const onWheel = (e: WheelEvent) => {
      // In a card the plain wheel is the page's: Ctrl or Cmd with it (and a
      // trackpad pinch, which arrives as Ctrl) zooms, as on a map in a note.
      if (propsRef.current.compact && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY === 0) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= 400;
      const clamped = Math.max(-180, Math.min(180, dy));
      const coeff = e.ctrlKey ? 0.01 : 0.0018;
      zoomBy(Math.exp(-clamped * coeff), sx, sy);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      ro.disconnect();
      stopWatchingRatio();
      canvas.removeEventListener('wheel', onWheel);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [fitGraph, zoomBy]);

  const pointerCtx: CanvasPointerContext = {
    canvasRef,
    simRef,
    cameraRef,
    cameraAnimRef,
    propsRef,
    lookupRef,
    activePointersRef,
    pinchRef,
    nodeDragRef,
    panDragRef,
    linkDragRef,
    lastClickRef,
    longPressRef,
    longPressFiredRef,
    hoverTipNodeIdRef,
    scheduleDrawRef,
    worldToScreen,
    screenToWorld,
    hitNodeAt,
    zoomBy,
    setHoveredTarget,
    cancelLongPress,
    clearHoverTip,
    abortNodeDrag,
    setHoverTip,
    setCursorStyle,
    onSelectNode,
    onOpenNode,
    onExpandFolderHub,
    onCreateLink,
    onNodeContextMenu,
    onPositionsSettled,
  };

  const keyboardCtx: CanvasKeyboardContext = {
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
  };

  // Flip & clamp hover tooltip cleanly inside container bounds
  const tipPos = useMemo(() => computeTooltipPosition(hoverTip, sizeRef.current), [hoverTip]);

  const zoomInLabel = t('media:viewer.zoomIn');
  const zoomOutLabel = t('media:viewer.zoomOut');
  const fitLabel = t('notes:graph.fitGraph');
  const formatConn = (c: number) => t('notes:graph.connectionsCount', { count: c });

  const tipFolderLabel =
    hoverTip && hoverTip.node.kind !== 'folderHub' && hoverTip.node.folderId
      ? folderLabels?.get(hoverTip.node.folderId)?.label
      : undefined;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-surface-2 select-none"
      style={{
        backgroundImage: dark
          ? 'radial-gradient(rgb(var(--pn-text) / 0.06) 1px, transparent 1px)'
          : 'radial-gradient(rgb(var(--pn-text) / 0.075) 1px, transparent 1px)',
        backgroundSize: '20px 20px',
      }}
    >
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="application"
        aria-label={ariaLabel}
        onPointerDown={(e) => handleCanvasPointerDown(e, pointerCtx)}
        onPointerMove={(e) => handleCanvasPointerMove(e, pointerCtx)}
        onPointerUp={(e) => finishCanvasPointer(e, false, pointerCtx)}
        onPointerCancel={(e) => finishCanvasPointer(e, true, pointerCtx)}
        onPointerLeave={() => handleCanvasPointerLeave(pointerCtx)}
        onContextMenu={(e) => handleCanvasContextMenu(e, pointerCtx)}
        onKeyDown={(e) => handleCanvasKeyDown(e, keyboardCtx)}
        className={`block h-full w-full ${compact ? 'touch-pan-x touch-pan-y' : 'touch-none'} outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent`}
        style={{ cursor: cursorStyle }}
      />

      {/* Floating hover tooltip */}
      {hoverTip && tipPos && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-20 isolate w-[220px] rounded-lg border border-divider bg-surface-2/95 px-2.5 py-2 shadow-md backdrop-blur-sm"
          /* rtl-ok: canvas pointer coordinates */
          style={{ left: tipPos.left, top: tipPos.top }}
        >
          {isItemMark(hoverTip.node.kind) && <TypeMark mark={hoverTip.node.kind} />}
          <p className="truncate text-compact font-semibold text-pn" dir="auto">
            {hoverTip.node.title}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={hoverTip.node.kind === 'folderHub' ? 'warning' : hoverTip.node.kind === 'missing' ? 'neutral' : 'info'}>
              {tipFolderLabel ?? kindLabel(hoverTip.node.kind)}
            </Badge>
            <span className="text-meta tabular-nums text-pn-muted">
              {hoverTip.node.kind === 'folderHub'
                ? hoverTip.node.memberCount != null
                  ? t('notes:graph.folderHubHint', { count: hoverTip.node.memberCount })
                  : t('notes:graph.expandFolder')
                : hoverTip.node.kind === 'missing'
                  ? t('notes:graph.missingHint')
                  : formatConn(hoverTip.node.degree)}
            </span>
          </div>
          {hoverTip.node.tags.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {hoverTip.node.tags.slice(0, 4).map((tag) => (
                <Badge key={tag} tone="neutral">
                  #{tag}
                </Badge>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Fallback when 2D canvas context is blocked or unavailable */}
      {canvasUnavailable && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-surface-0/95 p-4">
          <EmptyState
            icon={<Graph weight="duotone" aria-hidden="true" />}
            title={canvasUnavailableLabel ?? ariaLabel}
          />
        </div>
      )}

      {/* Bottom-end zoom controls */}
      <CanvasControlBar orientation="horizontal" className="absolute bottom-3 end-3 z-10 !p-0.5">
        <IconButton label={zoomInLabel} position="above-end" onClick={() => zoomBy(1.22)}>
          <MagnifyingGlassPlus aria-hidden="true" />
        </IconButton>
        <IconButton label={zoomOutLabel} position="above-end" onClick={() => zoomBy(0.82)}>
          <MagnifyingGlassMinus aria-hidden="true" />
        </IconButton>
        <IconButton label={fitLabel} position="above-end" onClick={() => fitGraph(true)}>
          <CornersOut aria-hidden="true" />
        </IconButton>
      </CanvasControlBar>

      {/* Screen-reader accessible summary of visible nodes */}
      <ul className="sr-only" aria-label={ariaLabel}>
        {nodes.slice(0, 120).map((node) => (
          <li key={node.id}>
            {node.title} - {formatConn(node.degree)}
          </li>
        ))}
      </ul>
    </div>
  );
});
