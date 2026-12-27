import Dexie from 'dexie';
import { db, type LocalNote } from './db';
import { countWords } from './wordCountUtils';
import { addDays, toLocalIso } from './localDate';
import { isVaultItemType } from './vaultExpiry';

/**
 * The day ledger: words, edits and creates per local day, edits per hour. Only
 * notesRepo createNote and updateNote record (imports, sync pulls and merges
 * never count). Local, never synced; counts only, sealed at rest but the day.
 */
export interface LedgerRow {
  /** Local calendar day, `YYYY-MM-DD`. */
  date: string;
  /** Net words added that day; negative when more were removed. */
  words: number;
  edits: number;
  creates: number;
  /** Edits per hour of the local clock, index 0 to 23. */
  hours: number[];
  /** True on a row the backfill estimated from a note's stamps, not one counted at the keyboard. */
  estimated?: boolean;
}

/** One write, as the repo saw it. Bodies are the plaintext at the call site. */
export type LedgerWrite = { wroteText?: boolean } & (
  | { kind: 'create'; body: string }
  | { kind: 'edit'; prevBody: string; nextBody: string }
);

const writingListeners = new Set<(day: string, wroteText: boolean) => void>();

/** Before explicit text tracking, only counted ledger rows can attest to a local write.
 *  Estimates can come from bulk imports. The ledger itself stays on this device. */
export function watchWritingDays(since: string | undefined, save: (since: string, dates: string[]) => false | void): () => void {
  const today = toLocalIso(new Date());
  let started = !!since;
  let lastWritten: string | undefined;
  const record = (day: string, wroteText: boolean) => {
    if (day === lastWritten || (started && !wroteText)) return;
    // Mark the boundary even for a blank draft, so reopening cannot count it as historical writing.
    if (save(since ?? today, wroteText ? [day] : []) === false) return;
    started = true;
    if (wroteText) lastWritten = day;
  };
  writingListeners.add(record);
  const through = since && since <= today ? addDays(since, -1) : today;
  void readLedger('0001-01-01', through).then((rows) => {
    if (!writingListeners.has(record)) return;
    const dates = rows.filter((r) => !r.estimated && r.edits > 0).map((r) => r.date);
    if (dates.length && save(since ?? today, dates) !== false) started = true;
  }).catch(() => { /* A later open can recover the device's history. */ });
  return () => { writingListeners.delete(record); };
}

// Writes run one after another, so a read-modify-write never loses a count,
// and readers wait for the queue so they see every write already recorded.
let tail: Promise<void> = Promise.resolve();

async function apply(write: LedgerWrite, at: Date): Promise<void> {
  const words =
    write.kind === 'create'
      ? countWords(write.body)
      : write.prevBody === write.nextBody
        ? 0
        : countWords(write.nextBody) - countWords(write.prevBody);
  const date = toLocalIso(at);
  // Outside any transaction the caller may be inside: that one does not
  // cover this table.
  await Dexie.ignoreTransaction(() =>
    db.transaction('rw', db.dayLedger, async () => {
      const row: LedgerRow = (await db.dayLedger.get(date)) ?? {
        date,
        words: 0,
        edits: 0,
        creates: 0,
        hours: Array.from({ length: 24 }, () => 0),
      };
      // A day the backfill estimated is counted from its first real write.
      delete row.estimated;
      row.words += words;
      row.edits += 1;
      if (write.kind === 'create') row.creates += 1;
      row.hours[at.getHours()] = (row.hours[at.getHours()] ?? 0) + 1;
      await db.dayLedger.put(row);
    }),
  );
}

/**
 * Count one write. Never throws and never makes the caller wait: the note is
 * already stored, and a lost count is better than a failed or slower save.
 */
export function recordLedgerWrite(write: LedgerWrite, at: Date = new Date()): void {
  try {
    tail = tail.then(() => apply(write, at)).catch(() => {});
    for (const record of writingListeners) record(toLocalIso(at), write.wroteText === true);
  } catch {
    /* counting is best-effort */
  }
}

/** The rows from `from` to `to`, both local ISO days, inclusive, oldest first. */
export async function readLedger(from: string, to: string): Promise<LedgerRow[]> {
  await tail;
  return db.dayLedger.where('date').between(from, to, true, true).toArray();
}

/** The first day the ledger holds, estimated or counted, or null when empty. */
export async function firstLedgerDay(): Promise<string | null> {
  await tail;
  const first = await db.dayLedger.orderBy('date').first();
  return first?.date ?? null;
}

/** The first day this device counted at the keyboard, or null before the
 *  first counted write: the day an estimated row is never it. */
export async function firstCountedDay(): Promise<string | null> {
  await tail;
  const first = await db.dayLedger.orderBy('date').filter((r) => !r.estimated).first();
  return first?.date ?? null;
}

/**
 * The one-time estimate of the days before counting started, from each note's
 * stamps: its words on the creation day, one edit on the last-changed day. Runs
 * only while the ledger is empty; the rows are marked estimated.
 */
export async function backfillLedger(
  notes: ReadonlyArray<{
    body: string;
    createdAt: string;
    updatedAt: string;
    deleted: number;
    pinProtected?: number;
    type?: LocalNote['type'];
  }>,
): Promise<boolean> {
  await tail;
  if ((await db.dayLedger.count()) > 0) return false;
  const rows = new Map<string, LedgerRow>();
  const row = (date: string) => {
    const hit = rows.get(date);
    if (hit) return hit;
    const fresh: LedgerRow = { date, words: 0, edits: 0, creates: 0, hours: Array.from({ length: 24 }, () => 0), estimated: true };
    rows.set(date, fresh);
    return fresh;
  };
  for (const n of notes) {
    if (n.deleted === 1 || n.pinProtected === 1 || (n.type !== undefined && isVaultItemType(n.type))) continue;
    const created = new Date(n.createdAt);
    const updated = new Date(n.updatedAt);
    if (Number.isNaN(created.getTime())) continue;
    const c = row(toLocalIso(created));
    c.words += countWords(n.body);
    c.creates += 1;
    c.edits += 1;
    c.hours[created.getHours()] = (c.hours[created.getHours()] ?? 0) + 1;
    if (!Number.isNaN(updated.getTime()) && toLocalIso(updated) !== toLocalIso(created)) {
      const u = row(toLocalIso(updated));
      u.edits += 1;
      u.hours[updated.getHours()] = (u.hours[updated.getHours()] ?? 0) + 1;
    }
  }
  if (rows.size === 0) return false;
  await db.dayLedger.bulkPut([...rows.values()]);
  return true;
}
