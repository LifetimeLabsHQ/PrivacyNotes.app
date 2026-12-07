/**
 * The move of an account's files from one store to another
 * (docs/contrib/own-storage.md, 4.5 and PR 3; fig 6 and fig 13): a one-time
 * copy on one device. Each encrypted object goes over unchanged, under the
 * same name, and is checked by its size in a listing of the store it went
 * to. The move keeps no state of its own: each run lists both stores and
 * copies what the target lacks or holds at another size, so a restart, a lost
 * connection or a storage error resumes where it stopped. The switch is the
 * caller's, once a run ends with nothing left to copy.
 *
 * Imported by the setting's own chunk (OwnStorageTab.tsx) and, for the
 * retire, by the orphan sweep behind the literal flag (imageGC.ts); a release
 * build holds neither (decision 8).
 */
import { BlobError, type BlobBackend, type BlobEntry } from './blobStore';

/** One page of a listing, as the stores' own callers ask (imageGC.ts). */
const PAGE = 1000;
/** Objects copied at once. */
const AT_ONCE = 3;

export type MoveCounts = {
  /** Files in the store the move leaves, and their sealed size. */
  total: number;
  totalBytes: number;
  /** Files the target holds at the same size. */
  copied: number;
  copiedBytes: number;
  /** Files on their way now. */
  copying: number;
};

/** Why a run stopped short: the store it leaves, the store it goes to, no connection, or the caller. */
export type MoveStop = 'from' | 'to' | 'offline' | 'stopped';

export type MoveEnd = { done: true; counts: MoveCounts } | { done: false; why: MoveStop; counts: MoveCounts };

