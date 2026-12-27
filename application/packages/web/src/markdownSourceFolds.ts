/**
 * Collapse all and Expand all in the Markdown view: sets every fold marker one
 * way in one typed change: a callout's `-`/`+` after its type, a code block's
 * `fold` in its fence line. Heading and list folds are device state, not text.
 */
import { nextFence, type Fence } from './markdownFence';
import { formatFenceInfo, parseFenceInfo } from './codeFenceInfo';

export type SourceFoldSummary = { foldable: number; open: number };

/** A callout's first line: its quote marks, the type, the meta after a bar,
 *  and the fold marker. The quote marks read `(?:[ \t]*>)+[ \t]?`, the same
 *  text as `(?:[ \t]*>[ \t]?)+` with one way to split each tab: the
 *  two-way split backtracked exponentially on a line of `>` and tab pairs. */
const CALLOUT_HEAD = /^((?:[ \t]*>)+[ \t]?)\[!([\w-]+)((?:\|[\w-]+)?)\]([+-]?)/;
/** The quote marks at the start of a line. */
const QUOTES = /^(?:[ \t]*>[ \t]?)*/;
/** A fence line once its quote marks are off: indent, the run, the info. */
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
/** Fences that are not code blocks, or never close (editorCodeBlock.ts). */
const NEVER_FOLDS = new Set(['copy', 'map', 'doodle', 'abc']);
const NEVER_FOLDS_CALLOUT = new Set(['kanban', 'matrix', 'column', 'columns', 'col']);

type Spot = { line: number; folded: boolean; set: (folded: boolean) => string };

function depth(quotes: string): number {
  return (quotes.match(/>/g) ?? []).length;
}

/** Every place in the text that can fold, with how to write it either way. */
function spots(lines: readonly string[]): Spot[] {
  const found: Spot[] = [];
  let fence: Fence | null = null;
  let fenceDepth = 0;
  let prevDepth = 0;
  lines.forEach((line, i) => {
    const quotes = QUOTES.exec(line)![0];
    const inner = line.slice(quotes.length);
    const lineDepth = depth(quotes);
    // A deeper quote marker belongs to the example inside the fence.
    if (fence && lineDepth >= fenceDepth) {
      if (lineDepth === fenceDepth) fence = nextFence(fence, inner, Infinity).fence;
      prevDepth = lineDepth;
      return;
    }
    fence = null;
    const step = nextFence(null, inner, Infinity);
    if (step.isFence) {
      fence = step.fence;
      fenceDepth = lineDepth;
      const m = FENCE.exec(inner)!;
      const info = parseFenceInfo(m[3]!);
      if (!NEVER_FOLDS.has(String(info.language).toLowerCase())) {
        found.push({
          line: i,
          folded: info.folded,
          // The editor's own form of the info, as its save writes it.
          set: (folded) => `${quotes}${m[1]}${m[2]}${formatFenceInfo(info.language, info.title, folded)}`,
        });
      }
      prevDepth = lineDepth;
      return;
    }
    // A callout opens a quote: a header one level deeper than the line above.
    const head = CALLOUT_HEAD.exec(line);
    if (head && lineDepth > prevDepth && !NEVER_FOLDS_CALLOUT.has(head[2]!.toLowerCase())) {
      const before = head[1]! + `[!${head[2]}${head[3]}]`;
      const after = line.slice(head[0].length);
      found.push({ line: i, folded: head[4] === '-', set: (folded) => `${before}${folded ? '-' : '+'}${after}` });
    }
    prevDepth = lineDepth;
  });
  return found;
}

/** How many places in the text can fold, and how many of them are open. */
export function sourceFoldSummary(text: string): SourceFoldSummary {
  const all = spots(text.split('\n'));
  return { foldable: all.length, open: all.filter((s) => !s.folded).length };
}

/** The text with every fold closed (`folded` true) or open; the same text
 *  when every one is that way already. */
export function setSourceFolded(text: string, folded: boolean, move?: (offset: number, old: string, next: string) => void): string {
  const lines = text.split('\n');
  let changed = false;
  let row = 0;
  let offset = 0;
  for (const spot of spots(lines)) {
    if (spot.folded === folded) continue;
    const old = lines[spot.line]!;
    const next = spot.set(folded);
    if (move) {
      // Offsets include the changes on earlier lines, as does the selection.
      while (row < spot.line) offset += lines[row++]!.length + 1;
      move(offset, old, next);
    }
    lines[spot.line] = next;
    changed = true;
  }
  return changed ? lines.join('\n') : text;
}
