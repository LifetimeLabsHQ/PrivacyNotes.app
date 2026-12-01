/**
 * Core orchestration and pure conflict logic for Phone Health Sync
 * (Apple Health & Health Connect).
 *
 * - Vault-keyed deterministic journal IDs (`deriveHealthJournalId`, precomputed
 *   outside Dexie transactions so `crypto.subtle` never aborts IDB).
 * - Per-metric conflict matrix with per-install writer ID (zero overwrite of
 *   manual edits, zero resurrection of user-cleared values, zero two-phone
 *   ping-pong).
 * - Safe pre-midnight sleep rollover retraction ONLY when `open: true`,
 *   own writer ID, no sleep on day D, AND same read places an episode on D+1.
 * - Chunked newest-first backfill (60d chunks), exponential backoff on Android
 *   rate limits, Android background pause, and `maxNotes - 500` quota guard.
 * Spec: docs/internal/plans/health-sync.md (sections 2, 3.1, 4)
 */
import type { LocalNote } from './db';
import { isDemoMode } from './demo';
import { isRecord } from './isRecord';
import { checkInEntry } from './checkIn';
import { toLocalIso } from './localDate';
import { applyHealthSyncBatch, type HealthJournalIndex, type HealthSyncBatchDecision } from './notesRepo';
import { journalDateOf, journalTitle, type JournalTitleFormat } from './notesViewUtils';
import { SCHEDULE_KEYS, shiftDay } from './schedule';
import {
  canonical,
  hasLoggedTrackers,
  type JournalTrackerData,
} from './trackerTypes';
import {
  HEALTH_METRIC_IDS,
  type HealthDaySample,
  type HealthMetricId,
  type HealthSyncEntry,
  type HealthSyncProvenance,
} from './healthSyncTypes';
import {
  HealthBridgeError,
  nativeHealthSyncPort,
  type HealthSyncPort,
} from './healthSyncBridge';
import { healthSyncWriterId, readHealthSyncPrefs, updateHealthSyncPrefs } from './healthSyncPrefs';

const AUTO_SYNC_COOLDOWN_MS = 15 * 60 * 1000;
const TODAY_SYNC_COOLDOWN_MS = 2 * 60 * 1000;
const TRANSIENT_RETRY_COOLDOWN_MS = 30 * 1000;
const CHUNK_MAX_DAYS = 60;
const QUOTA_HEADROOM = 500;
const DEFAULT_MAX_NOTES = 10_000;
const MAX_RATE_RETRIES = 3;

/** Derive a deterministic UUID v4-shaped note ID for a Health-created journal
 *  day using HMAC-SHA256 keyed with the account's encryption key (never the
 *  public key alone, since note IDs are visible to the server). Must be called
 *  BEFORE opening a Dexie transaction. */
