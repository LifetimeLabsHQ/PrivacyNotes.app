import { type PointerEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatDay } from '../../intlFormat';
import { intlLocale } from '../../languages';
import { clamp, easeOutQuart } from './clock';
import { measureVp, useBoxSize } from './stage';
import type { CityDay, CityScene } from './types';

const DAY_MS = 86_400_000;
const RISE_START = 140;
const RISE_WAVE = 580;
const RISE_TIME = 420;
const RECORD_AT = 780;
const RECORD_TIME = 560;
const FEWEST_WEEKS = 5;
const STREET = 0.09;
const SHEAR = 0.2;
const PORTRAIT_TURN = 0.96;

const STONE = ['#F8F4FF', '#BBA6F5', '#8A6CE0'] as const;
const LIME = ['#F1FFA6', '#DDFB4B', '#A3BF2B'] as const;
const POINTED = ['#FFC4A6', '#FF8552', '#CF4E22'] as const;
const GROUND = '#4B28BE';

type Pt = readonly [x: number, y: number];
interface Tower { readonly data: CityDay; readonly isRecord: boolean; readonly covers: boolean; readonly delay: number; readonly time: number; readonly height: number; readonly lot: readonly [Pt, Pt, Pt, Pt] }
interface CityLayout { readonly w: number; readonly h: number; readonly ratio: number; readonly towers: readonly Tower[]; readonly record: Tower; readonly peak: number; readonly ground: Path2D }

const metricOf = (d: CityDay) => (d.score > 0 ? d.score : d.items);

