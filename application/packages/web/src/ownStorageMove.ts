// Listing both stores on each run lets a move resume without a saved cursor.
import { copyParts, fileReader, verifyFile, moveMode } from './ownStorageMoveFiles';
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

export type MoveEnd = { done: true; counts: MoveCounts } | { done: false; why: MoveStop; code?: string; counts: MoveCounts };

/** Short, safe storage status/code for the paused screen (never a host, path or internal message). */
const SAFE_CODE = /^(HTTP \d{3}|[A-Za-z0-9._-]{2,64})$/;
export const storageCodeOf = (err: unknown): string | undefined =>
  err instanceof BlobError && SAFE_CODE.test(err.message) ? err.message : undefined;

/** Every name and size of a store, or null when a page failed (never short: a failed page is not the end). */
export async function listAll(store: BlobBackend, stopped?: () => boolean): Promise<BlobEntry[] | null> {
  const out: BlobEntry[] = [];
  for (let after: string | null = null; ; ) {
    if (stopped?.()) return null;
    const page = await store.list(after, PAGE);
    if (!page || stopped?.()) return null;
    out.push(...page);
    if (page.length < PAGE) return out;
    after = page[page.length - 1]!.uuid;
  }
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export function moveFailureFor(counts: MoveCounts) {
  return (why: MoveStop, code?: string) => ({
    done: false,
    why: why === 'stopped' ? 'stopped' : offline() ? 'offline' : why,
    ...(code ? { code } : {}),
    counts: { ...counts, copying: 0 },
  } as const);
}

// Retirement preserves the active store's copy. Move Back can also trust
// a managed copy because interrupted uploads leave no partial file there.
export async function moveRun(
  from: BlobBackend,
  to: BlobBackend,
  onCounts: (c: MoveCounts) => void,
  stopped: () => boolean,
  opts: { only?: (e: BlobEntry) => boolean; replace?: boolean; sessionEnded?: () => boolean } = {},
): Promise<MoveEnd> {
  const { only = () => true, replace = true } = opts;
  const counts: MoveCounts = { total: 0, totalBytes: 0, copied: 0, copiedBytes: 0, copying: 0 };
  const end = moveFailureFor(counts);
  const source = (await listAll(from, stopped))?.filter(only);
  if (!source) return end(stopped() ? 'stopped' : 'from');
  counts.total = source.length;
  counts.totalBytes = source.reduce((n, e) => n + e.size, 0);
  const there = await listAll(to, stopped);
  if (!there) return end(stopped() ? 'stopped' : 'to');
  const held = new Map(there.map((e) => [e.uuid, e.size]));
  /** Whether a listing holds a name as this run wants it: at the same size, or with `replace` off at all. */
  const holds = (m: Map<string, number>, e: BlobEntry) => (replace ? m.get(e.uuid) === e.size : m.has(e.uuid));
  const todo = source.filter((e) => !holds(held, e));
  counts.copied = source.length - todo.length;
  counts.copiedBytes = source.filter((e) => holds(held, e)).reduce((n, e) => n + e.size, 0);
  onCounts({ ...counts });

  let failed: MoveStop | null = null;
  let failedCode: string | undefined;
  const queue = [...todo];
  const verified = new Set<string>();
  const beforeSend = () => { if (stopped()) throw new DOMException('Stopped', 'AbortError'); };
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
        const reader = fileReader(from, e);
        const mode = await moveMode(reader, to, e);
        if (stopped()) { failed = 'stopped'; return; }
        if (e.size > mode.limit) throw new BlobError('too_large', 'too_large');
        const bytes = mode.parts ? null : await reader.single();
        // Gone from the store it leaves since the listing (deleted for good): nothing to move.
        if (mode.parts || bytes) {
          if (to.moveFormat1Only && await reader.trailer()) { failed = 'to'; return; }
          if (!bytes && held.has(e.uuid) && !(await verifyFile(reader, null, e, stopped))) throw new Error('incomplete source');
          if (stopped()) {
            failed = 'stopped';
            return;
          }
          side = 'to';
          // A copy at another size, from a run cut short, goes first: the
          // store being left still holds the whole object. Never the
          // adapter's overwrite, which is for an object of the same size
          // only (7.2) and has its own two callers.
          if (held.has(e.uuid)) {
            const r = await to.remove([e.uuid], beforeSend);
            if (r.failed.length > 0) throw new Error('not removed');
          }
          try {
            if (stopped()) { failed = 'stopped'; return; }
            if (bytes) await to.put(e.uuid, bytes, beforeSend);
            else await copyParts(reader, to, e, stopped, opts.sessionEnded ?? stopped, mode.davTrailer);
          } catch (err) {
            // Taken since the listing (another run, a device uploading it): the check below decides.
            if (!(err instanceof BlobError && err.kind === 'exists')) throw err;
          }
          // Read back before releasing this file's staged response. A retry
          // still verifies a copy it found in the initial listing.
          if (!(await verifyFile(reader, to, e, stopped))) throw new Error('incomplete copy');
          verified.add(e.uuid);
          counts.copied++;
          counts.copiedBytes += e.size;
        }
      } catch (err) {
        if (!failed) {
          failed = stopped() ? 'stopped' : side;
          failedCode = storageCodeOf(err);
        }
      } finally {
        counts.copying--;
        onCounts({ ...counts });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, worker));
  if (failed) return end(failed, failedCode);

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
  // An earlier run can have stopped after the put but before verification.
  // Preserve the managed copy even if its size differs (ownStorageMove.test.ts).
  for (const file of source) {
    const size = now.get(file.uuid);
    if (size === undefined || (size === file.size && verified.has(file.uuid))) continue;
    if (!replace && size !== file.size) {
      const managed = { ...file, size };
      if (!(await verifyFile(fileReader(to, managed), null, managed, stopped))) return end(stopped() ? 'stopped' : 'to');
      continue;
    }
    if (!(await verifyFile(fileReader(from, file), to, file, stopped))) return end(stopped() ? 'stopped' : 'to');
  }
  if (stopped()) return end('stopped');
  return { done: true, counts };
}

