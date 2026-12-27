/**
 * Pure Dexie `db.kv` state for Step 3 per-device current version lists
 * Imports only `./db`, with no
 * top-level side effect, so simulated devices keep per-device Dexie isolation.
 */
import { db } from './db';

export const VERSION_LIST_STATE_KEY = 'storageVersionList';
const LAST_NOTES_MODE_KEY = 'lastNotesSyncMode';
export const VERSION_LIST_MIN_INTERVAL_MS = 60_000;
export const VERSION_LIST_TOMBSTONE_CAP = 50_000;

export type VersionListNoteEntry =
  | { id: string; nonce: string; keyEpoch: number; changedAt: string }
  | { id: string; changedAt: string; deleted: true };

export type CompactVersionListEntry =
  | { n: string; e: number; c: string; d?: undefined; p?: undefined }
  | { c: string; d: 1; p?: 1 };

export type StoredVersionListState = {
  rev: number;
  lastNonce?: string;
  lastWrittenAt?: number;
  lastEpoch?: number;
  pending?: boolean;
  backfilled?: boolean;
  entries: Record<string, CompactVersionListEntry>;
  settings?: { nonce: string; epoch: number } | null;
};

/** Exposed so callers invoking dynamic `ownStorageVersionList` pass their own Dexie instance. */
export const versionListDb = db;

export function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

export function isValidIso(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}

const FRAC_RE = /\.(\d+)(?:Z|[+-]\d{2}:?\d{2})$/i;

function fractionalPad(iso: string): string {
  const m = FRAC_RE.exec(iso);
  return m ? m[1]!.padEnd(9, '0').slice(0, 9) : '000000000';
}

/** Microsecond-aware comparison of two ISO-8601 timestamps. */
export function compareIso(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isFinite(ta) && Number.isFinite(tb)) {
    if (ta !== tb) return ta < tb ? -1 : 1;
    const fa = fractionalPad(a);
    const fb = fractionalPad(b);
    return fa < fb ? -1 : fa > fb ? 1 : 0;
  }
  if (Number.isFinite(ta)) return 1;
  if (Number.isFinite(tb)) return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** An ISO timestamp strictly after `prev` (and at least the current clock). */
export function nextIsoAfter(prev?: string | null): string {
  const nowMs = Date.now();
  const prevMs = prev ? Date.parse(prev) : NaN;
  const ms = Number.isFinite(prevMs) ? Math.max(nowMs, prevMs + 1) : nowMs;
  return new Date(ms).toISOString();
}

function emptyState(): StoredVersionListState {
  return { rev: 0, entries: {}, settings: null };
}

function parseStoredState(raw: unknown): StoredVersionListState {
  if (typeof raw !== 'string') return emptyState();
  try {
    const parsed = JSON.parse(raw) as Partial<StoredVersionListState>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyState();
    const rev = typeof parsed.rev === 'number' && Number.isSafeInteger(parsed.rev) && parsed.rev >= 0 ? parsed.rev : 0;
    const entries: Record<string, CompactVersionListEntry> = {};
    if (parsed.entries && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries)) {
      for (const [id, val] of Object.entries(parsed.entries)) {
        if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
        const c = (val as CompactVersionListEntry).c;
        if (!isValidIso(c)) continue;
        if ((val as CompactVersionListEntry).d === 1) {
          entries[id] = (val as CompactVersionListEntry).p === 1 ? { c, d: 1, p: 1 } : { c, d: 1 };
        } else {
          const n = (val as { n?: unknown }).n;
          const e = (val as { e?: unknown }).e;
          if (typeof n === 'string' && n.length > 0 && isPositiveInt(e)) {
            entries[id] = { n, e, c };
          }
        }
      }
    }
    const s = parsed.settings;
    const settings =
      s && typeof s === 'object' && !Array.isArray(s) && typeof s.nonce === 'string' && isPositiveInt(s.epoch)
        ? { nonce: s.nonce, epoch: s.epoch }
        : null;
    return {
      rev,
      ...(typeof parsed.lastNonce === 'string' ? { lastNonce: parsed.lastNonce } : {}),
      ...(typeof parsed.lastWrittenAt === 'number' && Number.isFinite(parsed.lastWrittenAt) ? { lastWrittenAt: parsed.lastWrittenAt } : {}),
      ...(isPositiveInt(parsed.lastEpoch) ? { lastEpoch: parsed.lastEpoch } : {}),
      ...(parsed.pending === true ? { pending: true } : {}),
      ...(parsed.backfilled === true ? { backfilled: true } : {}),
      entries,
      settings,
    };
  } catch {
    return emptyState();
  }
}

export async function readVersionListState(database: typeof db = db): Promise<StoredVersionListState> {
  const row = await database.kv.get(VERSION_LIST_STATE_KEY);
  return parseStoredState(row?.value);
}

