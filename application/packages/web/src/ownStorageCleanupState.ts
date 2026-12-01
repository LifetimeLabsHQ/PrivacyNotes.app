/**
 * Pure Dexie `db.kv` state for Step 3 7-day copy retire (`OUR_NOTES_COPIES_KEY`)
 * and T5 orphan sweep first-sight timestamps (`STORAGE_SWEEP_SEEN_KEY`).
 *
 * Imports ONLY `./db` with zero top-level side effects. Statically imported
 * behind literal `import.meta.env.DEV` so release builds tree-shake every byte
 * (decision 8) and simulated devices keep per-device Dexie isolation.
 */
import { db } from './db';

export const OUR_NOTES_COPIES_KEY = 'ourNotesCopiesSince';
export const STORAGE_SWEEP_SEEN_KEY = 'storageSweepFirstSeen';

/**
 * When this device first saw `active` + `notes: 'storage'` at record `nonce`,
 * in our server's time (S8 7-day copy retire clock). A stamp of another account,
 * another record nonce, or ahead of `serverNow` restarts from `serverNow`.
 */
export async function weekFromNotes(pubkey: string, nonce: string, serverNow: number): Promise<number> {
  return db.transaction('rw', db.kv, async () => {
    let at = NaN;
    try {
      const raw = (await db.kv.get(OUR_NOTES_COPIES_KEY))?.value;
      if (typeof raw === 'string') {
        const parsed = JSON.parse(raw) as { pubkey?: unknown; nonce?: unknown; at?: unknown };
        if (parsed && parsed.pubkey === pubkey && parsed.nonce === nonce && typeof parsed.at === 'number') {
          at = parsed.at;
        }
      }
    } catch {
      // Unreadable: restart from serverNow.
    }
    if (Number.isFinite(at) && at <= serverNow) return at;
    await db.kv.put({ key: OUR_NOTES_COPIES_KEY, value: JSON.stringify({ pubkey, nonce, at: serverNow }) });
    return serverNow;
  });
}

export async function dropNotesCopyWeek(): Promise<void> {
  await db.kv.delete(OUR_NOTES_COPIES_KEY);
}

/**
 * Merge first-sight timestamps (in `serverNow`) for orphan candidate names in
 * folders whose listing succeeded. Callers pass ONLY non-live orphan candidate
 * names (`!liveRefs.has(name)`) so the stored JSON stays small. Names under
 * folders outside `succeededFolders` keep their earlier timestamps so a failed
 * shard listing never resets T5 clocks.
 */
export async function mergeSweepFirstSeen(
  pubkey: string,
  succeededFolders: ReadonlyArray<{ prefix: string; orphanNames: readonly string[] }>,
  serverNow: number,
): Promise<Map<string, number>> {
  return db.transaction('rw', db.kv, async () => {
    let earlier: Record<string, unknown> = {};
    try {
      const raw = (await db.kv.get(STORAGE_SWEEP_SEEN_KEY))?.value;
      if (typeof raw === 'string') {
        const parsed = JSON.parse(raw) as { pubkey?: unknown; seen?: unknown };
        if (
          parsed &&
          parsed.pubkey === pubkey &&
          parsed.seen &&
          typeof parsed.seen === 'object' &&
          !Array.isArray(parsed.seen)
        ) {
          earlier = parsed.seen as Record<string, unknown>;
        }
      }
    } catch {
      // Unreadable: every orphan starts from serverNow.
    }

    const prefixes = succeededFolders.map((f) => f.prefix);
    const seen = new Map<string, number>();

    // Keep prior timestamps for folders that were not listed this pass.
    for (const [name, val] of Object.entries(earlier)) {
      if (prefixes.some((p) => name.startsWith(p))) continue;
      if (typeof val === 'number' && Number.isFinite(val) && val <= serverNow) {
        seen.set(name, val);
      }
    }

    // Record/preserve timestamps for orphan candidates in succeeded folders.
    for (const { orphanNames } of succeededFolders) {
      for (const name of orphanNames) {
        const prev = earlier[name];
        const at = typeof prev === 'number' && Number.isFinite(prev) && prev <= serverNow ? prev : serverNow;
        seen.set(name, at);
      }
    }

    await db.kv.put({
      key: STORAGE_SWEEP_SEEN_KEY,
      value: JSON.stringify({ pubkey, seen: Object.fromEntries(seen) }),
    });
    return seen;
  });
}

export async function clearCleanupState(): Promise<void> {
  await db.kv.bulkDelete([OUR_NOTES_COPIES_KEY, STORAGE_SWEEP_SEEN_KEY]);
}
