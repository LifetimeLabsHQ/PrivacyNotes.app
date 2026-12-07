import type { LocalNote } from './db';
import { getFolderGroupLabels } from './folderNames';
import { toLocalIso } from './intlFormat';
import { orderNotesForGroup } from './ListGroupHeader';
import type { ListPrefs } from './listPrefs';
import { parseDay } from './localDate';
import { getViewOrder } from './viewRows';
import { compareNotes, deriveDisplayTitle, editedAtOf, fileCount, pictureCount, stripToPlainText } from './notesViewUtils';
import { noteLinkKey, splitNoteLinkSegments } from './noteLinks';
import { nextFence, type Fence } from './markdownFence';
import { createNote, getNote, updateNoteFrom } from './notesRepo';
import { queryMatchesFields } from './textMatch';
import { escapeMarkdownText, guardMarkdownLineStart } from './markdownEscape';
import { activeLocale } from './languages';
import {
  extractTaskReminder,
  moveTaskReminderToDay,
  nextTaskReminder,
  replaceTaskReminderInText,
  type TaskReminder,
} from './taskReminderSyntax';
import { extractTaskDone, replaceTaskDoneInText, taskDoneNow, type TaskDone } from './taskDoneSyntax';
import {
  extractTaskPriority,
  replaceTaskPriorityInText,
  type TaskPriority,
} from './taskPrioritySyntax';
import { COMPLETED_FOLD_META, isColumnMarkedDone, parseKanbanMeta } from './calloutKeywords';

/**
 * Tasks as a derived view over existing notes.
 *
 * We don't store tasks as their own entity. Every `- [ ] …` / `- [x] …`
 * line in any note's markdown body is a task; this module parses those
 * lines out of the live notes list and lets the UI render them as a
 * grouped checklist.
 *
 * Flipping a task re-writes the note's body (replacing `[ ]` with `[x]`
 * or vice versa on the same line index, while that line still holds the
 * task) and routes through the normal note write (updateNoteFrom) so sync /
 * dirty flags just work.
 *
 * Matches TipTap's markdown serialization: one leading list marker
 * (`-`, `*`, `+`) + space + `[ ]` or `[x]` + space + content. Ordered
 * task lines (`1. [ ] …`) are intentionally NOT matched - TipTap's
 * tiptap-markdown doesn't emit those and treating them as tasks would
 * capture a numbered-list-with-brackets-in-the-text by accident.
 */

const TASK_LINE = /^(\s*)([-*+])\s+\[([ xX])\]\s?(.*)$/;

/** The quote markers a line starts with: a task inside a quote, a callout or
 *  a Kanban board is written `> > - [ ] ...`, and it is a task all the same. */
const QUOTE_PREFIX = /^(?:>[ \t]?)*/;

/** A task line with its quote markers split off, or null for any other line.
 *  Groups as TASK_LINE: indent, marker, box, text; `quote` is the prefix. */
function matchTask(line: string): (RegExpMatchArray & { quote: string }) | null {
  const quote = line.match(QUOTE_PREFIX)![0];
  const m = line.slice(quote.length).match(TASK_LINE);
  return m ? Object.assign(m, { quote }) : null;
}

type TaskLink = { target: string; label?: string };

export type TaskItem = {
  noteId: string;
  noteTitle: string;
  lineIdx: number; // 0-based line index inside the note's body
  text: string; // task content, no marker, no checkbox
  checked: boolean;
  /** The parent note's "last edited" date, for sorting. */
  editedAt: string;
  /** Parsed inline `:remind[...]` reminder on this task line, if any. */
  reminder?: TaskReminder;
  /** Parsed inline `:p[1..3]` priority on this task line, if any. */
  priority?: TaskPriority;
  /** Parsed inline `:done[...]` stamp: when this task was ticked off. */
  done?: TaskDone;
  /** Count of attached files (`pn:file/...` links) on or indented under this task. */
  files?: number;
  /** Count of inline pictures on or indented under this task. */
  pictures?: number;
  /** Note-links on or indented under this task (deduped, spoilers excluded). */
  links?: TaskLink[];
};

const INDENT_TAB_WIDTH = 4;

function quoteDepthOf(quote: string): number {
  let depth = 0;
  for (let i = 0; i < quote.length; i++) if (quote[i] === '>') depth++;
  return depth;
}

function indentWidthOf(s: string): number {
  let width = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += INDENT_TAB_WIDTH;
    else break;
  }
  return width;
}

/**
 * Extract note-links from a line that remain visible after markdown stripping
 * (so links inside `||spoilers||`, code spans, `![[embeds]]`, or escaped `\[[`
 * are excluded). Uses a private-use sentinel around `stripToPlainText`.
 */
function visibleNoteLinks(text: string): TaskLink[] {
  if (!text || !text.includes('[[')) return [];
  const raw = splitNoteLinkSegments(text);
  const links: TaskLink[] = [];
  let code = 0xe100;
  while (text.includes(String.fromCharCode(code)) || text.includes(String.fromCharCode(code + 1))) {
    code += 2;
  }
  const open = String.fromCharCode(code);
  const close = String.fromCharCode(code + 1);
  let masked = '';
  for (const seg of raw) {
    if (seg.kind === 'link') {
      const idx = links.length;
      links.push(seg.label ? { target: seg.target, label: seg.label } : { target: seg.target });
      masked += `${open}${idx}${close}`;
    } else {
      masked += seg.text;
    }
  }
  if (links.length === 0) return [];
  const stripped = stripToPlainText(masked);
  if (!stripped) return [];
  const out: TaskLink[] = [];
  let cursor = 0;
  for (let at = stripped.indexOf(open, cursor); at !== -1; at = stripped.indexOf(open, cursor)) {
    const end = stripped.indexOf(close, at + 1);
    if (end === -1) break;
    const link = links[Number(stripped.slice(at + 1, end))];
    if (link) out.push(link);
    cursor = end + 1;
  }
  return out;
}

/** Indented prose lines belonging to the task at `lineIdx` (stopping before any
 *  nested task item, outer/sibling line, or enclosing blockquote exit). */
function taskContinuationLines(
  lines: string[],
  prose: boolean[],
  lineIdx: number,
  taskQDepth: number,
  taskIndent: number,
): string[] {
  const out: string[] = [];
  for (let j = lineIdx + 1; j < lines.length; j++) {
    const line = lines[j]!;
    const q = line.match(QUOTE_PREFIX)![0];
    const qDepth = quoteDepthOf(q);
    const rest = line.slice(q.length);
    if (rest.trim() === '') {
      if (qDepth < taskQDepth) break;
      continue;
    }
    if (qDepth !== taskQDepth) break;
    if (indentWidthOf(rest) <= taskIndent) break;
    if (prose[j] && matchTask(line)) break;
    if (prose[j]) out.push(rest);
  }
  return out;
}

/**
 * Extract every task line from a single note body.
 */
function extractTasksFromNote(note: LocalNote): TaskItem[] {
  if (!note.body) return [];
  const out: TaskItem[] = [];
  const lines = note.body.split(/\r?\n/);
  // The notes list's own derivation, so a titleless note is called the same
  // thing in both places - and so the group header cannot print raw markdown
  // or HTML, which the hand-rolled first-line copy that used to live here did.
  const title = deriveDisplayTitle(note);
  const prose = outsideFences(lines);
  for (let i = 0; i < lines.length; i++) {
    const m = prose[i] ? matchTask(lines[i]!) : null;
    if (!m) continue;
    const text = taskText(m[4]);
    const reminder = extractTaskReminder(text) ?? undefined;
    const priority = extractTaskPriority(text) ?? undefined;
    const done = extractTaskDone(text) ?? undefined;
    const subLines = taskContinuationLines(lines, prose, i, quoteDepthOf(m.quote), indentWidthOf(m[1] ?? ''));
    const mediaChunk = subLines.length > 0 ? `${m[4] ?? ''}\n${subLines.join('\n')}` : (m[4] ?? '');
    const files = mediaChunk.includes('pn:file/') ? fileCount(mediaChunk) : 0;
    const pictures = mediaChunk.includes('![') ? pictureCount(mediaChunk) : 0;
    let links: TaskLink[] | undefined;
    if (mediaChunk.includes('[[')) {
      const seen = new Set<string>();
      const found: TaskLink[] = [];
      for (const candidate of [text, ...subLines]) {
        for (const link of visibleNoteLinks(candidate)) {
          const key = noteLinkKey(link.target);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          found.push(link);
        }
      }
      if (found.length > 0) links = found;
    }
    out.push({
      noteId: note.id,
      noteTitle: title,
      lineIdx: i,
      text,
      checked: m[3] === 'x' || m[3] === 'X',
      editedAt: editedAtOf(note),
      ...(reminder ? { reminder } : {}),
      ...(priority ? { priority } : {}),
      ...(done ? { done } : {}),
      ...(files > 0 ? { files } : {}),
      ...(pictures > 0 ? { pictures } : {}),
      ...(links ? { links } : {}),
    });
  }
  return out;
}

