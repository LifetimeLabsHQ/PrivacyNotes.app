/**
 * Replace across notes: the notes a replace may write, the preview (a regular expression in the replace worker, ended
 * at its budget), the write with its concurrent-edit check, the open editors after it, and one undo held in memory
 * until a lock, a gate or the notes view closing. The pattern and the scan are in replaceScan.ts. Loaded with its
 * window (VaultReplaceModal.tsx), never on the boot path.
 */
import { db, type LocalNote } from '../db';
import { NOTE_MAX_STORED_BYTES, storedNoteBytes } from '../sync/types';
import { fieldsEqual, fieldsOfLocal, type NoteFields } from '../noteMerge';
import { createListeners } from '../listeners';
import { currentOwner } from '../authStorage';
import { signInStamp, signedOutSince } from '../liveSignIn';
import { onLockWipe } from '../lockWipe';
import { isKnownNoteType, isTextMergeableType } from '../noteTypes';
import { nextStamp } from '../notesRepo/writeCore';
import { filterByQuery } from '../searchQuery';
import { setReplaceGateDrop } from './replaceDoor';
import { REPLACE_TIME_BUDGET_MS, applyMatches, compileFind, preservedContent, scanNotes, type PatternError, type ReplaceMatch, type ReplaceOptions, type ReplaceReply, type ReplaceRequest, type ScanResult } from './replaceScan';
import type { EditorHandle } from '../editorTypes';

export {
  REPLACE_MATCH_MAX,
  REPLACE_PATTERN_MAX,
  compileFind,
  findMatches,
  protectedSpans,
  unsafeRegexReason,
  type ReplaceMatch,
  type ReplaceOptions,
} from './replaceScan';

/** The note types a replace writes: the markdown pillars this build knows, never a template. */
function replaceableType(type: string | undefined): boolean {
  return isTextMergeableType(type) && type !== 'template' && isKnownNoteType(type);
}

interface ReplaceSkipped {
  locked: number;
  gated: number;
  nonMarkdown: number;
  trashed: number;
}

/** Why a note is left alone, read from its flags and type only: its body is never read for this. */
function skipReason(n: LocalNote, isGated: (n: LocalNote) => boolean): keyof ReplaceSkipped | null {
  if (n.trashed === 1) return 'trashed';
  if (isGated(n)) return 'gated';
  if (!replaceableType(n.type)) return 'nonMarkdown';
  if (n.locked === 1) return 'locked';
  return null;
}

/** Whether a stored row may take the write now: the same rules, read again in the transaction. */
function writable(current: LocalNote, isGated: (n: LocalNote) => boolean): boolean {
  return (
    current.trashed === 0 && current.deleted === 0 && current.locked !== 1 && !isGated(current) && replaceableType(current.type)
  );
}

export interface ReplaceScope {
  notes: readonly LocalNote[];
  isGated: (n: LocalNote) => boolean;
  /** The open space; every note while Spaces is off. */
  inSpace?: (n: LocalNote) => boolean;
  /** The list query that narrows the notes (`tag:work`, `folder:Projects`). */
  scopeQuery?: string;
  folderPaths?: ReadonlyMap<string, string>;
}

export interface PlannedNote {
  source: LocalNote;
  id: string;
  title: string;
  beforeBody: string;
  matches: ReplaceMatch[];
}

export interface ReplacePlan {
  notes: PlannedNote[];
  skipped: ReplaceSkipped;
  /** Matches in the preview. */
  total: number;
  /** More matches exist than the preview lists. */
  capped: boolean;
  error?: PatternError;
}

/** The notes in scope a replace may write, and what it leaves alone, read from flags and types only. */
function notesInScope(scope: ReplaceScope): { writes: LocalNote[]; skipped: ReplaceSkipped } {
  const skipped: ReplaceSkipped = { locked: 0, gated: 0, nonMarkdown: 0, trashed: 0 };
  let pool = scope.notes.filter((n) => n.deleted !== 1 && (!scope.inSpace || scope.inSpace(n)));
  const query = scope.scopeQuery?.trim();
  if (query) pool = filterByQuery(query, pool, { isGated: scope.isGated, folderPaths: scope.folderPaths });
  const writes: LocalNote[] = [];
  for (const n of pool) {
    const reason = skipReason(n, scope.isGated);
    if (reason) skipped[reason] += 1;
    else writes.push(n);
  }
  return { writes, skipped };
}

