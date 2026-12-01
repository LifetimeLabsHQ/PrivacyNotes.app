import { PALETTE } from '../editorColors';
import { MOOD_COLORS } from '../moodColors';

/**
 * Canvas 2D renderer for task checkbox special effects.
 * Lazy-loaded on the first checkbox tick (`checkboxConfetti.ts`) or Settings
 * preview (`CheckboxEffectsPicker.tsx`) so it adds zero bytes to app boot.
 * Controlled explicitly by the user's Settings > Tasks toggle,
 * adapts palette contrast to the active light/dark theme, and tears down its
 * fixed overlay canvas as soon as all particles finish so idle CPU and DOM
 * cost stay zero.
 */

export const PN_COLORS: readonly string[] = [...MOOD_COLORS, PALETTE.purple, PALETTE.pink];
const BRIGHT_COLORS: readonly string[] = ['#ff6b6b', '#ff922b', '#ffd43b', '#51cf66', '#339af0', '#9775fa', '#f06595'];

export const rnd = (a: number, b: number) => a + Math.random() * (b - a);
export const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]!;

interface Particle {
  life: number;
  age: number;
  ox: number;
  oy: number;
  rtl: boolean;
  scale: number;
  runId: number;
  delay?: number;
  update?: (p: Particle, dt: number, t: number) => void;
  draw: (ctx: CanvasRenderingContext2D, p: Particle, t: number) => void;
  onEnd?: (p: Particle) => void;
  // Flexible state bag for per-effect kinematics without subclass boilerplate
  x?: number;
  y?: number;
  px?: number;
  py?: number;
  vx?: number;
  vy?: number;
  rot?: number;
  spin?: number;
  ang?: number;
  sz?: number;
  h?: number;
  r?: number;
  r0?: number;
  col?: string;
  round?: boolean;
  ph?: number;
  ls?: number;
  dx?: number;
  sx?: number;
  trail?: [number, number][];
  pts?: [number, number][];
}

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let rtlCtx: CanvasRenderingContext2D | null = null;
let dpr = 1;
let cw = 0;
let ch = 0;
let rafId: number | null = null;
let teardownTimer: number | null = null;
let lastTs = 0;
const particles: Particle[] = [];

/**
 * Wrap the 2D context for RTL/Arabic particles so the horizontal mirror
 * (`scale(-EFFECT_SCALE, EFFECT_SCALE)`) flips sweeps and trajectories leftward
 * across Arabic text while `fillText` and `strokeText` automatically un-mirror
 * to stay upright and readable.
 */
function buildRtlCtx(base: CanvasRenderingContext2D): CanvasRenderingContext2D {
  const makeText =
    (method: 'fillText' | 'strokeText') =>
    (text: string, tx: number, ty: number, maxWidth?: number) => {
      base.save();
      try {
        base.translate(tx, ty);
        base.scale(-1, 1);
        if (base.textAlign === 'left') base.textAlign = 'right';
        else if (base.textAlign === 'right') base.textAlign = 'left';
        if (maxWidth !== undefined) base[method](text, 0, 0, maxWidth);
        else base[method](text, 0, 0);
      } finally {
        base.restore();
      }
    };
  const fillText = makeText('fillText');
  const strokeText = makeText('strokeText');
  return new Proxy(base, {
    get(target, prop) {
      if (prop === 'fillText') return fillText;
      if (prop === 'strokeText') return strokeText;
      const val = Reflect.get(target, prop, target);
      return typeof val === 'function' ? val.bind(target) : val;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
}

/**
 * Keep the single overlay canvas alive briefly between rapid checkbox ticks
 * (e.g. clicking through Settings) so we reuse one GPU surface instead of
 * allocating and leaking dozens of full-viewport HiDPI canvases.
 */
const IDLE_TEARDOWN_MS = 4000;

function cancelScheduledTeardown(): void {
  if (teardownTimer !== null) {
    clearTimeout(teardownTimer);
    teardownTimer = null;
  }
}

function resizeCanvas(): void {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cw = window.innerWidth;
  ch = window.innerHeight;
  canvas.width = Math.max(1, Math.round(cw * dpr));
  canvas.height = Math.max(1, Math.round(ch * dpr));
  canvas.style.width = `${cw}px`;
  canvas.style.height = `${ch}px`;
}

function ensureCanvas(): boolean {
  cancelScheduledTeardown();
  if (canvas && ctx && canvas.isConnected && canvas.width > 0 && canvas.height > 0) {
    if (cw <= 0 || ch <= 0) resizeCanvas();
    return true;
  }
  if (canvas) {
    // Clean up any stale/detached canvas before creating a fresh one
    teardownCanvas();
  }
  if (typeof document === 'undefined') return false;
  const el = document.createElement('canvas');
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    pointerEvents: 'none',
    zIndex: '70',
  });
  const context = el.getContext('2d');
  if (!context) return false;
  document.body.appendChild(el);
  canvas = el;
  ctx = context;
  rtlCtx = buildRtlCtx(context);
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);
  return true;
}