/**
 * Extract tasks across a set of notes. Caller is expected to pass the
 * active (non-trashed) notes. Trashed notes' tasks don't show up in the
 * Tasks view - if you trashed the note, you trashed its tasks too.
 */
const parsedTasks = new WeakMap<LocalNote, { body: string; title: string | null | undefined; editedAt: string; locale: string; tasks: TaskItem[] }>();

export function extractAllTasks(notes: LocalNote[]): TaskItem[] {
  const all: TaskItem[] = [];
  const locale = activeLocale();
  for (const n of notes) {
    const editedAt = editedAtOf(n);
    let parsed = parsedTasks.get(n);
    if (!parsed || parsed.body !== n.body || parsed.title !== n.title || parsed.editedAt !== editedAt || parsed.locale !== locale) {
      parsed = { body: n.body, title: n.title, editedAt, locale, tasks: extractTasksFromNote(n) };
      parsedTasks.set(n, parsed);
    }
    for (const t of parsed.tasks) all.push(t);
  }
  return all;
}

/**
 * The Tasks pillar's note list: notes that carry task lines, plus notes
 * typed 'task' (so a task note stays visible once its last checkbox is
 * removed rather than becoming a ghost). Narrowed by the search box, the
 * "tasks from notes" switch and the read-only / PIN-protected toggles,
 * ordered by the shared notes comparator.
 *
 * Lives here rather than inside TasksList because NotesView derives the
 * same list to drive multi-select (shift-range, select-all). The two
 * hand-rolled copies had drifted apart on filtering, folder scope and
 * order, so multi-select could address rows the user could not see; one
 * selector makes them identical by construction.
 *
 * `isGated` is the view's lock predicate. A note the PIN guards right now
 * matches the search by its title alone, because its body is past the gate.
 */
export function selectTaskNotes(
  activeNotes: LocalNote[],
  allTasks: TaskItem[],
  search: string,
  listPrefs: ListPrefs,
  isGated: (n: LocalNote) => boolean,
): LocalNote[] {
  const q = search.trim();
  const withTasks = new Set<string>();
  for (const t of allTasks) withTasks.add(t.noteId);
  let matching = activeNotes.filter(
    (n) => withTasks.has(n.id) || n.type === 'task'
  );
  // A note typed 'task' is a list the user made in this pillar; anything else
  // in here is an ordinary note that happens to carry a checkbox. The switch
  // keeps the second kind out, so a recipe does not sit among the to-dos.
  if (!listPrefs.showNoteTasks) matching = matching.filter((n) => n.type === 'task');
  if (!listPrefs.showLocked) matching = matching.filter((n) => n.locked !== 1);
  if (!listPrefs.showProtected)
    matching = matching.filter((n) => n.pinProtected !== 1);
  if (q) {
    const match = queryMatchesFields(q);
    matching = matching.filter((n) => match(isGated(n) ? [n.title ?? '', ...n.tags] : [n.title ?? '', ...n.tags, n.body]));
  }
  const sorted = matching.slice().sort((a, b) => compareNotes(a, b, listPrefs));
  if (!q) {
    return orderNotesForGroup(sorted, {
      view: 'tasks',
      listPrefs,
      now: parseDay(toLocalIso(new Date())),
      isGated,
      viewOrder: getViewOrder(),
      folderNames: getFolderGroupLabels(),
    });
  }
  return sorted;
}

/** A task line's text the way the Tasks view shows it. */
const taskText = (rest: string | undefined) => (rest ?? '').replace(/&nbsp;/g, ' ').trim();

/**
 * Flip the checked state on a single task line, writing `done` as its
 * `:done[...]` stamp when ticking and taking the stamp off when unticking.
 * Returns the new body, or null if the target line doesn't hold the task
 * `text` anymore (e.g. the user, or another device, edited the note between
 * render and click).
 */