/** Every name and size of a store, or null when a page failed (never short: a failed page is not the end). */
export async function listAll(store: BlobBackend): Promise<BlobEntry[] | null> {
  const out: BlobEntry[] = [];
  for (let after: string | null = null; ; ) {
    const page = await store.list(after, PAGE);
    if (!page) return null;
    out.push(...page);
    if (page.length < PAGE) return out;
    after = page[page.length - 1]!.uuid;
  }
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * One run of the move: list both stores, copy each name the target lacks or
 * holds at another size, then list the target again and count only what it
 * holds at the same size. Done when every name of the store it leaves (as
 * listed at the start) is there; anything else stops with why. `only` keeps
 * the names a run moves (the retire leaves out what nothing names); the move
 * itself takes them all. `replace` off (the retire): a name the target lists
 * at any size is left as it is and counts as there, since the target is then
 * the store in use, whose copy is the one the notes have been reading; the
 * move replaces a copy at another size, which only a run cut short leaves.
 * The move back keeps it off too: our store never holds a cut-short copy, so
 * a name it lists is the good one, whatever size the storage lists. Either
 * way a file is written to the target only when the bytes read have the size
 * the store it leaves listed.
 */
export async function moveRun(
  from: BlobBackend,
  to: BlobBackend,
  onCounts: (c: MoveCounts) => void,
  stopped: () => boolean,
  opts: { only?: (e: BlobEntry) => boolean; replace?: boolean } = {},
): Promise<MoveEnd> {
  const { only = () => true, replace = true } = opts;
  const counts: MoveCounts = { total: 0, totalBytes: 0, copied: 0, copiedBytes: 0, copying: 0 };
  const end = (why: MoveStop): MoveEnd => ({ done: false, why: offline() ? 'offline' : why, counts: { ...counts, copying: 0 } });
  const source = (await listAll(from))?.filter(only);
  if (!source) return end('from');
  counts.total = source.length;
  counts.totalBytes = source.reduce((n, e) => n + e.size, 0);
  const there = await listAll(to);
  if (!there) return end('to');
  const held = new Map(there.map((e) => [e.uuid, e.size]));
  /** Whether a listing holds a name as this run wants it: at the same size, or with `replace` off at all. */
  const holds = (m: Map<string, number>, e: BlobEntry) => (replace ? m.get(e.uuid) === e.size : m.has(e.uuid));
  const todo = source.filter((e) => !holds(held, e));
  counts.copied = source.length - todo.length;
  counts.copiedBytes = source.filter((e) => holds(held, e)).reduce((n, e) => n + e.size, 0);
  onCounts({ ...counts });

  let failed: MoveStop | null = null;
  const queue = [...todo];
  const worker = async () => {
    for (let e = queue.shift(); e && !failed; e = queue.shift()) {
      if (stopped()) {
        failed = 'stopped';
        return;
      }
      counts.copying++;
      onCounts({ ...counts });
      // The store a failure names: the one it leaves until the file is read, then the one it goes to.
      let side: MoveStop = 'from';
      try {
        const blob = await from.get(e.uuid);
        // Gone from the store it leaves since the listing (deleted for good): nothing to move.
        if (blob) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          // Bytes other than the store being left listed (a cut-short read, a listing without a size) never
          // reach the target, held or not: the run stops on that store, and the target keeps what it had.
          if (bytes.length !== e.size) throw new Error('not as listed');
          side = 'to';
          // A copy at another size, from a run cut short, goes first: the
          // store being left still holds the whole object. Never the
          // adapter's overwrite, which is for an object of the same size
          // only (7.2) and has its own two callers.
          if (held.has(e.uuid)) {
            const r = await to.remove([e.uuid]);
            if (r.failed.length > 0) throw new Error('not removed');
          }
          try {
            await to.put(e.uuid, bytes);
          } catch (err) {
            // Taken since the listing (another run, a device uploading it): the check below decides.
            if (!(err instanceof BlobError && err.kind === 'exists')) throw err;
          }
          // Counted as it lands, so the numbers move; the check below counts again.
          counts.copied++;
          counts.copiedBytes += e.size;
        }
      } catch {
        failed ??= side;
      } finally {
        counts.copying--;
        onCounts({ ...counts });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, worker));
  if (failed) return end(failed);

  // The check: what the target lists now, at the size the store it leaves listed.
  const after = await listAll(to);
  if (!after) return end('to');
  const now = new Map(after.map((e) => [e.uuid, e.size]));
  const missing = source.filter((e) => !holds(now, e));
  counts.copied = source.length - missing.length;
  counts.copiedBytes = source.filter((e) => holds(now, e)).reduce((n, e) => n + e.size, 0);
  counts.copying = 0;
  onCounts({ ...counts });
  if (missing.length > 0) {
    // Gone from the store it leaves meanwhile is no loss: listed again, it is not there to move.
    const still = await listAll(from);
    if (!still) return end('from');
    const left = new Set(still.map((e) => e.uuid));
    if (missing.some((e) => left.has(e.uuid))) return end('to');
  }
  return { done: true, counts };
}

/** Names removed from a store per request. */
const REMOVE_AT_ONCE = 100;

/**
 * The removal half of a retire (4.5), a week after the switch, once the copy
 * runs are done (imageGC.ts): each name of the store left behind that the
 * store in use lists at the same size goes from the store left behind only,
 * and so does each name of `unnamed` (nothing names it, by the reconcile's own
 * checks) the store in use does not hold. Never a pending_blob_gc row: such a
 * row names an object in the store in use. `same` (the record on our server
 * still the version the week was counted from) and `stop` are asked right
 * before each batch. Answers how many went, or null when a listing failed or
 * it stopped.
 */
export async function removeHeld(
  behind: BlobBackend,
  inUse: BlobBackend,
  unnamed: ReadonlySet<string>,
  stop: () => boolean,
  same: () => Promise<boolean>,
): Promise<number | null> {
  const [inBehind, there] = await Promise.all([listAll(behind), listAll(inUse)]);
  if (!inBehind || !there || stop()) return null;
  const held = new Map(there.map((e) => [e.uuid, e.size]));
  const go = inBehind.filter((e) => held.get(e.uuid) === e.size || (unnamed.has(e.uuid) && !held.has(e.uuid))).map((e) => e.uuid);
  if (go.length === 0) return 0;
  let removed = 0;
  for (let i = 0; i < go.length; i += REMOVE_AT_ONCE) {
    if (stop() || !(await same()) || stop()) return null;
    const r = await behind.remove(go.slice(i, i + REMOVE_AT_ONCE));
    removed += r.removed.length;
  }
  return removed;
}

/** One of O1's checks: what the move back brings, against what the plan holds. */
export type Fit = { used: number; limit: number; fits: boolean };

/**
 * The three fits of O1 (docs/contrib/own-storage.md, decided 2026-11-23), the
 * way our storage counts (`blob_room`): every file after the move back (the
 * person's and ours, a name counted once) with the uploads still waiting on
 * this device under the plan's files cap; those and the notes under the
 * plan's total; and the largest file under the most one file may be.
 */
export function fitsBack(
  theirs: readonly BlobEntry[],
  ours: readonly BlobEntry[],
  waiting: number,
  plan: { notesBytes: number; historyBytes?: number; maxFileBytes: number; maxImageBytes: number; maxTotalBytes: number },
): { files: Fit; all: Fit; largest: Fit; history?: Fit; fits: boolean } {
  const sizes = new Map<string, number>();
  for (const e of ours) sizes.set(e.uuid, e.size);
  for (const e of theirs) sizes.set(e.uuid, e.size);
  const fileBytes = [...sizes.values()].reduce((n, b) => n + b, 0) + waiting;
  const largestBytes = theirs.reduce((m, e) => Math.max(m, e.size), 0);
  const files = { used: fileBytes, limit: plan.maxImageBytes, fits: fileBytes <= plan.maxImageBytes };
  const all = { used: fileBytes + plan.notesBytes, limit: plan.maxTotalBytes, fits: fileBytes + plan.notesBytes <= plan.maxTotalBytes };
  const largest = { used: largestBytes, limit: plan.maxFileBytes, fits: largestBytes <= plan.maxFileBytes };
  if (plan.historyBytes !== undefined) {
    const history: Fit = { used: plan.historyBytes, limit: plan.maxTotalBytes, fits: plan.historyBytes <= plan.maxTotalBytes };
    return { files, all, largest, history, fits: files.fits && all.fits && largest.fits && history.fits };
  }
  return { files, all, largest, fits: files.fits && all.fits && largest.fits };
}

/**
 * O3's emptying (PR 3): every name of the account's own folder goes, after
 * `delete-account` answered (the caller's order), never the whole bucket: the
 * backend only ever names objects under the account. Answers how many went,
 * or null when the listing failed.
 */
export async function emptyRun(store: BlobBackend): Promise<number | null> {
  const names = await listAll(store);
  if (!names) return null;
  let removed = 0;
  for (let i = 0; i < names.length; i += REMOVE_AT_ONCE) {
    const r = await store.remove(names.slice(i, i + REMOVE_AT_ONCE).map((e) => e.uuid));
    removed += r.removed.length;
  }
  return removed;
}
