import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { liveOccurrence } from '../schedule';
import type { LocalNote } from '../db';
import type { TokenSource } from '../sessionToken';
import type { FeedState } from '../calendarFeedStore';
import { customFeedName, feedPaused, liveCalendarFeeds, type CalendarFeeds } from '../calendarFeeds';
import type { ItemStyles } from '../itemStyles';

type Store = Pick<typeof import('../calendarFeedStore'), 'watchFeeds' | 'subscribeFeeds' | 'feedStates' | 'clearFeedStore'>;

const noSubscribe = () => () => {};
const NO_STATES: ReadonlyMap<string, FeedState> = new Map();
const noStates = () => NO_STATES;

/**
 * The events of every active subscribed calendar, with the calendar each comes from, for
 * `calendarIndex`. Paused feeds are hidden and skipped by fetches. The download store loads only
 * once an active feed exists, keeping it off the boot path. Events live only while the vault is open.
 */
export function useCalendarFeeds(
  feeds: CalendarFeeds,
  token: TokenSource,
  styles: ItemStyles = {},
): { items: readonly LocalNote[]; feedOf: (n: LocalNote) => string | null } {
  const entries = useMemo(
    () => liveCalendarFeeds(feeds).map((f) => ({ ...f, paused: feedPaused(styles, f.id), name: customFeedName(styles, f.id) })),
    [feeds, styles],
  );
  const activeCount = entries.reduce((n, f) => n + (f.paused ? 0 : 1), 0);
  const key = entries.map((f) => `${f.id}=${f.paused ? '0' : '1'}=${f.url}`).join('\n');
  const [store, setStore] = useState<Store | null>(null);

  useEffect(() => {
    if (store || activeCount === 0) return;
    let on = true;
    import('../calendarFeedStore').then(
      ({ watchFeeds, subscribeFeeds, feedStates, clearFeedStore }) => on && setStore({ watchFeeds, subscribeFeeds, feedStates, clearFeedStore }),
      () => {
        // A chunk that cannot load (offline at boot) leaves the feeds off
        // until the next start.
      },
    );
    return () => {
      on = false;
    };
  }, [store, activeCount]);

  // `key` stands for `entries`; the token reads the session when it runs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => (store ? store.watchFeeds(entries, token) : undefined), [store, key, token]);
  useEffect(() => (store ? store.clearFeedStore : undefined), [store, token]);

  const all = useSyncExternalStore(store ? store.subscribeFeeds : noSubscribe, store ? store.feedStates : noStates, noStates);

  return useMemo(() => {
    const names = new Map<string, string>();
    const items: LocalNote[] = [];
    for (const f of entries) {
      if (f.paused) continue;
      const s = all.get(f.id);
      if (!s) continue;
      for (const item of s.items) {
        names.set(item.id, f.name ?? s.name);
        items.push(item);
      }
    }
    return { items, feedOf: (n: LocalNote) => names.get(n.id) ?? null };
  }, [entries, all]);
}

/** Drop a lost selection so a later refresh cannot reopen the modal. */
export function useOpenFeedEvent(
  items: readonly LocalNote[],
  selection: { id: string; occurrence?: string } | null,
  setSelection: (value: null) => void,
) {
  const item = selection && items.find((n) => n.id === selection.id);
  const open = item && (!selection.occurrence || liveOccurrence(item.trackers, item.type, selection.occurrence)) ? item : null;
  useEffect(() => {
    if (selection && !open) setSelection(null);
  }, [selection, open, setSelection]);
  return open;
}
