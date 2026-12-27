import { referenceBody } from './tasks/standaloneFormat';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@notes/shared';
import type { LocalNote } from './db';
import { TITLE_MAX_LENGTH } from './itemLimits';
import { inSection } from './sectionLock';
import type { View } from './views';
import type { TrackerEdits } from './checkIn';
import type { JournalTrackerData } from './trackerTypes';
import { getNote, updateNote, updateNoteFrom, updateTrackersFrom } from './notesRepo';
import { renameLinks } from './noteLinkRename';
import { createNoteVersion, hasQueuedVersionsForNote, historyGeneration, queueNoteVersion, unqueueNoteVersion, versionContent, withHistoryWrite } from './noteVersions';
import { isDemoMode, proUnlocked } from './demo';
import { isLocalTruthOnly } from './localOnly';
import { gcOnBodyChange, holdBlobsForVersion, markVersionActivity } from './imageGC';
import { attachmentLinks, fileNameForTitle, requestAttachmentName, unescapeMarkdownText } from './fileNames';
import { fileCount, hasStructuredBody, noteLinkName, pictureCount } from './notesViewUtils';
import { sameCover } from './noteCover';
import { sameInlineTags } from './inlineTags';
import { changesContent, trackerContent } from './editStamp';
import { setEditorBaseLookup, settlePendingEdit, stashGeneration } from './flushStash';
import { isBigLoss, LOSS_GAP_MS, planVersion, type VersionSession } from './versionSchedule';
import type { ImageStore } from './imageStore';
import type { PreparedImage } from './imageStore';
import type { AttachmentStore } from './attachmentStore';
import type { VimWriteResult } from './vim/vimTypes';
import { sha256Hex } from './sha256Hex';
import { loginPasswordEdit, vaultFormPatch, type VaultDecision } from './vaultFormSave';
import { noteEdited } from './editorMergeGuard';
import { registerDevBuffers } from './devInspect';

interface UseNoteEditingArgs {
  auth: { isPro: boolean; pubkey: string; encryptionKey: Uint8Array };
  supabase: SupabaseClient;
  notes: LocalNote[];
  setNotes: React.Dispatch<React.SetStateAction<LocalNote[]>>;
  saveTimer: React.MutableRefObject<number | null>;
  lastSyncAt: React.MutableRefObject<number>;
  runSync: () => Promise<void>;
  imageStoreRef: React.RefObject<ImageStore | null>;
  attachmentStoreRef: React.RefObject<AttachmentStore | null>;
  shutViews?: ReadonlySet<View>;
  isNoteLocked?: (n: LocalNote) => boolean;
  /** Called when a snapshot insert is rejected by RLS (Pro lapsed
   *  mid-edit). Caller decides how to surface - typically a one-time
   *  banner explaining that history is paused. See gap #6. */
  onSnapshotForbidden?: () => void;
  /** An open editor tried to save over a row that changed under it (a pull
   *  stored another device's version). The row is left alone; this keeps the
   *  editor's text as a copy and brings the editor up to date. `body` is null
   *  when the editor held nothing the row does not supersede. Resolves with
   *  the copy's id, or null when none was made. */
  onStaleEditorWrite?: (current: LocalNote, body: string | null) => Promise<string | null>;
}

export type ContactEdit = (current: LocalNote) => { body: string; title?: string } | null;

export interface UseNoteEditingReturn {
  handleTitleChange: (id: string, title: string, expectedTitle?: string) => Promise<void>;
  /** Remember the title a note carries, so a later blur can tell whether
   *  it was renamed. Call from the title field's focus handler. */
  handleTitleFocus: (id: string) => void;
  /** Commit a rename: point every note-link that named the old title at the
   *  new one. Resolves with the number of notes rewritten. */
  handleTitleBlur: (id: string) => Promise<number>;
  /** Save a body. An editor passes its `editorKey`, and the save is refused
   *  when the row no longer holds the body that editor last loaded or wrote.
   *  Resolves true when the row holds the body: written, or already there. */
  handleBodyChange: (id: string, body: string | ContactEdit, editorKey?: string, image?: PreparedImage) => Promise<boolean>;
  pendingBodySave: (id: string) => Promise<boolean> | undefined;
  /** Mounts release their slot on unmount. Rebasing updates it without a second hold. */
  registerEditorBody: (editorKey: string, body: string, mounted?: boolean) => void | (() => void);
  /** The open editor of this note now shows `body`: the app replaced its
   *  text in place, so its next save starts from there. */
  resetEditorBody: (noteId: string, body: string) => void;
  /** True when the open editor of this note was found behind its row. */
  isEditorStale: (noteId: string) => boolean;
  handleTagsChange: (id: string, tags: string[]) => Promise<void>;
  handleTrackersChange: (id: string, trackers: JournalTrackerData) => Promise<void>;
  handleTrackersPatch: (id: string | TrackerEdits, patch: JournalTrackerData, accepts?: (current: LocalNote) => boolean) => Promise<boolean>;
  /** Commit a vault form's Save: the body, and for a login its tracker map,
   *  in one write. Resolves false when the write was refused. */
  handleVaultSave: (id: string, body: string, trackers?: Record<string, unknown>, opening?: LocalNote, decision?: VaultDecision) => Promise<boolean>;
  scheduleSync: () => void;
  /** Record a note edit against the server-version cadence (versionSchedule.ts). */
  recordEdit: (id: string, before: LocalNote | undefined, bodyAfter?: string) => void;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false }) => void;
  contentHash: (n: LocalNote) => Promise<string>;
  lastVersionHashRef: React.MutableRefObject<Map<string, string>>;
  /** The note's text was replaced from outside its editing session (a
   *  restore from history): the next edit starts a new session, so the state
   *  it starts from is kept as a version. */
  restartVersionSession: (id: string) => void;
  /** Resolves once every version save of the note started so far is done,
   *  its queue write after a failure included. */
  versionSavesSettled: (id: string) => Promise<void>;
  /** Flush any pending body edits into React state. Call on note switch
   *  and before sync so the notes array is current. */
  flushEditingBody: () => void;
  /** In-flight body per note, including both panes. */
  editingBodyRef: React.MutableRefObject<Map<string, string>>;
}

