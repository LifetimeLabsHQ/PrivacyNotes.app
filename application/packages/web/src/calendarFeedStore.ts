/** The subscribed calendars on this device: each `calendarFeeds` address is
 * downloaded through clipDownload.ts and held in memory as read-only events;
 * nothing is written or synced, and a failed download keeps the last good
 * events. The address never goes into a log or an error.
 */
import { useSyncExternalStore } from 'react';
import type { LocalNote } from './db';
import type { ClipErrorReason } from './clipDownload';
import type { TokenSource } from './sessionToken';
import { IcsLimitError, NotCalendarError } from './icsLines';
import { SOURCE_IDENTITY_KEY } from './schedule';
import { feedItemId } from './calendarFeeds';
import { ensureImportLogLoaded } from './i18n';

export type FeedError = ClipErrorReason | 'not-calendar' | IcsLimitError['limit'] | 'unreadable' | 'event-error';

type FeedResult = FeedError | 'cancelled' | null;

export type FeedState = {
  /** The calendar's own name (`X-WR-CALNAME`), else the address's host. */
  name: string;
  items: readonly LocalNote[];
  /** When the last download ended, in ms; 0 before the first. */
  checkedAt: number;
  /** Why the last download failed; the events of the one before stay. */
  error: FeedError | null;
  /** How many downloads in a row failed; 0 (or absent) after a good one. */
  failures?: number;
  busy: boolean;
};

const FRESH_MS = 60 * 60_000;
/** The wait after the first, second and every later failure in a row. */
const RETRY_MS = [10 * 60_000, 60 * 60_000, 6 * 60 * 60_000] as const;
/** Reasons that say nothing about the feed: the device is offline, or the
 *  account used up its downloads. Neither counts as a failure, so the feed
 *  is tried again after the first wait. */
const NOT_THE_FEED: ReadonlySet<FeedError> = new Set<FeedError>(['offline', 'limit']);
/** How often an open app looks for a feed that is due. */
const TICK_MS = 5 * 60_000;

let states = new Map<string, FeedState>();
/** Bumped by `clearFeedStore`, and per feed by `forgetFeed`: a download that
 *  started before lands nowhere. */
let epoch = 0;
const gens = new Map<string, number>();
const listeners = new Set<() => void>();
const running = new Map<string, { mark: string; run: Promise<FeedResult> }>();
const markOf = (id: string) => `${epoch}.${gens.get(id) ?? 0}`;

function put(id: string, state: FeedState) {
  states = new Map(states).set(id, state);
  listeners.forEach((l) => l());
}