function teardownCanvas(): void {
  cancelScheduledTeardown();
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  window.removeEventListener('resize', resizeCanvas);
  if (canvas) {
    // Release the GPU backing store immediately so repeated teardowns never
    // accumulate orphaned HiDPI surfaces in Firefox/WebKit memory pools.
    canvas.width = 0;
    canvas.height = 0;
    canvas.remove();
  }
  canvas = null;
  ctx = null;
  rtlCtx = null;
}

function scheduleTeardown(): void {
  cancelScheduledTeardown();
  if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
    teardownCanvas();
    return;
  }
  teardownTimer = window.setTimeout(() => {
    teardownTimer = null;
    if (particles.length === 0 && rafId === null) {
      teardownCanvas();
    }
  }, IDLE_TEARDOWN_MS);
}

/** Slows every effect uniformly (0.5x speed) while preserving exact trajectories and cadence. */
const TIME_SCALE = 0.5;
/** Scales every effect's vector geometry and reach cleanly around its checkbox anchor (1.5x). */
export const EFFECT_SCALE = 1.5;

let currentOriginX = 0;
let currentOriginY = 0;
let currentRtl = false;
let currentScale = EFFECT_SCALE;
let nextRunId = 1;
let currentRunId = 0;
const runCounts = new Map<number, number>();
const runCallbacks = new Map<number, () => void>();

function finishRun(runId: number): void {
  runCounts.delete(runId);
  const cb = runCallbacks.get(runId);
  if (!cb) return;
  runCallbacks.delete(runId);
  try {
    cb();
  } catch {
    // Ignore listener errors so the animation loop never stalls
  }
}

function decrementRun(runId: number): void {
  if (!runId) return;
  const left = (runCounts.get(runId) ?? 1) - 1;
  if (left <= 0) finishRun(runId);
  else runCounts.set(runId, left);
}

function flushAllRuns(): void {
  if (runCallbacks.size === 0 && runCounts.size === 0) return;
  const cbs = [...runCallbacks.values()];
  runCounts.clear();
  runCallbacks.clear();
  for (const cb of cbs) {
    try {
      cb();
    } catch {
      // Ignore listener errors
    }
  }
}

/** Called right after an effect handler finishes spawning its initial particles. */
export function finalizeEffectSetup(runId: number): void {
  currentRunId = 0;
  if (!runCounts.get(runId)) finishRun(runId);
}

