/**
 * Orchestration and pure conflict logic for Phone Health Sync. Journal IDs are
 * precomputed outside Dexie transactions so `crypto.subtle` never aborts IDB. A
 * per-install writer ID keeps manual edits and cleared values from being undone.
 */
import type { LocalNote } from './db';
import { isDemoMode } from './demo';
import { restoreGateNow } from './pullState';
import { journalOrder } from './trackerLastLogged';
import { isRecord } from './isRecord';
import { checkInEntry } from './checkIn';
import { toLocalIso } from './localDate';
import { applyHealthSyncBatch, type HealthJournalIndex, type HealthSyncBatchDecision } from './notesRepo';
import { journalDateOf, journalTitle, type JournalTitleFormat } from './notesViewUtils';
import { SCHEDULE_KEYS, shiftDay } from './schedule';
import {
  canonical,
  hasLoggedTrackers,
} from './trackerTypes';
import {
  HEALTH_METRIC_IDS,
  ownsHealthMetric,
  type HealthDaySample,
  type HealthMetricId,
  type HealthSyncEntry,
  type HealthSyncProvenance,
  type HealthSyncSource,
} from './healthSyncTypes';
import { appLockDue, reLockGeneration } from './appReLock';
import { healthSyncPlatform } from './healthSyncRelease';
import {
  HealthBridgeError,
  nativeHealthSyncPort,
  type HealthSyncPort,
} from './healthSyncBridge';
import { healthSyncWriterId, readHealthSyncPrefs, updateHealthSyncPrefs } from './healthSyncPrefs';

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

function hasIncoming(sample: HealthDaySample | undefined, metrics: readonly HealthMetricId[]): boolean {
  return metrics.some((m) => sampleValueOf(sample, m) !== undefined);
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
  /** An incoming value was skipped per spec 4.2 (cleared, or a different manual or other-writer value),
   *  or an open nap alone was held back from a new entry (spec 3.1 point 5). */
  kept: boolean;
  /** A kept value is still another writer's untouched synced value and Health now differs:
   *  the day a takeover (`takeOver`) would update (spec 4.2). */
  otherWriter: boolean;
  retractedToEmptyShell: boolean;
  nextTrackers: Record<string, unknown>;
}

