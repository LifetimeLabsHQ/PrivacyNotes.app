import { ownsLocalData } from '../authStorage';
import { hasLiveSignIn, signedOutSince, signInStamp } from '../liveSignIn';
import { inNativeShell } from '../appShell';
import { formatInstant } from '../intlFormat';
import type { ObjectStore } from '../ownStorageObjects';
import type { LoadedRecord } from '../ownStorageRecord';
import type { Msg, TestOutcome } from '../ownStorageTest';
import type { S3Transport } from '../s3Transport';
import { pageReaches } from '../ownStorageKind';
import type { Fields } from '../ownStorageForm';

export type View = 'intro' | 'before' | 'connect' | 'test' | 'move' | 'back' | 'notes' | 'connected' | 'newKey';
/** The views a move runs on: a load meanwhile keeps them while the move holds. */
export const isMoveView = (v: View): boolean => v === 'move' || v === 'back' || v === 'notes';
/** `offline`: the server did not answer, which is not a record that does not open (T4). */
export type Loaded = LoadedRecord | null | 'unreadable' | 'offline' | 'loading';
/** What the storage under test is: a transport, a line to show, or a field the command refused. */
export type Opened = S3Transport | { line: Msg } | { field: keyof Fields; key: string };

/** What a sealed file carries beyond its bytes, its nonce and tag: our storage's cap counts them (`blob_rollout.max_file_bytes`, 0166). */
export const SEALED_EXTRA = 40;
export const short = (keyId: string) => (keyId.length > 10 ? `${keyId.slice(0, 4)}…${keyId.slice(-4)}` : keyId);
export const isLoaded = (l: Loaded): l is LoadedRecord => typeof l === 'object' && l !== null;
/** How long the copies a move left behind stay (4.5; RETIRE_AFTER_MS in imageGC.ts). */
export const RETIRE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * The date the card gives after a move back: no device removes the storage's
 * copies before a week after the record was last written (the done screen's
 * own date). Null for a row read without its time: the line stays undated.
 */
export const retireAfter = (r: LoadedRecord): string | null =>
  r.savedAt === undefined ? null : formatInstant(new Date(r.savedAt + RETIRE_WEEK_MS), 'date');
/** A record of a kind this build reaches: S3, and a WebDAV folder in the apps (PR 5); another waits for the app that manages it. */
export const reaches = (r: LoadedRecord): boolean => pageReaches(r.record) || (r.record.kind === 'webdav' && inNativeShell());
/** S1: an account on files only, whose notes can still move (the record `active`, no `notes` yet). */
export const notesCanMove = (r: LoadedRecord): boolean => r.record.state === 'active' && r.record.notes !== 'storage';
/**
 * The view a read after a failed switch or Cancel goes to: the move's own
 * screen only while the record is still on its way that way (`moving` in;
 * back, `leaving`, or `active` with `started` false); a record another device
 * finished, cancelled or removed goes where it opens.
 */
export const viewAfterFailure = (r: LoadedRecord, v: View, started: boolean): View =>
  reaches(r) && ((v === 'move' && r.record.state === 'moving') || (v === 'back' && (r.record.state === 'leaving' || (r.record.state === 'active' && !started))) || (v === 'notes' && notesCanMove(r)))
    ? v
    : viewOf(r, 'connected');
/** The view a record opens on: a move in goes on at step 4, a move back that copies on its own screen, the notes move (S1) on its own while it is still to do. */
export const viewOf = (r: LoadedRecord, v: View): View =>
  !reaches(r) ? 'connected'
    : r.record.state === 'moving' ? 'move'
      : r.record.state === 'leaving' || (r.record.state === 'active' && v === 'back') ? 'back'
        : v === 'notes' && notesCanMove(r) ? 'notes'
          : 'connected';
export const toneOf = (o: TestOutcome) => (!o.passed ? 'danger' : o.steps.some((s) => s.state === 'warn') ? 'warning' : 'success');

/** Read-only null ObjectStore used when reverting an aborted move-in whose storage is unreachable. */
export const CLOSED_OBJECTS: ObjectStore = {
  put: async () => { throw new Error('storage closed'); },
  get: async () => null,
  head: async () => null,
  remove: async () => { throw new Error('storage closed'); },
  list: async () => null,
  listShards: async () => null,
};

export function moveSessionEnded(account: string, key: Uint8Array): () => boolean {
  const start = signInStamp();
  return () => !hasLiveSignIn() || signedOutSince(start) || !ownsLocalData(account) || key.every((b) => b === 0);
}
