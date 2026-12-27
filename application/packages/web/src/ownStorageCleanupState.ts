/**
 * Pure Dexie `db.kv` state for the 7-day copy retire (`OUR_NOTES_COPIES_KEY`) and T5
 * sweep first-sight times (`STORAGE_SWEEP_SEEN_KEY`). Imports ONLY `./db`, no top-level
 * side effects; statically imported behind literal `import.meta.env.DEV` so release
 * builds tree-shake every byte (decision 8) and simulated devices keep per-device Dexie isolation.
 */
import { db } from './db';

export const OUR_NOTES_COPIES_KEY = 'ourNotesCopiesSince';
export const STORAGE_SWEEP_SEEN_KEY = 'storageSweepFirstSeen';

/**
 * When this device first saw `active` + `notes: 'storage'` at record `nonce`,
 * in our server's time (S8 7-day copy retire clock). A stamp of another account,
 * another record nonce, or ahead of `serverNow` restarts from `serverNow`.
 */
export async function weekFromNotes(pubkey: string, nonce: string, serverNow: number, moved = () => false): Promise<number> {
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
    if (!moved()) await db.kv.put({ key: OUR_NOTES_COPIES_KEY, value: JSON.stringify({ pubkey, nonce, at: serverNow }) });
    return serverNow;
  });
}

export async function dropNotesCopyWeek(): Promise<void> {
  await db.kv.delete(OUR_NOTES_COPIES_KEY);
}

/**
 * An individual queue sighting adds a candidate. Only a completed folder
 * listing can forget old candidates, so a failed shard cannot reset T5 clocks.
 */
export async function mergeSweepFirstSeen(
  pubkey: string,
  succeededFolders: ReadonlyArray<{ prefix?: string; orphanNames: readonly string[] }>,
  now: number,
  stillCurrent = () => true,
  recordNonce?: string,
  shards?: { n: readonly string[] | null; h: readonly string[] | null },
): Promise<Map<string, number>> {
  return db.transaction('rw', db.kv, async () => {
    let earlier: Record<string, unknown> = {};
    try {
      const raw = (await db.kv.get(STORAGE_SWEEP_SEEN_KEY))?.value;
      if (typeof raw === 'string') {
        const parsed = JSON.parse(raw) as { pubkey?: unknown; nonce?: unknown; seen?: unknown };
        if (
          parsed &&
          parsed.pubkey === pubkey &&
          parsed.nonce === recordNonce &&
          parsed.seen &&
          typeof parsed.seen === 'object' &&
          !Array.isArray(parsed.seen)
        ) {
          earlier = parsed.seen as Record<string, unknown>;
        }
      }
    } catch {
      // Unreadable: every orphan starts from now.
    }

    // Queue sightings add individual names without replacing a whole folder.
    const prefixes = succeededFolders.flatMap((f) => f.prefix === undefined ? [] : [f.prefix]);
    const seen = new Map<string, number>();

    // Keep prior timestamps for folders that were not listed this pass.
    for (const [name, val] of Object.entries(earlier)) {
      const kind = name[0];
      if (shards && (kind === 'n' || kind === 'h') && shards[kind]?.includes(name.slice(2, 4)) === false) continue;
      if (prefixes.some((p) => name.startsWith(p))) continue;
      if (typeof val === 'number' && Number.isFinite(val) && val <= now) {
        seen.set(name, val);
      }
    }

    // Record/preserve timestamps for orphan candidates in succeeded folders.
    for (const { orphanNames } of succeededFolders) {
      for (const name of orphanNames) {
        const prev = earlier[name];
        const at = typeof prev === 'number' && Number.isFinite(prev) && prev <= now ? prev : now;
        seen.set(name, at);
      }
    }

    if (!stillCurrent()) return seen;
    await db.kv.put({
      key: STORAGE_SWEEP_SEEN_KEY,
      value: JSON.stringify({ pubkey, nonce: recordNonce, seen: Object.fromEntries(seen) }),
    });
    return seen;
  });
}

export async function clearCleanupState(): Promise<void> {
  await db.kv.bulkDelete([OUR_NOTES_COPIES_KEY, STORAGE_SWEEP_SEEN_KEY]);
}