function layCity(
  scene: CityScene,
  w: number,
  h: number,
  headlineBox?: { right: number; bottom: number },
): CityLayout | null {
  if (w < 40 || h < 40 || scene.days.length === 0) return null;
  const sorted = [...scene.days].sort((a, b) => a.day.localeCompare(b.day));
  const active = sorted.filter((d) => metricOf(d) > 0);
  if (active.length === 0) return null;
  const { m, portrait } = measureVp(w, h);
  const ratio = Math.min(3, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const dayOf = (iso: string) => Math.round(Date.parse(iso) / DAY_MS);
  const start = dayOf(sorted[0]!.day);
  const lastDay = dayOf(sorted[sorted.length - 1]!.day);
  const best =
    active.find((d) => d.day === scene.recordDay) ??
    active.reduce((top, d) => (metricOf(d) > metricOf(top) ? d : top));

  // Align weeks so the record day stands in the front row with nothing permanently blocking it.
  const offset = 6 - ((((dayOf(best.day) - start) % 7) + 7) % 7);
  const used = Math.max(1, Math.floor((lastDay - start + offset) / 7) + 1);
  const weeks = Math.max(FEWEST_WEEKS, used);
  const rawPlaced = active.map((data) => {
    const at = dayOf(data.day) - start + offset;
    return { data, rawVal: metricOf(data), x: Math.floor(at / 7) + weeks - used, y: at % 7 };
  });
  // Compress extreme single-day spikes (e.g. a 50-item seed day beside 1-item days) so normal days still look like 3D buildings.
  const rawVals = rawPlaced.map((p) => p.rawVal).sort((a, b) => a - b);
  const rawMedian = Math.max(1, rawVals[Math.floor(rawVals.length / 2)]!);
  const rawBest = Math.max(1, rawVals[rawVals.length - 1]!);
  const gamma = rawBest > rawMedian * 4 ? 0.45 : rawBest > rawMedian * 2.5 ? 0.65 : 1;
  const placed = rawPlaced.map((p) => ({ ...p, val: Math.pow(p.rawVal, gamma) }));
  const rec = placed.find((p) => p.data.day === best.day)!;
  const [cos, sin] = [Math.cos(PORTRAIT_TURN), Math.sin(PORTRAIT_TURN)];
  const across = weeks * cos + 7 * sin;
  const shortPort = portrait && h < 660;
  const floor = h - (shortPort ? 128 : portrait ? 168 : 114);
  const size = shortPort
    ? Math.min((w * 0.78) / across, h * 0.052)
    : portrait
      ? Math.min((w * 0.88) / across, h * 0.078)
      : Math.min((w - m * 2) / (weeks - STREET * 2 + (7 - STREET * 2) * SHEAR), h * 0.108);

  const view = (rise: number) => {
    const [weekX, weekY] = portrait ? [cos * size, sin * 0.5 * size] : [size, 0];
    const [dayX, dayY] = portrait ? [-sin * size, cos * 0.5 * size] : [-SHEAR * size, rise * size];
    const left = portrait ? (w - across * size) / 2 - 7 * dayX : w - m - (weeks - STREET) * weekX - STREET * dayX;
    const top = floor - weeks * weekY - (7 - (portrait ? 0 : STREET)) * dayY;
    const snap = (v: number) => (portrait ? v : Math.round(v * ratio) / ratio);
    return { weekY, dayY, place: (x: number, y: number): Pt => [snap(left + x * weekX + y * dayX), snap(top + x * weekY + y * dayY)] };
  };

  const steep = view(0.3);
  const ceiling = Math.max(54, h * (portrait ? 0.14 : 0.15));
  const textRight = headlineBox?.right ?? 0;
  const textBottom = Math.max(ceiling, (headlineBox?.bottom ?? 0) + 52);
  const vals = placed.map((p) => p.val).sort((a, b) => a - b);
  const bestVal = Math.max(1, rec.val);
  const scale = Math.max(
    0.05,
    Math.min(
      (h * 0.56) / bestVal,
      (size * 2.3) / Math.max(1, vals[Math.floor(vals.length / 2)]!),
      ...placed.map(({ x, y, val }) => {
        const [lx, base] = steep.place(x, y);
        return Math.max(10, base - (lx < textRight ? textBottom : ceiling)) / Math.max(1, val);
      }),
    ),
  );
  const rise = Math.min(
    0.3,
    ...placed.filter(({ y }) => y < 6).map(({ y, val }) => Math.max(0.2, ((bestVal - val) * scale * 0.8) / ((6 - y) * size))),
  );
  const { weekY, dayY, place } = view(rise);
  const lotOf = (x: number, y: number): readonly [Pt, Pt, Pt, Pt] => [
    place(x + STREET, y + 1 - STREET),
    place(x + 1 - STREET, y + 1 - STREET),
    place(x + 1 - STREET, y + STREET),
    place(x + STREET, y + STREET),
  ];

  const depth = (p: { x: number; y: number }) => p.x * weekY + p.y * dayY;
  const recordLot = lotOf(rec.x, rec.y);
  const recordDepth = depth(rec);
  const towers: Tower[] = [...placed]
    .sort((a, b) => depth(a) - depth(b) || a.x - b.x)
    .map(({ data, val, x, y }) => {
      const isRecord = data.day === best.day;
      const lot = lotOf(x, y);
      const height = Math.round(Math.max(14, val * scale) * ratio) / ratio;
      return {
        data,
        isRecord,
        covers: !isRecord && depth({ x, y }) > recordDepth && Math.abs(lot[0][0] - recordLot[0][0]) < size * 1.35 && lot[3][1] - height < recordLot[3][1],
        delay: isRecord ? RECORD_AT : RISE_START + (x / weeks) * RISE_WAVE + y * 14,
        time: isRecord ? RECORD_TIME : RISE_TIME,
        height,
        lot,
      };
    });

  const ground = new Path2D();
  for (let x = 0; x < weeks; x++) {
    for (let y = 0; y < 7; y++) {
      const [a, b, c, e] = lotOf(x, y);
      ground.moveTo(a[0], a[1]); ground.lineTo(b[0], b[1]); ground.lineTo(c[0], c[1]); ground.lineTo(e[0], e[1]); ground.closePath();
    }
  }
  const record = towers.find((t) => t.isRecord)!;
  const around = towers.filter((t) => Math.abs(t.lot[0][0] - recordLot[0][0]) < size * 3.5);
  const rawPeak = Math.min(Math.min(...around.map((t) => t.lot[3][1] - t.height)) - 8, record.lot[3][1] - record.height - 18);
  const peak = Math.min(record.lot[3][1] - record.height - 14, Math.max(ceiling, rawPeak));
  return { w, h, ratio, towers, record, peak, ground };
}

function fillQuad(ctx: CanvasRenderingContext2D, color: string, p0: Pt, p1: Pt, p2: Pt, p3: Pt) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]);
  ctx.fill();
}

function paintCity(ctx: CanvasRenderingContext2D, city: CityLayout, elapsed: number, hoveredDay: string | null) {
  ctx.setTransform(city.ratio, 0, 0, city.ratio, 0, 0);
  ctx.clearRect(0, 0, city.w, city.h);
  ctx.globalAlpha = clamp(0, elapsed / 260, 1);
  ctx.fillStyle = GROUND;
  ctx.fill(city.ground);
  ctx.globalAlpha = 1;

  const frontAlpha = 1 - 0.84 * clamp(0, (elapsed - RECORD_AT) / 400, 1);
  for (const tower of city.towers) {
    if (elapsed <= tower.delay) continue;
    const z = tower.height * easeOutQuart(clamp(0, (elapsed - tower.delay) / tower.time, 1));
    const [a, b, c, e] = tower.lot;
    const isHovered = tower.data.day === hoveredDay;
    const colors = isHovered ? POINTED : tower.isRecord ? LIME : STONE;
    if (tower.covers && !isHovered) ctx.globalAlpha = frontAlpha;
    const [at, bt, ct, et]: readonly [Pt, Pt, Pt, Pt] = [[a[0], a[1] - z], [b[0], b[1] - z], [c[0], c[1] - z], [e[0], e[1] - z]];
    fillQuad(ctx, colors[1], a, b, bt, at);
    fillQuad(ctx, colors[2], b, c, ct, bt);
    fillQuad(ctx, colors[0], at, bt, ct, et);
    ctx.globalAlpha = 1;
  }

  const spireT = clamp(0, (elapsed - RECORD_AT - RECORD_TIME * 0.5) / 260, 1);
  if (hoveredDay === null && spireT > 0) {
    const recZ = city.record.height * easeOutQuart(clamp(0, (elapsed - RECORD_AT) / RECORD_TIME, 1));
    const [front, , back] = city.record.lot;
    const roofY = (front[1] + back[1]) / 2 - recZ;
    ctx.fillStyle = LIME[1];
    ctx.fillRect((front[0] + back[0]) / 2 - 1.5, roofY, 3, (city.peak - roofY) * spireT);
  }
}