export function setTaskCheckedInBody(
  body: string,
  lineIdx: number,
  checked: boolean,
  text: string,
  done: TaskDone | null = taskDoneNow(),
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  if (line == null || !outsideFences(lines)[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== text) return null;
  const [, indent, marker, , rest] = m;
  const stamped = replaceTaskDoneInText(rest ?? '', checked ? done : null);
  lines[lineIdx] = `${m.quote}${indent}${marker} [${checked ? 'x' : ' '}] ${stamped}`.replace(/\s+$/, '');
  return lines.join('\n');
}

/**
 * The task in `note` that `task` was drawn from: the line with the same text
 * and state nearest to its old line, or null when none is left. A list drawn
 * from an older copy of the note (Home's widget reads the notes array, which
 * takes the editor's typing only on a flush) can point at a line that moved.
 */
export function relocateTask(task: TaskItem, note: LocalNote): TaskItem | null {
  let best: TaskItem | null = null;
  for (const t of extractAllTasks([note])) {
    if (t.text !== task.text || t.checked !== task.checked) continue;
    if (!best || Math.abs(t.lineIdx - task.lineIdx) < Math.abs(best.lineIdx - task.lineIdx)) best = t;
  }
  return best;
}

/**
 * Whether "Uncheck all items" has work to do in this body: more than one task
 * line, and at least one of them checked. A note with a single task gets no
 * row, because its own checkbox already does the job.
 */
export function canUncheckAllTasks(body: string): boolean {
  let tasks = 0;
  let checked = false;
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  for (const [i, line] of lines.entries()) {
    const m = prose[i] ? matchTask(line) : null;
    if (!m) continue;
    tasks++;
    if (m[3] !== ' ') checked = true;
  }
  return tasks > 1 && checked;
}

/** The body with every task line unchecked and its done stamp taken off;
 *  other lines are left as they are. Any task-only Completed fold is unwrapped
 *  back into the list above it so no Completed section is left full of open tasks. */
function uncheckAllTasksInBody(body: string): string {
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  const unchecked = lines
    .map((line, i) => {
      const m = prose[i] ? matchTask(line) : null;
      if (!m || m[3] === ' ') return line;
      const [, indent, marker, , rest] = m;
      return `${m.quote}${indent}${marker} [ ] ${replaceTaskDoneInText(rest ?? '', null)}`.replace(/\s+$/, '');
    })
    .join('\n');
  return unwrapTaskOnlyCompletedFolds(unchecked);
}

/**
 * Uncheck every task in a note, starting from `body`, which the caller takes
 * from the open editor so that text still in its save delay is kept. Returns
 * the body written, or null when nothing was: the note is gone, takes no
 * edits (see `takesTaskEdit`), or no longer holds `body` (see writeFromBody).
 */
export async function uncheckAllTasksInNote(
  noteId: string,
  body: string,
  isGated: (n: LocalNote) => boolean,
): Promise<string | null> {
  const note = await getNote(noteId);
  if (!note || !takesTaskEdit(note, isGated)) return null;
  return writeFromBody(note.id, body, uncheckAllTasksInBody(body));
}

/**
 * Write `next`, made from `body`, only while the row still holds `body`. The
 * caller read `body` from the editor or the notes array, and a pull that
 * stored another device's version since then must not be overwritten by a
 * rewrite of the version before it (#497). The editor's own pending save is
 * queued ahead of this write, so a body still in its save delay is the row's
 * body by the time this runs.
 */
async function writeFromBody(id: string, body: string, next: string): Promise<string | null> {
  const written = await updateNoteFrom(id, (current) => (current.body === body ? { body: next } : null));
  return written ? next : null;
}

/**
 * One item of a markdown task list: its own line, and every line below it that
 * belongs to it (sub-tasks, a wrapped paragraph, blank lines in a loose list).
 * `line` is the head's index in the body as written, so a caller can name an
 * item it found with `extractAllTasks`.
 */
type TaskNode = { head: string; rest: string[]; checked: boolean; line: number };

/**
 * For each line of a body, whether it is outside every code fence and not a
 * fence line itself, so it can be a task. Every reader of task lines asks
 * this, so the Tasks pane, the footer count and the rewrites agree. Fences
 * inside a list item are indented, so any indent opens one here.
 */
function outsideFences(lines: readonly string[]): boolean[] {
  let fence: Fence | null = null;
  return lines.map((quoted) => {
    // A fence inside a quote or a callout is a fence too.
    const line = quoted.slice(quoted.match(QUOTE_PREFIX)![0].length);
    const step = nextFence(fence, line, Infinity);
    fence = step.fence;
    return !step.isFence && fence === null;
  });
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/**
 * Rewrite every task list in a body, at every depth, through `fn`. A list is a
 * run of task lines at one indent; the lines indented deeper than the run
 * travel with the item above them, so a sub-task never leaves its parent and
 * two lists split by other text are two lists. Lines inside a code fence are
 * never read as tasks. Delete, sort and the Tasks pane's move all go through
 * here, so the three agree on what a list is.
 */
function mapTaskLists(body: string, fn: (items: TaskNode[]) => TaskNode[]): string {
  return mapBlock(body.split(/\r?\n/), 0, fn).join('\n');
}

function mapBlock(lines: string[], offset: number, fn: (items: TaskNode[]) => TaskNode[]): string[] {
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

/** How many task lines a body holds, and how many of them are checked. */
export function countTasks(body: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  for (const [i, line] of lines.entries()) {
    if (!prose[i]) continue;
    const m = matchTask(line);
    if (!m) continue;
    total++;
    if (m[3] !== ' ') done++;
  }
  return { done, total };
}

/**
 * The body with every checked task removed, together with what hangs under it:
 * a checked parent takes its sub-tasks along, so nothing is left behind one
 * level up. Unchecked tasks keep their order. Any Completed fold left empty
 * after its checked items are deleted is pruned too.
 */
export function deleteCheckedTasksInBody(body: string): string {
  return pruneEmptyCompletedFolds(mapTaskLists(body, (items) => items.filter((it) => !it.checked)));
}

/** The body with each task list in the order open first, checked after, and
 *  otherwise unchanged. With `groupChecked`, checked top-level items move into
 *  a single collapsible Completed fold (`> [!fold|completed]+ Completed`) at
 *  the bottom of the container and unchecked items inside one move back out. */
export function sortTasksByStatusInBody(
  body: string,
  groupChecked = false,
  completedTitle = 'Completed',
): string {
  const sorted = mapTaskLists(body, (items) => [
    ...items.filter((it) => !it.checked),
    ...items.filter((it) => it.checked),
  ]);
  return groupChecked ? sortGroupedCompletedFolds(sorted, completedTitle) : sorted;
}

/** Whether "Delete checked items" has work to do: one checked task is enough. */
export function canDeleteCheckedTasks(body: string): boolean {
  return countTasks(body).done > 0;
}

/** Whether "Sort items by status" would change anything: some list holds an
 *  open task below a checked one, or (when `groupChecked` is on) a top-level
 *  checked task sits outside a Completed fold or an open task sits inside one. */
export function canSortTasksByStatus(body: string, groupChecked = false): boolean {
  let unsorted = false;
  mapTaskLists(body, (items) => {
    let seenChecked = false;
    for (const it of items) {
      if (it.checked) seenChecked = true;
      else if (seenChecked) unsorted = true;
    }
    return items;
  });
  if (unsorted) return true;
  if (!groupChecked) return false;
  return hasUngroupedStatusTasks(body);
}

/**
 * The item whose head is `lineIdx`, moved to the edge of its list's open group:
 * just after the last unchecked sibling. A task just checked lands at the top
 * of the checked ones and a task just unchecked at the end of the open ones,
 * which is the move the editor makes (moveTaskToGroupEdge in
 * editorTasks.ts).
 */
export function moveTaskToGroupEdgeInBody(body: string, lineIdx: number): string {
  return mapTaskLists(body, (items) => {
    const self = items.findIndex((it) => it.line === lineIdx);
    if (self < 0) return items;
    const others = items.filter((_, k) => k !== self);
    let lastOpen = -1;
    others.forEach((it, k) => { if (!it.checked) lastOpen = k; });
    others.splice(lastOpen + 1, 0, items[self]!);
    return others;
  });
}

/* ------------------------------------------------------------------ */
/* Collapsible Completed fold grouping (Markdown equivalent of        */
/* moveTaskOnToggle in editorTasks.ts)                                */
/* ------------------------------------------------------------------ */

const COMPLETED_FOLD_OPEN = new RegExp(
  `^>\\s?\\[!(?:fold|toggle|details|collapse)\\|${COMPLETED_FOLD_META}\\]([+-]?)(?:\\s?(.*))?$`,
  'i',
);
const KANBAN_BOARD_OPEN = /^>\s?\[!kanban(?:\|([\w-]+))?\][+-]?/i;
const KANBAN_COLUMN_OPEN = /^>\s?\[!column(?:\|([\w-]+))?\][+-]?/i;

type MdBlock =
  | { kind: 'taskList'; items: TaskNode[]; gaps: string[][]; start: number; end: number }
  | { kind: 'completedFold'; header: string; body: string[]; start: number; end: number }
  | { kind: 'quote'; isKanbanColumn: boolean; lines: string[]; start: number; end: number }
  | { kind: 'blank'; lines: string[]; start: number; end: number }
  | { kind: 'other'; lines: string[]; start: number; end: number };

const quoteInner = (lines: string[]) => lines.map((l) => (l === '' ? '>' : `> ${l}`));
const stripQuote = (lines: string[]) => lines.map((l) => l.replace(/^>[ \t]?/, ''));

/** Parse a level's lines into contiguous blocks so top-level task lists and
 *  their adjacent `> [!fold|completed]` folds can be inspected and rewritten
 *  without index drift. */
function parseMdBlocks(lines: string[], offset: number): MdBlock[] {
  const blocks: MdBlock[] = [];
  const prose = outsideFences(lines);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      const start = i;
      while (i < lines.length && lines[i]!.trim() === '') i++;
      blocks.push({ kind: 'blank', lines: lines.slice(start, i), start: offset + start, end: offset + i });
      continue;
    }
    if (line.startsWith('>')) {
      const start = i;
      while (i < lines.length && lines[i]!.startsWith('>')) i++;
      const raw = lines.slice(start, i);
      if (COMPLETED_FOLD_OPEN.test(raw[0]!)) {
        blocks.push({
          kind: 'completedFold',
          header: raw[0]!,
          body: stripQuote(raw.slice(1)),
          start: offset + start,
          end: offset + i,
        });
      } else {
        blocks.push({
          kind: 'quote',
          isKanbanColumn: KANBAN_COLUMN_OPEN.test(raw[0]!),
          lines: raw,
          start: offset + start,
          end: offset + i,
        });
      }
      continue;
    }
    if (prose[i] && TASK_LINE.test(line) && indentOf(line) === 0) {
      const start = i;
      const items: TaskNode[] = [];
      const gaps: string[][] = [];
      while (i < lines.length) {
        const head = lines[i]!;
        if (!TASK_LINE.test(head) || indentOf(head) !== 0) break;
        const m = head.match(TASK_LINE)!;
        const item: TaskNode = { head, rest: [], checked: m[3] !== ' ', line: offset + i };
        i++;
        while (i < lines.length) {
          const next = lines[i]!;
          if (next.trim() === '') {
            let j = i + 1;
            while (j < lines.length && lines[j]!.trim() === '') j++;
            const after = lines[j];
            const continues =
              after != null &&
              (indentOf(after) > 0 || (TASK_LINE.test(after) && indentOf(after) === 0));
            if (!continues) break;
            item.rest.push(...lines.slice(i, j));
            i = j;
            continue;
          }
          if (indentOf(next) <= 0) break;
          item.rest.push(next);
          i++;
        }
        let end = item.rest.length;
        while (end > 0 && item.rest[end - 1]!.trim() === '') end--;
        gaps.push(item.rest.slice(end));
        item.rest = item.rest.slice(0, end);
        items.push(item);
      }
      blocks.push({ kind: 'taskList', items, gaps, start: offset + start, end: offset + i });
      continue;
    }
    const start = i;
    i++;
    blocks.push({ kind: 'other', lines: [line], start: offset + start, end: offset + i });
  }
  return blocks;
}

function renderTaskListBlock(items: TaskNode[], gaps: string[][]): string[] {
  const out: string[] = [];
  items.forEach((it, k) => {
    out.push(it.head, ...it.rest);
    if (k < items.length - 1) out.push(...(gaps[k] ?? []));
  });
  return out;
}

function renderMdBlocks(blocks: MdBlock[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.kind === 'taskList') out.push(...renderTaskListBlock(b.items, b.gaps));
    else if (b.kind === 'completedFold') out.push(b.header, ...quoteInner(b.body));
    else out.push(...b.lines);
  }
  return out;
}

/** Prepend `moved` task items to the top of a Completed fold's first task list
 *  (or right at the top of its body if it has no task list yet). */
function prependTasksToFoldBody(body: string[], moved: TaskNode[]): string[] {
  const inner = parseMdBlocks(body, 0);
  const firstList = inner.find((b): b is Extract<MdBlock, { kind: 'taskList' }> => b.kind === 'taskList');
  if (firstList) {
    firstList.items.unshift(...moved);
    firstList.gaps.unshift(...moved.map(() => []));
    return renderMdBlocks(inner);
  }
  const hasNonBlank = inner.some((b) => b.kind !== 'blank');
  const next: MdBlock[] = [
    { kind: 'taskList', items: [...moved], gaps: moved.map(() => []), start: 0, end: 0 },
  ];
  if (hasNonBlank) {
    next.push({ kind: 'blank', lines: [''], start: 0, end: 0 });
    next.push(...inner.filter((b, idx) => !(idx === 0 && b.kind === 'blank')));
  }
  return renderMdBlocks(next);
}

