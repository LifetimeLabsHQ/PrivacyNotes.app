import { standaloneOf, taskTextOf } from './standaloneProjection';
import { isStandaloneType } from './standaloneType';
import { boardLines } from './kanbanSync';
// Reading tasks out of notes, and the Tasks pillar's note list.
import type { LocalNote } from '../db';
import { getFolderGroupLabels, getFolderGroupTree } from '../folderNames';
import { toLocalIso } from '../intlFormat';
import { orderNotesForGroup } from '../ListGroupHeader';
import type { ListPrefs } from '../listPrefs';
import { parseDay } from '../localDate';
import { getViewOrder } from '../viewRows';
import { compareNotes, deriveDisplayTitle, editedAtOf, fileCount, hasStructuredBody, pictureCount, stripToPlainText } from '../notesViewUtils';
import { noteLinkKey, splitNoteLinkSegments } from '../noteLinks';
import { QUOTE_PREFIX, matchTask, outsideFences, taskText } from './taskLines';
import { queryMatchesFields } from '../textMatch';
import { activeLocale } from '../languages';
import { alignedList, alignedText } from './aligned';
import { extractTaskReminder, taskLineReminder, type TaskSource, type TaskReminder } from '../taskReminderSyntax';
import { extractTaskDone, type TaskDone } from '../taskDoneSyntax';
import { extractTaskPriority, type TaskPriority } from '../taskPrioritySyntax';

type TaskLink = { target: string; label?: string };

export type TaskItem = {
  noteId: string;
  noteTitle: string;
  lineIdx: number; // 0-based line index inside the note's body
  text: string; // task content, no marker, no checkbox
  checked: boolean;
  standalone?: { occurrence: number; revision?: string; history?: true; suppressed?: boolean };
  board?: true;
  /** The parent note's "last edited" date, for sorting. */
  editedAt: string;
  /** Parsed inline `:remind[...]` reminder on this task line, if any. */
  reminder?: TaskReminder;
  source?: TaskSource;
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

// Stay above the range used for escaped punctuation. Imported text may also
// spell private-use glyphs as entities that turn into characters during stripping.
function linkMarkers(text: string): [string, string] {
  const source = text.includes('&#') ? text + stripToPlainText(text) : text;
  if (!/[\ue100\ue101]/.test(source)) return ['\ue100', '\ue101'];
  const used = new Set(source);
  for (let code = 0xe102; code <= 0xf8fe; code += 2) {
    const open = String.fromCharCode(code);
    const close = String.fromCharCode(code + 1);
    if (!used.has(open) && !used.has(close)) return [open, close];
  }
  // A font sample can contain the entire range. One more number than
  // the distinct runs of digits always gives us a pair that is absent.
  const numbers = new Set(source.match(/\d+/g));
  let salt = 0;
  while (numbers.has(String(salt))) salt++;
  return ['\ue100' + salt + '\ue101', '\ue102' + salt + '\ue103'];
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
  const [open, close] = linkMarkers(text);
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
    const end = stripped.indexOf(close, at + open.length);
    if (end === -1) break;
    const link = links[Number(stripped.slice(at + open.length, end))];
    if (link) out.push(link);
    cursor = end + close.length;
  }
  return out;
}

