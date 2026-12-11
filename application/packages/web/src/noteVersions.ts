/**
 * Client helpers for Pro note-history (server-backed snapshots, and in Step 3
 * own-storage `h/<ab>/<versionId>.<nonce>` snapshots behind `import.meta.env.DEV`).
 *
 * Each saved version is an encrypted snapshot of the note's
 * title/body/tags at the moment of save, plus a login's custom fields
 * and extra websites, and a journal entry's tracker values. The server never sees
 * plaintext. Versions live in the `note_versions` table with a
 * BEFORE INSERT trigger that caps each note at 50 rows and trims the
 * account's oldest versions once their bytes pass its storage quota.
 *
 * When a version is made is decided at the call site: the state before
 * an edit, once per editing session (versionSchedule.ts, wired in
 * useNoteEditing.ts), and the state a restore replaces (NotesView.tsx).
 */

import {
  encryptBlob,
  decryptBlob,
  encryptNote,
  decryptNote,
  checkNoteBind,
  bytesToBase64,
  base64ToBytes,
  bytesToHex,
  type SupabaseClient,
} from '@notes/shared';
import { db, type LocalNote } from './db';
import { currentKeyEpoch, epochOf, keyEpochColumn, KeyEpochUnknown, openWithRing } from './keyRing';
import { isPhraseReplacedRefusal, reportPhraseReplaced } from './phraseReplaced';
import { computeSnapshotTotalSize } from './notesViewUtils';
import { isServerWriteBlocked } from './syncPause';
import { isDemoMode } from './demo';
import { isLocalTruthOnly } from './localOnly';
import { localDataKeyCopy } from './localKey';
import { trackerContent } from './editStamp';
import { recordSyncFault } from './syncFaults';
// Step 3's device cache of history blob UUIDs: every use sits behind literal import.meta.env.DEV.
import { extractBodyBlobRefs, recordHistoryBlobRefs } from './historyBlobRefs';

const TABLE = 'note_versions';

/**
 * Rows the server's BEFORE INSERT trigger keeps per note. The demo path
 * below enforces the same number itself, so the two behave alike.
 */
const MAX_VERSIONS = 50;

/**
 * Monotonic activity counter incremented whenever a version is queued or lands
 * on the server (including right before deleting a drained `db.versionQueue`
 * row). `imageGC.ts` combines this with its own in-memory `versionActivity` so
 * a concurrent version save or queue drain always aborts in-flight blob GC.
 */
let versionWriteActivity = 0;

export function noteVersionActivity(): number {
  return versionWriteActivity;
}

/** Compact shape the UI panel renders. `bodyBytes` drives the
 *  "how much changed" hint without exposing the plaintext body. */
export type NoteVersion = {
  id: string;
  noteId: string;
  /** When the version was made (ISO): the time sealed inside it, which a
   *  version that waited in the queue carries from the moment it was queued,
   *  never later than `serverAt`. The server's date for a version from before
   *  the sealed time. History lists and shows versions by it (beta #197
   *  item 4); the server prunes by `serverAt`. */
  createdAt: string;
  /** When the server stored it (ISO). */
  serverAt?: string;
  title: string;
  body: string;
  tags: string[];
  /** A vault item's custom fields (and extra websites on logins) as recorded:
   *  undefined when the version did not record them (an older client, or another
   *  note type), null when it recorded none. */
  login?: unknown;
  card?: unknown;
  ssh?: unknown;
  identity?: unknown;
  wifi?: unknown;
  persona?: unknown;
  /** A journal entry's tracker values as recorded, bookkeeping keys left
   *  out: undefined when the version did not record them (an older client,
   *  or not a journal entry). */
  trackers?: Record<string, unknown>;
  /** Set when this entry came from a local device backup before a 2FA change. */
  localReason?: 'totp';
  bodyBytes: number;
};

/** What a snapshot records beside the title, body and tags: for a vault item,
 *  its extras, with null standing for "recorded, and there were none". */
