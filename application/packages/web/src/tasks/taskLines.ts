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
export function outsideFences(lines: readonly string[]): boolean[] {
  let fence: Fence | null = null;
  return lines.map((quoted) => {
    // A fence inside a quote or a callout is a fence too.
    const line = quoted.slice(quoted.match(QUOTE_PREFIX)![0].length);
    const step = nextFence(fence, line, Infinity);
    fence = step.fence;
    return !step.isFence && fence === null;
  });
}

export const indentOf = (line: string) => line.length - line.trimStart().length;

/**
 * Rewrite every task list, at every depth, through `fn`. A list is a run of task
 * lines at one indent; deeper lines travel with the item above, and other text
 * splits two lists. Fenced lines are never tasks. Delete, sort and the Tasks
 * pane's move all go through here, so the three agree on what a list is.
 */
export function mapTaskLists(body: string, fn: (items: TaskNode[]) => TaskNode[]): string {
  return mapBlock(body.split(/\r?\n/), 0, fn).join('\n');
}

export function mapBlock(lines: string[], offset: number, fn: (items: TaskNode[]) => TaskNode[]): string[] {
  const out: string[] = [];
  const prose = outsideFences(lines);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    // A quote, a callout or a Kanban board: its lines without one level of
    // `>` are a body of their own, with their own task lists. Line numbers
    // stay one to one, so `offset` still names each line.
    if (line.startsWith('>')) {
      let j = i;
      while (j < lines.length && lines[j]!.startsWith('>')) j++;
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
    const base = indentOf(line);
    const items: TaskNode[] = [];
    // The blank lines between two items of a loose list, by position, so a
    // reorder keeps the list exactly as loose as it was.
    const gaps: string[][] = [];
    while (i < lines.length) {
      const head = lines[i]!;
      if (!TASK_LINE.test(head) || indentOf(head) !== base) break;
      const m = head.match(TASK_LINE)!;
      const item: TaskNode = { head, rest: [], checked: m[3] !== ' ', line: offset + i };
      i++;
      while (i < lines.length) {
        const next = lines[i]!;
        if (next.trim() === '') {
          // A blank line stays inside the list only when the list goes on
          // after it; otherwise it is the gap after the list.
          let j = i + 1;
          while (j < lines.length && lines[j]!.trim() === '') j++;
          const after = lines[j];
          const continues =
            after != null &&
            (indentOf(after) > base || (TASK_LINE.test(after) && indentOf(after) === base));
          if (!continues) break;
          item.rest.push(...lines.slice(i, j));
          i = j;
          continue;
        }
        if (indentOf(next) <= base) break;
        item.rest.push(next);
        i++;
      }
      items.push(item);
    }
    const mapped = fn(
      items.map((it) => {
        let end = it.rest.length;
        while (end > 0 && it.rest[end - 1]!.trim() === '') end--;
        gaps.push(it.rest.slice(end));
        return { ...it, rest: mapBlock(it.rest.slice(0, end), it.line + 1, fn) };
      }),
    );
    mapped.forEach((it, k) => {
      out.push(it.head, ...it.rest);
      if (k < mapped.length - 1) out.push(...(gaps[k] ?? []));
    });
  }
  return out;
}
