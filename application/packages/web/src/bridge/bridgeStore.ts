/**
 * Sealed local store for CLI/MCP local access (`db.kv`):
 *   - `bridgeSettings`: per-computer settings (off by default, never synced)
 *   - `bridgeLog`: last 500 actions (no note text; titles resolved at draw time)
 *   - `bridgeRevs`: per-note last bridge edit rev + timestamp (30-day retention)
 *
 * Every value is sealed under the account's local at-rest key using the same
 * epoch-aware envelope as `settingsSeal.ts`, with dedicated AAD binding the
 * store tag, kv key name, and account id. Tampered, moved, or unreadable
 * settings fail closed as off.
 *
 * Spec: docs/internal/specs/cli-local-access.md (sections 5.1, 5.5 step 5, 5.7)
 */
import { base64ToBytes, bytesToBase64, decryptJsonAad, encryptJsonAad } from '@notes/shared';
import { db } from '../db';
import { isDemoMode } from '../demo';
import { localDataKeyCopy } from '../localKey';
import { currentKeyEpoch, epochMarker, epochOf, openWithRing } from '../keyRing';
import { PUBKEY_OWNER_KEY } from '../authStorage';
import { BRIDGE_LOG_WRITE_SHARE, BRIDGE_MAX_LOG_ENTRIES, BRIDGE_REV_RETENTION_MS } from './bridgeLimits';
import { BRIDGE_LOG_KEY, BRIDGE_REVS_KEY, BRIDGE_SETTINGS_KEY } from './bridgeKeys';
import { defaultBridgeSettings, isBridgeReadMethod, type BridgeSettings } from './bridgePolicy';

export { BRIDGE_LOG_KEY, BRIDGE_REVS_KEY, BRIDGE_SETTINGS_KEY };

type BridgeKvKey = typeof BRIDGE_SETTINGS_KEY | typeof BRIDGE_LOG_KEY | typeof BRIDGE_REVS_KEY;

export interface BridgeLogEntry {
  at: string;
  method: string;
  ids: string[];
  count?: number;
  outcome: string;
  client: 'cli' | 'mcp' | null;
}

interface BridgeRevEntry {
  rev: string;
  at: number;
}

export type BridgeRevMap = Record<string, BridgeRevEntry>;

interface SealedBridgeEnvelope {
  sv: 1;
  n: string;
  ct: string;
  e?: number;
}

function bridgeAad(kvKey: BridgeKvKey, account: string): string {
  return `pn-bridge-v1:${kvKey}:${account}`;
}

function sealEnvelope(kvKey: BridgeKvKey, account: string, value: unknown): string | null {
  const key = localDataKeyCopy();
  if (!key) return null;
  try {
    const { ciphertext, nonce } = encryptJsonAad(value, key, bridgeAad(kvKey, account));
    const env: SealedBridgeEnvelope = {
      sv: 1,
      n: bytesToBase64(nonce),
      ct: bytesToBase64(ciphertext),
      ...epochMarker(),
    };
    return JSON.stringify(env);
  } finally {
    key.fill(0);
  }
}

