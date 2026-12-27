import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { LocalNote } from '../db';
import { suggestionPairKey } from '../relatedLoader';
import { DUPLICATE_CAP, type DuplicatePair } from './smartSuggest';

/**
 * In-memory session for "Find duplicate notes and bookmarks" (#1179, #1181).
 *
 * Kept outside Settings so tapping "Open both" can close Settings, show a
 * quick return bar while comparing the two notes and reuse the page until
 * its inputs change. Cleared when closed, dismissed, locked or signed out.
 */

/** Initial and incremental chunk size rendered in DuplicatesSheet (#1179). */
export const DUPLICATE_PAGE_SIZE = DUPLICATE_CAP;

export interface DuplicatePage {
  pairs: DuplicatePair[];
  total: number;
  eligible: ReadonlySet<string>;
  hidden: ReadonlySet<string>;
}

export interface DuplicatesSession {
  /** True while DuplicatesSheet is open. */
  open: boolean;
  /** The pair `[a, b]` opened via "Open both" while comparing outside the sheet. */
  comparing: readonly [string, string] | null;
  /** Cached note duplicate pairs from the last scan (`null` means scan needed). */
  notePairs: DuplicatePage | null;
  /** How many pairs are currently rendered in the list. */
  visibleCount: number;
  /** Monotonic counter bumped on each fresh open from Settings. */
  scanId: number;
}

const initialState = (scanId = 0): DuplicatesSession => ({
  open: false,
  comparing: null,
  notePairs: null,
  visibleCount: DUPLICATE_PAGE_SIZE,
  scanId,
});

let state: DuplicatesSession = initialState(0);
const listeners = new Set<() => void>();

function setState(next: DuplicatesSession): void {
  state = next;
  for (const l of listeners) l();
}

/** Open DuplicatesSheet from Settings with a fresh scan. */
export function openDuplicatesFresh(): void {
  setState({
    open: true,
    comparing: null,
    notePairs: null,
    visibleCount: DUPLICATE_PAGE_SIZE,
    scanId: state.scanId + 1,
  });
}

/** Store the result of the active scan so returning to the list is instant. */
export function cacheDuplicateNotePairs(scanId: number, pairs: DuplicatePage): void {
  if (state.scanId !== scanId) return;
  setState({ ...state, notePairs: pairs });
}

/** Reveal the next page of duplicate pairs. */
export function showMoreDuplicates(): void {
  setState({ ...state, visibleCount: state.visibleCount + DUPLICATE_PAGE_SIZE });
}

/** Close the sheet while comparing `[a, b]` in tabs, keeping cached results. */
export function startComparingDuplicates(a: string, b: string): void {
  setState({ ...state, open: false, comparing: [a, b] });
}

/** Jump straight back to the cached DuplicatesSheet. */
export function returnToDuplicates(): void {
  if (!state.comparing && !state.open) return;
  setState({ ...state, open: true, comparing: null });
}

/** End the duplicates session and drop all cached ids (close, dismiss, lock, sign-out). */
export function clearDuplicatesSession(): void {
  if (!state.open && !state.comparing && state.notePairs === null) return;
  setState(initialState(state.scanId + 1));
}

export function useDuplicatesSession(): DuplicatesSession {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Whether a note is live and eligible to appear in duplicate search results. */
export function isLiveDuplicateNote(n: LocalNote | undefined): n is LocalNote {
  return !!n && n.trashed !== 1 && n.deleted !== 1 && n.pinProtected !== 1;
}

/** Keep only pairs whose two notes are still live and not marked "Not duplicates". */
export function filterLiveDuplicatePairs(
  pairs: readonly DuplicatePair[],
  byId: ReadonlyMap<string, LocalNote>,
  hidden: ReadonlySet<string>,
): DuplicatePair[] {
  return pairs.filter(
    ({ a, b }) => isLiveDuplicateNote(byId.get(a)) && isLiveDuplicateNote(byId.get(b)) && !hidden.has(suggestionPairKey(a, b)),
  );
}

function isSubset(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size > b.size) return false;
  for (const key of a) if (!b.has(key)) return false;
  return true;
}

/** A partial page cannot tell how many off-screen pairs a dismissal or trash removed. */
export function useDuplicateScan(
  notes: readonly LocalNote[],
  hidden: ReadonlySet<string> | null,
  notePairs: DuplicatePage | null,
  effectiveVisible: number,
  scanId: number,
  onScanned?: (page: DuplicatePage) => void,
): void {
  const active = hidden !== null;
  const eligible = useMemo(() => !active ? null : new Set(notes.filter((n) =>
    isLiveDuplicateNote(n) && n.type !== 'journal' && n.type !== 'link').map((n) => n.id)), [notes, active]);
  const needsScan = useMemo(() => {
    if (!eligible || !hidden) return false;
    if (!notePairs) return true;
    // A complete result can filter removals locally, but cannot restore a pair it never saw.
    if (!isSubset(eligible, notePairs.eligible) || !isSubset(notePairs.hidden, hidden)) return true;
    if (notePairs.total === notePairs.pairs.length) return false;
    return effectiveVisible > notePairs.pairs.length ||
      notePairs.eligible.size !== eligible.size || notePairs.hidden.size !== hidden.size;
  }, [notePairs, eligible, hidden, effectiveVisible]);

  useEffect(() => {
    if (!needsScan || !hidden || !eligible) return;
    const stop = new AbortController();
    let total = 0;
    const save = (page: DuplicatePage) => {
      if (stop.signal.aborted) return;
      if (onScanned) onScanned(page);
      else cacheDuplicateNotePairs(scanId, page);
    };
    void import('../onDeviceAiModel')
      .then((m) => m.findDuplicates((id) => eligible.has(id), (a, b) => hidden.has(suggestionPairKey(a, b)),
        stop.signal, effectiveVisible, (n) => { total = n; }))
      .then((found) => save({ pairs: found.map((p) => ({ ...p, kind: 'note' })), total, eligible, hidden }))
      .catch(() => save({ pairs: [], total: 0, eligible, hidden }));
    return () => stop.abort();
  }, [scanId, needsScan, eligible, hidden, effectiveVisible, onScanned]);
}