function vaultExtrasOf(note: LocalNote): { login?: unknown; card?: unknown; ssh?: unknown; identity?: unknown; wifi?: unknown; persona?: unknown } {
  if (note.type === 'login') return { login: note.trackers?.login ?? null };
  if (note.type === 'card') return { card: note.trackers?.card ?? null };
  if (note.type === 'ssh-key') return { ssh: note.trackers?.ssh ?? null };
  if (note.type === 'identity') return { identity: note.trackers?.identity ?? null };
  if (note.type === 'wifi') return { wifi: note.trackers?.wifi ?? null };
  if (note.type === 'persona') return { persona: note.trackers?.persona ?? null };
  return {};
}

/** A journal entry's tracker values, which a version records beside its text. */
function journalOf(note: LocalNote): { trackers?: Record<string, unknown> } {
  return note.type === 'journal' ? { trackers: trackerContent(note.trackers) } : {};
}

function vaultFromTrackers(trackers: Record<string, unknown> | undefined): { login?: unknown; card?: unknown; ssh?: unknown; identity?: unknown; wifi?: unknown; persona?: unknown } {
  if (!trackers) return {};
  const out: { login?: unknown; card?: unknown; ssh?: unknown; identity?: unknown; wifi?: unknown; persona?: unknown } = {};
  if (Object.prototype.hasOwnProperty.call(trackers, 'login')) out.login = trackers.login;
  if (Object.prototype.hasOwnProperty.call(trackers, 'card')) out.card = trackers.card;
  if (Object.prototype.hasOwnProperty.call(trackers, 'ssh')) out.ssh = trackers.ssh;
  if (Object.prototype.hasOwnProperty.call(trackers, 'identity')) out.identity = trackers.identity;
  if (Object.prototype.hasOwnProperty.call(trackers, 'wifi')) out.wifi = trackers.wifi;
  if (Object.prototype.hasOwnProperty.call(trackers, 'persona')) out.persona = trackers.persona;
  return out;
}

type RemoteRow = {
  id: string;
  note_id: string;
  user_pubkey: string;
  ciphertext: string | null;
  nonce: string;
  created_at: string;
  /** The key epoch of the ciphertext; absent before the column existed (1).
   *  Spec: packages/supabase/migrations/history/0118_key_epoch.sql */
  key_epoch?: number;
  /** Step 3 (migration 0187): true when ciphertext lives in `h/<ab>/<id>.<hex>`. */
  in_storage?: boolean;
};

/**
 * Result of a snapshot attempt. Callers can ignore `ok=true` and
 * surface a UI hint when `code === '42501'` (RLS rejection - Pro
 * lapsed). Other errors stay silent.
 */
export type CreateNoteVersionResult =
  | { ok: true }
  | { ok: false; code: string; message: string };

/**
 * Private copy of the key for one seal, or null once sign-out has zeroed the
 * shared buffer in place. A version sealed under the zeroed buffer is
 * readable by anyone who reads the table. Same pattern as imageStore.ts and
 * sync.ts.
 */
function liveKey(encryptionKey: Uint8Array): Uint8Array | null {
  const copy = new Uint8Array(encryptionKey);
  return copy.every((b) => b === 0) ? null : copy;
}

/**
 * A version's payload, encrypted with the account key as the server row holds
 * it. `madeAt` is the moment the version was made, sealed in the payload's
 * `editedAt` (a version payload carries no other use for it): a version that
 * waits in the queue keeps the time it was made, which the server's insert
 * time is not.
 */
function sealVersion(note: LocalNote, encryptionKey: Uint8Array, madeAt: string): { ciphertext: string; nonce: string } {
  const { ciphertext, nonce } = encryptNote(
    {
      editedAt: madeAt,
      title: note.title,
      body: note.body,
      tags: note.tags,
      trashed: note.trashed === 1,
      starred: note.starred === 1,
      locked: note.locked === 1,
      pinProtected: note.pinProtected === 1,
      type: note.type,
      ...(note.type === 'login' || note.type === 'card' || note.type === 'ssh-key' || note.type === 'identity' || note.type === 'wifi' || note.type === 'persona'
        ? { trackers: vaultExtrasOf(note) }
        : journalOf(note)),
    },
    encryptionKey,
    // A version is bound to its note and to the history table, never to a
    // stamp.
    { id: note.id, kind: 'version' },
  );
  return { ciphertext: bytesToBase64(ciphertext), nonce: bytesToBase64(nonce) };
}

