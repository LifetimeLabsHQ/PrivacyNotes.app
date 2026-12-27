/**
 * Resumable Move In and Move Back for Step 3 notes, history and settings
 * `moveNotesInRun` and
 * `moveNotesBackRun` NEVER read or write `own_storage_records` or call
 * `resetOwnStorage`: record state is the caller's.
 */
import { diagnosticWriter } from './syncDiagnostics';
import { base64ToBytes, bytesToBase64, encryptJson, type SupabaseClient } from '@notes/shared';
import { recalculateQuota } from './devices';
import { epochOf } from './keyRing';
import { refreshMoveNote } from './ownStorageMoveRefresh';
import { type MovePass, runNoteMove, settingsCurrent, withMoveKey } from './ownStorageMoveSession';
import { moveFailureFor, storageCodeOf, type MoveStop } from './ownStorageMove';
import type { StorageObject } from './ownStorageNative';
import {
  historyObject,
  queueNames,
  refusedForSure,
  runBounded,
  sameBytes,
  settingsName,
  settingsObject,
  versionObject,
} from './ownStorageNotes';
import { updateMoveSettings } from './ownStorageNotesMoveBack';
import { weekFromNotes } from './ownStorageCleanupState';
import type { ObjectStore } from './ownStorageObjects';
import {
  AT_ONCE,
  PAGE,
  noteRowOpens,
  openVerifiedNote,
  openVerifiedVersion,
  versionRowOpens,
  type NoteMoveRow,
  type SettingsMoveRow,
  type VerMoveRow,
} from './ownStorageNotesMoveRows';
import { recordVersionListNotes, recordVersionListSettings } from './ownStorageVersionList';
import { recordStorageFault } from './syncFaults';
import {
  buildSplitRowPlain,
  hasSettingsObjectMark,
  isPinGroupField,
  openSettingsObjectAt,
  openSettingsRowAt,
  parseSettingsObjectRef,
  revOfRaw,
} from './userSettings';

export { moveNotesBackRun, storedBackSizing } from './ownStorageNotesMoveBack';

export type NotesMoveCounts = {
  total: number;
  totalBytes: number;
  copied: number;
  copiedBytes: number;
  copying: number;
};

export type NotesMoveEnd =
  | {
      done: true;
      counts: NotesMoveCounts;
      movedNotes: Array<{ id: string; nonce: string; keyEpoch: number; changedAt: string }>;
      settingsRef: { nonce: string; epoch: number } | null;
    }
  | { done: false; why: MoveStop; code?: string; counts: NotesMoveCounts }
  /** D8: rows this device cannot open, counted before any put. Nothing was moved. */
  | { done: false; why: 'unopenable'; count: number; settings?: boolean; counts: NotesMoveCounts };

export type NotesMoveDeps = {
  supabase: SupabaseClient;
  pubkey: string;
  encryptionKey: Uint8Array;
  objects: ObjectStore;
  onCounts?: (c: NotesMoveCounts) => void;
  stopped?: () => boolean;
};

export type StoredBackSizing = {
  notes: number;
  notesBytes: number;
  historyBytes: number;
  missingNotes: number;
  missingHistory: number;
};

/** D8's count: how many notes and history versions this device cannot open, and whether the settings row is one more. */
export type Unopenable = { count: number; settings: boolean };
type CountDeps = Pick<NotesMoveDeps, 'supabase' | 'pubkey' | 'encryptionKey' | 'stopped'> & { objects?: ObjectStore };

async function verifiedSplit(raw: unknown, { objects, encryptionKey, stopped }: CountDeps) {
  const ref = parseSettingsObjectRef(raw);
  const target = ref && settingsObject(ref.nonce);
  if (!ref || !target) return null;
  if (!objects || stopped?.()) throw new Error('Storage unavailable');
  const bytes = await objects.get(target);
  if (!bytes) return null;
  try {
    const opened = openSettingsObjectAt(bytes, ref, encryptionKey);
    return settingsCurrent(raw, opened.value) ? ref : null;
  } catch {
    return null;
  }
}

/**
 * What a move in would take that this device cannot open: notes and history
 * versions on our server (`count`), and the settings row (`settings`). A move
 * back refuses such a row, so taking it in would strand the account. Null when
 * a read failed or the count was stopped: no count, no move.
 */
export async function unopenableForMoveIn(deps: CountDeps): Promise<Unopenable | null> {
  return withMoveKey(deps, async (pass) => {
    const result = await countUnopenable(pass);
    return result && 'retry' in result ? null : result;
  }, () => null);
}

