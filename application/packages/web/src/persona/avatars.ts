/**
 * Persona avatars, drawn on the device from a style and a number. The same
 * style and number draw the same picture in every version: a new look is a
 * new style, never a change to an old one, and tests/personaAvatars.test.ts
 * pins a hash of each style's drawing. The colors are fixed, not theme
 * tokens: an avatar is a picture and looks the same in every theme. The
 * number seeds a small fixed generator (mulberry32), not a random source.
 * Spec: docs/contrib/personas.md (section 7)
 */
import type { AvatarStyle } from '../personaBody';

/** Styles drawn procedurally here (`icons` renders lazy theme SVG marks via `persona/themeAvatars.ts`). */
export type ProceduralAvatarStyle = Exclude<AvatarStyle, 'icons'>;

export interface AvatarShape {
  tag: 'rect' | 'circle' | 'ellipse' | 'path' | 'line' | 'text';
  attrs: Record<string, string | number>;
  /** Text content, for `text` only. Never markup. */
  text?: string;
  /** A detail the page may leave out where it is too small to see (a star, a whisker, a hairline); the drawing,
   *  its pins and the PNG keep it. Not drawn as an attribute. */
  detail?: true;
}

/** A gradient a picture's shapes fill with as `url(#<id>)`. The id is the picture's own: PersonaAvatar makes it the
 *  page's with the picture's clip id, so two pictures on a page never share one; the saved PNG holds one picture. */
interface AvatarGradient {
  id: string;
  kind: 'linear' | 'radial';
  attrs: Record<string, string | number>;
  stops: { offset: number; color: string; opacity?: number }[];
}

/** An inner clip region referenced by shapes via `clip-path: url(#<id>)`. */
interface AvatarClip {
  id: string;
  shape: AvatarShape;
}

export interface AvatarDrawing {
  viewBox: '0 0 48 48';
  /** Corner radius of the rounded square the picture is clipped to on screen. */
  clipRadius: 11;
  shapes: AvatarShape[];
  gradients: AvatarGradient[];
  /** Optional inner clip paths (for planet bands, ring shadows, etc.). */
  clips?: AvatarClip[];
  /** What the picture shows, for screen readers. */
  label: string;
}

/** What a style chose for a number (the archetype, animal, mask, scene, etc.): the branch it reached. */
type Look = Record<string, string | boolean>;
type Rand = () => number;
type Painted = { shapes: AvatarShape[]; gradients: AvatarGradient[]; clips?: AvatarClip[] };

/** A fixed generator of numbers in [0, 1) from a 32-bit seed. */
function seeded(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rand: Rand, l: readonly T[]): T => l[Math.floor(rand() * l.length)]!;
const f1 = (v: number) => Math.round(v * 10) / 10;
const f2 = (v: number) => Math.round(v * 100) / 100;

/** A color lightened towards white (f > 0) or darkened towards black (f < 0) by a fraction. */
function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `#${[n >> 16, (n >> 8) & 255, n & 255]
    .map((v) => Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f))).toString(16).padStart(2, '0'))
    .join('')}`;
}

const linear = (id: string, stops: readonly [number, string, number?][], x1 = 0, y1 = 0, x2 = 0, y2 = 1): AvatarGradient => ({
  id,
  kind: 'linear',
  attrs: { x1, y1, x2, y2 },
  stops: stops.map(([offset, color, opacity]) => (opacity !== undefined ? { offset, color, opacity } : { offset, color })),
});
const radial = (id: string, cx: number, cy: number, r: number, stops: readonly [number, string, number?][]): AvatarGradient => ({
  id,
  kind: 'radial',
  attrs: { cx, cy, r },
  stops: stops.map(([offset, color, opacity]) => (opacity !== undefined ? { offset, color, opacity } : { offset, color })),
});
const rect = (attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'rect', attrs });
const circle = (attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'circle', attrs });
const ellipse = (attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'ellipse', attrs });
const path = (d: string, attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'path', attrs: { d, ...attrs } });
const line = (attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'line', attrs });
const filled = (d: string, fill: string, opacity?: number): AvatarShape => path(d, opacity !== undefined ? { fill, opacity } : { fill });
const backdrop = (): AvatarShape => rect({ width: 48, height: 48, fill: 'url(#bg)' });
const rotate = (deg: number, x: number, y: number) => `rotate(${deg} ${x} ${y})`;
const detail = (s: AvatarShape): AvatarShape => ({ ...s, detail: true });

/** Scale a 0..100 SVG path string cleanly into the 0..48 coordinate box, preserving arc rotation and flags. */
function p48(d: string): string {
  const sc = (v: string) => String(f2(Number(v) * 0.48));
  return d.replace(/([A-Za-z])([^A-Za-z]*)/g, (_, cmd: string, args: string) => {
    const nums = args.match(/-?\d*\.?\d+/g);
    if (!nums) return cmd;
    if (cmd === 'A' || cmd === 'a') {
      const out: string[] = [];
      for (let i = 0; i < nums.length; i += 7) {
        out.push(sc(nums[i]!), sc(nums[i + 1]!), nums[i + 2]!, nums[i + 3]!, nums[i + 4]!, sc(nums[i + 5]!), sc(nums[i + 6]!));
      }
      return `${cmd}${out.join(' ')}`;
    }
    return `${cmd}${nums.map(sc).join(' ')}`;
  });
}
const pf = (d: string, fill: string, opacity?: number) => filled(p48(d), fill, opacity);
const ps = (d: string, attrs: AvatarShape['attrs']) => path(p48(d), attrs);

/** The first letter of the first two words, by character, upper-cased; '?' for none. */
export function initialsOf(name: string): string {
  // NFC first: a letter typed as a base and a combining accent is one letter.
  // toUpperCase, not the host locale's, so a picture is the same on every device.
  const letters = name.normalize('NFC').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => Array.from(w).find((ch) => /\p{L}|\p{N}/u.test(ch)) ?? '')
    .filter(Boolean)
    .map((ch) => ch.toUpperCase());
  return letters.length ? letters.join('') : '?';
}

const DARK = '#111018';

// ============================================================================
// 1. PIXEL - 24x24 Cyber/RPG Archetype Sprites (curated themes, exact 2px cells)
// ============================================================================

type PixelTheme = {
  bg1: string; bg2: string; grid: string;
  armor1: string; armor2: string; hi: string;
  glow: string; glowHi: string; skin: string; skinS: string;
};

const PIXEL_THEMES: readonly PixelTheme[] = [
  { bg1: '#140c2e', bg2: '#3b1557', grid: '#702063', armor1: '#232842', armor2: '#131629', hi: '#5a6899', glow: '#00f5d4', glowHi: '#d4fff9', skin: '#f5cfa8', skinS: '#c48670' },
  { bg1: '#1c120d', bg2: '#4d2318', grid: '#7a3f1a', armor1: '#2e2928', armor2: '#1a1716', hi: '#78675e', glow: '#ffb703', glowHi: '#fff3c4', skin: '#e8b38c', skinS: '#a6644c' },
  { bg1: '#0a1829', bg2: '#143b5c', grid: '#1f5c85', armor1: '#dbe4f0', armor2: '#8fa3bd', hi: '#ffffff', glow: '#38bdf8', glowHi: '#e0f7ff', skin: '#fae0cb', skinS: '#c9937e' },
  { bg1: '#071a16', bg2: '#124236', grid: '#1d6b54', armor1: '#1e2b29', armor2: '#101817', hi: '#4e756d', glow: '#4ade80', glowHi: '#dcffe6', skin: '#d49a70', skinS: '#945b44' },
  { bg1: '#1c0a14', bg2: '#52142b', grid: '#852244', armor1: '#2b222c', armor2: '#171118', hi: '#6e5670', glow: '#ff4d6d', glowHi: '#ffd1da', skin: '#b57b58', skinS: '#784635' },
  { bg1: '#0b122b', bg2: '#1e2f6e', grid: '#314ba3', armor1: '#222b45', armor2: '#12182b', hi: '#647bb5', glow: '#60a5fa', glowHi: '#e0f2fe', skin: '#f2c8a2', skinS: '#ba8068' },
  { bg1: '#18161a', bg2: '#332c24', grid: '#69532b', armor1: '#38363a', armor2: '#1e1c21', hi: '#857f8c', glow: '#facc15', glowHi: '#fef9c3', skin: '#dea37a', skinS: '#9e6248' },
  { bg1: '#1a0f2e', bg2: '#3e2063', grid: '#673699', armor1: '#cfd6e6', armor2: '#7a849e', hi: '#f8fafc', glow: '#c084fc', glowHi: '#f3e8ff', skin: '#f7d7be', skinS: '#c78c78' },
  { bg1: '#101714', bg2: '#213328', grid: '#36593f', armor1: '#2a302d', armor2: '#151a18', hi: '#63736b', glow: '#a3e635', glowHi: '#ecfccb', skin: '#c48a62', skinS: '#85503a' },
  { bg1: '#1f1233', bg2: '#612548', grid: '#993e4f', armor1: '#2e2438', armor2: '#181121', hi: '#7a638f', glow: '#fb923c', glowHi: '#ffedd5', skin: '#e8ba96', skinS: '#ab6e57' },
];

const PIXEL_ARCHETYPES = ['cyberHelmet', 'hoodedRogue', 'spacePilot', 'neonHacker', 'pixelMecha', 'cyberCat', 'knight', 'wizard'] as const;
const PIXEL_BGS = ['scanlines', 'starfield', 'sunGrid'] as const;

function pixel(rand: Rand, _name: string, look: Look): Painted {
  const th = pick(rand, PIXEL_THEMES);
  const arch = pick(rand, PIXEL_ARCHETYPES);
  const bgKind = pick(rand, PIXEL_BGS);
  look.archetype = arch;
  look.backdrop = bgKind;

  const out = '#0b0a12';
  const cells = new Map<string, [number, number, string]>();
  const put = (x: number, y: number, c: string) => {
    if (x >= 0 && x < 24 && y >= 0 && y < 24) cells.set(`${x},${y}`, [x, y, c]);
  };
  const fill = (x0: number, y0: number, w: number, h: number, c: string) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) put(x, y, c);
  };

  // Broad shoulders bleeding cleanly to the bottom edge
  fill(3, 18, 18, 6, th.armor1);
  fill(5, 17, 14, 1, th.armor1);
  fill(3, 19, 3, 5, th.armor2);
  fill(18, 19, 3, 5, th.armor2);
  fill(6, 18, 2, 1, th.hi);
  fill(16, 18, 2, 1, th.hi);
  fill(10, 19, 4, 5, th.armor2);
  fill(11, 20, 2, 4, th.glow);
  put(11, 20, th.glowHi);

  if (arch === 'cyberHelmet') {
    fill(6, 4, 12, 13, th.armor1);
    fill(5, 6, 14, 9, th.armor1);
    fill(7, 3, 10, 2, th.hi);
    fill(15, 5, 3, 11, th.armor2);
    fill(7, 16, 10, 2, th.armor2);
    fill(4, 9, 1, 5, th.glow);
    fill(19, 9, 1, 5, th.armor2);
    put(4, 10, th.glowHi);
    fill(6, 8, 12, 5, out);
    fill(7, 9, 10, 3, th.glow);
    fill(8, 9, 4, 1, th.glowHi);
    put(7, 10, th.glowHi);
    fill(13, 11, 4, 1, th.armor2);
    put(10, 15, th.hi); put(13, 15, th.hi);
  } else if (arch === 'hoodedRogue') {
    fill(5, 4, 14, 14, th.armor1);
    fill(4, 7, 16, 11, th.armor1);
    fill(7, 3, 10, 2, th.hi);
    fill(16, 6, 3, 12, th.armor2);
    fill(7, 7, 10, 9, out);
    fill(8, 6, 8, 2, out);
    fill(8, 10, 3, 2, th.glow); put(9, 10, th.glowHi);
    fill(13, 10, 3, 2, th.glow); put(14, 10, th.glowHi);
    fill(7, 13, 10, 4, th.armor2);
    fill(8, 14, 8, 1, th.hi);
    put(11, 15, th.glow); put(12, 15, th.glow);
  } else if (arch === 'spacePilot') {
    fill(5, 4, 14, 13, th.hi);
    fill(4, 6, 16, 9, th.hi);
    fill(16, 5, 3, 11, th.armor1);
    fill(6, 16, 12, 2, th.armor2);
    fill(19, 3, 1, 7, th.hi); put(19, 2, th.glow);
    fill(6, 6, 12, 9, out);
    fill(7, 7, 10, 7, th.bg2);
    fill(7, 11, 10, 3, th.glow);
    fill(8, 7, 3, 2, th.glowHi);
    put(7, 8, th.glowHi);
    fill(11, 11, 5, 1, th.glowHi);
  } else if (arch === 'neonHacker') {
    fill(9, 15, 6, 3, th.skinS);
    fill(7, 6, 10, 10, th.skin);
    fill(6, 8, 12, 6, th.skin);
    fill(14, 8, 3, 7, th.skinS);
    fill(8, 15, 8, 1, th.skinS);
    fill(6, 4, 12, 4, th.armor2);
    fill(7, 3, 9, 2, th.hi);
    fill(5, 6, 2, 4, th.armor2);
    fill(17, 6, 2, 5, th.armor2);
    put(8, 4, th.glow); put(9, 4, th.glow);
    fill(6, 9, 12, 3, out);
    fill(7, 10, 4, 1, th.glow); put(7, 10, th.glowHi);
    fill(13, 10, 4, 1, th.glow); put(13, 10, th.glowHi);
    fill(4, 8, 2, 5, th.glow); put(4, 9, th.glowHi);
    fill(18, 8, 2, 5, th.armor1); put(19, 9, th.glow);
    fill(5, 4, 1, 4, th.hi); fill(18, 4, 1, 4, th.hi);
    put(11, 13, th.skinS); put(12, 13, out); put(13, 13, out);
  } else if (arch === 'pixelMecha') {
    fill(6, 5, 12, 12, th.armor1);
    fill(7, 4, 10, 2, th.hi);
    fill(15, 6, 3, 10, th.armor2);
    put(11, 6, th.glow); put(12, 6, th.glow);
    put(10, 5, th.glow); put(13, 5, th.glow);
    put(8, 4, th.glowHi); put(9, 4, th.glow); put(14, 4, th.glow); put(15, 4, th.glowHi);
    put(6, 3, th.glowHi); put(7, 3, th.glow); put(16, 3, th.glow); put(17, 3, th.glowHi);
    fill(7, 9, 10, 3, out);
    fill(8, 10, 3, 1, th.glowHi);
    fill(13, 10, 3, 1, th.glowHi);
    fill(8, 13, 8, 4, th.hi);
    fill(10, 14, 4, 1, th.armor2);
    fill(10, 16, 4, 1, th.glow);
  } else if (arch === 'cyberCat') {
    // Sleek neon cat-ear helmet
    fill(6, 2, 3, 4, th.armor1); put(7, 3, th.glow); put(7, 4, th.glowHi);
    fill(15, 2, 3, 4, th.armor2); put(16, 3, th.glow); put(16, 4, th.glowHi);
    fill(5, 6, 14, 11, th.armor1);
    fill(6, 5, 12, 2, th.hi);
    fill(16, 6, 3, 10, th.armor2);
    fill(7, 8, 10, 7, out);
    // Glowing cat visor eyes + grin
    fill(8, 10, 3, 2, th.glow); put(8, 10, th.glowHi);
    fill(13, 10, 3, 2, th.glow); put(13, 10, th.glowHi);
    put(11, 13, th.glowHi); put(12, 13, th.glowHi);
    put(10, 12, th.glow); put(13, 12, th.glow);
  } else if (arch === 'knight') {
    // Armored fantasy/cyber visor helm with glowing plume
    fill(10, 1, 4, 3, th.glow); put(11, 1, th.glowHi); put(9, 2, th.glow);
    fill(6, 4, 12, 13, th.armor1);
    fill(7, 3, 10, 2, th.hi);
    fill(15, 5, 3, 12, th.armor2);
    // Iconic glowing T-visor slit
    fill(7, 8, 10, 2, out);
    fill(11, 9, 2, 7, out);
    fill(8, 9, 8, 1, th.glow);
    put(11, 9, th.glowHi); put(12, 9, th.glowHi);
    fill(11, 10, 2, 4, th.glow);
    // Cheek vents
    put(8, 13, th.armor2); put(9, 14, th.armor2);
    put(15, 13, th.armor2); put(14, 14, th.armor2);
  } else {
    // Shadowed mage hat with luminous star & glowing eyes
    fill(11, 1, 3, 2, th.armor1); put(12, 1, th.hi);
    fill(9, 3, 6, 2, th.armor1);
    fill(7, 5, 10, 3, th.armor1);
    fill(14, 5, 3, 3, th.armor2);
    fill(4, 8, 16, 2, th.armor2);
    fill(6, 7, 12, 1, th.glow);
    put(11, 5, th.glowHi); put(11, 4, th.glow); put(11, 6, th.glow); put(10, 5, th.glow); put(12, 5, th.glow);
    fill(7, 10, 10, 7, out);
    fill(8, 12, 2, 2, th.glow); put(8, 12, th.glowHi);
    fill(14, 12, 2, 2, th.glow); put(14, 12, th.glowHi);
  }

  // Automatic 1px dark silhouette outline
  const outSet = new Map<string, [number, number]>();
  for (const [x, y] of cells.values()) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      const key = `${nx},${ny}`;
      if (nx >= 0 && nx < 24 && ny >= 0 && ny < 24 && !cells.has(key)) outSet.set(key, [nx, ny]);
    }
  }

  const shapes: AvatarShape[] = [backdrop()];

  // Solid-color pixel backdrop patterns (merged cleanly by mergePixelCells)
  if (bgKind === 'scanlines' || bgKind === 'sunGrid') {
    for (let y = 13; y < 24; y += 2) {
      for (let x = 0; x < 24; x++) {
        const key = `${x},${y}`;
        if (!cells.has(key) && !outSet.has(key)) {
          shapes.push(rect({ x: x * 2, y: y * 2, width: 2.06, height: 0.9, fill: th.grid }));
        }
      }
    }
  }
  if (bgKind === 'starfield' || bgKind === 'sunGrid') {
    for (let i = 0; i < 8; i++) {
      const sx = 1 + Math.floor(rand() * 22);
      const sy = 1 + Math.floor(rand() * 11);
      const key = `${sx},${sy}`;
      if (!cells.has(key) && !outSet.has(key)) {
        shapes.push(rect({ x: sx * 2 + 0.4, y: sy * 2 + 0.4, width: 1.2, height: 1.2, fill: th.glowHi }));
      }
    }
  }

  for (const [x, y] of outSet.values()) {
    shapes.push(rect({ x: x * 2, y: y * 2, width: 2.06, height: 2.06, fill: out }));
  }
  for (const [x, y, fillC] of cells.values()) {
    shapes.push(rect({ x: x * 2, y: y * 2, width: 2.06, height: 2.06, fill: fillC }));
  }

  return {
    shapes,
    gradients: [
      linear('bg', [[0, th.bg1], [1, th.bg2]]),
    ],
  };
}