const MIN_SYNC_INTERVAL_MS = 10000;
// Keep recent mounts for late flushes, without aging out a live side pane.
const EDITOR_KEYS_KEPT = 32;

function trimEditors<T>(entries: Map<string, T>, mounted: Set<string>) {
  if (entries.size <= EDITOR_KEYS_KEPT) return;
  for (const key of entries.keys()) {
    if (!mounted.has(key)) entries.delete(key);
    if (entries.size <= EDITOR_KEYS_KEPT) break;
  }
}

let editorMounts = 0;
// A replaced editor can still flush while its successor shows the same note.
function newEditorKey(noteId: string): string {
  editorMounts += 1;
  return `${noteId}#${editorMounts}`;
}
// Every task checkbox in a body, in order, as one string (" x  X"). Cheaper
// than parsing the task lines on every save, and a tick, an added task or a
// removed one all change it; a stray "[x]" in prose only costs a flush.
const taskBoxes = (body: string) => body.match(/\[[ xX]\]/g)?.join('') ?? '';
const noteOfKey = (editorKey: string) => editorKey.slice(0, editorKey.lastIndexOf('#'));
const SYNC_DEBOUNCE_MS = 1500;

export function useNoteEditing({
  auth,
  supabase,
  notes,
  setNotes,
  saveTimer,
  lastSyncAt,
  runSync,
  imageStoreRef,
  attachmentStoreRef,
  isNoteLocked,
  shutViews,
  onSnapshotForbidden,
  onStaleEditorWrite,
}: UseNoteEditingArgs): UseNoteEditingReturn {
  /** The content hash of the last version this run saved, per note. */
  const lastVersionHashRef = useRef<Map<string, string>>(new Map());
  /** Each note's editing session, for versionSchedule.ts. */
  const versionSessionsRef = useRef<Map<string, VersionSession>>(new Map());
  /** A version that failed to save (offline, a server error), kept to try
   *  again on a later edit: it is the state before an edit, and no later
   *  version holds it. */
  const pendingVersionRef = useRef<Map<string, { note: LocalNote; at: number; versionId: string; generation: string }>>(new Map());
  /** Releases the blobs the state in a note's retry slot names (imageGC.ts
   *  holdBlobsForVersion): no GC path may remove them before it is saved. */
  const pendingHoldRef = useRef<Map<string, () => void>>(new Map());
  /** Set once this view is gone: a version save that fails after that has no
   *  one left to try it again, so it takes no retry slot and no hold. */
  const disposedRef = useRef(false);
  /** Version saves still on their way, per note. The blob GC of an edit waits
   *  for them, so the history it reads holds the state an edit removed. */
  const versionSavesRef = useRef<Map<string, Set<Promise<void>>>>(new Map());
  /** In-flight body edits that haven't been flushed to React state yet.
   *  Avoids triggering setNotes (and the full re-render cascade) on
   *  every keystroke. Map<noteId, body>. */
  const editingBodyRef = useRef<Map<string, string>>(new Map());
  /** Previous body before editing started, used for image GC diff. */
  const editingBodyOldRef = useRef<Map<string, string>>(new Map());
  /** The "last edited" date each buffered body's write stored, so the flush
   *  shows it rather than the one from before the edit. */
  const editingEditedAtRef = useRef<Map<string, string>>(new Map());
  /** The notes array of the latest render. A save that runs from a debounce
   *  timer carries the closure of the render it was typed in, whose array
   *  can predate a pull that has landed since. */
  const latestNotesRef = useRef(notes);
  latestNotesRef.current = notes;
  const shutRef = useRef(shutViews);
  shutRef.current = shutViews;
  const hidden = (n: LocalNote) => !!shutRef.current && inSection(n, shutRef.current);
  const isNoteLockedRef = useRef(isNoteLocked);
  isNoteLockedRef.current = isNoteLocked;
  const locked = (n: LocalNote) => Boolean(isNoteLockedRef.current?.(n));
  const mountedEditors = useRef(new Set<string>());
  const editorBodyRef = useRef<Map<string, string>>(new Map());
  /** Editor instances found stale: where their later saves go (the copy's id,
   *  once made), and the body the instance last knew. */
  const staleEditorRef = useRef<Map<string, { copy: Promise<string | null>; known: string }>>(new Map());
  /** The last body save of each note still running, and the body it writes. */
  const bodySaveRef = useRef<Map<string, { body: string | ContactEdit; editorKey?: string; run: Promise<boolean> }>>(new Map());

  /** The latest editor mount of each note, for resetEditorBody. */
  const latestEditorKeyRef = useRef<Map<string, string>>(new Map());

  // Replay the tab-close stash only onto the body that editor saw (flushStash.ts).
  useEffect(() => {
    setEditorBaseLookup((noteId, key = latestEditorKeyRef.current.get(noteId)) => {
      return key === undefined ? undefined : editorBodyRef.current.get(key);
    }, (id) => latestEditorKeyRef.current.get(id));
    const holds = pendingHoldRef.current;
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      setEditorBaseLookup(null);
      // A retry slot dies with this view (a sign-out), and its hold with it.
      for (const release of holds.values()) release();
      holds.clear();
    };
  }, []);

  const registerEditorBody = useCallback((editorKey: string, body: string, mounted = false) => {
    const pins = mountedEditors.current;
    if (mounted) pins.add(editorKey);
    const map = editorBodyRef.current;
    map.delete(editorKey);
    map.set(editorKey, body);
    trimEditors(map, pins);
    const latest = latestEditorKeyRef.current;
    latest.delete(noteOfKey(editorKey));
    latest.set(noteOfKey(editorKey), editorKey);
    if (latest.size > EDITOR_KEYS_KEPT) {
      for (const [id, key] of latest) if (!map.has(key)) latest.delete(id);
    }
    if (mounted) return () => { pins.delete(editorKey); };
  }, []);

  const resetEditorBody = useCallback((noteId: string, body: string) => {
    const key = latestEditorKeyRef.current.get(noteId);
    if (key !== undefined && editorBodyRef.current.has(key)) editorBodyRef.current.set(key, body);
    // The buffer held the body from before the rewrite.
    if (editingBodyRef.current.has(noteId)) editingBodyRef.current.set(noteId, body);
  }, []);

  /** True when the open editor of this note was found behind its row: its
   *  text belongs to the copy, so nothing may replace that text in place. */
  const isEditorStale = useCallback((noteId: string) => {
    const key = latestEditorKeyRef.current.get(noteId);
    return key !== undefined && staleEditorRef.current.has(key);
  }, []);

  function scheduleSync() {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    const sinceLast = Date.now() - lastSyncAt.current;
    const delay = Math.max(SYNC_DEBOUNCE_MS, MIN_SYNC_INTERVAL_MS - sinceLast);
    saveTimer.current = window.setTimeout(() => {
      lastSyncAt.current = Date.now();
      void runSync();
    }, delay);
  }

  /** The in-memory twin of a write, by the same "last edited" rule as
   *  updateNote: a content change under a new stamp moves the date; a write
   *  that keeps the stamp, or says `edit: false`, keeps it. */
  function patchLocal(id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false }) {
    setNotes((prev) =>
      prev.map((n) => {
        if (n.id !== id) return n;
        const edited = opts?.edit !== false && nextUpdatedAt !== n.updatedAt && changesContent(n, patch);
        return {
          ...n,
          ...patch,
          updatedAt: nextUpdatedAt,
          editedAt: patch.editedAt ?? (edited ? nextUpdatedAt : (n.editedAt ?? n.updatedAt)),
          dirty: 1,
        };
      })
    );
  }

  async function contentHash(n: LocalNote): Promise<string> {
    return sha256Hex(new TextEncoder().encode(versionContent(n, auth.pubkey)));
  }

  // Version scheduling applies to this device's edits. A pull already
  // belongs to the other device's history session.
  function recordEdit(id: string, before: LocalNote | undefined, bodyAfter?: string) {
    // Demo uses local versions. Pro alone cannot queue history before sync.
    if (!before || !proUnlocked(auth.isPro) || isLocalTruthOnly()) return;
    const bigLoss = bodyAfter !== undefined && isBigLoss(before.body, bodyAfter);
    const now = Date.now();
    const pending = pendingVersionRef.current.get(id);
    const plan = planVersion(versionSessionsRef.current.get(id), now, bigLoss);
    versionSessionsRef.current.set(id, plan.session);
    // A state that failed to save goes first: it is older than any new one.
    const retry = pending && (plan.take || now - pending.at >= LOSS_GAP_MS) ? pending.note : undefined;
    if (!retry && !plan.take) return;
    const saves = versionSavesRef.current.get(id) ?? new Set<Promise<void>>();
    versionSavesRef.current.set(id, saves);
    // The state to keep names blobs the edit may have just removed; they stay
    // until it is saved, or until the retry slot holds them in its place.
    const release = plan.take ? holdBlobsForVersion(referenceBody(before)) : () => {};
    // Capture before waiting for the lock. A clear can commit while this
    // save waits, including in another tab.
    const started = historyGeneration(id).catch((err: unknown) => {
      console.error('[history] could not read deletion state', err);
      return null;
    });
    const saving: Promise<void> = withHistoryWrite(id, async () => {
      const generation = await started;
      if (generation === null || generation !== await historyGeneration(id)) return;
      if (pending && pendingVersionRef.current.get(id) === pending) {
        if (pending.generation !== await historyGeneration(id, pending.versionId)) setPendingVersion(id, null);
        else if (retry) await saveVersion(id, retry, generation, pending.versionId);
      }
      if (plan.take) await saveVersion(id, before, generation);
    })
      .catch((err: unknown) => console.error('[history] could not keep a version', err))
      .finally(() => {
        release();
        saves.delete(saving);
        if (saves.size === 0 && versionSavesRef.current.get(id) === saves) versionSavesRef.current.delete(id);
      });
    saves.add(saving);
  }

  /** Put a state in a note's retry slot, or empty it (null), holding the
   *  blobs the slot's state names for as long as it stays there. */
  function setPendingVersion(id: string, entry: { note: LocalNote; at: number; versionId: string; generation: string } | null) {
    if (entry && disposedRef.current) return;
    const previous = pendingHoldRef.current.get(id);
    if (entry) {
      pendingVersionRef.current.set(id, entry);
      pendingHoldRef.current.set(id, holdBlobsForVersion(referenceBody(entry.note)));
    } else {
      pendingVersionRef.current.delete(id);
      pendingHoldRef.current.delete(id);
    }
    previous?.();
  }

  function restartVersionSession(id: string) {
    versionSessionsRef.current.delete(id);
  }

  /**
   * Blob GC for a saved body: the blobs `oldBody` named and `body` does not. Runs
   * after the write, so a refused save never collects a blob the row still shows,
   * and after the note's version saves, so the history holds them. A state waiting
   * to be saved again holds its blobs through holdBlobsForVersion.
   */
  function collectRemovedBlobs(id: string, oldBody: string, body: string) {
    const imageStore = imageStoreRef.current;
    if (!imageStore) return;
    const attachmentStore = attachmentStoreRef.current;
    void (async () => {
      await versionSavesSettled(id);
      await gcOnBodyChange(
        imageStore,
        oldBody,
        body,
        id,
        auth.isPro && !isLocalTruthOnly() ? { supabase, encryptionKey: auth.encryptionKey, noteId: id } : undefined,
        attachmentStore,
      );
    })();
  }

  /** Resolves once every version save of this note started so far is done. */
  async function versionSavesSettled(id: string): Promise<void> {
    await Promise.all(versionSavesRef.current.get(id) ?? []);
  }

  async function saveVersion(id: string, note: LocalNote, generation: string, versionId: string = crypto.randomUUID()) {
    // Nothing to go back to: a body without a letter or a digit, such as a
    // new note, an empty task list or a journal entry's blank template, and
    // for a journal entry no tracker value either.
    const tracked = (note.type === 'journal' || note.type === 'custom') && Object.keys(trackerContent(note.trackers)).length > 0;
    if (!tracked && !/[\p{L}\p{N}]/u.test(note.body)) return;
    // A version row holds a foreign key into notes, so the server must
    // already hold the note. syncedNonce is the one field that proves it:
    // both the push and the pull stamp it. A note born a moment ago has no
    // earlier state worth keeping anyway. The demo never syncs and keeps its
    // versions locally, so it has no parent to wait for.
    if (note.syncedNonce == null && !isDemoMode()) {
      // Kept until the note has synced; drainVersionQueue sends it then.
      if (!auth.encryptionKey.every((b) => b === 0)) await queueNoteVersion(note, auth.encryptionKey, await contentHash(note), versionId, generation);
      return;
    }
    // Only the kept state itself leaves the retry slot: a newer state that
    // saves says nothing about the older one.
    const settle = () => {
      if (pendingVersionRef.current.get(id)?.note === note) setPendingVersion(id, null);
    };
    const h = await contentHash(note);
    // The same state already went out: a request still on its way holds its
    // blobs until it lands (below), and a failure puts it back in the slot.
    if (lastVersionHashRef.current.get(id) === h) return settle();
    // Do not let a new session overtake this note's offline snapshots.
    if (!isDemoMode() && await hasQueuedVersionsForNote(id).catch(() => false)
        && await queueNoteVersion(note, auth.encryptionKey, h, versionId, generation)) return settle();
    const prevHash = lastVersionHashRef.current.get(id);
    lastVersionHashRef.current.set(id, h);
    // The state names blobs no saved version may name yet: they stay for as
    // long as its request is out.
    const release = holdBlobsForVersion(referenceBody(note));
    try {
      const result = await createNoteVersion(supabase, auth.pubkey, auth.encryptionKey, note, versionId, generation);
      if (result.ok) {
        markVersionActivity();
        await unqueueNoteVersion(h, id, versionId);
        return settle();
      }
      if (prevHash === undefined) lastVersionHashRef.current.delete(id);
      else lastVersionHashRef.current.set(id, prevHash);
      if (result.code === 'retired') return settle();
      // RLS rejection - Pro lapsed mid-edit. Bubble to the caller
      // (NotesView), which dedupes to one banner per session. Nothing to retry.
      if (result.code === '42501') {
        setPendingVersion(id, null);
        onSnapshotForbidden?.();
        return;
      }
      if (await queueNoteVersion(note, auth.encryptionKey, h, versionId, generation)) return settle();
      const kept = pendingVersionRef.current.get(id);
      setPendingVersion(id, { note: kept?.note ?? note, versionId: kept?.versionId ?? versionId, generation, at: Date.now() });
    } finally {
      release();
    }
  }

  /** The note as the app holds it now, with a body still in the buffer. */
  function currentNote(id: string): LocalNote | undefined {
    const n = latestNotesRef.current.find((x) => x.id === id);
    const body = editingBodyRef.current.get(id);
    return n && body !== undefined ? { ...n, body } : n;
  }

  async function handleTitleChange(id: string, title: string, expectedTitle?: string) {
    const clamped = title.slice(0, TITLE_MAX_LENGTH);
    const before = currentNote(id);
    if (before && (locked(before) || (expectedTitle !== undefined && before.title !== expectedTitle))) return;
    const now = new Date().toISOString();
    patchLocal(id, { title: clamped }, now);
    let unchangedRow = null as LocalNote | null;
    const written = await updateNoteFrom(id, (current) => {
      // Discard can only take back the title the form wrote.
      if (locked(current) || (expectedTitle !== undefined && current.title !== expectedTitle)) {
        unchangedRow = current;
        return null;
      }
      return { title: clamped };
    });
    if (unchangedRow) {
      const restored = unchangedRow;
      setNotes((prev) => prev.map((n) => (n.id === id ? restored : n)));
      return;
    }
    if (written) recordEdit(id, before);
    scheduleSync();
  }

  /* ---------------------------------------------------------------- */
  /* Rename propagation                                                */
  /* ---------------------------------------------------------------- */

  /**
   * The title a note carried when its title field last took focus. Blur is the
   * commit point, not the keystroke: `handleTitleChange` fires per typed character,
   * so propagating from there would rewrite every referencing note once per letter
   * and retarget links at half-typed titles. Closing the tab mid-word is the one miss.
   */
  const titleAtFocusRef = useRef<Map<string, string>>(new Map());

  function handleTitleFocus(id: string) {
    const current = latestNotesRef.current.find((n) => n.id === id);
    // The NAME a link could have used, not the stored title. For an unnamed
    // bookmark those differ: it stores '' and is called by its domain, so
    // giving it a name has to move the `[[github.com]]` links, and clearing
    // that name again has to move them back.
    titleAtFocusRef.current.set(id, current ? noteLinkName(current, locked(current)) : '');
  }

  /**
   * A file item holding one file keeps its file name with its title, as a
   * chip rename already sets the title. A note of several files, or
   * one with a picture beside its file, keeps its file names.
   */
  function nameSoleFile(id: string, title: string) {
    const note = currentNote(id);
    if (!note || locked(note) || note.type !== 'file' || note.body.includes('pn:img/')) return;
    const links = attachmentLinks(note.body);
    if (links.length !== 1) return;
    const next = fileNameForTitle(title, unescapeMarkdownText(links[0]!.name));
    if (next) requestAttachmentName(links[0]!.uuid, next);
  }

  /**
   * Point every note-link that named the old title at the new one, so a
   * rename does not orphan the links into that note. Returns the
   * number of LINKS moved, not notes, because that is what the user just
   * watched change.
   */
  async function handleTitleBlur(id: string): Promise<number> {
    const from = titleAtFocusRef.current.get(id);
    titleAtFocusRef.current.delete(id);
    if (from === undefined) return 0;
    const stored = await getNote(id);
    const latest = latestNotesRef.current;
    const renamed = latest.find((n) => n.id === id);
    if (renamed?.type === 'template' || stored?.type === 'template') return 0;
    const storedLocked = Boolean(stored && locked(stored));
    if (storedLocked && stored!.title !== renamed?.title) return 0;
    const renamedLocked = Boolean((renamed && locked(renamed)) || storedLocked);
    const target = storedLocked ? stored : renamed;
    const to = target ? noteLinkName(target, renamedLocked) : '';
    if (to && from !== to && !renamedLocked) nameSoleFile(id, to);
    if (!from || !to || from === to) return 0;

    const result = await renameLinks(latest, id, from, to, auth.pubkey, () => !disposedRef.current, hidden, locked);
    if (!result) return 0;
    const { update, count } = result;
    setNotes(update);
    scheduleSync();
    return count;
  }

  /** Flush pending body edits into React state. Call before sync, on
   *  note switch, and anywhere the notes array must reflect the latest
   *  body. This is the ONLY place body edits touch setNotes. */
  const flushEditingBody = useCallback(() => {
    const map = editingBodyRef.current;
    if (map.size === 0) return;
    const entries = Array.from(map.entries());
    const editedAts = new Map(editingEditedAtRef.current);
    map.clear();
    editingBodyOldRef.current.clear();
    editingEditedAtRef.current.clear();
    setNotes((prev) =>
      prev.map((n) => {
        const entry = entries.find(([id]) => id === n.id);
        if (!entry) return n;
        const [, body] = entry;
        const editedAt = editedAts.get(n.id);
        // Typed and then undone: the body is back, but the writes were edits.
        if (n.body === body) return editedAt && editedAt !== n.editedAt ? { ...n, editedAt } : n;
        return { ...n, body, ...(editedAt ? { editedAt } : {}), dirty: 1 };
      }),
    );
  // Refs are stable; setNotes is a React dispatch - stable by contract.
  }, [setNotes]);

  /** Keep the text of a stale editor: the first save makes the copy, every
   *  later save of that instance goes into it. */
  async function keepStaleText(id: string, editorKey: string, body: string): Promise<boolean> {
    const dead = staleEditorRef.current.get(editorKey);
    if (!dead) return false;
    const pending = dead.copy;
    const copyId = await pending.catch(() => null);
    // Another save of this instance made the copy while this one waited.
    if (dead.copy !== pending) return keepStaleText(id, editorKey, body);
    if (copyId && (await updateNote(copyId, { body }))) return true;
    // No copy yet: nothing was kept when the instance was found stale, or the
    // copy failed, or it now refuses edits. A text with something in it gets
    // a copy of its own.
    if (body === dead.known) return false;
    dead.copy = getNote(id).then((current) => (current ? keepAsCopy(current, body) : null)).catch(() => null);
    return (await dead.copy) !== null;
  }

  /** onStaleEditorWrite that never rejects: a failure leaves no copy, and
   *  the next save of the stale editor tries again. */
  function keepAsCopy(current: LocalNote, body: string | null): Promise<string | null> {
    if (!onStaleEditorWrite) return Promise.resolve(null);
    return onStaleEditorWrite(current, body).catch((err: unknown) => {
      console.error('[edit] could not keep the text of a stale editor', err);
      return null;
    });
  }

  /** True once the row holds `body`, false when the save was refused. */
  function handleBodyChange(id: string, body: string | ContactEdit, editorKey?: string, image?: PreparedImage): Promise<boolean> {
    const run = typeof body === 'function'
      ? writeForm(id, 'contact', body, image)
      : writeBody(id, body, editorKey, image);
    bodySaveRef.current.set(id, { body, editorKey, run });
    const done = () => {
      if (bodySaveRef.current.get(id)?.run === run) bodySaveRef.current.delete(id);
    };
    // ContactItem handles its own retry. Editor errors still surface through finally.
    if (typeof body === 'function') void run.then(done, done);
    else void run.finally(done);
    return run;
  }

  async function writeBody(id: string, body: string, editorKey?: string, image?: PreparedImage): Promise<boolean> {
    const stashedUpTo = stashGeneration();
    const settled = () => settlePendingEdit(id, stashedUpTo, editorKey);
    if (editorKey !== undefined && staleEditorRef.current.has(editorKey)) {
      if (await keepStaleText(id, editorKey, body)) settled();
      return false;
    }
    const buffered = editingBodyRef.current.get(id);
    const prevBody = buffered ?? latestNotesRef.current.find((n) => n.id === id)?.body;
    if (prevBody === body) {
      // A flush can put optimistic text in the list before the write finishes.
      const running = bodySaveRef.current.get(id);
      const saved = running?.body === body && running.editorKey === editorKey
        ? await running.run
        : (await getNote(id))?.body === body;
      if (saved) settled();
      return saved;
    }
    // Every editor's save (the Markdown view's text box too) holds back
    // another tab's line merge of this note for a while.
    noteEdited(id);

    const gcOldBody = editingBodyOldRef.current.get(id) ?? prevBody ?? '';

    // The body this editor instance last showed, and from here on the one it
    // shows now. Set before the write, so a second save that starts while
    // this one is in flight expects this body, not the one before it.
    const known = editorKey === undefined ? undefined : editorBodyRef.current.get(editorKey);
    // A key the record no longer holds belongs to an editor long replaced:
    // nothing says what it showed, so its save is refused like a stale one.
    const unknownKey = editorKey !== undefined && known === undefined;
    if (editorKey !== undefined && known !== undefined) editorBodyRef.current.set(editorKey, body);
    // Behind its row already, as far as this render can tell: the notes
    // array holds a body this editor never showed. Its text stays out of the
    // buffer, because everything that reads "the freshest body" (exports,
    // the task actions of the menu) reads the buffer first, and would carry
    // the old text out or write it back.
    const behind = unknownKey || (known !== undefined && prevBody !== known);

    // Store in ref - does NOT trigger React re-render
    if (!behind) {
      editingBodyOldRef.current.set(id, gcOldBody);
      editingBodyRef.current.set(id, body);
    }

    // The list may have consumed this buffer during the transaction. Undo
    // only this optimistic edit, leaving a later save or a pull untouched.
    const rollback = () => {
      if (editorKey !== undefined && known !== undefined && editorBodyRef.current.get(editorKey) === body) {
        editorBodyRef.current.set(editorKey, known);
      }
      if (behind) return;
      if (editingBodyRef.current.get(id) === body) {
        if (buffered !== undefined) editingBodyRef.current.set(id, buffered);
        else {
          editingBodyRef.current.delete(id);
          editingBodyOldRef.current.delete(id);
          editingEditedAtRef.current.delete(id);
        }
      } else if (!editingBodyRef.current.has(id) && prevBody !== undefined) {
        setNotes((prev) => prev.map((n) => n.id === id && n.body === body ? { ...n, body: prevBody } : n));
      }
    };
    // A row that no longer holds the body this editor knew was rewritten under it,
    // by a pull of another device's version. Writing would put the editor's old text
    // over that version with the new version's nonce as its base, and the push would
    // take it as an ordinary edit. The check runs inside the write's transaction, so
    // a pull that lands between a read and the write cannot slip past it.
    let refused = false;
    let staleRow: LocalNote | null = null;
    // The row as it stood before this save: the state a version keeps.
    let rowBefore: LocalNote | undefined;
    let settleCopy: (copyId: string | null) => void = () => {};
    // No explicit timestamp: updateNote's monotonic nextStamp keeps same-millisecond
    // generations strictly ordered.
    const written = await updateNoteFrom(
      id,
      (current) => {
        if (editorKey === undefined || (known !== undefined && current.body === known)) {
          rowBefore = current;
          return { body };
        }
        refused = true;
        if (!staleEditorRef.current.has(editorKey)) {
          staleRow = current;
          staleEditorRef.current.set(editorKey, {
            copy: new Promise((resolve) => { settleCopy = resolve; }),
            known: known ?? current.body,
          });
        }
        return null;
      },
      {
        stageImage: image?.stage,
        onWrite: (stored) => {
          if (editingBodyRef.current.has(id)) editingEditedAtRef.current.set(id, stored.editedAt);
          // The body was already flushed (an editor mode switch flushes while
          // the write is in flight), so the date goes straight to the list.
          else setNotes((prev) => prev.map((n) => (n.id === id && n.editedAt !== stored.editedAt ? { ...n, editedAt: stored.editedAt } : n)));
        },
      },
    ).catch((error: unknown) => {
      rollback();
      settleCopy(null);
      throw error;
    });
    if (refused && editorKey !== undefined) {
      // Only this save's own entry leaves the buffer: a newer editor of the
      // same note may hold one by now.
      if (editingBodyRef.current.get(id) === body) {
        editingBodyRef.current.delete(id);
        editingBodyOldRef.current.delete(id);
        editingEditedAtRef.current.delete(id);
      }
      const found = staleRow as LocalNote | null;
      if (!found) {
        // A save that started alongside the one that found the editor stale.
        if (await keepStaleText(id, editorKey, body)) settled();
        return false;
      }
      const copyId = await keepAsCopy(found, body === known || body === found.body ? null : body);
      settleCopy(copyId);
      if (copyId !== null || body === found.body || body === known) settled();
      trimEditors(staleEditorRef.current, mountedEditors.current);
      return false;
    }
    if (!written) {
      rollback();
      return false;
    }
    image?.upload();
    // Written after all: the row had caught up by the time the write ran. The
    // buffer takes the body now, as it does for every save that writes.
    if (behind && editorBodyRef.current.get(editorKey as string) === body) editingBodyRef.current.set(id, body);
    // A tab-close stash this save carries is done once it is in the row.
    settled();

    // The state before this edit may become a version, and that version can
    // be the only thing still naming an image the edit removed.
    recordEdit(id, rowBefore as LocalNote | undefined, body);
    // Image GC: diff against the original body from before editing started.
    collectRemovedBlobs(id, gcOldBody, body);
    // A STRUCTURED body is not a live editor document: a bookmark, login, card or SSH
    // key is committed once, by a form, and every surface that draws it renders from
    // the notes array (row URL line and favicon, vault view mode, the editor's field).
    // Leaving the new body in the ref (right for the markdown editor, which owns its
    // text) kept those on the OLD body until something else flushed.
    // Same type list and reasoning as the note-link retarget skip above.
    const type = notes.find((n) => n.id === id)?.type;
    // The row's file and picture icons and inline `#tags` (active tag filter
    // and counts for explicit tags) read the notes array too, so a save that
    // adds or removes any of them flushes as well. Ordinary typing leaves all
    // three unchanged and keeps the list still.
    // Spec: issue #759.
    const listBody = latestNotesRef.current.find((n) => n.id === id)?.body ?? '';
    if (
      hasStructuredBody(type)
      || fileCount(listBody) !== fileCount(body)
      || pictureCount(listBody) !== pictureCount(body)
      || !sameInlineTags(listBody, body)
      // A tick, or a task added or removed, moves the Tasks list and its
      // badge, which read the notes array too.
      || taskBoxes(listBody) !== taskBoxes(body)
      // The row and the tile draw the note's cover from the notes array too.
      || !sameCover(listBody, body)
    ) {
      flushEditingBody();
    }
    scheduleSync();
    return true;
  }

  async function handleTagsChange(id: string, tags: string[]) {
    const now = new Date().toISOString();
    patchLocal(id, { tags }, now);
    await updateNote(id, { tags });
    scheduleSync();
    // No version: a tag change alone is not worth one of the 50 slots, and
    // the next version records the tags as they are then.
  }

  async function handleTrackersChange(id: string, trackers: JournalTrackerData) {
    const before = currentNote(id);
    const now = new Date().toISOString();
    patchLocal(id, { trackers: trackers as Record<string, unknown> }, now);
    const written = await updateNote(id, { trackers: trackers as Record<string, unknown> });
    scheduleSync();
    // A tracker value is part of what a version records; the entry's date
    // and the backfill mark are bookkeeping and make none.
    if (written && before && changesContent(before, { trackers: trackers as Record<string, unknown> })) recordEdit(id, before);
  }

  /**
   * Merge tracker values into an entry against the row as stored, inside the write.
   * The check-in card writes this way: it sits beside the editor, and a snapshot
   * taken when it rendered could undo a value the entry's own pills wrote later.
   * A key set to undefined is removed. A read-only entry takes nothing.
   */
  async function handleTrackersPatch(
    id: string | TrackerEdits, patch: JournalTrackerData, accepts?: (current: LocalNote) => boolean,
  ): Promise<boolean> {
    const ids = typeof id === 'string' ? [id] : [...id.keys()];
    const changes = await updateTrackersFrom(ids, (current) => {
      if (accepts && !accepts(current)) return null;
      const edit = typeof id === 'string' ? patch : id.get(current.id)!(current);
      const next = { ...current.trackers };
      for (const [key, value] of Object.entries(edit)) {
        if (value === undefined) delete next[key];
        else next[key] = value;
      }
      return next;
    });
    if (!changes.length) return false;
    for (const { row, trackers } of changes) {
      patchLocal(row.id, { trackers }, new Date().toISOString());
      if (changesContent(row, { trackers })) recordEdit(row.id, row);
    }
    scheduleSync();
    return true;
  }

  async function handleVaultSave(
    id: string, body: string, trackers?: Record<string, unknown>, opening = currentNote(id), decision?: VaultDecision,
  ): Promise<boolean> {
    if (!opening || opening.id !== id) return false;
    return writeForm(id, opening.type, (current) => {
      return vaultFormPatch(opening, current, body, trackers, decision, TITLE_MAX_LENGTH);
    });
  }

  async function writeForm(
    id: string, type: LocalNote['type'], build: Parameters<typeof updateNoteFrom>[1], image?: PreparedImage,
  ): Promise<boolean> {
    let before: LocalNote | undefined;
    let replacement: LocalNote | undefined;
    const patch = await updateNoteFrom(id, (current) => {
      if (current.type !== type || current.locked || current.deleted || current.trashed || locked(current)) return null;
      before = current;
      const result = build(current);
      if (result?.body !== undefined && current.type === 'login') {
        const edit = loginPasswordEdit(current, result.body);
        replacement = edit.snapshot;
        return { ...result, body: edit.body };
      }
      return result;
    }, { stageImage: image?.stage });
    if (!patch || patch.body === undefined || !before) return false;
    image?.upload();
    editingBodyRef.current.delete(id);
    patchLocal(id, patch, new Date().toISOString());
    scheduleSync();
    if (replacement) restartVersionSession(id);
    recordEdit(id, replacement ?? before, patch.body);
    collectRemovedBlobs(id, before.body, patch.body);
    return true;
  }

  const readDevBuffers = () => ({
    pro: proUnlocked(auth.isPro),
    dirtyBufferIds: [...editingBodyRef.current.keys()],
    getBufferedBody: (id: string) => editingBodyRef.current.get(id) ?? null,
  });
  const devBuffersRef = useRef(readDevBuffers);
  devBuffersRef.current = readDevBuffers;
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerDevBuffers(() => devBuffersRef.current());
  }, []);

  return {
    handleTitleChange,
    handleTitleFocus,
    handleTitleBlur,
    handleBodyChange,
    pendingBodySave: (id) => bodySaveRef.current.get(id)?.run,
    registerEditorBody,
    resetEditorBody,
    isEditorStale,
    handleTagsChange,
    handleTrackersChange,
    handleTrackersPatch,
    handleVaultSave,
    scheduleSync,
    recordEdit,
    patchLocal,
    contentHash,
    lastVersionHashRef,
    restartVersionSession,
    versionSavesSettled,
    flushEditingBody,
    editingBodyRef,
  };
}

