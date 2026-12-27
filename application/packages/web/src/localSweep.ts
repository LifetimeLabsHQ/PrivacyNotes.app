// A stale tab or rollback can write plaintext after any pass, so every
// session scans again. Sealing must preserve sync timestamps and nonces
// to avoid another upload.
// A re-lock can unmount the UI while the key is still available. The sweep
// lives outside React and stops between pages if sign-out clears the key.

// Transactional, idempotent writes let tabs run safely without Web Locks.
// Retry once for a dropped iOS connection, then wait for the next session
// so a persistent failure cannot start a retry loop.

// Mark copies of PIN-protected notes even when their bodies cannot open.
// With a PIN set, a missing note leaves its protection unknown, so its
// copies also require the PIN.

import { db, openRawDb } from './db';
import { isSealedRow, LocalSealKeyMissing, noteInstalledSchema, onStaleSealRead, resealPending, resealRow, sealedTableNames, sealPending, sealRow, type RawRow } from './localSeal';
import { localDataKeyCopy } from './localKey';
import { currentKeyEpoch } from './keyRing';
import { resealStashSlots } from './flushStash';
import { resealSealedSettings } from './settingsSeal';
import { PUBKEY_OWNER_KEY } from './authStorage';
import { isDemoMode } from './demo';
import { logAuthEvent } from './authDiag';
import { hasPin } from './pin';
import { nextTask } from './nextTask';

const PAGE_ROWS = 200;
const PAGE_BYTES = 2_000_000;

let running = false;
let rawDb: ReturnType<typeof openRawDb> | null = null;

function raw(): ReturnType<typeof openRawDb> {
  rawDb ??= openRawDb();
  return rawDb;
}

function keyGone(): boolean {
  const copy = localDataKeyCopy();
  if (!copy) return true;
  copy.fill(0);
  return false;
}

type SweepRow = RawRow & {
  id: string;
  noteId?: string;
  title?: string;
  body?: string;
  pinProtected?: number | boolean;
};

/** The note a raw copy row belongs to, when the row has no PIN mark yet. */
function unmarkedNoteId(name: 'notes' | 'replacedCopies', row: SweepRow): string | null {
  return name === 'replacedCopies' && row.pinProtected !== true && row.noteId ? row.noteId : null;
}

/** A raw copy row whose note requires the PIN, or whose note row is
 *  gone while the account has a PIN, without the mark. */
function owesPinMark(name: 'notes' | 'replacedCopies', row: SweepRow, pinned: ReadonlySet<string>, gone: ReadonlySet<string>): boolean {
  const noteId = unmarkedNoteId(name, row);
  return noteId !== null && (pinned.has(noteId) || gone.has(noteId));
}

/** The ids among the copies' notes that have no row in the notes table: a
 *  lookup by key, no row read. Empty unless the account has a PIN. A local
 *  tombstone (`deleted: 1`) is a row, and the notes pass reads its PIN flag, so a
 *  copy of it is judged by `pinned` instead; the Trash calls both gone. */
async function goneNoteIds(name: 'notes' | 'replacedCopies', rows: readonly (SweepRow | undefined)[], pinned: ReadonlySet<string>, pinSet: boolean): Promise<Set<string>> {
  if (!pinSet) return new Set();
  const ids = new Set<string>();
  for (const row of rows) {
    const noteId = row ? unmarkedNoteId(name, row) : null;
    if (noteId !== null && !pinned.has(noteId)) ids.add(noteId);
  }
  if (ids.size === 0) return ids;
  for (const id of (await raw().notes.where(':id').anyOf([...ids]).primaryKeys()) as string[]) ids.delete(id);
  return ids;
}

/** `pinned` collects the ids of the notes behind the PIN on the notes pass,
 *  and the copies pass marks their copies from it; with `pinSet`, it also
 *  marks the copies whose note row is gone. */