/** The most versions the queue keeps; past it the oldest go. */
const QUEUE_MAX = 200;

/**
 * The queue's lookup key for a content hash: an HMAC under the local data
 * key, never the bare hash. The table is outside the at-rest seal (its
 * ciphertext is under the account key), and a bare SHA-256 of a title, body
 * and tags lets a copy of the device's files test guessed texts, a four-digit
 * code in seconds (RFS #226). Null with no key registered. A key that
 * changes (a phrase change) only stops the lookup from finding older rows,
 * which the drain still sends and removes by id.
 * Spec: docs/public/THREAT_MODEL.md (Local storage at rest)
 */
async function queueHash(hash: string): Promise<string | null> {
  const key = localDataKeyCopy();
  if (!key) return null;
  try {
    const k = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`pn-version-queue-v1:${hash}`));
    return bytesToHex(new Uint8Array(mac));
  } finally {
    key.fill(0);
  }
}

/**
 * Keep a version the server could not take yet: the device was offline, or
 * the note has not reached the server (a version row needs its note). The
 * in-session retry held one such state in memory, and a reload lost even that,
 * so most of what was written offline had no History (external report,
 * 2026-10-24, bug report 2). `drainVersionQueue` sends them after a sync pass.
 */
export async function queueNoteVersion(note: LocalNote, encryptionKey: Uint8Array, hash: string): Promise<void> {
  if (isDemoMode() || isLocalTruthOnly()) return;
  const key = liveKey(encryptionKey);
  if (!key) return;
  try {
    const keyed = await queueHash(hash);
    if (!keyed) return;
    if (await db.versionQueue.where('hash').equals(keyed).count()) return;
    const queuedAt = new Date().toISOString();
    versionWriteActivity++;
    await db.versionQueue.add({
      noteId: note.id,
      hash: keyed,
      ...sealVersion(note, key, queuedAt),
      queuedAt,
      ...keyEpochColumn(),
      // Step 3: the id a version in the person's storage is named by, kept across retries.
      versionId: crypto.randomUUID(),
    });
    versionWriteActivity++;
    const ids = await db.versionQueue.toCollection().primaryKeys();
    if (ids.length > QUEUE_MAX) await db.versionQueue.bulkDelete(ids.slice(0, ids.length - QUEUE_MAX));
  } catch (err) {
    console.warn('[note_versions] queue failed:', err);
  } finally {
    key.fill(0);
  }
}

/** A state that reached the server leaves the queue. */
export async function unqueueNoteVersion(hash: string): Promise<void> {
  const keyed = await queueHash(hash).catch(() => null);
  if (!keyed) return;
  await db.versionQueue.where('hash').equals(keyed).delete().catch(() => 0);
}

/** Whether a version is waiting: the orphan reconcile and sweep delete nothing then,
 *  because a waiting version may name a picture no saved one names. */
export async function hasQueuedVersions(): Promise<boolean> {
  return (await db.versionQueue.count()) > 0;
}

/** Whether any queued version belongs to `noteId`: `gcOnBodyChange` skips deferDelete then. */
export async function hasQueuedVersionsForNote(noteId: string): Promise<boolean> {
  return (await db.versionQueue.where('noteId').equals(noteId).count()) > 0;
}

/**
 * A queued version sealed under an earlier phrase, sealed again under the
 * current key: the same plaintext bytes with a fresh nonce. Null when no key
 * is given or none opens it; the version then waits. The background pass of
 * a phrase change may have finished already and would not come back for it.
 */