/** Insert `moved` unchecked items at the end of a task list's open items. */
function insertOpenTasksIntoList(list: Extract<MdBlock, { kind: 'taskList' }>, moved: TaskNode[]) {
  let lastOpen = -1;
  list.items.forEach((it, k) => { if (!it.checked) lastOpen = k; });
  list.items.splice(lastOpen + 1, 0, ...moved);
  list.gaps.splice(lastOpen + 1, 0, ...moved.map(() => []));
}

const NBSP_ONLY_LINE = /^(?:&nbsp;|\u00a0|\s)*$/;
const FOOTNOTE_DEF_START = /^ {0,3}\[\^[^\s\]]+\]:/;
const FOOTNOTE_CONT_LINE = /^(?: {4}|\t)/;
const CALLOUT_HEADER_LINE = /^\[![\w-]+(?:\|[\w-]+)?\][+-]?/i;

function isBlankOrNbspBlock(b: MdBlock): boolean {
  return b.kind === 'blank' || (b.kind === 'other' && b.lines.every((l) => NBSP_ONLY_LINE.test(l)));
}

/** Last Completed fold in `blocks`, or -1. */
function findLastCompletedFoldIdx(blocks: MdBlock[]): number {
  for (let k = blocks.length - 1; k >= 0; k--) {
    if (blocks[k]!.kind === 'completedFold') return k;
  }
  return -1;
}

/** Index where a bottom-of-container Completed fold belongs: after the last
 *  non-blank body block, ahead of trailing blank/&nbsp; paragraphs and any
 *  terminal Markdown footnote definitions. */
function bottomFoldInsertIdx(blocks: MdBlock[]): number {
  let cur = blocks.length;
  while (cur > 0 && isBlankOrNbspBlock(blocks[cur - 1]!)) cur--;
  while (cur > 0) {
    let j = cur - 1;
    while (j >= 0 && blocks[j]!.kind === 'blank') j--;
    if (j < 0) break;
    let k = j;
    while (k >= 0) {
      const blk = blocks[k]!;
      if (blk.kind === 'blank') {
        k--;
        continue;
      }
      if (blk.kind === 'other' && blk.lines.length === 1 && FOOTNOTE_CONT_LINE.test(blk.lines[0]!)) {
        k--;
        continue;
      }
      break;
    }
    const head = k >= 0 ? blocks[k] : null;
    if (head?.kind === 'other' && FOOTNOTE_DEF_START.test(head.lines[0]!)) {
      cur = k;
      while (cur > 0 && isBlankOrNbspBlock(blocks[cur - 1]!)) cur--;
      continue;
    }
    break;
  }
  return cur;
}

/** Remove `blocks[idx]` and collapse any double, leading, or trailing blank gap it leaves behind. */
function removeBlockCleanly(blocks: MdBlock[], idx: number): void {
  blocks.splice(idx, 1);
  if (idx > 0 && idx < blocks.length && blocks[idx - 1]!.kind === 'blank' && blocks[idx]!.kind === 'blank') {
    blocks.splice(idx, 1);
  }
  if (
    idx === 1 &&
    blocks.length > 2 &&
    blocks[0]!.kind === 'other' &&
    CALLOUT_HEADER_LINE.test(blocks[0]!.lines[0]!) &&
    blocks[1]!.kind === 'blank'
  ) {
    blocks.splice(1, 1);
  }
  if (idx === 0 && blocks[0]?.kind === 'blank') {
    blocks.splice(0, 1);
  }
  if (blocks.length > 0 && idx >= blocks.length && blocks[blocks.length - 1]!.kind === 'blank') {
    blocks.pop();
  }
}

/** Insert `foldBlock` at the bottom of `blocks` (before trailing blanks and footnotes) with clean blank separators. */
function insertFoldAtBottom(blocks: MdBlock[], foldBlock: MdBlock): void {
  const dest = bottomFoldInsertIdx(blocks);
  if (dest === 0) {
    blocks.splice(0, 0, foldBlock);
    if (blocks.length > 1 && blocks[1]!.kind !== 'blank') {
      blocks.splice(1, 0, { kind: 'blank', lines: [''], start: 0, end: 0 });
    }
    return;
  }
  const hasBlankBefore = blocks[dest - 1]!.kind === 'blank';
  const toInsert: MdBlock[] = hasBlankBefore
    ? [foldBlock]
    : [{ kind: 'blank', lines: [''], start: 0, end: 0 }, foldBlock];
  if (dest < blocks.length && blocks[dest]!.kind !== 'blank') {
    toInsert.push({ kind: 'blank', lines: [''], start: 0, end: 0 });
  }
  blocks.splice(dest, 0, ...toInsert);
}

/** Find the index of the previous non-blank block, skipping blank blocks. */
function prevNonBlankIdx(blocks: MdBlock[], from: number): number {
  let i = from - 1;
  while (i >= 0 && blocks[i]!.kind === 'blank') i--;
  return i;
}

function moveTaskToGroupEdgeInLines(lines: string[], offset: number, targetLine: number): string[] {
  return mapBlock(lines, offset, (items) => {
    const self = items.findIndex((it) => it.line === targetLine);
    if (self < 0) return items;
    const others = items.filter((_, k) => k !== self);
    let lastOpen = -1;
    others.forEach((it, k) => { if (!it.checked) lastOpen = k; });
    others.splice(lastOpen + 1, 0, items[self]!);
    return others;
  });
}

function groupTaskInLines(
  lines: string[],
  offset: number,
  targetLine: number,
  checked: boolean,
  completedTitle: string,
): string[] {
  const blocks = parseMdBlocks(lines, offset);

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (targetLine < b.start || targetLine >= b.end) continue;

    if (b.kind === 'quote') {
      const inner = stripQuote(b.lines);
      const nextInner = b.isKanbanColumn
        ? moveTaskToGroupEdgeInLines(inner, b.start, targetLine)
        : groupTaskInLines(inner, b.start, targetLine, checked, completedTitle);
      b.lines = quoteInner(nextInner);
      return renderMdBlocks(blocks);
    }

    if (b.kind === 'taskList') {
      const self = b.items.findIndex((it) => it.line === targetLine);
      if (self < 0) {
        // Nested sub-task: sink within its own sub-list and never leave its parent.
        return moveTaskToGroupEdgeInLines(lines, offset, targetLine);
      }
      if (!checked) {
        // Unchecked inside an ordinary list: move to the open/done boundary in place.
        return moveTaskToGroupEdgeInLines(lines, offset, targetLine);
      }
      const [moved] = b.items.splice(self, 1);
      b.gaps.splice(self, 1);
      const foldIdx = findLastCompletedFoldIdx(blocks);

      if (foldIdx >= 0) {
        const fold = blocks[foldIdx]! as Extract<MdBlock, { kind: 'completedFold' }>;
        fold.body = prependTasksToFoldBody(fold.body, [moved!]);
        if (b.items.length === 0) removeBlockCleanly(blocks, i);
        return renderMdBlocks(blocks);
      }

      const foldBlock: MdBlock = {
        kind: 'completedFold',
        header: `> [!fold|${COMPLETED_FOLD_META}]+ ${completedTitle}`,
        body: [moved!.head, ...moved!.rest],
        start: 0,
        end: 0,
      };
      if (b.items.length === 0) removeBlockCleanly(blocks, i);
      insertFoldAtBottom(blocks, foldBlock);
      return renderMdBlocks(blocks);
    }

    if (b.kind === 'completedFold') {
      if (checked) {
        // Checking an item already inside a Completed fold: keep it in the fold.
        const nextBody = moveTaskToGroupEdgeInLines(b.body, b.start + 1, targetLine);
        b.body = nextBody;
        return renderMdBlocks(blocks);
      }
      const inner = parseMdBlocks(b.body, b.start + 1);
      let moved: TaskNode | null = null;
      for (let j = 0; j < inner.length; j++) {
        const ib = inner[j]!;
        if (ib.kind !== 'taskList') continue;
        const self = ib.items.findIndex((it) => it.line === targetLine);
        if (self < 0) continue;
        moved = ib.items.splice(self, 1)[0]!;
        ib.gaps.splice(self, 1);
        if (ib.items.length === 0) inner.splice(j, 1);
        break;
      }
      if (!moved) {
        // Nested sub-task inside a checked parent inside Completed: keep inside parent.
        b.body = moveTaskToGroupEdgeInLines(b.body, b.start + 1, targetLine);
        return renderMdBlocks(blocks);
      }

      const foldStillHasContent = inner.some((ib) => ib.kind !== 'blank');
      b.body = foldStillHasContent ? renderMdBlocks(inner) : [];

      const prevIdx = prevNonBlankIdx(blocks, i);
      const prevBlock = prevIdx >= 0 ? blocks[prevIdx]! : null;
      if (prevBlock?.kind === 'taskList') {
        insertOpenTasksIntoList(prevBlock, [moved]);
        if (!foldStillHasContent) removeBlockCleanly(blocks, i);
        return renderMdBlocks(blocks);
      }

      const freshList: MdBlock = {
        kind: 'taskList',
        items: [moved],
        gaps: [[]],
        start: 0,
        end: 0,
      };
      if (!foldStillHasContent) {
        blocks.splice(i, 1, freshList);
      } else {
        blocks.splice(i, 0, freshList, { kind: 'blank', lines: [''], start: 0, end: 0 });
      }
      return renderMdBlocks(blocks);
    }
  }

  return lines;
}

