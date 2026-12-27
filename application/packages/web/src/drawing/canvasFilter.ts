/**
 * Pixel fallback for `CanvasRenderingContext2D.filter` on engines that omit
 * it (WebKit on iOS, iPadOS, macOS Safari/WKWebView, and Linux WebKitGTK).
 *
 * Excalidraw implements dark mode with a CSS filter on the live `<canvas>`
 * (`invert(93%) hue-rotate(180deg)`) and counter-filters each raster image
 * when drawing it into its element cache via `ctx.filter = "invert(100%)
 * hue-rotate(180deg) saturate(1.25)"`. WebKit lacks `ctx.filter`, so that
 * assignment silently becomes a plain property, the counter-filter never
 * runs, and every imported photo renders color-inverted on dark canvases.
 *
 * When `'filter' in CanvasRenderingContext2D.prototype` is already true
 * (Chromium, Firefox), `installCanvasFilterFallback` is a no-op. Otherwise it
 * tracks `ctx.filter` across `save()`/`restore()` and runs the W3C Filter
 * Effects Level 1 color ops (`invert`, `hue-rotate`, `saturate`) on a
 * temporary canvas during `drawImage`, keeping Excalidraw's `files` data URLs
 * untouched for clipboard copy and exports.
 *
 */

export type ColorFilterOp =
  | { type: 'invert'; scale: number; offset: number }
  | { type: 'matrix'; m: readonly [number, number, number, number, number, number, number, number, number] };

type FilterSnapshot = {
  depth: number;
  value: string;
  ops: readonly ColorFilterOp[];
};

type FilterState = {
  value: string;
  ops: readonly ColorFilterOp[];
  saved: FilterSnapshot[];
};

const EMPTY_OPS: readonly ColorFilterOp[] = Object.freeze([]);

/** Cap the offscreen filter surface to 4 MP (2048x2048) so zooming into a
 *  high-resolution photo stays fast and well inside iOS canvas memory limits. */
const MAX_FILTER_PIXELS = 4_194_304;

export function filterDimensions(width: number, height: number) {
  const area = width * height;
  if (area <= MAX_FILTER_PIXELS) return { width, height };
  const factor = Math.sqrt(MAX_FILTER_PIXELS / area);
  const scaled = (side: number) => Math.min(MAX_FILTER_PIXELS, Math.max(1, Math.floor(side * factor)));
  return { width: scaled(width), height: scaled(height) };
}

const AMOUNT_RE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%)?$/i;
const ANGLE_RE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/i;
const FUNC_RE = /([a-z-]+)\(\s*([^)]*?)\s*\)/gi;

function parseAmount(raw: string): number | null {
  const m = AMOUNT_RE.exec(raw);
  if (!m) return null;
  let value = Number(m[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  if (m[2] === '%') value /= 100;
  return value;
}

function parseAngleRad(raw: string): number | null {
  const m = ANGLE_RE.exec(raw);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  const unit = m[2]?.toLowerCase();
  if (!unit) return value === 0 ? 0 : null;
  if (unit === 'deg') return (value * Math.PI) / 180;
  if (unit === 'rad') return value;
  if (unit === 'grad') return (value * Math.PI) / 200;
  if (unit === 'turn') return value * Math.PI * 2;
  return null;
}

/** W3C Filter Effects Level 1 `<feColorMatrix type="hueRotate">` matrix. */
function hueRotateMatrix(rad: number): ColorFilterOp {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    type: 'matrix',
    m: [
      0.213 + 0.787 * c - 0.213 * s,
      0.715 - 0.715 * c - 0.715 * s,
      0.072 - 0.072 * c + 0.928 * s,
      0.213 - 0.213 * c + 0.143 * s,
      0.715 + 0.285 * c + 0.140 * s,
      0.072 - 0.072 * c - 0.283 * s,
      0.213 - 0.213 * c - 0.787 * s,
      0.715 - 0.715 * c + 0.715 * s,
      0.072 + 0.928 * c + 0.072 * s,
    ],
  };
}

/** W3C Filter Effects Level 1 `<feColorMatrix type="saturate">` matrix. */
function saturateMatrix(sat: number): ColorFilterOp {
  return {
    type: 'matrix',
    m: [
      0.213 + 0.787 * sat,
      0.715 - 0.715 * sat,
      0.072 - 0.072 * sat,
      0.213 - 0.213 * sat,
      0.715 + 0.285 * sat,
      0.072 - 0.072 * sat,
      0.213 - 0.213 * sat,
      0.715 - 0.715 * sat,
      0.072 + 0.928 * sat,
    ],
  };
}

/**
 * Parse a CSS filter string into color operations, or return `null` if the
 * string is invalid or contains an unsupported filter function. `'none'`
 * parses to an empty list.
 */
export function parseCssFilter(raw: string): readonly ColorFilterOp[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'none') return EMPTY_OPS;

  const ops: ColorFilterOp[] = [];
  FUNC_RE.lastIndex = 0;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = FUNC_RE.exec(trimmed)) !== null) {
    if (trimmed.slice(cursor, match.index).trim() !== '') return null;
    cursor = match.index + match[0].length;
    const name = match[1]!.toLowerCase();
    const arg = match[2]!.trim();
    if (name === 'invert') {
      const amount = parseAmount(arg);
      if (amount === null) return null;
      const p = Math.min(1, amount);
      ops.push({ type: 'invert', scale: 1 - 2 * p, offset: 255 * p });
    } else if (name === 'hue-rotate') {
      const rad = parseAngleRad(arg);
      if (rad === null) return null;
      ops.push(hueRotateMatrix(rad));
    } else if (name === 'saturate') {
      const amount = parseAmount(arg);
      if (amount === null) return null;
      ops.push(saturateMatrix(amount));
    } else {
      return null;
    }
  }
  if (ops.length === 0 || trimmed.slice(cursor).trim() !== '') return null;
  return ops;
}

