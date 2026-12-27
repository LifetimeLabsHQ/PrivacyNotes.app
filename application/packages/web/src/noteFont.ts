/**
 * Per-note font override (`note.trackers.font`, GitHub #1099).
 *
 * Lives in `note.trackers.font` for the same reason as `note.trackers.location`:
 * every shipped client carries `trackers` through sync, conflicts, backups and
 * the at-rest seal without needing a new top-level field or DB schema version.
 *
 * Stored forms:
 * - absent / undefined: follow this device's Settings > Editor > Note font.
 * - `'sans' | 'serif' | 'mono'`: portable family bucket; renders with each
 *   device's custom font for that family (or the bundled Inter / Literata /
 *   JetBrains Mono).
 * - `{ family, name }`: a specific device font inside `family`; renders in
 *   `name` wherever installed and falls back cleanly to our bundled `family`
 *   stack on platforms that do not have it.
 *
 * Kept free of runtime `theme.ts` imports so data-layer modules (`trackerTypes`,
 * `trackerExport`, `editStamp`, tests) never trigger storage reads at import.
 */
import { BODY_PX, FONT_FAMILIES, FONT_SIZE_MIN, FONT_SIZE_MAX } from './editorColors';
import { isRecord } from './isRecord';
import type { CustomFonts, NoteFont } from './theme';

/** The tracker key that holds the per-note font override. */
export const NOTE_FONT_KEY = 'font';
export const HEADING_SIZES_KEY = 'headingSizes';

export const DEFAULT_HEADING_PX = { 1: 22.5, 2: 19.5, 3: 17.5, 4: 16.5, 5: 16, 6: BODY_PX };
export type HeadingLevel = keyof typeof DEFAULT_HEADING_PX;
export type HeadingSizes = Partial<Record<HeadingLevel, number>>;
export const HEADING_LEVELS = Object.keys(DEFAULT_HEADING_PX).map(Number) as HeadingLevel[];

export function readHeadingSizes(trackers: Record<string, unknown> | undefined): HeadingSizes | undefined {
  const raw = trackers?.[HEADING_SIZES_KEY];
  if (!isRecord(raw)) return undefined;
  const sizes: HeadingSizes = {};
  for (const level of HEADING_LEVELS) {
    const px = raw[level];
    if (typeof px === 'number' && px >= FONT_SIZE_MIN && px <= FONT_SIZE_MAX) sizes[level] = px;
  }
  return Object.keys(sizes).length ? sizes : undefined;
}

export function changeHeadingSize(trackers: Record<string, unknown> | undefined, level: HeadingLevel, px: number | null) {
  const sizes = readHeadingSizes(trackers) ?? {};
  if (px === null || px === DEFAULT_HEADING_PX[level]) delete sizes[level];
  else sizes[level] = px;
  return Object.keys(sizes).length ? sizes : undefined;
}

export function headingScale(px: number): number {
  return px / BODY_PX;
}

/** Display names of our three self-hosted variable fonts (fonts.css). */
export const BUNDLED_FONT_NAMES: Readonly<Record<NoteFont, string>> = {
  sans: 'Inter',
  serif: 'Literata',
  mono: 'JetBrains Mono',
};

export interface NoteFontOverride {
  family: NoteFont;
  name?: string;
}

const VALID_FAMILIES: ReadonlySet<string> = new Set<NoteFont>(['sans', 'serif', 'mono']);
const FONT_NAME_MAX = 100;

function isNoteFont(v: unknown): v is NoteFont {
  return typeof v === 'string' && VALID_FAMILIES.has(v);
}

/** Matches `cleanFontName` in theme.ts without importing theme.ts at runtime. */
function cleanName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/["\\<>\u0000-\u001f\u007f]/g, '').trim().slice(0, FONT_NAME_MAX);
}

function genericStack(family: NoteFont): string {
  return FONT_FAMILIES.find((f) => f.name.toLowerCase() === family)?.value ?? 'sans-serif';
}

/**
 * Read a note's font override from `note.trackers`. Malformed values read as
 * undefined so bad data or an older/newer shape can never break rendering.
 */
export function readNoteFont(trackers: Record<string, unknown> | undefined | null): NoteFontOverride | undefined {
  const raw = trackers?.[NOTE_FONT_KEY];
  if (isNoteFont(raw)) return { family: raw };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (!isNoteFont(obj.family)) return undefined;
  const name = typeof obj.name === 'string' ? cleanName(obj.name) : '';
  return name ? { family: obj.family, name } : { family: obj.family };
}

/**
 * Serialize a per-note font override for `note.trackers.font`.
 * Returns `undefined` to clear the key so the note follows Settings again.
 */
export function serializeNoteFont(
  override: NoteFontOverride | null | undefined,
): NoteFont | { family: NoteFont; name: string } | undefined {
  if (!override || !isNoteFont(override.family)) return undefined;
  const name = override.name ? cleanName(override.name) : '';
  return name ? { family: override.family, name } : override.family;
}