/** Listen to every change of any feed's state. */
export function subscribeFeeds(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Every feed's state on this device. */
export function feedStates(): ReadonlyMap<string, FeedState> {
  return states;
}

/** Every feed's state, for the calendars and the Webcal panel. */
export function useFeedStates(): ReadonlyMap<string, FeedState> {
  return useSyncExternalStore(subscribeFeeds, feedStates, feedStates);
}

/** Whether a feed should be downloaded now. */
export function feedIsDue(state: FeedState | undefined, now = Date.now()): boolean {
  if (!state) return true;
  if (state.busy) return false;
  const wait = !state.error
    ? FRESH_MS
    : NOT_THE_FEED.has(state.error)
      ? RETRY_MS[0]
      : RETRY_MS[Math.min(Math.max(state.failures ?? 1, 1), RETRY_MS.length) - 1]!;
  return now - state.checkedAt >= wait;
}

/** The host of an address: a feed's name before its first download. */
export function feedHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

// Keep feed UIDs out of DOM IDs and never recycle a removed or unidentified
// event's slot. The parser emits one item per UID and recurrence ID.
let nextItem = 0;
function eventKey(event: Pick<LocalNote, 'trackers'>): string | null {
  const source = event.trackers?.[SOURCE_IDENTITY_KEY] as { uid: string; rid?: string } | undefined;
  return source?.uid ? JSON.stringify([source.uid, source.rid]) : null;
}

/** A parsed event as the read-only item the calendar index reads. */
function asItem(id: string, e: { title: string; body: string; createdAt: string; updatedAt: string; trackers?: Record<string, unknown> }): LocalNote {
  return {
    id,
    title: e.title,
    body: e.body,
    tags: [],
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    dirty: 0,
    deleted: 0,
    trashed: 0,
    starred: 0,
    locked: 1,
    pinProtected: 0,
    type: 'event',
    trackers: e.trackers,
    folderId: null,
  };
}

/**
 * Download one feed and replace its events. Resolves with the reason it
 * failed, or null. Two calls for one feed share one download.
 */
export function refreshFeed(id: string, url: string, token: TokenSource): Promise<FeedResult> {
  if (token.current?.() === false) return Promise.resolve('cancelled');
  const mark = markOf(id);
  const held = running.get(id);
  if (held?.mark === mark) return held.run;
  const run = download(id, url, token, mark).finally(() => {
    if (running.get(id)?.run === run) running.delete(id);
  });
  running.set(id, { mark, run });
  return run;
}

async function download(id: string, url: string, token: TokenSource, mark: string): Promise<FeedResult> {
  const prev = states.get(id);
  const base: FeedState = prev ?? { name: feedHost(url), items: [], checkedAt: 0, error: null, busy: false };
  put(id, { ...base, busy: true });
  const current = () => markOf(id) === mark && token.current?.() !== false;
  const done = (patch: Partial<FeedState>): FeedResult => {
    const failures = !patch.error ? 0 : (base.failures ?? 0) + (NOT_THE_FEED.has(patch.error) ? 0 : 1);
    if (!current()) {
      if (markOf(id) === mark) {
        if (prev) put(id, prev);
        else forgetFeed(id);
      }
      return 'cancelled';
    }
    put(id, { ...base, ...patch, failures, busy: false, checkedAt: Date.now() });
    return patch.error ?? null;
  };
  // The download code loads on the first download, off the boot path.
  const { calendarFeedUrl, downloadCalendarFeed } = await import('./import/calendarFeed');
  const { ClipError } = await import('./clipDownload');
  if (!current()) return done({ error: 'failed' });
  const address = calendarFeedUrl(url);
  if (!address) return done({ error: 'refused' });
  let bytes: Uint8Array;
  try {
    const file = await downloadCalendarFeed(address, token);
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    return done({ error: err instanceof ClipError ? err.reason : 'failed' });
  }
  let parsed;
  try {
    const { parseCalendarFiles } = await import('./import/googleCalendar');
    await ensureImportLogLoaded();
    parsed = parseCalendarFiles([{ name: base.name || 'calendar', bytes }]);
  } catch (err) {
    if (err instanceof NotCalendarError) return done({ error: 'not-calendar' });
    if (err instanceof IcsLimitError) return done({ error: err.limit });
    return done({ error: 'unreadable' });
  }
  const name = parsed.folders?.[0]?.name || parsed.notes[0]?.folderPath?.[0] || feedHost(address);
  let items: LocalNote[];
  try {
    const previous = new Map<string, string>();
    for (const item of base.items) {
      const key = eventKey(item);
      if (key) previous.set(key, item.id);
    }
    items = parsed.notes.map((event) => {
      const key = eventKey(event);
      return asItem((key && previous.get(key)) ?? feedItemId(id, nextItem++), event);
    });
  } catch {
    return done({ error: 'event-error' });
  }
  return done({ name, items, error: null });
}

/** Cancel any in-flight download for a paused feed while keeping its last
 *  known name and state in memory so a quick resume shows its events at once. */
export function pauseFeed(id: string): void {
  gens.set(id, (gens.get(id) ?? 0) + 1);
  const cur = states.get(id);
  if (!cur?.busy) return;
  put(id, { ...cur, busy: false });
}

/** Drop a feed's events, as when the person removes it. */
export function forgetFeed(id: string): void {
  gens.set(id, (gens.get(id) ?? 0) + 1);
  if (!states.has(id)) return;
  const next = new Map(states);
  next.delete(id);
  states = next;
  listeners.forEach((l) => l());
}

/** Drop every feed's events: the app closed its vault. */
export function clearFeedStore(): void {
  epoch += 1;
  if (states.size === 0) return;
  states = new Map();
  listeners.forEach((l) => l());
}

/**
 * Keep the active subscribed feeds fresh while the app is in view: drop a
 * feed no longer in `live`, cancel the download of a paused one, download each
 * due active feed now, then look again every few minutes and when the app
 * returns to view. Returns the stop function. `useCalendarFeeds` calls it.
 */
export function watchFeeds(live: readonly { id: string; url: string; paused?: boolean }[], token: TokenSource): () => void {
  const ids = new Set(live.map((f) => f.id));
  for (const id of states.keys()) if (!ids.has(id)) forgetFeed(id);
  const active: { id: string; url: string }[] = [];
  for (const f of live) {
    if (f.paused) pauseFeed(f.id);
    else active.push(f);
  }
  if (active.length === 0) return () => {};
  const check = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    for (const f of active) if (feedIsDue(states.get(f.id))) void refreshFeed(f.id, f.url, token);
  };
  check();
  const timer = setInterval(check, TICK_MS);
  document.addEventListener('visibilitychange', check);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
  };
}