function openEnvelope<T>(kvKey: BridgeKvKey, account: string, raw: unknown): { value: T; epoch: number } | null {
  if (typeof raw !== 'string') return null;
  let parsed: Partial<SealedBridgeEnvelope>;
  try {
    parsed = JSON.parse(raw) as Partial<SealedBridgeEnvelope>;
  } catch {
    return null;
  }
  if (parsed.sv !== 1 || typeof parsed.n !== 'string' || typeof parsed.ct !== 'string') return null;
  const key = localDataKeyCopy();
  if (!key) return null;
  try {
    const ct = base64ToBytes(parsed.ct);
    const n = base64ToBytes(parsed.n);
    const aad = bridgeAad(kvKey, account);
    const recordEpoch = epochOf(parsed);
    const value = openWithRing('local', key, (k) => decryptJsonAad<T>(ct, n, k, aad), recordEpoch);
    return { value, epoch: recordEpoch };
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}

function parseBridgeSettings(raw: unknown): BridgeSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaultBridgeSettings();
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.on !== 'boolean') return defaultBridgeSettings();
  const home = r.home === null ? null : typeof r.home === 'string' && r.home.length > 0 ? r.home : null;
  const sc = r.scope as Record<string, unknown> | undefined;
  const ca = r.can as Record<string, unknown> | undefined;
  if (!sc || typeof sc !== 'object' || !ca || typeof ca !== 'object') return defaultBridgeSettings();
  if (typeof sc.all !== 'boolean' || typeof sc.unfiled !== 'boolean' || !Array.isArray(sc.folders)) {
    return defaultBridgeSettings();
  }
  if (
    typeof ca.add !== 'boolean' ||
    typeof ca.organize !== 'boolean' ||
    typeof ca.edit !== 'boolean' ||
    typeof ca.trash !== 'boolean' ||
    (ca.pictures !== undefined && typeof ca.pictures !== 'boolean')
  ) {
    return defaultBridgeSettings();
  }
  const pictures = ca.pictures ?? false;
  const folders = [...new Set(sc.folders.filter((f): f is string => typeof f === 'string' && f.length > 0))];
  return {
    v: 1,
    on: r.on,
    home,
    scope: { all: sc.all, unfiled: sc.unfiled, folders },
    can: { add: ca.add, organize: ca.organize, edit: ca.edit, trash: ca.trash, pictures },
  };
}

/** Read the computer's local-access settings. Missing, unreadable, or tampered
 *  data fails closed to off (5.1). */
export async function readBridgeSettings(account: string): Promise<BridgeSettings> {
  if (isDemoMode() || !account) return defaultBridgeSettings();
  const row = await db.kv.get(BRIDGE_SETTINGS_KEY);
  if (!row) return defaultBridgeSettings();
  const opened = openEnvelope<unknown>(BRIDGE_SETTINGS_KEY, account, row.value);
  if (!opened) return defaultBridgeSettings();
  return parseBridgeSettings(opened.value);
}

/** Seal and persist local-access settings under the local at-rest key. */
export async function writeBridgeSettings(account: string, settings: BridgeSettings): Promise<boolean> {
  if (isDemoMode() || !account) return false;
  const sealed = sealEnvelope(BRIDGE_SETTINGS_KEY, account, settings);
  if (!sealed) return false;
  await db.kv.put({ key: BRIDGE_SETTINGS_KEY, value: sealed });
  return true;
}

/** Read the sealed activity log (newest first, up to 500 entries). */
export async function readBridgeLog(account: string): Promise<BridgeLogEntry[]> {
  if (isDemoMode() || !account) return [];
  const row = await db.kv.get(BRIDGE_LOG_KEY);
  if (!row) return [];
  const opened = openEnvelope<unknown>(BRIDGE_LOG_KEY, account, row.value);
  if (!opened || !Array.isArray(opened.value)) return [];
  return (opened.value as BridgeLogEntry[]).filter(
    (e) =>
      e &&
      typeof e === 'object' &&
      typeof e.at === 'string' &&
      typeof e.method === 'string' &&
      Array.isArray(e.ids) &&
      typeof e.outcome === 'string',
  );
}

/** Cut a newest-first log to `total` lines, order kept. Up to `writeShare` of
 *  the newest lines of changes are always kept, reads take what is left, and
 *  changes fill any room reads leave. Read calls have no rate limit, so they
 *  must never push the line of a change out (5.7). A short list is unchanged. */
export function capBridgeLog(list: readonly BridgeLogEntry[], total: number, writeShare: number): BridgeLogEntry[] {
  const reads = list.filter((e) => isBridgeReadMethod(e.method)).length;
  const writes = list.length - reads;
  let readRoom = Math.min(reads, total - Math.min(writes, writeShare));
  let writeRoom = Math.min(writes, total - readRoom);
  return list.filter((e) => (isBridgeReadMethod(e.method) ? readRoom-- > 0 : writeRoom-- > 0));
}

