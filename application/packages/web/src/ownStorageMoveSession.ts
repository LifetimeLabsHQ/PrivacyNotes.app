import { ownsLocalData } from './authStorage';
import { currentKeyEpoch, isRingKey } from './keyRing';
import { signedOutSince, signInStamp } from './liveSignIn';
import { readLocal } from './settings/cache';
import { hasSettingsObjectMark, revOfRaw, syncedObjRevOf, syncedRowRevOf } from './settings/splitStorage';
import type { NotesMoveDeps, NotesMoveEnd } from './ownStorageNotesMove';

type MoveAccount = Pick<NotesMoveDeps, 'supabase' | 'pubkey' | 'stopped'>;
export type MovePass = NotesMoveDeps & { stopped: () => boolean; passEpoch: number };
type KeyedMove = MoveAccount & Pick<NotesMoveDeps, 'encryptionKey'>;

// A session switch and back can turn a filtered query into an apparent empty vault.
// Keep the refusal latched until the last read (scenarios-storage-move.test.ts).
export async function withMoveSession<T>(
  { supabase, pubkey, stopped }: MoveAccount,
  run: (stop: () => boolean) => Promise<T>,
  failed: (local: boolean) => T,
): Promise<T> {
  const stamp = signInStamp();
  const localStop = () => !!stopped?.() || signedOutSince(stamp) || !ownsLocalData(pubkey);
  if (localStop()) return failed(true);
  if (!pubkey) return failed(false);
  let moved = false;
  const stop = () => moved || localStop();
  const matches = async () => {
    try {
      const { data, error } = await supabase.auth.getSession();
      return !error && data.session?.user?.app_metadata?.pubkey === pubkey;
    } catch {
      return false;
    }
  };
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user?.app_metadata?.pubkey !== pubkey) moved = true;
  });
  try {
    if (!(await matches()) || stop()) return failed(localStop());
    const result = await run(stop);
    if (stop()) return failed(localStop());
    if (!(await matches()) || stop()) return failed(localStop());
    return result;
  } finally {
    moved = true;
    subscription.unsubscribe();
  }
}

// A move increments the remote counters. Recheck after storage I/O so it
// cannot promote an older snapshot over a pull (ownStorageNotesMove.test.ts).
export function settingsCurrent(row: unknown, object?: unknown): boolean {
  const local = readLocal();
  const rowFloor = syncedRowRevOf(local);
  const objectFloor = syncedObjRevOf(local);
  if (!hasSettingsObjectMark(row)) return revOfRaw(row) >= Math.max(local.syncedRev, rowFloor, objectFloor);
  return revOfRaw(row) >= rowFloor && (object === undefined || revOfRaw(object) >= objectFloor);
}

export async function withMoveKey<D extends KeyedMove, T>(
  deps: D,
  run: (scoped: D & { stopped: () => boolean; passEpoch: number }) => Promise<T>,
  failed: (local: boolean) => T,
): Promise<T> {
  const epoch = currentKeyEpoch();
  const key = new Uint8Array(deps.encryptionKey);
  try {
    if (key.every((b) => b === 0) || isRingKey('sync', key)) return failed(true);
    const stopped = () => !!deps.stopped?.() || currentKeyEpoch() !== epoch || isRingKey('sync', key) ||
      !key.every((b, i) => b === deps.encryptionKey[i]);
    return await withMoveSession({ ...deps, stopped }, (stop) => run({ ...deps, stopped: stop, encryptionKey: key, passEpoch: epoch }), failed);
  } finally {
    key.fill(0);
  }
}

export function runNoteMove(
  deps: NotesMoveDeps,
  direction: 'from' | 'to',
  run: (scoped: MovePass) => Promise<NotesMoveEnd>,
): Promise<NotesMoveEnd> {
  return withMoveKey(deps, run, (local) => ({
    done: false, why: local ? 'stopped' : direction,
    counts: { total: 0, totalBytes: 0, copied: 0, copiedBytes: 0, copying: 0 },
  }));
}
