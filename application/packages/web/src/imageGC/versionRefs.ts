import { referenceBody } from '../tasks/standaloneFormat';
import { base64ToBytes, checkNoteBind, decryptNote, type SupabaseClient } from '@notes/shared';
// Step 3's device cache of history blob UUIDs: every use behind the literal.
import { extractBodyBlobRefs, pruneHistoryBlobRefs, readHistoryBlobRefs, recordHistoryBlobRefs } from '../historyBlobRefs';
import { extractImageIds } from '../imageProcessing';
import { epochOf, openWithRing } from '../keyRing';
import { extractAttachmentIds } from '../mediaRefs';
import { LIST_PAGE } from './shared';

/**
 * True when a version snapshot timestamp falls within the retention window (or
 * is missing/unparseable, failing closed so corrupt metadata never deletes a
 * blob). Uses server-assigned `created_at` when available.
 */
function versionWithinRetention(timestamp: string | undefined, nowMs: number, maxAgeMs: number): boolean {
  if (!timestamp) return true;
  const ts = Date.parse(timestamp);
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts <= maxAgeMs;
}

/** Upper bound on version rows the reconcile will fetch and decrypt in one
 * pass. Versions are capped at 50 per note, so this covers accounts up to a
 * thousand notes with a full history. Past it the reconcile aborts rather
 * than delete on an incomplete reference set. */
const VERSION_SCAN_MAX = 50000;

/**
 * Parse a Postgres ISO-8601 `timestamptz` string into UTC microseconds without
 * millisecond truncation (so microsecond cursor-advance comparisons never
 * lose precision or miscompare `Z` vs `+00:00`). Returns null when malformed.
 */
function parseIsoMicros(ts: string): bigint | null {
  const m = ts.match(/^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)$/);
  if (!m) return null;
  const rawTz = m[3]!;
  // Normalize `+HH` and `+HHMM` offsets to `+HH:MM` so Date.parse succeeds in V8 and JSC.
  const tz = rawTz.length === 3 ? `${rawTz}:00` : rawTz.length === 5 ? `${rawTz.slice(0, 3)}:${rawTz.slice(3)}` : rawTz;
  const baseMs = Date.parse(`${m[1]!.replace(' ', 'T')}${tz}`);
  if (!Number.isFinite(baseMs)) return null;
  const micros = (m[2] ?? '').padEnd(6, '0').slice(0, 6);
  return BigInt(baseMs) * 1000n + BigInt(micros);
}

/**
 * Every blob uuid in any note_version snapshot on the account. Null when the
 * set cannot be established (unreadable, oversized or short-read data): the
 * reconcile must abort rather than delete against an incomplete picture.
 * The row count is read first and every page after it, because one big
 * `.limit()` cannot tell "all of them" from "PostgREST capped at db-max-rows",
 * and the capped read would authorize deleting a blob a version we never saw
 * still holds. Pages run oldest-first so a snapshot written mid-scan lands
 * past the end instead of shifting rows across page boundaries.
 */