/** Convex 6-vertex silhouette hit test, frontmost tower first. */
function towerAt(city: CityLayout, x: number, y: number): Tower | null {
  for (let i = city.towers.length - 1; i >= 0; i--) {
    const tower = city.towers[i]!;
    const [a, b, c, e] = tower.lot;
    if (x < a[0] || x > c[0] || y > b[1] || y < e[1] - tower.height) continue;
    const outline: readonly Pt[] = [a, b, c, [c[0], c[1] - tower.height], [e[0], e[1] - tower.height], [a[0], a[1] - tower.height]];
    if (outline.every(([x0, y0], j) => {
      const [x1, y1] = outline[(j + 1) % outline.length]!;
      return (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0) <= 0;
    })) return tower;
  }
  return null;
}

export function RewindCityCanvas({
  city,
  elapsed,
  onInteract,
  onSelectDay,
  headlineBox,
}: {
  city: CityScene;
  elapsed: number;
  onInteract?: () => void;
  onSelectDay?: (day: CityDay | null) => void;
  headlineBox?: { right: number; bottom: number };
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { w, h } = useBoxSize(boxRef);
  const [hovered, setHovered] = useState<CityDay | null>(null);
  const boxRight = headlineBox?.right;
  const boxBottom = headlineBox?.bottom;
  const layout = useMemo(
    () => layCity(city, w, h, boxRight !== undefined && boxBottom !== undefined ? { right: boxRight, bottom: boxBottom } : undefined),
    [city, w, h, boxRight, boxBottom],
  );

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !layout) return;
    const [pw, ph] = [Math.round(layout.w * layout.ratio), Math.round(layout.h * layout.ratio)];
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    const ctx = canvas.getContext('2d');
    if (ctx) paintCity(ctx, layout, elapsed, hovered?.day ?? null);
  }, [layout, elapsed, hovered]);

  const pickAt = (e: PointerEvent<HTMLDivElement>) => {
    if (!layout) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const next = towerAt(layout, e.clientX - rect.left, e.clientY - rect.top)?.data ?? null;
    if (next?.day === hovered?.day) return;
    setHovered(next);
    onSelectDay?.(next);
    if (next) onInteract?.();
  };

  const activeTower = layout && hovered ? (layout.towers.find((t) => t.data.day === hovered.day) ?? layout.record) : layout?.record;
  const labelOpacity = hovered ? 1 : clamp(0, (elapsed - RECORD_AT - 220) / 260, 1);
  const countVal = activeTower ? (activeTower.data.items > 0 ? activeTower.data.items : activeTower.data.words) : 0;
  const anchorX = activeTower ? clamp(54, (activeTower.lot[0][0] + activeTower.lot[2][0]) / 2, Math.max(54, w - 54)) : 0;
  const anchorY = activeTower ? (hovered ? activeTower.lot[3][1] - activeTower.height - 10 : layout!.peak - 6) : 0;

  return (
    <div
      ref={boxRef}
      style={{ position: 'relative', width: '100%', height: '100%', touchAction: 'none' }}
      onTouchStart={(e) => e.stopPropagation()}
      onPointerDown={(e) => pickAt(e)}
      onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons > 0) pickAt(e); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse' && hovered !== null) { setHovered(null); onSelectDay?.(null); } }}
    >
      <canvas ref={canvasRef} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
      {activeTower && labelOpacity > 0.01 ? (
        <div
          style={{
            position: 'absolute', left: anchorX, top: Math.max(44, anchorY),
            transform: 'translate(-50%, -100%)', opacity: labelOpacity, pointerEvents: 'none',
            padding: '4px 10px', borderRadius: 10, background: hovered ? POINTED[1] : LIME[1],
            color: '#190A4D', textAlign: 'center', whiteSpace: 'nowrap', boxShadow: '0 6px 20px rgba(10, 4, 32, 0.32)',
          }}
        >
          <div className="text-title font-bold leading-none tabular-nums">{countVal.toLocaleString(intlLocale())}</div>
          <div className="text-meta font-semibold leading-tight">{formatDay(activeTower.data.day, 'dayMonth')}</div>
        </div>
      ) : null}
    </div>
  );
}
