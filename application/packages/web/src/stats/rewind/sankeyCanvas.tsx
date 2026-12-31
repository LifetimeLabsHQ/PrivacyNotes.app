import { type PointerEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale } from '../../languages';
import { clamp, easeOutCubic } from './clock';
import { PILLAR_LABEL_KEY, useBoxSize } from './stage';
import type { PlacePoint, PlacesScene, SankeyLink, SankeyNode, SankeyScene } from './types';

const SANKEY_DUR_MS = 1300;
const PLACES_DUR_MS = 1400;

interface NodeRect { readonly index: number; readonly node: SankeyNode; readonly x: number; readonly y: number; readonly h: number }
interface Ribbon { readonly index: number; readonly link: SankeyLink; readonly ay: number; readonly ah: number; readonly by: number; readonly bh: number; readonly c0: string; readonly c1: string }
type SankeyHover = { side: 'left' | 'right' | 'link'; index: number } | null;
interface ProjectedPlace { readonly place: PlacePoint; readonly x: number; readonly y: number; readonly r: number }

function syncCanvas(canvas: HTMLCanvasElement | null, w: number, h: number): CanvasRenderingContext2D | null {
  if (!canvas || w < 40 || h < 40) return null;
  const ratio = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const [pw, ph] = [Math.round(w * ratio), Math.round(h * ratio)];
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, w, h);
  return ctx;
}

function drawPill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign, fg: string, bg: string) {
  const tw = ctx.measureText(text).width;
  const bx = align === 'left' ? x : align === 'right' ? x - tw - 14 : x - tw / 2 - 7;
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(bx, y - 10, tw + 14, 20, 6); ctx.fill();
  ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, bx + 7, y + 0.5);
}

function stackSide(nodes: readonly SankeyNode[], x: number, h: number, minH: number): NodeRect[] {
  if (nodes.length === 0) return [];
  const gap = clamp(6, h * 0.025, 12);
  const usable = Math.max(20, h - 20 - gap * (nodes.length - 1));
  const sum = Math.max(1, nodes.reduce((s, n) => s + Math.max(1, n.total), 0));
  const raw = nodes.map((n) => Math.max(minH, (Math.max(1, n.total) / sum) * usable));
  const scale = usable / raw.reduce((s, v) => s + v, 0);
  let y = 10;
  return nodes.map((node, index) => { const nh = raw[index]! * scale; const e = { index, node, x, y, h: nh }; y += nh + gap; return e; });
}