/**
 * Markdown twin of `moveTaskOnToggle(..., true)` in `editorTasks.ts`: moves a
 * checked top-level task into the container's single `> [!fold|completed]+ Completed`
 * fold at the bottom, or moves an unchecked task back out of one into its list above.
 */
/** True when a Markdown task node is an empty Kanban placeholder (`- [ ] &nbsp;`). */
function isEmptyTaskNode(node: TaskNode): boolean {
  if (node.rest.length > 0) return false;
  const m = node.head.match(TASK_LINE);
  return !!m && taskText(m[4]) === '';
}

/**
 * Markdown equivalent of `syncKanbanCardOnToggle` (kanban.ts): when `targetLine`
 * is a top-level card on a Kanban board with Done-column sync enabled, moves
 * that card to the top of the Done column when checked, or to the open group
 * of the first non-Done column when unchecked from Done. Returns null when no
 * cross-column move applies.
 */
function syncKanbanTaskInLines(
  lines: string[],
  offset: number,
  targetLine: number,
  checked: boolean,
): string[] | null {
  const blocks = parseMdBlocks(lines, offset);
  for (const b of blocks) {
    if (targetLine < b.start || targetLine >= b.end) continue;
    if (b.kind !== 'quote') return null;
    const boardMatch = b.lines[0]?.match(KANBAN_BOARD_OPEN);
    if (!boardMatch) {
      const inner = stripQuote(b.lines);
      const nextInner = syncKanbanTaskInLines(inner, b.start, targetLine, checked);
      if (!nextInner) return null;
      b.lines = quoteInner(nextInner);
      return renderMdBlocks(blocks);
    }
    if (!parseKanbanMeta(boardMatch[1] ?? null).syncDone) return null;

    const boardInner = stripQuote(b.lines);
    const boardBlocks = parseMdBlocks(boardInner, b.start);
    type ColBlock = Extract<MdBlock, { kind: 'quote' }>;
    const cols: { block: ColBlock; done: boolean }[] = [];
    for (const cb of boardBlocks) {
      if (cb.kind !== 'quote') continue;
      const cm = cb.lines[0]?.match(KANBAN_COLUMN_OPEN);
      if (cm) cols.push({ block: cb, done: isColumnMarkedDone(cm[1] ?? null) });
    }
    if (cols.length < 2) return null;
    const srcIdx = cols.findIndex((c) => targetLine >= c.block.start && targetLine < c.block.end);
    if (srcIdx < 0) return null;
    const explicitDone = cols.findIndex((c) => c.done);
    const doneIdx = explicitDone >= 0 ? explicitDone : cols.length - 1;
    let dstIdx = -1;
    if (checked && srcIdx !== doneIdx) dstIdx = doneIdx;
    else if (!checked && srcIdx === doneIdx) dstIdx = doneIdx === 0 ? 1 : 0;
    else return null;

    const srcCol = cols[srcIdx]!.block;
    const srcInner = stripQuote(srcCol.lines);
    const srcBlocks = parseMdBlocks(srcInner, srcCol.start);
    let moved: TaskNode | null = null;
    for (let i = 0; i < srcBlocks.length; i++) {
      const sb = srcBlocks[i]!;
      if (sb.kind !== 'taskList') continue;
      const self = sb.items.findIndex((it) => it.line === targetLine);
      if (self < 0) continue;
      moved = sb.items.splice(self, 1)[0]!;
      sb.gaps.splice(self, 1);
      if (sb.items.length === 0) {
        const hasOtherContent = srcBlocks.some((other, idx) => idx > 0 && idx !== i && other.kind !== 'blank');
        if (hasOtherContent) {
          srcBlocks.splice(i, 1);
        } else {
          sb.items.push({ head: '- [ ] &nbsp;', rest: [], checked: false, line: -1 });
          sb.gaps.push([]);
        }
      }
      break;
    }
    if (!moved) return null;
    srcCol.lines = quoteInner(renderMdBlocks(srcBlocks));

    const dstCol = cols[dstIdx]!.block;
    const dstInner = stripQuote(dstCol.lines);
    const dstBlocks = parseMdBlocks(dstInner, dstCol.start);
    const dstList = dstBlocks.find((db): db is Extract<MdBlock, { kind: 'taskList' }> => db.kind === 'taskList');
    if (dstList) {
      if (dstList.items.length === 1 && isEmptyTaskNode(dstList.items[0]!)) {
        dstList.items.length = 0;
        dstList.gaps.length = 0;
      }
      let at = checked ? 0 : dstList.items.length;
      if (!checked) {
        const firstDone = dstList.items.findIndex((it) => it.checked);
        if (firstDone >= 0) at = firstDone;
      }
      dstList.items.splice(at, 0, moved);
      dstList.gaps.splice(at, 0, []);
    } else {
      dstBlocks.push({ kind: 'taskList', items: [moved], gaps: [[]], start: 0, end: 0 });
    }
    dstCol.lines = quoteInner(renderMdBlocks(dstBlocks));

    b.lines = quoteInner(renderMdBlocks(boardBlocks));
    return renderMdBlocks(blocks);
  }
  return null;
}

export function syncKanbanTaskInBody(body: string, lineIdx: number, checked: boolean): string | null {
  const next = syncKanbanTaskInLines(body.split(/\r?\n/), 0, lineIdx, checked);
  return next ? next.join('\n') : null;
}

export function groupTaskInBody(
  body: string,
  lineIdx: number,
  checked: boolean,
  completedTitle = 'Completed',
): string {
  return groupTaskInLines(body.split(/\r?\n/), 0, lineIdx, checked, completedTitle).join('\n');
}

function pruneEmptyCompletedFoldsInLines(lines: string[]): string[] {
  const blocks = parseMdBlocks(lines, 0);
  const out: MdBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind === 'quote') {
      b.lines = quoteInner(pruneEmptyCompletedFoldsInLines(stripQuote(b.lines)));
      out.push(b);
      continue;
    }
    if (b.kind === 'completedFold') {
      const hasContent = b.body.some((l) => l.trim() !== '');
      if (!hasContent) {
        // Drop a separating blank block immediately before the removed fold
        // when it would become trailing or double-blank.
        if (out.length > 0 && out[out.length - 1]!.kind === 'blank') {
          const next = blocks[i + 1];
          if (!next || next.kind === 'blank') out.pop();
        }
        continue;
      }
      out.push(b);
      continue;
    }
    out.push(b);
  }
  return renderMdBlocks(out);
}

function pruneEmptyCompletedFolds(body: string): string {
  return pruneEmptyCompletedFoldsInLines(body.split(/\r?\n/)).join('\n');
}

function unwrapTaskOnlyCompletedFoldsInLines(lines: string[]): string[] {
  const blocks = parseMdBlocks(lines, 0);
  const out: MdBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind === 'quote') {
      b.lines = quoteInner(unwrapTaskOnlyCompletedFoldsInLines(stripQuote(b.lines)));
      out.push(b);
      continue;
    }
    if (b.kind === 'completedFold') {
      const inner = parseMdBlocks(b.body, 0);
      const taskLists = inner.filter((ib): ib is Extract<MdBlock, { kind: 'taskList' }> => ib.kind === 'taskList');
      const onlyTasks = taskLists.length > 0 && inner.every((ib) => ib.kind === 'taskList' || ib.kind === 'blank');
      if (onlyTasks) {
        const items = taskLists.flatMap((tl) => tl.items);
        const gaps = taskLists.flatMap((tl) => tl.gaps);
        const prevIdx = prevNonBlankIdx(out, out.length);
        const prev = prevIdx >= 0 ? out[prevIdx]! : null;
        if (prev?.kind === 'taskList') {
          prev.items.push(...items);
          prev.gaps.push(...gaps);
          // Drop blank separator between prev taskList and the unwrapped fold.
          out.splice(prevIdx + 1);
        } else {
          out.push({ kind: 'taskList', items, gaps, start: 0, end: 0 });
        }
        continue;
      }
    }
    out.push(b);
  }
  return renderMdBlocks(out);
}

function unwrapTaskOnlyCompletedFolds(body: string): string {
  return unwrapTaskOnlyCompletedFoldsInLines(body.split(/\r?\n/)).join('\n');
}

function foldHasTasks(b: Extract<MdBlock, { kind: 'completedFold' }>): boolean {
  return parseMdBlocks(b.body, 0).some((ib) => ib.kind === 'taskList' && ib.items.length > 0);
}

