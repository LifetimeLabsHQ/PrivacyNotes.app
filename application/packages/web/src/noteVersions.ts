import { referenceBody } from './tasks/standaloneFormat';
import { isStandaloneType } from './tasks/standaloneType';
/**
 * Client helpers for Pro note-history (server-backed snapshots, and in Step 3
 * own-storage `h/<ab>/<versionId>.<nonce>` snapshots behind `import.meta.env.DEV`).
 *
 * Each saved version is an encrypted snapshot of the note's
 * title/body/tags at the moment of save, plus a Vault item's extras or a
 * journal entry's tracker values. The server never sees
 * plaintext. Versions live in the `note_versions` table with a
 * BEFORE INSERT trigger that caps each note at 50 rows and trims the
 * account's oldest versions once their bytes pass its storage quota.
 *
 * When a version is made is decided at the call site: the state before
 * an edit, once per editing session (versionSchedule.ts, wired in
 * useNoteEditing.ts), and the state a restore replaces (NotesView.tsx).
 */

import { diagnosticWriter } from './syncDiagnostics';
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
import { db, HISTORY_GENERATION_PREFIX, type LocalNote } from './db';
import { currentKeyEpoch, epochOf, isRingKey, keyEpochColumn, KeyEpochUnknown, openWithRing } from './keyRing';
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
  type?: LocalNote['type'];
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
  custom?: unknown;
  vaultExpiry?: unknown;
  vaultExpiryAlerts?: unknown;
  /** A journal entry's tracker values as recorded, bookkeeping keys left
   *  out: undefined when the version did not record them (an older client,
   *  or not a journal entry). */
  trackers?: Record<string, unknown>;
  /** Set when this entry came from a local device backup before a 2FA change. */
  localReason?: 'totp';
  bodyBytes: number;
};

const VAULT_VERSION_KEYS = ['login', 'card', 'ssh', 'identity', 'wifi', 'persona', 'custom', 'vaultExpiry', 'vaultExpiryAlerts'] as const;
type VaultExtras = Partial<Record<typeof VAULT_VERSION_KEYS[number], unknown>>;

/** What a snapshot records beside the title, body and tags: for a vault item,
 *  its extras, with null standing for "recorded, and there were none". */
function vaultExtrasOf(note: LocalNote): VaultExtras {
  if (note.type === 'login') return { login: note.trackers?.login ?? null };
  if (note.type === 'card') return { card: note.trackers?.card ?? null };
  if (note.type === 'ssh-key') return { ssh: note.trackers?.ssh ?? null };
  if (note.type === 'identity') return { identity: note.trackers?.identity ?? null };
  if (note.type === 'wifi') return { wifi: note.trackers?.wifi ?? null };
  if (note.type === 'persona') return { persona: note.trackers?.persona ?? null };
  if (note.type === 'custom') {
    return {
      custom: note.trackers?.custom ?? null,
      vaultExpiry: note.trackers?.vaultExpiry ?? null,
      vaultExpiryAlerts: note.trackers?.vaultExpiryAlerts ?? null,
    };
  }
  return {};
}

/** A journal entry's tracker values, which a version records beside its text. */
function journalOf(note: LocalNote): { trackers?: Record<string, unknown> } {
  return note.type === 'journal' ? { trackers: trackerContent(note.trackers) } : {};
}

// Keep the digest input stable for notes, logins and journals already in the queue.
export function versionContent(note: LocalNote, vault?: string): string {
  if (isStandaloneType(note.type)) return JSON.stringify([vault, note.id, note.type, note.title, note.body, note.tags]);
  const extra = note.type === 'journal' ? journalOf(note) : vaultExtrasOf(note);
  return JSON.stringify([note.title, note.body, note.tags, ...Object.values(extra)]);
}

