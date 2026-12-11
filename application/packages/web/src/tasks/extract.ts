// Reading tasks out of notes, and the Tasks pillar's note list.
import type { LocalNote } from '../db';
import { getFolderGroupLabels } from '../folderNames';
import { toLocalIso } from '../intlFormat';
import { orderNotesForGroup } from '../ListGroupHeader';
import type { ListPrefs } from '../listPrefs';
import { parseDay } from '../localDate';
import { getViewOrder } from '../viewRows';
import { compareNotes, deriveDisplayTitle, editedAtOf, fileCount, pictureCount, stripToPlainText } from '../notesViewUtils';
import { noteLinkKey, splitNoteLinkSegments } from '../noteLinks';
import { QUOTE_PREFIX, matchTask, outsideFences, taskText } from './taskLines';
import { queryMatchesFields } from '../textMatch';
import { activeLocale } from '../languages';
import { extractTaskReminder, type TaskReminder } from '../taskReminderSyntax';
import { extractTaskDone, type TaskDone } from '../taskDoneSyntax';
import { extractTaskPriority, type TaskPriority } from '../taskPrioritySyntax';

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

function extractTasksFromNote(note: LocalNote): TaskItem[] {
  if (!note.body) return [];
  const out: TaskItem[] = [];
  const lines = note.body.split(/\r?\n/);
  // The notes list's own derivation: a titleless note reads the same in both
  // places, and the group header never prints raw markdown or HTML.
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
    if (text === '' && subLines.length === 0) continue; // An empty Kanban placeholder card.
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

/** The caller passes active notes only: a trashed note's tasks are trashed with it. */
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
 * The Tasks pillar's note list: notes with task lines, plus notes typed 'task' (so a
 * list stays visible after its last checkbox goes). Multi-select must not address
 * rows the user cannot see. A gated note matches by title and tags only: its body
 * is behind the gate. `showDone` off drops all-ticked items, not empty lists.
 */
export function selectTaskNotes(
  activeNotes: LocalNote[],
  allTasks: TaskItem[],
  search: string,
  listPrefs: ListPrefs,
  isGated: (n: LocalNote) => boolean,
  showDone: boolean,
): LocalNote[] {
  const q = search.trim();
  const withTasks = new Set<string>(), withOpen = new Set<string>();
  for (const t of allTasks) { withTasks.add(t.noteId); if (!t.checked) withOpen.add(t.noteId); }
  let matching = activeNotes.filter((n) => (withTasks.has(n.id) ? showDone || withOpen.has(n.id) : n.type === 'task'));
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