/**
 * Apply parsed color filter ops in place to straight RGBA pixel data from
 * `ImageData`. Leaves alpha unchanged and skips fully transparent pixels.
 */
export function applyColorFilters(data: Uint8ClampedArray, ops: readonly ColorFilterOp[]): void {
  if (ops.length === 0) return;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    let r = data[i]!;
    let g = data[i + 1]!;
    let b = data[i + 2]!;
    for (let j = 0; j < ops.length; j++) {
      const op = ops[j]!;
      if (op.type === 'invert') {
        r = r * op.scale + op.offset;
        g = g * op.scale + op.offset;
        b = b * op.scale + op.offset;
      } else {
        const m = op.m;
        const nr = r * m[0] + g * m[1] + b * m[2];
        const ng = r * m[3] + g * m[4] + b * m[5];
        const nb = r * m[6] + g * m[7] + b * m[8];
        r = nr < 0 ? 0 : nr > 255 ? 255 : nr;
        g = ng < 0 ? 0 : ng > 255 ? 255 : ng;
        b = nb < 0 ? 0 : nb > 255 ? 255 : nb;
      }
    }
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}

function sourceDimensions(src: CanvasImageSource): [number, number] {
  if ('naturalWidth' in src) {
    return [src.naturalWidth || src.width, src.naturalHeight || src.height];
  }
  if ('videoWidth' in src) {
    return [src.videoWidth, src.videoHeight];
  }
  if ('displayWidth' in src) {
    return [src.displayWidth, src.displayHeight];
  }
  const w = typeof src.width === 'number' ? src.width : src.width.baseVal.value;
  const h = typeof src.height === 'number' ? src.height : src.height.baseVal.value;
  return [w, h];
}

function normalizeDrawImageArgs(args: unknown[]): {
  src: CanvasImageSource;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
} | null {
  const src = args[0] as CanvasImageSource | undefined;
  if (!src) return null;
  if (args.length === 3) {
    const [sw, sh] = sourceDimensions(src);
    return { src, sx: 0, sy: 0, sw, sh, dx: Number(args[1]), dy: Number(args[2]), dw: sw, dh: sh };
  }
  if (args.length === 5) {
    const [sw, sh] = sourceDimensions(src);
    return { src, sx: 0, sy: 0, sw, sh, dx: Number(args[1]), dy: Number(args[2]), dw: Number(args[3]), dh: Number(args[4]) };
  }
  if (args.length >= 9) {
    return {
      src,
      sx: Number(args[1]),
      sy: Number(args[2]),
      sw: Number(args[3]),
      sh: Number(args[4]),
      dx: Number(args[5]),
      dy: Number(args[6]),
      dw: Number(args[7]),
      dh: Number(args[8]),
    };
  }
  return null;
}

type FilterTargetProto = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'drawImage'> & {
  getTransform?: CanvasRenderingContext2D['getTransform'];
  filter?: string;
};

type ScratchCanvas = {
  width: number;
  height: number;
  getContext: (id: '2d') => Pick<CanvasRenderingContext2D, 'drawImage' | 'getImageData' | 'putImageData'> | null;
};

let globalFallbackInstalled = false;

/** Whether `installCanvasFilterFallback` patched the global 2D canvas
 *  prototype because this engine lacks native `ctx.filter` (WebKit). */
export function isCanvasFilterFallbackInstalled(): boolean {
  return globalFallbackInstalled;
}