/** A scan joined back to the notes it read: their titles and the bodies the matches are in. */
function planOf(writes: readonly LocalNote[], skipped: ReplaceSkipped, scan: ScanResult): ReplacePlan {
  if (scan.error) return failed(skipped, scan.error);
  const byId = new Map(writes.map((n) => [n.id, n]));
  const notes: PlannedNote[] = [];
  for (const s of scan.notes) {
    const n = byId.get(s.id);
    if (n) notes.push({ source: n, id: n.id, title: n.title, beforeBody: n.body, matches: s.matches });
  }
  return { notes, skipped, total: scan.total, capped: scan.capped };
}

const failed = (skipped: ReplaceSkipped, error: PatternError): ReplacePlan => ({ notes: [], skipped, total: 0, capped: false, error });

/**
 * The preview, on the page: the notes in scope a replace may write, with their matches, and what it leaves alone. A
 * single run of a pattern cannot be stopped here, so the window runs a regular expression through planReplaceAsync.
 */
export function planReplace(scope: ReplaceScope, opts: ReplaceOptions, budgetMs = REPLACE_TIME_BUDGET_MS): ReplacePlan {
  const { writes, skipped } = notesInScope(scope);
  const compiled = compileFind(opts);
  if (!compiled.ok) return failed(skipped, compiled.error);
  return planOf(writes, skipped, scanNotes(writes, compiled.re, opts, performance.now() + budgetMs));
}

/** How long a new worker may take to load and to receive the notes before it starts reading: past it the preview is slow too. */
const REPLACE_WORKER_START_MS = 3000;

/** The worker a regular expression preview runs in, kept between previews until a lock, the window closing or a stop. */
let replaceWorker: Worker | null = null;
/** The preview the worker is running, if any. */
let replaceRun: { id: number; cancel: () => void } | null = null;
let replaceRuns = 0;

function spawnReplaceWorker(): Worker {
  return new Worker(new URL('./replaceWorker.ts', import.meta.url), { type: 'module', name: 'replaceWorker' });
}

/**
 * Ends the replace worker now, with the note bodies it holds, and the preview it is running, whose promise rejects
 * with an AbortError. At every lock, sign-out and close of the notes view (below), and when the window closes.
 */
export function terminateReplaceWorker(): void {
  const run = replaceRun;
  replaceRun = null;
  replaceWorker?.terminate();
  replaceWorker = null;
  run?.cancel();
}

/** Ends the preview the worker is running, if any, and the worker with it; an idle worker is kept. */
export function stopReplacePreview(): void {
  if (replaceRun) terminateReplaceWorker();
}

/**
 * The preview, with a regular expression run in the replace worker: the page stays free while it runs, and the worker
 * is ended (`worker.terminate()`) once it has read for `budgetMs` without answering, however the pattern backtracks:
 * the preview then says slow. Any new preview ends one still running. Plain text (linear time), an error in the
 * pattern, an empty scope and a page with no Worker stay on the page (planReplace).
 */
export function planReplaceAsync(scope: ReplaceScope, opts: ReplaceOptions, budgetMs = REPLACE_TIME_BUDGET_MS, makeWorker?: () => Worker): Promise<ReplacePlan> {
  stopReplacePreview();
  const { writes, skipped } = notesInScope(scope);
  const compiled = compileFind(opts);
  if (!compiled.ok) return Promise.resolve(failed(skipped, compiled.error));
  if (!opts.regex || writes.length === 0) return Promise.resolve(planReplace(scope, opts, budgetMs));
  // If workers are unavailable, never move the user's pattern onto the UI thread.
  try {
    replaceWorker ??= (makeWorker ?? spawnReplaceWorker)();
  } catch {
    return Promise.resolve(failed(skipped, 'worker'));
  }
  const worker = replaceWorker;
  const id = ++replaceRuns;
  return new Promise<ReplacePlan>((resolve, reject) => {
    let timer = setTimeout(() => slow(), REPLACE_WORKER_START_MS);
    const settle = () => {
      clearTimeout(timer);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      if (replaceRun?.id === id) replaceRun = null;
    };
    const stop = () => {
      worker.terminate();
      if (replaceWorker === worker) replaceWorker = null;
    };
    // Past the budget, or a worker that failed: it is ended, and the preview says slow.
    const slow = () => {
      settle();
      stop();
      resolve(failed(skipped, 'slow'));
    };
    replaceRun = {
      id,
      cancel: () => {
        settle();
        reject(new DOMException('The replace preview was stopped', 'AbortError'));
      },
    };
    worker.onmessage = (e: MessageEvent<ReplaceReply>) => {
      if (e.data.id !== id) return;
      if (e.data.kind === 'start') {
        clearTimeout(timer);
        timer = setTimeout(() => slow(), budgetMs);
        return;
      }
      settle();
      resolve(planOf(writes, skipped, e.data));
    };
    worker.onerror = slow;
    worker.onmessageerror = slow;
    worker.postMessage({
      id,
      notes: writes.map((n) => ({ id: n.id, body: n.body })),
      opts,
      budgetMs,
    } satisfies ReplaceRequest);
  });
}

