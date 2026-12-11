// ------------------------------------------------------------------
// Line spacing axis
// ------------------------------------------------------------------

/**
 * The gap between two paragraphs, and on 'tight' the line height as well.
 * Drives `--pn-para-gap` in index.css, which the shared `.prose` block
 * reads - the editor, the burn note viewer, the note history modal and the
 * markdown file pane at once - and `--pn-line-height`, which the editor
 * reads.
 *
 * 'compact' has no gap, so Enter costs the same line as Shift+Enter.
 * 'tight' keeps that and sets the lines closer (GitHub #255). 'compact' is
 * also the absent state, which is what a surface with no account behind
 * it paints: a burn page, and any note opened before settings arrive.
 *
 * The one axis in this file the ACCOUNT owns rather than the device.
 * Everything else here is a property of the screen in front of you; this
 * is a property of how somebody writes, and it should follow them from
 * the phone they typed the note on to the laptop they read it on. So the
 * value lives on UserSettings and syncs, this module only paints it, and
 * there is deliberately no localStorage key below.
 */
// The values are stored and synced, so they never change; the labels the
// reader sees are Tight, Default and Relaxed (settings.json lineSpacing*).
export const LINE_SPACINGS = ['tight', 'compact', 'normal'] as const;
export type LineSpacing = (typeof LINE_SPACINGS)[number];

/** Type guard, for the settings blob's decode step. */
export function isLineSpacing(v: unknown): v is LineSpacing {
  return typeof v === 'string' && (LINE_SPACINGS as readonly string[]).includes(v);
}

/** Paint a line spacing on <html>. The caller owns the value. */
export function applyLineSpacing(spacing: LineSpacing): void {
  document.documentElement.dataset.lineSpacing = spacing;
}

/**
 * The spacing currently painted. For the two places that need the value
 * without the settings blob in reach: the export stylesheet, which builds a
 * standalone file, and the editor's clipboard serializer. Absent reads as
 * compact, which is also what those two surfaces should produce before any
 * account has been loaded.
 */
export function readLineSpacing(): LineSpacing {
  const painted = document.documentElement.dataset.lineSpacing;
  return isLineSpacing(painted) ? painted : 'compact';
}

/**
 * The paragraph gap as a CSS length, for markup that leaves the app and so
 * cannot read `--pn-para-gap`: the export stylesheet, the HTML flavour of a
 * copy, and the burn viewer, which lays a note out in its sender's spacing.
 * Keep it equal to the values in index.css.
 */
export function paragraphGapCss(spacing: LineSpacing = readLineSpacing()): string {
  return spacing === 'normal' ? '0.65em' : '0';
}

/** The line height as a CSS number, for the export stylesheet and the burn
 *  viewer. Keep it equal to `--pn-line-height` in index.css. */
export function lineHeightCss(spacing: LineSpacing = readLineSpacing()): string {
  return spacing === 'tight' ? '1.42' : spacing === 'normal' ? '1.65' : '1.62';
}

// ------------------------------------------------------------------
// Nested numbers axis
// ------------------------------------------------------------------

/**
 * How a numbered list inside a numbered list counts: 'flat' starts every
 * level at 1, 'outline' writes the whole path, 1.1 and 1.1.1 (GitHub #689).
 * Drives `data-nested-numbers` on <html>, which index.css reads. Nothing is
 * written into a note: the Markdown keeps its plain `1.` items. Synced like
 * the line spacing, so a note counts the same on every device and in its
 * export; the value lives on UserSettings and this module only paints it.
 * Spec: index.css (Nested numbers)
 */
export const NESTED_NUMBERS = ['flat', 'outline'] as const;
export type NestedNumbers = (typeof NESTED_NUMBERS)[number];

/** Type guard, for the settings blob's decode step. */
export function isNestedNumbers(v: unknown): v is NestedNumbers {
  return typeof v === 'string' && (NESTED_NUMBERS as readonly string[]).includes(v);
}

/** Paint the nested numbers on <html>. The caller owns the value. */
export function applyNestedNumbers(style: NestedNumbers): void {
  document.documentElement.dataset.nestedNumbers = style;
}

/** The style painted now, for the export stylesheet. Absent reads as flat. */
export function readNestedNumbers(): NestedNumbers {
  const painted = document.documentElement.dataset.nestedNumbers;
  return isNestedNumbers(painted) ? painted : 'flat';
}

// ------------------------------------------------------------------
// Checked task style axis
// ------------------------------------------------------------------

/**
 * How a checked task item's text looks in notes, Tasks, Markdown preview
 * and exports (GitHub #963). Drives `data-checked-task-style` on <html>,
 * which index.css reads. Synced like `sinkCheckedTasks` and `taskConfetti`;
 * nothing is written into note Markdown.
 */
export const CHECKED_TASK_STYLES = ['fade-strike', 'fade', 'strike', 'none'] as const;
export type CheckedTaskStyle = (typeof CHECKED_TASK_STYLES)[number];

/** Type guard, for the settings blob's decode step. */
export function isCheckedTaskStyle(v: unknown): v is CheckedTaskStyle {
  return typeof v === 'string' && (CHECKED_TASK_STYLES as readonly string[]).includes(v);
}

/** Paint the checked task style on <html>. The caller owns the value. */
export function applyCheckedTaskStyle(style: CheckedTaskStyle): void {
  document.documentElement.dataset.checkedTaskStyle = style;
}

/** The style painted now, for exports and markdown rendering. Absent reads as fade-strike. */
export function readCheckedTaskStyle(): CheckedTaskStyle {
  const painted = document.documentElement.dataset.checkedTaskStyle;
  return isCheckedTaskStyle(painted) ? painted : 'fade-strike';
}

/** Inline CSS for a checked task's text span in rendered HTML / export. */
export function checkedTaskInlineStyle(style: CheckedTaskStyle = readCheckedTaskStyle()): string {
  if (style === 'fade-strike') return 'text-decoration:line-through;opacity:0.6';
  if (style === 'fade') return 'opacity:0.6';
  if (style === 'strike') return 'text-decoration:line-through';
  return '';
}
