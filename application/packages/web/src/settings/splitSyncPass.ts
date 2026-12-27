// The own-storage (step 3) helpers of the settings sync pass: opening a row
// that may be split, healing a split row met on our server, and queueing a
// superseded s/<hex> object for removal. None of them writes the local cache;
// the pass does. Part of the settings sync; userSettings.ts is the public entry
// point.
import type { SupabaseClient } from '@notes/shared';
import { isDemoMode } from '../demo';
import { isServerWriteBlocked } from '../syncPause';
import type { recordSyncFault } from '../syncFaults';
import { currentKeyEpoch, ringKeyCopies } from '../keyRing';
import type { LocalCache } from './cacheShape';
import { blobOf } from './hydrate';
import { type RemoteRow, type SettingsObjectRef, hasSettingsObjectMark, parseSettingsObjectRef, openSettingsObjectAt, revOfRaw, combineSplitRaw, localRowRevOf, localObjRevOf, openSettingsRowAt } from './splitStorage';
import { ptrEpochUnknown } from './cache';

/** What the helpers below share of one settings pass (syncUserSettings). */
export type SplitPassCtx = {
  reportFault: typeof recordSyncFault;
  supabase: SupabaseClient;
  pubkey: string;
  /** The pass's own copy of the key. */
  passKey: Uint8Array;
  /** The clock a no-base mark's age is read on (`serverClockOf`). */
  markClock: number;
  notesAt: import('../ownStorageUse').NotesStore;
  step3: typeof import('../ownStorageNotes') | null;
  /** The s/<hex> names the pass queues for removal once it ends. */
  unnamed: string[];
  /** Where the account's notes are, read once per pass by resolveServerSplitRow. */
  resolvedServerMode: { current: 'server' | 'other' | null };
};

export function queueObj(ctx: SplitPassCtx, nonceB64: string | null | undefined): void {
  const { step3, pubkey, unnamed } = ctx;
  if (!step3 || !nonceB64) return;
  const name = step3.settingsName(pubkey, nonceB64);
  if (name) unnamed.push(name);
}

type HealedSplit =
  | { status: 'defer' }
  | { status: 'ok'; combinedRaw: Record<string, unknown>; nextRev: number; openedObj: boolean };

/** When a 'server'-mode settings pass meets a split `#settingsObject` row,
 * re-read the record via `resetOwnStorage` + `notesStore`. Only once the
 * account is confirmed on our server, build an unsplit blob from
 * `s/<ptr.nonce>` (if `left` and `bucketFor` opens) or from local non-PIN
 * settings + the server row's `PIN_GROUP`.
 */
export async function resolveServerSplitRow(
  ctx: SplitPassCtx,
  rowRaw: Record<string, unknown>,
  ptr: SettingsObjectRef,
  remoteRowRev: number,
  cache: LocalCache,
): Promise<HealedSplit> {
  const { supabase, pubkey, passKey, markClock, resolvedServerMode } = ctx;
  const useMod = await import('../ownStorageUse');
  if (resolvedServerMode.current === null) {
    useMod.resetOwnStorage(pubkey);
    const real = await useMod.notesStore(pubkey, { supabase, key: () => passKey });
    resolvedServerMode.current = real.where === 'server' ? 'server' : 'other';
  }
  if (resolvedServerMode.current !== 'server') return { status: 'defer' };
  const [recMod, { isUnsyncedLocalVault }, { zeroKeyRing }] = await Promise.all([
    import('../ownStorageRecord'),
    import('../localOnly'),
    import('../keyRingStore'),
  ]);
  recMod.guardRecordCalls(() => isDemoMode() || isUnsyncedLocalVault());
  let loaded: Awaited<ReturnType<typeof recMod.loadRecord>> | 'error' = null;
  const ring = ringKeyCopies();
  try {
    loaded = await recMod.loadRecord(supabase, pubkey, (epoch) =>
      epoch === currentKeyEpoch() ? passKey : ring.get(epoch)?.sync ?? null,
    );
  } catch (err) {
    loaded = err instanceof recMod.RecordReadError && err.code === 'no-table' ? null : 'error';
  } finally {
    zeroKeyRing(ring);
  }
  if (loaded === 'unreadable' || loaded === 'error') return { status: 'defer' };
  if (loaded !== null) {
    if (loaded.record.state !== 'left' || loaded.record.notes !== 'storage') return { status: 'defer' };
    const choice = await useMod.bucketFor(pubkey, loaded.record);
    if (choice.use !== 'bucket' || !choice.objects) return { status: 'defer' };
    const s3Notes = await import('../ownStorageNotes');
    const target = s3Notes.settingsObject(ptr.nonce);
    if (!target) return { status: 'defer' };
    const bytes = await choice.objects.get(target).catch(() => null);
    if (!bytes) return { status: 'defer' };
    try {
      const openedObj = openSettingsObjectAt(bytes, ptr, passKey);
      const nextRev = Math.max(remoteRowRev, revOfRaw(openedObj.value)) + 1;
      const combined = combineSplitRaw(rowRaw, openedObj.value);
      combined.settingsRev = nextRev;
      return { status: 'ok', combinedRaw: combined, nextRev, openedObj: true };
    } catch {
      return { status: 'defer' };
    }
  }

  if (!cache.everPulled || cache.settingsObjNonce !== ptr.nonce) return { status: 'defer' };
  const nextRev = Math.max(remoteRowRev, localRowRevOf(cache), localObjRevOf(cache), cache.settings.settingsRev) + 1;
  const baseObj = blobOf(cache.settings, [], [], null, markClock);
  const combined = combineSplitRaw(rowRaw, baseObj);
  combined.settingsRev = nextRev;
  return { status: 'ok', combinedRaw: combined, nextRev, openedObj: false };
}