function distinctLinks(parts: string[]) {
  const seen = new Set<string>();
  const found: TaskLink[] = [];
  for (const part of parts) {
    for (const link of visibleNoteLinks(part)) {
      const key = noteLinkKey(link.target);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      found.push(link);
    }
  }
  return found.length ? found : undefined;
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

function extractTasksFromNote(note: LocalNote, includeEmpty = false): TaskItem[] {
  if (!note.body) return [];
  const out: TaskItem[] = [];
  const lines = note.body.split(/\r?\n/);
  // The notes list's own derivation: a titleless note reads the same in both
  // places, and the group header never prints raw markdown or HTML.
  const title = deriveDisplayTitle(note);
  const prose = outsideFences(lines);
  const cards = /\[!(?:kanban|matrix)/i.test(note.body) ? boardLines(lines) : undefined;
  for (let i = 0; i < lines.length; i++) {
    if (!prose[i]) continue;
    const list = alignedList(lines[i]!);
    if (list) {
      list.items.forEach((el, item) => {
        const text = alignedText(el);
        if (!includeEmpty && !text) return;
        out.push({
          noteId: note.id, noteTitle: title, lineIdx: i, source: { line: i, item }, text,
          checked: el.dataset.checked === 'true', editedAt: editedAtOf(note),
          reminder: extractTaskReminder(text) ?? undefined,
          priority: extractTaskPriority(text) ?? undefined, done: extractTaskDone(text) ?? undefined,
        });
      });
      continue;
    }
    const m = matchTask(lines[i]!);
    if (!m) continue;
    const text = taskText(m[4]);
    const { reminder, source } = taskLineReminder(lines, prose, i, m);
    const priority = extractTaskPriority(text) ?? undefined;
    const done = extractTaskDone(text) ?? undefined;
    const subLines = taskContinuationLines(lines, prose, i, quoteDepthOf(m.quote), indentWidthOf(m[1] ?? ''));
    if (!includeEmpty && text === '' && subLines.length === 0) continue; // An empty Kanban placeholder card.
    const mediaChunk = subLines.length > 0 ? `${m[4] ?? ''}\n${subLines.join('\n')}` : (m[4] ?? '');
    const files = mediaChunk.includes('pn:file/') ? fileCount(mediaChunk) : 0;
    const pictures = mediaChunk.includes('![') ? pictureCount(mediaChunk) : 0;
    const links = mediaChunk.includes('[[') ? distinctLinks([text, ...subLines]) : undefined;
    out.push({
      noteId: note.id,
      noteTitle: title,
      lineIdx: i,
      text,
      checked: m[3] === 'x' || m[3] === 'X',
      editedAt: editedAtOf(note),
      ...(reminder ? { reminder } : {}),
      ...(source ? { source } : {}),
      ...(priority ? { priority } : {}),
      ...(done ? { done } : {}),
      ...(files > 0 ? { files } : {}),
      ...(cards?.has(i) ? { board: true } : {}),
      ...(pictures > 0 ? { pictures } : {}),
      ...(links ? { links } : {}),
    });
  }
  return out;
}

function ownerTasks(n: LocalNote): TaskItem[] {
  if (n.deleted || n.trashed || n.archived) return [];
  const d = standaloneOf(n);
  if (d.kind !== 'task') return [];
  const v = d.value;
  const shared = { noteId: n.id, noteTitle: n.title, editedAt: editedAtOf(n) };
  const notes = v.notes ?? '';
  const current: TaskItem = {
    ...shared, lineIdx: v.occurrence, text: n.title, checked: v.checked,
    priority: v.priority, reminder: v.reminder, done: v.done,
    files: fileCount(notes), pictures: pictureCount(notes), links: distinctLinks([notes]),
    standalone: { occurrence: v.occurrence, revision: n.updatedAt, suppressed: !!v.suppression },
  };
  return [current, ...(v.history ?? []).map((h): TaskItem => ({
    ...shared, lineIdx: h.occurrence, text: h.title, checked: true, priority: h.priority,
    reminder: h.reminder, done: h.done, standalone: { occurrence: h.occurrence, revision: n.updatedAt, history: true },
  }))];
}

export type SourceTask = { owner: LocalNote; task: TaskItem };

// Task rows have no permanent id. Once the body changes, a matching title
// at the old line can belong to a different card, even in another column.
export function locateSourceTask({ owner, task }: SourceTask, body: string) {
  if (task.standalone || isStandaloneType(owner.type) || task.noteId !== owner.id) return null;
  const same = (row: TaskItem) => row.text === task.text && row.checked === task.checked &&
    row.source?.item === task.source?.item;
  // A blank checkbox occupies a node in the editor even when Tasks hides it.
  const original = extractTasksFromNote(owner, true);
  let index = original.findIndex(row => row.lineIdx === task.lineIdx && same(row));
  if (index < 0) return null;
  if (body === owner.body) return { index, count: original.length, line: task.lineIdx };

  // The rich editor can insert blank lines between cards on serialization.
  const content = (md: string) => md.split(/\r?\n/).filter(line => /[^>\s]/.test(line)).join('\n');
  const rows = extractTasksFromNote({ ...owner, body }, true);
  if (rows.length !== original.length || content(body) !== content(owner.body)) {
    if (original.filter(same).length !== 1 || rows.filter(same).length !== 1) return null;
    index = rows.findIndex(same);
  }
  const row = rows[index];
  return row && same(row) ? { index, count: rows.length, line: row.lineIdx } : null;
}

export function nativeTask(t: TaskItem, parent: LocalNote) {
  return parent.type === 'task' || !!t.standalone || !!t.board;
}

/** The caller passes active notes only: a trashed note's tasks are trashed with it. */
const parsedTasks = new WeakMap<LocalNote, { body: string; title: string | null | undefined; editedAt: string; locale: string; tasks: TaskItem[] }>();

export function extractAllTasks(notes: LocalNote[]): TaskItem[] {
  const all: TaskItem[] = [];
  const locale = activeLocale();
  for (const n of notes) {
    if (n.type === 'taskItem') {
      for (const t of ownerTasks(n)) all.push(t);
      continue;
    }
    // An aligned list can consist entirely of HTML, with no Markdown brackets.
    if (!n.body || hasStructuredBody(n.type) || (!n.body.includes('[') && !n.body.includes('taskList'))) continue;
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
 * Keep task lists after their last checkbox goes. Multi-select follows
 * the displayed list. A gated note matches by title and tags only and
 * stays in the list until its completion state can be read.
 */
export function selectTaskNotes(
  activeNotes: LocalNote[],
  allTasks: TaskItem[],
  search: string,
  listPrefs: ListPrefs,
  isGated: (n: LocalNote) => boolean,
  showDone: boolean,
  documentsOnly = false,
): LocalNote[] {
  const q = search.trim();
  const withTasks = new Set<string>(), withOpen = new Set<string>();
  for (const t of allTasks) {
    if (!listPrefs.showNoteTasks && !t.standalone && !t.board) continue;
    withTasks.add(t.noteId);
    if (!t.checked) withOpen.add(t.noteId);
  }
  if (!listPrefs.showNoteTasks) {
    const own = new Set(activeNotes.filter(n => n.type === 'task').map(n => n.id));
    for (const t of allTasks) if (own.has(t.noteId)) {
      withTasks.add(t.noteId);
      if (!t.checked) withOpen.add(t.noteId);
    }
  }
  let matching = activeNotes.filter(n => n.type !== 'taskGroup' && !(documentsOnly && n.type === 'taskItem') &&
    (withTasks.has(n.id) ? documentsOnly || showDone || isGated(n) || withOpen.has(n.id) : n.type === 'task'));
  if (!listPrefs.showLocked) matching = matching.filter((n) => n.locked !== 1);
  if (!listPrefs.showProtected)
    matching = matching.filter((n) => n.pinProtected !== 1);
  if (q) {
    const match = queryMatchesFields(q);
    matching = matching.filter((n) => match(isGated(n) ? [n.title ?? '', ...n.tags] : [n.title ?? '', ...n.tags, isStandaloneType(n.type) ? taskTextOf(n) : n.body]));
  }
  const sorted = matching.slice().sort((a, b) => compareNotes(a, b, listPrefs, false, isGated));
  if (!q) {
    return orderNotesForGroup(sorted, {
      view: 'tasks',
      listPrefs,
      now: parseDay(toLocalIso(new Date())),
      isGated,
      viewOrder: getViewOrder(),
      folderNames: getFolderGroupLabels(),
      folderTree: getFolderGroupTree(),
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
  if (isStandaloneType(note.type) || task.standalone) return null;
  let best: TaskItem | null = null;
  for (const t of extractAllTasks([note])) {
    if (t.text !== task.text || t.checked !== task.checked || t.source?.item !== task.source?.item) continue;
    if (!best || Math.abs(t.lineIdx - task.lineIdx) < Math.abs(best.lineIdx - task.lineIdx)) best = t;
  }
  return best;
}