/** Each pane owns its text between a keystroke and the notes array update. */
export interface EditorSession {
  /** A new key on remount keeps late saves bound to the body their editor loaded. */
  key: string;
  /** Sync reads the same buffered edit that drives liveBody. */
  onChange: (body: string) => void;
  /** The last body this mount sent, else the note's own. */
  liveBody: string;
  /** The keystroke buffer into the notes array (`flushEditingBody`). */
  flush: () => void;
  /** Records an in-place synced body under `key` so stale saves stay refused. */
  rebase: (body: string) => void;
  /** Vim's `:w`: waits for the last in-flight save or reports autosaved/failed. */
  write: () => Promise<VimWriteResult>;
}

/**
 * The session of the editor mount the pane shows. `mount` names everything
 * that remounts the editor besides the note (its revision, its mode, whether
 * it shows at all); `registers` is false where nothing saves under the key.
 */
export function useEditorSession(
  note: LocalNote,
  mount: string,
  registers: boolean,
  editing: Pick<UseNoteEditingReturn, 'registerEditorBody' | 'flushEditingBody'> & {
    handleBodyChange: (id: string, body: string, editorKey?: string) => Promise<boolean | void>;
  },
): EditorSession {
  const of = `${note.id}|${mount}`;
  const mountRef = useRef<{ of: string; key: string } | null>(null);
  if (mountRef.current?.of !== of) mountRef.current = { of, key: newEditorKey(note.id) };
  const key = mountRef.current.key;
  useLayoutEffect(() => {
    if (registers) return editing.registerEditorBody(key, note.body, true);
  // The body is read at the mount only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const [live, setLive] = useState<{ key: string; body: string } | null>(null);
  type Save = { key: string; run: Promise<boolean | void> };
  const saving = useRef(new Map<string, Save>());
  const lastSave = useRef<Save | null>(null);
  return {
    key,
    onChange: (body) => {
      const save = { key, run: editing.handleBodyChange(note.id, body, key) };
      saving.current.set(note.id, save);
      lastSave.current = save;
      // handleBodyChange already reports a failed save; no second report.
      const settle = () => {
        if (saving.current.get(note.id) === save) saving.current.delete(note.id);
      };
      void save.run.then(settle, settle);
      setLive({ key, body });
    },
    // Pending writes follow the note across revisions. A settled result belongs only to its mount.
    write: async () => {
      const last = lastSave.current;
      const pending = saving.current.get(note.id);
      const save = pending ?? (last?.key === key ? last : null);
      if (!save) return 'autosaved';
      try {
        return (await save.run) === false ? 'failed' : pending ? 'saved' : 'autosaved';
      } catch {
        return 'failed';
      }
    },
    // An emptied note is live too: '' is its text, not a missing one.
    liveBody: live?.key === key ? live.body : note.body,
    flush: editing.flushEditingBody,
    rebase: (body) => {
      if (registers) editing.registerEditorBody(key, body);
    },
  };
}

export { TITLE_MAX_LENGTH };
