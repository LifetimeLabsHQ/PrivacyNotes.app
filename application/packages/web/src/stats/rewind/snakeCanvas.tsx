import { type PointerEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clamp, easeOutCubic } from './clock';
import { useBoxSize } from './stage';
import type { DeepestScene } from './types';

const THICK = 0.62;
const MOST_ROWS = 61;
const SNAKE_DUR_MS = 1800;
const TONES = [
  ['#2A0B02', '#BE4114'],
  ['#FFF3E2', '#F57D4F'],
] as const;

type Piece = { readonly from: number; readonly to: number; readonly x: number; readonly y: number; readonly right: boolean; readonly bend?: number };
interface SnakeBlock { readonly index: number; readonly tone: 0 | 1; readonly words: number; readonly label: string; readonly from: number; readonly to: number }
interface SnakeLayout {
  readonly w: number;
  readonly h: number;
  readonly thick: number;
  readonly corner: number;
  readonly gap: number;
  readonly length: number;
  readonly pieces: readonly Piece[];
  readonly blocks: readonly SnakeBlock[];
}

function laySnake(deepest: DeepestScene, w: number, h: number): SnakeLayout | null {
  if (w < 40 || h < 40) return null;
  const chunks = deepest.chunks.length > 0 ? deepest.chunks : [{ tone: 0 as const, words: deepest.words, label: deepest.title }];
  const count = chunks.length;

  const fold = (rows: number) => {
    const row = h / (rows - 1 + THICK);
    const thick = row * THICK;
    const left = (row + thick) / 2;
    const right = w - left;
    const length = right + (right - left) * (rows - 2) + (w - left) + ((rows - 1) * Math.PI * row) / 2;
    const block = right >= left && w - left >= row ? Math.min(length / count, thick) : 0;
    return { rows, row, thick, left, right, length, block };
  };

  // Odd row counts keep the final row exiting cleanly to the right.
  let best = fold(3);
  for (let rows = 5; rows <= MOST_ROWS; rows += 2) {
    const next = fold(rows);
    if (next.block > best.block) best = next;
  }
  if (best.block <= 0) {
    best = fold(Math.min(MOST_ROWS, Math.max(3, Math.ceil((h * (1 + THICK)) / Math.max(24, w)) | 1)));
  }

  const { rows, row, thick, left, right, length } = best;
  const pieces: Piece[] = [];
  let at = 0;
  const push = (long: number, piece: Omit<Piece, 'from' | 'to'>) => { pieces.push({ ...piece, from: at, to: at + long }); at += long; };
  for (let i = 0; i < rows; i++) {
    const forward = i % 2 === 0;
    const y = thick / 2 + i * row;
    const start = i === 0 ? 0 : forward ? left : right;
    const stop = i === rows - 1 ? w : forward ? right : left;
    push(Math.abs(stop - start), { x: start, y, right: forward });
    if (i < rows - 1) push((Math.PI * row) / 2, { x: stop, y: y + row / 2, right: forward, bend: row / 2 });
  }

  const avg = Math.max(1, chunks.reduce((s, c) => s + Math.max(1, c.words), 0) / count);
  const weights = chunks.map((c) => clamp(0.55, Math.max(1, c.words) / avg, 1.8));
  const totalWt = weights.reduce((s, v) => s + v, 0);
  const lens = weights.map((wt) => (wt / totalWt) * length);
  const minEach = Math.min(...lens);
  const gap = Math.min(3, minEach * 0.2);
  const corner = Math.min(9, thick * 0.18, Math.max(1.2, (minEach - gap) * 0.25));

  const blocks: SnakeBlock[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const len = lens[i]!;
    const c = chunks[i]!;
    blocks.push({ index: i, tone: c.tone, words: c.words, label: c.label, from: i === 0 ? -gap / 2 : cursor, to: i === count - 1 ? length + gap / 2 : cursor + len });
    cursor += len;
  }
  return { w, h, thick, corner, gap, length, pieces, blocks };
}

function placeAt(pieces: readonly Piece[], at: number, side = 0): { x: number; y: number } {
  const p = pieces.find((q) => at < q.to) ?? pieces[pieces.length - 1]!;
  const way = p.right ? 1 : -1;
  if (p.bend === undefined) return { x: p.x + way * (at - p.from), y: p.y - way * side };
  const angle = -Math.PI / 2 + (way * (at - p.from)) / p.bend;
  const far = p.bend + way * side;
  return { x: p.x + Math.cos(angle) * far, y: p.y + Math.sin(angle) * far };
}

function insetOf(snake: SnakeLayout, at: number, side: number, room: number): number {
  const p = snake.pieces.find((q) => at < q.to) ?? snake.pieces[snake.pieces.length - 1]!;
  const stretch = p.bend === undefined ? 1 : p.bend / (p.bend + (p.right ? side : -side));
  return Math.min((snake.corner + snake.gap / 2) * stretch, room * 0.46);
}

