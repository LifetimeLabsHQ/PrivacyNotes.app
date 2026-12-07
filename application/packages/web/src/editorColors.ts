/**
 * Text color palette shared by the toolbar swatch popover (desktop) and
 * the mobile format sheet. Concrete hex values (not CSS variables) so the
 * serialized markdown stays portable and renders the same color anywhere.
 * Mid-tone values (Open Color step 7) chosen to stay legible on both light
 * and dark editor backgrounds.
 */
export const TEXT_COLORS: { name: string; value: string }[] = [
  { name: 'Gray', value: '#868e96' },
  { name: 'Red', value: '#e03131' },
  { name: 'Orange', value: '#e8590c' },
  { name: 'Yellow', value: '#f08c00' },
  { name: 'Lime', value: '#66a80f' },
  { name: 'Green', value: '#2f9e44' },
  { name: 'Teal', value: '#0c8599' },
  { name: 'Blue', value: '#1971c2' },
  { name: 'Indigo', value: '#4263eb' },
  { name: 'Purple', value: '#7048e8' },
  { name: 'Grape', value: '#ae3ec9' },
  { name: 'Pink', value: '#c2255c' },
];


/** A hex color value and nothing else. A stored color can come from a backup
 *  file that is not the person's own, and the printable report writes it into
 *  an attribute, so anything that is not a hex value is never written. */
export const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v);

/** The palette by name, for a surface that needs one fixed color of it (a
 *  chart's bars) and must not carry a hex of its own. */
export const PALETTE = Object.fromEntries(TEXT_COLORS.map((c) => [c.name.toLowerCase(), c.value])) as Record<
  'gray' | 'red' | 'orange' | 'yellow' | 'lime' | 'green' | 'teal' | 'blue' | 'indigo' | 'purple' | 'grape' | 'pink',
  string
>;

/**
 * Font families offered by the toolbar's Font popover.
 *
 * Generic stacks, never a single named font: the value is written into stored
 * markdown as an inline `font-family`, so it has to render sanely on a machine
 * that has never heard of it - and the same note opens on macOS, Windows,
 * Linux, Android and iOS. `ui-*` first picks up the platform's own UI face,
 * with concrete fallbacks behind it.
 *
 * NO DOUBLE QUOTES in any value. These land inside a double-quoted HTML
 * attribute; textStyleCss escapes them defensively, but an escaped quote in a
 * font stack is a portability trap not worth introducing.
 *
 * index.css (Note font) repeats the Serif and Mono stacks for the Note font
 * setting; change both together.
 */
export const FONT_FAMILIES: { name: string; value: string }[] = [
  { name: 'Sans', value: 'ui-sans-serif, system-ui, sans-serif' },
  { name: 'Serif', value: 'ui-serif, Georgia, Cambria, serif' },
  { name: 'Mono', value: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
];

/**
 * Legacy named font sizes kept for importers (e.g. Notesnook).
 * The toolbar's Font and Font size popovers use the numeric scale below
 * (storing relative `em` against DEFAULT_FONT_SIZE so sized runs still scale
 * with each device's Settings > Editor > Text size setting).
 */
export const FONT_SIZES: { name: string; value: string }[] = [
  { name: 'Small', value: '0.85em' },
  { name: 'Large', value: '1.25em' },
  { name: 'Huge', value: '1.6em' },
];

/** Body baseline in the numeric font-size picker (maps to unset / 1em). */
export const DEFAULT_FONT_SIZE = 16;
export const FONT_SIZE_MIN = 8;
export const FONT_SIZE_MAX = 72;

/** Quick-pick numeric sizes shown in the 4x3 grid of the Font / Font size popovers. */
export const FONT_SIZE_PRESETS: readonly number[] = [8, 10, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];

/** Ladder used by the -/+ stepper buttons and the font-size step shortcuts. */
const FONT_SIZE_STEPS: readonly number[] = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];

/** Clamp a numeric font size to an integer inside [FONT_SIZE_MIN, FONT_SIZE_MAX]. */
function clampFontSize(size: number): number {
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(size)));
}

/**
 * Convert a numeric font size to the relative `em` value stored in markdown.
 * Returns null for the body default (16) so normal text emits no `<span>`.
 */
export function fontSizeToCss(size: number): string | null {
  if (!Number.isFinite(size)) return null;
  const clamped = clampFontSize(size);
  if (clamped === DEFAULT_FONT_SIZE) return null;
  return `${Number((clamped / DEFAULT_FONT_SIZE).toFixed(4))}em`;
}

/**
 * Parse a stored CSS `font-size` (em, rem, px, pt, %) back into the picker's
 * display number (8..72), or null when unset / invalid.
 */
export function cssToFontSize(css: string | null | undefined): number | null {
  if (!css) return null;
  const m = /^(\d+(?:\.\d+)?)\s*(em|rem|px|pt|%)$/i.exec(css.trim());
  if (!m) return null;
  const raw = Number(m[1]);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const unit = m[2]!.toLowerCase();
  let n: number;
  if (unit === 'em' || unit === 'rem') n = raw * DEFAULT_FONT_SIZE;
  else if (unit === 'px') n = raw;
  else if (unit === 'pt') n = raw * (4 / 3);
  else n = (raw / 100) * DEFAULT_FONT_SIZE;
  return clampFontSize(n);
}