export async function deriveHealthJournalId(encryptionKey: Uint8Array, day: string): Promise<string> {
  // Copy into a plain ArrayBuffer to satisfy strict BufferSource typing and zero it after import.
  const rawKey = new Uint8Array(encryptionKey.byteLength);
  rawKey.set(encryptionKey);
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      'raw',
      rawKey,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } finally {
    rawKey.fill(0);
  }
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`pn-health-journal-v1:${day}`)),
  );
  const hex = Array.from(sig.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('').split('');
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Auto catch-up window: at least 7 days (today + 6 prior), stretching back to
 *  `lastSyncDay - 2d` if away longer, capped at 30 days (`today - 29d`). */
export function computeAutoSyncWindow(today: string, lastSyncDay?: string): { fromDay: string; toDay: string } {
  const minWindow = shiftDay(today, -6);
  const capWindow = shiftDay(today, -29);
  if (!lastSyncDay || lastSyncDay > today) return { fromDay: minWindow, toDay: today };
  const fromLast = shiftDay(lastSyncDay, -2);
  let start = fromLast < minWindow ? fromLast : minWindow;
  if (start < capWindow) start = capWindow;
  return { fromDay: start, toDay: today };
}

/** Split `[fromDay, toDay]` into sequential chunks of at most `maxDays`, newest-first. */
export function splitDateChunks(
  fromDay: string,
  toDay: string,
  maxDays = CHUNK_MAX_DAYS,
): Array<{ fromDay: string; toDay: string }> {
  if (fromDay > toDay) return [];
  const chunks: Array<{ fromDay: string; toDay: string }> = [];
  let cursorEnd = toDay;
  while (cursorEnd >= fromDay) {
    const rawStart = shiftDay(cursorEnd, -(maxDays - 1));
    const chunkStart = rawStart < fromDay ? fromDay : rawStart;
    chunks.push({ fromDay: chunkStart, toDay: cursorEnd });
    cursorEnd = shiftDay(chunkStart, -1);
  }
  return chunks;
}

/** Enumerate every ISO date from `fromDay` to `toDay`, newest-first. */
function daysInRangeDesc(fromDay: string, toDay: string): string[] {
  const out: string[] = [];
  for (let d = toDay; d >= fromDay; d = shiftDay(d, -1)) out.push(d);
  return out;
}

function sampleValueOf(sample: HealthDaySample | undefined, metric: HealthMetricId): unknown {
  if (!sample) return undefined;
  if (metric === 'sleep') return sample.sleepHours;
  return sample[metric];
}

const EXTRA_SCHEDULE_KEYS = SCHEDULE_KEYS.filter((k) => k !== 'journalDate');

/** True when removing retracted sleep leaves a health-created shell completely empty.
 *  Never deletes an entry that was starred, filed in a folder, or renamed. */
function isEmptyHealthShell(
  note: LocalNote,
  nextTrackers: Record<string, unknown>,
  derivedId: string,
  expectedDefaultTitle?: string,
): boolean {
  if (note.id !== derivedId) return false;
  if (note.body.trim() !== '') return false;
  if (note.tags.length > 0) return false;
  if (note.starred === 1) return false;
  if (note.folderId != null) return false;
  if (expectedDefaultTitle !== undefined && note.title !== '' && note.title !== expectedDefaultTitle) return false;
  if (EXTRA_SCHEDULE_KEYS.some((k) => nextTrackers[k] !== undefined)) return false;
  if (nextTrackers.location !== undefined) return false;
  return !hasLoggedTrackers(nextTrackers, true);
}

export interface DayPlanResult {
  changed: boolean;
  retractedToEmptyShell: boolean;
  nextTrackers: Record<string, unknown>;
}

/**
 * Pure per-day conflict resolution & safe pre-midnight sleep retraction.
 * Tested exhaustively in `tests/healthSync.test.ts`.
 */
export function planDayHealthUpdate(params: {
  day: string;
  today: string;
  metrics: readonly HealthMetricId[];
  sample: HealthDaySample | undefined;
  nextDayHasSleep: boolean;
  existingTrackers: Record<string, unknown> | undefined;
  existingNote: LocalNote | undefined;
  derivedId: string;
  selectedId: string | null;
  writerId: string;
  expectedDefaultTitle?: string;
}): DayPlanResult {
  const {
    day,
    today,
    metrics,
    sample,
    nextDayHasSleep,
    existingTrackers,
    existingNote,
    derivedId,
    selectedId,
    writerId,
    expectedDefaultTitle,
  } = params;
  const base: Record<string, unknown> = existingTrackers ? { ...existingTrackers } : {};
  const existingHs: HealthSyncProvenance = isRecord(base.healthSync) ? { ...(base.healthSync as HealthSyncProvenance) } : {};
  let changed = false;

  for (const metric of metrics) {
    const incoming = sampleValueOf(sample, metric);
    const incomingOpen = metric === 'sleep' && sample?.sleepOpen === true;
    const entry = existingHs[metric] as HealthSyncEntry | undefined;

    if (metric === 'sleep') {
      const existingSleep = isRecord(base.sleep) ? { ...base.sleep } : undefined;
      const currentHours = existingSleep?.hours;

      if (incoming !== undefined) {
        if (currentHours === undefined && entry === undefined) {
          // Empty and never synced -> WRITE.
          base.sleep = existingSleep ? { ...existingSleep, hours: incoming } : { hours: incoming };
          existingHs.sleep = { v: incoming as number, w: writerId, ...(incomingOpen ? { open: true } : {}) };
          changed = true;
        } else if (currentHours === undefined && entry !== undefined) {
          // User cleared synced sleep -> SKIP.
        } else if (
          currentHours !== undefined
          && entry !== undefined
          && entry.w === writerId
          && canonical(currentHours) === canonical(entry.v)
        ) {
          // Owned by this install -> UPDATE if hours or open flag changed.
          if (canonical(incoming) !== canonical(currentHours) || Boolean(entry.open) !== incomingOpen) {
            base.sleep = { ...existingSleep, hours: incoming };
            existingHs.sleep = { v: incoming as number, w: writerId, ...(incomingOpen ? { open: true } : {}) };
            changed = true;
          }
        }
        // Else: manual edit or another device's writer -> SKIP.
      } else if (
        entry?.open === true
        && entry.w === writerId
        && currentHours !== undefined
        && canonical(currentHours) === canonical(entry.v)
        && nextDayHasSleep
      ) {
        // Safe pre-midnight rollover retraction: confirmed D+1 episode in the same read.
        if (existingSleep && existingSleep.quality !== undefined) {
          base.sleep = { quality: existingSleep.quality };
        } else {
          delete base.sleep;
        }
        delete existingHs.sleep;
        changed = true;
      }
      continue;
    }

    // All non-sleep scalar / bloodPressure metrics.
    const current = base[metric];
    if (incoming === undefined) continue;

    if (current === undefined && entry === undefined) {
      base[metric] = incoming;
      existingHs[metric] = { v: incoming as HealthSyncEntry['v'], w: writerId };
      changed = true;
    } else if (current === undefined && entry !== undefined) {
      // Deliberately cleared by user -> SKIP.
    } else if (
      current !== undefined
      && entry !== undefined
      && entry.w === writerId
      && canonical(current) === canonical(entry.v)
    ) {
      if (canonical(incoming) !== canonical(current)) {
        base[metric] = incoming;
        existingHs[metric] = { v: incoming as HealthSyncEntry['v'], w: writerId };
        changed = true;
      }
    }
  }

  if (!changed) {
    return { changed: false, retractedToEmptyShell: false, nextTrackers: base };
  }

  // Never mint a brand-new empty journal note whose sole metric is an
  // unsettled partial night (`sleepOpen: true`). Wait until sleep settles
  // (or another metric lands on that day) so midnight rollover does not
  // create and then permanently tombstone the day's derived UUID.
  if (!existingNote) {
    const hsKeys = Object.keys(existingHs);
    if (hsKeys.length === 1 && hsKeys[0] === 'sleep' && existingHs.sleep?.open === true) {
      return { changed: false, retractedToEmptyShell: false, nextTrackers: {} };
    }
  }

  if (Object.keys(existingHs).length > 0) base.healthSync = existingHs;
  else delete base.healthSync;

  // Stamp bookkeeping for newly created entries only (never write backfilled: false for today).
  if (!existingNote) {
    base.journalDate = day;
    if (day < today) base.backfilled = true;
  }

  const retractedToEmptyShell = Boolean(
    existingNote
    && existingNote.id !== selectedId
    && isEmptyHealthShell(existingNote, base, derivedId, expectedDefaultTitle),
  );

  return { changed: true, retractedToEmptyShell, nextTrackers: base };
}

export interface HealthSyncProgress {
  completedChunks: number;
  totalChunks: number;
  daysUpdated: number;
  paused?: boolean;
}

export interface HealthSyncRunResult {
  status: 'ok' | 'busy' | 'cancelled' | 'paused' | 'locked' | 'denied' | 'disabled' | 'error';
  daysUpdated: number;
  daysCreated: number;
  quotaStopped: boolean;
  errorCode?: string;
}

export interface HealthSyncRunContext {
  encryptionKey: Uint8Array;
  metrics: HealthMetricId[];
  fromDay: string;
  toDay: string;
  today?: string;
  locale: string;
  titleFormat?: JournalTitleFormat;
  titleSuffix?: string;
  titlePattern?: string;
  maxNotes?: number;
  selectedId: () => string | null;
  isPersonal: (n: LocalNote) => boolean;
  isStillActive: () => boolean;
  enqueueWrite: <T>(fn: () => Promise<T>) => Promise<T>;
  onCreated: (day: string, id: string) => void;
  onTombstoned?: (day: string, id: string) => void;
  onChunkCommitted: (res: {
    created: Array<{ day: string; id: string }>;
    updated: Array<{ id: string; trackers: Record<string, unknown>; updatedAt: string }>;
    tombstoned: Array<{ day: string; id: string }>;
  }) => Promise<void>;
  onProgress?: (p: HealthSyncProgress) => void;
  signal?: AbortSignal;
  port?: HealthSyncPort;
  writerId?: string;
  /** True during explicit backfill (persists initialBackfillDone); false during auto-sync. */
  isBackfill?: boolean;
  /** False for single-metric chip syncs so they never advance the global cursor for other metrics. */
  updateCursor?: boolean;
  /** Override sleep delay in tests. */
  sleepMs?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

let inFlight = false;

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function readChunkWithBackoff(
  port: HealthSyncPort,
  fromDay: string,
  toDay: string,
  metrics: HealthMetricId[],
  sleepMs: (ms: number, signal?: AbortSignal) => Promise<void>,
  signal?: AbortSignal,
): Promise<HealthDaySample[]> {
  let attempt = 0;
  while (true) {
    if (signal?.aborted) throw new HealthBridgeError('io');
    try {
      return await port.readDays(fromDay, toDay, metrics);
    } catch (err) {
      if (err instanceof HealthBridgeError && err.code === 'rate-limited' && attempt < MAX_RATE_RETRIES) {
        attempt += 1;
        await sleepMs(1000 * Math.pow(2, attempt), signal);
        if (signal?.aborted) throw new HealthBridgeError('io');
        continue;
      }
      throw err;
    }
  }
}

/**
 * Run a Health Sync pass (either automatic catch-up or manual multi-chunk
 * backfill). Serialized by a single mutex; native reads stay outside
 * `checkInQueue` while atomic Dexie commits run inside `checkInQueue`.
 */
export async function runHealthSync(ctx: HealthSyncRunContext): Promise<HealthSyncRunResult> {
  if (isDemoMode()) return { status: 'disabled', daysUpdated: 0, daysCreated: 0, quotaStopped: false };
  if (inFlight) return { status: 'busy', daysUpdated: 0, daysCreated: 0, quotaStopped: false };
  const validMetrics = ctx.metrics.filter((m) => (HEALTH_METRIC_IDS as readonly string[]).includes(m));
  if (validMetrics.length === 0) return { status: 'ok', daysUpdated: 0, daysCreated: 0, quotaStopped: false };

  inFlight = true;
  const port = ctx.port ?? nativeHealthSyncPort;
  const writerId = ctx.writerId ?? healthSyncWriterId();
  const sleepMs = ctx.sleepMs ?? defaultSleep;
  const today = ctx.today ?? toLocalIso(new Date());
  const maxLiveNotes = Math.max(0, (ctx.maxNotes ?? DEFAULT_MAX_NOTES) - QUOTA_HEADROOM);
  const chunks = splitDateChunks(ctx.fromDay, ctx.toDay, CHUNK_MAX_DAYS);

  let daysUpdated = 0;
  let daysCreated = 0;
  let quotaStopped = false;
  let completedChunks = 0;
  const seenSleepDays = new Set<string>();
  const journalIndex: HealthJournalIndex = { writeCount: -1, idsByDay: new Map() };

  try {
    for (const chunk of chunks) {
      if (ctx.signal?.aborted || !ctx.isStillActive()) {
        return { status: 'cancelled', daysUpdated, daysCreated, quotaStopped };
      }
      // Pause multi-chunk backfill cleanly if the phone backgrounds the app.
      if (ctx.isBackfill && typeof document !== 'undefined' && document.hidden) {
        ctx.onProgress?.({ completedChunks, totalChunks: chunks.length, daysUpdated, paused: true });
        return { status: 'paused', daysUpdated, daysCreated, quotaStopped };
      }

      // 1. Native read OUTSIDE checkInQueue so manual check-in taps are never blocked.
      let samples: HealthDaySample[];
      try {
        samples = await readChunkWithBackoff(port, chunk.fromDay, chunk.toDay, validMetrics, sleepMs, ctx.signal);
      } catch (err) {
        if (ctx.signal?.aborted) return { status: 'cancelled', daysUpdated, daysCreated, quotaStopped };
        if (err instanceof HealthBridgeError) {
          if (err.code === 'locked') return { status: 'locked', daysUpdated, daysCreated, quotaStopped, errorCode: err.code };
          if (err.code === 'denied') return { status: 'denied', daysUpdated, daysCreated, quotaStopped, errorCode: err.code };
          if (err.code === 'disabled') return { status: 'disabled', daysUpdated, daysCreated, quotaStopped, errorCode: err.code };
          if (err.code === 'rate-limited') return { status: 'paused', daysUpdated, daysCreated, quotaStopped, errorCode: err.code };
          return { status: 'error', daysUpdated, daysCreated, quotaStopped, errorCode: err.code };
        }
        return { status: 'error', daysUpdated, daysCreated, quotaStopped, errorCode: 'io' };
      }

      if (ctx.signal?.aborted || !ctx.isStillActive()) {
        return { status: 'cancelled', daysUpdated, daysCreated, quotaStopped };
      }

      const byDay = new Map<string, HealthDaySample>();
      for (const s of samples) {
        byDay.set(s.day, s);
        if (s.sleepHours !== undefined) seenSleepDays.add(s.day);
      }

      const chunkDays = daysInRangeDesc(chunk.fromDay, chunk.toDay);
      // 2. Precompute deterministic HMAC IDs BEFORE opening the Dexie transaction.
      const derivedIds: Record<string, string> = {};
      for (const day of chunkDays) {
        derivedIds[day] = await deriveHealthJournalId(ctx.encryptionKey, day);
      }

      if (ctx.signal?.aborted || !ctx.isStillActive()) {
        return { status: 'cancelled', daysUpdated, daysCreated, quotaStopped };
      }

      // 3. Commit atomically inside the shared checkInQueue.
      let chunkQuotaHit = false;
      const batch = await ctx.enqueueWrite(async () => {
        const res = await applyHealthSyncBatch({
          days: chunkDays,
          derivedIds,
          maxLiveNotes,
          isPersonal: ctx.isPersonal,
          pickEntry: checkInEntry,
          journalDayOf: journalDateOf,
          isStillActive: ctx.isStillActive,
          journalIndex,
          decide: (day, { existing, anyJournalOnDay, derivedIdExists, canCreateMore }): HealthSyncBatchDecision => {
            const sample = byDay.get(day);
            const nextDay = shiftDay(day, 1);
            const nextDayHasSleep = seenSleepDays.has(nextDay);
            const derivedId = derivedIds[day]!;
            const defaultTitle = () =>
              journalTitle(new Date(`${day}T12:00:00`), ctx.titleFormat ?? 'long', ctx.titleSuffix ?? '', ctx.locale, ctx.titlePattern);

            if (existing) {
              // Never mutate read-only or PIN-protected entries (unconditional).
              if (existing.locked === 1 || existing.pinProtected === 1) return { kind: 'noop' };
              const plan = planDayHealthUpdate({
                day,
                today,
                metrics: validMetrics,
                sample,
                nextDayHasSleep,
                existingTrackers: existing.trackers as Record<string, unknown> | undefined,
                existingNote: existing,
                derivedId,
                selectedId: ctx.selectedId(),
                writerId,
                expectedDefaultTitle: existing.id === derivedId ? defaultTitle() : undefined,
              });
              if (!plan.changed) return { kind: 'noop' };
              if (plan.retractedToEmptyShell) return { kind: 'tombstone', id: existing.id, trackers: plan.nextTrackers };
              return { kind: 'update', id: existing.id, trackers: plan.nextTrackers };
            }

            // No live Personal entry exists: skip if ANY journal row exists for
            // this day (trashed, archived, or Work space) or derived tombstone exists.
            if (anyJournalOnDay || derivedIdExists) return { kind: 'noop' };
            if (!sample) return { kind: 'noop' };

            const plan = planDayHealthUpdate({
              day,
              today,
              metrics: validMetrics,
              sample,
              nextDayHasSleep: false,
              existingTrackers: undefined,
              existingNote: undefined,
              derivedId,
              selectedId: ctx.selectedId(),
              writerId,
            });
            if (!plan.changed) return { kind: 'noop' };
            if (!canCreateMore) {
              chunkQuotaHit = true;
              return { kind: 'noop' };
            }
            const date = new Date(`${day}T12:00:00`);
            const title = defaultTitle();
            const editedAt = day < today ? date.toISOString() : new Date().toISOString();
            return { kind: 'create', id: derivedId, title, trackers: plan.nextTrackers, editedAt };
          },
        });
        for (const c of res.created) ctx.onCreated(c.day, c.id);
        for (const t of res.tombstoned) ctx.onTombstoned?.(t.day, t.id);
        return res;
      });

      if (batch.created.length > 0 || batch.updated.length > 0 || batch.tombstoned.length > 0) {
        await ctx.onChunkCommitted(batch);
      }

      daysCreated += batch.created.length;
      daysUpdated += batch.created.length + batch.updated.length + batch.tombstoned.length;
      if (batch.quotaStopped || chunkQuotaHit) quotaStopped = true;
      completedChunks += 1;
      ctx.onProgress?.({ completedChunks, totalChunks: chunks.length, daysUpdated });
    }

    // Persist sync cursor (timestamps only, zero health values) unless this was a single-metric sync.
    if (ctx.isStillActive() && ctx.updateCursor !== false) {
      updateHealthSyncPrefs({
        lastSyncAt: new Date().toISOString(),
        lastSyncDay: today,
        ...(ctx.isBackfill ? { initialBackfillDone: true } : {}),
      });
    }

    return { status: 'ok', daysUpdated, daysCreated, quotaStopped };
  } finally {
    inFlight = false;
  }
}

/** Whether automatic resume sync is due (enabled, has metrics, past 15-min cooldown). */
export function isAutoHealthSyncDue(nowMs = Date.now()): boolean {
  const prefs = readHealthSyncPrefs();
  if (!prefs.enabled || prefs.metrics.length === 0) return false;
  if (!prefs.lastSyncAt) return true;
  const last = Date.parse(prefs.lastSyncAt);
  return !Number.isFinite(last) || nowMs - last >= AUTO_SYNC_COOLDOWN_MS;
}

/** Whether a fast today-only refresh is due (enabled, has metrics, past 2-min
 *  cooldown since both the last full sync and the last today-only refresh). */
export function isTodayHealthRefreshDue(nowMs = Date.now(), lastTodayRefreshMs = 0): boolean {
  const prefs = readHealthSyncPrefs();
  if (!prefs.enabled || prefs.metrics.length === 0) return false;
  if (lastTodayRefreshMs > 0 && nowMs - lastTodayRefreshMs < TODAY_SYNC_COOLDOWN_MS) return false;
  if (!prefs.lastSyncAt) return true;
  const last = Date.parse(prefs.lastSyncAt);
  return !Number.isFinite(last) || nowMs - last >= TODAY_SYNC_COOLDOWN_MS;
}

/** Next wall-clock timestamp allowed before another automatic health sync
 *  attempt. Transient failures (locked screen, busy, rate limit, IO) back off
 *  30s instead of burning the 15-minute cooldown; cancelled runs clear backoff. */
export function nextHealthRetryAt(status: HealthSyncRunResult['status'], nowMs = Date.now()): number {
  if (status === 'cancelled') return 0;
  if (status === 'locked' || status === 'busy' || status === 'paused' || status === 'error') {
    return nowMs + TRANSIENT_RETRY_COOLDOWN_MS;
  }
  return nowMs + AUTO_SYNC_COOLDOWN_MS;
}