export interface ReplaceEdit {
  id: string;
  before: NoteFields;
  afterBody: string;
}

/** The key of one match, as the preview's checkbox holds it. */
export function matchKey(id: string, index: number): string {
  return `${id}:${index}`;
}

/**
 * The writes a plan makes, without the notes and the single matches a person
 * left out. A write that would change the note's media references (a
 * replacement that spells one out) is dropped: the references stay as they
 * were, so a replace and its undo never leave a blob for the collector.
 */
export function editsFor(plan: ReplacePlan, leftOut: { notes?: ReadonlySet<string>; matches?: ReadonlySet<string> } = {}): ReplaceEdit[] {
  const edits: ReplaceEdit[] = [];
  for (const p of plan.notes) {
    if (leftOut.notes?.has(p.id)) continue;
    const kept = p.matches.filter((m) => !leftOut.matches?.has(matchKey(p.id, m.index)));
    if (kept.length === 0) continue;
    // Bound expanded captures before allocating the full body, then check the encoded row.
    const length = kept.reduce((size, m) => size + m.replacement.length - m.text.length, p.beforeBody.length);
    if (length > NOTE_MAX_STORED_BYTES) continue;
    const afterBody = applyMatches(p.beforeBody, kept);
    if (storedNoteBytes({ ...p.source, body: afterBody }) > NOTE_MAX_STORED_BYTES) continue;
    if (preservedContent(afterBody) === preservedContent(p.beforeBody)) edits.push({ id: p.id, before: fieldsOfLocal(p.source), afterBody });
  }
  return edits;
}

type EditorLike = Pick<EditorHandle, 'flushPendingSave' | 'replaceBody'>;

/** What the notes view lends a replace: its editors, its keystroke buffer, and its refresh and sync. */
export interface ReplaceHost {
  isGated: (n: LocalNote) => boolean;
  editorRef: { readonly current: EditorLike | null };
  sideEditorRef: { readonly current: EditorLike | null };
  flushEditingBody: () => void;
  /** The note in the focused pane, and the one beside it. */
  selectedId: () => string | null;
  sideNoteId: () => string | null;
  isEditorStale: (id: string) => boolean;
  resetEditorBody: (id: string, body: string) => void;
  editingBodyRef: { readonly current: Map<string, string> };
  remountMain: () => void;
  remountSide: () => void;
  refresh: () => Promise<unknown>;
  scheduleSync: () => void;
}

/** Both editors' pending keystrokes and the keystroke buffer into the notes, before anything is read. */
export function flushReplaceEditors(host: Pick<ReplaceHost, 'editorRef' | 'sideEditorRef' | 'flushEditingBody'>): void {
  host.editorRef.current?.flushPendingSave();
  host.sideEditorRef.current?.flushPendingSave();
  host.flushEditingBody();
}

/** After a write: the cached editor documents, the open panes, the lists and sync. */
async function afterWrite(host: ReplaceHost, changes: readonly ReplaceEdit[], check: () => void): Promise<void> {
  if (changes.length > 0) await db.editorDocCache.bulkDelete(changes.map((c) => c.id)).catch(() => undefined);
  check();
  let remountMain = false;
  let remountSide = false;
  for (const c of changes) {
    const main = c.id === host.selectedId();
    if (main || c.id === host.sideNoteId()) {
      const pane = main ? host.editorRef : host.sideEditorRef;
      if (!host.isEditorStale(c.id) && pane.current?.replaceBody(c.afterBody)) {
        host.resetEditorBody(c.id, c.afterBody);
      } else {
        host.editingBodyRef.current.delete(c.id);
        if (main) remountMain = true;
        else remountSide = true;
      }
    }
  }
  // A remounted pane reads the notes view's state, so that state takes the written bodies first.
  await host.refresh();
  check();
  if (remountMain) host.remountMain();
  if (remountSide) host.remountSide();
  if (changes.length > 0) host.scheduleSync();
}