async function countUnopenable(deps: CountDeps & { stopped: () => boolean }): Promise<Unopenable | { retry: unknown } | null> {
  const { supabase, pubkey, encryptionKey, stopped } = deps;
  const reportFault = diagnosticWriter(recordStorageFault, pubkey);
  let count = 0;
  let settings = false;
  const miss = (id: string) => {
    reportFault('bucket', { code: 'move-in-unopenable' }, id);
    count++;
  };
  for (let after: string | null = null; ; ) {
    if (stopped()) return null;
    let q = supabase
      .from('notes')
      .select('id, ciphertext, nonce, key_epoch, updated_at, changed_at')
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .eq('in_storage', false)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after !== null) q = q.gt('id', after);
    const { data, error } = await q;
    if (stopped() || error || !data) return null;
    const page = data as NoteMoveRow[];
    for (const row of page) if (!noteRowOpens(row, encryptionKey)) miss(row.id);
    if (page.length < PAGE) break;
    after = page[page.length - 1]!.id;
  }
  for (let after: string | null = null; ; ) {
    if (stopped()) return null;
    let q = supabase
      .from('note_versions')
      .select('id, note_id, ciphertext, nonce, key_epoch, created_at')
      .eq('user_pubkey', pubkey)
      .eq('in_storage', false)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after !== null) q = q.gt('id', after);
    const { data, error } = await q;
    if (stopped() || error || !data) return null;
    const page = data as VerMoveRow[];
    for (const row of page) if (!versionRowOpens(row, encryptionKey)) miss(row.id);
    if (page.length < PAGE) break;
    after = page[page.length - 1]!.id;
  }
  // The settings row: the split could never land over one that does not open, and the notes would already be in.
  const { data: sRow, error: sErr } = await supabase.from('user_settings').select('*').eq('user_pubkey', pubkey).maybeSingle();
  if (stopped() || sErr) return null;
  if (sRow) {
    let raw: unknown;
    try {
      raw = openSettingsRowAt(sRow as SettingsMoveRow, encryptionKey).value;
    } catch {
      reportFault('bucket', { code: 'move-in-unopenable' }, 'settings');
      return { count, settings: true };
    }
    try {
      settings = hasSettingsObjectMark(raw) ? !(await verifiedSplit(raw, deps)) : !settingsCurrent(raw);
    } catch (retry) {
      return { retry };
    }
  }
  return { count, settings };
}

/**
 * The week our copies stay (S8) starts at the switch: called right after the
 * save that adds `notes: 'storage'`, so the reconcile counts in our server's
 * time. With no server time nothing is written and the reconcile starts the
 * week at its first sight, which is later, never earlier.
 */
export async function startNotesCopyWeek(supabase: SupabaseClient, pubkey: string, recordNonce: string): Promise<void> {
  try {
    if (!(await recalculateQuota(supabase))) return;
    const stamped = await supabase.from('pubkey_quotas').select('updated_at').maybeSingle();
    const serverNow = Date.parse((stamped.data as { updated_at?: string } | null)?.updated_at ?? '');
    if (stamped.error || !Number.isFinite(serverNow)) return;
    await weekFromNotes(pubkey, recordNonce, serverNow);
  } catch {
    // Best effort: the reconcile starts the week itself.
  }
}

/**
 * Create-only upload with read-back byte verification and one short-copy
 * replacement on interrupted `exists` (e.g. WebDAV write-in-place partial copy).
 * When `verifyBeforeReplace` is provided, replacement of a mismatched `exists`
 * object runs only if the source bytes verify cleanly first.
 */
export async function putVerified(
  objects: ObjectStore,
  object: StorageObject,
  ctBytes: Uint8Array,
  verifyBeforeReplace?: () => boolean,
  stopped?: () => boolean,
): Promise<'ok' | 'mismatch' | 'unverified'> {
  if (stopped?.()) return 'unverified';
  const beforeSend = () => { if (stopped?.()) throw new Error('Move stopped'); };
  const put = await objects.put(object, ctBytes, beforeSend);
  const back = await objects.get(object);
  if (back !== null && sameBytes(back, ctBytes)) return 'ok';
  if (put === 'exists') {
    if (stopped?.() || (verifyBeforeReplace && !verifyBeforeReplace())) return 'unverified';
    await objects.remove(object, beforeSend);
    if (stopped?.()) return 'unverified';
    await objects.put(object, ctBytes, beforeSend);
    const back2 = await objects.get(object);
    if (back2 !== null && sameBytes(back2, ctBytes)) return 'ok';
  }
  return 'mismatch';
}

