import { useSyncExternalStore } from 'react';
import type { LocalNote } from '../db';
import { suggestionPairKey } from '../relatedLoader';
import type { DuplicatePair } from './smartSuggest';

/**
 * In-memory session for "Find duplicate notes and bookmarks" (#1179, #1181).
 *
 * Kept outside Settings so tapping "Open both" can close Settings, show a
 * quick return bar while comparing the two notes, and pop straight back to
 * the cached list (without re-scanning) when one note is trashed or the user
 * taps "Back to duplicates". Cleared when closed, dismissed, locked, or
 * signed out (`closePluginSheet` calls `clearDuplicatesSession`).
 */

/** Initial and incremental chunk size rendered in DuplicatesSheet (#1179). */
export const DUPLICATE_PAGE_SIZE = 50;

export interface DuplicatesSession {
  /** True while DuplicatesSheet is open. */
  open: boolean;
  /** The pair `[a, b]` opened via "Open both" while comparing outside the sheet. */
  comparing: readonly [string, string] | null;
  /** Cached note duplicate pairs from the last scan (`null` means scan needed). */
  notePairs: DuplicatePair[] | null;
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
export function cacheDuplicateNotePairs(scanId: number, pairs: DuplicatePair[]): void {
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
