/**
 * Which fonts this device has, for the Note font suggestions; nothing leaves it.
 * Every browser gets the short list below, kept to the names that measure as
 * installed. `queryLocalFonts` (Chrome, Edge) asks permission: only on a button.
 * Spec: theme.ts (custom note fonts)
 */
import type { NoteFont } from './theme';

/** Well-known families per note font, across macOS, Windows and Linux,
 *  with the common Arabic ones. */
const CANDIDATES: Record<NoteFont, string[]> = {
  sans: ['Arial', 'Avenir', 'Avenir Next', 'Calibri', 'Cantarell', 'DejaVu Sans', 'Futura', 'Geeza Pro', 'Gill Sans', 'Helvetica', 'Helvetica Neue', 'IBM Plex Sans', 'Inter', 'Lato', 'Noto Sans', 'Noto Sans Arabic', 'Open Sans', 'Optima', 'Roboto', 'Segoe UI', 'Source Sans 3', 'Tahoma', 'Trebuchet MS', 'Ubuntu', 'Vazirmatn', 'Verdana'],
  serif: ['Amiri', 'Baskerville', 'Book Antiqua', 'Cambria', 'Charter', 'Constantia', 'DejaVu Serif', 'Didot', 'EB Garamond', 'Garamond', 'Georgia', 'Hoefler Text', 'IBM Plex Serif', 'Iowan Old Style', 'Literata', 'Merriweather', 'Noto Naskh Arabic', 'Noto Serif', 'Palatino', 'Source Serif 4', 'Times New Roman', 'Traditional Arabic'],
  mono: ['Andale Mono', 'Cascadia Code', 'Cascadia Mono', 'Consolas', 'Courier New', 'DejaVu Sans Mono', 'Fira Code', 'Fira Mono', 'Hack', 'IBM Plex Mono', 'Inconsolata', 'Iosevka', 'JetBrains Mono', 'Lucida Console', 'Menlo', 'Monaco', 'Roboto Mono', 'SF Mono', 'Source Code Pro', 'Ubuntu Mono', 'Victor Mono'],
};

/**
 * Wide and narrow letters and digits, so two fonts rarely measure alike. An
 * Arabic-only family (Noto Naskh Arabic) has no Latin letters, so they fall
 * through to the generic and it would measure as missing; the Arabic line
 * catches it.
 */
const SAMPLES = ['mmmmmmmmmmlli10OQW@', '\u0628\u0633\u0645 \u0627\u0644\u0644\u0647 \u0643\u062a\u0627\u0628'];
const BASES = ['monospace', 'serif', 'sans-serif'] as const;

let ctx: CanvasRenderingContext2D | null | undefined;
function measure(family: string, sample: string): number {
  ctx ??= document.createElement('canvas').getContext('2d');
  if (!ctx) return 0;
  ctx.font = `32px ${family}`;
  return ctx.measureText(sample).width;
}

const bundledFonts = new Set<string>();

/** Register bundled @font-face families that are drawable without OS installation. */
export function registerBundledLocalFonts(names: readonly string[]): void {
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (key) bundledFonts.add(key);
  }
  installed.clear();
}

/** Remove previously registered bundled families (e.g. if a runtime workaround stands down). */
export function clearBundledLocalFonts(names: readonly string[]): void {
  for (const name of names) bundledFonts.delete(name.trim().toLowerCase());
  installed.clear();
}

/**
 * Whether the browser draws this family. A missing family falls through to
 * the generic behind it, so the width matches that generic; an installed one
 * differs from at least one of the three, even when it IS one of them (Menlo
 * is the Mac's monospace, but it is not its serif).
 */
export function fontInstalled(name: string): boolean {
  if (!name) return false;
  if (bundledFonts.has(name.trim().toLowerCase())) return true;
  return SAMPLES.some((sample) =>
    BASES.some((base) => measure(`"${name}", ${base}`, sample) !== measure(base, sample)),
  );
}

const installed = new Map<NoteFont, string[]>();

/** The short list for one note font, kept to what this device draws. Safari
 *  hides fonts the reader installed, so a name it measures as missing it would
 *  not draw. */
export function installedCandidates(font: NoteFont): string[] {
  let list = installed.get(font);
  if (!list) {
    list = CANDIDATES[font].filter(fontInstalled);
    installed.set(font, list);
  }
  return list;
}

type LocalFontData = { family: string };
type FontWindow = Window & { queryLocalFonts?: () => Promise<LocalFontData[]> };

/** Whether this browser can list every installed font (Chrome and Edge; Safari,
 *  Firefox and the Mac app have no such call). */
export function canListAllFonts(): boolean {
  return typeof window !== 'undefined' && typeof (window as FontWindow).queryLocalFonts === 'function';
}

/** Every installed family, sorted, or an empty list when the reader says no. */
export async function allLocalFonts(): Promise<string[]> {
  try {
    const fonts = (await (window as FontWindow).queryLocalFonts?.()) ?? [];
    return [...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}