function hasUngroupedStatusTasksInLines(lines: string[]): boolean {
  const blocks = parseMdBlocks(lines, 0);
  const foldIndices: number[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind === 'taskList' && b.items.some((it) => it.checked)) return true;
    if (b.kind === 'completedFold') {
      foldIndices.push(i);
      const inner = parseMdBlocks(b.body, 0);
      if (inner.some((ib) => ib.kind === 'taskList' && ib.items.some((it) => !it.checked))) return true;
    }
    if (b.kind === 'quote' && !b.isKanbanColumn) {
      if (hasUngroupedStatusTasksInLines(stripQuote(b.lines))) return true;
    }
  }
  if (foldIndices.length > 1) {
    for (let k = 0; k < foldIndices.length - 1; k++) {
      const f = blocks[foldIndices[k]!] as Extract<MdBlock, { kind: 'completedFold' }>;
      if (foldHasTasks(f)) return true;
    }
  }
  if (foldIndices.length > 0) {
    const lastFoldIdx = foldIndices[foldIndices.length - 1]!;
    for (let j = lastFoldIdx + 1; j < blocks.length; j++) {
      if (blocks[j]!.kind === 'taskList') return true;
    }
  }
  return false;
}

function hasUngroupedStatusTasks(body: string): boolean {
  return hasUngroupedStatusTasksInLines(body.split(/\r?\n/));
}

function sortGroupedCompletedFoldsInLines(lines: string[], completedTitle: string): string[] {
  const blocks = parseMdBlocks(lines, 0);
  // Recurse into non-Kanban quotes/callouts first.
  for (const b of blocks) {
    if (b.kind === 'quote' && !b.isKanbanColumn) {
      b.lines = quoteInner(sortGroupedCompletedFoldsInLines(stripQuote(b.lines), completedTitle));
    }
  }

  // Pass 1: reopen any unchecked tasks currently sitting inside a Completed fold.
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind !== 'completedFold') continue;
    const inner = parseMdBlocks(b.body, 0);
    const reopened: TaskNode[] = [];
    for (let j = inner.length - 1; j >= 0; j--) {
      const ib = inner[j]!;
      if (ib.kind !== 'taskList') continue;
      const kept: TaskNode[] = [];
      const keptGaps: string[][] = [];
      ib.items.forEach((it, k) => {
        if (!it.checked) reopened.unshift(it);
        else {
          kept.push(it);
          keptGaps.push(ib.gaps[k] ?? []);
        }
      });
      ib.items = kept;
      ib.gaps = keptGaps;
      if (ib.items.length === 0) inner.splice(j, 1);
    }
    if (reopened.length === 0) continue;
    const foldStillHasContent = inner.some((ib) => ib.kind !== 'blank');
    b.body = foldStillHasContent ? renderMdBlocks(inner) : [];
    const prevIdx = prevNonBlankIdx(blocks, i);
    const prevBlock = prevIdx >= 0 ? blocks[prevIdx]! : null;
    if (prevBlock?.kind === 'taskList') {
      insertOpenTasksIntoList(prevBlock, reopened);
      if (!foldStillHasContent) {
        removeBlockCleanly(blocks, i);
        i = prevIdx;
      }
    } else {
      const freshList: MdBlock = {
        kind: 'taskList',
        items: reopened,
        gaps: reopened.map(() => []),
        start: 0,
        end: 0,
      };
      if (!foldStillHasContent) {
        blocks.splice(i, 1, freshList);
      } else {
        blocks.splice(i, 0, freshList, { kind: 'blank', lines: [''], start: 0, end: 0 });
        i += 2;
      }
    }
  }

  // Track whether any taskList sits below the last Completed fold before we strip empty task lists.
  const initialLastFoldIdx = findLastCompletedFoldIdx(blocks);
  const hadTaskBelowLastFold =
    initialLastFoldIdx >= 0 && blocks.slice(initialLastFoldIdx + 1).some((b) => b.kind === 'taskList');

  // Pass 2: collect every checked task from top-level task lists.
  const collectedChecked: TaskNode[] = [];
  for (let i = 0; i < blocks.length; ) {
    const b = blocks[i]!;
    if (b.kind !== 'taskList') {
      i++;
      continue;
    }
    const checked = b.items.filter((it) => it.checked);
    if (checked.length === 0) {
      i++;
      continue;
    }
    const open: TaskNode[] = [];
    const openGaps: string[][] = [];
    b.items.forEach((it, k) => {
      if (!it.checked) {
        open.push(it);
        openGaps.push(b.gaps[k] ?? []);
      }
    });
    collectedChecked.push(...checked);
    if (open.length > 0) {
      b.items = open;
      b.gaps = openGaps;
      i++;
    } else {
      removeBlockCleanly(blocks, i);
    }
  }

  // Pass 3: consolidate all remaining Completed folds + newly checked tasks into one bottom fold.
  const foldRefs = blocks.filter((b): b is Extract<MdBlock, { kind: 'completedFold' }> => b.kind === 'completedFold');
  if (foldRefs.length > 0) {
    const targetFold = foldRefs[foldRefs.length - 1]!;
    const fromEarlier: TaskNode[] = [];
    for (let k = 0; k < foldRefs.length - 1; k++) {
      const earlier = foldRefs[k]!;
      const inner = parseMdBlocks(earlier.body, 0);
      for (let j = inner.length - 1; j >= 0; j--) {
        const ib = inner[j]!;
        if (ib.kind !== 'taskList') continue;
        fromEarlier.unshift(...ib.items);
        removeBlockCleanly(inner, j);
      }
      const stillHasContent = inner.some((ib) => ib.kind !== 'blank');
      if (stillHasContent) {
        earlier.body = renderMdBlocks(inner);
      } else {
        const idx = blocks.indexOf(earlier);
        if (idx >= 0) removeBlockCleanly(blocks, idx);
      }
    }
    const toPrepend = [...fromEarlier, ...collectedChecked];
    if (toPrepend.length > 0) {
      targetFold.body = prependTasksToFoldBody(targetFold.body, toPrepend);
    }
    if (hadTaskBelowLastFold) {
      const curIdx = blocks.indexOf(targetFold);
      if (curIdx >= 0) {
        removeBlockCleanly(blocks, curIdx);
        insertFoldAtBottom(blocks, targetFold);
      }
    }
  } else if (collectedChecked.length > 0) {
    const foldBlock: MdBlock = {
      kind: 'completedFold',
      header: `> [!fold|${COMPLETED_FOLD_META}]+ ${completedTitle}`,
      body: renderTaskListBlock(collectedChecked, collectedChecked.map(() => [])),
      start: 0,
      end: 0,
    };
    insertFoldAtBottom(blocks, foldBlock);
  }

  return renderMdBlocks(blocks);
}

function sortGroupedCompletedFolds(body: string, completedTitle: string): string {
  return sortGroupedCompletedFoldsInLines(body.split(/\r?\n/), completedTitle).join('\n');
}

/**
 * Run a whole-note task transform on the open note, starting from `body`,
 * which the caller takes from the open editor so text still in its save delay
 * is kept. Returns the body written, or null when nothing was: the note is
 * gone, takes no edits (see `takesTaskEdit`), or the transform changed nothing.
 */
async function rewriteTasksInNote(
  noteId: string,
  body: string,
  isGated: (n: LocalNote) => boolean,
  transform: (body: string) => string,
): Promise<string | null> {
  const note = await getNote(noteId);
  if (!note || !takesTaskEdit(note, isGated)) return null;
  const next = transform(body);
  if (next === body) return null;
  return writeFromBody(note.id, body, next);
}

export const deleteCheckedTasksInNote = (noteId: string, body: string, isGated: (n: LocalNote) => boolean) =>
  rewriteTasksInNote(noteId, body, isGated, deleteCheckedTasksInBody);

export const sortTasksByStatusInNote = (
  noteId: string,
  body: string,
  isGated: (n: LocalNote) => boolean,
  groupChecked = false,
  completedTitle = 'Completed',
) => rewriteTasksInNote(noteId, body, isGated, (b) => sortTasksByStatusInBody(b, groupChecked, completedTitle));

/**
 * Append a new unchecked task line to the end of a body (or right ahead of a
 * trailing Completed fold so newly added open tasks stay above Completed). If
 * the body doesn't already end with a blank line, one is inserted so the task
 * doesn't fuse with the previous paragraph.
 */