/**
 * Install the `CanvasRenderingContext2D.prototype.filter` fallback when the
 * engine lacks native `ctx.filter`. Returns `true` if installed, `false` if
 * native support is already present (or no 2D context exists). Idempotent.
 */
export function installCanvasFilterFallback(
  proto?: FilterTargetProto | null,
  makeCanvas?: () => ScratchCanvas,
): boolean {
  const target: FilterTargetProto | null =
    proto !== undefined
      ? proto
      : typeof CanvasRenderingContext2D !== 'undefined'
        ? CanvasRenderingContext2D.prototype
        : null;
  if (!target || 'filter' in target) return false;
  if (proto === undefined) globalFallbackInstalled = true;

  const createCanvas: () => ScratchCanvas = makeCanvas ?? (() => document.createElement('canvas'));
  const states = new WeakMap<object, FilterState>();
  const depths = new WeakMap<object, number>();

  Object.defineProperty(target, 'filter', {
    configurable: true,
    enumerable: true,
    get(this: object): string {
      return states.get(this)?.value ?? 'none';
    },
    set(this: object, raw: unknown): void {
      const text = String(raw);
      const ops = parseCssFilter(text);
      if (ops === null) return;
      const nextValue = ops.length === 0 ? 'none' : text.trim();
      let state = states.get(this);
      if (!state) {
        if (ops.length === 0) return;
        state = { value: 'none', ops: EMPTY_OPS, saved: [] };
        states.set(this, state);
      }
      const depth = depths.get(this) ?? 0;
      if (depth > 0 && state.saved[state.saved.length - 1]?.depth !== depth) {
        state.saved.push({ depth, value: state.value, ops: state.ops });
      }
      state.value = nextValue;
      state.ops = ops;
    },
  });

  const origSave = target.save;
  target.save = function save(this: FilterTargetProto): void {
    depths.set(this, (depths.get(this) ?? 0) + 1);
    origSave.call(this);
  };

  const origRestore = target.restore;
  target.restore = function restore(this: FilterTargetProto): void {
    const depth = depths.get(this) ?? 0;
    if (depth > 0) {
      depths.set(this, depth - 1);
      const state = states.get(this);
      const top = state?.saved[state.saved.length - 1];
      if (state && top && top.depth === depth) {
        state.saved.pop();
        state.value = top.value;
        state.ops = top.ops;
      }
    }
    origRestore.call(this);
  };

  const origDrawImage = target.drawImage;
  target.drawImage = function drawImage(this: FilterTargetProto, ...args: unknown[]): void {
    const state = states.get(this);
    if (!state || state.ops.length === 0) {
      origDrawImage.apply(this, args as Parameters<CanvasRenderingContext2D['drawImage']>);
      return;
    }
    const parsed = normalizeDrawImageArgs(args);
    if (!parsed || !parsed.sw || !parsed.sh || !parsed.dw || !parsed.dh) {
      origDrawImage.apply(this, args as Parameters<CanvasRenderingContext2D['drawImage']>);
      return;
    }
    const { src, sx, sy, sw, sh, dx, dy, dw, dh } = parsed;
    const transform = typeof this.getTransform === 'function' ? this.getTransform() : null;
    const scaleX = transform ? Math.hypot(transform.a, transform.b) || 1 : 1;
    const scaleY = transform ? Math.hypot(transform.c, transform.d) || 1 : 1;
    const { width: tmpW, height: tmpH } = filterDimensions(
      Math.max(1, Math.min(Math.ceil(Math.abs(sw)), Math.ceil(Math.abs(dw) * scaleX))),
      Math.max(1, Math.min(Math.ceil(Math.abs(sh)), Math.ceil(Math.abs(dh) * scaleY))),
    );

    const tmp = createCanvas();
    tmp.width = tmpW;
    tmp.height = tmpH;
    const tmpCtx = tmp.getContext('2d');
    if (!tmpCtx) {
      origDrawImage.apply(this, args as Parameters<CanvasRenderingContext2D['drawImage']>);
      return;
    }

    try {
      origDrawImage.call(tmpCtx, src, sx, sy, sw, sh, 0, 0, tmpW, tmpH);
      const imgData = tmpCtx.getImageData(0, 0, tmpW, tmpH);
      applyColorFilters(imgData.data, state.ops);
      tmpCtx.putImageData(imgData, 0, 0);
    } catch {
      origDrawImage.apply(this, args as Parameters<CanvasRenderingContext2D['drawImage']>);
      return;
    }
    origDrawImage.call(this, tmp as unknown as CanvasImageSource, 0, 0, tmpW, tmpH, dx, dy, dw, dh);
  } as CanvasRenderingContext2D['drawImage'];

  return true;
}
