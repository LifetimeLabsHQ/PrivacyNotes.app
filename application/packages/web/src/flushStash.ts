import { getNote, updateNoteFrom } from './notesRepo';
import type { LocalNote } from './db';
import { sealedWritesOn } from './localSeal';
import { localDataKeyCopy } from './localKey';
import { currentKeyEpoch, epochMarker, epochOf, holdsEpoch, KeyEpochUnknown, openWithRing } from './keyRing';
import {
  encryptJsonAad,
  decryptJsonAad,
  bytesToBase64,
  bytesToHex,
  base64ToBytes,
} from '@notes/shared';
import { logAuthEvent } from './authDiag';
import { credentialKey, isDemoMode } from './demo';
import { isWipeSignOutActive } from './liveSignIn';
import { PUBKEY_OWNER_KEY } from './authStorage';
import { localDataLocks } from './localDataLock';
import { readJson, readStringList } from './localStore';

/**
 * Last-chance copy of an in-flight body edit: pagehide cannot await IndexedDB, so
 * the flush stashes it in synchronous localStorage; the next boot folds it back in.
 */

// Demo-bucketed like the credential keys: `?demo=1` runs on the same
// origin as a real install, and the demo must never fold in, overwrite
// or drop the real account's pending edit or kept text.
export const STASH_KEY = credentialKey('privacynotes.flushStash');
export const KEPT_STASH_KEY = credentialKey('privacynotes.flushStash.kept');
/** Stashes sealed under a key epoch this device holds no key for yet: a JSON
 *  list of the stashes as they were stored, oldest first. Only a boot writes
 *  it. */
const WAITING_STASH_KEY = credentialKey('privacynotes.flushStash.waiting');
/** A full legacy waiting list leaves the next record in its original slot. */
const WAITING_MAX = 8;
const STASH_AAD_PREFIX = 'pn-local-v1:stash:';
const KEPT_AAD_PREFIX = 'pn-local-v1:stash-kept:';
const BASED_AAD_PREFIX = 'pn-local-v1:stash-based:';

/** Refuse to stash absurdly large bodies rather than risk a quota throw
 *  during page teardown. Matches the adaptive-debounce ceiling. */
const MAX_STASH_BYTES = 2_000_000;

type Stash = { v?: number; noteId?: string; body?: string; sealed?: string; at?: string; tab?: string; seq?: number; e?: unknown };

/** `"<b64 nonce>:<b64 ct>"` under the local key, or null when none is registered. */
function seal(value: unknown, aad: string): string | null {
  const key = localDataKeyCopy();
  if (!key) return null;
  try {
    const { ciphertext, nonce } = encryptJsonAad(value, key, aad);
    return `${bytesToBase64(nonce)}:${bytesToBase64(ciphertext)}`;
  } finally {
    key.fill(0);
  }
}

/** First 16 bytes of the body's SHA-256, as hex. It only ever travels inside
 *  a sealed stash, never beside one, so a reader of this device's storage
 *  learns nothing about the note from it. */
async function fingerprint(body: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  return bytesToHex(new Uint8Array(digest, 0, 16));
}

/**
 * A mark of a body, to tell at boot whether a row still holds the body the
 * editor was showing. Synchronous, because it runs inside pagehide; it only
 * ever travels inside a sealed stash, and two different bodies of one note
 * sharing a mark is a 1 in 2^53 chance with nobody to aim for it.
 */