/**
 * Pure per-day conflict resolution & safe pre-midnight sleep retraction.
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
  /** Provider that supplied these samples (`'apple'` on iOS, `'google'` on Android). */
  source?: HealthSyncSource;
  expectedDefaultTitle?: string;
  /** The person confirmed a takeover: another writer's untouched synced value that
   *  differs from the read is updated and its provenance becomes this install's. */
  takeOver?: boolean;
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
    source,
    expectedDefaultTitle,
    takeOver = false,
  } = params;
  const base: Record<string, unknown> = existingTrackers ? { ...existingTrackers } : {};
  const existingHs: HealthSyncProvenance = isRecord(base.healthSync) ? { ...(base.healthSync as HealthSyncProvenance) } : {};
  let changed = false;
  let kept = false;
  let otherWriter = false;
  // Another writer's synced value the person has not edited or cleared since.
  const isOtherWriterValue = (entry: HealthSyncEntry | undefined, current: unknown): boolean =>
    entry !== undefined && entry.w !== writerId && entry.c !== true && canonical(current) === canonical(entry.v);

  for (const metric of metrics) {
    const incoming = sampleValueOf(sample, metric);
    const incomingOpen = metric === 'sleep' && sample?.sleepOpen === true;
    const entry = existingHs[metric] as HealthSyncEntry | undefined;

    if (metric === 'sleep') {
      const existingSleep = isRecord(base.sleep) ? { ...base.sleep } : undefined;
      const currentHours = existingSleep?.hours;

      if (incoming !== undefined) {
        if (currentHours === undefined && entry?.c !== true) {
          // Empty, never synced or dropped by an older reader (no clear mark) -> WRITE.
          base.sleep = existingSleep ? { ...existingSleep, hours: incoming } : { hours: incoming };
          existingHs.sleep = { v: incoming as number, w: writerId, ...(incomingOpen ? { open: true } : {}) };
          changed = true;
        } else if (currentHours === undefined) {
          // The person cleared synced sleep (clear mark) -> SKIP.
          kept = true;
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
        } else if (canonical(incoming) !== canonical(currentHours)) {
          if (takeOver && isOtherWriterValue(entry, currentHours)) {
            // Confirmed takeover of another writer's untouched value -> UPDATE, now owned here.
            base.sleep = { ...existingSleep, hours: incoming };
            existingHs.sleep = { v: incoming as number, w: writerId, ...(incomingOpen ? { open: true } : {}) };
            changed = true;
          } else {
            // Manual edit or another device's writer with a different value -> SKIP.
            kept = true;
            if (isOtherWriterValue(entry, currentHours)) otherWriter = true;
          }
        }
        // Else: the journal already holds the read's hours; nothing held back.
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
      // Empty and never synced -> WRITE. Old readers keep every non-sleep
      // value, so a gap with provenance is always the person's clear.
      base[metric] = incoming;
      existingHs[metric] = { v: incoming as HealthSyncEntry['v'], w: writerId };
      changed = true;
    } else if (current === undefined) {
      // Deliberately cleared by the person -> SKIP.
      kept = true;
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
    } else if (canonical(incoming) !== canonical(current)) {
      if (takeOver && isOtherWriterValue(entry, current)) {
        // Confirmed takeover of another writer's untouched value -> UPDATE, now owned here.
        base[metric] = incoming;
        existingHs[metric] = { v: incoming as HealthSyncEntry['v'], w: writerId };
        changed = true;
      } else {
        // Manual edit or another device's writer with a different value -> SKIP.
        kept = true;
        if (isOtherWriterValue(entry, current)) otherWriter = true;
      }
    }
    // Else: the journal already holds the read's value; nothing held back.
  }

  if (!changed) {
    return { changed: false, kept, otherWriter, retractedToEmptyShell: false, nextTrackers: base };
  }

  // Never mint a brand-new empty journal note whose sole metric is an
  // unsettled partial night (`sleepOpen: true`). Wait until sleep settles
  // (or another metric lands on that day) so midnight rollover does not
  // create and then permanently tombstone the day's derived UUID.
  if (!existingNote) {
    const hsKeys = Object.keys(existingHs);
    if (hsKeys.length === 1 && hsKeys[0] === 'sleep' && existingHs.sleep?.open === true) {
      // Held back until it settles: the read found it, so the notice says so.
      return { changed: false, kept: true, otherWriter: false, retractedToEmptyShell: false, nextTrackers: {} };
    }
  }

  if (Object.keys(existingHs).length > 0) {
    const hasMetrics = HEALTH_METRIC_IDS.some((m) => existingHs[m] !== undefined);
    if (hasMetrics && source) existingHs.source = source;
    if (hasMetrics) base.healthSync = existingHs;
    else delete base.healthSync;
  } else {
    delete base.healthSync;
  }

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

  return { changed: true, kept, otherWriter, retractedToEmptyShell, nextTrackers: base };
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
  /** Days with health data that wrote nothing because the journal's values win (spec 4.2, 4.3). */
  daysKept: number;
  /** Days in the requested range where the health app returned at least one enabled metric value. */
  daysRead: number;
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
  /** Date titles leaves journal entries out: a new entry is born untitled. */
  untitled?: boolean;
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
  /** Only from the confirmed takeover in Settings (spec 4.2): on exactly these days, update
   *  other writers' untouched synced values that differ from the read. Never automatic. */
  takeOverDays?: readonly string[];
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
  active: () => boolean,
  signal?: AbortSignal,
): Promise<HealthDaySample[]> {
  let attempt = 0;
  while (true) {
    if (!active()) throw new HealthBridgeError('io');
    try {
      return await port.readDays(fromDay, toDay, metrics);
    } catch (err) {
      if (err instanceof HealthBridgeError && err.code === 'rate-limited' && attempt < MAX_RATE_RETRIES) {
        attempt += 1;
        await sleepMs(1000 * Math.pow(2, attempt), signal);
        continue;
      }
      throw err;
    }
  }
}

// An evening mood cannot own a morning reading or undo a clear. Resolve
// each metric against its original row, keeping the usual target for gaps.
function healthTargets(candidates: readonly LocalNote[], day: string, metrics: HealthMetricId[]) {
  const primary = checkInEntry(candidates, day);
  if (!primary || candidates.length < 2 || primary.locked || primary.pinProtected) {
    return [{ existing: primary, metrics }];
  }
  const ordered = [...candidates].sort((a, b) => journalOrder(b, a));
  const groups = new Map<LocalNote, HealthMetricId[]>();
  for (const metric of metrics) {
    const owner = ordered.find((n) => ownsHealthMetric(n.trackers, metric)) ?? primary;
    const group = groups.get(owner) ?? [];
    group.push(metric);
    groups.set(owner, group);
  }
  return [...groups].map(([existing, metrics]) => ({ existing, metrics }));
}

/**
 * Run a Health Sync pass (either automatic catch-up or manual multi-chunk
 * backfill). Serialized by a single mutex; native reads stay outside
 * `checkInQueue` while atomic Dexie commits run inside `checkInQueue`.
 */
