import { db, notesWriteCount, requestPersistence, type LocalNote } from '../db';
import { isRecord } from '../isRecord';
import { nextStamp, writePatch, type LedgerSlot } from './writeCore';

/** `db.kv` key holding opaque UUIDs and `day:YYYY-MM-DD` tokens of permanently
 *  deleted Health Sync journal entries so Empty Trash / cross-device deletes
 *  (both derived-ID and check-in-created random-ID entries) never resurrect
 *  once sync removes the local tombstone row. Contains zero note text or health
 *  values and is cleared in ACCOUNT_KV_KEYS on sign-out. */
export const HEALTH_SYNC_DELETED_IDS_KEY = 'healthSyncDeletedIds';
const HEALTH_SYNC_DELETED_IDS_CAP = 2000;

/** Extract deletion-memory tokens (`[note.id, 'day:YYYY-MM-DD']`) for a
 *  journal row carrying Health Sync provenance. */
export function healthDeleteTokensOf(note: LocalNote): string[] {
  if (note.type !== 'journal' || !isRecord(note.trackers?.healthSync)) return [];
  const out = [note.id];
  const jd = note.trackers.journalDate;
  if (typeof jd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(jd)) {
    out.push(`day:${jd}`);
  }
  return out;
}

async function readDeletedHealthSyncIds(): Promise<Set<string>> {
  const raw = (await db.kv.get(HEALTH_SYNC_DELETED_IDS_KEY))?.value;
  if (typeof raw !== 'string') return new Set();
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

/** Remember opaque IDs of permanently deleted Health Sync journal entries so
 *  later Health Sync passes never recreate them. Call inside a Dexie
 *  transaction that includes `db.kv`. */
export async function rememberDeletedHealthSyncIds(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const prev = [...(await readDeletedHealthSyncIds())];
  const seen = new Set(prev);
  let added = false;
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      prev.push(id);
      added = true;
    }
  }
  if (!added) return;
  const kept = prev.length > HEALTH_SYNC_DELETED_IDS_CAP ? prev.slice(prev.length - HEALTH_SYNC_DELETED_IDS_CAP) : prev;
  await db.kv.put({ key: HEALTH_SYNC_DELETED_IDS_KEY, value: JSON.stringify(kept) });
}

export type HealthSyncBatchDecision =
  | { kind: 'noop' }
  | { kind: 'update'; id: string; trackers: Record<string, unknown> }
  | { kind: 'create'; id: string; title: string; trackers: Record<string, unknown>; editedAt: string }
  | { kind: 'tombstone'; id: string; trackers: Record<string, unknown> };

export interface HealthSyncBatchResult {
  created: Array<{ day: string; id: string }>;
  updated: Array<{ id: string; trackers: Record<string, unknown>; updatedAt: string }>;
  tombstoned: Array<{ day: string; id: string }>;
  quotaStopped: boolean;
}

/** Lightweight ID-only journal index reused across chunks of one Health Sync
 *  run so multi-chunk backfills avoid rescanning every note body inside an
 *  `rw` transaction while `notesWriteCount()` stays unchanged. */
export interface HealthJournalIndex {
  writeCount: number;
  idsByDay: Map<string, string[]>;
}

/**
 * One chunk of Health Sync journal changes in one Dexie `rw` transaction via
 * `writePatch` (`edit: false`): `editedAt` and history stay, and new rows never
 * bump `dayLedger`, `notesCreated` or `startAutoLocation`. Precompute HMAC IDs first.
 */