/**
 * Stateless, resumable Move In of unmoved notes, history versions, and unsplit
 * user_settings, streaming PAGE=200 with read-back sameBytes verification and
 * verified short-copy replacement on `exists` conflicts (8.7).
 * Never mutates own_storage_records or calls resetOwnStorage: switching is the caller's.
 */
export async function moveNotesInRun(deps: NotesMoveDeps): Promise<NotesMoveEnd> {
  return runNoteMove(deps, 'from', moveIn);
}

async function moveIn(deps: MovePass): Promise<NotesMoveEnd> {
  const reportFault = diagnosticWriter(recordStorageFault, deps.pubkey);
  const { supabase, pubkey, encryptionKey, objects, onCounts = () => {}, stopped } = deps;
  const counts: NotesMoveCounts = { total: 0, totalBytes: 0, copied: 0, copiedBytes: 0, copying: 0 };
  const endFail = moveFailureFor(counts);
  const movedNotesMap = new Map<string, { id: string; nonce: string; keyEpoch: number; changedAt: string }>();
  let settingsRef: { nonce: string; epoch: number } | null = null;
  let damagedRows = false;
  const badSettings = (): NotesMoveEnd => ({
    done: false, why: 'unopenable', count: 0, settings: true, counts: { ...counts, copying: 0 },
  });

  // D8: before the first put. A row this device cannot open would never come back, so nothing starts.
  const unopenable = await countUnopenable(deps);
  if (unopenable === null) return endFail(stopped() ? 'stopped' : 'from');
  if ('retry' in unopenable) return endFail('to', storageCodeOf(unopenable.retry));
  if (unopenable.count > 0 || unopenable.settings) return { done: false, why: 'unopenable', count: unopenable.count, settings: unopenable.settings, counts: { ...counts } };

  const [initNotesCount, initVersCount] = await Promise.all([
    supabase
      .from('notes')
      .select('id', { count: 'exact', head: true })
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .eq('in_storage', false),
    supabase
      .from('note_versions')
      .select('id', { count: 'exact', head: true })
      .eq('user_pubkey', pubkey)
      .eq('in_storage', false),
  ]);
  if (initNotesCount.error || initVersCount.error) return endFail('from');
  counts.total = (initNotesCount.count ?? 0) + (initVersCount.count ?? 0);
  onCounts({ ...counts });

  for (let sweep = 0; sweep < 2; sweep++) {
    let needsAnotherPass = false;
    let failWhy: MoveStop | null = null;
    let failCode: string | undefined;

    // 1. Live unmoved notes (deleted_at IS NULL, in_storage = false), streamed PAGE=200.
    for (let after: string | null = null; ; ) {
      if (stopped()) return endFail('stopped');
      let q = supabase
        .from('notes')
        .select('id, ciphertext, nonce, key_epoch, updated_at, changed_at')
        .eq('user_pubkey', pubkey)
        .is('deleted_at', null)
        .eq('in_storage', false)
        .order('id', { ascending: true })
        .limit(PAGE);
      if (after !== null) q = q.gt('id', after);
      const { data, error } = await q;
      if (error || !data) return endFail('from');
      const page = data as NoteMoveRow[];
      if (page.length === 0) break;
      if (sweep === 0) {
        counts.totalBytes += page.reduce((n, r) => n + (r.ciphertext ? Math.floor((r.ciphertext.length * 3) / 4) : 0), 0);
        onCounts({ ...counts });
      }
      await runBounded(page, AT_ONCE, async (row) => {
        if (failWhy) return;
        if (stopped()) {
          failWhy = 'stopped';
          return;
        }
        const verified = noteRowOpens(row, encryptionKey);
        if (!verified) {
          reportFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        let ctBytes = verified.bytes;
        if (verified.opened === 'refresh') {
          const next = await refreshMoveNote(deps, row, ctBytes, false);
          if (stopped()) { failWhy = 'stopped'; return; }
          if (next === 'failed') { failWhy = 'from'; return; }
          if (next === 'changed') { needsAnotherPass = true; return; }
          row = next;
          ctBytes = base64ToBytes(next.ciphertext);
        }
        const obj = versionObject(row.id, row.nonce);
        if (!obj) { damagedRows = true; return; }
        counts.copying++;
        onCounts({ ...counts });
        try {
          const res = await putVerified(objects, obj, ctBytes, () => openVerifiedNote(ctBytes, row, encryptionKey) === 'current', stopped);
          if (stopped()) { failWhy = 'stopped'; return; }
          if (res === 'unverified') {
            reportFault('bucket', { code: 'move-in-damaged' }, row.id);
            damagedRows = true;
            return;
          }
          if (res !== 'ok') {
            failWhy ??= 'to';
            return;
          }
        } catch (err) {
          if (!failWhy) {
            failWhy = 'to';
            failCode = storageCodeOf(err);
          }
          return;
        } finally {
          counts.copying--;
          onCounts({ ...counts });
        }
        if (stopped()) {
          failWhy ??= 'stopped';
          return;
        }
        const { data: flipped, error: flipErr } = await supabase
          .from('notes')
          .update({ in_storage: true })
          .eq('id', row.id)
          .eq('user_pubkey', pubkey)
          .eq('nonce', row.nonce)
          .eq('updated_at', row.updated_at)
          .eq('key_epoch', epochOf(row.key_epoch))
          .eq('in_storage', false)
          .is('deleted_at', null)
          .select('id, changed_at');
        if (flipErr) {
          failWhy ??= 'from';
          return;
        }
        if (!flipped || flipped.length === 0) {
          // Concurrent edit or concurrent Move In: NEVER queue (id, nonce) on pending_storage_gc.
          needsAnotherPass = true;
          return;
        }
        const changedAt = (flipped[0] as { changed_at?: string }).changed_at ?? row.changed_at;
        movedNotesMap.set(row.id, { id: row.id, nonce: row.nonce, keyEpoch: epochOf(row.key_epoch), changedAt });
        counts.copied++;
        counts.copiedBytes += ctBytes.length;
        onCounts({ ...counts });
      });
      if (failWhy) return endFail(failWhy, failCode);
      if (page.length < PAGE) break;
      after = page[page.length - 1]!.id;
    }

    // 2. Unmoved note_versions (in_storage = false), streamed PAGE=200.
    for (let after: string | null = null; ; ) {
      if (stopped()) return endFail('stopped');
      let q = supabase
        .from('note_versions')
        .select('id, note_id, ciphertext, nonce, key_epoch, created_at')
        .eq('user_pubkey', pubkey)
        .eq('in_storage', false)
        .order('id', { ascending: true })
        .limit(PAGE);
      if (after !== null) q = q.gt('id', after);
      const { data, error } = await q;
      if (error || !data) return endFail('from');
      const page = data as VerMoveRow[];
      if (page.length === 0) break;
      if (sweep === 0) {
        counts.totalBytes += page.reduce((n, r) => n + (r.ciphertext ? Math.floor((r.ciphertext.length * 3) / 4) : 0), 0);
        onCounts({ ...counts });
      }
      await runBounded(page, AT_ONCE, async (row) => {
        if (failWhy) return;
        if (stopped()) {
          failWhy = 'stopped';
          return;
        }
        if (!row.ciphertext) {
          reportFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        const obj = historyObject(row.id, row.nonce);
        if (!obj) {
          reportFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        const ctBytes = versionRowOpens(row, encryptionKey);
        if (!ctBytes) {
          reportFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        counts.copying++;
        onCounts({ ...counts });
        try {
          const res = await putVerified(objects, obj, ctBytes, () => openVerifiedVersion(ctBytes, row, encryptionKey), stopped);
          if (stopped()) { failWhy = 'stopped'; return; }
          if (res === 'unverified') {
            reportFault('bucket', { code: 'move-in-damaged' }, row.id);
            damagedRows = true;
            return;
          }
          if (res !== 'ok') {
            failWhy ??= 'to';
            return;
          }
        } catch (err) {
          if (!failWhy) {
            failWhy = 'to';
            failCode = storageCodeOf(err);
          }
          return;
        } finally {
          counts.copying--;
          onCounts({ ...counts });
        }
        if (stopped()) {
          failWhy ??= 'stopped';
          return;
        }
        const { data: flippedN, error: rpcErr } = await supabase.rpc('note_version_to_storage', {
          p_id: row.id,
          p_nonce: row.nonce,
        });
        if (rpcErr) {
          failWhy ??= 'from';
          return;
        }
        if (Number(flippedN ?? 0) === 0) {
          needsAnotherPass = true;
          return;
        }
        counts.copied++;
        counts.copiedBytes += ctBytes.length;
        onCounts({ ...counts });
      });
      if (failWhy) return endFail(failWhy, failCode);
      if (page.length < PAGE) break;
      after = page[page.length - 1]!.id;
    }

    // 3. user_settings: verify already-split or split unsplit row
    if (stopped()) return endFail('stopped');
    const { data: sRowData, error: sErr } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_pubkey', pubkey)
      .maybeSingle();
    if (stopped()) return endFail('stopped');
    if (sErr) return endFail('from');
    const sRow = sRowData as SettingsMoveRow | null;
    if (sRow) {
      let raw: unknown;
      try {
        raw = openSettingsRowAt(sRow, encryptionKey).value;
      } catch {
        return endFail('from');
      }
      if (!settingsCurrent(raw)) return endFail('from');
      if (hasSettingsObjectMark(raw)) {
        try {
          settingsRef = await verifiedSplit(raw, deps);
          if (!settingsRef) return badSettings();
        } catch (err) {
          return endFail('to', storageCodeOf(err));
        }
      } else {
        const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
        const nextRev = revOfRaw(src) + 1;
        const objPlain: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(src)) {
          if (isPinGroupField(k) || k === '#settingsObject') continue;
          objPlain[k] = v;
        }
        objPlain.extensionKeys = {};
        objPlain.settingsRev = nextRev;
        const objEnc = encryptJson(objPlain, encryptionKey);
        const objNonce = bytesToBase64(objEnc.nonce);
        const objTarget = settingsObject(objNonce);
        if (!objTarget) return endFail('to');
        try {
          const res = await putVerified(objects, objTarget, objEnc.ciphertext, undefined, stopped);
          if (res !== 'ok') return endFail('to');
        } catch (err) {
          return endFail('to', storageCodeOf(err));
        }
        if (stopped()) return endFail('stopped');
        if (!settingsCurrent(raw)) return endFail('from');
        const ref = { nonce: objNonce, epoch: deps.passEpoch };
        const rowPlain = buildSplitRowPlain(src, ref, nextRev);
        const { data: updated, error: updErr } = await updateMoveSettings(deps, sRow, rowPlain);
        if (stopped()) return endFail('stopped');
        if (updErr) {
          if (refusedForSure(updErr)) {
            const name = settingsName(pubkey, objNonce);
            if (name) await queueNames(supabase, pubkey, [name], 'settings').catch(() => {});
          }
          return endFail('from');
        }
        if (!updated || updated.length === 0) {
          const name = settingsName(pubkey, objNonce);
          if (name) await queueNames(supabase, pubkey, [name], 'settings').catch(() => {});
          needsAnotherPass = true;
        } else {
          settingsRef = ref;
        }
      }
    }

    if (!needsAnotherPass) break;
  }

  // Final verification: 0 unmoved live notes, 0 unmoved note_versions, user_settings absent or split.
  if (damagedRows) return endFail('from');
  const [remNotes, remVers, finalSettings] = await Promise.all([
    supabase.from('notes').select('id', { count: 'exact', head: true }).eq('user_pubkey', pubkey).is('deleted_at', null).eq('in_storage', false),
    supabase.from('note_versions').select('id', { count: 'exact', head: true }).eq('user_pubkey', pubkey).eq('in_storage', false),
    supabase.from('user_settings').select('*').eq('user_pubkey', pubkey).maybeSingle(),
  ]);
  if (remNotes.error || (remNotes.count ?? 1) > 0) return endFail('from');
  if (remVers.error || (remVers.count ?? 1) > 0) return endFail('from');
  if (finalSettings.error) return endFail('from');
  if (finalSettings.data) {
    let raw: unknown;
    try {
      raw = openSettingsRowAt(finalSettings.data as SettingsMoveRow, encryptionKey).value;
    } catch {
      return badSettings();
    }
    if (!hasSettingsObjectMark(raw)) return endFail('from');
    try {
      settingsRef = await verifiedSplit(raw, deps);
      if (!settingsRef) return badSettings();
    } catch (err) {
      return endFail('to', storageCodeOf(err));
    }
  }

  const movedNotes = [...movedNotesMap.values()];
  if (stopped()) return endFail('stopped');
  if (import.meta.env.DEV) {
    if (movedNotes.length > 0) await recordVersionListNotes(movedNotes).catch(() => {});
    if (settingsRef && !stopped()) await recordVersionListSettings(settingsRef).catch(() => {});
  }

  return {
    done: true,
    counts: { ...counts, copying: 0 },
    movedNotes,
    settingsRef,
  };
}