/** Recheck scope as well as text. A move or tag edit can take an unchanged body out of the preview. */
async function writeAll(host: ReplaceHost, edits: readonly ReplaceEdit[], check: () => void): Promise<ReplaceEdit[]> {
  check();
  const changes: ReplaceEdit[] = [];
  await db.transaction('rw', db.notes, async () => {
    for (const edit of edits) {
      const current = await db.notes.get(edit.id);
      check();
      if (!current || !writable(current, host.isGated) || !fieldsEqual(fieldsOfLocal(current), edit.before)) continue;
      if (preservedContent(current.body) !== preservedContent(edit.afterBody)) continue;
      const stamp = nextStamp(current.updatedAt);
      check();
      await db.notes.update(edit.id, { body: edit.afterBody, updatedAt: stamp, editedAt: stamp, dirty: 1 });
      check();
      changes.push(edit);
    }
  });
  check();
  return changes;
}

let undoBatch: readonly ReplaceEdit[] | null = null;
/** Moves whenever the undo is forgotten (a lock, a gate, an undo): a write that began before it never becomes the undo. */
let undoGeneration = 0;
let wipes = 0;
const listeners = createListeners();

export const subscribeReplaceUndo = listeners.subscribe;

/** The last replace, while it can still be undone. */
export function replaceUndoBatch(): readonly ReplaceEdit[] | null {
  return undoBatch;
}

/** Moves at every lock, sign-out and close of the notes view: the window closes then. */
export function replaceWipeCount(): number {
  return wipes;
}

export function clearReplaceUndoBatch(): void {
  undoGeneration += 1;
  if (undoBatch === null) return;
  undoBatch = null;
  listeners.notify();
}

/** The notes behind the PIN at the last gate change. */
let lastGated = new Set<string>();

/**
 * Forgets the undo once any note it holds goes behind the PIN. A note newly
 * gated moves the generation even with no undo yet, so a write already under
 * way never becomes the undo with that note's bodies in it.
 */
export function dropGatedFromUndo(gatedIdsKey: string): void {
  const gated = new Set(gatedIdsKey.split(' ').filter(Boolean));
  const added = [...gated].some((id) => !lastGated.has(id));
  lastGated = gated;
  if (undoBatch?.some((e) => gated.has(e.id))) clearReplaceUndoBatch();
  else if (added) undoGeneration += 1;
}

function replaceGuard() {
  const stamp = signInStamp();
  const owner = currentOwner();
  const start = wipes;
  const generation = undoGeneration;
  // Consuming this batch increments the generation once before the editor refresh.
  return (consumed = 0) => {
    if (start !== wipes || generation + consumed !== undoGeneration || owner !== currentOwner() || signedOutSince(stamp)) {
      throw new DOMException('Replace interrupted', 'AbortError');
    }
  };
}

/** Writes the edits; the ones changed since the preview are left alone. The written ones become the undo. */
export async function applyReplace(edits: readonly ReplaceEdit[], host: ReplaceHost): Promise<{ written: number; skippedModified: number }> {
  const check = replaceGuard();
  flushReplaceEditors(host);
  const changes = await writeAll(host, edits, check);
  check();
  // A lock or a gate during the write forgot the undo: this write never brings it back.
  if (changes.length > 0) {
    undoBatch = changes.map(({ id, before, afterBody }) => ({ id, before: { ...before, body: afterBody }, afterBody: before.body }));
    listeners.notify();
  }
  check();
  await afterWrite(host, changes, check);
  return { written: changes.length, skippedModified: edits.length - changes.length };
}

/** Puts back the notes the last replace wrote, where each still reads as it left them. */
export async function undoReplaceBatch(host: ReplaceHost): Promise<{ restored: number; skippedModified: number }> {
  const batch = undoBatch;
  if (!batch) return { restored: 0, skippedModified: 0 };
  const check = replaceGuard();
  flushReplaceEditors(host);
  const changes = await writeAll(host, batch, check);
  check();
  clearReplaceUndoBatch();
  check(1);
  await afterWrite(host, changes, () => check(1));
  return { restored: changes.length, skippedModified: batch.length - changes.length };
}

// The undo outlives the window: the notes view drops a newly gated note from it (useVaultReplace.tsx).
setReplaceGateDrop(dropGatedFromUndo);

onLockWipe(() => {
  terminateReplaceWorker();
  clearReplaceUndoBatch();
  wipes += 1;
  listeners.notify();
});