function tick(ts: number): void {
  // Always clear rafId first so an unexpected error can never wedge the loop shut.
  rafId = null;
  if (!ctx || !canvas || !canvas.isConnected) {
    particles.length = 0;
    teardownCanvas();
    flushAllRuns();
    return;
  }
  const now = Number.isFinite(ts) ? ts : performance.now();
  const dt = (Math.min(40, Math.max(1, now - lastTs)) / 1000) * TIME_SCALE;
  lastTs = now;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]!;
    p.age += dt;
    if (p.age < 0) continue;
    if (p.age >= p.life) {
      if (p.onEnd) {
        currentOriginX = p.ox;
        currentOriginY = p.oy;
        currentRtl = p.rtl;
        currentScale = p.scale;
        currentRunId = p.runId;
        try {
          p.onEnd(p);
        } catch {
          // Drop misbehaving follow-up particle without stalling other effects
        } finally {
          currentRunId = 0;
        }
      }
      particles.splice(i, 1);
      decrementRun(p.runId);
      continue;
    }
    const t = Math.max(0, Math.min(1, p.age / p.life));
    try {
      if (p.update) p.update(p, dt, t);
      ctx.save();
      try {
        ctx.translate(p.ox, p.oy);
        ctx.scale(p.rtl ? -p.scale : p.scale, p.scale);
        ctx.translate(-p.ox, -p.oy);
        p.draw(p.rtl && rtlCtx ? rtlCtx : ctx, p, t);
      } finally {
        ctx.restore();
      }
    } catch {
      particles.splice(i, 1);
      decrementRun(p.runId);
    }
  }

  if (particles.length > 0) {
    rafId = requestAnimationFrame(tick);
  } else {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    flushAllRuns();
    scheduleTeardown();
  }
}

export function addP(spec: Omit<Particle, 'age' | 'ox' | 'oy' | 'rtl' | 'scale' | 'runId'>): void {
  cancelScheduledTeardown();
  const p: Particle = {
    ...spec,
    age: spec.delay ? -spec.delay : 0,
    ox: currentOriginX,
    oy: currentOriginY,
    rtl: currentRtl,
    scale: currentScale,
    runId: currentRunId,
  };
  if (currentRunId > 0) {
    runCounts.set(currentRunId, (runCounts.get(currentRunId) ?? 0) + 1);
  }
  particles.push(p);
  if (rafId === null) {
    lastTs = performance.now();
    rafId = requestAnimationFrame(tick);
  }
}

function getThemeColors(): { light: boolean; accent: string } {
  const root = document.documentElement;
  const light = !root.classList.contains('dark');
  const raw = getComputedStyle(root).getPropertyValue('--pn-accent').trim();
  const accent = raw ? `rgb(${raw})` : PALETTE.blue;
  return { light, accent };
}

export function drawStar4(c: CanvasRenderingContext2D, x: number, y: number, r: number, inner: number): void {
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : inner;
    const a = (i * Math.PI) / 4;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i === 0) c.moveTo(px, py);
    else c.lineTo(px, py);
  }
  c.closePath();
}

export function drawHeart(c: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  c.beginPath();
  c.moveTo(x, y + s * 0.3);
  c.bezierCurveTo(x, y - s * 0.2, x - s, y - s * 0.2, x - s, y + s * 0.35);
  c.bezierCurveTo(x - s, y + s * 0.85, x, y + s * 1.15, x, y + s * 1.35);
  c.bezierCurveTo(x, y + s * 1.15, x + s, y + s * 0.85, x + s, y + s * 0.35);
  c.bezierCurveTo(x + s, y - s * 0.2, x, y - s * 0.2, x, y + s * 0.3);
  c.closePath();
}

export function drawSnowflake(c: CanvasRenderingContext2D, r: number): void {
  c.lineCap = 'round';
  // Delicate central hexagonal ice core
  c.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const hx = Math.cos(a) * r * 0.28;
    const hy = Math.sin(a) * r * 0.28;
    if (i === 0) c.moveTo(hx, hy);
    else c.lineTo(hx, hy);
  }
  c.closePath();
  c.stroke();
  for (let i = 0; i < 6; i++) {
    c.save();
    c.rotate((i * Math.PI) / 3);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -r);
    // Inner & outer dendritic crystal branches
    c.moveTo(0, -r * 0.42);
    c.lineTo(r * 0.26, -r * 0.62);
    c.moveTo(0, -r * 0.42);
    c.lineTo(-r * 0.26, -r * 0.62);
    c.moveTo(0, -r * 0.7);
    c.lineTo(r * 0.2, -r * 0.88);
    c.moveTo(0, -r * 0.7);
    c.lineTo(-r * 0.2, -r * 0.88);
    c.stroke();
    c.restore();
  }
}

