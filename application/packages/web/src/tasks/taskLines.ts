// The task line grammar and the list walker every reader and rewrite shares.
import { nextFence, type Fence } from '../markdownFence';

export const TASK_LINE = /^(\s*)([-*+])\s+\[([ xX])\]\s?(.*)$/;

/** The quote markers a line starts with: a task inside a quote, a callout or
 *  a Kanban board is written `> > - [ ] ...`, and it is a task all the same. */
export const QUOTE_PREFIX = /^(?:>[ \t]?)*/;

/** A task line with its quote markers split off, or null for any other line.
 *  Groups as TASK_LINE: indent, marker, box, text; `quote` is the prefix. */
export function matchTask(line: string): (RegExpMatchArray & { quote: string }) | null {
  const quote = line.match(QUOTE_PREFIX)![0];
  const m = line.slice(quote.length).match(TASK_LINE);
  return m ? Object.assign(m, { quote }) : null;
}

/** A task line's text the way the Tasks view shows it. */
export const taskText = (rest: string | undefined) => (rest ?? '').replace(/&nbsp;/g, ' ').trim();

/**
 * One item of a markdown task list: its own line, and every line below it that
 * belongs to it (sub-tasks, a wrapped paragraph, blank lines in a loose list).
 * `line` is the head's index in the body as written, so a caller can name an
 * item it found with `extractAllTasks`.
 */
export type TaskNode = { head: string; rest: string[]; checked: boolean; line: number };

/**
 * For each line of a body, whether it is outside every code fence and not a
 * fence line itself, so it can be a task. Every reader of task lines asks
 * this, so the Tasks pane, the footer count and the rewrites agree. Fences
 * inside a list item are indented, so any indent opens one here.
 */
export function outsideFences(lines: readonly string[], scope: 'body' | 'level' = 'body'): boolean[] {
  let fence: Fence | null = null;
  let depth = 0;
  return lines.map((quoted) => {
    // A block walker descends one quote at a time. Its outer scan must
    // keep a quote together even when a task inside it owns a code block.
    const prefix = scope === 'level' ? '' : quoted.match(QUOTE_PREFIX)![0];
    const level = prefix.replace(/[ \t]/g, '').length;
    if (level < depth) fence = null;
    if (fence && level > depth) return false;
    const step = nextFence(fence, quoted.slice(prefix.length), Infinity);
    fence = step.fence;
    depth = level;
    return !step.isFence && fence === null;
  });
}

export const indentOf = (line: string) => line.length - line.trimStart().length;

// Start at a known task head. Gaps belong to positions so they stay put when siblings move.
export function readTaskRun(lines: string[], i: number, offset: number, prose: boolean[]) {
  const base = indentOf(lines[i]!);
  const items: TaskNode[] = [];
  const gaps: string[][] = [];
  while (i < lines.length) {
    const head = lines[i]!;
    const match = prose[i] && head.match(TASK_LINE);
    if (!match || indentOf(head) !== base) break;
    const start = i;
    i++;
    let end = i;
    while (i < lines.length) {
      const next = lines[i]!;
      if (next.trim() === '') {
        // Blanks before deeper content belong to this item. Blanks before prose end the list.
        let j = i + 1;
        while (j < lines.length && lines[j]!.trim() === '') j++;
        const after = lines[j];
        const continues =
          after != null &&
          (indentOf(after) > base || (TASK_LINE.test(after) && indentOf(after) === base));
        if (!continues) break;
        i = j;
        continue;
      }
      if (indentOf(next) <= base) break;
      i++;
      end = i;
    }
    items.push({ head, rest: lines.slice(start + 1, end), checked: match[3] !== ' ', line: offset + start });
    gaps.push(lines.slice(end, i));
  }
  return { items, gaps, next: i };
}

/**
 * Rewrite every task list, at every depth, through `fn`. A list is a run of task
 * lines at one indent; deeper lines travel with the item above, and other text
 * splits two lists. Fenced lines are never tasks. Delete, sort and the Tasks
 * pane's move all go through here, so the three agree on what a list is.
 */
export function mapTaskLists(body: string, fn: (items: TaskNode[]) => TaskNode[]): string {
  return mapBlock(body.split(/\r?\n/), 0, fn).join('\n');
}

export function mapBlock(
  lines: string[],
  offset: number,
  fn: (items: TaskNode[]) => TaskNode[],
  prose = outsideFences(lines, 'level'),
): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    // A quote, a callout or a Kanban board: its lines without one level of
    // `>` are a body of their own, with their own task lists. Line numbers
    // stay one to one, so `offset` still names each line.
    if (prose[i] && line.startsWith('>')) {
      let j = i;
      while (prose[j] && lines[j]!.startsWith('>')) j++;
      const inner = lines.slice(i, j).map((l) => l.replace(/^>[ \t]?/, ''));
      for (const l of mapBlock(inner, offset + i, fn)) out.push(l === '' ? '>' : `> ${l}`);
      i = j;
      continue;
    }
    if (!prose[i] || !TASK_LINE.test(line)) {
      out.push(line);
      i++;
      continue;
    }
    const { items, gaps, next } = readTaskRun(lines, i, offset, prose);
    i = next;
    for (const it of items) {
      const start = it.line - offset + 1;
      it.rest = mapBlock(it.rest, it.line + 1, fn, prose.slice(start, start + it.rest.length));
    }
    const mapped = fn(items);
    mapped.forEach((it, k) => {
      out.push(it.head, ...it.rest);
      if (k < mapped.length - 1) out.push(...(gaps[k] ?? []));
    });
  }
  return out;
}