/** Next size up (+1) or down (-1) along FONT_SIZE_STEPS from a stored CSS value. */
export function stepFontSize(currentCss: string | null | undefined, direction: 1 | -1): number {
  const current = cssToFontSize(currentCss) ?? DEFAULT_FONT_SIZE;
  if (direction === 1) {
    return FONT_SIZE_STEPS.find((s) => s > current) ?? FONT_SIZE_MAX;
  }
  for (let i = FONT_SIZE_STEPS.length - 1; i >= 0; i--) {
    if (FONT_SIZE_STEPS[i]! < current) return FONT_SIZE_STEPS[i]!;
  }
  return FONT_SIZE_MIN;
}

/**
 * True when a CSS `font-size` looks like one of our own relative `em` sizes
 * (including legacy 0.85em / 1.25em / 1.6em) and not foreign `pt`/`px` pasted
 * from Word, Google Docs, or a webpage.
 */
export function isEditorFontSize(css: string): boolean {
  const m = /^(\d+(?:\.\d+)?)em$/i.exec(css.trim());
  if (!m) return false;
  const v = Number(m[1]);
  return Number.isFinite(v) && v >= FONT_SIZE_MIN / DEFAULT_FONT_SIZE && v <= FONT_SIZE_MAX / DEFAULT_FONT_SIZE;
}

/**
 * Highlight palette for the toolbar's Highlight popover, twin of
 * TEXT_COLORS and deliberately NOT the same values.
 *
 * TEXT_COLORS are Open Color step 7, chosen to stay legible as FOREGROUND
 * text on both themes. As a background behind inherited body text those
 * same values are far too dark in light mode. So a highlight is a
 * translucent wash instead: the alpha lets the page (white) or the editor
 * (near-black) show through, which is what keeps one stored value legible
 * in both themes without the note knowing which theme it will be read in.
 * The same trick the default `mark` rule in index.css already uses.
 *
 * `value: null` is the DEFAULT highlight: no color attribute on the mark,
 * so it serializes as portable `==text==` and picks up the themed yellow
 * from index.css. Every other entry is written into stored markdown as an
 * inline `<mark style="background-color: ...">`, so the value must be a
 * concrete color the HTML export and the burn viewer can render (they
 * re-validate it through sanitizeColor in markdownRender.ts).
 *
 * Names are reused from TEXT_COLORS so both popovers share the
 * `color.names.*` translations, and so is the ORDER: the two grids sit on
 * the same toolbar and a reader builds muscle memory for a position, not a
 * name. Keep them in step - if one palette is reordered, reorder both. That
 * is why the default entry is fourth rather than first: yellow is where
 * yellow lives in the text grid, and consistency there beats putting the
 * most-used swatch under the cursor.
 *
 * Spec: docs/internal/design-decisions.md (highlight colors)
 */
/**
 * The palette's default entry, named so the toolbar can fall back to it
 * without searching the array for the one member that stores no color.
 * It is a member of HIGHLIGHT_COLORS below, not a copy of one, so the two
 * cannot drift.
 */
export const DEFAULT_HIGHLIGHT: { name: string; value: string | null } = { name: 'Yellow', value: null };

export const HIGHLIGHT_COLORS: { name: string; value: string | null }[] = [
  { name: 'Gray', value: 'rgba(134, 142, 150, 0.32)' },
  { name: 'Red', value: 'rgba(255, 107, 107, 0.35)' },
  { name: 'Orange', value: 'rgba(255, 146, 43, 0.35)' },
  DEFAULT_HIGHLIGHT,
  { name: 'Lime', value: 'rgba(148, 216, 45, 0.35)' },
  { name: 'Green', value: 'rgba(64, 192, 87, 0.35)' },
  { name: 'Teal', value: 'rgba(18, 184, 134, 0.35)' },
  { name: 'Blue', value: 'rgba(51, 154, 240, 0.35)' },
  { name: 'Indigo', value: 'rgba(92, 124, 250, 0.35)' },
  { name: 'Purple', value: 'rgba(151, 117, 250, 0.35)' },
  { name: 'Grape', value: 'rgba(204, 93, 232, 0.35)' },
  { name: 'Pink', value: 'rgba(240, 101, 149, 0.35)' },
];

/**
 * Table cell colors (#616): the highlight palette by name, so a cell and a
 * highlighted word in it can match. The default highlight stores no color,
 * so its wash is written out here; index.css `.pn-hl-default` draws the same
 * light value and the dark one, change both together.
 * Spec: docs/internal/specs/table-cell-colors.md
 */
const CELL_FILLS: Readonly<Record<string, string>> = Object.fromEntries(
  HIGHLIGHT_COLORS.map((c) => [c.name.toLowerCase(), c.value ?? 'rgba(250, 224, 108, 0.55)']),
);

/** The color a stored cell fill name paints, or null when it is not a palette name. */
export function cellFillColor(name: unknown): string | null {
  return typeof name === 'string' && Object.hasOwn(CELL_FILLS, name) ? CELL_FILLS[name]! : null;
}