async function sweepRows(name: 'notes' | 'replacedCopies', pinned: Set<string>, pinSet = false): Promise<void> {
  const table = raw().table<SweepRow, string, RawRow>(name);
  let last: string | null = null;
  let pages = 0;
  for (;;) {
    if (keyGone()) throw new Error('key cleared mid-sweep');
    const page: SweepRow[] = await (last === null
      ? table.orderBy(':id').limit(PAGE_ROWS).toArray()
      : table.where(':id').above(last).limit(PAGE_ROWS).toArray());
    if (page.length === 0) return;
    last = page[page.length - 1]!.id;
    pages++;
    // Byte-capped chunks: 200 unbounded rows could be 100+ MB of
    // synchronous crypto inside one transaction.
    // `recheck`: the chunk holds a copy of a gone note.
    let chunk = { ids: [] as string[], recheck: false };
    let bytes = 0;
    const chunks: (typeof chunk)[] = [];
    if (name === 'notes') for (const row of page) if (row.pinProtected === 1) pinned.add(row.id);
    const gonePage = await goneNoteIds(name, page, pinned, pinSet);
    for (const row of page) {
      if (!sealPending(name, row) && !owesPinMark(name, row, pinned, gonePage)) continue;
      const goneCopy = gonePage.has(unmarkedNoteId(name, row) ?? '');
      chunk.ids.push(row.id);
      chunk.recheck ||= goneCopy;
      bytes += isSealedRow(row) ? sealedBytes(row) : (row.body?.length ?? 0) + (row.title?.length ?? 0);
      if (chunk.ids.length >= PAGE_ROWS || bytes >= PAGE_BYTES) {
        chunks.push(chunk);
        chunk = { ids: [], recheck: false };
        bytes = 0;
      }
    }
    if (chunk.ids.length) chunks.push(chunk);
    for (const { ids, recheck } of chunks) {
      if (keyGone()) throw new Error('key cleared mid-sweep');
      // Only a chunk with a copy of a gone note also holds the notes table,
      // so the note row is looked up again inside the same write.
      const scope = recheck ? [table, raw().notes] : [table];
      await raw().transaction('rw', scope, async () => {
        // The gate from this connection: an older bundle may have added the
        // type index back since the app's connection last opened.
        noteInstalledSchema(raw().core.schema);
        // Re-read inside the transaction: an autosave or a pull can
        // land between the page read and this write; the fresh row
        // wins and an already-sealed row is skipped.
        const fresh = await table.bulkGet(ids);
        const gone = recheck ? await goneNoteIds(name, fresh, pinned, pinSet) : new Set<string>();
        const updates: RawRow[] = [];
        for (const found of fresh) {
          if (!found) continue;
          const mark = owesPinMark(name, found, pinned, gone);
          // The mark sits beside the blob: it goes on without opening it.
          const row = mark ? { ...found, pinProtected: true } : found;
          if (!sealPending(name, row)) {
            if (mark) updates.push(row);
            continue;
          }
          if (!isSealedRow(row)) {
            updates.push(sealRow(name, row));
            continue;
          }
          // Moving a late field opens the blob: a row that does not open
          // stays as it is, with the PIN mark when it owes one, and the
          // pass goes on.
          try {
            updates.push(sealRow(name, row));
          } catch (err) {
            if (err instanceof LocalSealKeyMissing) throw err;
            logAuthEvent('seal:move-skipped', { message: name });
            if (mark) updates.push(row);
          }
        }
        if (updates.length) await table.bulkPut(updates);
      });
    }
    // Pace large-vault read-only rescans so background verification stays invisible to user input.
    if (chunks.length === 0 && page.length === PAGE_ROWS && pages >= 5) {
      await nextTask();
    }
  }
}

async function sweepDayLedger(): Promise<void> {
  if (keyGone()) throw new Error('key cleared mid-sweep');
  // A small table (one row per day of writing): read and seal it in one
  // transaction, so a count written meanwhile lands before or after, never
  // under a stale copy.
  await raw().transaction('rw', raw().dayLedger, async () => {
    const rows = (await raw().dayLedger.toArray()) as unknown as Record<string, unknown>[];
    const updates = rows.filter((r) => !isSealedRow(r)).map((r) => sealRow('dayLedger', r as never));
    if (updates.length) await raw().dayLedger.bulkPut(updates as never);
  });
}