function vaultFromTrackers(trackers: Record<string, unknown> | undefined): VaultExtras {
  if (!trackers) return {};
  const out: VaultExtras = {};
  for (const key of VAULT_VERSION_KEYS) {
    if (Object.hasOwn(trackers, key)) out[key] = trackers[key];
  }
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
      ...(note.type === 'login' || note.type === 'card' || note.type === 'ssh-key' || note.type === 'identity' || note.type === 'wifi' || note.type === 'persona' || note.type === 'custom'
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

// Wait for an outstanding insert before deleting, even in another tab. Unrelated
// notes can still be cleared while a drain is waiting on a slow request.
const pendingWrites = new Map<string, Promise<unknown>>();

// A saved login can stay open while its version finishes uploading or the
// History dialog removes one. Tell only readers of that item to read again.
const historyListeners = new Set<(id: string) => void>();

export function watchNoteHistory(noteId: string, refresh: () => void) {
  const listener = (id: string) => { if (id === noteId) refresh(); };
  historyListeners.add(listener);
  // A form save may still be uploading the snapshot when the view mounts.
  if (!pendingWrites.has(noteId)) refresh();
  return () => { historyListeners.delete(listener); };
}

export async function withHistoryWrite<T>(noteId: string, write: () => Promise<T>): Promise<T> {
  const run = typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('privacynotes-history-' + noteId, write)
    : (pendingWrites.get(noteId) ?? Promise.resolve()).then(write, write);
  pendingWrites.set(noteId, run);
  try {
    return await run;
  } finally {
    if (pendingWrites.get(noteId) === run) {
      pendingWrites.delete(noteId);
      for (const listener of historyListeners) listener(noteId);
    }
  }
}

function queuedState(noteId: string, keyed: string) {
  return db.versionQueue.where('hash').equals(keyed).and((v) => v.noteId === noteId);
}

/** A durable retry owns this snapshot until delivery. Only a failed local
 *  write needs the editor's fallback slot and its hold on referenced files. */
export async function queueNoteVersion(
  note: LocalNote, encryptionKey: Uint8Array, hash: string,
  versionId: string = crypto.randomUUID(), generation?: string,
): Promise<boolean> {
  if (isDemoMode() || isLocalTruthOnly()) return false;
  const key = liveKey(encryptionKey);
  if (!key) return false;
  const epoch = keyEpochColumn();
  try {
    if (isRingKey('sync', key)) return false;
    const expected = generation ?? await historyGeneration(note.id);
    const keyed = await queueHash(hash);
    if (!keyed) return false;
    await db.transaction('rw', db.versionQueue, db.kv, async () => {
      if (await historyGeneration(note.id, versionId) !== expected) return;
      if (await queuedState(note.id, keyed).first()) return;
      const queuedAt = new Date().toISOString();
      versionWriteActivity++;
      await db.versionQueue.add({
        noteId: note.id, hash: keyed, ...sealVersion(note, key, queuedAt),
        queuedAt, ...epoch, versionId,
      });
      const ids = await db.versionQueue.toCollection().primaryKeys();
      if (ids.length > QUEUE_MAX) await db.versionQueue.bulkDelete(ids.slice(0, ids.length - QUEUE_MAX));
    });
    versionWriteActivity++;
    return true;
  } catch (err) {
    console.warn('[note_versions] queue failed:', err);
    return false;
  } finally {
    key.fill(0);
  }
}

export async function unqueueNoteVersion(hash: string, noteId: string, versionId?: string): Promise<void> {
  const keyed = await queueHash(hash).catch(() => null);
  if (keyed) await queuedState(noteId, keyed).and(v => !versionId || v.versionId === versionId).delete().catch(() => 0);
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
  const reportFault = diagnosticWriter(recordSyncFault, pubkey);
  if (isDemoMode() || isServerWriteBlocked()) return;
  // Capture before the first await. A pass can straddle a phrase change,
  // or start with the previous key while the next ring is already installed.
  const epoch = currentKeyEpoch();
  const stale = () => currentKeyEpoch() !== epoch || !!encryptionKey && isRingKey('sync', encryptionKey);
  if (stale()) return;
  const queued = await db.versionQueue.orderBy('id').toArray();
  if (queued.length === 0 || stale()) return;

  const key = encryptionKey ? liveKey(encryptionKey) : null;
  const unnamed: string[] = [];
  let step3: typeof import('./ownStorageNotes') | null = null;

  try {
    const useMod = await import('./ownStorageUse');
    // T4: never call notesStore(pubkey) without { supabase, key } when no
    // chooser loader is registered, or a stored account would fall through to
    // OURS and write history ciphertext to our server.
    if (!key && !useMod.hasOwnStorageLoader(pubkey)) return;
    const notesAt = await useMod.notesStore(pubkey, key ? { supabase, key: () => key } : undefined);
    if (notesAt.where === 'unreachable') return;
    if (notesAt.where === 'storage') step3 = await import('./ownStorageNotes');

    for (const entry of queued) {
      if (!(await withHistoryWrite(entry.noteId, () => send(entry)))) return;
    }

    async function send(entry: typeof queued[number]): Promise<boolean> {
      // A delete or a different drain can retire this generation while an
      // earlier note sends. Work only from the row still held under this id.
      if (!await resolveDelete(supabase, entry.noteId)) return true;
      const generation = await historyGeneration(entry.noteId);
      const note = await db.notes.get(entry.noteId);
      const v = await db.versionQueue.get(entry.id!);
      if (!v || v.noteId !== entry.noteId || v.hash !== entry.hash) return true;
      if (!note || note.deleted === 1) {
        await db.versionQueue.delete(v.id!);
        return true;
      }
      if (note.syncedNonce == null) return true;
      if (stale()) return false;
      if (epochOf(v.key_epoch) > epoch) return true;
      const sealed = epochOf(v.key_epoch) < epoch ? resealQueued(v, key ?? undefined) : v;
      if (!sealed) return true;
      const versionId = v.versionId ?? crypto.randomUUID();
      if (!v.versionId && !(await db.versionQueue.update(v.id!, { versionId }))) return true;

      if (notesAt.where === 'storage' && step3) {
        if (sealed.ciphertext.length > step3.HISTORY_MAX_STORED_BYTES) {
          await db.versionQueue.delete(v.id!);
          return true;
        }
        const obj = step3.historyObject(versionId, sealed.nonce);
        if (!obj) {
          await db.versionQueue.delete(v.id!);
          return true;
        }
        const ctBytes = base64ToBytes(sealed.ciphertext);
        let put: 'created' | 'exists';
        try {
          put = await notesAt.objects.put(obj, ctBytes);
        } catch {
          return false;
        }
        if (put === 'exists') {
          const there = await notesAt.objects.get(obj).catch(() => null);
          if (!there || !step3.sameBytes(there, ctBytes)) {
            reportFault({ step: 'bucket', code: 'exists' });
            await db.versionQueue.update(v.id!, { versionId: crypto.randomUUID() });
            return false;
          }
        }
        if ((await db.versionQueue.get(v.id!))?.versionId !== versionId
            || await historyGeneration(v.noteId, versionId) !== generation) return true;
        if (stale()) return false;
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
          return true;
        }
        if (put === 'exists') {
          // NEVER queue h/<ab>/<versionId>.<hex> when put === 'exists' on ANY
          // insert error (23505, 42501, etc.): Attempt 1's live row may already
          // reference this exact object!
          if (['23505', '42501', '23503', '23514'].includes(error.code ?? '')) {
            if (error.code === '23505') versionWriteActivity++;
            await db.versionQueue.delete(v.id!);
            return true;
          }
          console.warn('[note_versions] queued send failed, kept for the next pass:', error.message);
          return false;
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
          return true;
        }
        if (['42501', '23503', '23514'].includes(error.code ?? '')) {
          const name = step3.historyName(pubkey, versionId, sealed.nonce);
          if (name) unnamed.push(name);
          await db.versionQueue.delete(v.id!);
          return true;
        }
        // Retryable refusal or lost reply: queue NOTHING and retry later.
        console.warn('[note_versions] queued send failed, kept for the next pass:', error.message);
        return false;
      }

      if (await historyGeneration(v.noteId, versionId) !== generation) return true;
      if (stale()) return false;
      const { error } = await supabase.from(TABLE).insert({
        id: versionId,
        note_id: v.noteId,
        user_pubkey: pubkey,
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        ...(typeof sealed.key_epoch === 'number' ? { key_epoch: sealed.key_epoch } : {}),
      });
      // The account changed its phrase: the version waits for the new one.
      if (isPhraseReplacedRefusal(error)) reportPhraseReplaced('write');
      if (!error || (error.code === '23505' && (await remainingVersions(supabase, v.noteId, versionId)) === 1)) {
        versionWriteActivity++;
        await db.versionQueue.delete(v.id!);
        return true;
      }
      // 42501: Pro lapsed. 23503: the note left the server. 23514: over the
      // size cap. None of them passes on a retry.
      if (['42501', '23503', '23514'].includes(error.code ?? '')) {
        await db.versionQueue.delete(v.id!);
        return true;
      }
      console.warn('[note_versions] queued send failed, kept for the next pass:', error.message);
      return false;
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
  note: LocalNote,
  versionId?: string,
  generation?: string,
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
        type: note.type,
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
  const retired = async () => generation !== undefined && await historyGeneration(note.id, versionId) !== generation;
  const key = liveKey(encryptionKey);
  if (!key) return { ok: false, code: 'signed_out', message: 'encryption key cleared' };
  // Keep the epoch paired with the key across storage and deletion checks.
  const epochCol = keyEpochColumn();
  try {
    if (isRingKey('sync', key)) {
      return { ok: false, code: 'stale_key', message: 'history key changed' };
    }
    if (!await resolveDelete(supabase, note.id)) {
      return { ok: false, code: 'pending_delete', message: 'history delete unconfirmed' };
    }
    const notesAt = await (await import('./ownStorageUse')).notesStore(pubkey, { supabase, key: () => key });
    if (notesAt.where === 'unreachable') {
      return { ok: false, code: 'storage_unreachable', message: 'own storage unreachable' };
    }
    if (notesAt.where === 'storage') {
      const id = versionId ?? crypto.randomUUID();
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
      if (await retired()) return { ok: false, code: 'retired', message: 'version deleted' };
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
      await recordHistoryBlobRefs([{ id, nonce, refs: extractBodyBlobRefs(referenceBody(note)) }]).catch(() => {});
      return { ok: true };
    }

    const { ciphertext, nonce } = sealVersion(note, key, new Date().toISOString());
    if (await retired()) return { ok: false, code: 'retired', message: 'version deleted' };
    const { error } = await supabase.from(TABLE).insert({
      id: versionId ?? crypto.randomUUID(),
      note_id: note.id,
      user_pubkey: pubkey,
      ciphertext,
      nonce,
      ...epochCol,
    });
    if (isPhraseReplacedRefusal(error)) reportPhraseReplaced('write');
    if (error && !(versionId && error.code === '23505' && await remainingVersions(supabase, note.id, versionId) === 1)) {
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
  noteId: string,
  // A partial History is usable for viewing but cannot authorize deletion.
  cleanupStale?: () => boolean,
): Promise<NoteVersion[]> {
  const requireCurrent = () => {
    if (cleanupStale?.() || encryptionKey.every((b) => b === 0)) throw new Error('Sign-out in progress');
  };
  if (isLocalTruthOnly()) return [];
  if (isDemoMode()) {
    const rows = await db.demoVersions.where('noteId').equals(noteId).sortBy('createdAt');
    return rows.reverse().map((v) => ({
      id: v.id,
      noteId: v.noteId,
      createdAt: v.createdAt,
      ...(v.type ? { type: v.type } : {}),
      title: v.title,
      body: v.body,
      tags: v.tags,
      ...(v.login !== undefined ? { login: v.login } : {}),
      ...(v.card !== undefined ? { card: v.card } : {}),
      ...(v.ssh !== undefined ? { ssh: v.ssh } : {}),
      ...(v.identity !== undefined ? { identity: v.identity } : {}),
      ...(v.wifi !== undefined ? { wifi: v.wifi } : {}),
      ...(v.persona !== undefined ? { persona: v.persona } : {}),
      ...(v.custom !== undefined ? { custom: v.custom } : {}),
      ...(v.vaultExpiry !== undefined ? { vaultExpiry: v.vaultExpiry } : {}),
      ...(v.vaultExpiryAlerts !== undefined ? { vaultExpiryAlerts: v.vaultExpiryAlerts } : {}),
      ...(v.trackers !== undefined ? { trackers: v.trackers } : {}),
      bodyBytes: computeSnapshotTotalSize(v.title, v.body, v.tags),
    }));
  }
  requireCurrent();
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('note_id', noteId)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[note_versions] list failed:', error);
    throw new Error(error.message || 'note_versions list failed');
  }
  requireCurrent();
  const rows = (data ?? []) as RemoteRow[];
  const fetched = new Map<string, Uint8Array | 'missing' | 'failed'>();
  const hasStored = rows.some((r) => r.in_storage === true);
  if (hasStored) {
    const storedRows = rows.filter((r) => r.in_storage === true);
    const { notesStore } = await import('./ownStorageUse');
    requireCurrent();
    const notesAt = await notesStore(storedRows[0]!.user_pubkey, {
      supabase,
      key: () => encryptionKey,
    });
    requireCurrent();
    if (notesAt.where !== 'storage') {
      if (storedRows.some((r) => !r.ciphertext)) {
        throw new Error('own storage unreachable');
      }
    } else {
      const step3 = await import('./ownStorageNotes');
      await step3.runBounded(storedRows, 8, async (row) => {
        requireCurrent();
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

  requireCurrent();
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
        if (cleanupStale) throw new Error('History version bound to another row');
        if (isStored) throw new Error('own storage history version bound to another row');
        continue;
      }
      if (isStored) {
        cachedRefs.push({ id: row.id, nonce: row.nonce, refs: extractBodyBlobRefs(referenceBody({
          id: row.note_id, type: decrypted.type, title: decrypted.title ?? '', body: decrypted.body ?? '',
        })) });
      }
      out.push({
        id: row.id,
        noteId: row.note_id,
        createdAt: madeAtOf(decrypted.editedAt, row.created_at),
        serverAt: row.created_at,
        ...(decrypted.type ? { type: decrypted.type } : {}),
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
      if (cleanupStale || isStored || err instanceof KeyEpochUnknown) throw err;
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
  if (!id) throw new Error('missing history version');
  return withHistoryWrite(noteId, () => deleteLocked(supabase, noteId, id));
}

export async function deleteNoteHistory(supabase: SupabaseClient, noteId: string): Promise<void> {
  return withHistoryWrite(noteId, () => deleteLocked(supabase, noteId));
}

// The queue and every tab share a generation. A clock comparison would miss
// deletes in the same millisecond and after a clock change.
const generationKey = (noteId: string) => HISTORY_GENERATION_PREFIX + noteId;
const pendingKey = (noteId: string) => generationKey(noteId) + ':pending';
const retiredKey = (noteId: string, id: string) => generationKey(noteId) + ':' + id;

export async function historyGeneration(noteId: string, id?: string): Promise<string | null> {
  if (id && await db.kv.get(retiredKey(noteId, id))) return null;
  const token = (await db.kv.get(generationKey(noteId)))?.value;
  return typeof token === 'string' ? token : '';
}

// The server can commit without returning a reply. Check an original UUID,
// since a different device may have added new versions after the delete.
// An inconclusive read leaves the intent and queue intact for the next pass.
async function resolveDelete(client: SupabaseClient, noteId: string): Promise<boolean> {
  const intent = (await db.kv.get(pendingKey(noteId)))?.value;
  if (typeof intent !== 'string') return true;
  const { id, witness } = JSON.parse(intent) as { id?: string; witness?: string };
  const left = await remainingVersions(client, noteId, witness).catch(() => null);
  if (left === null) return false;
  if (left) await db.kv.delete(pendingKey(noteId));
  else await retireVersions(noteId, id);
  return true;
}

async function retireVersions(noteId: string, id?: string): Promise<void> {
  await db.transaction('rw', db.kv, db.versionQueue, async () => {
    const rows = db.versionQueue.where('noteId').equals(noteId);
    if (id) {
      await db.kv.put({ key: retiredKey(noteId, id), value: '1' });
      await db.kv.delete(pendingKey(noteId));
      await rows.and((v) => v.versionId === id).delete();
    } else {
      await db.kv.put({ key: generationKey(noteId), value: crypto.randomUUID() });
      await db.kv.where('key').startsWith(retiredKey(noteId, '')).delete();
      await rows.delete();
    }
  });
}

async function deleteLocked(supabase: SupabaseClient, noteId: string, id?: string): Promise<void> {
  if (isDemoMode()) {
    if (id) await db.demoVersions.delete(id);
    else await db.demoVersions.where('noteId').equals(noteId).delete();
    return;
  }
  refuseServerDelete();
  if (!await resolveDelete(supabase, noteId)) throw new Error('history delete unconfirmed');
  for (let pass = 0; pass < 2; pass++) {
    let witness = id;
    if (!id) {
      const previous = await supabase.from(TABLE).select('id').eq('note_id', noteId);
      if (previous.error) throw deleteError(previous.error);
      witness = previous.data?.[0]?.id;
    }
    await db.kv.put({ key: pendingKey(noteId), value: JSON.stringify({ id, witness }) });
    let query = supabase.from(TABLE).delete().eq('note_id', noteId);
    if (id) query = query.eq('id', id);
    const { data, error } = await query.select('id');
    if (error) {
      // A database refusal rolls back. A transport failure proves nothing.
      if (/^[0-9A-Z]{5}$/.test(error.code ?? '')) await db.kv.delete(pendingKey(noteId));
      throw deleteError(error);
    }
    if (data?.length) {
      await retireVersions(noteId, id);
      if (id || !await remainingVersions(supabase, noteId)) return;
    } else if (!await remainingVersions(supabase, noteId, id)) {
      await retireVersions(noteId, id);
      return;
    } else {
      await db.kv.delete(pendingKey(noteId));
      if (id) throw new Error('note_versions delete refused');
    }
  }
  throw new Error('note_versions delete incomplete');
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