function bodyMark(body: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < body.length; i++) {
    const ch = body.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${body.length}:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

/** A pane can be replaced while its outgoing save still runs. */
let editorKeyOf: (noteId: string) => string | undefined = () => undefined;
let editorBaseOf: (noteId: string, editorKey?: string) => string | undefined = () => undefined;

/** useNoteEditing tells the stash where to read the editor's body, and takes
 *  that back (null) when it unmounts. */
export function setEditorBaseLookup(lookup: typeof editorBaseOf | null, keyOf?: typeof editorKeyOf): void {
  editorKeyOf = keyOf ?? (() => undefined);
  editorBaseOf = lookup ?? (() => undefined);
}

/** The body the open editor of a note last loaded or wrote, or undefined
 *  when no editor of the note is known. A sync pass reads it to tell a pull
 *  that rewrote the row from the editor's own save (useSyncOrchestrator). */
export function openEditorBody(noteId: string): string | undefined {
  return editorBaseOf(noteId);
}

/** This tab, and the number of the newest stash it wrote. A save reads the
 *  number before its write (stashGeneration), and once that write commits it
 *  settles only a stash of this tab numbered at or below it: a stash written
 *  after the save started holds typing the save does not. */
const TAB_ID = Math.random().toString(36).slice(2);
let stashCount = 0;

export function stashGeneration(): number {
  return stashCount;
}

// Each closing editor writes its own key in one synchronous operation. A
// shared list would lose simultaneous tab closes between read and write.
function editPrefix(): string {
  return `${STASH_KEY}.edit.${localStorage.getItem(PUBKEY_OWNER_KEY) ?? ''}.`;
}

function editSlot(noteId: string, editorKey?: string): string {
  return `${editPrefix()}${TAB_ID}.${editorKey ?? noteId}`;
}

function editSlots(): string[] {
  const keys: string[] = [];
  try {
    const prefix = editPrefix();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } catch { /* storage unavailable */ }
  return keys;
}

export function stashPendingEdit(noteId: string, body: string, editorKey?: string): string | undefined {
  // The demo keeps nothing once its tab closes, so it has nothing to stash.
  if (isDemoMode()) return;
  // A destructive wipe already started (or announced in another tab): never resurrect edits into storage.
  // Forced sign-outs that keep unsynced notes use a plain signout.* mark and stay unaffected.
  if (isWipeSignOutActive()) return;
  if (body.length > MAX_STASH_BYTES) return;
  const stamp = { at: new Date().toISOString(), tab: TAB_ID, seq: ++stashCount };
  try {
    const key = editorKey ?? editorKeyOf(noteId);
    const slot = editSlot(noteId, key);
    if (sealedWritesOn()) {
      const base = editorBaseOf(noteId, key);
      const sealed = base === undefined
        ? seal(body, `${STASH_AAD_PREFIX}${noteId}`)
        : seal([body, bodyMark(base)], `${BASED_AAD_PREFIX}${noteId}`);
      if (!sealed) {
        // Teardown after sign-out zeroed the key: skip rather than
        // write plaintext. Losing one in-flight edit on that edge is
        // the pre-stash world; writing plaintext would defeat the seal.
        logAuthEvent('seal:stash-skipped-no-key');
        return;
      }
      localStorage.setItem(
        slot,
        JSON.stringify({ v: base === undefined ? 2 : 4, noteId, sealed, ...stamp, ...epochMarker() }),
      );
      return slot;
    }
    localStorage.setItem(
      slot,
      JSON.stringify({ noteId, body, ...stamp })
    );
    return slot;
  } catch {
    /* quota or private-mode failure - the async save path may still win */
  }
}

let flushingForExit = false;

export function isFlushingEditorsForExit(): boolean {
  return flushingForExit;
}

/**
 * Make every open editor write what it holds now, as a closing tab does
 * (`useDebouncedMarkdownSave` answers `beforeunload`, `DrawingItem.tsx`
 * `pagehide`): for a page ending with no unload event (an updater's quit), or
 * before an unload that must not race the editor's unmount (lockReload.ts).
 */
export function flushEditorsForExit(): void {
  const prev = flushingForExit;
  flushingForExit = true;
  try {
    window.dispatchEvent(new Event('beforeunload'));
    window.dispatchEvent(new Event('pagehide'));
  } finally {
    flushingForExit = prev;
  }
}

/** Writes with no flush stash that a page ending on purpose waits for (a
 *  Markdown folder file, `MarkdownFilePane.tsx`). */
let exitWrites = 0;

export function trackExitWrite(write: Promise<unknown>): void {
  exitWrites++;
  const done = () => {
    exitWrites--;
  };
  write.then(done, done);
}

export function exitWritesRun(): boolean {
  return exitWrites > 0;
}

/** A reload must wait for every editor that flushed in this tab. */
export function tabEditWaits(): boolean {
  return editSlots().some((key) => {
    try {
      return (JSON.parse(localStorage.getItem(key) ?? 'null') as Stash | null)?.tab === TAB_ID;
    } catch { return false; }
  });
}

export function dropPendingEdit(noteId: string): void {
  settlePendingEdit(noteId, stashCount, editorKeyOf(noteId));
}

/** A write can only acknowledge its own mount's typing up to the generation
 *  it started with. Another editor or a later close still needs its copy. */
export function settlePendingEdit(noteId: string, upTo: number, editorKey?: string): void {
  if (!upTo) return;
  try {
    const slot = editSlot(noteId, editorKey);
    const raw = localStorage.getItem(slot);
    if (!raw) return;
    const stash = JSON.parse(raw) as Stash;
    if (stash.noteId === noteId && stash.tab === TAB_ID && typeof stash.seq === 'number' && stash.seq <= upTo) {
      localStorage.removeItem(slot);
    }
  } catch { /* boot will reconcile it */ }
}

function readSlot(slot: string): string | null {
  try {
    return localStorage.getItem(slot);
  } catch {
    return null;
  }
}

/** The waiting list as stored; an unreadable list reads as empty. */
function readWaiting(): string[] {
  return readStringList(WAITING_STASH_KEY);
}

/**
 * The notes whose typing waits in a slot (fresh, kept or waiting). A forced
 * wipe keeps their rows, or the next boot's replay finds no note and drops
 * the text (notesRepo.ts `clearLocalDatabase`). The id is a readable field of
 * every shape.
 */
export function stashedNoteIds(): string[] {
  const ids = new Set<string>();
  const add = (raw: string | null) => {
    if (!raw) return;
    try {
      const id = (JSON.parse(raw) as Stash).noteId;
      if (typeof id === 'string' && id) ids.add(id);
    } catch { /* not a stash */ }
  };
  for (const key of [STASH_KEY, KEPT_STASH_KEY, ...editSlots()]) add(readSlot(key));
  for (const raw of readWaiting()) add(raw);
  return [...ids];
}

/** Read-only snapshot of every stashed body (fresh, kept, and waiting) that
 *  can be opened right now, without consuming or mutating any slot. Used by
 *  local-only blob GC so an un-replayed edit never loses its media. */
export function readFlushStashBodies(): string[] {
  if (isDemoMode()) return [];
  const bodies: string[] = [];
  const inspect = (raw: string | null) => {
    if (!raw) return;
    try {
      const opened = openStash(JSON.parse(raw) as Stash);
      if (Array.isArray(opened) && typeof opened[0] === 'string') {
        bodies.push(opened[0]);
      }
    } catch { /* unreadable stash */ }
  };
  for (const key of [STASH_KEY, KEPT_STASH_KEY, ...editSlots()]) inspect(readSlot(key));
  for (const raw of readWaiting()) inspect(raw);
  return bodies;
}

/** Store the waiting list when it changed; false when the storage refused
 *  the write, which leaves the list as it was. */
function writeWaiting(before: string[], next: string[]): boolean {
  const list = [...new Set(next)];
  if (list.length > WAITING_MAX) return false;
  if (list.length === before.length && list.every((s, i) => s === before[i])) return true;
  try {
    if ((localStorage.getItem(WAITING_STASH_KEY) ?? '[]') !== JSON.stringify(before)) return false;
    if (list.length === 0) localStorage.removeItem(WAITING_STASH_KEY);
    else localStorage.setItem(WAITING_STASH_KEY, JSON.stringify(list));
    return true;
  } catch {
    logAuthEvent('seal:stash-wait-lost');
    return false;
  }
}

/** Keeps a stashed text as a copy of the note it was typed into, beside the
 *  version the note holds now. Resolves true once the copy exists. */
type KeepCopy = (note: LocalNote, text: string) => Promise<boolean>;

function decryptStash(key: Uint8Array, sealed: string, version: number, noteId: string, epoch: number) {
  const [n = '', ct = ''] = sealed.split(':');
  const prefix = version === 3 ? KEPT_AAD_PREFIX : version === 4 ? BASED_AAD_PREFIX : STASH_AAD_PREFIX;
  const aad = `${prefix}${noteId}`;
  const payload = openWithRing('local', key, (k) => decryptJsonAad<string | [string, string]>(base64ToBytes(ct), base64ToBytes(n), k, aad), epoch);
  return { payload, aad };
}

/** The text a stash holds and what is sealed beside it (the mark of v4, the
 *  fingerprint of v3), or null when it cannot be opened: a shape this build
 *  does not know, no key, or a seal that does not open (wrong account's key,
 *  or corruption, which leaves a breadcrumb). `waits`: sealed under a key
 *  epoch this device holds no key for yet, so the stash keeps its slot. */
function openStash(stash: Stash): [string, string?] | null | 'waits' {
  if (typeof stash.body === 'string') {
    // Legacy plaintext shape - written by reader-mode builds, and
    // honored exactly once so the last pre-writer session's in-flight
    // edit survives the upgrade boot.
    return [stash.body];
  }
  if (!((stash.v === 2 || stash.v === 3 || stash.v === 4) && stash.sealed && stash.noteId)) return null;
  const key = localDataKeyCopy();
  if (!key) return null;
  try {
    const { payload } = decryptStash(key, stash.sealed, stash.v, stash.noteId, epochOf(stash.e));
    return stash.v === 2 ? [payload as string] : (payload as [string, string]);
  } catch (err) {
    if (err instanceof KeyEpochUnknown) {
      logAuthEvent('seal:stash-waits-epoch');
      return 'waits';
    }
    logAuthEvent('seal:stash-open-failed');
    return null;
  } finally {
    key.fill(0);
  }
}

/** A stored stash sealed again under the current local key, or null when it
 *  needs nothing: plain, already current, of an epoch this device holds no
 *  key for, or a shape this build does not know. */
function resealStash(raw: string): string | null {
  let stash: Stash;
  try {
    stash = JSON.parse(raw) as Stash;
  } catch {
    return null;
  }
  if (!((stash.v === 2 || stash.v === 3 || stash.v === 4) && stash.sealed && stash.noteId)) return null;
  const epoch = epochOf(stash.e);
  if (epoch === currentKeyEpoch() || !holdsEpoch(epoch)) return null;
  const key = localDataKeyCopy();
  if (!key) return null;
  try {
    const { payload, aad } = decryptStash(key, stash.sealed, stash.v, stash.noteId, epoch);
    const sealed = seal(payload, aad);
    if (!sealed) return null;
    const rest: Stash = { ...stash };
    delete rest.e;
    return JSON.stringify({ ...rest, sealed, ...epochMarker() });
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}

/** A phrase change also covers edits still waiting for replay. */
export function resealStashSlots(): void {
  if (isDemoMode() || !sealedWritesOn()) return;
  for (const slot of [KEPT_STASH_KEY, ...editSlots()]) {
    try {
      const raw = readSlot(slot);
      const next = raw ? resealStash(raw) : null;
      if (next && readSlot(slot) === raw) localStorage.setItem(slot, next);
    } catch { /* the original opens through the ring */ }
  }
  const waiting = readWaiting();
  const resealed = waiting.map((raw) => resealStash(raw) ?? raw);
  if (resealed.every((raw, i) => raw === waiting[i])) return;
  try {
    if (localStorage.getItem(WAITING_STASH_KEY) === JSON.stringify(waiting)) writeWaiting(waiting, resealed);
  } catch {
    /* as above */
  }
}

/** A v4 stash against its note, decided on the row inside the replay write,
 *  so a pull that lands while this boot reads cannot be written over. */
async function settleBased(raw: string, noteId: string, at: string, body: string, mark: string | undefined, keepCopy?: KeepCopy): Promise<'applied' | 'dropped' | { keep: string }> {
  const seen: { row?: LocalNote; verdict: 'same' | 'newer' | 'moved' | 'write' } = { verdict: 'same' };
  // Typed before the crash, so the edit's time is the stash's, not the time
  // this boot replays it.
  const written = await updateNoteFrom(noteId, (current) => {
    seen.row = current;
    // The save it covers landed, or the note is gone.
    if (current.deleted === 1 || current.body === body) return null;
    if (bodyMark(current.body) !== mark) {
      // Written again after the stash, or rewritten under the editor with an
      // older stamp: a pull stored another device's version.
      seen.verdict = current.updatedAt >= at ? 'newer' : 'moved';
      return null;
    }
    seen.verdict = 'write';
    return { body };
  }, { editedAt: at });
  if (written) return 'applied';
  const { row, verdict } = seen;
  if (!row || verdict === 'same' || verdict === 'newer') return 'dropped';
  if (verdict === 'moved') {
    // The pulled version stays, and the typing is kept beside it rather than
    // written over it. A copy that fails keeps the text for the next boot.
    logAuthEvent('seal:stash-kept-as-copy');
    const kept = keepCopy ? await keepCopy(row, body).catch(() => false) : false;
    return kept ? 'dropped' : { keep: raw };
  }
  // Unlocking changes the stamp. Only a changed body supersedes this edit.
  if (sealedWritesOn()) {
    const sealed = seal([body, await fingerprint(row.body)], `${KEPT_AAD_PREFIX}${noteId}`);
    if (sealed) return { keep: JSON.stringify({ v: 3, noteId, sealed, at, ...epochMarker() }) };
  }
  return { keep: raw };
}

/** One stash against its note: written in, dropped, the form to keep, or
 *  `waits` for the key of its epoch. */
async function settle(raw: string, keepCopy?: KeepCopy): Promise<'applied' | 'dropped' | 'waits' | 'retry' | { keep: string }> {
  let stash: Stash;
  try {
    stash = JSON.parse(raw) as Stash;
  } catch {
    return 'dropped';
  }
  if (typeof stash?.noteId !== 'string' || !stash.noteId || typeof stash.at !== 'string' || !stash.at) return 'dropped';
  try {
    const opened = openStash(stash);
    if (opened === 'waits') {
      // A note gone from this device takes nothing, as below: a waiting
      // stash of an account this device no longer holds does not wait forever.
      try {
        const note = await getNote(stash.noteId);
        if (!note || note.deleted === 1) return 'dropped';
      } catch {
        /* the note is there and does not open yet: it waits with it */
      }
      return 'waits';
    }
    if (!Array.isArray(opened) || typeof opened[0] !== 'string') return 'dropped';
    const [body, base] = opened;
    if (stash.v === 4) return await settleBased(raw, stash.noteId, stash.at, body, base, keepCopy);
    const note = await getNote(stash.noteId);
    // The normal case is that the async save DID land (same content),
    // and this is a no-op. A deleted note takes nothing.
    if (!note || note.deleted === 1 || note.body === body) return 'dropped';
    if (!(await appliesToRow(stash, base, note))) {
      if (base !== undefined) logAuthEvent('seal:stash-superseded');
      return 'dropped';
    }
    // Typed before the crash, so the edit's time is the stash's, not the
    // time this boot replays it. Written only over the row as it was judged
    // above: a pull that landed since is not written over, and the text
    // waits for the next boot, which judges it against that pull.
    const judged = { unchanged: false };
    const written = await updateNoteFrom(stash.noteId, (row) => {
      if (row.body !== note.body || row.updatedAt !== note.updatedAt) return null;
      judged.unchanged = true;
      return { body };
    }, { editedAt: stash.at });
    if (written) return 'applied';
    if (!judged.unchanged) return { keep: raw };
    // Refused: the note is read-only, a flag that can arrive by sync
    // mid-edit. The typed text is kept, fingerprinted against the body
    // this refusal saw the first time and byte for byte after that.
    if (base === undefined && sealedWritesOn()) {
      const sealed = seal([body, await fingerprint(note.body)], `${KEPT_AAD_PREFIX}${stash.noteId}`);
      if (sealed) return { keep: JSON.stringify({ v: 3, noteId: stash.noteId, sealed, at: stash.at, ...epochMarker() }) };
    }
    return { keep: raw };
  } catch {
    // A failed read or aborted transaction says nothing about the edit.
    return 'retry';
  }
}

type Draft = { slot: string | null; raw: string };

function draftsByNote(): Map<string, Draft[]> {
  const groups = new Map<string, Draft[]>();
  const add = (slot: string | null, raw: string | null) => {
    if (!raw) return;
    let id: string;
    try { id = JSON.parse(raw)?.noteId; } catch { id = ''; }
    const group = groups.get(id) ?? [];
    if (slot === STASH_KEY) group.unshift({ slot, raw });
    else group.push({ slot, raw });
    groups.set(id, group);
  };
  // Free the kept slot first for unrelated notes. On the same note fresh has priority.
  for (const slot of [KEPT_STASH_KEY, STASH_KEY, ...editSlots()]) add(slot, readSlot(slot));
  for (const raw of readWaiting()) add(null, raw);
  return groups;
}

function acknowledge({ slot, raw }: Draft, replacement?: string): void {
  if (slot === null) {
    const list = readWaiting();
    writeWaiting(list, list.flatMap((entry) => entry !== raw ? [entry] : replacement ? [replacement] : []));
  } else if (readSlot(slot) === raw) {
    if (!replacement) localStorage.removeItem(slot);
    else if (replacement !== raw) localStorage.setItem(slot, replacement);
  }
}

async function appliesToRow(stash: Stash, base: string | undefined, note: LocalNote): Promise<boolean> {
  if (!stash.at || typeof stash.at !== 'string') return false;
  if (stash.v === 4) return bodyMark(note.body) === base;
  return base === undefined ? note.updatedAt < stash.at : await fingerprint(note.body) === base;
}

/** A write advances the row's stamp, which would make another editor's
 *  draft look superseded. Copy distinct drafts before changing that stamp. */
async function separateDrafts(id: string, drafts: Draft[], keepCopy?: KeepCopy): Promise<Draft[]> {
  try {
    const note = await getNote(id);
    if (!note || note.deleted === 1) return drafts;
    const ready: Draft[] = [];
    let text: string | undefined;
    for (const draft of drafts) {
      const stash = JSON.parse(draft.raw) as Stash;
      const opened = openStash(stash);
      // Settle superseded records before writing a new stamp. They cannot
      // claim the original note or turn the current edit into a copy.
      if (!Array.isArray(opened) || typeof opened[0] !== 'string' || opened[0] === note.body ||
          !(await appliesToRow(stash, opened[1], note))) {
        ready.unshift(draft);
        continue;
      }
      if (draft.slot === KEPT_STASH_KEY && drafts[0]?.slot === STASH_KEY && text !== undefined) {
        ready.push(draft);
        continue;
      }
      if (text === undefined || opened[0] === text) {
        text = opened[0];
        ready.push(draft);
        continue;
      }
      if (!(await keepCopy?.(note, opened[0]))) return [];
      acknowledge(draft);
    }
    return ready;
  } catch {
    return [];
  }
}

/** Keep each record on disk until its own write or copy commits. A tab
 *  closing during replay can replace a slot, so compare again after awaits. */
async function replay(keepCopy?: KeepCopy): Promise<boolean> {
  let applied = false;
  for (const [id, group] of draftsByNote()) {
    const drafts = id && group.length > 1 ? await separateDrafts(id, group, keepCopy) : group;
    for (const draft of drafts) {
      const { slot, raw } = draft;
      if (slot !== null && readSlot(slot) !== raw) break;
      const outcome = await settle(raw, keepCopy);
      // A later write to this note could make the failed draft look obsolete.
      if (outcome === 'retry') break;
      if (outcome === 'applied') applied = true;
      if (slot !== null && readSlot(slot) !== raw) break;
      try {
        if (outcome === 'waits') {
          // Legacy writers need their single slot free. Scoped records wait in place.
          if (slot !== STASH_KEY && slot !== KEPT_STASH_KEY) continue;
          const list = readWaiting();
          if (!writeWaiting(list, [...list, raw])) continue;
        } else if (typeof outcome === 'object') {
          if (slot !== STASH_KEY || readSlot(KEPT_STASH_KEY) !== null) {
            acknowledge(draft, outcome.keep);
            break;
          }
          localStorage.setItem(KEPT_STASH_KEY, outcome.keep);
        }
        acknowledge(draft);
      } catch {
        // A legacy plaintext refusal must never remain readable on disk.
        if (slot && sealedWritesOn() && readSlot(slot) === raw && typeof readJson<Stash | null>(slot, null)?.body === 'string') {
          try { localStorage.removeItem(slot); } catch { /* storage unavailable */ }
        }
        logAuthEvent('seal:stash-kept-lost');
        break;
      }
    }
  }
  return applied;
}

/** Concurrent boots must not make two conflict copies from one edit. */
export async function reconcileFlushStash(keepCopy?: KeepCopy): Promise<boolean> {
  if (isDemoMode()) return false;
  const locks = localDataLocks();
  return locks ? locks.request('pn-flush-stash', () => replay(keepCopy)) : replay(keepCopy);
}