async function sweepDocCache(): Promise<void> {
  // Derived data, max 12 rows: deleting the unsealed backlog is free
  // and a converted stale row would be worthless.
  await raw().editorDocCache.filter((r) => !isSealedRow(r)).delete();
  // The text read out of files: derived too, read again from the file.
  await raw().attachmentTextCache.filter((r) => !isSealedRow(r)).delete();
}

async function sweepBlobTable(table: 'imageCache' | 'attachmentCache'): Promise<void> {
  const ids = (await raw()[table].toCollection().primaryKeys()) as string[];
  for (const id of ids) {
    if (keyGone()) throw new Error('key cleared mid-sweep');
    await raw().transaction('rw', raw()[table], async () => {
      const row = await raw()[table].get(id);
      if (!row || isSealedRow(row)) return;
      await raw()[table].put(sealRow(table, row as never) as never);
    });
  }
}

/** Bytes of sealed payload a row holds, for the per-transaction cap. */
function sealedBytes(row: Record<string, unknown>): number {
  const ct = (row.sealed as { ct?: unknown } | undefined)?.ct;
  return typeof ct === 'string' ? ct.length : ct instanceof Uint8Array ? ct.length : 0;
}

/** The blob tables: one row per read because a row can be
 *  tens of MB and IndexedDB cannot read its marker without its bytes. */
const ONE_ROW_TABLES = new Set(['imageCache', 'attachmentCache']);
/** The account and epoch a re-seal last finished at: `{ account, epoch }`. */
const RESEALED_EPOCH_KEY = 'atRestResealedEpoch';

/**
 * Seal again, under the current local key, every row a key of an earlier
 * epoch sealed. Pages over the primary keys read the markers (no crypto) to
 * find those rows; a blob table is read one row at a time. The rows are then
 * sealed in chunks capped like the notes pass (200 rows or about 2 MB), each read
 * again inside its own transaction, so an edit or a pull in between wins. A
 * row that does not open is left as it is, with a breadcrumb, and the sweep
 * goes on: no key will ever open it, so it does not hold the sweep either.
 */
async function resealOlderEpochs(): Promise<void> {
  const db0 = raw();
  for (const table of db0.tables) {
    if (!sealedTableNames().includes(table.name)) continue;
    const ids = await table.toCollection().primaryKeys();
    const pageRows = ONE_ROW_TABLES.has(table.name) ? 1 : PAGE_ROWS;
    for (let i = 0; i < ids.length; i += pageRows) {
      if (keyGone()) throw new Error('key cleared mid-sweep');
      const page = (await table.bulkGet(ids.slice(i, i + pageRows))) as (Record<string, unknown> | undefined)[];
      const chunks: unknown[][] = [];
      let chunk: unknown[] = [];
      let bytes = 0;
      page.forEach((row, j) => {
        if (!row || !resealPending(table.name, row as never)) return;
        chunk.push(ids[i + j]);
        bytes += sealedBytes(row);
        if (chunk.length >= PAGE_ROWS || bytes >= PAGE_BYTES) {
          chunks.push(chunk);
          chunk = [];
          bytes = 0;
        }
      });
      page.length = 0;
      if (chunk.length) chunks.push(chunk);
      for (const keys of chunks) {
        if (keyGone()) throw new Error('key cleared mid-sweep');
        await db0.transaction('rw', table, async () => {
          noteInstalledSchema(db0.core.schema);
          const rows = await table.bulkGet(keys);
          const updates: unknown[] = [];
          for (const row of rows) {
            if (!row) continue;
            try {
              const next = resealRow(table.name, row as never);
              if (next) updates.push(next);
            } catch (err) {
              if (err instanceof LocalSealKeyMissing) throw err;
              logAuthEvent('seal:reseal-skipped', { message: table.name });
            }
          }
          if (updates.length) await table.bulkPut(updates);
        });
      }
    }
  }
  resealStashSlots();
  resealSealedSettings();
  const { resealBridgeStore } = await import('./bridge/bridgeStore');
  await resealBridgeStore();
}