export async function collectVersionBlobRefs(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  opts?: { maxAgeMs?: number; nowMs?: number },
): Promise<Set<string> | null> {
  const { count, error: countErr } = await supabase
    .from('note_versions')
    .select('id', { count: 'exact', head: true })
    .eq('user_pubkey', pubkey);
  if (countErr || count == null) {
    console.warn('[imageGC] reconcile version count failed:', countErr?.message);
    return null;
  }
  if (count === 0) {
    await pruneHistoryBlobRefs(new Set()).catch(() => {});
    return new Set();
  }
  if (count > VERSION_SCAN_MAX) {
    console.warn('[imageGC] reconcile skipped -', count, 'version rows to scan');
    return null;
  }

  const maxAgeMs = opts?.maxAgeMs;
  const nowMs = opts?.nowMs ?? Date.now();
  const refs = new Set<string>();
  const cache = await readHistoryBlobRefs();
  const allSeenIds = new Set<string>();
  let notesAt: import('../ownStorageUse').NotesStore | null = null;
  let step3: typeof import('../ownStorageNotes') | null = null;
  let seen = 0;
  let cursor: { at: string; id: string } | null = null;
  type ScanRow = {
    id?: string;
    note_id?: string;
    ciphertext: string | null;
    nonce: string;
    created_at?: string;
    key_epoch?: number;
    in_storage?: boolean;
  };
  for (;;) {
    let query = supabase
      .from('note_versions')
      .select('id, note_id, ciphertext, nonce, created_at, key_epoch, in_storage')
      .eq('user_pubkey', pubkey);
    if (cursor !== null) {
      // Keyset pagination on (created_at, id) ascending: pruning an older
      // version on a capped note during the scan never shifts surviving rows
      // backwards across a page boundary, unlike offset `.range()`.
      // Explicit lower bound lets Postgres seek into (user_pubkey, created_at, id).
      query = query
        .gte('created_at', cursor.at)
        .or(`created_at.gt.${cursor.at},and(created_at.eq.${cursor.at},id.gt.${cursor.id})`);
    }
    const { data, error } = await query
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(LIST_PAGE);
    if (error) {
      console.warn('[imageGC] reconcile version scan failed:', error.message);
      return null;
    }
    const rows = (data ?? []) as unknown as ScanRow[];
    if (rows.length === 0) break;
    seen += rows.length;
    if (seen > VERSION_SCAN_MAX) {
      console.warn('[imageGC] reconcile skipped - version scan exceeded cap');
      return null;
    }

    const storedMisses: ScanRow[] = [];
    for (const row of rows) {
      if (row.id) allSeenIds.add(row.id);
      if (maxAgeMs != null && !versionWithinRetention(row.created_at, nowMs, maxAgeMs)) {
        continue;
      }
      if (row.in_storage === true) {
        if (!row.id) return null;
        const hit = cache?.[row.id];
        if (hit && hit.n === row.nonce) {
          for (const id of hit.r) refs.add(id);
        } else {
          storedMisses.push(row);
        }
        continue;
      }
      if (!row.ciphertext) return null;
      let decrypted: ReturnType<typeof decryptNote>;
      try {
        const ct = base64ToBytes(row.ciphertext);
        const nonce = base64ToBytes(row.nonce);
        decrypted = openWithRing('sync', encryptionKey, (key) => decryptNote(ct, nonce, key), epochOf(row.key_epoch));
      } catch {
        // A snapshot we cannot read is a reference we cannot rule out.
        return null;
      }
      if (checkNoteBind(decrypted.bind, { id: row.note_id ?? '', kind: 'version' }, undefined, null) === 'moved') {
        continue;
      }
      let body: string;
      try { body = referenceBody({ id: row.note_id ?? '', type: decrypted.type, title: decrypted.title ?? '', body: decrypted.body ?? '' }); }
      catch { return null; }
      for (const id of extractImageIds(body)) refs.add(id);
      for (const id of extractAttachmentIds(body)) refs.add(id);
    }

    if (storedMisses.length > 0) {
      if (notesAt === null) {
        notesAt = await (await import('../ownStorageUse')).notesStore(pubkey, {
          supabase,
          key: () => encryptionKey,
        });
      }
      const fetched = new Map<string, Uint8Array | null>();
      if (notesAt.where !== 'storage') {
        if (storedMisses.some((r) => !r.ciphertext)) return null;
      } else {
        step3 ??= await import('../ownStorageNotes');
        const store = notesAt.objects;
        const mod = step3;
        await mod.runBounded(storedMisses, 8, async (row) => {
          const obj = row.id ? mod.historyObject(row.id, row.nonce) : null;
          if (!obj) {
            fetched.set(row.id!, null);
            return;
          }
          try {
            fetched.set(row.id!, await store.get(obj));
          } catch {
            fetched.set(row.id!, null);
          }
        });
      }

      const pageNewEntries: Array<{ id: string; nonce: string; refs: string[] }> = [];
      for (const row of storedMisses) {
        const got = fetched.get(row.id!) ?? null;
        const ct = got ?? (row.ciphertext ? base64ToBytes(row.ciphertext) : null);
        if (!ct) return null;
        let decrypted: ReturnType<typeof decryptNote>;
        try {
          const nonce = base64ToBytes(row.nonce);
          decrypted = openWithRing('sync', encryptionKey, (key) => decryptNote(ct, nonce, key), epochOf(row.key_epoch));
        } catch {
          return null;
        }
        if (checkNoteBind(decrypted.bind, { id: row.note_id ?? '', kind: 'version' }, undefined, null) === 'moved') {
          return null;
        }
        let extracted: string[];
        try { extracted = extractBodyBlobRefs(referenceBody({ id: row.note_id ?? '', type: decrypted.type, title: decrypted.title ?? '', body: decrypted.body ?? '' })); }
        catch { return null; }
        for (const id of extracted) refs.add(id);
        pageNewEntries.push({ id: row.id!, nonce: row.nonce, refs: extracted });
        if (cache) cache[row.id!] = { n: row.nonce, r: extracted };
      }
      if (pageNewEntries.length > 0) {
        await recordHistoryBlobRefs(pageNewEntries).catch(() => {});
      }
    }

    const last = rows[rows.length - 1]!;
    if (!last.created_at || !last.id) {
      console.warn('[imageGC] reconcile version scan missing cursor fields');
      return null;
    }
    const lastMicros = parseIsoMicros(last.created_at);
    if (lastMicros === null) {
      console.warn('[imageGC] reconcile version scan invalid cursor timestamp');
      return null;
    }
    if (cursor !== null) {
      const cursorMicros = parseIsoMicros(cursor.at);
      if (
        cursorMicros === null ||
        lastMicros < cursorMicros ||
        (lastMicros === cursorMicros && last.id <= cursor.id)
      ) {
        console.warn('[imageGC] reconcile version scan cursor did not advance');
        return null;
      }
    }
    cursor = { at: last.created_at, id: last.id };
    if (rows.length < LIST_PAGE) break;
  }
  if (seen < count) {
    console.warn('[imageGC] reconcile version scan short:', seen, 'of', count);
    return null;
  }
  await pruneHistoryBlobRefs(allSeenIds).catch(() => {});
  return refs;
}