/** Share the editor's built-in stacks. Named fonts draw their own Arabic. */
export function noteFontCssStack(override: NoteFontOverride, customFonts: CustomFonts): string {
  const chosen = override.name ? cleanName(override.name) : customFonts[override.family];
  if (override.name) notifyFontUse(override.name);
  return chosen ? `"${chosen}", var(--font-${override.family})` : `var(--pn-prose-${override.family})`;
}

/**
 * Inline `<span style="font-family: ...">` stack for a specific device font
 * picked for selected text. Uses single quotes (no `&quot;` in Markdown) and
 * omits `ui-sans-serif` / `ui-serif` / `ui-monospace` so the bucket-override
 * rules in `index.css` and HTML export never clobber a chosen face, while
 * falling back to our self-hosted bundled font on devices that lack it.
 */
export function inlineCustomFontStack(family: NoteFont, name: string): string {
  // Keep strictly inside `markdownRender.ts` sanitizeFontFamily's allowlist
  // (`/^[a-zA-Z0-9 ,'-]+$/`) without nested quotes.
  const safe = cleanName(name).replace(/[^a-zA-Z0-9 -]/g, '').trim();
  const fallback =
    family === 'serif'
      ? 'Literata, Georgia, Cambria, serif'
      : family === 'mono'
        ? "'JetBrains Mono', Menlo, monospace"
        : 'Inter, system-ui, sans-serif';
  return safe ? `'${safe}', ${fallback}` : fallback;
}

/**
 * Parse an inline `textStyle.fontFamily` attribute back into its family bucket
 * and optional specific device font name, or null when unset.
 */
export function parseInlineFontFamily(css: string | undefined | null): NoteFontOverride | null {
  if (!css || !css.trim()) return null;
  const trimmed = css.trim();
  const bucket = FONT_FAMILIES.find((f) => f.value === trimmed);
  if (bucket) return { family: bucket.name.toLowerCase() as NoteFont };
  const lower = trimmed.toLowerCase();
  const family: NoteFont = lower.includes('monospace')
    ? 'mono'
    : /\bserif\b/.test(lower) && !lower.includes('sans-serif')
      ? 'serif'
      : 'sans';
  const first = trimmed.split(',')[0]?.replace(/^['"]+|['"]+$/g, '').trim() ?? '';
  const name = cleanName(first);
  return name ? { family, name } : { family };
}

/** True when a CSS `font-family` looks like one of our inline custom stacks. */
export function isInlineCustomFontStack(css: string): boolean {
  if (/[;{}<>\p{Cc}]/u.test(css)) return false;
  const lower = css.replace(/["']/g, '').replace(/\s*,\s*/g, ',').trim().toLowerCase();
  return (
    lower.endsWith(',inter,system-ui,sans-serif')
    || lower.endsWith(',literata,georgia,cambria,serif')
    || lower.endsWith(',jetbrains mono,menlo,monospace')
  );
}

/**
 * Standalone HTML / print export `font-family` value for a per-note override.
 * `paintedStack` is the device's already-sanitized `--pn-font-<family>` stack
 * from `<html>`, if any.
 */
export function noteFontExportStack(
  override: NoteFontOverride,
  paintedStack: (font: NoteFont) => string,
  emojiFallback: string,
): string {
  const clean = override.name ? cleanName(override.name) : '';
  if (clean) {
    return `"${clean}", ${genericStack(override.family)}, ${emojiFallback}`;
  }
  const deviceCustom = paintedStack(override.family);
  if (deviceCustom) return `${deviceCustom}, ${emojiFallback}`;
  if (override.family === 'sans') return 'var(--pn-sans)';
  return `${genericStack(override.family)}, ${emojiFallback}`;
}

// Lightweight registry so platform-specific font workarounds (linuxArabic.ts)
// can react to per-note and inline custom fonts without importing them on the
// boot path or pulling storage-reading modules into noteFont.ts.
const seenCustomFonts = new Set<string>();
let fontUseListener: ((name: string) => void) | null = null;

export function notifyFontUse(name: string | undefined | null): void {
  const clean = name ? cleanName(name) : '';
  if (!clean || seenCustomFonts.has(clean)) return;
  seenCustomFonts.add(clean);
  fontUseListener?.(clean);
}

/** Notify font workarounds about the primary named family in an inline font stack. */
export function notifyFontStack(css: string | undefined | null): void {
  const parsed = parseInlineFontFamily(css);
  if (parsed?.name) notifyFontUse(parsed.name);
}

export function registerFontUseListener(listener: ((name: string) => void) | null): void {
  fontUseListener = listener;
  if (!listener) return;
  for (const name of seenCustomFonts) listener(name);
}