function appendTaskToBody(body: string, text: string): string {
  const clean = text.trim();
  if (!clean) return body;
  const line = `- [ ] ${clean}`;
  if (!body) return line;
  const trimmed = body.replace(/\s+$/, '');
  const blocks = parseMdBlocks(trimmed.split(/\r?\n/), 0);
  const bottomIdx = bottomFoldInsertIdx(blocks);
  if (bottomIdx > 0 && blocks[bottomIdx - 1]!.kind === 'completedFold') {
    const foldIdx = bottomIdx - 1;
    const prevIdx = prevNonBlankIdx(blocks, foldIdx);
    const newItem: TaskNode = { head: line, rest: [], checked: false, line: -1 };
    if (prevIdx >= 0 && blocks[prevIdx]!.kind === 'taskList') {
      const prevList = blocks[prevIdx]! as Extract<MdBlock, { kind: 'taskList' }>;
      prevList.items.push(newItem);
      prevList.gaps.push([]);
    } else {
      const freshList: MdBlock = { kind: 'taskList', items: [newItem], gaps: [[]], start: 0, end: 0 };
      if (foldIdx === 0) {
        blocks.splice(0, 0, freshList, { kind: 'blank', lines: [''], start: 0, end: 0 });
      } else {
        const hasBlankBefore = blocks[foldIdx - 1]!.kind === 'blank';
        blocks.splice(
          foldIdx,
          0,
          ...(hasBlankBefore ? [] : [{ kind: 'blank' as const, lines: [''], start: 0, end: 0 }]),
          freshList,
          { kind: 'blank', lines: [''], start: 0, end: 0 },
        );
      }
    }
    return `${renderMdBlocks(blocks).join('\n')}\n`;
  }
  // If the last non-empty line is already a task, just append another
  // task line directly - keeps the list contiguous.
  const lastNewline = trimmed.lastIndexOf('\n');
  const lastLine = lastNewline === -1 ? trimmed : trimmed.slice(lastNewline + 1);
  if (TASK_LINE.test(lastLine)) {
    return `${trimmed}\n${line}\n`;
  }
  return `${trimmed}\n\n${line}\n`;
}

/** The empty first task a new task list holds in the formatted editor. */
const EMPTY_TASK = /^(\s*)[-*+]\s+\[ \]\s*(?:&nbsp;)?\s*$/;
/** The empty paragraphs the formatted editor keeps at the end of a body. */
const TRAILING_BLANKS = /(?:\n+&nbsp;)+\s*$/;

/**
 * Add lines to the end of a body: as tasks after the last task line, or as
 * one paragraph. The empty task of a new list takes the first line, and
 * the empty paragraphs at the end stay at the end. Pure, for the switcher's
 * ">>" (Spec: docs/internal/specs/quick-add-prefix.md). Tested in
 * tests/switcherQuery.test.ts.
 */
export function appendLinesToBody(
  body: string,
  lines: string[],
  asTasks: boolean,
  opts?: { rawMarkdown?: boolean },
): string {
  // Typed text, so it shows as typed: "5*3*2" stays a sum, "[[x]]" text, as
  // the editor escapes what is typed in it. Pre-formatted lines from
  // `quickAddToCheckboxLine` already escaped their text and carry `:p` / `:remind`.
  const clean = lines
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (opts?.rawMarkdown ? l : guardMarkdownLineStart(escapeMarkdownText(l))));
  if (!clean.length) return body;
  const tail = body.match(TRAILING_BLANKS)?.[0] ?? '';
  let out = body.slice(0, body.length - tail.length).replace(/\s+$/, '');
  if (!asTasks) {
    const para = clean.join(' ');
    out = out ? `${out}\n\n${para}` : para;
  } else {
    let todo = clean;
    if (EMPTY_TASK.test(out) && !out.includes('\n')) {
      out = `- [ ] ${todo[0]}`;
      todo = todo.slice(1);
    }
    for (const line of todo) out = appendTaskToBody(out, line).replace(/\s+$/, '');
  }
  return tail ? `${out}${tail.replace(/\s+$/, '')}` : `${out}\n`;
}

/**
 * Append lines to an item that exists, made from `body` (the editor's text
 * for the open note, so typing still in its save delay is kept) and written
 * only while the row still holds it, as the "..." menu's task rewrites are.
 * An item that takes no edits (read-only or behind the PIN) is never
 * written. Returns the body written, or null when nothing was.
 */
export async function appendToNote(
  id: string,
  body: string,
  lines: string[],
  asTasks: boolean,
  isGated: (n: LocalNote) => boolean,
  opts?: { rawMarkdown?: boolean },
): Promise<string | null> {
  const note = await getNote(id);
  if (!note || !takesTaskEdit(note, isGated)) return null;
  return writeFromBody(id, body, appendLinesToBody(body, lines, asTasks, opts));
}

/**
 * The dedicated "Inbox" note used by quick-add flows. Looked up by an
 * exact title match first (user-facing - they can see and rename it);
 * created on demand if missing.
 */
const INBOX_TITLE = 'Quick Tasks';

/**
 * Whether a task edit may write into this note. A read-only note takes no
 * edits until its switch is turned off, and a note the PIN guards right now
 * (`isGated`, the view's lock predicate) takes none without the PIN.
 */
function takesTaskEdit(n: LocalNote, isGated: (n: LocalNote) => boolean): boolean {
  return n.locked !== 1 && !isGated(n);
}

/**
 * Rewrite one task line's reminder token in a Markdown body. Returns the new
 * body, or null if `lineIdx` no longer holds the task `text`.
 */