function resealQueued(v: { ciphertext: string; nonce: string; key_epoch?: number }, encryptionKey: Uint8Array | undefined): { ciphertext: string; nonce: string; key_epoch?: number } | null {
  const key = encryptionKey ? liveKey(encryptionKey) : null;
  if (!key) return null;
  try {
    const n = base64ToBytes(v.nonce);
    const ct = base64ToBytes(v.ciphertext);
    const combined = new Uint8Array(n.length + ct.length);
    combined.set(n, 0);
    combined.set(ct, n.length);
    const plain = openWithRing('sync', key, (k) => decryptBlob(combined, k), epochOf(v.key_epoch));
    const sealed = encryptBlob(plain, key);
    plain.fill(0);
    return { nonce: bytesToBase64(sealed.slice(0, 24)), ciphertext: bytesToBase64(sealed.slice(24)), ...keyEpochColumn() };
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}

/**
 * Send the queued versions, oldest first, whose note the server holds. Stops
 * at the first request that fails for the network, to try again after the next
 * pass. A refusal for good (Pro lapsed, the note gone) drops that version.
 * A version queued under an earlier phrase goes up sealed again under
 * `encryptionKey`, never under the key it was queued with.
 */
export async function drainVersionQueue(supabase: SupabaseClient, pubkey: string, encryptionKey?: Uint8Array): Promise<void> {
  if (isDemoMode() || isServerWriteBlocked()) return;
  const queued = await db.versionQueue.orderBy('id').toArray();
  if (queued.length === 0) return;

  const key = encryptionKey ? liveKey(encryptionKey) : null;
  const unnamed: string[] = [];
  let step3: typeof import('./ownStorageNotes') | null = null;

  try {
    let notesAt: import('./ownStorageUse').NotesStore = { where: 'server' };
    const useMod = await import('./ownStorageUse');
    // T4: never call notesStore(pubkey) without { supabase, key } when no
    // chooser loader is registered, or a stored account would fall through to
    // OURS and write history ciphertext to our server.
    if (!key && !useMod.hasOwnStorageLoader(pubkey)) return;
    notesAt = await useMod.notesStore(pubkey, key ? { supabase, key: () => key } : undefined);
    if (notesAt.where === 'unreachable') return;
    if (notesAt.where === 'storage') step3 = await import('./ownStorageNotes');

    for (const v of queued) {
      const note = await db.notes.get(v.noteId);
      if (!note) {
        await db.versionQueue.delete(v.id!);
        continue;
      }
      if (note.syncedNonce == null) continue;
      const sealed = epochOf(v.key_epoch) < currentKeyEpoch() ? resealQueued(v, key ?? undefined) : v;
      if (!sealed) continue;

      if ((notesAt.where === 'storage') && step3) {
        if (sealed.ciphertext.length > step3.HISTORY_MAX_STORED_BYTES) {
          await db.versionQueue.delete(v.id!);
          continue;
        }
        const versionId = v.versionId ?? crypto.randomUUID();
        if (!v.versionId) await db.versionQueue.update(v.id!, { versionId });
        const obj = step3.historyObject(versionId, sealed.nonce);
        if (!obj) {
          await db.versionQueue.delete(v.id!);
          continue;
        }
        const ctBytes = base64ToBytes(sealed.ciphertext);
        let put: 'created' | 'exists';
        try {
          put = await notesAt.objects.put(obj, ctBytes);
        } catch {
          return;
        }
        if (put === 'exists') {
          const there = await notesAt.objects.get(obj).catch(() => null);
          if (!there || !step3.sameBytes(there, ctBytes)) {
            recordSyncFault({ step: 'bucket', code: 'exists' });
            await db.versionQueue.update(v.id!, { versionId: crypto.randomUUID() });
            return;
          }
        }
        const { error } = await supabase.from(TABLE).insert({
          id: versionId,
          note_id: v.noteId,
          user_pubkey: pubkey,
          ciphertext: null,
          nonce: sealed.nonce,
          in_storage: true,
          ...(typeof sealed.key_epoch === 'number' ? { key_epoch: sealed.key_epoch } : {}),
        });
        if (isPhraseReplacedRefusal(error)) reportPhraseReplaced('write');
        if (!error) {
          versionWriteActivity++;
          await db.versionQueue.delete(v.id!);
          continue;
        }
        if (put === 'exists') {
          // NEVER queue h/<ab>/<versionId>.<hex> when put === 'exists' on ANY
          // insert error (23505, 42501, etc.): Attempt 1's live row may already
          // reference this exact object!
          if (['23505', '42501', '23503', '23514'].includes(error.code ?? '')) {
            if (error.code === '23505') versionWriteActivity++;
            await db.versionQueue.delete(v.id!);
            continue;
          }
          console.warn('[note_versions] queued send failed, kept for the next pass:', error.message);
          return;
        }
        // put === 'created': only terminal drop refusals (23505, 42501, 23503, 23514)
        // abandon this queue entry and prove no row will reuse this new object.
        // Retryable refusals (e.g. 40001) and lost replies keep the queue entry
        // with its versionId and queue nothing so the next pass reuses the object.
        if (error.code === '23505') {
          const name = step3.historyName(pubkey, versionId, sealed.nonce);
          if (name) unnamed.push(name);
          versionWriteActivity++;
          await db.versionQueue.delete(v.id!);
          continue;
        }
        if (['42501', '23503', '23514'].includes(error.code ?? '')) {
          const name = step3.historyName(pubkey, versionId, sealed.nonce);
          if (name) unnamed.push(name);
          await db.versionQueue.delete(v.id!);
          continue;
        }
        // Retryable refusal or lost reply: queue NOTHING and retry later.
        console.warn('[note_versions] queued send failed, kept for the next pass:', error.message);
        return;
      }

      const { error } = await supabase.from(TABLE).insert({
        note_id: v.noteId,
        user_pubkey: pubkey,
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        ...(typeof sealed.key_epoch === 'number' ? { key_epoch: sealed.key_epoch } : {}),
      });
      // The account changed its phrase: the version waits for the new one.
      if (isPhraseReplacedRefusal(error)) reportPhraseReplaced('write');
      if (!error) {
        versionWriteActivity++;
        await db.versionQueue.delete(v.id!);
        continue;
      }
      // 42501: Pro lapsed. 23503: the note left the server. 23514: over the
      // size cap. None of them passes on a retry.
      if (['42501', '23503', '23514'].includes(error.code ?? '')) {
        await db.versionQueue.delete(v.id!);
        continue;
      }
      console.warn('[note_versions] queued send failed, kept for the next pass:', error.message);
      return;
    }
  } finally {
    key?.fill(0);
    if (step3 && unnamed.length > 0) {
      await step3.queueNames(supabase, pubkey, unnamed).catch(() => {});
    }
  }
}

/**
 * Write a new version snapshot for `note`. Returns a structured
 * result so the caller can detect the Pro-lapsed RLS rejection
 * (code 42501) and surface a one-time toast. Other errors are
 * logged. The caller decides when, and dedupes, before calling this.
 */
export async function createNoteVersion(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  note: LocalNote
): Promise<CreateNoteVersionResult> {
  // Below the release floor server writes pause (see sync.ts). This one is
  // per-edit and would otherwise ship every keystroke batch to the server
  // while note sync itself is paused, defeating the pause. Guarded here so
  // both call sites (edit snapshots, pre-restore snapshots) are covered.
  if (isLocalTruthOnly()) {
    return { ok: false, code: 'local_only', message: 'note history requires sync' };
  }
  if (isServerWriteBlocked()) {
    return { ok: false, code: 'below_version_floor', message: 'client below release floor' };
  }
  // The demo has no session and makes no server calls, so it keeps its own
  // snapshots in the throwaway demo database. Same cap, same order, no
  // encryption: the demo database already holds the notes in plaintext, and
  // nothing in it leaves the tab.
  if (isDemoMode()) {
    try {
      await db.demoVersions.add({
        id: crypto.randomUUID(),
        noteId: note.id,
        createdAt: new Date().toISOString(),
        title: note.title,
        body: note.body,
        tags: note.tags,
        ...vaultExtrasOf(note),
        ...journalOf(note),
      });
      const ids = await db.demoVersions.where('noteId').equals(note.id).sortBy('createdAt');
      if (ids.length > MAX_VERSIONS) {
        await db.demoVersions.bulkDelete(ids.slice(0, ids.length - MAX_VERSIONS).map((v) => v.id));
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, code: '', message: (err as Error).message };
    }
  }
  const key = liveKey(encryptionKey);
  if (!key) return { ok: false, code: 'signed_out', message: 'encryption key cleared' };
  try {
    const notesAt = await (await import('./ownStorageUse')).notesStore(pubkey, { supabase, key: () => key });
    if (notesAt.where === 'unreachable') {
      return { ok: false, code: 'storage_unreachable', message: 'own storage unreachable' };
    }
    if (notesAt.where === 'storage') {
      const id = crypto.randomUUID();
      // Capture epoch BEFORE async objects.put so a concurrent phrase change
      // cannot mislabel an old-key ciphertext with the new epoch.
      const epochCol = keyEpochColumn();
      const { ciphertext, nonce } = sealVersion(note, key, new Date().toISOString());
      const step3 = await import('./ownStorageNotes');
      if (ciphertext.length > step3.HISTORY_MAX_STORED_BYTES) {
        return { ok: false, code: '23514', message: 'version exceeds 1 MB cap' };
      }
      const obj = step3.historyObject(id, nonce);
      if (!obj) return { ok: false, code: 'storage_put', message: 'invalid version object name' };
      let put: 'created' | 'exists';
      try {
        put = await notesAt.objects.put(obj, base64ToBytes(ciphertext));
      } catch (err) {
        return { ok: false, code: 'storage_put', message: (err as Error).message };
      }
      if (put !== 'created') {
        return { ok: false, code: 'storage_put', message: 'storage refused version object' };
      }
      const { error } = await supabase.from(TABLE).insert({
        id,
        note_id: note.id,
        user_pubkey: pubkey,
        ciphertext: null,
        nonce,
        in_storage: true,
        ...epochCol,
      });
      if (isPhraseReplacedRefusal(error)) reportPhraseReplaced('write');
      if (error) {
        if (step3.refusedForSure(error) && error.code !== '23505') {
          const name = step3.historyName(pubkey, id, nonce);
          if (name) await step3.queueNames(supabase, pubkey, [name]).catch(() => {});
        }
        console.error('[note_versions] insert failed:', error);
        return { ok: false, code: error.code ?? '', message: error.message };
      }
      versionWriteActivity++;
      await recordHistoryBlobRefs([{ id, nonce, refs: extractBodyBlobRefs(note.body) }]).catch(() => {});
      return { ok: true };
    }

    const { ciphertext, nonce } = sealVersion(note, key, new Date().toISOString());
    const { error } = await supabase.from(TABLE).insert({
      note_id: note.id,
      user_pubkey: pubkey,
      ciphertext,
      nonce,
      ...keyEpochColumn(),
    });
    if (isPhraseReplacedRefusal(error)) reportPhraseReplaced('write');
    if (error) {
      console.error('[note_versions] insert failed:', error);
      return { ok: false, code: error.code ?? '', message: error.message };
    }
    versionWriteActivity++;
    return { ok: true };
  } catch (err) {
    console.error('[note_versions] encrypt failed:', err);
    return { ok: false, code: '', message: (err as Error).message };
  } finally {
    key.fill(0);
  }
}

/**
 * List all versions for a note, newest first. Decrypted in memory
 * so the caller can render previews without a second round trip.
 *
 * A read that fails throws; an empty list means the note has no
 * versions. The blob GC depends on that difference: it skips when the
 * read throws, because history it could not read may still hold a blob.
 * postgrest-js reports a failed fetch, offline included, as an error
 * object rather than a rejection, so the check below is what turns it
 * into a throw.
 */
export async function listNoteVersions(
  supabase: SupabaseClient,
  encryptionKey: Uint8Array,
  noteId: string
): Promise<NoteVersion[]> {
  if (isLocalTruthOnly()) return [];
  if (isDemoMode()) {
    const rows = await db.demoVersions.where('noteId').equals(noteId).sortBy('createdAt');
    return rows.reverse().map((v) => ({
      id: v.id,
      noteId: v.noteId,
      createdAt: v.createdAt,
      title: v.title,
      body: v.body,
      tags: v.tags,
      ...(v.login !== undefined ? { login: v.login } : {}),
      ...(v.card !== undefined ? { card: v.card } : {}),
      ...(v.ssh !== undefined ? { ssh: v.ssh } : {}),
      ...(v.identity !== undefined ? { identity: v.identity } : {}),
      ...(v.wifi !== undefined ? { wifi: v.wifi } : {}),
      ...(v.persona !== undefined ? { persona: v.persona } : {}),
      ...(v.trackers !== undefined ? { trackers: v.trackers } : {}),
      bodyBytes: computeSnapshotTotalSize(v.title, v.body, v.tags),
    }));
  }
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('note_id', noteId)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[note_versions] list failed:', error);
    throw new Error(error.message || 'note_versions list failed');
  }
  const rows = (data ?? []) as RemoteRow[];
  const fetched = new Map<string, Uint8Array | 'missing' | 'failed'>();
  const hasStored = rows.some((r) => r.in_storage === true);
  if (hasStored) {
    const storedRows = rows.filter((r) => r.in_storage === true);
    const notesAt = await (await import('./ownStorageUse')).notesStore(storedRows[0]!.user_pubkey, {
      supabase,
      key: () => encryptionKey,
    });
    if (notesAt.where !== 'storage') {
      if (storedRows.some((r) => !r.ciphertext)) {
        throw new Error('own storage unreachable');
      }
    } else {
      const step3 = await import('./ownStorageNotes');
      await step3.runBounded(storedRows, 8, async (row) => {
        const obj = step3.historyObject(row.id, row.nonce);
        if (!obj) {
          fetched.set(row.id, 'failed');
          return;
        }
        try {
          const bytes = await notesAt.objects.get(obj);
          fetched.set(row.id, bytes ?? 'missing');
        } catch {
          fetched.set(row.id, 'failed');
        }
      });
    }
  }

  const out: NoteVersion[] = [];
  const cachedRefs: Array<{ id: string; nonce: string; refs: string[] }> = [];
  for (const row of rows) {
    const isStored = row.in_storage === true;
    try {
      let ct: Uint8Array | null;
      if (isStored) {
        const got = fetched.get(row.id);
        ct = got instanceof Uint8Array ? got : row.ciphertext ? base64ToBytes(row.ciphertext) : null;
        if (!ct) throw new Error('own storage history version unavailable');
      } else {
        if (!row.ciphertext) throw new Error('empty version ciphertext');
        ct = base64ToBytes(row.ciphertext);
      }
      const nonce = base64ToBytes(row.nonce);
      const decrypted = openWithRing('sync', encryptionKey, (key) => decryptNote(ct!, nonce, key), epochOf(row.key_epoch));
      // A payload written for another note, or for a live row, is not a
      // version of this note: stored versions MUST fail closed (throw) so
      // gcOnBodyChange never deletes blobs from a swapped version; server rows
      // keep today's omit/log behavior.
      if (checkNoteBind(decrypted.bind, { id: row.note_id, kind: 'version' }, undefined, null) === 'moved') {
        console.error('[note_versions] payload bound to another row for', row.id);
        if (isStored) throw new Error('own storage history version bound to another row');
        continue;
      }
      if (isStored) {
        cachedRefs.push({ id: row.id, nonce: row.nonce, refs: extractBodyBlobRefs(decrypted.body ?? '') });
      }
      out.push({
        id: row.id,
        noteId: row.note_id,
        createdAt: madeAtOf(decrypted.editedAt, row.created_at),
        serverAt: row.created_at,
        title: decrypted.title,
        body: decrypted.body,
        tags: decrypted.tags,
        ...vaultFromTrackers(decrypted.trackers),
        ...(decrypted.type === 'journal' && decrypted.trackers ? { trackers: decrypted.trackers as Record<string, unknown> } : {}),
        bodyBytes: computeSnapshotTotalSize(
          decrypted.title ?? '', decrypted.body ?? '', decrypted.tags ?? [],
        ),
      });
    } catch (err) {
      // Stored versions fail closed on ANY missing/decrypt/bind error so blob GC
      // never receives an incomplete stored history list. Server rows rethrow
      // only KeyEpochUnknown as before.
      if (isStored || err instanceof KeyEpochUnknown) throw err;
      console.error('[note_versions] decrypt failed for', row.id, err);
    }
  }
  if (cachedRefs.length > 0) {
    await recordHistoryBlobRefs(cachedRefs).catch(() => {});
  }
  // Newest first by when each was made: a version queued offline on Monday
  // and sent on Thursday sits with Monday's.
  return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/**
 * Delete one version of a note from its History. The demo deletes from its
 * own table. A server delete that a policy refuses (the key epoch gate after
 * a phrase change elsewhere, the MFA gate) removes no row and reports no
 * error, so a delete that comes back empty reads the row again and throws
 * when it is still there. The trigger on `note_versions` queues a stored
 * version's object for the clean-up, and the blob sweep takes a file only
 * deleted versions named.
 */
export async function deleteNoteVersion(supabase: SupabaseClient, noteId: string, id: string): Promise<void> {
  if (isDemoMode()) {
    await db.demoVersions.delete(id);
    return;
  }
  refuseServerDelete();
  const { data, error } = await supabase.from(TABLE).delete().eq('note_id', noteId).eq('id', id).select('id');
  if (error) throw deleteError(error);
  if ((data ?? []).length > 0) return;
  if ((await remainingVersions(supabase, noteId, id)) > 0) throw new Error('note_versions delete refused');
}

/** When this device last deleted a note's whole history (ms since epoch). */
const historyClearedAt = new Map<string, number>();

/** Whether this device deleted the note's whole history after `at`: a state
 *  from before then that failed to save (useNoteEditing.ts) is not sent. */
export function historyClearedSince(noteId: string, at: number): boolean {
  return (historyClearedAt.get(noteId) ?? 0) > at;
}

/**
 * Delete every version of a note. The server rows go first, so a delete
 * that fails (offline) leaves the versions this device still waits to send.
 * Then those go too: kept, they would land after the next sync pass and
 * bring the history back. A queued version the drain sent between the two
 * steps is deleted by a second pass. Throws when a row is left (a refusal,
 * or a version another device sent meanwhile, which the next list shows).
 */
export async function deleteNoteHistory(supabase: SupabaseClient, noteId: string): Promise<void> {
  if (isDemoMode()) {
    await db.demoVersions.where('noteId').equals(noteId).delete();
    return;
  }
  refuseServerDelete();
  const deleteRows = async () => {
    const { error } = await supabase.from(TABLE).delete().eq('note_id', noteId);
    if (error) throw deleteError(error);
  };
  await deleteRows();
  historyClearedAt.set(noteId, Date.now());
  await db.versionQueue.where('noteId').equals(noteId).delete();
  if ((await remainingVersions(supabase, noteId)) === 0) return;
  await deleteRows();
  if ((await remainingVersions(supabase, noteId)) > 0) throw new Error('note_versions delete incomplete');
}

/** Local-only mode and a client below the release floor send nothing. */
function refuseServerDelete(): void {
  if (isLocalTruthOnly()) throw new Error('note history requires sync');
  if (isServerWriteBlocked()) throw new Error('client below release floor');
}

function deleteError(error: { message?: string; code?: string }): Error {
  if (isPhraseReplacedRefusal(error)) reportPhraseReplaced('write');
  console.error('[note_versions] delete failed:', error);
  return new Error(error.message || 'note_versions delete failed');
}

/** How many versions of the note (or the one version `id`) the server still holds. */
async function remainingVersions(supabase: SupabaseClient, noteId: string, id?: string): Promise<number> {
  let query = supabase.from(TABLE).select('id', { count: 'exact', head: true }).eq('note_id', noteId);
  if (id) query = query.eq('id', id);
  const { count, error } = await query;
  if (error || count == null) throw new Error(error?.message || 'note_versions count failed');
  return count;
}

/** The sealed time a version was made, never later than the server stored
 *  it (a clock that ran ahead cannot lift a version above later ones). */
function madeAtOf(sealed: string | undefined, serverAt: string): string {
  const made = sealed ? Date.parse(sealed) : NaN;
  const stored = Date.parse(serverAt);
  if (!Number.isFinite(made) || !Number.isFinite(stored) || made >= stored) return serverAt;
  return new Date(made).toISOString();
}