export async function applyHealthSyncBatch(params: {
  days: readonly string[];
  derivedIds: Readonly<Record<string, string>>;
  maxLiveNotes: number;
  isPersonal: (n: LocalNote) => boolean;
  pickEntry: (candidates: readonly LocalNote[], day: string) => LocalNote | undefined;
  journalDayOf: (n: LocalNote) => string | null;
  isStillActive: () => boolean;
  journalIndex?: HealthJournalIndex;
  decide: (
    day: string,
    ctx: {
      existing: LocalNote | undefined;
      anyJournalOnDay: boolean;
      derivedIdExists: boolean;
      canCreateMore: boolean;
    },
  ) => HealthSyncBatchDecision;
}): Promise<HealthSyncBatchResult> {
  void requestPersistence();
  const created: Array<{ day: string; id: string }> = [];
  const updated: Array<{ id: string; trackers: Record<string, unknown>; updatedAt: string }> = [];
  const tombstoned: Array<{ day: string; id: string }> = [];
  let quotaStopped = false;

  // Build or refresh the lightweight ID-only journal index OUTSIDE the `rw`
  // transaction so typing saves are never blocked by a full-vault scan.
  let preparedIndex: { writeCount: number; idsByDay: Map<string, string[]> } | null = null;
  if (params.journalIndex && params.journalIndex.writeCount === notesWriteCount()) {
    preparedIndex = {
      writeCount: params.journalIndex.writeCount,
      idsByDay: params.journalIndex.idsByDay,
    };
  } else {
    const wcBefore = notesWriteCount();
    const liveScan = await db.notes.where('deleted').equals(0).toArray();
    if (!params.isStillActive()) return { created, updated, tombstoned, quotaStopped };
    if (notesWriteCount() === wcBefore) {
      const idsByDay = new Map<string, string[]>();
      for (const n of liveScan) {
        if (n.type !== 'journal') continue;
        const d = params.journalDayOf(n);
        if (!d) continue;
        let bucket = idsByDay.get(d);
        if (!bucket) { bucket = []; idsByDay.set(d, bucket); }
        bucket.push(n.id);
      }
      preparedIndex = { writeCount: wcBefore, idsByDay };
    }
  }

  let beforeTxWrites = notesWriteCount();
  let mutated = false;
  const ABORTED = Symbol('health-sync-aborted');

  try {
    await db.transaction('rw', db.notes, db.kv, async () => {
      if (!params.isStillActive()) throw ABORTED;
      beforeTxWrites = notesWriteCount();
      const idList = Object.values(params.derivedIds);
      const existingDerivedIds = await readDeletedHealthSyncIds();
      const anyOnDay = new Set<string>();
      const personalByDay = new Map<string, LocalNote[]>();
      let liveCount = 0;

      const indexLive = preparedIndex !== null && preparedIndex.writeCount === beforeTxWrites;
      if (indexLive && preparedIndex) {
        // Fast path: index-only live count + bulkGet of ONLY this chunk's journal
        // rows and derived IDs (zero non-journal note bodies read inside `rw`).
        liveCount = await db.notes.where('deleted').equals(0).count();
        const fetchSet = new Set<string>(idList);
        for (const day of params.days) {
          const ids = preparedIndex.idsByDay.get(day);
          if (ids) for (const id of ids) fetchSet.add(id);
        }
        const fetchIds = [...fetchSet];
        const fetched = fetchIds.length > 0 ? await db.notes.bulkGet(fetchIds) : [];
        const derivedSet = new Set(idList);
        for (const r of fetched) {
          if (!r) continue;
          if (derivedSet.has(r.id)) existingDerivedIds.add(r.id);
          if (r.deleted !== 0 || r.type !== 'journal') continue;
          const d = params.journalDayOf(r);
          if (!d) continue;
          anyOnDay.add(d);
          if (r.trashed === 0 && r.archived !== 1 && params.isPersonal(r)) {
            let bucket = personalByDay.get(d);
            if (!bucket) { bucket = []; personalByDay.set(d, bucket); }
            bucket.push(r);
          }
        }
      } else {
        // Fallback when an external write landed between the read-only scan and
        // the write lock: full atomic scan inside `rw`.
        const allLive = await db.notes.where('deleted').equals(0).toArray();
        const derivedRows = idList.length > 0 ? await db.notes.bulkGet(idList) : [];
        for (const r of derivedRows) if (r) existingDerivedIds.add(r.id);
        liveCount = allLive.length;
        const rebuiltIdsByDay = new Map<string, string[]>();
        for (const n of allLive) {
          if (n.type !== 'journal') continue;
          const d = params.journalDayOf(n);
          if (!d) continue;
          anyOnDay.add(d);
          let idBucket = rebuiltIdsByDay.get(d);
          if (!idBucket) { idBucket = []; rebuiltIdsByDay.set(d, idBucket); }
          idBucket.push(n.id);
          if (n.trashed === 0 && n.archived !== 1 && params.isPersonal(n)) {
            let bucket = personalByDay.get(d);
            if (!bucket) { bucket = []; personalByDay.set(d, bucket); }
            bucket.push(n);
          }
        }
        preparedIndex = { writeCount: beforeTxWrites, idsByDay: rebuiltIdsByDay };
      }

      const now = new Date().toISOString();
      const ledger: LedgerSlot = {};
      const tombstonedIds: string[] = [];

      for (const day of params.days) {
        if (!params.isStillActive()) throw ABORTED;
        const candidates = personalByDay.get(day) ?? [];
        const existing = candidates.length > 0 ? params.pickEntry(candidates, day) : undefined;
        const derivedId = params.derivedIds[day];
        const derivedIdExists = (derivedId ? existingDerivedIds.has(derivedId) : false) || existingDerivedIds.has(`day:${day}`);
        const canCreateMore = liveCount < params.maxLiveNotes;

        const decision = params.decide(day, {
          existing,
          anyJournalOnDay: anyOnDay.has(day),
          derivedIdExists,
          canCreateMore,
        });

        if (decision.kind === 'noop') continue;

        if (decision.kind === 'create') {
          if (liveCount >= params.maxLiveNotes) {
            quotaStopped = true;
            continue;
          }
          if (existingDerivedIds.has(decision.id) || existingDerivedIds.has(`day:${day}`)) continue;
          const note: LocalNote = {
            id: decision.id,
            title: decision.title,
            body: '',
            tags: [],
            createdAt: now,
            updatedAt: now,
            editedAt: decision.editedAt,
            dirty: 1,
            deleted: 0,
            trashed: 0,
            starred: 0,
            locked: 0,
            pinProtected: 0,
            type: 'journal',
            folderId: null,
            trackers: decision.trackers,
          };
          await db.notes.add(note);
          existingDerivedIds.add(note.id);
          anyOnDay.add(day);
          if (preparedIndex) {
            let idBucket = preparedIndex.idsByDay.get(day);
            if (!idBucket) { idBucket = []; preparedIndex.idsByDay.set(day, idBucket); }
            idBucket.push(note.id);
          }
          liveCount += 1;
          mutated = true;
          created.push({ day, id: note.id });
          continue;
        }

        if (decision.kind === 'update' && existing && existing.id === decision.id) {
          let writtenStamp = existing.updatedAt;
          const ok = await writePatch(
            existing,
            { trackers: decision.trackers },
            undefined,
            { edit: false, onWrite: (s) => { writtenStamp = s.updatedAt; } },
            ledger,
          );
          if (ok) {
            mutated = true;
            updated.push({ id: existing.id, trackers: decision.trackers, updatedAt: writtenStamp });
          }
          continue;
        }

        if (decision.kind === 'tombstone' && existing && existing.id === decision.id) {
          await db.notes.update(existing.id, {
            deleted: 1,
            trashed: 1,
            dirty: 1,
            trackers: decision.trackers,
            updatedAt: nextStamp(existing.updatedAt),
            editedAt: existing.editedAt ?? existing.updatedAt,
          });
          liveCount = Math.max(0, liveCount - 1);
          mutated = true;
          tombstonedIds.push(existing.id);
          if (preparedIndex) {
            const idBucket = preparedIndex.idsByDay.get(day);
            if (idBucket) {
              const next = idBucket.filter((id) => id !== existing.id);
              if (next.length > 0) preparedIndex.idsByDay.set(day, next);
              else preparedIndex.idsByDay.delete(day);
            }
          }
          tombstoned.push({ day, id: existing.id });
        }
      }

      if (tombstonedIds.length > 0) {
        await rememberDeletedHealthSyncIds(tombstonedIds);
      }
    });
  } catch (err) {
    if (err === ABORTED) {
      if (params.journalIndex) params.journalIndex.writeCount = -1;
      return { created: [], updated: [], tombstoned: [], quotaStopped: false };
    }
    throw err;
  }

  if (params.journalIndex) {
    const afterTxWrites = notesWriteCount();
    const expectedWrites = mutated ? beforeTxWrites + 1 : beforeTxWrites;
    if (preparedIndex && afterTxWrites === expectedWrites) {
      params.journalIndex.writeCount = afterTxWrites;
      params.journalIndex.idsByDay = preparedIndex.idsByDay;
    } else {
      params.journalIndex.writeCount = -1;
    }
  }

  return { created, updated, tombstoned, quotaStopped };
}
