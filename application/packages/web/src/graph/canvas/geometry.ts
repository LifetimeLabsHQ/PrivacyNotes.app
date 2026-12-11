import type { SavedGraphLayout, SavedNodePosition } from '../graphModel';
import type { ForceSimulation } from '../graphPhysics';
import type { CanvasEdge, CanvasNode, CanvasSize, GraphLookup, HoverTipState } from './types';

export const DRAG_THRESHOLD_MOUSE_PX = 5;
export const DRAG_THRESHOLD_TOUCH_PX = 8;
export const HOVER_FADE_MS = 200;
export const DOUBLE_CLICK_MS = 320;
export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 3.0;
const PREWARM_MAX_TICKS = 96;
const PREWARM_BUDGET_MS = 45;
export const SEARCH_FORCE_LABEL_LIMIT = 25;
export const SEARCH_HALO_LIMIT = 40;

export function toPhysicsRepel(strength: number): number {
  if (!Number.isFinite(strength) || strength <= 0) return 4200;
  return strength < 400 ? Math.max(20, strength) * 42 : strength;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function ambientLabelOpacity(degree: number, zoom: number, nodeCount: number): number {
  // Small vaults (like the 30-item demo) reveal titles earlier so the canvas feels alive.
  const boost = nodeCount <= 36 ? 0.35 : nodeCount <= 90 ? 0.15 : 0;
  const z = zoom + boost;
  // Top landmarks stay gently visible even at full-vault zoom so the graph is immediately readable
  // while the viewport label budget and generous collision padding prevent clutter.
  if (degree >= 6) return Math.max(0.82, smoothstep(0.14, 0.30, z));
  if (degree >= 4) return smoothstep(0.16, 0.36, z);
  if (degree >= 3) return smoothstep(0.42, 0.68, z);
  if (degree >= 2) return smoothstep(0.78, 1.02, z);
  if (degree >= 1) return smoothstep(1.10, 1.35, z);
  return smoothstep(1.38, 1.65, z);
}

export function prewarmSimulation(sim: ForceSimulation): void {
  if (sim.getAlpha() < 0.5) return;
  const deadline = performance.now() + PREWARM_BUDGET_MS;
  for (let i = 0; i < PREWARM_MAX_TICKS; i++) {
    if (!sim.step()) break;
    if ((i & 7) === 7 && performance.now() >= deadline) break;
  }
}

export function toSavedLayoutRecord(
  saved: ReadonlyMap<string, SavedNodePosition> | SavedGraphLayout | null | undefined,
): SavedGraphLayout | null {
  if (!saved) return null;
  if (saved instanceof Map) {
    const out: SavedGraphLayout = {};
    for (const [id, pos] of saved) out[id] = pos;
    return out;
  }
  return saved as SavedGraphLayout;
}

export function toPositionsMap(layout: SavedGraphLayout): Map<string, SavedNodePosition> {
  const out = new Map<string, SavedNodePosition>();
  for (const [id, pos] of Object.entries(layout)) out.set(id, pos);
  return out;
}

export function nodeRadius(node: CanvasNode): number {
  if (node.kind === 'folderHub') {
    const count = node.memberCount ?? 2;
    return Math.min(20, 13.5 + Math.sqrt(count) * 1.4);
  }
  if (node.kind === 'missing') return 6.5;
  return Math.min(14, 6 + Math.min(node.degree, 12) * 1.05);
}

export function isLinkableNode(node: CanvasNode): boolean {
  return node.kind !== 'missing' && node.kind !== 'folderHub';
}

export function easeOutQuad(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function buildGraphLookup(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
): GraphLookup {
  const byId = new Map<string, CanvasNode>();
  for (const n of nodes) byId.set(n.id, n);
  const adj = new Map<string, Set<string>>();
  const directedLinks = new Set<string>();
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    if (e.kind === 'link') directedLinks.add(`${e.source}->${e.target}`);
    let sa = adj.get(e.source);
    if (!sa) { sa = new Set(); adj.set(e.source, sa); }
    sa.add(e.target);
    let sb = adj.get(e.target);
    if (!sb) { sb = new Set(); adj.set(e.target, sb); }
    sb.add(e.source);
  }
  const biLinks = new Set<string>();
  for (const e of edges) {
    if (e.kind === 'link' && directedLinks.has(`${e.target}->${e.source}`)) {
      biLinks.add(e.key);
    }
  }
  return { byId, adj, biLinks };
}

// Flip & clamp hover tooltip cleanly inside container bounds
export function computeTooltipPosition(
  hoverTip: HoverTipState | null,
  size: CanvasSize,
): { left: number; top: number } | null {
  if (!hoverTip) return null;
  const { width, height } = size;
  const tipW = 224;
  const tipH = hoverTip.node.tags.length > 0 ? 124 : 88;
  const rawX = hoverTip.x + 16;
  const left = rawX + tipW > width - 10
    ? Math.max(10, hoverTip.x - tipW - 16)
    : Math.max(10, rawX);
  const rawY = hoverTip.y + 12;
  const top = rawY + tipH > height - 10
    ? Math.max(10, hoverTip.y - tipH - 12)
    : Math.max(10, rawY);
  return { left, top };
}