// ============================================================================
// 2. CRITTER - Close-Cropped Angular Studio Busts (12 animals x curated palettes)
// ============================================================================

const CRITTER_ANIMALS = ['fox', 'wolf', 'cat', 'owl', 'tiger', 'lion', 'bear', 'panda', 'raccoon', 'penguin', 'shiba', 'raven'] as const;
const CRITTER_GEAR = ['none', 'shades', 'crown'] as const;

function critter(rand: Rand, _name: string, look: Look): Painted {
  const animal = pick(rand, CRITTER_ANIMALS);
  const gRoll = rand();
  const gear: (typeof CRITTER_GEAR)[number] = gRoll < 0.78 ? 'none' : gRoll < 0.92 ? 'shades' : 'crown';
  look.animal = animal;
  look.gear = gear;

  let bg1 = '#0f2928';
  let bg2 = '#071517';
  let glow = '#ff7b29';
  let mHi = '#ff8c42';
  let mMid = '#e85d1a';
  let mDark = '#9e2f0a';

  const s: AvatarShape[] = [
    backdrop(),
    circle({ cx: 24, cy: 23, r: 22, fill: 'url(#hl)' }),
  ];

  const eyeDot = (x: number, y: number, r = 2, iris?: string) => {
    const out: AvatarShape[] = [circle({ cx: x, cy: y, r, fill: DARK })];
    if (iris) out.push(circle({ cx: x, cy: y, r: f2(r * 0.65), fill: iris }), circle({ cx: x, cy: y, r: f2(r * 0.34), fill: DARK }));
    out.push(circle({ cx: f2(x + r * 0.32), cy: f2(y - r * 0.32), r: f2(Math.max(0.62, r * 0.34)), fill: '#fff' }));
    return out;
  };
  const rim = (d: string, c: string) => ps(d, { stroke: c, 'stroke-width': 1.15, fill: 'none', 'stroke-linecap': 'round', opacity: 0.72 });

  switch (animal) {
    case 'fox': {
      const c = pick(rand, [
        ['#0f2928', '#071517', '#ff7b29', '#ff8c42', '#e85d1a', '#9e2f0a', '#fff4e6', '#ffd166', '#18222b'],
        ['#14233b', '#070f1c', '#67e8f9', '#f8fafc', '#cbd5e1', '#64748b', '#ffffff', '#38bdf8', '#1e293b'],
        ['#2b1429', '#100714', '#f472b6', '#475569', '#27303f', '#0f131a', '#e2e8f0', '#fbbf24', '#131621'],
        ['#291c12', '#120b07', '#fbbf24', '#f5b041', '#cc7a19', '#7d4409', '#fff7e6', '#fde047', '#261a14'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(
        pf('M12 104 Q24 78 50 78 Q76 78 88 104 Z', c[8]),
        pf('M32 82 L50 96 L68 82 L60 104 L40 104 Z', c[6]),
        pf('M10 48 L14 6 L44 29 Z', mMid),
        pf('M90 48 L86 6 L56 29 Z', mDark),
        pf('M17 41 L20 15 L38 30 Z', '#1a1112'),
        pf('M83 41 L80 15 L62 30 Z', '#100a0b'),
        pf('M8 50 L20 26 L50 20 L80 26 L92 50 L74 74 L50 88 L26 74 Z', 'url(#coat)'),
        pf('M8 50 L26 74 L50 88 L34 62 L50 56 L66 62 L50 88 L74 74 L92 50 L72 54 L50 51 L28 54 Z', c[6]),
        pf('M50 20 L80 26 L92 50 L74 74 L50 88 Z', '#000', 0.14),
        rim('M14 9 L11 47 M10 50 L26 73', glow),
        pf('M23 47 L42 50 L36 56 L26 53 Z', DARK),
        pf('M77 47 L58 50 L64 56 L74 53 Z', DARK),
        circle({ cx: 16.3, cy: 24.7, r: 1.35, fill: c[7] }),
        circle({ cx: 31.7, cy: 24.7, r: 1.35, fill: c[7] }),
        circle({ cx: 16.8, cy: 24.2, r: 0.65, fill: '#fff' }),
        circle({ cx: 32.2, cy: 24.2, r: 0.65, fill: '#fff' }),
        pf('M43 74 L57 74 L50 84 Z', DARK),
      );
      break;
    }
    case 'cat': {
      const c = pick(rand, [
        ['#291538', '#0f081a', '#2dd4bf', '#353952', '#1d1f2e', '#0d0e17', '#2dd4bf', '#5e3a6e'],
        ['#14292e', '#081317', '#fb923c', '#f59e42', '#cc621b', '#7d3409', '#4ade80', '#e8a2a8'],
        ['#1d243b', '#0b0e1c', '#fbbf24', '#64748b', '#334155', '#18202e', '#fbbf24', '#d49aa6'],
        ['#261836', '#10091c', '#38bdf8', '#ffffff', '#dbe4f0', '#94a3b8', '#38bdf8', '#f0a8b8'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(
        pf('M12 104 Q24 79 50 79 Q76 79 88 104 Z', mDark),
        pf('M14 44 L17 10 L42 28 Z', mMid),
        pf('M86 44 L83 10 L58 28 Z', mDark),
        pf('M20 38 L22 19 L36 29 Z', c[7], 0.72),
        pf('M80 38 L78 19 L64 29 Z', shade(c[7], -0.2), 0.72),
        pf('M12 52 C12 24 28 20 50 20 C72 20 88 24 88 52 C88 73 70 87 50 89 C30 87 12 73 12 52 Z', 'url(#coat)'),
        pf('M14 54 L30 64 L26 78 Z', mHi, 0.32),
        pf('M86 54 L70 64 L74 78 Z', '#000', 0.25),
        rim('M16 42 C19 26 32 22 50 22', glow),
        pf('M21 49 Q34 40 44 51 Q34 58 21 49 Z', c[6]),
        pf('M79 49 Q66 40 56 51 Q66 58 79 49 Z', c[6]),
        ellipse({ cx: 16.3, cy: 23.8, rx: 1.05, ry: 2.6, fill: DARK }),
        ellipse({ cx: 31.7, cy: 23.8, rx: 1.05, ry: 2.6, fill: DARK }),
        circle({ cx: 17.3, cy: 22.6, r: 0.72, fill: '#fff' }),
        circle({ cx: 32.7, cy: 22.6, r: 0.72, fill: '#fff' }),
        pf('M44 63 H56 L50 69 Z', '#e58ca8'),
        ps('M50 69 V75 M50 75 Q44 79 39 76 M50 75 Q56 79 61 76', { stroke: '#94a3b8', 'stroke-width': 0.9, fill: 'none', 'stroke-linecap': 'round' }),
        detail(ps('M6 61 L23 64 M7 69 L23 68 M94 61 L77 64 M93 69 L77 68', { stroke: glow, 'stroke-width': 0.55, opacity: 0.42, 'stroke-linecap': 'round' })),
      );
      break;
    }
    case 'wolf': {
      const c = pick(rand, [
        ['#13243b', '#08101c', '#38bdf8', '#94a3b8', '#64748b', '#334155', '#f1f5f9', '#38bdf8'],
        ['#1f1c36', '#0c0b1a', '#67e8f9', '#ffffff', '#dce4f0', '#94a3b8', '#ffffff', '#06b6d4'],
        ['#2b151e', '#10070c', '#fbbf24', '#475569', '#262d3a', '#10131a', '#cbd5e1', '#fbbf24'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(
        pf('M10 104 L24 76 L50 84 L76 76 L90 104 Z', mDark),
        pf('M15 44 L19 7 L43 27 Z', mMid),
        pf('M85 44 L81 7 L57 27 Z', mDark),
        pf('M21 38 L24 17 L37 28 Z', c[6], 0.8),
        pf('M79 38 L76 17 L63 28 Z', mHi, 0.55),
        pf('M10 50 L21 26 L50 19 L79 26 L90 50 L74 78 L50 91 L26 78 Z', 'url(#coat)'),
        pf('M16 56 L34 48 L50 56 L66 48 L84 56 L72 78 L50 91 L28 78 Z', c[6]),
        pf('M22 44 L44 50 L50 45 L56 50 L78 44 L68 33 L50 38 L32 33 Z', mDark),
        rim('M19 10 L15 44 M11 50 L25 77', glow),
        pf('M24 49 L41 52 L36 57 L26 54 Z', DARK),
        pf('M76 49 L59 52 L64 57 L74 54 Z', DARK),
        circle({ cx: 15.8, cy: 25.2, r: 1.25, fill: c[7] }),
        circle({ cx: 32.2, cy: 25.2, r: 1.25, fill: c[7] }),
        pf('M43 73 L57 73 L50 82 Z', DARK),
      );
      break;
    }
    case 'owl': {
      const c = pick(rand, [
        ['#1a1d42', '#0a0c1f', '#fbbf24', '#8c6d56', '#614837', '#36261c', '#f3e5d0', '#fbbf24'],
        ['#102338', '#07111e', '#7dd3fc', '#f8fafc', '#cbd5e1', '#64748b', '#ffffff', '#38bdf8'],
        ['#291a36', '#100a1a', '#f59e0b', '#525e78', '#333b4f', '#1a1f2b', '#e2e8f0', '#fbbf24'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(
        pf('M12 104 C12 72 26 66 50 66 C74 66 88 72 88 104 Z', mDark),
        pf('M12 34 L21 8 L44 26 Z', mMid),
        pf('M88 34 L79 8 L56 26 Z', mDark),
        pf('M13 54 C13 21 29 18 50 18 C71 18 87 21 87 54 C87 79 70 89 50 89 C30 89 13 79 13 54 Z', 'url(#coat)'),
        circle({ cx: 16.3, cy: 23, r: 7.9, fill: c[6] }),
        circle({ cx: 31.7, cy: 23, r: 7.9, fill: shade(c[6], -0.06) }),
        pf('M14 35 L50 48 L86 35 L81 27 L50 39 L19 27 Z', mDark),
        circle({ cx: 16.3, cy: 23.5, r: 4.5, fill: c[7] }),
        circle({ cx: 31.7, cy: 23.5, r: 4.5, fill: c[7] }),
        circle({ cx: 16.3, cy: 23.5, r: 2.5, fill: DARK }),
        circle({ cx: 31.7, cy: 23.5, r: 2.5, fill: DARK }),
        circle({ cx: 17.5, cy: 22.3, r: 1, fill: '#fff' }),
        circle({ cx: 32.9, cy: 22.3, r: 1, fill: '#fff' }),
        pf('M44 56 L50 71 L56 56 Q50 53 44 56 Z', '#f59e0b'),
        pf('M50 54 L56 56 L50 71 Z', '#b45309'),
        ps('M32 76 Q38 82 44 76 M56 76 Q62 82 68 76 M42 84 Q50 90 58 84', { stroke: c[6], 'stroke-width': 1.15, fill: 'none', 'stroke-linecap': 'round', opacity: 0.7 }),
      );
      break;
    }
    case 'tiger': {
      const c = pick(rand, [
        ['#38161a', '#17080d', '#fb923c', '#fb923c', '#ea580c', '#9a3412', '#fff7ed', '#facc15'],
        ['#142438', '#07101c', '#38bdf8', '#ffffff', '#e2e8f0', '#94a3b8', '#ffffff', '#38bdf8'],
        ['#2e2112', '#140e07', '#fde047', '#facc15', '#d97706', '#854d0e', '#fefce8', '#fbbf24'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(
        pf('M10 104 Q24 78 50 78 Q76 78 90 104 Z', mDark),
        circle({ cx: 9.6, cy: 11.5, r: 5.5, fill: mMid }),
        circle({ cx: 38.4, cy: 11.5, r: 5.5, fill: mDark }),
        circle({ cx: 9.6, cy: 11.5, r: 2.6, fill: DARK }),
        circle({ cx: 38.4, cy: 11.5, r: 2.6, fill: DARK }),
        pf('M11 54 C11 22 28 18 50 18 C72 18 89 22 89 54 C89 77 71 89 50 89 C29 89 11 77 11 54 Z', 'url(#coat)'),
        pf('M24 64 Q50 92 76 64 Q50 69 24 64 Z', c[6]),
        ps('M50 18 V32 M41 20 L44 30 M59 20 L56 30 M12 42 L26 46 M11 56 L24 58 M88 42 L74 46 M89 56 L76 58', { stroke: DARK, 'stroke-width': 2, 'stroke-linecap': 'round' }),
        pf('M23 48 Q34 41 43 49 Q34 55 23 48 Z', DARK),
        pf('M77 48 Q66 41 57 49 Q66 55 77 48 Z', DARK),
        circle({ cx: 16.3, cy: 23.3, r: 1.5, fill: c[7] }),
        circle({ cx: 31.7, cy: 23.3, r: 1.5, fill: c[7] }),
        circle({ cx: 16.8, cy: 22.8, r: 0.65, fill: '#fff' }),
        circle({ cx: 32.2, cy: 22.8, r: 0.65, fill: '#fff' }),
        pf('M43 64 H57 L50 71 Z', '#e11d48'),
        ps('M50 71 Q44 77 38 74 M50 71 Q56 77 62 74', { stroke: DARK, 'stroke-width': 1.15, fill: 'none', 'stroke-linecap': 'round' }),
      );
      break;
    }
    case 'lion': {
      const c = pick(rand, [
        ['#361914', '#170a08', '#fbbf24', '#f5c06b', '#d99338', '#8c5318', '#b54d1f', '#6b250c'],
        ['#1c1829', '#0a0812', '#f59e0b', '#e6b162', '#ba7e32', '#6e4414', '#382b26', '#1c1412'],
        ['#152536', '#08101a', '#e2e8f0', '#ffffff', '#e6ded3', '#a89f94', '#c4b8aa', '#85786a'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(pf('M10 104 Q24 76 50 76 Q76 76 90 104 Z', c[7]));
      // Geometric radiating mane
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        s.push(circle({ cx: f1(24 + Math.cos(a) * 16.5), cy: f1(25.5 + Math.sin(a) * 16), r: 6.2, fill: i % 2 ? c[6] : c[7] }));
      }
      s.push(
        circle({ cx: 13.4, cy: 15.8, r: 3.4, fill: mMid }),
        circle({ cx: 34.6, cy: 15.8, r: 3.4, fill: mDark }),
        pf('M22 54 C22 27 32 24 50 24 C68 24 78 27 78 54 C78 74 66 82 50 82 C34 82 22 74 22 54 Z', 'url(#coat)'),
        ellipse({ cx: 24, cy: 31.8, rx: 6.6, ry: 4.8, fill: '#fff5e4' }),
        ...eyeDot(18.2, 24.4, 2, '#f59e0b'),
        ...eyeDot(29.8, 24.4, 2, '#f59e0b'),
        pf('M44 59 H56 L50 66 Z', '#5e2c1c'),
        ps('M50 66 Q45 71 40 69 M50 66 Q55 71 60 69', { stroke: '#5e2c1c', 'stroke-width': 1, fill: 'none', 'stroke-linecap': 'round' }),
      );
      break;
    }
    case 'bear': {
      const c = pick(rand, [
        ['#261c17', '#110c0a', '#fbbf24', '#9e6944', '#6e4226', '#3d2111', '#e0bfa0'],
        ['#12263a', '#07121f', '#7dd3fc', '#ffffff', '#e2e8f0', '#94a3b8', '#ffffff'],
        ['#1e1b2e', '#0c0b17', '#fbbf24', '#404554', '#232630', '#11131a', '#8c94a6'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(
        pf('M8 104 Q24 76 50 76 Q76 76 92 104 Z', mDark),
        ps('M34 90 Q50 98 66 90', { stroke: glow, 'stroke-width': 2.2, fill: 'none', 'stroke-linecap': 'round', opacity: 0.75 }),
        circle({ cx: 10.6, cy: 12.2, r: 6.2, fill: mMid }),
        circle({ cx: 37.4, cy: 12.2, r: 6.2, fill: mDark }),
        circle({ cx: 10.6, cy: 12.2, r: 3, fill: c[6] }),
        circle({ cx: 37.4, cy: 12.2, r: 3, fill: shade(c[6], -0.15) }),
        pf('M11 54 C11 22 27 19 50 19 C73 19 89 22 89 54 C89 78 72 88 50 88 C28 88 11 78 11 54 Z', 'url(#coat)'),
        rim('M15 44 C18 27 32 22 50 22', glow),
        ellipse({ cx: 24, cy: 32, rx: 8.6, ry: 6.6, fill: c[6] }),
        ...eyeDot(16.6, 23.6, 2.2),
        ...eyeDot(31.4, 23.6, 2.2),
        ellipse({ cx: 24, cy: 29.4, rx: 3.3, ry: 2.2, fill: DARK }),
        ps('M50 66 Q45 71 40 69 M50 66 Q55 71 60 69', { stroke: DARK, 'stroke-width': 1.1, fill: 'none', 'stroke-linecap': 'round' }),
      );
      break;
    }
    case 'panda': {
      const red = rand() < 0.42;
      if (red) {
        [bg1, bg2, glow, mHi, mMid, mDark] = ['#193326', '#0a1711', '#fb923c', '#e66c37', '#bf451b', '#75230b'];
      } else {
        [bg1, bg2, glow, mHi, mMid, mDark] = ['#18362a', '#0a1a14', '#4ade80', '#ffffff', '#f1f0eb', '#b8b6ad'];
      }
      const ink = red ? '#331712' : '#181a24';
      s.push(
        pf('M8 104 Q24 76 50 76 Q76 76 92 104 Z', ink),
        circle({ cx: 10.6, cy: 12, r: 6.4, fill: ink }),
        circle({ cx: 37.4, cy: 12, r: 6.4, fill: ink }),
        ...(red ? [circle({ cx: 10.6, cy: 12, r: 3.1, fill: '#fff5eb' }), circle({ cx: 37.4, cy: 12, r: 3.1, fill: '#fff5eb' })] : []),
        pf('M11 54 C11 23 27 19 50 19 C73 19 89 23 89 54 C89 78 72 88 50 88 C28 88 11 78 11 54 Z', 'url(#coat)'),
        ...(red
          ? [
            ellipse({ cx: 16.5, cy: 21, rx: 3.4, ry: 1.7, fill: '#fff5eb' }),
            ellipse({ cx: 31.5, cy: 21, rx: 3.4, ry: 1.7, fill: '#fff5eb' }),
            ellipse({ cx: 24, cy: 33, rx: 8.6, ry: 6, fill: '#fff5eb' }),
          ]
          : [
            ellipse({ cx: 16, cy: 24.6, rx: 5.5, ry: 6.6, transform: rotate(-18, 16, 24.6), fill: ink }),
            ellipse({ cx: 32, cy: 24.6, rx: 5.5, ry: 6.6, transform: rotate(18, 32, 24.6), fill: ink }),
          ]),
        circle({ cx: 17.2, cy: 24, r: 1.85, fill: '#fff' }),
        circle({ cx: 30.8, cy: 24, r: 1.85, fill: '#fff' }),
        circle({ cx: 17.4, cy: 24.2, r: 0.9, fill: DARK }),
        circle({ cx: 30.6, cy: 24.2, r: 0.9, fill: DARK }),
        ellipse({ cx: 24, cy: 31, rx: 3, ry: 2, fill: ink }),
        ps('M50 69 Q45 74 40 72 M50 69 Q55 74 60 72', { stroke: ink, 'stroke-width': 1.1, fill: 'none', 'stroke-linecap': 'round' }),
      );
      break;
    }
    case 'raccoon': {
      const warm = rand() < 0.4;
      [bg1, bg2, glow, mHi, mMid, mDark] = warm
        ? ['#2b2019', '#120d0a', '#fbbf24', '#bfa082', '#8c6d52', '#523c2a']
        : ['#18292b', '#0a1417', '#2dd4bf', '#cbd5e1', '#8b95a5', '#49515e'];
      const mask = '#171922';
      s.push(
        pf('M10 104 Q24 78 50 78 Q76 78 90 104 Z', mask),
        pf('M13 40 L17 10 L40 27 Z', mDark),
        pf('M87 40 L83 10 L60 27 Z', mDark),
        pf('M19 34 L21 17 L34 27 Z', '#f8fafc', 0.85),
        pf('M81 34 L79 17 L66 27 Z', '#cbd5e1', 0.65),
        pf('M8 52 C12 24 27 20 50 20 C73 20 88 24 92 52 C82 77 68 87 50 88 C32 87 18 77 8 52 Z', 'url(#coat)'),
        pf('M10 49 Q29 35 45 46 L50 51 L55 46 Q71 35 90 49 Q74 62 56 57 L50 60 L44 57 Q26 62 10 49 Z', mask),
        pf('M24 33 Q50 26 76 33 Q50 38 24 33 Z', '#f8fafc', 0.9),
        pf('M28 64 Q50 88 72 64 Q50 71 28 64 Z', '#f8fafc'),
        ...eyeDot(16.6, 24.4, 2.05, '#fbbf24'),
        ...eyeDot(31.4, 24.4, 2.05, '#fbbf24'),
        ellipse({ cx: 24, cy: 33.4, rx: 2.4, ry: 1.7, fill: DARK }),
      );
      break;
    }
    case 'penguin': {
      const rock = rand() < 0.4;
      [bg1, bg2, glow, mHi, mMid, mDark] = ['#123454', '#071829', '#7dd3fc', '#334155', '#1b2230', '#0c1018'];
      s.push(
        pf('M10 104 Q24 76 50 76 Q76 76 90 104 Z', mDark),
        pf('M12 56 C12 18 28 14 50 14 C72 14 88 18 88 56 C88 80 71 89 50 89 C29 89 12 80 12 56 Z', 'url(#coat)'),
        pf('M20 59 C20 35 31 32 42 36 C46 37 48 41 50 44 C52 41 54 37 58 36 C69 32 80 35 80 59 C80 80 67 87 50 87 C33 87 20 80 20 59 Z', '#f8fafc'),
        ...(rock ? [ps('M25 38 L14 24 M30 35 L22 20 M75 38 L86 24 M70 35 L78 20', { stroke: '#facc15', 'stroke-width': 1.7, 'stroke-linecap': 'round' })] : []),
        rim('M17 42 C20 22 33 17 50 17', glow),
        ...eyeDot(17, 24.2, 2.3),
        ...eyeDot(31, 24.2, 2.3),
        pf('M39 58 Q50 53 61 58 L50 72 Z', '#fb923c'),
        pf('M39 58 Q50 62 61 58 L50 64 Z', '#fdba74'),
      );
      break;
    }
    case 'shiba': {
      const c = pick(rand, [
        ['#2e1e16', '#140d0a', '#fb923c', '#f09a4e', '#d17126', '#8a400f', '#fff4e3'],
        ['#1c1d2e', '#0b0c17', '#fbbf24', '#3b4152', '#222633', '#10121a', '#f2c896'],
        ['#26211c', '#120f0c', '#fde68a', '#ffffff', '#ebd9c0', '#b59d7d', '#ffffff'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(
        pf('M10 104 Q24 78 50 78 Q76 78 90 104 Z', mDark),
        pf('M15 44 L19 10 L42 28 Z', mMid),
        pf('M85 44 L81 10 L58 28 Z', mDark),
        pf('M21 38 L24 19 L36 29 Z', c[6], 0.85),
        pf('M79 38 L76 19 L64 29 Z', c[6], 0.65),
        pf('M12 54 C12 24 27 20 50 20 C73 20 88 24 88 54 C88 78 72 88 50 88 C28 88 12 78 12 54 Z', 'url(#coat)'),
        pf('M15 60 Q32 49 50 58 Q68 49 85 60 Q78 87 50 88 Q22 87 15 60 Z', c[6]),
        ellipse({ cx: 17.6, cy: 19.8, rx: 2, ry: 1.3, fill: c[6] }),
        ellipse({ cx: 30.4, cy: 19.8, rx: 2, ry: 1.3, fill: c[6] }),
        ...eyeDot(16.8, 24.6, 2.1),
        ...eyeDot(31.2, 24.6, 2.1),
        ellipse({ cx: 24, cy: 30.8, rx: 2.6, ry: 1.8, fill: DARK }),
        ps('M50 68 Q45 73 40 71 M50 68 Q55 73 60 71', { stroke: DARK, 'stroke-width': 1.05, fill: 'none', 'stroke-linecap': 'round' }),
      );
      break;
    }
    default: {
      // Sleek iridescent Raven bust
      const c = pick(rand, [
        ['#1e1636', '#0a0717', '#a78bfa', '#3b3559', '#1e1b33', '#0e0c1a', '#facc15'],
        ['#0f292e', '#061317', '#2dd4bf', '#27454f', '#142730', '#091318', '#fde047'],
      ] as const);
      [bg1, bg2, glow, mHi, mMid, mDark] = [c[0], c[1], c[2], c[3], c[4], c[5]];
      s.push(
        pf('M10 104 Q24 76 50 76 Q76 76 90 104 Z', mDark),
        pf('M16 38 L25 10 L38 24 L50 8 L62 24 L75 10 L84 38 Z', mDark),
        pf('M14 55 C14 25 27 19 50 19 C73 19 86 25 86 55 C86 78 70 88 50 88 C30 88 14 78 14 55 Z', 'url(#coat)'),
        pf('M16 44 L50 53 L84 44 L80 35 L50 43 L20 35 Z', mDark),
        rim('M22 36 C28 24 38 21 56 22', glow),
        ...eyeDot(16.8, 24.6, 2.3, c[6]),
        ...eyeDot(31.2, 24.6, 2.3, c[6]),
        pf('M39 58 Q50 51 61 58 L50 83 Z', '#383d4d'),
        pf('M50 54 Q56 55 61 58 L50 83 Z', '#171921'),
        ps('M42 60 Q50 64 58 60', { stroke: glow, 'stroke-width': 0.9, fill: 'none', opacity: 0.65 }),
      );
      break;
    }
  }

  if (gear === 'shades') {
    s.push(
      ps('M20 44 H47 L45 55 Q44 59 38 59 H27 Q21 59 20 54 Z', { fill: '#0b0d14', stroke: '#475569', 'stroke-width': 0.8 }),
      ps('M53 44 H80 L80 54 Q79 59 73 59 H62 Q56 59 55 55 Z', { fill: '#0b0d14', stroke: '#475569', 'stroke-width': 0.8 }),
      ps('M47 46 Q50 44.5 53 46', { stroke: '#64748b', 'stroke-width': 1.1, fill: 'none' }),
      pf('M24 46 L32 46 L26 57 L23 57 Z', glow, 0.38),
      pf('M57 46 L65 46 L59 57 L56 57 Z', glow, 0.38),
    );
  } else if (gear === 'crown') {
    s.push(
      ps('M35 23 L38 10 L45 17 L50 7 L55 17 L62 10 L65 23 Z', { fill: '#facc15', stroke: '#b45309', 'stroke-width': 0.65, 'stroke-linejoin': 'round', transform: rotate(7, 24, 8) }),
      circle({ cx: 24, cy: 8.6, r: 0.8, fill: '#ef4444', transform: rotate(7, 24, 8) }),
    );
  }

  return {
    shapes: s,
    gradients: [
      linear('bg', [[0, bg1], [1, bg2]], 0, 0, 0.6, 1),
      radial('hl', 0.5, 0.45, 0.52, [[0, glow, 0.4], [1, glow, 0]]),
      linear('coat', [[0, mHi], [0.55, mMid], [1, mDark]], 0.1, 0, 0.9, 1),
    ],
  };
}

// ============================================================================
// 3. MASK (NEW) - Bold Symmetrical Persona Masks (8 icons x curated palettes)
// ============================================================================

const MASK_KINDS = ['kitsune', 'oni', 'samurai', 'phantom', 'anubis', 'owlMask', 'operative', 'sol'] as const;

function mask(rand: Rand, _name: string, look: Look): Painted {
  const kind = pick(rand, MASK_KINDS);
  look.mask = kind;

  let bg1 = '#2b0f1b';
  let bg2 = '#0f0712';
  let glow = '#f43f5e';
  let m1 = '#ffffff';
  let m2 = '#f3ece1';
  let m3 = '#cfc3b4';
  const s: AvatarShape[] = [
    backdrop(),
    circle({ cx: 24, cy: 23, r: 22, fill: 'url(#hl)' }),
  ];

  if (kind === 'kitsune') {
    const c = pick(rand, [
      ['#2b0f1b', '#0f0712', '#f43f5e', '#e11d48', '#fbbf24', '#ffffff', '#f3ece1', '#cfc3b4'],
      ['#0d1c33', '#060c1a', '#38bdf8', '#2563eb', '#67e8f9', '#f8fafc', '#e2e8f0', '#b8c4d4'],
      ['#241c12', '#0f0b07', '#f59e0b', '#d97706', '#fef08a', '#fffdf7', '#f2e8d5', '#c9baa1'],
      ['#102925', '#061210', '#2dd4bf', '#0d9488', '#fde047', '#f5faf8', '#dcebe6', '#adc4bd'],
    ] as const);
    [bg1, bg2, glow, m1, m2, m3] = [c[0], c[1], c[2], c[5], c[6], c[7]];
    const acc = c[3];
    s.push(
      circle({ cx: 24, cy: 23, r: 16.4, fill: 'none', stroke: acc, 'stroke-width': 0.8, opacity: 0.48 }),
      ps('M12 62 Q4 80 18 96 M88 62 Q96 80 82 96', { stroke: acc, 'stroke-width': 1.7, fill: 'none', 'stroke-linecap': 'round' }),
      pf('M17 44 L19 7 L43 27 Z', 'url(#main)'),
      pf('M83 44 L81 7 L57 27 Z', 'url(#main)'),
      pf('M22 37 L23 16 L37 28 Z', acc),
      pf('M78 37 L77 16 L63 28 Z', shade(acc, -0.2)),
      pf('M14 48 C18 26 32 23 50 23 C68 23 82 26 86 48 L68 76 L50 90 L32 76 Z', 'url(#main)'),
      pf('M50 23 C68 23 82 26 86 48 L68 76 L50 90 Z', '#000', 0.08),
      pf('M50 28 L55 36 L50 43 L45 36 Z', acc),
      pf('M22 46 Q33 38 44 49 Q34 46 22 52 Z', acc),
      pf('M78 46 Q67 38 56 49 Q66 46 78 52 Z', acc),
      ps('M24 60 L38 66 M28 67 L38 71 M76 60 L62 66 M72 67 L62 71', { stroke: acc, 'stroke-width': 1.15, 'stroke-linecap': 'round' }),
      pf('M25 50 Q35 45 43 53 Q33 55 25 50 Z', DARK),
      pf('M75 50 Q65 45 57 53 Q67 55 75 50 Z', DARK),
      circle({ cx: 16.8, cy: 24.5, r: 0.9, fill: c[4] }),
      circle({ cx: 31.2, cy: 24.5, r: 0.9, fill: c[4] }),
      ps('M40 76 Q50 82 60 76', { stroke: DARK, 'stroke-width': 1.05, fill: 'none', 'stroke-linecap': 'round' }),
    );
  } else if (kind === 'oni') {
    const c = pick(rand, [
      ['#1b1429', '#090712', '#f97316', '#ef4444', '#b91c1c', '#5e0d18', '#fef3c7', '#fbbf24'],
      ['#0f2421', '#061012', '#34d399', '#10b981', '#047857', '#064e3b', '#fef3c7', '#facc15'],
      ['#181829', '#080812', '#facc15', '#3f3f4e', '#22222e', '#0f0f17', '#fde68a', '#ef4444'],
      ['#121d38', '#070c1c', '#38bdf8', '#3b82f6', '#1d4ed8', '#172554', '#f8fafc', '#67e8f9'],
    ] as const);
    [bg1, bg2, glow, m1, m2, m3] = [c[0], c[1], c[2], c[3], c[4], c[5]];
    s.push(
      pf('M25 34 Q14 14 29 7 Q28 20 38 28 Z', c[6]),
      pf('M75 34 Q86 14 71 7 Q72 20 62 28 Z', shade(c[6], -0.08)),
      pf('M16 48 L24 24 L50 20 L76 24 L84 48 L74 78 L50 89 L26 78 Z', 'url(#main)'),
      pf('M22 40 L50 49 L78 40 L74 32 L50 41 L26 32 Z', DARK),
      pf('M46 27 L50 22 L54 27 L50 36 Z', c[7]),
      pf('M25 48 L43 52 L39 58 L26 54 Z', '#fef08a'),
      pf('M75 48 L57 52 L61 58 L74 54 Z', '#fef08a'),
      circle({ cx: 16.8, cy: 25.4, r: 1.25, fill: DARK }),
      circle({ cx: 31.2, cy: 25.4, r: 1.25, fill: DARK }),
      pf('M28 69 Q50 61 72 69 Q64 82 50 83 Q36 82 28 69 Z', DARK),
      pf('M33 73 L38 62 L42 74 Z M67 73 L62 62 L58 74 Z', c[6]),
      ps('M44 72 L47 67 L50 72 L53 67 L56 72', { stroke: c[6], 'stroke-width': 0.95, fill: 'none' }),
    );
  } else if (kind === 'samurai') {
    const c = pick(rand, [
      ['#1e2436', '#0b0e17', '#fbbf24', '#475569', '#1e293b', '#0f172a', '#fbbf24', '#38bdf8', '#b91c1c'],
      ['#2b1218', '#12070b', '#ef4444', '#991b1b', '#5c1015', '#2b080c', '#fde68a', '#facc15', '#f59e0b'],
      ['#0f1f38', '#070e1c', '#38bdf8', '#2563eb', '#1e3a8a', '#0f1d4a', '#e2e8f0', '#67e8f9', '#ef4444'],
      ['#221f1c', '#0e0d0c', '#fde68a', '#e2e8f0', '#94a3b8', '#475569', '#f59e0b', '#fb7185', '#dc2626'],
    ] as const);
    [bg1, bg2, glow, m1, m2, m3] = [c[0], c[1], c[2], c[3], c[4], c[5]];
    s.push(
      pf('M10 66 L22 44 H78 L90 66 L82 86 H18 Z', m3),
      ps('M14 68 H86 M16 76 H84', { stroke: c[8], 'stroke-width': 1.25 }),
      pf('M18 46 C18 22 32 16 50 16 C68 16 82 22 82 46 Z', 'url(#main)'),
      pf('M50 32 C34 32 24 22 21 9 C28 20 39 24 50 24 C61 24 72 20 79 9 C76 22 66 32 50 32 Z', c[6]),
      circle({ cx: 24, cy: 11.5, r: 2.2, fill: c[8] }),
      pf('M22 46 H78 L72 62 H28 Z', DARK),
      pf('M29 53 L45 55 L42 58 L30 56 Z', c[7]),
      pf('M71 53 L55 55 L58 58 L70 56 Z', c[7]),
      pf('M26 62 H74 L68 85 L50 92 L32 85 Z', 'url(#main)'),
      ps('M36 72 H64 M40 79 H60', { stroke: '#94a3b8', 'stroke-width': 1.15, 'stroke-linecap': 'round' }),
    );
  } else if (kind === 'phantom') {
    const c = pick(rand, [
      ['#191624', '#0a0910', '#d97706', '#ffffff', '#e2e8f0', '#b8c4d4', '#1c1926', '#f59e0b', '#38bdf8'],
      ['#291019', '#10060a', '#f43f5e', '#fff7f7', '#e8d8dc', '#bfa8ae', '#1f0f17', '#fb7185', '#fde047'],
      ['#0e241f', '#061210', '#34d399', '#f5fffb', '#d5ebe2', '#a2bfb4', '#0f1f1c', '#34d399', '#fbbf24'],
      ['#121b33', '#070b18', '#60a5fa', '#f8fafc', '#dce4f0', '#a9b6c9', '#141a2b', '#60a5fa', '#f472b6'],
    ] as const);
    [bg1, bg2, glow, m1, m2, m3] = [c[0], c[1], c[2], c[3], c[4], c[5]];
    s.push(
      circle({ cx: 24, cy: 24, r: 18.8, fill: 'none', stroke: c[7], 'stroke-width': 0.65, opacity: 0.45 }),
      pf('M50 14 C30 14 17 26 17 48 C17 70 32 86 50 90 Z', 'url(#main)'),
      pf('M50 14 C70 14 83 26 83 48 C83 70 68 86 50 90 Z', c[6]),
      ps('M50 14 C70 14 83 26 83 48 C83 70 68 86 50 90', { fill: 'none', stroke: c[7], 'stroke-width': 1.25 }),
      ps('M54 24 Q72 28 74 44 M54 78 Q72 72 74 58', { stroke: c[7], 'stroke-width': 0.9, fill: 'none', 'stroke-linecap': 'round' }),
      pf('M25 46 Q34 39 44 47 Q34 53 25 46 Z', DARK),
      pf('M75 46 Q66 39 56 47 Q66 53 75 46 Z', c[7]),
      circle({ cx: 16.8, cy: 22.3, r: 1.1, fill: c[8] }),
      circle({ cx: 31.2, cy: 22.3, r: 1.1, fill: DARK }),
      ps('M40 72 Q50 76 60 72', { stroke: c[7], 'stroke-width': 1, fill: 'none', 'stroke-linecap': 'round' }),
    );
  } else if (kind === 'anubis') {
    const c = pick(rand, [
      ['#17242b', '#090f14', '#eab308', '#fef08a', '#eab308', '#a16207', '#141722', '#2dd4bf'],
      ['#141936', '#080a1a', '#60a5fa', '#fde68a', '#d97706', '#78350f', '#121833', '#38bdf8'],
      ['#29151c', '#12080c', '#f59e0b', '#fed7aa', '#ea580c', '#7c2d12', '#1c1217', '#fde047'],
    ] as const);
    [bg1, bg2, glow, m1, m2, m3] = [c[0], c[1], c[2], c[3], c[4], c[5]];
    s.push(
      pf('M8 104 L22 72 H78 L92 104 Z', 'url(#main)'),
      ps('M18 82 H82 M14 91 H86', { stroke: c[6], 'stroke-width': 1.5 }),
      ps('M22 48 L24 5 L42 32 Z', { fill: c[6], stroke: 'url(#main)', 'stroke-width': 1 }),
      ps('M78 48 L76 5 L58 32 Z', { fill: c[6], stroke: 'url(#main)', 'stroke-width': 1 }),
      pf('M27 38 L28 16 L37 32 Z', 'url(#main)', 0.88),
      pf('M73 38 L72 16 L63 32 Z', 'url(#main)', 0.65),
      pf('M20 50 L28 30 L50 25 L72 30 L80 50 L66 76 L50 88 L34 76 Z', c[6]),
      pf('M28 30 L50 25 L72 30 L64 42 L50 38 L36 42 Z', 'url(#main)', 0.92),
      pf('M27 50 L43 52 L39 58 L28 55 Z', c[7]),
      pf('M73 50 L57 52 L61 58 L72 55 Z', c[7]),
      pf('M44 73 H56 L50 82 Z', 'url(#main)'),
    );
  } else if (kind === 'owlMask') {
    const c = pick(rand, [
      ['#1a1936', '#0a0918', '#fbbf24', '#fef3c7', '#d4a359', '#7d5620', '#38bdf8'],
      ['#0e2629', '#061114', '#2dd4bf', '#f8fafc', '#94a3b8', '#475569', '#2dd4bf'],
      ['#2b1224', '#120710', '#f472b6', '#fce7f3', '#db2777', '#701a47', '#fde047'],
    ] as const);
    [bg1, bg2, glow, m1, m2, m3] = [c[0], c[1], c[2], c[3], c[4], c[5]];
    s.push(
      pf('M10 34 L20 10 L38 24 L50 12 L62 24 L80 10 L90 34 L76 62 L50 86 L24 62 Z', 'url(#main)'),
      pf('M18 40 L50 52 L82 40 L76 30 L50 42 L24 30 Z', DARK, 0.4),
      circle({ cx: 16.3, cy: 22.8, r: 6.2, fill: DARK }),
      circle({ cx: 31.7, cy: 22.8, r: 6.2, fill: DARK }),
      circle({ cx: 16.3, cy: 22.8, r: 3.1, fill: c[6] }),
      circle({ cx: 31.7, cy: 22.8, r: 3.1, fill: c[6] }),
      circle({ cx: 17.2, cy: 21.8, r: 0.9, fill: '#fff' }),
      circle({ cx: 32.6, cy: 21.8, r: 0.9, fill: '#fff' }),
      pf('M45 55 L50 74 L55 55 Z', DARK),
      ps('M24 62 L50 86 L76 62', { stroke: '#fff', 'stroke-width': 0.8, fill: 'none', opacity: 0.5 }),
    );
  } else if (kind === 'operative') {
    const c = pick(rand, [
      ['#101929', '#060a14', '#38bdf8', '#3f4a5c', '#1f2736', '#0e131c', '#38bdf8'],
      ['#24111c', '#0e060b', '#f43f5e', '#40343c', '#21191f', '#100b0f', '#fb7185'],
      ['#0e241b', '#05100c', '#4ade80', '#33453c', '#1a2620', '#0c1410', '#4ade80'],
      ['#261c12', '#100b07', '#fbbf24', '#473e35', '#26201a', '#120f0c', '#fbbf24'],
    ] as const);
    [bg1, bg2, glow, m1, m2, m3] = [c[0], c[1], c[2], c[3], c[4], c[5]];
    s.push(
      pf('M12 104 L26 76 H74 L88 104 Z', m3),
      pf('M18 46 L26 16 H74 L82 46 L72 82 L50 92 L28 82 Z', 'url(#main)'),
      // Angular tactical wrap visor
      pf('M16 40 H84 L76 58 L50 52 L24 58 Z', DARK),
      pf('M22 44 H78 L72 53 L50 48 L28 53 Z', c[6]),
      pf('M24 44 H42 L34 51 L26 51 Z', '#fff', 0.45),
      // Ventilated stealth half-mask
      pf('M28 60 L50 55 L72 60 L66 84 L50 91 L34 84 Z', m2),
      ps('M36 69 L50 66 L64 69 M38 77 L50 74 L62 77', { stroke: c[6], 'stroke-width': 1.05, fill: 'none', 'stroke-linecap': 'round', opacity: 0.78 }),
    );
  } else {
    // Sol: Ancient Celestial Sun Relic Mask
    const c = pick(rand, [
      ['#211710', '#0c0806', '#fbbf24', '#fef08a', '#eab308', '#854d0e', '#38bdf8'],
      ['#1a1433', '#090717', '#c084fc', '#f5d0fe', '#a855f7', '#581c87', '#fde047'],
      ['#0d2424', '#051012', '#2dd4bf', '#ccfbf1', '#14b8a6', '#115e59', '#fbbf24'],
    ] as const);
    [bg1, bg2, glow, m1, m2, m3] = [c[0], c[1], c[2], c[3], c[4], c[5]];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const x1 = f1(24 + Math.cos(a) * 14);
      const y1 = f1(24 + Math.sin(a) * 14);
      const x2 = f1(24 + Math.cos(a) * 21.5);
      const y2 = f1(24 + Math.sin(a) * 21.5);
      s.push(line({ x1, y1, x2, y2, stroke: m2, 'stroke-width': i % 2 ? 1.2 : 2.1, 'stroke-linecap': 'round', opacity: 0.85 }));
    }
    s.push(
      circle({ cx: 24, cy: 24, r: 14.8, fill: 'url(#main)' }),
      circle({ cx: 24, cy: 24, r: 12.2, fill: 'none', stroke: DARK, 'stroke-width': 0.8, opacity: 0.45 }),
      pf('M30 44 L44 48 L39 54 L31 50 Z', DARK),
      pf('M70 44 L56 48 L61 54 L69 50 Z', DARK),
      circle({ cx: 17.8, cy: 23.6, r: 1.4, fill: c[6] }),
      circle({ cx: 30.2, cy: 23.6, r: 1.4, fill: c[6] }),
      pf('M46 46 H54 L50 61 Z', m3),
      ps('M39 68 H61 M43 73 H57', { stroke: DARK, 'stroke-width': 1.2, 'stroke-linecap': 'round' }),
    );
  }

  return {
    shapes: s,
    gradients: [
      linear('bg', [[0, bg1], [1, bg2]], 0, 0, 0.4, 1),
      radial('hl', 0.5, 0.46, 0.52, [[0, glow, 0.42], [1, glow, 0]]),
      linear('main', [[0, m1], [0.58, m2], [1, m3]], 0.15, 0, 0.85, 1),
    ],
  };
}

// ============================================================================
// 4. BOT (NEW) - Industrial Hardware Droids & Cyber Helmets
// ============================================================================

type BotPaint = { bg1: string; bg2: string; ch1: string; ch2: string; ch3: string; accent: string; led: string; ledHi: string };
const BOT_PAINTS: readonly BotPaint[] = [
  { bg1: '#172033', bg2: '#0b0f1a', ch1: '#f8fafc', ch2: '#cbd5e1', ch3: '#64748b', accent: '#f97316', led: '#38bdf8', ledHi: '#e0f7ff' },
  { bg1: '#292524', bg2: '#141210', ch1: '#f5f0e6', ch2: '#d6cbb8', ch3: '#9c907c', accent: '#ef4444', led: '#4ade80', ledHi: '#dcfce7' },
  { bg1: '#0d2626', bg2: '#061214', ch1: '#475569', ch2: '#1e2633', ch3: '#0f141c', accent: '#f59e0b', led: '#fbbf24', ledHi: '#fef9c3' },
  { bg1: '#2e1427', bg2: '#120814', ch1: '#f8fafc', ch2: '#cbd5e1', ch3: '#64748b', accent: '#e11d48', led: '#4ade80', ledHi: '#dcfce7' },
  { bg1: '#141838', bg2: '#070917', ch1: '#e2e8f0', ch2: '#94a3b8', ch3: '#475569', accent: '#fbbf24', led: '#67e8f9', ledHi: '#ecfeff' },
  { bg1: '#14241a', bg2: '#08120c', ch1: '#576b56', ch2: '#334233', ch3: '#1a241a', accent: '#facc15', led: '#a3e635', ledHi: '#f7fee7' },
  { bg1: '#161b33', bg2: '#080b18', ch1: '#3b82f6', ch2: '#1d4ed8', ch3: '#1e3a8a', accent: '#f97316', led: '#fde047', ledHi: '#fefce8' },
  { bg1: '#241429', bg2: '#0e0712', ch1: '#363242', ch2: '#1e1b29', ch3: '#0f0d17', accent: '#ec4899', led: '#c084fc', ledHi: '#faf5ff' },
];
const BOT_KINDS = ['visor', 'crt', 'cyclops', 'mecha', 'astro', 'sentinel', 'catbot', 'synth'] as const;
const BOT_FACES = ['twin', 'happy', 'wave', 'slit', 'target'] as const;

function bot(rand: Rand, _name: string, look: Look): Painted {
  const kind = pick(rand, BOT_KINDS);
  const p = pick(rand, BOT_PAINTS);
  const face = pick(rand, BOT_FACES);
  look.chassis = kind;
  look.face = face;

  const s: AvatarShape[] = [backdrop()];
  const gradients: AvatarGradient[] = [
    linear('bg', [[0, p.bg1], [1, p.bg2]], 0, 0, 0.6, 1),
    linear('ch', [[0, p.ch1], [0.58, p.ch2], [1, p.ch3]], 0.1, 0, 0.9, 1),
  ];

  const drawFace = (cx: number, cy: number, w: number) => {
    const hw = w * 0.28;
    if (face === 'twin') {
      s.push(
        rect({ x: f1(cx - hw - 2.8), y: f1(cy - 2.2), width: 5.4, height: 4.5, rx: 2.2, fill: p.led }),
        rect({ x: f1(cx + hw - 2.6), y: f1(cy - 2.2), width: 5.4, height: 4.5, rx: 2.2, fill: p.led }),
        rect({ x: f1(cx - hw - 1.8), y: f1(cy - 1.4), width: 2.2, height: 1.3, rx: 0.6, fill: p.ledHi }),
        rect({ x: f1(cx + hw - 1.6), y: f1(cy - 1.4), width: 2.2, height: 1.3, rx: 0.6, fill: p.ledHi }),
      );
    } else if (face === 'happy') {
      s.push(
        path(`M${f1(cx - hw - 2.4)} ${f1(cy + 1)}Q${f1(cx - hw)} ${f1(cy - 2.6)} ${f1(cx - hw + 2.4)} ${f1(cy + 1)}M${f1(cx + hw - 2.4)} ${f1(cy + 1)}Q${f1(cx + hw)} ${f1(cy - 2.6)} ${f1(cx + hw + 2.4)} ${f1(cy + 1)}`, { stroke: p.led, 'stroke-width': 1.7, fill: 'none', 'stroke-linecap': 'round' }),
      );
    } else if (face === 'wave') {
      const bars = [2.4, 5.2, 7.6, 4.2, 6.4, 3];
      const start = cx - 7.5;
      bars.forEach((h, i) => {
        s.push(rect({ x: f1(start + i * 2.8), y: f1(cy - h / 2), width: 1.7, height: h, rx: 0.8, fill: i % 2 ? p.ledHi : p.led }));
      });
    } else if (face === 'slit') {
      s.push(
        rect({ x: f1(cx - w * 0.42), y: f1(cy - 1.1), width: f1(w * 0.84), height: 2.2, rx: 1.1, fill: p.led }),
        rect({ x: f1(cx - w * 0.2), y: f1(cy - 0.6), width: f1(w * 0.4), height: 1.2, rx: 0.6, fill: p.ledHi }),
      );
    } else {
      s.push(
        circle({ cx, cy, r: 3.6, fill: 'none', stroke: p.led, 'stroke-width': 1.2 }),
        circle({ cx, cy, r: 1.5, fill: p.ledHi }),
        line({ x1: f1(cx - 5.5), y1: cy, x2: f1(cx - 3.6), y2: cy, stroke: p.led, 'stroke-width': 0.9 }),
        line({ x1: f1(cx + 3.6), y1: cy, x2: f1(cx + 5.5), y2: cy, stroke: p.led, 'stroke-width': 0.9 }),
      );
    }
  };

  if (kind === 'visor') {
    s.push(
      pf('M16 104 Q28 78 50 78 Q72 78 84 104 Z', p.ch3),
      rect({ x: 20.2, y: 34.5, width: 7.6, height: 6.8, rx: 1.8, fill: '#1e293b' }),
      rect({ x: 4.8, y: 18.2, width: 4.8, height: 11.5, rx: 2, fill: p.accent }),
      rect({ x: 38.4, y: 18.2, width: 4.8, height: 11.5, rx: 2, fill: shade(p.accent, -0.18) }),
      rect({ x: 6.2, y: 20.6, width: 1.4, height: 6.8, rx: 0.7, fill: '#fff', opacity: 0.45 }),
      rect({ x: 7.7, y: 7.7, width: 32.6, height: 29.8, rx: 13.4, fill: 'url(#ch)' }),
      rect({ x: 10.6, y: 15.8, width: 26.8, height: 13.4, rx: 6.2, fill: '#080c17' }),
    );
    drawFace(24, 22.5, 22);
    s.push(
      pf('M27 35 L42 35 L33 59 L24 59 Z', '#fff', 0.13),
      circle({ cx: 24, cy: 33.1, r: 1.1, fill: p.accent }),
    );
  } else if (kind === 'crt') {
    s.push(
      pf('M20 104 L28 80 H72 L80 104 Z', p.ch3),
      line({ x1: 24, y1: 10.6, x2: 24, y2: 4.4, stroke: p.ch2, 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
      circle({ cx: 24, cy: 3.9, r: 2, fill: p.accent }),
      rect({ x: 6.2, y: 10.1, width: 35.6, height: 29.8, rx: 6.7, fill: 'url(#ch)' }),
      rect({ x: 9.6, y: 13.9, width: 23, height: 21.1, rx: 3.8, fill: '#0c1412' }),
    );
    drawFace(21.1, 24.5, 18);
    s.push(
      pf('M23 32 H38 L28 50 H23 Z', '#fff', 0.09),
      circle({ cx: 37, cy: 17.8, r: 2.2, fill: p.accent }),
      circle({ cx: 37, cy: 24, r: 2.2, fill: '#1e242b' }),
      rect({ x: 35, y: 28.8, width: 3.8, height: 1.1, rx: 0.5, fill: p.ch3 }),
      rect({ x: 35, y: 31.2, width: 3.8, height: 1.1, rx: 0.5, fill: p.ch3 }),
    );
  } else if (kind === 'cyclops') {
    gradients.push(radial('optic', 0.4, 0.4, 0.6, [[0, p.ledHi], [0.45, p.led], [1, shade(p.accent, -0.35)]]));
    s.push(
      pf('M14 104 L28 76 H72 L86 104 Z', p.ch3),
      ps('M24 20 H76 L88 46 L76 78 H24 L12 46 Z', { fill: 'url(#ch)', stroke: p.ch1, 'stroke-width': 0.7, 'stroke-opacity': 0.4 }),
      ps('M24 20 L34 36 H66 L76 20', { fill: 'none', stroke: DARK, 'stroke-width': 1, opacity: 0.5 }),
      circle({ cx: 24, cy: 23.5, r: 9.1, fill: '#090d14', stroke: p.accent, 'stroke-width': 1.25 }),
      circle({ cx: 24, cy: 23.5, r: 6.2, fill: 'url(#optic)' }),
      circle({ cx: 24, cy: 23.5, r: 2.6, fill: '#120c0a' }),
      circle({ cx: 21.1, cy: 20.6, r: 1.5, fill: '#fff', opacity: 0.82 }),
      rect({ x: 16.3, y: 34.1, width: 5.8, height: 1.4, rx: 0.7, fill: p.led }),
      rect({ x: 25.9, y: 34.1, width: 5.8, height: 1.4, rx: 0.7, fill: p.accent }),
    );
  } else if (kind === 'mecha') {
    s.push(
      pf('M12 104 L26 78 H74 L88 104 Z', p.ch3),
      pf('M50 32 L12 14 L18 24 L50 39 L82 24 L88 14 Z', '#fbbf24'),
      pf('M20 46 L26 24 H74 L80 46 L70 80 L50 88 L30 80 Z', 'url(#ch)'),
      rect({ x: 21.1, y: 8.6, width: 5.8, height: 10.6, rx: 1, fill: p.accent }),
      pf('M24 47 H76 L70 59 H30 Z', DARK),
      pf('M29 51 L45 54 L42 57 L30 55 Z', p.led),
      pf('M71 51 L55 54 L58 57 L70 55 Z', p.led),
      pf('M41 77 L50 84 L59 77 Z', p.accent),
    );
  } else if (kind === 'astro') {
    gradients.push(linear('visorG', [[0, p.ledHi], [0.48, p.accent], [1, shade(p.accent, -0.45)]], 0.1, 0.1, 0.9, 0.9));
    s.push(
      detail(circle({ cx: 8.6, cy: 8.6, r: 0.6, fill: '#fff', opacity: 0.75 })),
      detail(circle({ cx: 40.3, cy: 10.6, r: 0.75, fill: '#fff', opacity: 0.8 })),
      pf('M12 104 Q24 76 50 76 Q76 76 88 104 Z', p.ch2),
      rect({ x: 13.4, y: 36.5, width: 21.2, height: 3.8, rx: 1.9, fill: p.ch3 }),
      circle({ cx: 24, cy: 23, r: 16.3, fill: 'url(#ch)' }),
      ellipse({ cx: 24, cy: 23.5, rx: 12.5, ry: 11, fill: 'url(#visorG)' }),
      pf('M31 39 Q40 29 55 31 Q41 37 33 48 Z', '#fff', 0.55),
    );
  } else if (kind === 'sentinel') {
    s.push(
      pf('M14 104 L28 76 H72 L86 104 Z', p.ch3),
      rect({ x: 13.4, y: 6.2, width: 21.2, height: 33.6, rx: 8.4, fill: 'url(#ch)' }),
      rect({ x: 15.8, y: 17.8, width: 16.4, height: 6.4, rx: 3.2, fill: '#080b12' }),
      rect({ x: 18.2, y: 19.8, width: 11.6, height: 2.4, rx: 1.2, fill: p.led }),
      rect({ x: 21.5, y: 20.3, width: 5, height: 1.4, rx: 0.7, fill: p.ledHi }),
      rect({ x: 20.4, y: 29.5, width: 7.2, height: 1.2, rx: 0.6, fill: DARK, opacity: 0.55 }),
      rect({ x: 21.6, y: 32.2, width: 4.8, height: 1.2, rx: 0.6, fill: DARK, opacity: 0.55 }),
      circle({ cx: 24, cy: 11.5, r: 1.4, fill: p.accent }),
    );
  } else if (kind === 'catbot') {
    s.push(
      pf('M16 104 Q28 78 50 78 Q72 78 84 104 Z', p.ch3),
      pf('M16 40 L20 10 L42 26 Z', 'url(#ch)'),
      pf('M84 40 L80 10 L58 26 Z', 'url(#ch)'),
      pf('M21 34 L24 18 L36 27 Z', p.accent),
      pf('M79 34 L76 18 L64 27 Z', p.accent),
      rect({ x: 7.7, y: 10.6, width: 32.6, height: 27.4, rx: 11, fill: 'url(#ch)' }),
      rect({ x: 11, y: 16.4, width: 26, height: 15.4, rx: 6, fill: '#090d16' }),
    );
    drawFace(24, 24, 21);
    s.push(pf('M26 36 H40 L31 64 H25 Z', '#fff', 0.1));
  } else {
    // Synth: modular audio-droid head with equalizer visor + brow bar
    s.push(
      pf('M14 104 L24 80 H76 L86 104 Z', p.ch3),
      rect({ x: 6.8, y: 9.6, width: 34.4, height: 29.8, rx: 6, fill: 'url(#ch)' }),
      rect({ x: 9.6, y: 12.6, width: 28.8, height: 3, rx: 1.5, fill: p.accent }),
      rect({ x: 9.6, y: 18.2, width: 28.8, height: 13.4, rx: 3.4, fill: '#090c14' }),
    );
    drawFace(24, 24.9, 24);
    s.push(
      circle({ cx: 12.2, cy: 35.4, r: 1.3, fill: p.ch3 }),
      circle({ cx: 16.2, cy: 35.4, r: 1.3, fill: p.accent }),
      rect({ x: 26, y: 34.5, width: 12, height: 1.8, rx: 0.9, fill: p.ch3 }),
    );
  }

  return { shapes: s, gradients };
}

// ============================================================================
// 5. LANDSCAPE - Gradient-Layered Atmospheric Vistas (8 scenes x curated moods)
// ============================================================================

const LANDSCAPE_SCENES = ['ukiyoe', 'tokyo', 'firewatch', 'aurora', 'torii', 'canyon', 'lighthouse', 'cloudsea'] as const;

function landscape(rand: Rand, _name: string, look: Look): Painted {
  const scene = pick(rand, LANDSCAPE_SCENES);
  look.scene = scene;

  const s: AvatarShape[] = [backdrop()];
  const gradients: AvatarGradient[] = [];
  const sx = f1(14 + rand() * 20);
  const sy = f1(10 + rand() * 6);

  if (scene === 'ukiyoe') {
    const c = pick(rand, [
      ['#f4e6cf', '#e3c59e', '#d63b2f', '#1d3557', '#457b9d', '#10223b', '#faf6ef'],
      ['#151c33', '#2e3f66', '#fbbf24', '#0f172a', '#263a5c', '#080e1c', '#f8fafc'],
      ['#fce7e2', '#f2b8b5', '#e11d48', '#2c365e', '#586994', '#181e38', '#fffaf7'],
      ['#e8f0e8', '#c1d6cc', '#e05a3a', '#16423c', '#357369', '#0b2622', '#f7faf7'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [1, c[1]]]),
      linear('fj', [[0, c[3]], [1, c[4]]]),
    );
    s.push(
      circle({ cx: 33.6, cy: 13.4, r: 7.7, fill: c[2] }),
      pf('M14 72 Q42 54 52 34 L60 34 Q70 54 98 72 Z', 'url(#fj)'),
      pf('M47 43 L52 34 H60 L65 43 L60 40 L56 44 L52 40 Z', c[6]),
      pf('M-4 64 Q18 36 40 44 Q28 52 36 60 Q58 76 104 64 V104 H-4 Z', c[3]),
      pf('M-4 76 Q28 60 56 76 T104 72 V104 H-4 Z', c[5]),
      ps('M12 52 Q24 38 40 44 Q30 47 26 53', { stroke: c[6], 'stroke-width': 1.55, fill: 'none', 'stroke-linecap': 'round' }),
      circle({ cx: 21.1, cy: 22.1, r: 1, fill: c[6] }),
      circle({ cx: 23, cy: 24.5, r: 0.7, fill: c[6] }),
    );
  } else if (scene === 'tokyo') {
    const c = pick(rand, [
      ['#0b0820', '#28144a', '#801f5c', '#ff6b9d', '#ffd6e8', '#38bdf8', '#ff2e97'],
      ['#0c1224', '#1f2b4d', '#6e3438', '#fb923c', '#ffedd5', '#fbbf24', '#38bdf8'],
      ['#061414', '#103036', '#1e5c55', '#34d399', '#d1fae5', '#2dd4bf', '#a3e635'],
      ['#17091f', '#421238', '#991b42', '#fb7185', '#ffe4e6', '#c084fc', '#facc15'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [0.55, c[1]], [1, c[2]]]),
      radial('mn', 0.5, 0.5, 0.5, [[0, c[3], 0.85], [1, c[3], 0]]),
    );
    s.push(
      circle({ cx: sx, cy: 14.4, r: 13.4, fill: 'url(#mn)' }),
      circle({ cx: sx, cy: 14.4, r: 5.8, fill: c[4] }),
      pf('M0 68 V38 H12 V68 M14 68 V24 H28 V68 M32 68 V34 H46 V68 M54 68 V18 H68 V68 M72 68 V30 H86 V68 M88 68 V42 H100 V68', '#110b24'),
      rect({ x: 8.2, y: 13.9, width: 1.5, height: 1, fill: c[5] }),
      rect({ x: 10.6, y: 13.9, width: 1.5, height: 1, fill: c[5] }),
      rect({ x: 8.2, y: 16.8, width: 3.8, height: 1, fill: c[5] }),
      rect({ x: 27.4, y: 11.5, width: 3.8, height: 1, fill: c[5] }),
      rect({ x: 27.4, y: 15.4, width: 2, height: 1, fill: c[5] }),
      rect({ x: 16.8, y: 19.2, width: 3.8, height: 1.1, fill: c[6] }),
      rect({ x: 36, y: 17.3, width: 3.8, height: 1.1, fill: c[6] }),
      rect({ x: 27.4, y: 20.2, width: 3.8, height: 1.1, fill: c[6] }),
      rect({ x: 0, y: 32.6, width: 48, height: 15.4, fill: '#080614' }),
      rect({ x: 8.6, y: 34.6, width: 3.4, height: 1.1, rx: 0.5, fill: c[5], opacity: 0.72 }),
      rect({ x: 17.3, y: 36.5, width: 3.8, height: 1, rx: 0.5, fill: c[6], opacity: 0.72 }),
      rect({ x: 26.9, y: 34.6, width: 4.3, height: 1.2, rx: 0.5, fill: c[6], opacity: 0.82 }),
      rect({ x: 27.8, y: 38.4, width: 2.9, height: 1, rx: 0.5, fill: c[5], opacity: 0.55 }),
      rect({ x: 35.5, y: 36, width: 3.4, height: 1, rx: 0.5, fill: c[4], opacity: 0.65 }),
    );
  } else if (scene === 'firewatch') {
    const c = pick(rand, [
      ['#2b123b', '#a8324e', '#fc9d58', '#7a294d', '#d4635c', '#45193d', '#7a2c4a', '#180a21', '#fff7d6'],
      ['#1a264d', '#9e5270', '#fbd1a2', '#6b456b', '#b87685', '#3c254a', '#6e4268', '#171026', '#fff8e0'],
      ['#132a45', '#3e749c', '#cde6f5', '#335d7a', '#7aa9c4', '#1d3c54', '#3f6d8a', '#0c1d2b', '#ffffff'],
      ['#1b1038', '#73296e', '#f26a6a', '#521e5e', '#a84770', '#2d1242', '#5c2559', '#130821', '#ffe8b8'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [0.52, c[1]], [1, c[2]]]),
      linear('m1', [[0, c[3]], [1, c[4]]]),
      linear('m2', [[0, c[5]], [1, c[6]]]),
      radial('sg', 0.5, 0.5, 0.5, [[0, c[8], 0.9], [1, c[2], 0]]),
    );
    s.push(
      circle({ cx: sx, cy: sy, r: 14.4, fill: 'url(#sg)' }),
      circle({ cx: sx, cy: sy, r: 5, fill: c[8] }),
      pf('M-4 66 L22 32 L46 54 L72 24 L104 60 V104 H-4 Z', 'url(#m1)'),
      pf('M72 24 L82 43 L73 41 L69 50 L63 43 Z', '#fff3d6', 0.3),
      pf('M-4 76 L28 50 L56 70 L86 46 L104 66 V104 H-4 Z', 'url(#m2)'),
      pf('M-4 85 Q30 78 66 85 T104 82 V104 H-4 Z', c[7]),
      pf('M12 85 L17 62 L22 85 Z M24 86 L28 68 L32 86 Z M78 85 L83 60 L88 85 Z', c[7]),
      rect({ x: 31.2, y: 36, width: 3.4, height: 3.4, fill: c[7] }),
      rect({ x: 32.2, y: 37, width: 1.4, height: 1.3, fill: '#fde047' }),
    );
  } else if (scene === 'aurora') {
    const c = pick(rand, [
      ['#050b1a', '#132d4f', '#34d399', '#8b5cf6', '#1e4063', '#091829', '#030a14'],
      ['#08071a', '#1a1545', '#38bdf8', '#ec4899', '#252659', '#0e102e', '#060717'],
      ['#061412', '#103630', '#a3e635', '#14b8a6', '#1c4a42', '#09211d', '#04100e'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [1, c[1]]]),
      linear('au', [[0, c[2], 0], [0.42, c[2], 0.9], [0.8, c[3], 0.75], [1, c[3], 0]], 0, 0, 1, 0.4),
      linear('pk', [[0, c[4]], [1, c[5]]]),
    );
    for (let i = 0; i < 14; i++) {
      s.push(detail(circle({ cx: f1(2 + rand() * 44), cy: f1(2 + rand() * 18), r: f2(0.24 + rand() * 0.36), fill: '#fff', opacity: f2(0.45 + rand() * 0.5) })));
    }
    s.push(
      pf('M-6 40 Q24 8 54 28 T106 14 L106 34 Q74 48 48 38 T-6 52 Z', 'url(#au)'),
      detail(ps('M-4 46 Q32 24 68 36 T104 26', { stroke: '#d1fae5', 'stroke-width': 0.9, fill: 'none', opacity: 0.55 })),
      path(`M${f1(sx + 1.4)} ${f1(sy - 3.1)}A3.4 3.4 0 1 0 ${f1(sx + 2.4)} ${f1(sy + 2.4)}A2.75 2.75 0 1 1 ${f1(sx + 1.4)} ${f1(sy - 3.1)}z`, { fill: '#f8fafc' }),
      pf('M-4 68 L26 38 L50 60 L78 32 L104 62 V104 H-4 Z', 'url(#pk)'),
      rect({ x: 0, y: 33.6, width: 48, height: 14.4, fill: c[5] }),
      ellipse({ cx: 25, cy: 38, rx: 14.4, ry: 2.2, fill: c[2], opacity: 0.32 }),
      pf('M-2 88 Q28 80 62 89 T102 85 V104 H-2 Z', c[6]),
    );
  } else if (scene === 'torii') {
    const c = pick(rand, [
      ['#201136', '#7c284f', '#f59e6c', '#ffe6b3', '#291233', '#170921'],
      ['#1a0912', '#7f1d2c', '#ef4444', '#fecaca', '#240b14', '#12050a'],
      ['#0e1b33', '#2c4c7c', '#93c5fd', '#f0f9ff', '#10203b', '#081121'],
      ['#241911', '#9a5425', '#fcd34d', '#fef9c3', '#2e1c11', '#170d08'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [0.55, c[1]], [1, c[2]]]),
      radial('sn', 0.5, 0.5, 0.5, [[0, c[3]], [1, c[2], 0]]),
    );
    s.push(
      circle({ cx: 24, cy: 23, r: 16.3, fill: 'url(#sn)' }),
      circle({ cx: 24, cy: 23, r: 9.1, fill: c[3] }),
      rect({ x: 0, y: 32.6, width: 48, height: 15.4, fill: c[4] }),
      rect({ x: 16.3, y: 34.6, width: 15.4, height: 1.15, rx: 0.5, fill: c[3], opacity: 0.65 }),
      rect({ x: 19.2, y: 37.4, width: 9.6, height: 0.9, rx: 0.45, fill: c[3], opacity: 0.45 }),
      pf('M22 44 Q50 49 78 44 L75 49 Q50 52 25 49 Z', c[5]),
      rect({ x: 14.4, y: 25.9, width: 19.2, height: 1.75, fill: c[5] }),
      rect({ x: 16.8, y: 23, width: 2.3, height: 16.3, fill: c[5] }),
      rect({ x: 28.9, y: 23, width: 2.3, height: 16.3, fill: c[5] }),
      rect({ x: 23, y: 23.5, width: 2, height: 2.9, fill: c[5] }),
      rect({ x: 16.8, y: 39.8, width: 2.3, height: 6.7, fill: c[5], opacity: 0.38 }),
      rect({ x: 28.9, y: 39.8, width: 2.3, height: 6.7, fill: c[5], opacity: 0.38 }),
    );
  } else if (scene === 'canyon') {
    const c = pick(rand, [
      ['#36142e', '#bd4646', '#f7be74', '#9e3840', '#d97a54', '#5c1f2e', '#260d18', '#fff2c2'],
      ['#0c132b', '#273059', '#6e5c82', '#3d3c66', '#5e5682', '#232445', '#111226', '#f1f5f9'],
      ['#2b1e12', '#b5652a', '#fde08d', '#994c1f', '#d9934c', '#5e2c14', '#261108', '#fff8d6'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [0.55, c[1]], [1, c[2]]]),
      linear('m1', [[0, c[3]], [1, c[4]]]),
      radial('sg', 0.5, 0.5, 0.5, [[0, c[7], 0.85], [1, c[2], 0]]),
    );
    s.push(
      circle({ cx: sx, cy: sy, r: 13.5, fill: 'url(#sg)' }),
      circle({ cx: sx, cy: sy, r: 5.2, fill: c[7] }),
      pf('M-4 64 L10 64 L16 40 L40 40 L47 64 L104 64 V104 H-4 Z', 'url(#m1)'),
      pf('M31 40 L40 40 L47 64 L35 64 Z', '#000', 0.2),
      pf('M-4 74 L54 74 L62 50 L86 50 L93 74 L104 74 V104 H-4 Z', c[5]),
      pf('M-4 85 Q30 78 65 86 T104 82 V104 H-4 Z', c[6]),
      ps('M22 92 V67 M22 79 H16 V72 M22 76 H28 V70', { stroke: c[6], 'stroke-width': 1.75, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    );
  } else if (scene === 'lighthouse') {
    const c = pick(rand, [
      ['#152a3d', '#3a6680', '#e8c49e', '#2b4c63', '#152d40', '#0a1824', '#fff7d6'],
      ['#0d1429', '#24355c', '#6a7ba6', '#1c2b4a', '#101a33', '#070c1a', '#e0f2fe'],
      ['#2b1633', '#8c3b5c', '#f5a97f', '#542647', '#2b142e', '#140917', '#ffe8c2'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [0.55, c[1]], [1, c[2]]]),
      radial('sg', 0.5, 0.5, 0.5, [[0, c[6], 0.85], [1, c[2], 0]]),
      linear('bm', [[0, '#fff8c4', 0.9], [1, '#fff8c4', 0]], 1, 0.5, 0, 0.5),
    );
    s.push(
      circle({ cx: 16, cy: sy, r: 12.5, fill: 'url(#sg)' }),
      circle({ cx: 16, cy: sy, r: 4.6, fill: c[6] }),
      pf('M-4 60 Q25 50 56 59 T104 54 V104 H-4 Z', c[3]),
      rect({ x: 0, y: 29.3, width: 48, height: 18.7, fill: c[4] }),
      rect({ x: 10.6, y: 31, width: 10.8, height: 1.1, rx: 0.5, fill: c[6], opacity: 0.65 }),
      rect({ x: 12.6, y: 33.4, width: 6.8, height: 0.9, rx: 0.45, fill: c[6], opacity: 0.42 }),
      pf('M56 104 L64 70 L82 64 L104 68 V104 Z', c[5]),
      pf('M74 66 L76 42 L82 42 L84 66 Z', '#e2e8f0'),
      rect({ x: 36.2, y: 23, width: 3.4, height: 1.9, fill: '#e11d48' }),
      rect({ x: 36, y: 26.9, width: 3.8, height: 1.9, fill: '#e11d48' }),
      pf('M74 42 L79 36 L84 42 Z', '#1e293b'),
      pf('M77 40 L2 28 L2 48 Z', 'url(#bm)', 0.58),
      circle({ cx: 37.9, cy: 19.2, r: 1.1, fill: '#fff9c4' }),
    );
  } else {
    // Cloud Sea: dramatic mountain summits piercing above glowing layered clouds
    const c = pick(rand, [
      ['#1a183b', '#523b7a', '#f7b299', '#312554', '#181130', '#fff0e3', '#fde6c2'],
      ['#0c1d36', '#28527a', '#a8dadc', '#1d3c5c', '#0e2036', '#f0f9ff', '#ffffff'],
      ['#291524', '#85314d', '#f5a87a', '#4d1e38', '#210c1b', '#ffede0', '#fff3c4'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [0.55, c[1]], [1, c[2]]]),
      linear('cl', [[0, c[5], 0.92], [1, c[2], 0.35]]),
    );
    s.push(
      circle({ cx: sx, cy: sy, r: 5.5, fill: c[6] }),
      pf('M-4 64 L26 26 L54 56 L80 22 L104 54 V104 H-4 Z', c[3]),
      pf('M80 22 L90 40 L81 38 L77 46 L72 39 Z', '#fff', 0.25),
      // Luminous layered sea of clouds
      pf('M-6 70 Q14 54 32 64 Q48 52 68 64 Q86 54 106 66 V104 H-6 Z', 'url(#cl)'),
      pf('M-6 82 Q22 68 48 78 Q74 66 106 80 V104 H-6 Z', c[5], 0.72),
      pf('M-4 90 L22 72 L46 92 L78 76 L104 94 V104 H-4 Z', c[4]),
    );
  }

  return { shapes: s, gradients };
}

// ============================================================================
// 6. ORBIT - Cosmic Cinema (Black Hole, Earthrise, Sweeping Rings, Eclipse, Binary, Pulsar)
// ============================================================================

const ORBIT_SCENES = ['blackhole', 'earthrise', 'sweeping', 'eclipse', 'binary', 'pulsar'] as const;

function orbit(rand: Rand, _name: string, look: Look): Painted {
  const scene = pick(rand, ORBIT_SCENES);
  look.scene = scene;

  const s: AvatarShape[] = [backdrop()];
  const gradients: AvatarGradient[] = [];
  const clips: AvatarClip[] = [];

  // Starfield (small dust stars drop cleanly at 16px)
  const addStars = (count: number) => {
    for (let i = 0; i < count; i++) {
      s.push(detail(circle({ cx: f1(2 + rand() * 44), cy: f1(2 + rand() * 44), r: f2(0.22 + rand() * 0.38), fill: '#fff', opacity: f2(0.35 + rand() * 0.6) })));
    }
  };

  if (scene === 'blackhole') {
    const c = pick(rand, [
      ['#241329', '#06070f', '#ff9e3d', '#d94626', '#fb923c', '#fff7d6'],
      ['#0c1a36', '#040712', '#38bdf8', '#2563eb', '#60a5fa', '#e0f7ff'],
      ['#2e0d1d', '#08040a', '#fb7185', '#be123c', '#f43f5e', '#ffe4e6'],
      ['#1e1038', '#060412', '#c084fc', '#7e22ce', '#a855f7', '#f5e8ff'],
    ] as const);
    const tilt = f1(-24 + rand() * 48);
    const tf = rotate(tilt, 24, 24);
    gradients.push(
      radial('bg', 0.5, 0.5, 0.72, [[0, c[0]], [1, c[1]]]),
      radial('gl', 0.5, 0.5, 0.5, [[0.4, c[2], 0.95], [0.72, c[3], 0.38], [1, c[3], 0]]),
      linear('dk', [[0, c[3], 0], [0.28, c[4]], [0.5, c[5]], [0.72, c[4]], [1, c[3], 0]], 0, 0, 1, 0),
    );
    addStars(14);
    s.push(
      circle({ cx: 24, cy: 24, r: 21.1, fill: 'url(#gl)' }),
      ps('M28 50 A22 20 0 0 1 72 50', { fill: 'none', stroke: c[2], 'stroke-width': 2.4, opacity: 0.88, transform: tf }),
      ps('M30 50 A20 14 0 0 0 70 50', { fill: 'none', stroke: c[3], 'stroke-width': 1.5, opacity: 0.72, transform: tf }),
      ps('M2 50 A48 7.5 0 0 1 98 50', { fill: 'none', stroke: 'url(#dk)', 'stroke-width': 2, opacity: 0.7, transform: tf }),
      circle({ cx: 24, cy: 24, r: 8.1, fill: '#030308' }),
      circle({ cx: 24, cy: 24, r: 8.2, fill: 'none', stroke: c[5], 'stroke-width': 0.65, opacity: 0.92 }),
      ps('M2 50 A48 6 0 0 0 98 50', { fill: 'none', stroke: 'url(#dk)', 'stroke-width': 2.5, transform: tf }),
      ps('M8 50 A42 3.2 0 0 0 92 50', { fill: 'none', stroke: c[5], 'stroke-width': 0.7, opacity: 0.9, transform: tf }),
    );
  } else if (scene === 'earthrise') {
    const c = pick(rand, [
      ['#040814', '#0c1b36', '#38bdf8', '#7dd3fc', '#bae6fd', '#071326'],
      ['#140b06', '#2b160c', '#fb923c', '#fdba74', '#ffedd5', '#1c0e08'],
      ['#041410', '#0a2b22', '#34d399', '#6ee7b7', '#d1fae5', '#061a14'],
      ['#0f081c', '#21113b', '#c084fc', '#d8b4fe', '#f3e8ff', '#120821'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [1, c[1]]], 0, 0, 1, 1),
      radial('at', 0.72, 0.85, 0.72, [[0.72, c[2], 0], [0.86, c[2], 0.9], [1, c[2], 0]]),
      radial('fl', 0.5, 0.5, 0.5, [[0, '#ffffff'], [0.3, c[4], 0.85], [1, c[2], 0]]),
    );
    addStars(16);
    s.push(
      circle({ cx: 34.6, cy: 41.3, r: 30.7, fill: 'url(#at)' }),
      circle({ cx: 34.6, cy: 41.3, r: 26.9, fill: c[5], stroke: c[3], 'stroke-width': 0.9 }),
      circle({ cx: 17.8, cy: 20.2, r: 11.5, fill: 'url(#fl)' }),
      line({ x1: 4.8, y1: 20.2, x2: 30.7, y2: 20.2, stroke: c[4], 'stroke-width': 0.7, opacity: 0.85 }),
      circle({ cx: 17.8, cy: 20.2, r: 2.1, fill: '#ffffff' }),
    );
  } else if (scene === 'sweeping') {
    const c = pick(rand, [
      ['#0b0821', '#221242', '#ffd166', '#e06d38', '#4f1529', '#ffe5b4'],
      ['#071826', '#102e42', '#a5f3fc', '#0284c7', '#0c2240', '#cffafe'],
      ['#170924', '#311447', '#e9d5ff', '#9333ea', '#3b0764', '#f3e8ff'],
      ['#081c18', '#12382e', '#a7f3d0', '#059669', '#064e3b', '#d1fae5'],
      ['#1f0a12', '#3d1422', '#fda4af', '#e11d48', '#4c0519', '#ffe4e6'],
    ] as const);
    const tilt = f1(-30 + rand() * 60);
    const tf = rotate(tilt, 24, 25);
    gradients.push(
      linear('bg', [[0, c[0]], [1, c[1]]], 0, 0, 1, 1),
      radial('planet', 0.3, 0.28, 0.76, [[0, c[2]], [0.5, c[3]], [1, c[4]]]),
      radial('rim', 0.5, 0.5, 0.5, [[0.75, c[2], 0], [1, c[2], 0.55]]),
    );
    clips.push({ id: 'pclip', shape: circle({ cx: 24, cy: 25, r: 13.4 }) });
    addStars(18);
    s.push(
      ps('M-8 52 A58 14 0 0 1 108 52', { fill: 'none', stroke: c[5], 'stroke-width': 3.1, opacity: 0.55, transform: tf }),
      circle({ cx: 24, cy: 25, r: 13.4, fill: 'url(#planet)' }),
      rect({ x: 7, y: 17.5, width: 34, height: 2.4, fill: '#fff', opacity: 0.16, 'clip-path': 'url(#pclip)', transform: tf }),
      rect({ x: 7, y: 21.8, width: 34, height: 1.9, fill: c[4], opacity: 0.28, 'clip-path': 'url(#pclip)', transform: tf }),
      ps('M-8 56 A58 14 0 0 0 108 56', { fill: 'none', stroke: '#000', 'stroke-width': 2.8, opacity: 0.32, 'clip-path': 'url(#pclip)', transform: tf }),
      circle({ cx: 24, cy: 25, r: 13.4, fill: 'url(#rim)' }),
      ps('M-8 52 A58 14 0 0 0 108 52', { fill: 'none', stroke: c[5], 'stroke-width': 3.3, opacity: 0.92, transform: tf }),
      ps('M2 52 A48 11 0 0 0 98 52', { fill: 'none', stroke: '#fff', 'stroke-width': 0.8, opacity: 0.72, transform: tf }),
    );
  } else if (scene === 'eclipse') {
    const c = pick(rand, [
      ['#1b1438', '#05060f', '#fff7d6', '#f59e0b', '#a855f7'],
      ['#0c1c36', '#040812', '#e0f7ff', '#38bdf8', '#6366f1'],
      ['#290d16', '#0a0407', '#ffe4e6', '#ef4444', '#f97316'],
      ['#142429', '#050c0f', '#ecfdf5', '#34d399', '#06b6d4'],
    ] as const);
    gradients.push(
      radial('bg', 0.5, 0.5, 0.7, [[0, c[0]], [1, c[1]]]),
      radial('co', 0.5, 0.5, 0.5, [[0.46, c[2], 0.95], [0.68, c[3], 0.55], [1, c[4], 0]]),
    );
    addStars(14);
    const fx = rand() < 0.5 ? 16.3 : 31.7;
    const fy = rand() < 0.5 ? 16.8 : 31.2;
    s.push(
      circle({ cx: 24, cy: 24, r: 21.1, fill: 'url(#co)' }),
      ps('M4 50 L96 50 M50 12 L50 88', { stroke: c[2], 'stroke-width': 0.6, opacity: 0.5 }),
      circle({ cx: 24, cy: 24, r: 10.6, fill: '#05060d' }),
      circle({ cx: 24, cy: 24, r: 10.8, fill: 'none', stroke: c[2], 'stroke-width': 0.8 }),
      circle({ cx: fx, cy: fy, r: 2.3, fill: '#ffffff' }),
      line({ x1: f1(fx - 6.5), y1: fy, x2: f1(fx + 6.5), y2: fy, stroke: '#ffffff', 'stroke-width': 0.85 }),
      line({ x1: fx, y1: f1(fy - 6.5), x2: fx, y2: f1(fy + 6.5), stroke: '#ffffff', 'stroke-width': 0.85 }),
    );
  } else if (scene === 'binary') {
    const c = pick(rand, [
      ['#071926', '#102f3d', '#a5f3fc', '#0284c7', '#0c2240', '#fde68a', '#f97316'],
      ['#1a0d29', '#2e1647', '#f0abfc', '#9333ea', '#3b0764', '#67e8f9', '#0284c7'],
      ['#1c0d14', '#381524', '#fed7aa', '#ea580c', '#5c1414', '#93c5fd', '#2563eb'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [1, c[1]]], 0, 0, 1, 1),
      radial('p1', 0.3, 0.28, 0.78, [[0, c[2]], [0.52, c[3]], [1, c[4]]]),
      radial('p2', 0.35, 0.3, 0.75, [[0, c[5]], [1, c[6]]]),
    );
    addStars(16);
    s.push(
      pf('M18 14 Q18 18 22 18 Q18 18 18 22 Q18 18 14 18 Q18 18 18 14 Z', '#fff'),
      ellipse({ cx: 24, cy: 25, rx: 21, ry: 7.8, fill: 'none', stroke: c[2], 'stroke-width': 0.7, opacity: 0.45, transform: rotate(22, 24, 25) }),
      circle({ cx: 21.5, cy: 26, r: 12.2, fill: 'url(#p1)' }),
      circle({ cx: 36.5, cy: 15.5, r: 4.4, fill: 'url(#p2)' }),
      circle({ cx: 11, cy: 36.5, r: 2.1, fill: '#e2e8f0' }),
    );
  } else {
    // Pulsar: relativistic twin light jets slicing through deep nebula
    const c = pick(rand, [
      ['#070a1c', '#1c123d', '#38bdf8', '#a855f7', '#e0f7ff'],
      ['#17081a', '#381236', '#f472b6', '#f59e0b', '#fff0f6'],
      ['#061a19', '#103634', '#2dd4bf', '#3b82f6', '#ecfeff'],
    ] as const);
    const tilt = f1(-35 + rand() * 70);
    const tf = rotate(tilt, 24, 24);
    gradients.push(
      linear('bg', [[0, c[0]], [1, c[1]]], 0, 0, 1, 1),
      radial('neb', 0.5, 0.5, 0.55, [[0, c[2], 0.85], [0.55, c[3], 0.35], [1, c[3], 0]]),
      linear('jet', [[0, c[4], 0], [0.5, c[4], 0.92], [1, c[4], 0]], 0, 0, 0, 1),
    );
    addStars(18);
    s.push(
      circle({ cx: 24, cy: 24, r: 22, fill: 'url(#neb)' }),
      pf('M45 -4 L55 -4 L51 50 L55 104 L45 104 L49 50 Z', 'url(#jet)', 0.78),
      ellipse({ cx: 24, cy: 24, rx: 16, ry: 4.5, fill: 'none', stroke: c[2], 'stroke-width': 1.2, opacity: 0.72, transform: tf }),
      circle({ cx: 24, cy: 24, r: 4.5, fill: c[4] }),
      circle({ cx: 24, cy: 24, r: 2.5, fill: '#ffffff' }),
    );
  }

  return { shapes: s, gradients, ...(clips.length ? { clips } : {}) };
}

// ============================================================================
// ============================================================================
// 7. PRISM - 3D Refractive Crystals, Liquid Aurora Silk & Glass Orbs
// ============================================================================

const PRISM_KINDS = ['crystal', 'silk', 'glassOrb', 'rings', 'pyramid', 'shards', 'halo', 'gem'] as const;
const PRISM_PALETTES: readonly (readonly [string, string, string, string, string, string])[] = [
  ['#1e1b4b', '#070812', '#e0f7ff', '#38bdf8', '#a855f7', '#f472b6'],
  ['#2b1024', '#0a060e', '#fef08a', '#fb7185', '#f43f5e', '#a855f7'],
  ['#072420', '#040d0c', '#ecfdf5', '#34d399', '#06b6d4', '#1d4ed8'],
  ['#141538', '#060714', '#e0e7ff', '#60a5fa', '#c026d3', '#fb7185'],
  ['#26140c', '#0d0705', '#fef3c7', '#fb923c', '#ef4444', '#be185d'],
  ['#0b1d33', '#040914', '#f0f9ff', '#7dd3fc', '#6366f1', '#1e1b4b'],
  ['#0c2419', '#050d0a', '#f7fee7', '#a3e635', '#10b981', '#0f766e'],
  ['#221138', '#090514', '#faf5ff', '#d8b4fe', '#ec4899', '#38bdf8'],
];

function prism(rand: Rand, _name: string, look: Look): Painted {
  const kind = pick(rand, PRISM_KINDS);
  const [bg1, bg2, hi, c1, c2, c3] = pick(rand, PRISM_PALETTES);
  look.form = kind;

  const s: AvatarShape[] = [backdrop()];
  const gradients: AvatarGradient[] = [
    radial('bg', 0.5, 0.5, 0.72, [[0, bg1], [1, bg2]]),
  ];

  if (kind === 'crystal') {
    gradients.push(
      radial('gl', 0.5, 0.5, 0.5, [[0, c1, 0.55], [1, c2, 0]]),
      linear('f1', [[0, hi], [1, c1]], 0, 0, 1, 1),
      linear('f2', [[0, c1], [1, c2]], 0, 0, 1, 1),
      linear('f3', [[0, c2], [1, bg1]], 0, 0, 0, 1),
      linear('f4', [[0, c3], [1, bg1]], 0, 0, 1, 1),
    );
    s.push(
      circle({ cx: 24, cy: 24, r: 22, fill: 'url(#gl)' }),
      pf('M50 50 L100 22 L100 34 Z', c1, 0.24),
      pf('M50 50 L100 36 L100 48 Z', c2, 0.24),
      pf('M50 50 L100 50 L100 62 Z', c3, 0.24),
      pf('M50 10 L18 50 L50 56 Z', 'url(#f1)'),
      pf('M50 10 L82 50 L50 56 Z', 'url(#f2)'),
      pf('M18 50 L50 90 L50 56 Z', 'url(#f3)'),
      pf('M82 50 L50 90 L50 56 Z', 'url(#f4)'),
      ps('M50 10 V90 M18 50 L50 56 L82 50', { stroke: '#ffffff', 'stroke-width': 0.6, opacity: 0.72, fill: 'none' }),
      ps('M50 10 L18 50 L50 90 L82 50 Z', { stroke: hi, 'stroke-width': 0.5, opacity: 0.5, fill: 'none' }),
    );
  } else if (kind === 'silk') {
    gradients.push(
      linear('r1', [[0, c3], [0.5, c2], [1, c1]], 0, 0, 1, 1),
      linear('r2', [[0, hi], [0.5, c3], [1, c2]], 1, 0, 0, 1),
    );
    s.push(
      pf('M-10 72 C18 14 54 14 110 64 L110 92 C60 44 26 48 -10 98 Z', 'url(#r1)', 0.9),
      pf('M-10 38 C28 84 66 78 110 22 L110 48 C68 102 26 106 -10 62 Z', 'url(#r2)', 0.8),
      ps('M-10 72 C18 14 54 14 110 64', { stroke: '#ffffff', 'stroke-width': 0.85, fill: 'none', opacity: 0.68 }),
      ps('M-10 38 C28 84 66 78 110 22', { stroke: hi, 'stroke-width': 0.65, fill: 'none', opacity: 0.55 }),
    );
  } else if (kind === 'glassOrb') {
    gradients.push(
      radial('au', 0.65, 0.65, 0.58, [[0, c1, 0.9], [0.55, c2, 0.45], [1, c2, 0]]),
      radial('sp', 0.32, 0.28, 0.72, [[0, '#ffffff', 0.78], [0.35, c1, 0.38], [0.78, bg1, 0.78], [1, c1, 0.9]]),
    );
    s.push(
      circle({ cx: 29.8, cy: 28.8, r: 21.1, fill: 'url(#au)' }),
      circle({ cx: 24, cy: 24, r: 15.4, fill: 'url(#sp)', stroke: hi, 'stroke-width': 0.6 }),
      pf('M27 40 A26 26 0 0 1 58 24 A22 22 0 0 0 27 40 Z', '#ffffff', 0.72),
      ellipse({ cx: 29.8, cy: 32.6, rx: 5.8, ry: 2.9, transform: rotate(-32, 29.8, 32.6), fill: c1, opacity: 0.48 }),
    );
  } else if (kind === 'rings') {
    gradients.push(
      linear('rg1', [[0, hi], [0.5, c3], [1, c2]], 0, 0, 1, 1),
      linear('rg2', [[0, c1], [0.5, c2], [1, c3]], 1, 0, 0, 1),
    );
    s.push(
      circle({ cx: 20.2, cy: 22.1, r: 11.5, fill: 'none', stroke: 'url(#rg1)', 'stroke-width': 4.8 }),
      circle({ cx: 28.8, cy: 26.9, r: 11.5, fill: 'none', stroke: 'url(#rg2)', 'stroke-width': 4.8, opacity: 0.92 }),
      circle({ cx: 20.2, cy: 22.1, r: 11.5, fill: 'none', stroke: '#fff', 'stroke-width': 0.6, opacity: 0.45 }),
      circle({ cx: 28.8, cy: 26.9, r: 11.5, fill: 'none', stroke: '#fff', 'stroke-width': 0.6, opacity: 0.45 }),
    );
  } else if (kind === 'pyramid') {
    gradients.push(
      linear('l', [[0, hi], [1, c1]], 0, 0, 1, 1),
      linear('r', [[0, c1], [1, bg1]], 0, 0, 1, 1),
      radial('gl', 0.5, 0.44, 0.48, [[0, c1, 0.48], [1, c1, 0]]),
    );
    s.push(
      circle({ cx: 24, cy: 21.1, r: 18, fill: 'url(#gl)' }),
      pf('M50 14 L14 82 L50 72 Z', 'url(#l)'),
      pf('M50 14 L86 82 L50 72 Z', 'url(#r)'),
      pf('M14 82 L50 72 L86 82 L50 89 Z', bg2),
      ps('M50 14 V72', { stroke: hi, 'stroke-width': 0.7, opacity: 0.85 }),
    );
  } else if (kind === 'shards') {
    gradients.push(
      linear('s1', [[0, hi], [1, c1]], 0, 0, 1, 1),
      linear('s2', [[0, c1], [1, c2]], 0, 0, 1, 1),
      linear('s3', [[0, c3], [1, c2]], 0, 0, 1, 1),
    );
    s.push(
      pf('M14 78 L38 14 L54 22 L30 86 Z', 'url(#s1)', 0.92),
      pf('M36 86 L62 12 L78 20 L52 90 Z', 'url(#s2)', 0.85),
      pf('M56 80 L78 26 L90 34 L68 86 Z', 'url(#s3)', 0.8),
      ps('M38 14 L14 78 M62 12 L36 86', { stroke: '#fff', 'stroke-width': 0.6, opacity: 0.65 }),
    );
  } else if (kind === 'halo') {
    gradients.push(
      radial('gl', 0.5, 0.5, 0.5, [[0, hi, 0.9], [0.4, c1, 0.55], [0.75, c2, 0.25], [1, c2, 0]]),
    );
    s.push(
      circle({ cx: 24, cy: 24, r: 22, fill: 'url(#gl)' }),
      circle({ cx: 24, cy: 24, r: 17.5, fill: 'none', stroke: c2, 'stroke-width': 2.2, opacity: 0.55 }),
      circle({ cx: 24, cy: 24, r: 12.2, fill: 'none', stroke: c1, 'stroke-width': 2.6, opacity: 0.82 }),
      circle({ cx: 24, cy: 24, r: 7, fill: 'none', stroke: hi, 'stroke-width': 1.8, opacity: 0.95 }),
      circle({ cx: 24, cy: 24, r: 3.2, fill: '#ffffff' }),
    );
  } else {
    // Brilliant-cut hexagonal gemstone
    gradients.push(
      linear('g1', [[0, hi], [1, c1]], 0, 0, 1, 1),
      linear('g2', [[0, c1], [1, c2]], 0, 0, 1, 1),
      linear('g3', [[0, c2], [1, c3]], 0, 0, 1, 1),
    );
    s.push(
      pf('M50 10 L84 30 L84 70 L50 90 L16 70 L16 30 Z', 'url(#g2)'),
      pf('M50 10 L16 30 L34 38 L50 28 Z', 'url(#g1)'),
      pf('M50 10 L84 30 L66 38 L50 28 Z', c1),
      pf('M16 30 L34 38 L34 62 L16 70 Z', 'url(#g3)'),
      pf('M84 30 L66 38 L66 62 L84 70 Z', bg1, 0.45),
      pf('M50 28 L66 38 L66 62 L50 72 L34 62 L34 38 Z', 'url(#g1)', 0.78),
      ps('M50 10 L50 28 M16 30 L34 38 M84 30 L66 38 M16 70 L34 62 M84 70 L66 62 M50 72 L50 90', { stroke: '#fff', 'stroke-width': 0.55, opacity: 0.62 }),
      pf('M74 18 Q74 24 80 24 Q74 24 74 30 Q74 24 68 24 Q74 24 74 18 Z', '#ffffff'),
    );
  }

  return { shapes: s, gradients };
}

// ============================================================================
// 9. INITIALS - 4 Bespoke Brand Monogram Worlds (Serif, Swiss, Cyber, Glass)
// ============================================================================

const INITIAL_MODES = ['serif', 'swiss', 'cyber', 'glass'] as const;

function initials(rand: Rand, name: string, look: Look): Painted {
  const mode = pick(rand, INITIAL_MODES);
  look.mode = mode;

  const letters = initialsOf(name);
  const s: AvatarShape[] = [];
  const gradients: AvatarGradient[] = [];

  if (mode === 'serif') {
    const c = pick(rand, [
      ['#2c251d', '#0e0c0a', '#fef3c7', '#d4a359', '#9e6d2c', true],
      ['#14533e', '#07211a', '#ffffff', '#fef9ec', '#a7f3d0', false],
      ['#3d1424', '#16070e', '#ffe4e6', '#f4c2c2', '#d48c9c', true],
      ['#172547', '#080e1f', '#f8fafc', '#e2c992', '#b08f4a', false],
      ['#271936', '#0d0817', '#faf5ff', '#e9d5ff', '#c084fc', true],
      ['#1c2426', '#0a0e10', '#ffffff', '#e2e8f0', '#94a3b8', false],
    ] as const);
    gradients.push(
      radial('bg', 0.25, 0.2, 0.9, [[0, c[0]], [1, c[1]]]),
      linear('fg', [[0, c[2]], [0.55, c[3]], [1, c[4]]], 0, 0, 1, 1),
    );
    s.push(
      backdrop(),
      rect({ x: 4.3, y: 4.3, width: 39.4, height: 39.4, rx: 6.7, fill: 'none', stroke: 'url(#fg)', 'stroke-width': 0.6, opacity: 0.58 }),
      circle({ cx: 24, cy: 6.7, r: 0.85, fill: c[3] }),
      circle({ cx: 24, cy: 41.3, r: 0.85, fill: c[3] }),
      {
        tag: 'text',
        attrs: {
          x: 24, y: 26.2, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
          'font-family': "Georgia, 'Times New Roman', serif",
          ...(c[5] ? { 'font-style': 'italic' } : {}),
          'font-size': 21, 'font-weight': 700, fill: 'url(#fg)',
        },
        text: letters,
      },
    );
  } else if (mode === 'swiss') {
    const c = pick(rand, [
      ['#f5efe4', '#d94832', '#14171f', '#f5efe4'],
      ['#f4ece1', '#1d4d8f', '#14171f', '#efb036'],
      ['#141923', '#f28b50', '#f4ebd9', '#141923'],
      ['#ede5d6', '#1f5e4b', '#14171f', '#eab308'],
      ['#1b1429', '#fb7185', '#f8fafc', '#fde047'],
      ['#eef2f6', '#14171f', '#e63946', '#eef2f6'],
    ] as const);
    const splitVert = rand() < 0.45;
    s.push(
      rect({ width: 48, height: 48, fill: c[0] }),
      splitVert ? rect({ x: 0, y: 0, width: 24, height: 48, fill: c[1] }) : rect({ x: 0, y: 0, width: 48, height: 24, fill: c[1] }),
      circle({ cx: 39.4, cy: 8.6, r: 2.9, fill: c[3] }),
      rect({ x: 6.7, y: 40.3, width: 11.5, height: 1.4, fill: c[2] }),
      {
        tag: 'text',
        attrs: {
          x: 24, y: 26, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
          'font-family': "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif",
          'font-size': 21.5, 'font-weight': 900, 'letter-spacing': '-0.05em', fill: c[2],
        },
        text: letters,
      },
    );
  } else if (mode === 'cyber') {
    const c = pick(rand, [
      ['#0a1626', '#050912', '#06b6d4', '#38bdf8', '#e0f7ff'],
      ['#071c15', '#040d0a', '#10b981', '#4ade80', '#dcfce7'],
      ['#1f0c1c', '#0b050c', '#ec4899', '#fb7185', '#ffe4e6'],
      ['#1f170c', '#0b0805', '#f59e0b', '#fbbf24', '#fef9c3'],
      ['#15102e', '#070514', '#8b5cf6', '#c084fc', '#f3e8ff'],
    ] as const);
    gradients.push(
      linear('bg', [[0, c[0]], [1, c[1]]], 0, 0, 1, 1),
      radial('gl', 0.5, 0.5, 0.55, [[0, c[2], 0.36], [1, c[2], 0]]),
    );
    s.push(
      backdrop(),
      circle({ cx: 24, cy: 24, r: 22, fill: 'url(#gl)' }),
      ps('M12 24 V12 H24 M76 12 H88 V24 M88 76 V88 H76 M24 88 H12 V76', { stroke: c[3], 'stroke-width': 1, fill: 'none', 'stroke-linecap': 'square', opacity: 0.78 }),
      detail(line({ x1: 5.8, y1: 24, x2: 9.6, y2: 24, stroke: c[3], 'stroke-width': 0.6, opacity: 0.45 })),
      detail(line({ x1: 38.4, y1: 24, x2: 42.2, y2: 24, stroke: c[3], 'stroke-width': 0.6, opacity: 0.45 })),
      {
        tag: 'text',
        attrs: {
          x: 24, y: 25.8, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
          'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
          'font-size': 18.2, 'font-weight': 700, 'letter-spacing': '0.05em', fill: c[4],
        },
        text: letters,
      },
    );
  } else {
    const c = pick(rand, [
      ['#121024', '#6366f1', '#ec4899', '#38bdf8'],
      ['#0c1f1d', '#10b981', '#06b6d4', '#a3e635'],
      ['#241118', '#f43f5e', '#f59e0b', '#a855f7'],
      ['#0d1829', '#3b82f6', '#2dd4bf', '#818cf8'],
      ['#1f1426', '#c026d3', '#fb7185', '#38bdf8'],
      ['#1c1610', '#f59e0b', '#ef4444', '#fbbf24'],
    ] as const);
    gradients.push(
      radial('o1', 0.16, 0.16, 0.74, [[0, c[1]], [1, c[1], 0]]),
      radial('o2', 0.86, 0.84, 0.74, [[0, c[2]], [1, c[2], 0]]),
      radial('o3', 0.84, 0.16, 0.52, [[0, c[3], 0.65], [1, c[3], 0]]),
      linear('sh', [[0, '#ffffff', 0.26], [0.46, '#ffffff', 0]], 0, 0, 1, 1),
    );
    s.push(
      rect({ width: 48, height: 48, fill: c[0] }),
      rect({ width: 48, height: 48, fill: 'url(#o1)' }),
      rect({ width: 48, height: 48, fill: 'url(#o2)' }),
      rect({ width: 48, height: 48, fill: 'url(#o3)' }),
      pf('M0 0 H74 L24 100 H0 Z', 'url(#sh)'),
      {
        tag: 'text',
        attrs: {
          x: 24, y: 25.8, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
          'font-family': '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif',
          'font-size': 19, 'font-weight': 800, 'letter-spacing': '-0.03em', fill: '#000', opacity: 0.24, dy: 0.9,
        },
        text: letters,
      },
      {
        tag: 'text',
        attrs: {
          x: 24, y: 25.8, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
          'font-family': '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif',
          'font-size': 19, 'font-weight': 800, 'letter-spacing': '-0.03em', fill: '#ffffff',
        },
        text: letters,
      },
    );
  }

  return { shapes: s, gradients };
}

const DRAW: Record<ProceduralAvatarStyle, (rand: Rand, name: string, look: Look) => Painted> = {
  pixel, critter, mask, bot, landscape, orbit, prism, initials,
};

/** Each style's own seed for a number, so one number draws unrelated pictures in two styles. */
const SEED: Record<ProceduralAvatarStyle, (n: number) => number> = {
  pixel: (n) => n * 7 + 1,
  critter: (n) => n * 13 + 5,
  mask: (n) => n * 37 + 17,
  bot: (n) => n * 41 + 19,
  landscape: (n) => n * 31 + 7,
  orbit: (n) => n * 23 + 11,
  prism: (n) => n * 43 + 23,
  initials: (n) => n * 29 + 13,
};

function paint(style: ProceduralAvatarStyle, n: number, name: string): Painted & { look: Look } {
  const look: Look = {};
  return { ...DRAW[style](seeded(SEED[style](n)), name, look), look };
}

/** The picture for a procedural style, a number and (for Initials) a name. */
export function drawAvatar(style: ProceduralAvatarStyle, n: number, name: string): AvatarDrawing {
  const { shapes, gradients, clips } = paint(style, n, name);
  return { viewBox: '0 0 48 48', clipRadius: 11, shapes, gradients, ...(clips ? { clips } : {}), label: name.trim() || style };
}

/** What a style chose for a number: the branch the drawing reached, so the tests can check the pinned numbers reach every branch. */
export function avatarLook(style: ProceduralAvatarStyle, n: number, name: string): Readonly<Look> {
  return paint(style, n, name).look;
}

/**
 * A Pixel picture for the page: its squares merged into one path per color, after the background, so a list row
 * draws a handful of elements instead of ~300. The same squares in the same colors (one square per cell, so
 * squares of different colors never overlap but for their 0.06 seams); the drawing itself, its pinned hash and the
 * PNG stay as drawn. Any other style comes back as it is.
 */
export function mergePixelCells(shapes: AvatarShape[]): AvatarShape[] {
  const [bg, ...cells] = shapes;
  if (!bg || cells.length === 0 || !cells.every((s) => s.tag === 'rect' && s.attrs.x !== undefined && s.attrs.y !== undefined)) return shapes;
  const byFill = new Map<string, string>();
  for (const { attrs: a } of cells) {
    const fill = String(a.fill);
    byFill.set(fill, `${byFill.get(fill) ?? ''}M${a.x} ${a.y}h${a.width}v${a.height}h-${a.width}z`);
  }
  return [bg, ...[...byFill].map(([fill, d]): AvatarShape => ({ tag: 'path', attrs: { d, fill } }))];
}

/**
 * A picture for the page at `size` px without the details too small to see there: a shape marked `detail` (a star,
 * a whisker, a fine hairline) that would draw narrower than a third of a pixel (a dot's diameter, a line's width) is
 * left out.
 * A list row draws its picture at 16 px, where those are fractions of a pixel but still cost the list its scroll; a
 * feature (a pupil, a mouth, a beak) always stays, and at the hero's size every shape does. The drawing, its pinned
 * hash and the PNG keep them all.
 */
export function visibleAt(shapes: AvatarShape[], size: number): AvatarShape[] {
  const k = size / 48;
  const n = (v: unknown) => Number(v ?? 0);
  const drawn = (s: AvatarShape) => {
    const a = s.attrs;
    if (s.tag === 'circle') return 2 * n(a.r) * k;
    if ((s.tag === 'path' || s.tag === 'line') && a.stroke !== undefined && (a.fill === undefined || a.fill === 'none')) return n(a['stroke-width'] ?? 1) * k;
    return Infinity;
  };
  const kept = shapes.filter((s) => !s.detail || drawn(s) >= 1 / 3);
  return kept.length === shapes.length ? shapes : kept;
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const xmlAttrs = (attrs: Record<string, string | number>) => Object.entries(attrs).map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`).join('');
const shapeXml = (s: AvatarShape) => (s.tag === 'text' ? `<text${xmlAttrs(s.attrs)}>${escapeXml(s.text ?? '')}</text>` : `<${s.tag}${xmlAttrs(s.attrs)}/>`);

/** A picture's gradients as SVG markup, with the ids the drawing gives them. */
function gradientXml(g: AvatarGradient): string {
  const tag = g.kind === 'linear' ? 'linearGradient' : 'radialGradient';
  const stops = g.stops.map((s) => `<stop${xmlAttrs({ offset: s.offset, 'stop-color': s.color, ...(s.opacity !== undefined ? { 'stop-opacity': s.opacity } : {}) })}/>`).join('');
  return `<${tag}${xmlAttrs({ id: g.id, ...g.attrs })}>${stops}</${tag}>`;
}

/** The picture as one standalone SVG document of `size` pixels, every value
 *  escaped: what Save as PNG draws (full-bleed square with `clip: false`), and
 *  what the pinned hashes read. */
export function avatarSvgString(d: AvatarDrawing, size: number, { clip = true }: { clip?: boolean } = {}): string {
  const body = d.shapes.map(shapeXml).join('');
  const clips = (d.clips ?? []).map((c) => `<clipPath id="${escapeXml(c.id)}">${shapeXml(c.shape)}</clipPath>`).join('');
  const outer = clip ? `<clipPath id="c"><rect width="48" height="48" rx="${d.clipRadius}"/></clipPath>` : '<clipPath id="c"><rect width="48" height="48"/></clipPath>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${d.viewBox}" role="img" aria-label="${escapeXml(d.label)}">`
    + `<defs>${outer}${clips}${d.gradients.map(gradientXml).join('')}</defs><g clip-path="url(#c)">${body}</g></svg>`;
}
