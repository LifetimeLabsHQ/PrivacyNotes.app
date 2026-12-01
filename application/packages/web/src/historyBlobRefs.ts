/**
 * Device-local cache of blob (image and attachment) UUIDs referenced by stored
 * Note History snapshots (`note_versions.in_storage = true`, own-storage.md
 * 8.14).
 *
 * Storing the extracted UUID list per `(versionId, nonce)` in `db.kv` lets
 * `reconcileOrphanBlobs` check every stored history snapshot in zero storage
 * downloads on a warm cache, while automatically invalidating whenever a row's
 * nonce changes (e.g. after a phrase change).
 *
 * Statically imported behind `import.meta.env.DEV` (matching waitingVersions.ts
 * so multi-device simulator tests stay isolated to each device's Dexie database
 * and release builds tree-shake this module completely). Zero top-level side
 * effects.
 */
import { db } from './db';
import { extractImageIds } from './imageProcessing';
import { extractAttachmentIds } from './mediaRefs';

/** Key in `db.kv` holding the JSON map of `versionId -> { n, r }`. Cleared on every sign-out. */
export const HISTORY_BLOB_REFS_KEY = 'historyBlobRefs';

/** Matches imageGC.ts `VERSION_SCAN_MAX` so the device cache stays bounded. */
export const HISTORY_BLOB_REFS_CAP = 50_000;

export type HistoryBlobRefEntry = {
  /** Base64 nonce of the `note_versions` row whose body was scanned. */
  n: string;
  /** Sorted unique image and attachment UUIDs extracted from the snapshot body. */
  r: string[];
};

/** Sorted unique image and attachment UUIDs referenced by a note body. */
export function extractBodyBlobRefs(body: string): string[] {
  const refs = new Set<string>();
  for (const id of extractImageIds(body)) refs.add(id);
  for (const id of extractAttachmentIds(body)) refs.add(id);
  return [...refs].sort();
}

/** Read the cached map from `db.kv`, recovering safely to `{}` if absent or corrupt. */
export async function readHistoryBlobRefs(): Promise<Record<string, HistoryBlobRefEntry>> {
  try {
    const raw = (await db.kv.get(HISTORY_BLOB_REFS_KEY))?.value;
    if (typeof raw !== 'string') return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, HistoryBlobRefEntry> = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const e = entry as { n?: unknown; r?: unknown };
      if (typeof e.n !== 'string' || e.n.length === 0 || !Array.isArray(e.r)) continue;
      if (!e.r.every((x) => typeof x === 'string')) continue;
      out[id] = { n: e.n, r: e.r as string[] };
    }
    return out;
  } catch {
    return {};
  }
}

async function writeHistoryBlobRefs(
  map: Record<string, HistoryBlobRefEntry>,
  cap = HISTORY_BLOB_REFS_CAP,
): Promise<void> {
  const keys = Object.keys(map);
  if (keys.length === 0) {
    await db.kv.delete(HISTORY_BLOB_REFS_KEY);
    return;
  }
  const limit = Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : HISTORY_BLOB_REFS_CAP;
  if (keys.length > limit) {
    const trimmed: Record<string, HistoryBlobRefEntry> = {};
    for (const k of keys.slice(keys.length - limit)) {
      trimmed[k] = map[k]!;
    }
    await db.kv.put({ key: HISTORY_BLOB_REFS_KEY, value: JSON.stringify(trimmed) });
    return;
  }
  await db.kv.put({ key: HISTORY_BLOB_REFS_KEY, value: JSON.stringify(map) });
}

/** Merge new or updated `(id, nonce, refs)` entries into `db.kv` in a single atomic transaction. */
export async function recordHistoryBlobRefs(
  entries: ReadonlyArray<{ id: string; nonce: string; refs: readonly string[] }>,
  cap = HISTORY_BLOB_REFS_CAP,
): Promise<void> {
  if (entries.length === 0) return;
  await db.transaction('rw', db.kv, async () => {
    const map = await readHistoryBlobRefs();
    for (const entry of entries) {
      if (!entry.id || !entry.nonce) continue;
      // Re-insert at the end so cap trimming evicts the oldest entries first.
      delete map[entry.id];
      map[entry.id] = { n: entry.nonce, r: [...new Set(entry.refs)].sort() };
    }
    await writeHistoryBlobRefs(map, cap);
  });
}

/** Update the cached nonce after `reencrypt_note_version` lands so the entry stays a cache hit. */
export async function renameHistoryBlobRef(id: string, oldNonce: string, nextNonce: string): Promise<void> {
  if (!id || !oldNonce || !nextNonce) return;
  await db.transaction('rw', db.kv, async () => {
    const map = await readHistoryBlobRefs();
    const existing = map[id];
    if (!existing || existing.n !== oldNonce) return;
    map[id] = { n: nextNonce, r: existing.r };
    await writeHistoryBlobRefs(map);
  });
}

/** Drop entries for versions that are no longer in `note_versions`, after a complete scan. */
export async function pruneHistoryBlobRefs(liveIds: ReadonlySet<string>): Promise<void> {
  if (liveIds.size === 0) {
    await clearHistoryBlobRefs();
    return;
  }
  await db.transaction('rw', db.kv, async () => {
    const map = await readHistoryBlobRefs();
    let changed = false;
    for (const id of Object.keys(map)) {
      if (!liveIds.has(id)) {
        delete map[id];
        changed = true;
      }
    }
    if (changed) await writeHistoryBlobRefs(map);
  });
}

/** Clear the entire history blob-ref cache (called on every sign-out). */
export async function clearHistoryBlobRefs(): Promise<void> {
  await db.kv.delete(HISTORY_BLOB_REFS_KEY);
}
