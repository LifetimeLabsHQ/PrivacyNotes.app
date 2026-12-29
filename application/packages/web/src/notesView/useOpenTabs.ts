import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { LocalNote } from '../db';
import { isTaskTabId, isViewTabId, parseViewTab, VIEW_TAB_PREFIX } from './tabTargets';
import { isDemoMode } from '../demo';
import { readReopenLastOpen, useReopenLastOpen } from './listPlace';
import {
  hasPinnedTabsRegister,
  MAX_PINNED_TABS,
  migratePinnedTabs,
  readPinnedTabs,
  writePinnedTabs,
  type PinnedTabsSetting,
} from '../pinnedTabs';

/**
 * The open items as tabs: an ordered list of ids. Unpinned tabs and the pair
 * stay per device, as do view pins. Item pins sync via the encrypted settings
 * blob (`pinnedTabs`) and cannot be closed until unpinned.
 */

const isItemId = (id: string) => !id.startsWith(VIEW_TAB_PREFIX);
const KEY = 'privacynotes.openTabs';

/** The two slots keep their identity when stacked. Only a manual layout is
 *  stored, so an automatic pair still follows the window after a reload. */
export type SidePair = { left: string; right: string; layout?: 'columns' | 'stacked' };

/** Synced pinned-tabs store passed by NotesView (backed by userSettings.pinnedTabs). */
export interface SyncedPinnedTabs {
  setting: PinnedTabsSetting;
  onChange: (updater: (prev: PinnedTabsSetting) => PinnedTabsSetting) => void;
  /** True once this device holds a full view of the account's notes (after a
   *  clean pull, in local-only mode, or in the demo), so ids missing from
   *  `everything` are gone for real rather than not pulled yet. */
  canPruneMissing?: boolean;
}

type Stored = { ids: string[]; pinned: string[]; pair: SidePair | null };

function canPair(left: string, right: string) {
  return left !== right && ((isItemId(left) && isItemId(right)) || (isTaskTabId(left) && isTaskTabId(right)));
}

function pairOf(v: unknown): SidePair | null {
  if (!v || typeof v !== 'object') return null;
  const { left, right, layout } = v as Partial<SidePair>;
  if (typeof left !== 'string' || typeof right !== 'string' || !canPair(left, right)) return null;
  return layout === 'columns' || layout === 'stacked' ? { left, right, layout } : { left, right };
}

/** The demo shares its origin with a real install, so it keeps its own tabs in
 *  sessionStorage. When "Reopen where I left off" is off, unpinned tabs also
 *  stay in sessionStorage so closing the app drops them while an app-lock
 *  re-lock inside the same window keeps them. */
function store(remember: boolean): Storage {
  return isDemoMode() || !remember ? sessionStorage : localStorage;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

function unique(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of list) {
    if (!seen.has(x)) {
      seen.add(x);
      out.push(x);
    }
  }
  return out;
}

function parseStored(raw: string | null): Stored {
  try {
    const parsed = JSON.parse(raw ?? '{}') as Partial<Stored>;
    const ids = unique(strings(parsed.ids)).filter(id => isItemId(id) || isViewTabId(id));
    const pinned = unique(strings(parsed.pinned)).filter((id) => ids.includes(id));
    return {
      ids: [...pinned, ...ids.filter((id) => !pinned.includes(id))],
      pinned,
      pair: pairOf(parsed.pair),
    };
  } catch {
    return { ids: [], pinned: [], pair: null };
  }
}

function read(remember: boolean): Stored {
  try {
    const active = parseStored(store(remember).getItem(KEY));
    // An install that already had "Reopen where I left off" off before pinned
    // tabs synced may still carry legacy pinned ids in localStorage; pick only
    // those up for the one-time migration without restoring old unpinned tabs.
    if (!remember && !isDemoMode() && active.pinned.length === 0) {
      const legacy = parseStored(localStorage.getItem(KEY));
      if (legacy.pinned.length > 0) {
        return {
          ids: [...legacy.pinned, ...active.ids.filter((id) => !legacy.pinned.includes(id))],
          pinned: legacy.pinned,
          pair: active.pair,
        };
      }
    }
    return active;
  } catch {
    return { ids: [], pinned: [], pair: null };
  }
}

function withPair(ids: ReadonlySet<string>, pair: SidePair | null) {
  if (!pair || (ids.has(pair.left) && ids.has(pair.right))) return ids;
  return new Set(ids).add(pair.left).add(pair.right);
}

function covers(have: ReadonlySet<string>, need: ReadonlySet<string>) {
  for (const id of need) {
    if (!have.has(id)) return false;
  }
  return true;
}

