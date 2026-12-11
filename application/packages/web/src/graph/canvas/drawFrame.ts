import type { MutableRefObject } from 'react';
import type { ForceSimulation } from '../graphPhysics';
import {
  easeOutQuad,
  HOVER_FADE_MS,
  lerp,
  SEARCH_FORCE_LABEL_LIMIT,
  SEARCH_HALO_LIMIT,
  toPositionsMap,
} from './geometry';
import { drawEdges, drawFolderHalos, drawLinkTether } from './renderEdges';
import { drawNodesAndLabels } from './renderNodesAndLabels';
import { resolveGraphCanvasFonts, resolveGraphThemePalette } from './theme';
import type { CameraAnimation, CameraState, CanvasFrameContext, CanvasSize, GraphCanvasFonts, GraphCanvasLiveProps, GraphLookup, GraphThemePalette, HoverAnimationState, LinkDragState, TextWidthMeasurer } from './types';

export interface RenderCanvasFrameArgs {
  canvas: HTMLCanvasElement;
  container: HTMLDivElement;
  ctx: CanvasRenderingContext2D;
  simRef: MutableRefObject<ForceSimulation | null>;
  sizeRef: MutableRefObject<CanvasSize>;
  cameraRef: MutableRefObject<CameraState>;
  cameraAnimRef: MutableRefObject<CameraAnimation | null>;
  hoverAnimRef: MutableRefObject<HoverAnimationState>;
  wasMovingRef: MutableRefObject<boolean>;
  hasAutoFitRef: MutableRefObject<boolean>;
  propsRef: MutableRefObject<GraphCanvasLiveProps>;
  lookupRef: MutableRefObject<GraphLookup>;
  paletteRef: MutableRefObject<GraphThemePalette | null>;
  fontsRef: MutableRefObject<GraphCanvasFonts | null>;
  darkRef: MutableRefObject<boolean>;
  linkDragRef: MutableRefObject<LinkDragState | null>;
  measureCached: TextWidthMeasurer;
  fitGraph: (animate?: boolean) => void;
}

export function createTextWidthMeasurer(
  ctx: CanvasRenderingContext2D,
  cacheRef: MutableRefObject<Map<string, number>>,
): TextWidthMeasurer {
  return (font: string, text: string): number => {
    const key = `${font}|${text}`;
    const cache = cacheRef.current;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    ctx.font = font;
    const w = ctx.measureText(text).width;
    if (cache.size > 2000) cache.clear();
    cache.set(key, w);
    return w;
  };
}

export function renderCanvasFrame(args: RenderCanvasFrameArgs, now: number): boolean {
  const {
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
  } = args;

  const sim = simRef.current;
  if (!sim) return false;
  const { width, height } = sizeRef.current;
  if (width <= 0 || height <= 0) return false;

  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  // Advance camera animation
  let cameraMoving = false;
  const anim = cameraAnimRef.current;
  if (anim) {
    const rawT = Math.min(1, (now - anim.start) / anim.duration);
    const eased = easeOutQuad(rawT);
    cameraRef.current.panX = lerp(anim.fromPanX, anim.toPanX, eased);
    cameraRef.current.panY = lerp(anim.fromPanY, anim.toPanY, eased);
    cameraRef.current.zoom = lerp(anim.fromZoom, anim.toZoom, eased);
    if (rawT < 1) cameraMoving = true;
    else cameraAnimRef.current = null;
  }

  // Advance hover fade (200ms easeOutQuad)
  const hover = hoverAnimRef.current;
  let hoverFading = false;
  const goal = hover.targetId !== null ? 1 : 0;
  if (Math.abs(hover.progress - goal) > 0.002) {
    const rawT = Math.min(1, (now - hover.startTime) / HOVER_FADE_MS);
    const eased = easeOutQuad(rawT);
    hover.progress = lerp(hover.startProgress, goal, eased);
    if (rawT < 1) {
      hoverFading = true;
    } else {
      hover.progress = goal;
      if (goal === 0) hover.displayId = null;
    }
  } else if (goal === 0 && hover.displayId !== null) {
    hover.progress = 0;
    hover.displayId = null;
  }

  // Advance physics
  const physicsMoving = sim.step();
  if (wasMovingRef.current && !physicsMoving) {
    propsRef.current.onPositionsSettled?.(toPositionsMap(sim.exportPositions()));
    // A card's first fit is taken while the layout still draws together:
    // fit again at rest, or the nodes end as a knot in a third of the card.
    if (propsRef.current.compact && hasAutoFitRef.current) fitGraph(true);
  }
  wasMovingRef.current = physicsMoving;

  const {
    nodes: curNodes,
    edges: curEdges,
    selectedId: curSelected,
    showArrows: curArrows,
    showAllLabels: curAllLabels,
    showFolderHalos: curHalos,
    folderLabels: curFolders,
    searchMatchIds: curSearch,
  } = propsRef.current;
  const { byId, adj, biLinks } = lookupRef.current;
  const palette = paletteRef.current ?? resolveGraphThemePalette(container, darkRef.current);
  const fonts = fontsRef.current ?? resolveGraphCanvasFonts(container);
  fontsRef.current = fonts;
  const { panX, panY, zoom } = cameraRef.current;
  const positions = sim.getPositions();

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const toScreenX = (wx: number) => width / 2 + panX + wx * zoom;
  const toScreenY = (wy: number) => height / 2 + panY + wy * zoom;

  const hoverId = hover.displayId && byId.has(hover.displayId) ? hover.displayId : null;
  const hoverP = hoverId ? hover.progress : 0;
  const hoverNeighbors = hoverId ? adj.get(hoverId) : undefined;
  const validSelected = curSelected && byId.has(curSelected) ? curSelected : null;
  const selectedNeighbors = validSelected ? adj.get(validSelected) : undefined;
  const activeSpotId = hoverP > 0.05 && hoverId ? hoverId : validSelected;
  const searchActive = curSearch !== null && curSearch !== undefined;
  const narrowSearch = searchActive && curSearch.size <= SEARCH_FORCE_LABEL_LIMIT;
  const showSearchHalos = searchActive && curSearch.size <= SEARCH_HALO_LIMIT;

  const frame: CanvasFrameContext = {
    width,
    height,
    dark: darkRef.current,
    zoom,
    toScreenX,
    toScreenY,
    positions,
    nodes: curNodes,
    edges: curEdges,
    showArrows: curArrows,
    showAllLabels: curAllLabels,
    showFolderHalos: curHalos,
    folderLabels: curFolders,
    searchMatchIds: curSearch,
    byId,
    biLinks,
    palette,
    fonts,
    hoverId,
    hoverP,
    hoverNeighbors,
    validSelected,
    selectedNeighbors,
    activeSpotId,
    searchActive,
    narrowSearch,
    showSearchHalos,
    measureCached,
  };

  const deferredHaloLabels = drawFolderHalos(ctx, frame);
  drawEdges(ctx, frame);
  drawLinkTether(ctx, frame, linkDragRef.current);
  drawNodesAndLabels(ctx, frame, deferredHaloLabels);

  return physicsMoving || hoverFading || cameraMoving;
}
