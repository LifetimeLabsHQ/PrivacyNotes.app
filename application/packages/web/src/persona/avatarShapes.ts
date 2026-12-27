/** Shared drawing primitives for the Classic and Studio persona pictures. */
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
export interface AvatarGradient {
  id: string;
  kind: 'linear' | 'radial';
  attrs: Record<string, string | number>;
  stops: { offset: number; color: string; opacity?: number }[];
}

/** An inner clip region referenced by shapes via `clip-path: url(#<id>)`. */
export interface AvatarClip {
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
export type Look = Record<string, string | boolean>;
export type Rand = () => number;
export type Painted = { shapes: AvatarShape[]; gradients: AvatarGradient[]; clips?: AvatarClip[] };

/** A fixed generator of numbers in [0, 1) from a 32-bit seed. */
export function seeded(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(rand: Rand, l: readonly T[]): T => l[Math.floor(rand() * l.length)]!;
export const f1 = (v: number) => Math.round(v * 10) / 10;
export const f2 = (v: number) => Math.round(v * 100) / 100;

/** A color lightened towards white (f > 0) or darkened towards black (f < 0) by a fraction. */
export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `#${[n >> 16, (n >> 8) & 255, n & 255]
    .map((v) => Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f))).toString(16).padStart(2, '0'))
    .join('')}`;
}

export const linear = (id: string, stops: readonly [number, string, number?][], x1 = 0, y1 = 0, x2 = 0, y2 = 1): AvatarGradient => ({
  id,
  kind: 'linear',
  attrs: { x1, y1, x2, y2 },
  stops: stops.map(([offset, color, opacity]) => (opacity !== undefined ? { offset, color, opacity } : { offset, color })),
});
export const radial = (id: string, cx: number, cy: number, r: number, stops: readonly [number, string, number?][]): AvatarGradient => ({
  id,
  kind: 'radial',
  attrs: { cx, cy, r },
  stops: stops.map(([offset, color, opacity]) => (opacity !== undefined ? { offset, color, opacity } : { offset, color })),
});
export const rect = (attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'rect', attrs });
export const circle = (attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'circle', attrs });
export const ellipse = (attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'ellipse', attrs });
export const path = (d: string, attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'path', attrs: { d, ...attrs } });
export const line = (attrs: AvatarShape['attrs']): AvatarShape => ({ tag: 'line', attrs });
export const filled = (d: string, fill: string, opacity?: number): AvatarShape => path(d, opacity !== undefined ? { fill, opacity } : { fill });
export const backdrop = (): AvatarShape => rect({ width: 48, height: 48, fill: 'url(#bg)' });
export const rotate = (deg: number, x: number, y: number) => `rotate(${deg} ${x} ${y})`;
export const detail = (s: AvatarShape): AvatarShape => ({ ...s, detail: true });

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
export const pf = (d: string, fill: string, opacity?: number) => filled(p48(d), fill, opacity);
export const ps = (d: string, attrs: AvatarShape['attrs']) => path(p48(d), attrs);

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