export function setTaskReminderInBody(
  body: string,
  lineIdx: number,
  expectedText: string,
  reminder: TaskReminder | null,
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  if (line == null || !outsideFences(lines)[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const [, indent, marker, box, rest] = m;
  const nextRest = replaceTaskReminderInText(rest ?? '', reminder);
  lines[lineIdx] = `${m.quote}${indent}${marker} [${box}] ${nextRest}`.replace(/\s+$/, '');
  return lines.join('\n');
}

/**
 * Rewrite a repeating task when ticked off in a Markdown body:
 *   1. The ticked item becomes `[x]` with its `:remind[...]` stripped (so the
 *      completed history entry no longer rings or duplicates the series) and
 *      `done` stamped on it as `:done[...]`, so the copies read as a history.
 *   2. A fresh unchecked `[ ]` copy is created with its `:remind[...]` advanced
 *      to the next occurrence and any nested sub-checkboxes reset to `[ ]`.
 *   3. With `sinkChecked`, the completed copy sinks to the top of the done
 *      group while the fresh copy stays in place; otherwise the fresh copy
 *      sits right before the completed one.
 */
export function completeRepeatingTaskInBody(
  body: string,
  lineIdx: number,
  expectedText: string,
  todayIso: string,
  sinkChecked = false,
  done: TaskDone | null = taskDoneNow(),
  groupChecked = false,
  completedTitle = 'Completed',
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  if (line == null || !outsideFences(lines)[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const current = extractTaskReminder(m[4] ?? '');
  if (!current?.repeat) return null;
  const next = nextTaskReminder(current, todayIso);
  if (!next) return null;

  let changed = false;
  let spawnedDoneLine = -1;
  const out = mapTaskLists(body, (items) => {
    const self = items.findIndex((it) => it.line === lineIdx);
    if (self < 0) return items;
    const orig = items[self]!;
    const headMatch = matchTask(orig.head);
    if (!headMatch) return items;
    const [, indent, marker, , rest] = headMatch;
    const doneHead = `${headMatch.quote}${indent}${marker} [x] ${replaceTaskDoneInText(replaceTaskReminderInText(rest ?? '', null), done)}`.replace(/\s+$/, '');
    const nextHead = `${headMatch.quote}${indent}${marker} [ ] ${replaceTaskDoneInText(replaceTaskReminderInText(rest ?? '', next), null)}`.replace(/\s+$/, '');
    const doneNode: TaskNode = { ...orig, head: doneHead, checked: true };
    const nextRest = orig.rest.length ? uncheckAllTasksInBody(orig.rest.join('\n')).split('\n') : [];
    const nextNode: TaskNode = { ...orig, head: nextHead, rest: nextRest, checked: false };
    changed = true;

    const others = items.slice();
    others.splice(self, 1, nextNode, doneNode);
    spawnedDoneLine = orig.line + 1 + nextRest.length;
    return others;
  });
  if (!changed) return null;
  if (spawnedDoneLine >= 0) {
    const kanbanSynced = syncKanbanTaskInBody(out, spawnedDoneLine, true);
    if (kanbanSynced != null) return kanbanSynced;
    if (sinkChecked) {
      return groupChecked
        ? groupTaskInBody(out, spawnedDoneLine, true, completedTitle)
        : moveTaskToGroupEdgeInBody(out, spawnedDoneLine);
    }
  }
  return out;
}

/**
 * Tick or untick one task line inside the note that holds it, through the
 * normal note write. When ticking a repeating task, spawns the next unchecked
 * occurrence with the advanced reminder date. With `sinkChecked`, the ticked
 * task moves to the edge of its list's open group (or, when `groupChecked` is
 * also on, into a collapsible Completed section below its list), as it does
 * when ticked in the editor. Returns the body written, or null when nothing
 * was: the note is gone, it takes no edits (see `takesTaskEdit`), or the line
 * no longer holds the task the list was drawn from because the note changed.
 * Tested in tests/lockGateWrites.test.ts and tests/taskWriteRace.test.ts.
 */
export async function toggleTaskInNote(
  task: TaskItem,
  checked: boolean,
  isGated: (n: LocalNote) => boolean,
  sinkChecked = false,
  groupChecked = false,
  completedTitle = 'Completed',
  stampDone = true,
): Promise<string | null> {
  const todayIso = toLocalIso(new Date());
  const doneStamp = stampDone ? taskDoneNow() : null;
  const written = await updateNoteFrom(task.noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    if (checked && task.reminder?.repeat) {
      const advanced = completeRepeatingTaskInBody(
        current.body,
        task.lineIdx,
        task.text,
        todayIso,
        sinkChecked,
        doneStamp,
        groupChecked,
        completedTitle,
      );
      if (advanced != null) return { body: advanced };
    }
    const flipped = setTaskCheckedInBody(current.body, task.lineIdx, checked, task.text, doneStamp);
    if (flipped == null) return null;
    const kanbanSynced = syncKanbanTaskInBody(flipped, task.lineIdx, checked);
    if (kanbanSynced != null) return { body: kanbanSynced };
    // The same move a tick makes in the editor, when the setting asks for it.
    if (!sinkChecked) return { body: flipped };
    return {
      body: groupChecked
        ? groupTaskInBody(flipped, task.lineIdx, checked, completedTitle)
        : moveTaskToGroupEdgeInBody(flipped, task.lineIdx),
    };
  });
  return written?.body ?? null;
}

/**
 * Rewrite one task line's priority token in a Markdown body. Returns the new
 * body, or null if `lineIdx` no longer holds the task `text`.
 */
export function setTaskPriorityInBody(
  body: string,
  lineIdx: number,
  expectedText: string,
  priority: TaskPriority | null,
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  if (line == null || !outsideFences(lines)[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const [, indent, marker, box, rest] = m;
  const nextRest = replaceTaskPriorityInText(rest ?? '', priority);
  lines[lineIdx] = `${m.quote}${indent}${marker} [${box}] ${nextRest}`.replace(/\s+$/, '');
  return lines.join('\n');
}

/**
 * Set, update, or remove a priority on one task line inside its parent note.
 * Refuses read-only and PIN-gated notes, and guards against concurrent edits.
 */
export async function setTaskPriorityInNote(
  task: TaskItem,
  priority: TaskPriority | null,
  isGated: (n: LocalNote) => boolean,
): Promise<string | null> {
  const written = await updateNoteFrom(task.noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    const next = setTaskPriorityInBody(current.body, task.lineIdx, task.text, priority);
    if (next == null) return null;
    return { body: next };
  });
  return written?.body ?? null;
}

/**
 * Set, update, or remove a reminder on one task line inside its parent note.
 * Refuses read-only and PIN-gated notes, and guards against concurrent edits.
 */
export async function setTaskReminderInNote(
  task: TaskItem,
  reminder: TaskReminder | null,
  isGated: (n: LocalNote) => boolean,
): Promise<string | null> {
  const written = await updateNoteFrom(task.noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    const next = setTaskReminderInBody(current.body, task.lineIdx, task.text, reminder);
    if (next == null) return null;
    return { body: next };
  });
  return written?.body ?? null;
}

/**
 * Move multiple overdue open task lines in one Markdown body to `targetDay`.
 * Each target is matched by `lineIdx` and `text`, skipped if checked, fenced,
 * concurrently edited, missing a reminder, or already on/after `targetDay`.
 * Returns the updated body, or null if no line changed.
 */
export function rescheduleTasksInBody(
  body: string,
  targets: readonly Pick<TaskItem, 'lineIdx' | 'text'>[],
  targetDay: string,
): string | null {
  if (targets.length === 0) return null;
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  let changed = false;
  for (const target of targets) {
    const line = lines[target.lineIdx];
    if (line == null || !prose[target.lineIdx]) continue;
    const m = matchTask(line);
    if (!m || m[3] !== ' ' || taskText(m[4]) !== target.text) continue;
    const current = extractTaskReminder(m[4] ?? '');
    if (!current || current.day >= targetDay) continue;
    const next = moveTaskReminderToDay(current, targetDay);
    const [, indent, marker, box, rest] = m;
    const nextRest = replaceTaskReminderInText(rest ?? '', next);
    lines[target.lineIdx] = `${m.quote}${indent}${marker} [${box}] ${nextRest}`.replace(/\s+$/, '');
    changed = true;
  }
  return changed ? lines.join('\n') : null;
}

/**
 * Reschedule a batch of overdue open tasks inside one note in a single write.
 * Refuses read-only and PIN-gated notes, and guards against concurrent edits.
 */
export async function rescheduleTasksInNote(
  noteId: string,
  targets: readonly Pick<TaskItem, 'lineIdx' | 'text'>[],
  targetDay: string,
  isGated: (n: LocalNote) => boolean,
): Promise<string | null> {
  const written = await updateNoteFrom(noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    const next = rescheduleTasksInBody(current.body, targets, targetDay);
    if (next == null) return null;
    return { body: next };
  });
  return written?.body ?? null;
}

/**
 * Format a shared URL, title, and/or text into one safe Markdown task-line
 * body (without the leading `- [ ] `). Valid http(s) links become clickable
 * Markdown links with their label escaped; plain text is escaped like
 * `appendLinesToBody` so characters such as `*`, `[`, or `#` stay literal.
 */
export function formatSharedTaskLine(input: {
  url?: string;
  title?: string;
  text?: string;
}): string {
  const url = input.url?.trim() ?? '';
  const title = (input.title ?? '').replace(/\s+/g, ' ').trim();
  const text = (input.text ?? '').replace(/\s+/g, ' ').trim();
  if (url && /^https?:\/\/\S+$/i.test(url)) {
    const safeUrl = url.replace(/[()]/g, (ch) => (ch === '(' ? '%28' : '%29'));
    const link = title && title !== url
      ? `[${title.replace(/[\\[\]]/g, '\\$&')}](${safeUrl})`
      : safeUrl;
    if (text && text !== title && text !== url) {
      return `${link} - ${escapeMarkdownText(text)}`;
    }
    return link;
  }
  const combined = title && text && text !== title ? `${title} - ${text}` : (text || title);
  if (!combined) return '';
  return guardMarkdownLineStart(escapeMarkdownText(combined));
}

/**
 * Append a task line (already formatted via `formatSharedTaskLine`, or plain
 * text when `preformatted` is false) into a chosen task list note if it still
 * exists, is active (`type === 'task'`), and accepts edits (`takesTaskEdit`).
 * Falls back to the dedicated Quick Tasks list otherwise. Returns the id of
 * the task list note written, or null when empty.
 */
export async function appendTaskToListOrQuickTasks(
  line: string,
  taskListId: string | undefined,
  activeNotes: LocalNote[],
  isGated: (n: LocalNote) => boolean,
  folderForNew: () => string | null = () => null,
): Promise<string | null> {
  const clean = line.trim();
  if (!clean) return null;
  if (taskListId) {
    const target = await getNote(taskListId);
    if (
      target &&
      target.trashed !== 1 &&
      target.archived !== 1 &&
      target.deleted !== 1 &&
      target.type === 'task' &&
      takesTaskEdit(target, isGated)
    ) {
      const written = await updateNoteFrom(target.id, (current) =>
        current.trashed !== 1 && current.archived !== 1 && current.deleted !== 1 && takesTaskEdit(current, isGated)
          ? { body: appendTaskToBody(current.body, clean) }
          : null,
      );
      if (written) return target.id;
    }
  }
  return appendQuickTask(clean, activeNotes, isGated, folderForNew);
}

/**
 * Append a quick task to the Quick Tasks note. A Quick Tasks note that takes
 * no edits is passed over the way a renamed or trashed one is, and a new one
 * is made, so the line is written somewhere it may go and never into a note
 * that refuses it. Returns the id of the note written, or null for an empty
 * task. Tested in tests/lockGateWrites.test.ts.
 */
export async function appendQuickTask(
  text: string,
  activeNotes: LocalNote[],
  isGated: (n: LocalNote) => boolean,
  /** The folder a new Quick Tasks note files into, asked only when one is made. */
  folderForNew: () => string | null = () => null,
): Promise<string | null> {
  const clean = text.trim();
  if (!clean) return null;
  const inbox = activeNotes.find(
    (n) => (n.title ?? '').trim() === INBOX_TITLE && takesTaskEdit(n, isGated),
  );
  const id = inbox?.id ?? (await createNote(INBOX_TITLE, '', [], false, 'task', folderForNew())).id;
  // Appended to the row as it stands inside the write, so a body a pull
  // stored a moment ago is kept.
  const written = await updateNoteFrom(id, (current) =>
    takesTaskEdit(current, isGated) ? { body: appendTaskToBody(current.body, clean) } : null,
  );
  return written ? id : null;
}