export async function recordVersionListNotes(
  updates: ReadonlyArray<VersionListNoteEntry>,
  opts?: { provisional?: boolean; database?: typeof db; stillCurrent?: () => boolean },
): Promise<void> {
  if (updates.length === 0) return;
  const provisional = opts?.provisional === true;
  const targetDb = opts?.database ?? db;
  await targetDb.transaction('rw', targetDb.kv, async () => {
    const state = await readVersionListState(targetDb);
    let changed = false;
    for (const u of updates) {
      if (!u || typeof u.id !== 'string' || u.id.length === 0 || !isValidIso(u.changedAt)) continue;
      const prev = state.entries[u.id];
      if ('deleted' in u && u.deleted === true) {
        let stamp = u.changedAt;
        if (provisional && prev && compareIso(stamp, prev.c) <= 0) {
          stamp = nextIsoAfter(prev.c);
        }
        const next: CompactVersionListEntry = provisional ? { c: stamp, d: 1, p: 1 } : { c: stamp, d: 1 };
        if (!prev || prev.d !== 1) {
          state.entries[u.id] = next;
          changed = true;
        } else if (prev.p === 1 && !provisional) {
          // Confirmed server echo refines provisional tombstone stamp even across clock skew.
          state.entries[u.id] = next;
          changed = true;
        } else if (compareIso(stamp, prev.c) > 0) {
          state.entries[u.id] = next;
          changed = true;
        }
      } else if (!('deleted' in u)) {
        if (typeof u.nonce !== 'string' || u.nonce.length === 0 || !isPositiveInt(u.keyEpoch)) continue;
        // Tombstones are permanent on a note id; never regress a tombstone back to live.
        if (prev && prev.d === 1) continue;
        const next: CompactVersionListEntry = { n: u.nonce, e: u.keyEpoch, c: u.changedAt };
        if (!prev) {
          state.entries[u.id] = next;
          changed = true;
        } else {
          const cmp = compareIso(u.changedAt, prev.c);
          if (cmp > 0 || (cmp === 0 && (prev.n !== u.nonce || prev.e !== u.keyEpoch))) {
            state.entries[u.id] = next;
            changed = true;
          }
        }
      }
    }
    if (!changed) return;

    const tombstones: Array<[string, string]> = [];
    for (const [id, entry] of Object.entries(state.entries)) {
      if (entry.d === 1) tombstones.push([id, entry.c]);
    }
    if (tombstones.length > VERSION_LIST_TOMBSTONE_CAP) {
      tombstones.sort((a, b) => compareIso(b[1], a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      for (let i = VERSION_LIST_TOMBSTONE_CAP; i < tombstones.length; i++) {
        delete state.entries[tombstones[i]![0]];
      }
    }

    state.rev += 1;
    state.pending = true;
    if (opts?.stillCurrent && !opts.stillCurrent()) return;
    await targetDb.kv.put({ key: VERSION_LIST_STATE_KEY, value: JSON.stringify(state) });
  });
}

export async function recordVersionListSettings(
  settings: { nonce: string; epoch: number } | null,
  database: typeof db = db,
): Promise<void> {
  await database.transaction('rw', database.kv, async () => {
    const state = await readVersionListState(database);
    const cur = state.settings ?? null;
    const same =
      (cur === null && settings === null) ||
      (cur !== null && settings !== null && cur.nonce === settings.nonce && cur.epoch === settings.epoch);
    if (same) return;
    state.settings = settings ? { nonce: settings.nonce, epoch: settings.epoch } : null;
    state.rev += 1;
    state.pending = true;
    await database.kv.put({ key: VERSION_LIST_STATE_KEY, value: JSON.stringify(state) });
  });
}

export async function clearVersionListState(database: typeof db = db): Promise<void> {
  await database.kv.delete(VERSION_LIST_STATE_KEY);
}

export async function hasPendingVersionList(database: typeof db = db): Promise<boolean> {
  const state = await readVersionListState(database);
  return (
    state.pending === true ||
    (state.lastEpoch === undefined && (Object.keys(state.entries).length > 0 || state.settings != null))
  );
}

export async function markVersionListBackfilled(database: typeof db, stillCurrent: () => boolean): Promise<void> {
  await database.transaction('rw', database.kv, async () => {
    const cur = await readVersionListState(database);
    if (cur.backfilled === true || !stillCurrent()) return;
    await database.kv.put({ key: VERSION_LIST_STATE_KEY, value: JSON.stringify({ ...cur, backfilled: true }) });
  });
}

export async function readLastNotesSyncMode(database: typeof db = db): Promise<'storage' | null> {
  const row = await database.kv.get(LAST_NOTES_MODE_KEY);
  return row?.value === 'storage' ? 'storage' : null;
}

export async function writeLastNotesSyncMode(mode: 'storage', database: typeof db = db): Promise<void> {
  const row = await database.kv.get(LAST_NOTES_MODE_KEY);
  if (row?.value === mode) return;
  await database.kv.put({ key: LAST_NOTES_MODE_KEY, value: mode });
}

export async function clearLastNotesSyncMode(database: typeof db = db): Promise<void> {
  await database.kv.delete(LAST_NOTES_MODE_KEY);
}

export async function commitVersionListPublished(
  params: { nonce: string; writtenAt: number; epoch: number; snapRev: number },
  database: typeof db,
  stillCurrent: () => boolean,
): Promise<boolean> {
  return database.transaction('rw', database.kv, async () => {
    const cur = await readVersionListState(database);
    if (!stillCurrent()) return false;
    const nextState: StoredVersionListState = {
      ...cur,
      lastNonce: params.nonce,
      lastWrittenAt: params.writtenAt,
      lastEpoch: params.epoch,
      pending: cur.rev !== params.snapRev,
    };
    await database.kv.put({ key: VERSION_LIST_STATE_KEY, value: JSON.stringify(nextState) });
    return true;
  });
}