/** Append one entry to `bridgeLog`, keeping at most 500 entries (newest first,
 *  changes before reads when cut). Safe inside an outer Dexie transaction that includes `db.kv`. */
export async function appendBridgeLog(account: string, entry: BridgeLogEntry): Promise<void> {
  if (isDemoMode() || !account) return;
  const prev = await readBridgeLog(account);
  const next = capBridgeLog([entry, ...prev], BRIDGE_MAX_LOG_ENTRIES, BRIDGE_LOG_WRITE_SHARE);
  const sealed = sealEnvelope(BRIDGE_LOG_KEY, account, next);
  if (sealed) await db.kv.put({ key: BRIDGE_LOG_KEY, value: sealed });
}

/** Clear the activity log (leaves `bridgeRevs` intact, 5.5 step 5). */
export async function clearBridgeLog(account: string): Promise<void> {
  if (isDemoMode() || !account) return;
  await db.kv.delete(BRIDGE_LOG_KEY);
}

/** Read the per-note last bridge edit rev markers, dropping entries older than 30 days. */
export async function readBridgeRevs(account: string, nowMs = Date.now()): Promise<BridgeRevMap> {
  if (isDemoMode() || !account) return {};
  const row = await db.kv.get(BRIDGE_REVS_KEY);
  if (!row) return {};
  const opened = openEnvelope<unknown>(BRIDGE_REVS_KEY, account, row.value);
  if (!opened || !opened.value || typeof opened.value !== 'object' || Array.isArray(opened.value)) return {};
  const cutoff = nowMs - BRIDGE_REV_RETENTION_MS;
  const out: BridgeRevMap = {};
  for (const [id, entry] of Object.entries(opened.value as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.rev === 'string' && typeof e.at === 'number' && e.at >= cutoff) {
      out[id] = { rev: e.rev, at: e.at };
    }
  }
  return out;
}

/** Write the per-note bridge rev markers (pruned to 30 days). Safe inside a Dexie tx. */
export async function writeBridgeRevs(account: string, map: BridgeRevMap, nowMs = Date.now()): Promise<void> {
  if (isDemoMode() || !account) return;
  const cutoff = nowMs - BRIDGE_REV_RETENTION_MS;
  const pruned: BridgeRevMap = {};
  for (const [id, entry] of Object.entries(map)) {
    if (entry.at >= cutoff) pruned[id] = entry;
  }
  const sealed = sealEnvelope(BRIDGE_REVS_KEY, account, pruned);
  if (sealed) await db.kv.put({ key: BRIDGE_REVS_KEY, value: sealed });
}

/** Re-seal any bridge kv record written under an earlier key epoch after a
 *  phrase change. Awaited by `localSweep.ts` beside `resealSealedSettings()`. */
export async function resealBridgeStore(accountArg?: string | null): Promise<void> {
  if (isDemoMode()) return;
  let account = accountArg ?? null;
  if (!account) {
    try {
      account = localStorage.getItem(PUBKEY_OWNER_KEY);
    } catch {
      return;
    }
  }
  if (!account) return;
  const epoch = currentKeyEpoch();
  const keys: BridgeKvKey[] = [BRIDGE_SETTINGS_KEY, BRIDGE_LOG_KEY, BRIDGE_REVS_KEY];
  for (const kvKey of keys) {
    const row = await db.kv.get(kvKey);
    if (!row) continue;
    const opened = openEnvelope<unknown>(kvKey, account, row.value);
    if (!opened || opened.epoch >= epoch) continue;
    const resealed = sealEnvelope(kvKey, account, opened.value);
    if (resealed) await db.kv.put({ key: kvKey, value: resealed });
  }
}