export function shakeElement(el?: HTMLElement | null): void {
  if (!el || typeof el.animate !== 'function') return;
  el.animate(
    [
      { transform: 'translateX(0)' },
      { transform: 'translateX(3px)' },
      { transform: 'translateX(-3px)' },
      { transform: 'translateX(1.5px)' },
      { transform: 'translateX(0)' },
    ],
    { duration: 380, easing: 'ease-out' },
  );
}

export function swallowCheckbox(boxEl?: Element | null): void {
  if (!boxEl) return;
  const target = boxEl.parentElement && boxEl.parentElement.tagName === 'LABEL' ? boxEl.parentElement : boxEl;
  if (typeof target.animate !== 'function') return;
  target.animate(
    [
      { transform: 'scale(1) rotate(0deg)', opacity: 1, offset: 0 },
      { transform: 'scale(1.08) rotate(-14deg)', opacity: 1, offset: 0.12 },
      { transform: 'scale(0.52, 0.22) rotate(220deg)', opacity: 0.82, offset: 0.3 },
      { transform: 'scale(0.01) rotate(560deg)', opacity: 0, offset: 0.44 },
      { transform: 'scale(0.01) rotate(720deg)', opacity: 0, offset: 0.78 },
      { transform: 'scale(1.12) rotate(720deg)', opacity: 1, offset: 0.91 },
      { transform: 'scale(1) rotate(720deg)', opacity: 1, offset: 1 },
    ],
    { duration: 2240, easing: 'cubic-bezier(0.32, 0, 0.24, 1)' },
  );
}

export function pulseSporeCheckbox(boxEl?: Element | null): void {
  if (!boxEl) return;
  const target = boxEl.parentElement && boxEl.parentElement.tagName === 'LABEL' ? boxEl.parentElement : boxEl;
  if (typeof target.animate !== 'function') return;
  target.animate(
    [
      { transform: 'scale(1, 1) rotate(0deg)', offset: 0 },
      { transform: 'scale(1.14, 0.88) rotate(-4deg)', offset: 0.2 },
      { transform: 'scale(0.9, 1.15) rotate(3deg)', offset: 0.36 },
      { transform: 'scale(1.12, 0.9) rotate(-3deg)', offset: 0.54 },
      { transform: 'scale(0.94, 1.08) rotate(2deg)', offset: 0.72 },
      { transform: 'scale(1, 1) rotate(0deg)', offset: 1 },
    ],
    { duration: 2100, easing: 'ease-in-out' },
  );
}

export function pulseGoldCheckbox(boxEl?: Element | null): void {
  if (!boxEl) return;
  const target = boxEl.parentElement && boxEl.parentElement.tagName === 'LABEL' ? boxEl.parentElement : boxEl;
  if (typeof target.animate !== 'function') return;
  target.animate(
    [
      { transform: 'scale(1)', filter: 'drop-shadow(0 0 0 rgba(250, 204, 21, 0))', offset: 0 },
      { transform: 'scale(1)', filter: 'drop-shadow(0 0 0 rgba(250, 204, 21, 0))', offset: 0.32 },
      { transform: 'scale(1.18)', filter: 'drop-shadow(0 0 8px rgba(250, 204, 21, 0.95))', offset: 0.44 },
      { transform: 'scale(1.04)', filter: 'drop-shadow(0 0 5px rgba(253, 224, 71, 0.7))', offset: 0.72 },
      { transform: 'scale(1)', filter: 'drop-shadow(0 0 0 rgba(250, 204, 21, 0))', offset: 1 },
    ],
    { duration: 2240, easing: 'ease-out' },
  );
}