type Membership = {
  wanted: ReadonlySet<string>;
  byId: Map<string, LocalNote> | null;
  live: Set<string>;
  trashed: Set<string>;
  templates: Set<string>;
};
type RowMembership = Membership & { byId: Map<string, LocalNote> };

function tabMembership(source: LocalNote[], wanted: ReadonlySet<string>, visible: true): RowMembership;
function tabMembership(source: LocalNote[], wanted: ReadonlySet<string>, visible?: boolean): Membership;
function tabMembership(source: LocalNote[], wanted: ReadonlySet<string>, visible = false): Membership {
  // Only the visible scope may supply rows to the strip. Pruning and template
  // persistence still track any trash, live, or template row for a repeated ID.
  const byId = visible ? new Map<string, LocalNote>() : null;
  const live = new Set<string>();
  const trashed = new Set<string>();
  const templates = new Set<string>();
  const groups = new Map<string, string>();
  for (const id of wanted) {
    const target = parseViewTab(id);
    if (target?.view === 'tasks' && target.groupId) groups.set(target.groupId, id);
    else if (target) live.add(id);
  }
  if (wanted.size > 0) {
    for (const n of source) {
      const id = n.id;
      const groupTab = groups.get(id);
      if (groupTab && n.type === 'taskGroup' && !n.deleted && !n.trashed) live.add(groupTab);
      if (!wanted.has(id)) continue;
      byId?.set(id, n);
      if (n.trashed === 0) live.add(id);
      else trashed.add(id);
      if (n.type === 'template') templates.add(id);
    }
  }
  return { wanted, byId, live, trashed, templates };
}

// One batch per snapshot. Keeping every visited ID here would turn tab
// navigation into a second vault index.
function tabStore(source: LocalNote[]) {
  let checked: Membership | undefined;
  function read(ids: ReadonlySet<string>, withRows: true): RowMembership;
  function read(ids: ReadonlySet<string>, withRows?: boolean): Membership;
  function read(ids: ReadonlySet<string>, withRows = false): Membership {
    const prior = checked;
    if (prior && (!withRows || prior.byId !== null) && covers(prior.wanted, ids)) return prior;
    checked = tabMembership(source, ids, withRows);
    return checked;
  }
  function isTemplate(id: string, ids: ReadonlySet<string>, visible: RowMembership) {
    // A newly opened visible item already carries its template flag. Hidden
    // items and the first read of a new snapshot still check the full store.
    if (!checked) return read(ids).templates.has(id);
    if (checked.wanted.has(id)) return checked.templates.has(id);
    return visible.byId.has(id) ? visible.templates.has(id) : read(ids).templates.has(id);
  }
  return { read, isTemplate };
}

/** `notes` is the list the strip draws from; `everything` is every item, the
 *  ones of a shut section included, and only an item gone from it takes its
 *  tab away: a section that shuts hides its tabs and keeps them. */
