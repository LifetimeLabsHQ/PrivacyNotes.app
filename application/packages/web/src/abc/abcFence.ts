/**
 * ABC music notation fence helpers (issue #541). Kept free of `abcjs` so the
 * editor boot path, search, Markdown source folds, and `prepareRender` checks
 * stay tiny when a note has no music notation block.
 */

/** The fence language of an ABC music notation block (` ```abc `). */
export const ABC_FENCE = 'abc';

/** Starter snippet inserted by the '+' menu, '/' menu, or typing ` ```abc `. */
export const DEFAULT_ABC_SOURCE = [
  'X:1',
  'T:Untitled',
  'M:4/4',
  'L:1/4',
  'K:C',
  'C D E F | G A B c |]',
].join('\n');

const ABC_FENCE_LINE = /(?:^|\n)[ \t>]*(?:`{3,}|~{3,})abc(?:\s|$)/i;
const TAB_FLAG = /(?:^|\s)tab(?:\s|$)/i;
const TITLE_LINE = /^T:[ \t]*(.+)$/m;

/** Whether a Markdown document contains at least one ` ```abc ` fence. */
export function hasAbcFence(markdown: string): boolean {
  if (!markdown.includes('abc') && !markdown.includes('ABC')) return false;
  return ABC_FENCE_LINE.test(markdown);
}

/** Whether the fence info string enables guitar tablature (` ```abc tab `). */
export function parseAbcTab(info: string): boolean {
  const rest = info.trim().replace(/^abc\b/i, '');
  return TAB_FLAG.test(rest);
}

/** Format the fence info string for an ABC block. */
export function formatAbcFenceInfo(tab: boolean): string {
  return tab ? `${ABC_FENCE} tab` : ABC_FENCE;
}

/** Extract the first `T:` title header from an ABC tune, or null if absent. */
export function extractAbcTitle(source: string): string | null {
  const match = TITLE_LINE.exec(source);
  const title = match?.[1]?.trim();
  return title ? title : null;
}

/** Minimum backtick fence length that safely wraps `source` without colliding with inner fences. */
export function abcFenceTicks(source: string): string {
  const runs = source.match(/^ {0,3}`{3,}/gm) ?? [];
  const longest = Math.max(2, ...runs.map((r) => r.trim().length));
  return '`'.repeat(longest + 1);
}

const WARNING_LOC = /\bLine:(\d+)(?::(\d+))?/i;

/** Parse a 1-based `{ line, col }` location from an `abcjs` warning string (e.g. `Music Line:13:83: ...`). */
export function parseAbcWarningLocation(warning: string): { line: number; col: number } | null {
  const match = WARNING_LOC.exec(warning);
  if (!match) return null;
  const line = Number(match[1]);
  const col = match[2] ? Number(match[2]) : 1;
  if (!Number.isInteger(line) || line < 1) return null;
  return { line, col: Number.isInteger(col) && col >= 1 ? col : 1 };
}

/** Convert a 1-based `{ line, col }` into a clamped character offset inside `source`. */
export function offsetForLineCol(source: string, line: number, col = 1): number {
  const lines = source.split('\n');
  const clampedLine = Math.max(1, Math.min(lines.length, line));
  let offset = 0;
  for (let i = 0; i < clampedLine - 1; i++) {
    offset += lines[i]!.length + 1;
  }
  const lineText = lines[clampedLine - 1] ?? '';
  const clampedCol = Math.max(0, Math.min(lineText.length, col - 1));
  return offset + clampedCol;
}