export function recoilCheckbox(boxEl?: Element | null): void {
  if (!boxEl) return;
  const target = boxEl.parentElement && boxEl.parentElement.tagName === 'LABEL' ? boxEl.parentElement : boxEl;
  if (typeof target.animate !== 'function') return;
  target.animate(
    [
      { transform: 'scale(1, 1)', offset: 0 },
      { transform: 'scale(0.82, 1.18)', offset: 0.16 },
      { transform: 'scale(1.14, 0.88)', offset: 0.42 },
      { transform: 'scale(0.96, 1.04)', offset: 0.7 },
      { transform: 'scale(1, 1)', offset: 1 },
    ],
    { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  );
}

export function rainbowPulseCheckbox(boxEl?: Element | null): void {
  if (!boxEl) return;
  const target = boxEl.parentElement && boxEl.parentElement.tagName === 'LABEL' ? boxEl.parentElement : boxEl;
  if (typeof target.animate !== 'function') return;
  target.animate(
    [
      { transform: 'scale(1)', filter: 'hue-rotate(0deg) drop-shadow(0 0 0 rgba(250, 204, 21, 0))', offset: 0 },
      { transform: 'scale(1.22)', filter: 'hue-rotate(90deg) drop-shadow(0 0 8px rgba(250, 204, 21, 0.95))', offset: 0.18 },
      { transform: 'scale(1.04)', filter: 'hue-rotate(180deg) drop-shadow(0 0 8px rgba(56, 189, 248, 0.95))', offset: 0.4 },
      { transform: 'scale(1.2)', filter: 'hue-rotate(270deg) drop-shadow(0 0 8px rgba(236, 72, 153, 0.95))', offset: 0.62 },
      { transform: 'scale(1.06)', filter: 'hue-rotate(360deg) drop-shadow(0 0 6px rgba(74, 222, 128, 0.85))', offset: 0.82 },
      { transform: 'scale(1)', filter: 'hue-rotate(360deg) drop-shadow(0 0 0 rgba(250, 204, 21, 0))', offset: 1 },
    ],
    { duration: 2100, easing: 'ease-in-out' },
  );
}

export function beamOutCheckbox(boxEl?: Element | null): void {
  if (!boxEl) return;
  const target = boxEl.parentElement && boxEl.parentElement.tagName === 'LABEL' ? boxEl.parentElement : boxEl;
  if (typeof target.animate !== 'function') return;
  target.animate(
    [
      { opacity: 1, filter: 'brightness(1) drop-shadow(0 0 0 rgba(56, 189, 248, 0))', offset: 0 },
      { opacity: 0.85, filter: 'brightness(1.8) drop-shadow(0 0 7px rgba(250, 204, 21, 0.95))', offset: 0.16 },
      { opacity: 0.15, filter: 'brightness(2.2) drop-shadow(0 0 9px rgba(56, 189, 248, 0.9))', offset: 0.34 },
      { opacity: 0.65, filter: 'brightness(1.7) drop-shadow(0 0 7px rgba(250, 204, 21, 0.85))', offset: 0.5 },
      { opacity: 0.12, filter: 'brightness(2.1) drop-shadow(0 0 9px rgba(56, 189, 248, 0.9))', offset: 0.68 },
      { opacity: 1, filter: 'brightness(1.4) drop-shadow(0 0 5px rgba(250, 204, 21, 0.6))', offset: 0.86 },
      { opacity: 1, filter: 'brightness(1) drop-shadow(0 0 0 rgba(56, 189, 248, 0))', offset: 1 },
    ],
    { duration: 2240, easing: 'ease-in-out' },
  );
}

export function smokeSwapCheckbox(boxEl?: Element | null): void {
  if (!boxEl) return;
  const target = boxEl.parentElement && boxEl.parentElement.tagName === 'LABEL' ? boxEl.parentElement : boxEl;
  if (typeof target.animate !== 'function') return;
  target.animate(
    [
      { opacity: 1, transform: 'scale(1)', offset: 0 },
      { opacity: 0, transform: 'scale(0.5)', offset: 0.1 },
      { opacity: 0, transform: 'scale(0.5)', offset: 0.72 },
      { opacity: 1, transform: 'scale(1.16)', offset: 0.86 },
      { opacity: 1, transform: 'scale(1)', offset: 1 },
    ],
    { duration: 2160, easing: 'ease-out' },
  );
}

export interface CheckboxEffectOptions {
  /** Pixel distance from the checkbox center to ~20% past the task text end (for row-wide effects). */
  rowWidth?: number;
  /** Pixel distance from the checkbox center to the visual start of the task text. */
  textOffset?: number;
  /** Optional row element for brief micro-shake effects (Glitch Wipe, Bass Drop). */
  rowEl?: HTMLElement | null;
  /** Optional checkbox or icon element for direct anchor interactions (Black Hole swallow). */
  boxEl?: Element | null;
  /** Whether the task row reads right-to-left (Arabic, Hebrew, Persian). */
  rtl?: boolean;
  /** Called once every particle (and follow-up) spawned by this effect finishes. */
  onDone?: () => void;
}

/** Play one checkbox special effect anchored to the checkbox's bounding rect. */

export interface EffectContext {
  x: number;
  y: number;
  rect: DOMRect;
  opts: CheckboxEffectOptions;
  rowWidth: number;
  /** Logical horizontal offset from `x` to the visual start of the task text. */
  textStart: number;
  /** Maximum logical horizontal span from `x` that stays safely inside the viewport. */
  maxSpan: number;
  light: boolean;
  accent: string;
  vibrant: readonly string[];
  runId: number;
}

export function prepareEffect(rect: DOMRect, opts: CheckboxEffectOptions): EffectContext | null {
  if (typeof window === 'undefined' || !ensureCanvas()) {
    opts.onDone?.();
    return null;
  }

  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const rtl =
    opts.rtl ??
    ((opts.rowEl ?? opts.boxEl ?? document.documentElement)
      ? getComputedStyle(opts.rowEl ?? opts.boxEl ?? document.documentElement).direction === 'rtl'
      : false);
  // Adapt scale gently on narrow phones or tight leading/top viewport margins
  // so radial bursts and tall flourishes never clip off the viewport edges.
  const leadMargin = rtl ? cw - x : x;
  const vpScale = cw < 440 ? 1.12 : cw < 640 ? 1.3 : EFFECT_SCALE;
  const scale = Math.min(
    vpScale,
    leadMargin < 34 ? Math.max(0.85, (leadMargin - 2) / 22) : vpScale,
    y < 52 ? Math.max(0.85, (y - 2) / 34) : vpScale,
    ch - y < 44 ? Math.max(0.85, (ch - y - 2) / 34) : vpScale,
  );
  const runId = nextRunId++;
  currentOriginX = x;
  currentOriginY = y;
  currentRtl = rtl;
  currentScale = scale;
  currentRunId = runId;
  if (opts.onDone) runCallbacks.set(runId, opts.onDone);
  const trailPad = 28;
  const availPx = Math.max(24, (rtl ? x : cw - x) - trailPad);
  const maxSpan = Math.max(22, availPx / scale);
  const rowWidth = Math.min(Math.max((opts.rowWidth ?? 110) / scale, 22), maxSpan);
  const textStart = Math.max((rect.width * 0.5 + 4) / scale, (opts.textOffset ?? (rect.width * 0.5 + 8)) / scale);
  const { light, accent } = getThemeColors();
  const vibrant = light ? PN_COLORS : BRIGHT_COLORS;
  return { x, y, rect, opts, rowWidth, textStart, maxSpan, light, accent, vibrant, runId };
}