async function sweepOnce(): Promise<void> {
  const pinned = new Set<string>();
  // The copies pass runs even when a notes page fails: the PIN marks come
  // from the pages read, and a notes failure that recurs every session must
  // not hold them back. The failure still ends the pass after it.
  let notesFailure: unknown = null;
  try {
    await sweepRows('notes', pinned);
  } catch (err) {
    notesFailure = err;
  }
  // Read once per pass from the local PIN cache: no decrypt.
  await sweepRows('replacedCopies', pinned, hasPin());
  if (notesFailure !== null) throw notesFailure;
  await sweepDocCache();
  await sweepBlobTable('imageCache');
  await sweepBlobTable('attachmentCache');
  await sweepDayLedger();
  // An account that never changed its phrase has nothing of an earlier
  // epoch, and this step reads nothing for it. After a re-seal finished at
  // this epoch, only a read that met an earlier key asks for another one:
  // every write since seals under the current key.
  const epoch = currentKeyEpoch();
  if (epoch > 1) {
    let account: string | null = null;
    try {
      account = localStorage.getItem(PUBKEY_OWNER_KEY);
    } catch {
      /* no owner known: the step runs */
    }
    const record = JSON.stringify({ account, epoch });
    const asked = lazyAsked;
    lazyAsked = false;
    if (asked || account === null || (await db.kv.get(RESEALED_EPOCH_KEY))?.value !== record) {
      try {
        await resealOlderEpochs();
      } catch (err) {
        // The retry of runAtRestSweep must still see the request.
        lazyAsked ||= asked;
        throw err;
      }
      if (account !== null) await db.kv.put({ key: RESEALED_EPOCH_KEY, value: record });
    }
  }
  // Telemetry only - nothing keys off this. The rescan next session is
  // what makes reappearing plaintext self-healing.
  await db.kv.put({ key: 'atRestSweepCleanAt', value: new Date().toISOString() });
}

// Lazy on read: a read that needed a ring key asks for a pass, at most one a
// minute, never from the sweep's own reads.
const LAZY_DELAY_MS = 3000;
const LAZY_GAP_MS = 60_000;
let lazyAt = 0;
let lazyTimer: ReturnType<typeof setTimeout> | null = null;
/** A read met an earlier key since the last sweep began. */
let lazyAsked = false;
onStaleSealRead(() => {
  if (running) return;
  lazyAsked = true;
  if (lazyTimer !== null || Date.now() - lazyAt < LAZY_GAP_MS) return;
  lazyTimer = setTimeout(() => {
    lazyTimer = null;
    lazyAt = Date.now();
    void runAtRestSweep();
  }, LAZY_DELAY_MS);
});

/**
 * Run one sweep pass. Idempotent and re-entrant-safe; the UI calls it
 * on an idle delay after mount and never needs to await it.
 */
export async function runAtRestSweep(): Promise<void> {
  if (running || isDemoMode() || keyGone()) return;
  running = true;
  try {
    const doPass = async () => {
      try {
        await sweepOnce();
      } catch (err) {
        // One reopen absorbs a severed IndexedDB connection (the iOS
        // background-kill class); any second failure ends the pass.
        try {
          rawDb?.close();
        } catch {
          /* already closed */
        }
        rawDb = null;
        try {
          await sweepOnce();
        } catch (err2) {
          logAuthEvent('seal:sweep-stopped', {
            message: (err2 as Error | null)?.message ?? String(err),
          });
        }
      }
    };
    if (typeof navigator !== 'undefined' && 'locks' in navigator) {
      await navigator.locks.request('pn-at-rest-sweep', { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        await doPass();
      });
    } else {
      await doPass();
    }
  } finally {
    running = false;
  }
}