// Helper to read + open a server row and (when split) its s/<hex> object in storage mode.
type OpenedRowResult =
  | { status: 'defer' }
  | { status: 'epoch-unknown' }
  | {
      status: 'ok';
      combinedRaw: unknown;
      objRaw: unknown;
      ptr: SettingsObjectRef | null;
      remoteRowRev: number;
      remoteObjRev: number;
      rowOpenedByRing: boolean;
      objOpenedByRing: boolean;
    };

export async function openServerRowForPush(ctx: SplitPassCtx, row: RemoteRow, cache: LocalCache): Promise<OpenedRowResult> {
  const { value, ring } = openSettingsRowAt(row, ctx.passKey);
  let raw = value;
  let rev = revOfRaw(value);
  if (hasSettingsObjectMark(value)) {
    const ptr = parseSettingsObjectRef(value);
    if (!ptr) throw new Error('settings row: malformed settings object pointer');
    if (ptrEpochUnknown(ptr.epoch)) return { status: 'epoch-unknown' };
    const healed = await resolveServerSplitRow(ctx, value as Record<string, unknown>, ptr, rev, cache);
    if (healed.status !== 'ok') return { status: 'defer' };
    raw = healed.combinedRaw;
    rev = healed.nextRev;
  }
  return {
    status: 'ok', combinedRaw: raw, objRaw: raw, ptr: null, remoteRowRev: rev, remoteObjRev: rev,
    rowOpenedByRing: ring, objOpenedByRing: ring,
  };
}

export async function openMaybeSplitRow(ctx: SplitPassCtx, row: RemoteRow): Promise<OpenedRowResult> {
  const { passKey, notesAt, step3 } = ctx;
  const { value: rowRaw, ring: rowOpenedByRing } = openSettingsRowAt(row, passKey);
  const ptr = parseSettingsObjectRef(rowRaw);
  if (hasSettingsObjectMark(rowRaw) && !ptr) {
    throw new Error('settings row: malformed settings object pointer');
  }
  const remoteRowRev = revOfRaw(rowRaw);
  if (ptr !== null) {
    if (ptrEpochUnknown(ptr.epoch)) return { status: 'epoch-unknown' };
    if (notesAt.where !== 'storage' || !step3) return { status: 'defer' };
    const objTarget = step3.settingsObject(ptr.nonce);
    if (!objTarget) throw new Error('settings row: invalid settings object nonce');
    let objBytes: Uint8Array | null;
    try {
      objBytes = await notesAt.objects.get(objTarget);
    } catch {
      ctx.reportFault({ step: 'settings', code: 'storage' });
      return { status: 'defer' };
    }
    if (objBytes === null) {
      ctx.reportFault({ step: 'settings', code: 'storage-missing' });
      return { status: 'defer' };
    }
    const { value: objRaw, ring: objOpenedByRing } = openSettingsObjectAt(objBytes, ptr, passKey);
    const remoteObjRev = revOfRaw(objRaw);
    return {
      status: 'ok',
      combinedRaw: combineSplitRaw(rowRaw as Record<string, unknown>, objRaw),
      objRaw,
      ptr,
      remoteRowRev,
      remoteObjRev,
      rowOpenedByRing,
      objOpenedByRing,
    };
  }
  return {
    status: 'ok',
    combinedRaw: rowRaw,
    objRaw: rowRaw,
    ptr: null,
    remoteRowRev,
    remoteObjRev: remoteRowRev,
    rowOpenedByRing,
    objOpenedByRing: rowOpenedByRing,
  };
}

export async function putSettingsObject(ctx: SplitPassCtx, split: { objNonce: string; objCiphertext: Uint8Array }): Promise<boolean> {
  const { step3, notesAt } = ctx;
  const target = step3?.settingsObject(split.objNonce);
  if (target && notesAt.where === 'storage') {
    if (isServerWriteBlocked()) return false;
    try {
      if (await notesAt.objects.put(target, split.objCiphertext) === 'created') return true;
    } catch {
      // A lost reply cannot prove the object exists under this nonce.
    }
  }
  ctx.reportFault({ step: 'settings', code: 'storage-put' });
  return false;
}