function traceSide(ctx: CanvasRenderingContext2D, pieces: readonly Piece[], from: number, to: number, side: number, back: boolean) {
  for (let i = back ? pieces.length - 1 : 0; i >= 0 && i < pieces.length; i += back ? -1 : 1) {
    const p = pieces[i]!;
    const [lo, hi] = [Math.max(from, p.from) - p.from, Math.min(to, p.to) - p.from];
    // Skip sub-pixel arc slivers to avoid macOS CoreGraphics mis-swept chords.
    if (hi - lo < (p.bend === undefined ? 0.01 : 1)) continue;
    const [start, stop] = back ? [hi, lo] : [lo, hi];
    const way = p.right ? 1 : -1;
    if (p.bend === undefined) {
      ctx.lineTo(p.x + way * start, p.y - way * side);
      ctx.lineTo(p.x + way * stop, p.y - way * side);
    } else {
      const ang = (len: number) => -Math.PI / 2 + (way * len) / p.bend!;
      ctx.arc(p.x, p.y, p.bend + way * side, ang(start), ang(stop), p.right === back);
    }
  }
}

function paintSnake(ctx: CanvasRenderingContext2D, snake: SnakeLayout, ratio: number, at: number, hovered: number | null) {
  const { thick, corner, gap, pieces, blocks } = snake;
  const side = thick / 2 - corner;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, snake.w, snake.h);
  ctx.lineWidth = corner * 2;
  ctx.lineJoin = 'round';
  for (let tone = 0; tone < 2; tone++) {
    for (let faded = 0; faded < 2; faded++) {
      const color = TONES[tone]![faded]!;
      ctx.beginPath();
      for (const b of blocks) {
        if (b.from >= at) break;
        const end = Math.min(b.to, at);
        const room = end - b.from;
        if (room < corner * 2 + gap || b.tone !== tone || Number(hovered !== null && hovered !== b.index) !== faded) continue;
        const [fOut, tOut] = [b.from + insetOf(snake, b.from, side, room), end - insetOf(snake, end, side, room)];
        const [fIn, tIn] = [b.from + insetOf(snake, b.from, -side, room), end - insetOf(snake, end, -side, room)];
        const head = placeAt(pieces, fOut, side);
        ctx.moveTo(head.x, head.y);
        traceSide(ctx, pieces, fOut, tOut, side, false);
        traceSide(ctx, pieces, fIn, tIn, -side, true);
        ctx.closePath();
      }
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.fill();
      ctx.stroke();
    }
  }
}

function blockAt(snake: SnakeLayout, x: number, y: number, drawnAt: number): SnakeBlock | null {
  let nearest: SnakeBlock | null = null;
  let bestDist = snake.thick * 0.9;
  for (const b of snake.blocks) {
    if (b.from >= drawnAt) break;
    for (const frac of [0.25, 0.5, 0.75]) {
      const pt = placeAt(snake.pieces, b.from + (b.to - b.from) * frac);
      const d = Math.hypot(pt.x - x, pt.y - y);
      if (d < bestDist) { bestDist = d; nearest = b; }
    }
  }
  return nearest;
}

export function RewindSnakeCanvas({
  deepest,
  elapsed,
  onInteract,
  onHoverChunk,
}: {
  deepest: DeepestScene;
  elapsed: number;
  onInteract?: () => void;
  onHoverChunk?: (chunk: { index: number; tone: 0 | 1; words: number; label: string } | null) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { w, h } = useBoxSize(boxRef);
  const [hovered, setHovered] = useState<number | null>(null);
  const snake = useMemo(() => laySnake(deepest, w, h), [deepest, w, h]);
  const drawnAt = snake ? easeOutCubic(clamp(0, elapsed / SNAKE_DUR_MS, 1)) * snake.length : 0;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snake) return;
    const ratio = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const [pw, ph] = [Math.round(snake.w * ratio), Math.round(snake.h * ratio)];
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    const ctx = canvas.getContext('2d');
    if (ctx) paintSnake(ctx, snake, ratio, drawnAt, hovered);
  }, [snake, drawnAt, hovered]);

  const pickAt = (e: PointerEvent<HTMLDivElement>) => {
    if (!snake) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const hit = blockAt(snake, e.clientX - rect.left, e.clientY - rect.top, drawnAt);
    const nextIdx = hit ? hit.index : null;
    if (nextIdx === hovered) return;
    setHovered(nextIdx);
    onHoverChunk?.(hit ? { index: hit.index, tone: hit.tone, words: hit.words, label: hit.label } : null);
    if (hit) onInteract?.();
  };

  return (
    <div
      ref={boxRef}
      style={{ position: 'relative', width: '100%', height: '100%', touchAction: 'none' }}
      onTouchStart={(e) => e.stopPropagation()}
      onPointerDown={(e) => pickAt(e)}
      onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons > 0) pickAt(e); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse' && hovered !== null) { setHovered(null); onHoverChunk?.(null); } }}
    >
      <canvas ref={canvasRef} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}
