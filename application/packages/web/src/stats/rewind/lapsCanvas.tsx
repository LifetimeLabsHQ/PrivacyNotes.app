import { type PointerEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { intlLocale } from '../../languages';
import { clamp, easeOutCubic } from './clock';
import { useBoxSize } from './stage';
import type { LapSegment, LapsScene } from './types';

const TURN = Math.PI * 2;
const HOLE = 0.36;
const MAKES_ROOM = 0.3;
const LAPS_DUR_MS = 1800;
const LAP_ZERO = '#2B0A1E';
const LAP_EXTRA = '#E3006F';
const TRACK_TINT = 'rgba(43, 10, 30, 0.08)';

interface Part {
  readonly index: number;
  readonly lap: number;
  readonly from: number;
  readonly to: number;
}

function layParts(segments: readonly LapSegment[]): Part[] {
  const parts: Part[] = [];
  let at = 0;
  for (let i = 0; i < segments.length; i++) {
    const end = at + Math.max(0.001, segments[i]!.laps);
    while (at < end - 1e-9) {
      const lap = Math.floor(at + 1e-9);
      const to = Math.min(end, lap + 1);
      parts.push({ index: i, lap, from: at, to });
      at = to;
    }
  }
  return parts;
}

function ringsAt(at: number, total: number): number {
  const whole = Math.floor(at);
  const maxRings = Math.max(1, Math.ceil(total));
  if (whole + 1 >= total) return maxRings;
  const t = clamp(0, (at - whole - 1 + MAKES_ROOM) / MAKES_ROOM, 1);
  return whole + 1 + t * t * (3 - 2 * t);
}

function paintLaps(
  ctx: CanvasRenderingContext2D,
  parts: readonly Part[],
  total: number,
  radius: number,
  ratio: number,
  at: number,
  hovered: number | null,
) {
  const hole = radius * HOLE;
  const ring = (radius - hole) / ringsAt(at, total);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, radius * 2, radius * 2);
  ctx.lineWidth = Math.max(1.5, ring - Math.min(4, ring * 0.12));

  // Faint dial ring anchors the clock geometry before the first lap completes.
  ctx.strokeStyle = TRACK_TINT;
  ctx.beginPath();
  ctx.arc(radius, radius, hole + 0.5 * ring, 0, TURN);
  ctx.stroke();

  for (const part of parts) {
    if (part.from >= at) break;
    const mid = hole + (part.lap + 0.5) * ring;
    const start = (part.from - part.lap) * TURN - TURN / 4;
    // Clamp sweep to >= 1px to avoid macOS GPU inverted-chord artifacts.
    const end = Math.max((Math.min(part.to, at) - part.lap) * TURN - TURN / 4, start + 1 / mid);
    const gap = (end - start) * mid > 4 ? 1.3 / mid : 0;
    ctx.globalAlpha = hovered === null || hovered === part.index ? 1 : 0.2;
    ctx.strokeStyle = part.lap === 0 ? LAP_ZERO : LAP_EXTRA;
    ctx.beginPath();
    ctx.arc(radius, radius, mid, start, end - gap);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function partAt(parts: readonly Part[], total: number, radius: number, x: number, y: number): Part | null {
  const hole = radius * HOLE;
  const far = Math.hypot(x - radius, y - radius);
  if (far < hole || far > radius) return null;
  const rings = Math.max(1, Math.ceil(total));
  const lap = Math.floor((far - hole) / ((radius - hole) / rings));
  if (lap < 0 || lap >= rings) return null;
  const pos = lap + ((Math.atan2(y - radius, x - radius) / TURN + 1.25) % 1);
  return parts.find((p) => p.from <= pos && pos < p.to) ?? null;
}

/** Counts up single numeric centerPrimary values cleanly while preserving exact final formatting. */
function animatedCenter(raw: string, progress: number): string {
  if (progress >= 0.999) return raw;
  const match = /^([^0-9-]*)(-?\d+(?:\.\d+)?)([^0-9]*)$/.exec(raw);
  if (!match) return raw;
  const target = Number(match[2]);
  if (!Number.isFinite(target)) return raw;
  const dot = match[2]!.indexOf('.');
  const dec = dot >= 0 ? match[2]!.length - dot - 1 : 0;
  const formatted = (target * progress).toLocaleString(intlLocale(), {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
  return `${match[1]}${formatted}${match[3]}`;
}

export function RewindLapsCanvas({
  laps,
  elapsed,
  onInteract,
  onHoverSegment,
}: {
  laps: LapsScene;
  elapsed: number;
  onInteract?: () => void;
  onHoverSegment?: (seg: LapSegment | null) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { w, h } = useBoxSize(boxRef);
  const [hovered, setHovered] = useState<number | null>(null);
  const parts = useMemo(() => layParts(laps.segments), [laps.segments]);
  const total = Math.max(laps.totalLaps, parts.length > 0 ? parts[parts.length - 1]!.to : 0.01);
  const radius = Math.max(48, Math.floor(Math.min(w || 0, h || 0) / 2));
  const diameter = radius * 2;
  const eased = easeOutCubic(clamp(0, elapsed / LAPS_DUR_MS, 1));

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || w < 20 || h < 20) return;
    const ratio = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const px = Math.round(diameter * ratio);
    if (canvas.width !== px) canvas.width = px;
    if (canvas.height !== px) canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (ctx) paintLaps(ctx, parts, total, radius, ratio, eased * total, hovered);
  }, [parts, total, radius, diameter, w, h, eased, hovered]);

  const pickAt = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const hit = partAt(parts, total, radius, e.clientX - rect.left, e.clientY - rect.top);
    const nextIdx = hit ? hit.index : null;
    if (nextIdx === hovered) return;
    setHovered(nextIdx);
    onHoverSegment?.(nextIdx !== null ? (laps.segments[nextIdx] ?? null) : null);
    if (nextIdx !== null) onInteract?.();
  };

  return (
    <div
      ref={boxRef}
      style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <div
        style={{ position: 'relative', width: diameter, height: diameter, touchAction: 'none' }}
        onTouchStart={(e) => e.stopPropagation()}
        onPointerDown={(e) => pickAt(e)}
        onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons > 0) pickAt(e); }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse' && hovered !== null) { setHovered(null); onHoverSegment?.(null); } }}
      >
        <canvas ref={canvasRef} aria-hidden="true" style={{ width: '100%', height: '100%', display: 'block' }} />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            padding: Math.round(radius * (1 - HOLE) + 4),
            textAlign: 'center',
          }}
        >
          <span
            className={`${radius < 100 ? 'text-heading' : 'text-display-2'} font-bold leading-none tabular-nums`}
            style={{ color: LAP_ZERO }}
          >
            {animatedCenter(laps.centerPrimary, eased)}
          </span>
          <span className="text-meta font-semibold leading-tight" style={{ color: LAP_ZERO, opacity: 0.78 }}>
            {laps.centerSub}
          </span>
        </div>
      </div>
    </div>
  );
}