export function useOpenTabs(
  notes: LocalNote[],
  everything: LocalNote[] = notes,
  syncedPinned?: SyncedPinnedTabs,
) {
  const [reopenLastOpen] = useReopenLastOpen();
  const [state, setState] = useState<Stored>(() => read(readReopenLastOpen()));

  const hasRegister = syncedPinned ? hasPinnedTabsRegister(syncedPinned.setting) : false;
  const syncedList = useMemo(
    () => (syncedPinned ? readPinnedTabs(syncedPinned.setting).filter(isItemId) : []),
    [syncedPinned?.setting],
  );
  // While the account has no synced register yet, keep showing any pre-upgrade
  // local pinned tabs until the migration effect or the first pull settles them.
  const pinned = useMemo(() => hasRegister ? [...syncedList, ...state.pinned.filter(isViewTabId)] : state.pinned,
    [hasRegister, syncedList, state.pinned]);
  const pinnedIds = useMemo(() => new Set(pinned), [pinned]);
  const unpinned = useMemo(
    () => state.ids.filter((id) => !pinnedIds.has(id)),
    [state.ids, pinnedIds],
  );
  const allIds = useMemo(() => [...pinned, ...unpinned], [pinned, unpinned]);
  const tabIds = useMemo(() => new Set(allIds), [allIds]);
  const pair = useMemo(
    () => (state.pair && tabIds.has(state.pair.left) && tabIds.has(state.pair.right) ? state.pair : null),
    [state.pair, tabIds],
  );

  const wanted = useMemo(() => withPair(tabIds, state.pair), [tabIds, state.pair]);
  const snapshot = useMemo(() => tabStore(everything), [everything]);
  const sameScope = notes === everything;
  const visibleStore = useMemo(() => (sameScope ? snapshot : tabStore(notes)), [sameScope, snapshot, notes]);
  const shared = useMemo(
    () => (sameScope ? snapshot.read(wanted, true) : null),
    [sameScope, snapshot, wanted],
  );
  const visible = useMemo(
    () => shared ?? visibleStore.read(tabIds, true),
    [shared, visibleStore, tabIds],
  );
  const byId = visible.byId;
  const readMembership = useCallback(() => shared ?? snapshot.read(wanted), [shared, snapshot, wanted]);
  // Latest values for callbacks without forcing callers to rebind every render.
  const latestRef = useRef({ pinned, pinnedIds, unpinned, allIds, tabIds, syncedPinned, readMembership });
  latestRef.current = { pinned, pinnedIds, unpinned, allIds, tabIds, syncedPinned, readMembership };

  useEffect(() => {
    try {
      // Templates open as ephemeral session tabs and are never persisted across reloads.
      const keep = (id: string) => !isItemId(id) || !(shared ? shared.templates.has(id) : snapshot.isTemplate(id, wanted, visible));
      const toPersist: Stored = {
        ids: state.ids.filter(keep),
        pinned: state.pinned.filter(keep),
        pair: state.pair && keep(state.pair.left) && keep(state.pair.right) ? state.pair : null,
      };
      store(reopenLastOpen).setItem(KEY, JSON.stringify(toPersist));
      if (!isDemoMode()) {
        if (reopenLastOpen) {
          sessionStorage.removeItem(KEY);
        } else if (toPersist.pinned.length) {
          localStorage.setItem(KEY, JSON.stringify({ ids: toPersist.pinned, pinned: toPersist.pinned }));
        } else {
          localStorage.removeItem(KEY);
        }
      }
    } catch { /* storage unavailable */ }
  }, [state, reopenLastOpen, shared, snapshot, wanted, visible]);

  // One-time migration: carry pre-upgrade local pinned tabs into the synced
  // register once notes have loaded, stamped at the epoch so any real edit from
  // another upgraded device wins the merge. Once the synced register exists
  // (from here or from another device), drop the legacy local copy so old pins
  // can never resurrect after a later unpin-all ages out.
  useEffect(() => {
    if (!syncedPinned || (!hasRegister && !everything.length)) return;
    const legacy = new Set(state.pinned.filter(isItemId));
    if (!legacy.size) return;
    if (!hasRegister) {
      const { live } = readMembership();
      const liveLegacy = [...legacy].filter(id => live.has(id));
      if (liveLegacy.length) syncedPinned.onChange(prev => migratePinnedTabs(prev, liveLegacy));
    }
    setState(prev => ({
      ...prev,
      ids: prev.ids.filter(id => !legacy.has(id)),
      pinned: prev.pinned.filter(isViewTabId),
    }));
  }, [syncedPinned, hasRegister, state.pinned, everything, readMembership]);

  // An item that is trashed or gone takes its tab with it, pinned or not. The
  // list is empty for a moment at boot, and a missing id then means "not
  // loaded yet", so nothing is pruned until at least one item is there.
  // Synced pinned tabs prune trashed items immediately, and prune missing ids
  // only once `canPruneMissing` is true, so a fresh or mid-pull device never
  // deletes another device's pinned tabs before its notes arrive.
  const canPruneMissing = syncedPinned?.canPruneMissing ?? false;
  const prune = useEffectEvent(() => {
    if (everything.length === 0) return;
    const membership = readMembership();
    // A queued update can introduce IDs outside this render's lookup. Check
    // them against the same snapshot before treating any of them as missing.
    const forUpdate = (ids: string[], sides: SidePair | null = null) => {
      const covered = membership.wanted;
      const pairCovered = !sides || (covered.has(sides.left) && covered.has(sides.right));
      if (pairCovered && ids.every((id) => covered.has(id))) return membership;
      return tabMembership(everything, withPair(new Set(ids), sides));
    };
    setState((prev) => {
      const { live } = prev === state ? membership : forUpdate(prev.ids, prev.pair);
      const nextIds = prev.ids.filter((id) => live.has(id));
      const nextPinned = prev.pinned.filter((id) => live.has(id));
      const nextPair = prev.pair && live.has(prev.pair.left) && live.has(prev.pair.right) ? prev.pair : null;
      if (nextIds.length === prev.ids.length && nextPinned.length === prev.pinned.length && nextPair === prev.pair) {
        return prev;
      }
      return { ids: nextIds, pinned: nextPinned, pair: nextPair };
    });
    if (syncedPinned && hasRegister && syncedList.length > 0) {
      const shouldDrop = (id: string, rows: typeof membership) =>
        rows.trashed.has(id) || (canPruneMissing && !rows.live.has(id));
      if (syncedList.some((id) => shouldDrop(id, membership))) {
        syncedPinned.onChange((prev) => {
          const cur = readPinnedTabs(prev).filter(isItemId);
          const rows = forUpdate(cur);
          const kept = cur.filter((id) => !shouldDrop(id, rows));
          return kept.length === cur.length ? prev : writePinnedTabs(prev, kept);
        });
      }
    }
  });
  // A local tab may open before its item arrives. Only a store or pin
  // refresh should trigger pruning, never a change to that tab alone.
  useEffect(() => { prune(); }, [everything, syncedPinned, hasRegister, pinned, canPruneMissing]);

  const tabs = useMemo(() => {
    return allIds.map((id) => byId.get(id)).filter((n): n is LocalNote => !!n && n.trashed === 0);
  }, [allIds, byId]);

  const orderedIds = useMemo(() => allIds.filter(id => {
    const target = parseViewTab(id);
    if (!target) return byId.get(id)?.trashed === 0;
    return target.view !== 'tasks' || !target.groupId || readMembership().live.has(id);
  }), [allIds, byId, readMembership]);

  /** Adds the ids that have no tab yet, in order, at the end. */
  const addTabs = useCallback((add: string[]) => {
    const { pinnedIds: curPinned } = latestRef.current;
    setState((prev) => {
      const fresh = add.filter((id, i) => (isItemId(id) || isViewTabId(id)) && !curPinned.has(id) && !prev.ids.includes(id) && add.indexOf(id) === i);
      return fresh.length === 0 ? prev : { ...prev, ids: [...prev.ids, ...fresh] };
    });
  }, []);

  /** Closes the named tabs. A pinned tab is skipped, so "close all" and "close
   *  others" can pass every id and still leave the pinned group alone. */
  const closeTabs = useCallback((close: string[]) => {
    const { pinnedIds: curPinned } = latestRef.current;
    setState((prev) => {
      const ids = prev.ids.filter((id) => curPinned.has(id) || prev.pinned.includes(id) || !close.includes(id));
      const kept = new Set([...curPinned, ...prev.pinned, ...ids]);
      const nextPair = prev.pair && kept.has(prev.pair.left) && kept.has(prev.pair.right) ? prev.pair : null;
      return { ...prev, ids, pair: nextPair };
    });
  }, []);

  /** The tab of `prev` changes to `next`, the way a browser tab changes
   *  page. With no `prev` (it is pinned, or has no tab) `next` gets a tab of
   *  its own at the end. An item that has a tab keeps it. */
  const followTab = useCallback((prev: string | null, next: string) => {
    const { pinnedIds: curPinned } = latestRef.current;
    if (curPinned.has(next)) return;
    setState((s) => {
      if (s.ids.includes(next)) return s;
      if (prev !== null && !isViewTabId(prev) && s.ids.includes(prev) && !curPinned.has(prev) && !s.pinned.includes(prev)) {
        // A side that showed `prev` shows `next` now, as its tab does.
        const nextPair = s.pair && { ...s.pair, left: s.pair.left === prev ? next : s.pair.left, right: s.pair.right === prev ? next : s.pair.right };
        return { ...s, ids: s.ids.map((x) => (x === prev ? next : x)), pair: nextPair };
      }
      return { ...s, ids: [...s.ids, next] };
    });
  }, []);

  /** Pinning moves a tab to the end of the pinned group, unpinning to the
   *  start of the rest, which is where a browser puts it. */
  const setPinned = useCallback((id: string, pin: boolean) => {
    const { pinned: curPinned, pinnedIds: curPinnedSet, tabIds: curTabIds, syncedPinned: synced, readMembership: readTabs } = latestRef.current;
    if (!curTabIds.has(id) || curPinnedSet.has(id) === pin) return;
    if (pin && isItemId(id) && readTabs().templates.has(id)) return;
    if (pin && curPinned.length >= MAX_PINNED_TABS) return;
    if (synced && isItemId(id)) {
      synced.onChange((prev) => {
        const cur = (hasPinnedTabsRegister(prev) ? readPinnedTabs(prev) : curPinned).filter(isItemId);
        if (pin) {
          if (cur.includes(id) || cur.length >= MAX_PINNED_TABS) return prev;
          return writePinnedTabs(prev, [...cur, id]);
        }
        if (!cur.includes(id)) return prev;
        return writePinnedTabs(prev, cur.filter((x) => x !== id));
      });
      setState((prev) => {
        const legacy = new Set(prev.pinned);
        const rest = prev.ids.filter((x) => x !== id && !legacy.has(x) && !curPinnedSet.has(x));
        const localPins = prev.pinned.filter(isViewTabId);
        return { ...prev, ids: pin ? [...localPins, ...rest] : [...localPins, id, ...rest], pinned: localPins };
      });
      return;
    }
    setState((prev) => {
      if (!prev.ids.includes(id) || prev.pinned.includes(id) === pin) return prev;
      const nextPinned = pin ? [...prev.pinned, id] : prev.pinned.filter((x) => x !== id);
      const rest = prev.ids.filter((x) => x !== id && !nextPinned.includes(x));
      return { ...prev, ids: pin ? [...nextPinned, ...rest] : [...nextPinned, id, ...rest], pinned: nextPinned };
    });
  }, []);

  /** A move never crosses the pinned boundary: the result is re-sorted into
   *  the two groups, so a tab dropped on the wrong side stays in its own. */
  const moveTab = useCallback((id: string, beforeId: string | null) => {
    const { pinned: curPinned, pinnedIds: curPinnedSet, tabIds: curTabIds, syncedPinned: synced } = latestRef.current;
    if (!curTabIds.has(id)) return;
    if (synced && curPinnedSet.has(id) && isItemId(id)) {
      synced.onChange((prev) => {
        const cur = (hasPinnedTabsRegister(prev) ? readPinnedTabs(prev) : curPinned).filter(isItemId);
        if (!cur.includes(id)) return prev;
        const without = cur.filter((x) => x !== id);
        const at = beforeId !== null && without.includes(beforeId) ? without.indexOf(beforeId) : without.length;
        const next = [...without.slice(0, at), id, ...without.slice(at)];
        return next.every((x, i) => x === cur[i]) ? prev : writePinnedTabs(prev, next);
      });
      return;
    }
    setState((prev) => {
      const rest = prev.ids.filter((x) => x !== id);
      const at = beforeId === null ? rest.length : synced && curPinnedSet.has(beforeId) && isItemId(beforeId)
        ? 0 : rest.indexOf(beforeId);
      if (!prev.ids.includes(id) || at < 0) return prev;
      const ids = [...rest.slice(0, at), id, ...rest.slice(at)];
      const nextPinned = ids.filter((x) => prev.pinned.includes(x));
      return {
        ...prev,
        ids: [...nextPinned, ...ids.filter((x) => !nextPinned.includes(x))],
        pinned: nextPinned,
      };
    });
  }, []);

  /** Sets or clears the pair. Both items get a tab here, so a pair never
   *  names an item without one. */
  const setPair = useCallback((nextPair: SidePair | null) => {
    const { pinnedIds: curPinned } = latestRef.current;
    setState((prev) => {
      if (nextPair === null) return prev.pair === null ? prev : { ...prev, pair: null };
      if (!canPair(nextPair.left, nextPair.right)) return prev;
      const missing = [nextPair.left, nextPair.right].filter((id) => !curPinned.has(id) && !prev.ids.includes(id));
      if (!missing.length && prev.pair?.left === nextPair.left && prev.pair.right === nextPair.right && prev.pair.layout === nextPair.layout) return prev;
      return { ...prev, ids: missing.length ? [...prev.ids, ...missing] : prev.ids, pair: nextPair };
    });
  }, []);

  return { tabs, orderedIds, tabIds, pinnedIds, pair, setPair, addTabs, followTab, closeTabs, setPinned, moveTab };
}

/**
 * "Open items in tabs": the tab you are on follows the item you open; a
 * pinned tab keeps its item. On by default, per device. The settings window
 * can be a second window, so the store also listens to `storage`.
 */
const OPEN_IN_TABS_KEY = 'privacynotes.ui.openItemsInTabs';
const OPEN_IN_TABS_EVENT = 'pn:open-items-in-tabs';

/** On unless this device turned it off: only an explicit '0' is off. */
export function readOpenInTabs(): boolean {
  try { return localStorage.getItem(OPEN_IN_TABS_KEY) !== '0'; } catch { return true; }
}

export function setOpenInTabs(next: boolean): void {
  try { localStorage.setItem(OPEN_IN_TABS_KEY, next ? '1' : '0'); } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event(OPEN_IN_TABS_EVENT));
}

function subscribeOpenInTabs(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === OPEN_IN_TABS_KEY) onChange(); };
  window.addEventListener('storage', onStorage);
  window.addEventListener(OPEN_IN_TABS_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(OPEN_IN_TABS_EVENT, onChange);
  };
}

export function useOpenItemsInTabs(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribeOpenInTabs, readOpenInTabs, () => true);
  return [on, setOpenInTabs];
}