export function RewindSankeyCanvas({ flow, elapsed, onInteract }: { flow: SankeyScene; elapsed: number; onInteract?: () => void }) {
  const { t } = useTranslation(['shell', 'notes', 'settings']);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { w, h } = useBoxSize(boxRef);
  const [hover, setHover] = useState<SankeyHover>(null);

  const layout = useMemo(() => {
    if (w < 40 || h < 40 || flow.left.length === 0 || flow.right.length === 0) return null;
    const barW = w < 460 ? 10 : 14;
    const minH = w < 460 ? 24 : 32;
    const [left, right] = [stackSide(flow.left, 0, h, minH), stackSide(flow.right, w - barW, h, minH)];
    const [sumL, sumR, usedL, usedR] = [left.map(() => 0), right.map(() => 0), left.map(() => 0), right.map(() => 0)];
    const ordered = [...flow.links].sort((a, b) => a.from - b.from || a.to - b.to);
    for (const link of ordered) {
      if (link.value > 0 && left[link.from] && right[link.to]) { sumL[link.from]! += link.value; sumR[link.to]! += link.value; }
    }
    const ribbons: Ribbon[] = [];
    for (let i = 0; i < ordered.length; i++) {
      const link = ordered[i]!;
      const [l, r] = [left[link.from], right[link.to]];
      if (!l || !r || link.value <= 0) continue;
      const [ah, bh] = [(link.value / Math.max(1, sumL[link.from]!)) * l.h, (link.value / Math.max(1, sumR[link.to]!)) * r.h];
      ribbons.push({ index: i, link, ay: l.y + usedL[link.from]!, ah, by: r.y + usedR[link.to]!, bh, c0: l.node.color, c1: r.node.color });
      usedL[link.from]! += ah; usedR[link.to]! += bh;
    }
    return { w, h, barW, left, right, ribbons };
  }, [flow, w, h]);

  useLayoutEffect(() => {
    if (!layout) return;
    const ctx = syncCanvas(canvasRef.current, layout.w, layout.h);
    if (!ctx) return;
    const sweep = easeOutCubic(clamp(0, elapsed / SANKEY_DUR_MS, 1));
    const rightAlpha = clamp(0, (sweep - 0.65) / 0.35, 1);
    const [x0, x1] = [layout.barW, layout.w - layout.barW];
    const mid = (x0 + x1) / 2;
    const loc = intlLocale();
    const isLit = (r: Ribbon) =>
      hover === null || (hover.side === 'left' && r.link.from === hover.index) || (hover.side === 'right' && r.link.to === hover.index) || (hover.side === 'link' && r.index === hover.index);

    ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, (x1 - x0) * sweep, layout.h); ctx.clip();
    for (const r of layout.ribbons) {
      const grad = ctx.createLinearGradient(x0, 0, x1, 0);
      grad.addColorStop(0, r.c0); grad.addColorStop(1, r.c1);
      ctx.globalAlpha = hover ? (isLit(r) ? 0.86 : 0.09) : r.index === 0 ? 0.72 : 0.38;
      ctx.fillStyle = grad; ctx.beginPath();
      ctx.moveTo(x0, r.ay); ctx.bezierCurveTo(mid, r.ay, mid, r.by, x1, r.by);
      ctx.lineTo(x1, r.by + r.bh); ctx.bezierCurveTo(mid, r.by + r.bh, mid, r.ay + r.ah, x0, r.ay + r.ah);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    const maxChars = layout.w < 400 ? 13 : 24;
    ctx.font = `700 ${layout.w < 460 ? 11 : 13}px ui-sans-serif, system-ui, sans-serif`;
    const labelOf = (n: SankeyNode) => {
      const raw = n.pillar ? t(PILLAR_LABEL_KEY[n.pillar]) : n.label;
      return `${raw.length > maxChars ? `${raw.slice(0, maxChars - 1)}...` : raw} ${n.total.toLocaleString(loc)}`;
    };
    for (const [side, list, alpha, align, lx] of [
      ['left', layout.left, 1, 'left', x0 + 8],
      ['right', layout.right, rightAlpha, 'right', x1 - 8],
    ] as const) {
      for (const n of list) {
        const lit = hover === null || (hover.side === side && hover.index === n.index) || layout.ribbons.some((r) => (side === 'left' ? r.link.from : r.link.to) === n.index && isLit(r));
        ctx.globalAlpha = alpha * (lit ? 1 : 0.25);
        ctx.fillStyle = n.node.color;
        ctx.beginPath(); ctx.roundRect(n.x, n.y, layout.barW, n.h, 4); ctx.fill();
        drawPill(ctx, labelOf(n.node), lx, n.y + n.h / 2, align, '#F6F1E1', 'rgba(4, 34, 26, 0.76)');
      }
    }
    ctx.globalAlpha = 1;
  }, [layout, elapsed, hover, t]);

  const pickAt = (e: PointerEvent<HTMLDivElement>) => {
    if (!layout) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - rect.left, e.clientY - rect.top];
    let next: SankeyHover = null;
    if (px < layout.w * 0.36) { const hit = layout.left.find((n) => py >= n.y && py <= n.y + n.h); if (hit) next = { side: 'left', index: hit.index }; }
    else if (px > layout.w * 0.64) { const hit = layout.right.find((n) => py >= n.y && py <= n.y + n.h); if (hit) next = { side: 'right', index: hit.index }; }
    else {
      const u = clamp(0, (px - layout.barW) / Math.max(1, layout.w - layout.barW * 2), 1);
      const s = u * u * (3 - 2 * u);
      const hit = layout.ribbons.find((r) => py >= r.ay + (r.by - r.ay) * s - 4 && py <= r.ay + r.ah + (r.by + r.bh - r.ay - r.ah) * s + 4);
      if (hit) next = { side: 'link', index: hit.index };
    }
    if (next?.side === hover?.side && next?.index === hover?.index) return;
    setHover(next);
    if (next) onInteract?.();
  };

  return (
    <div
      ref={boxRef}
      style={{ position: 'relative', width: '100%', height: '100%', touchAction: 'none' }}
      onTouchStart={(e) => e.stopPropagation()}
      onPointerDown={(e) => pickAt(e)}
      onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons > 0) pickAt(e); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse' && hover !== null) setHover(null); }}
    >
      <canvas ref={canvasRef} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}