export async function runHealthSync(ctx: HealthSyncRunContext): Promise<HealthSyncRunResult> {
  if (isDemoMode() || restoreGateNow() !== 'open') return { status: 'disabled', daysUpdated: 0, daysCreated: 0, daysKept: 0, daysRead: 0, quotaStopped: false };
  if (inFlight) return { status: 'busy', daysUpdated: 0, daysCreated: 0, daysKept: 0, daysRead: 0, quotaStopped: false };
  const validMetrics = ctx.metrics.filter((m) => (HEALTH_METRIC_IDS as readonly string[]).includes(m));
  if (validMetrics.length === 0) return { status: 'ok', daysUpdated: 0, daysCreated: 0, daysKept: 0, daysRead: 0, quotaStopped: false };

  inFlight = true;
  const generation = reLockGeneration();
  const active = () => !ctx.signal?.aborted && restoreGateNow() === 'open' && ctx.isStillActive()
    && generation === reLockGeneration() && !appLockDue();
  const port = ctx.port ?? nativeHealthSyncPort;
  const writerId = ctx.writerId ?? healthSyncWriterId();
  const syncPlatform = healthSyncPlatform();
  const syncSource: HealthSyncSource | undefined = syncPlatform === 'ios' ? 'apple' : syncPlatform === 'android' ? 'google' : undefined;
  const sleepMs = ctx.sleepMs ?? defaultSleep;
  const today = ctx.today ?? toLocalIso(new Date());
  const maxLiveNotes = Math.max(0, (ctx.maxNotes ?? DEFAULT_MAX_NOTES) - QUOTA_HEADROOM);
  const chunks = splitDateChunks(ctx.fromDay, ctx.toDay, CHUNK_MAX_DAYS);

  let daysUpdated = 0;
  let daysCreated = 0;
  let daysKept = 0;
  let daysRead = 0;
  const otherWriterDays = new Set<string>();
  const takeOverDays = new Set(ctx.takeOverDays ?? []);
  let quotaStopped = false;
  let completedChunks = 0;
  const seenSleepDays = new Set<string>();
  const journalIndex: HealthJournalIndex = { writeCount: -1, idsByDay: new Map() };

  try {
    for (const chunk of chunks) {
      if (!active()) {
        return { status: 'cancelled', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped };
      }
      // Pause multi-chunk backfill cleanly if the phone backgrounds the app.
      if (ctx.isBackfill && typeof document !== 'undefined' && document.hidden) {
        ctx.onProgress?.({ completedChunks, totalChunks: chunks.length, daysUpdated, paused: true });
        return { status: 'paused', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped };
      }

      // 1. Native read OUTSIDE checkInQueue so manual check-in taps are never blocked.
      let samples: HealthDaySample[];
      try {
        samples = await readChunkWithBackoff(port, chunk.fromDay, chunk.toDay, validMetrics, sleepMs, active, ctx.signal);
      } catch (err) {
        if (!active()) return { status: 'cancelled', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped };
        if (err instanceof HealthBridgeError) {
          if (err.code === 'locked') return { status: 'locked', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped, errorCode: err.code };
          if (err.code === 'denied') return { status: 'denied', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped, errorCode: err.code };
          if (err.code === 'disabled') return { status: 'disabled', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped, errorCode: err.code };
          if (err.code === 'rate-limited') return { status: 'paused', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped, errorCode: err.code };
          return { status: 'error', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped, errorCode: err.code };
        }
        return { status: 'error', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped, errorCode: 'io' };
      }

      if (!active()) {
        return { status: 'cancelled', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped };
      }

      const byDay = new Map<string, HealthDaySample>();
      for (const s of samples) {
        byDay.set(s.day, s);
        if (s.sleepHours !== undefined) seenSleepDays.add(s.day);
      }

      const chunkDays = daysInRangeDesc(chunk.fromDay, chunk.toDay);
      for (const day of chunkDays) {
        if (hasIncoming(byDay.get(day), validMetrics)) daysRead += 1;
      }
      // 2. Precompute deterministic HMAC IDs BEFORE opening the Dexie transaction.
      const derivedIds: Record<string, string> = {};
      for (const day of chunkDays) {
        derivedIds[day] = await deriveHealthJournalId(ctx.encryptionKey, day);
      }

      if (!active()) {
        return { status: 'cancelled', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped };
      }

      // 3. Commit atomically inside the shared checkInQueue.
      let chunkQuotaHit = false;
      const chunkKept = new Set<string>();
      const chunkOtherWriter = new Set<string>();
      const batch = await ctx.enqueueWrite(async () => {
        if (!active()) return null;
        chunkKept.clear();
        chunkOtherWriter.clear();
        const res = await applyHealthSyncBatch({
          days: chunkDays,
          derivedIds,
          maxLiveNotes,
          isPersonal: ctx.isPersonal,
          targets: (candidates, day) => healthTargets(candidates, day, validMetrics),
          journalDayOf: journalDateOf,
          isStillActive: active,
          journalIndex,
          decide: (day, { existing, metrics, anyJournalOnDay, derivedIdExists, canCreateMore }): HealthSyncBatchDecision => {
            const sample = byDay.get(day);
            const nextDay = shiftDay(day, 1);
            const nextDayHasSleep = seenSleepDays.has(nextDay);
            const derivedId = derivedIds[day]!;
            const defaultTitle = () => ctx.untitled
              ? ''
              : journalTitle(new Date(`${day}T12:00:00`), ctx.titleFormat ?? 'long', ctx.titleSuffix ?? '', ctx.locale, ctx.titlePattern);

            if (existing) {
              const plan = planDayHealthUpdate({
                day,
                today,
                metrics,
                sample,
                nextDayHasSleep,
                existingTrackers: existing.trackers as Record<string, unknown> | undefined,
                existingNote: existing,
                derivedId,
                selectedId: ctx.selectedId(),
                writerId,
                source: syncSource,
                expectedDefaultTitle: existing.id === derivedId ? defaultTitle() : undefined,
                takeOver: takeOverDays.has(day),
              });
              // Never mutate read-only or PIN-protected entries (unconditional).
              if (existing.locked === 1 || existing.pinProtected === 1) {
                if (plan.changed || plan.kept) chunkKept.add(day);
                return { kind: 'noop' };
              }
              if (plan.otherWriter) chunkOtherWriter.add(day);
              if (!plan.changed) {
                if (plan.kept) chunkKept.add(day);
                return { kind: 'noop' };
              }
              if (plan.retractedToEmptyShell) return { kind: 'tombstone', id: existing.id, trackers: plan.nextTrackers };
              return { kind: 'update', id: existing.id, trackers: plan.nextTrackers };
            }

            // No live Personal entry exists: skip if ANY journal row exists for
            // this day (trashed, archived, or Work space) or derived tombstone exists.
            if (anyJournalOnDay || derivedIdExists) {
              if (hasIncoming(sample, validMetrics)) chunkKept.add(day);
              return { kind: 'noop' };
            }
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
              source: syncSource,
            });
            if (!plan.changed) {
              if (plan.kept) chunkKept.add(day);
              return { kind: 'noop' };
            }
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

      if (!batch) return { status: 'cancelled', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped };
      if (batch.created.length > 0 || batch.updated.length > 0 || batch.tombstoned.length > 0) {
        await ctx.onChunkCommitted(batch);
      }

      daysCreated += batch.created.length;
      for (const day of chunkKept) if (!batch.changedDays.has(day)) daysKept += 1;
      for (const day of chunkOtherWriter) otherWriterDays.add(day);
      daysUpdated += batch.changedDays.size;
      if (batch.quotaStopped || chunkQuotaHit) quotaStopped = true;
      completedChunks += 1;
      ctx.onProgress?.({ completedChunks, totalChunks: chunks.length, daysUpdated });
    }

    // Persist sync cursor (timestamps only, zero health values) unless this was a single-metric sync.
    if (!active()) return { status: 'cancelled', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped };
    if (ctx.updateCursor !== false) {
      // The takeover offer (spec 4.2): this pass's days replace the offer inside its range;
      // days outside it stay, so a 7-day catch-up never drops what a longer import found.
      const keptOutside = (readHealthSyncPrefs().otherWriterDays ?? [])
        .filter((d) => d < ctx.fromDay || d > ctx.toDay);
      updateHealthSyncPrefs({
        lastSyncAt: new Date().toISOString(),
        lastSyncDay: today,
        ...(ctx.isBackfill ? { initialBackfillDone: true } : {}),
        ...(chunks.length > 0 ? { lastReadEmpty: daysRead === 0 } : {}),
        otherWriterDays: [...keptOutside, ...otherWriterDays],
      });
    }

    return { status: 'ok', daysUpdated, daysCreated, daysKept, daysRead, quotaStopped };
  } finally {
    inFlight = false;
  }
}

/** Which first sentence an 'ok' run's notice shows; null when the quota notice says it all. */
export function healthSyncSummaryKind(res: HealthSyncRunResult): 'updated' | 'kept' | 'upToDate' | 'empty' | null {
  if (res.daysUpdated > 0) return 'updated';
  if (res.daysKept > 0) return 'kept';
  if (res.quotaStopped) return null;
  return res.daysRead > 0 ? 'upToDate' : 'empty';
}