/** Names removed from a store per request. */
const REMOVE_AT_ONCE = 100;

// Delete directly from the old store. A pending_blob_gc entry would
// delete the copy in the active store instead.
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
  const go = inBehind.filter((e) => held.get(e.uuid) === e.size || (unnamed.has(e.uuid) && !held.has(e.uuid)));
  if (go.length === 0) return 0;
  let removed = 0;
  for (let i = 0; i < go.length; i += REMOVE_AT_ONCE) {
    if (stop()) return null;
    const batch = go.slice(i, i + REMOVE_AT_ONCE);
    for (const file of batch) {
      if (held.has(file.uuid) && !(await verifyFile(fileReader(behind, file), inUse, file, stop))) return null;
    }
    if (stop() || !(await same()) || stop()) return null;
    try {
      const r = await behind.remove(batch.map(e => e.uuid), () => {
        if (stop()) throw new DOMException('Stopped', 'AbortError');
      });
      if (stop()) return null;
      removed += r.removed.length;
    } catch (err) {
      if (stop()) return null;
      throw err;
    }
  }
  return removed;
}

/** One of O1's checks: what the move back brings, against what the plan holds. */
export type Fit = { used: number; limit: number; fits: boolean };

// A file in both stores consumes only its managed size on return.
export function fitsBack(
  theirs: readonly BlobEntry[],
  ours: readonly BlobEntry[],
  waiting: number,
  plan: { notesBytes: number; historyBytes?: number; maxFileBytes: number; transfer?: Fit; maxImageBytes: number; maxTotalBytes: number },
): { files: Fit; all: Fit; largest: Fit; history?: Fit; fits: boolean } {
  const sizes = new Map<string, number>();
  for (const e of ours) sizes.set(e.uuid, e.size);
  let largestBytes = 0;
  for (const e of theirs) {
    if (sizes.has(e.uuid)) continue;
    sizes.set(e.uuid, e.size);
    largestBytes = Math.max(largestBytes, e.size);
  }
  const fileBytes = [...sizes.values()].reduce((n, b) => n + b, 0) + waiting;
  const files = { used: fileBytes, limit: plan.maxImageBytes, fits: fileBytes <= plan.maxImageBytes };
  const all = { used: fileBytes + plan.notesBytes, limit: plan.maxTotalBytes, fits: fileBytes + plan.notesBytes <= plan.maxTotalBytes };
  const largest = plan.transfer ?? { used: largestBytes, limit: plan.maxFileBytes, fits: largestBytes <= plan.maxFileBytes };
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
export async function emptyRun(store: BlobBackend, stopped?: () => boolean): Promise<number | null> {
  const names = store.listForEmpty ? await store.listForEmpty() : await listAll(store, stopped);
  if (!names) return null;
  let removed = 0;
  // The adapters issue one DELETE per name, resolving the current pin on each call.
  const beforeSend = () => { if (stopped?.()) throw new Error('Emptying stopped'); };
  const batch = stopped ? 1 : REMOVE_AT_ONCE;
  for (let i = 0; i < names.length; i += batch) {
    if (stopped?.()) return null;
    const ids = names.slice(i, i + batch).map((e) => e.uuid);
    const r = stopped ? await store.remove(ids, beforeSend) : await store.remove(ids);
    if (stopped?.()) return null;
    removed += r.removed.length;
  }
  return removed;
}