export function RewindPlacesCanvas({
  places, elapsed, activeName, onInteract, onHoverPlace, onPinPlace,
}: {
  places: PlacesScene;
  elapsed: number;
  activeName?: string | null;
  onInteract?: () => void;
  onHoverPlace?: (place: PlacePoint | null) => void;
  onPinPlace?: (place: PlacePoint) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { w, h } = useBoxSize(boxRef);
  const [hovered, setHovered] = useState<string | null>(null);
  const selected = hovered ?? activeName ?? null;

  const projected = useMemo<ProjectedPlace[]>(() => {
    if (w < 40 || h < 40 || places.places.length === 0) return [];
    const ordered = [...places.places].sort((a, b) => a.firstDay.localeCompare(b.firstDay));
    const lats = ordered.map((p) => p.lat);
    const cosLat = Math.max(0.25, Math.cos((((Math.min(...lats) + Math.max(...lats)) / 2) * Math.PI) / 180));
    const [xs, ys] = [ordered.map((p) => p.lng * cosLat), ordered.map((p) => -p.lat)];
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const [padX, padY] = [Math.max(44, w * 0.12), Math.max(44, h * 0.16)];
    const scale = Math.min((w - padX * 2) / Math.max(0.02, maxX - minX), (h - padY * 2) / Math.max(0.02, maxY - minY));
    const [ox, oy] = [(w - (maxX - minX) * scale) / 2, (h - (maxY - minY) * scale) / 2];
    const maxCount = Math.max(1, ...ordered.map((p) => p.count));
    const nodes = ordered.map((place, i) => ({
      place,
      x: ordered.length === 1 ? w / 2 : ox + (xs[i]! - minX) * scale,
      y: ordered.length === 1 ? h / 2 : oy + (ys[i]! - minY) * scale,
      r: 6 + Math.sqrt(Math.max(1, place.count) / maxCount) * 8,
    }));
    // Separate tightly clustered nearby cities (e.g. Europe + Japan on one map) while keeping relative geography intact.
    const minSep = Math.max(66, Math.min(138, Math.min(w * 0.14, h * 0.28)));
    const clampX = Math.max(32, padX * 0.65);
    const clampY = Math.max(38, padY * 0.72);
    for (let iter = 0; iter < 48; iter++) {
      let moved = false;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i]!, b = nodes[j]!;
          let dx = b.x - a.x, dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          if (dist >= minSep) continue;
          if (dist < 0.5) { dx = (j % 2 ? 1 : -1) * 0.7; dy = (i % 2 ? -1 : 1) * 0.7; dist = Math.hypot(dx, dy); }
          const push = (minSep - dist) * 0.54;
          const [ux, uy] = [dx / dist, dy / dist];
          a.x = clamp(clampX, a.x - ux * push, w - clampX);
          a.y = clamp(clampY, a.y - uy * push, h - clampY);
          b.x = clamp(clampX, b.x + ux * push, w - clampX);
          b.y = clamp(clampY, b.y + uy * push, h - clampY);
          moved = true;
        }
      }
      if (!moved) break;
    }
    return nodes;
  }, [places, w, h]);

  useLayoutEffect(() => {
    const ctx = syncCanvas(canvasRef.current, w, h);
    if (!ctx) return;
    ctx.fillStyle = `rgba(143, 211, 255, ${(0.15 * clamp(0, elapsed / 320, 1)).toFixed(3)})`;
    for (let gx = 12; gx < w; gx += 24) for (let gy = 12; gy < h; gy += 24) ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);

    const arcProg = easeOutCubic(clamp(0, elapsed / PLACES_DUR_MS, 1)) * Math.max(1, projected.length - 1);
    for (let i = 0; i < projected.length - 1; i++) {
      const t = clamp(0, arcProg - i, 1);
      if (t <= 0) continue;
      const [a, b] = [projected[i]!, projected[i + 1]!];
      const [cx, cy] = [(a.x + b.x) / 2, (a.y + b.y) / 2 - Math.min(90, Math.hypot(b.x - a.x, b.y - a.y) * 0.24)];
      const [q0x, q0y, q1x, q1y] = [a.x + (cx - a.x) * t, a.y + (cy - a.y) * t, cx + (b.x - cx) * t, cy + (b.y - cy) * t];
      const [ex, ey] = [q0x + (q1x - q0x) * t, q0y + (q1y - q0y) * t];
      ctx.strokeStyle = 'rgba(221, 251, 75, 0.58)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(q0x, q0y, ex, ey); ctx.stroke();
      if (t < 0.99) { ctx.fillStyle = '#DDFB4B'; ctx.beginPath(); ctx.arc(ex, ey, 3.2, 0, Math.PI * 2); ctx.fill(); }
    }

    const topName = projected.reduce<ProjectedPlace | null>((top, p) => (!top || p.place.count > top.place.count ? p : top), null)?.place.name;
    const pulse = 1 + 0.14 * Math.sin(elapsed * 0.005);
    for (let i = 0; i < projected.length; i++) {
      const node = projected[i]!;
      const appear = clamp(0, (arcProg + 0.35 - i * 0.85) / 0.45, 1);
      if (appear <= 0) continue;
      const lit = selected ? node.place.name === selected : node.place.name === topName;
      const rr = node.r * (0.4 + 0.6 * appear);
      ctx.fillStyle = lit ? 'rgba(221, 251, 75, 0.24)' : 'rgba(143, 211, 255, 0.18)';
      ctx.beginPath(); ctx.arc(node.x, node.y, rr * (lit ? 2.1 * pulse : 1.7), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = lit ? '#DDFB4B' : '#8FD3FF';
      ctx.beginPath(); ctx.arc(node.x, node.y, rr, 0, Math.PI * 2); ctx.fill();
    }

    if (arcProg > 0.4) {
      ctx.font = `700 ${w < 460 ? 11 : 12}px ui-sans-serif, system-ui, sans-serif`;
      // Deterministic order keeps label positions steady on hover instead of jumping around.
      const ranked = [...projected].sort((a, b) => b.place.count - a.place.count || a.place.name.localeCompare(b.place.name));
      const dotBoxes: [number, number, number, number][] = projected.map((n) => [n.x - n.r - 4, n.y - n.r - 4, n.x + n.r + 4, n.y + n.r + 4]);
      const boxes: [number, number, number, number][] = [...dotBoxes];
      const overlapArea = (a: [number, number, number, number], b: [number, number, number, number], pad: number) => {
        const ox = Math.min(a[2] + pad, b[2]) - Math.max(a[0] - pad, b[0]);
        const oy = Math.min(a[3] + pad, b[3]) - Math.max(a[1] - pad, b[1]);
        return ox > 0 && oy > 0 ? ox * oy : 0;
      };
      const placed: Array<{ node: ProjectedPlace; x: number; y: number; lit: boolean }> = [];
      for (const node of ranked) {
        const tw = ctx.measureText(node.place.name).width + 14;
        const minX = Math.min(w / 2, tw / 2 + 6);
        const maxX = Math.max(minX, w - tw / 2 - 6);
        const vPad = node.r + 20;
        const hPad = node.r + tw / 2 + 10;
        const candidates: [number, number][] = [
          [clamp(minX, node.x, maxX), node.y - vPad],
          [clamp(minX, node.x, maxX), node.y + vPad],
          [node.x + hPad, node.y],
          [node.x - hPad, node.y],
          [clamp(minX, node.x + tw * 0.32, maxX), node.y - vPad],
          [clamp(minX, node.x - tw * 0.32, maxX), node.y - vPad],
          [clamp(minX, node.x + tw * 0.32, maxX), node.y + vPad],
          [clamp(minX, node.x - tw * 0.32, maxX), node.y + vPad],
        ];
        const lit = selected ? node.place.name === selected : node.place.name === topName;
        let picked: [number, number] | null = null;
        let fallback: { pos: [number, number]; cost: number } | null = null;
        for (const [lx, ly] of candidates) {
          if (ly < 13 || ly > h - 13 || lx - tw / 2 < 4 || lx + tw / 2 > w - 4) continue;
          const box: [number, number, number, number] = [lx - tw / 2, ly - 10, lx + tw / 2, ly + 10];
          const cost = boxes.reduce((sum, b, idx) => sum + overlapArea(box, b, idx < dotBoxes.length ? 2 : 4), 0);
          if (cost === 0) { boxes.push(box); picked = [lx, ly]; break; }
          if (!fallback || cost < fallback.cost) fallback = { pos: [lx, ly], cost };
        }
        // Small maps and the active place always get their label (least-overlap fallback if tight).
        if (!picked && fallback && (lit || projected.length <= 8)) {
          picked = fallback.pos;
          boxes.push([picked[0] - tw / 2, picked[1] - 10, picked[0] + tw / 2, picked[1] + 10]);
        }
        if (picked) placed.push({ node, x: picked[0], y: picked[1], lit });
      }
      placed.sort((a, b) => Number(a.lit) - Number(b.lit));
      for (const item of placed) {
        drawPill(ctx, item.node.place.name, item.x, item.y, 'center', item.lit ? '#DDFB4B' : '#F0F8FF', 'rgba(7, 37, 64, 0.84)');
      }
    }
  }, [projected, w, h, elapsed, selected]);

  const hitNode = (e: PointerEvent<HTMLDivElement>): ProjectedPlace | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - rect.left, e.clientY - rect.top];
    let best: ProjectedPlace | null = null;
    let bestD = Infinity;
    for (const node of projected) {
      const d = Math.hypot(node.x - px, node.y - py);
      if (d <= Math.max(24, node.r + 14) && d < bestD) { bestD = d; best = node; }
    }
    return best;
  };

  const hoverAt = (e: PointerEvent<HTMLDivElement>) => {
    const best = hitNode(e);
    const nextName = best?.place.name ?? null;
    if (nextName === hovered) return;
    setHovered(nextName);
    onHoverPlace?.(best?.place ?? null);
    if (best) onInteract?.();
  };

  return (
    <div
      ref={boxRef}
      style={{ position: 'relative', width: '100%', height: '100%', touchAction: 'none' }}
      onTouchStart={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        const best = hitNode(e);
        if (best) { setHovered(best.place.name); onPinPlace?.(best.place); onInteract?.(); }
      }}
      onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons > 0) hoverAt(e); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse' && hovered !== null) { setHovered(null); onHoverPlace?.(null); } }}
    >
      <canvas ref={canvasRef} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}
