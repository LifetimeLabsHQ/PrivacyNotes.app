import { useSyncExternalStore } from 'react';
import { createListeners } from '../listeners';

type QueryEngine = typeof import('../searchQuery');
type FuzzyEngine = typeof import('../searchFuzzy');

/**
 * The keys the structured list query reads (`tag:work`, `is:pinned`), lower
 * case. Any other `word:value` (a time, a web address) stays a plain word.
 */
export const QUERY_KEYS = [
  'tag', 'folder', 'type', 'title', 'body', 'place', 'is', 'has',
  'created', 'edited', 'updated', 'before', 'after', 'on',
] as const;
export type QueryKey = (typeof QUERY_KEYS)[number];

const KEY_TERM = new RegExp(`(?:^|[\\s(-])(?:${QUERY_KEYS.join('|')}):\\S`, 'iu');
const NEGATION = /(?:^|[\s(])-[\p{L}"“«(#]/u;
const OR_WORD = /(?:^|\s)OR(?:\s|$)/;
const GROUP = /(?:^|\s)\(/;
const MID_TAG = /\s#\p{L}/u;

/**
 * Whether a query needs the structured engine: a known key, a negated term, an
 * upper-case OR, a group, or a `#tag` after another word (`PR #123` stays words).
 * Anything else keeps the plain search at no extra cost, a leading `#` included.
 */
export function hasAdvancedQuerySyntax(query: string): boolean {
  return KEY_TERM.test(query) || NEGATION.test(query) || OR_WORD.test(query) || GROUP.test(query) || MID_TAG.test(query);
}

let queryEngine: QueryEngine | null = null;
let fuzzyEngine: FuzzyEngine | null = null;
let queryLoad: Promise<QueryEngine> | null = null;
let fuzzyLoad: Promise<FuzzyEngine> | null = null;
let version = 0;
let queryFailed = false;
let fuzzyFailed = false;

/** A failed import must leave the loading state even when the browser is offline. */
export function isSearchPending(query: string, fuzzyWanted: boolean): boolean {
  return (!queryEngine && !queryFailed && hasAdvancedQuerySyntax(query)) || (fuzzyWanted && !fuzzyEngine && !fuzzyFailed);
}
const listeners = createListeners();

function landed(): void {
  version += 1;
  listeners.notify();
}

/** The structured engine, loaded once in its own chunk. A failed load is tried again on the next ask. */
export function loadSearchQuery(): Promise<QueryEngine> {
  queryLoad ??= import('../searchQuery').then(
    (m) => {
      queryEngine = m;
      landed();
      return m;
    },
    (err: unknown) => {
      queryLoad = null;
      if (!queryFailed) {
        queryFailed = true;
        landed();
      }
      throw err;
    },
  );
  return queryLoad;
}

/** The close-match engine, loaded once in its own chunk, only when a search finds nothing. */
export function loadSearchFuzzy(): Promise<FuzzyEngine> {
  fuzzyLoad ??= import('../searchFuzzy').then(
    (m) => {
      fuzzyEngine = m;
      landed();
      return m;
    },
    (err: unknown) => {
      fuzzyLoad = null;
      if (!fuzzyFailed) {
        fuzzyFailed = true;
        landed();
      }
      throw err;
    },
  );
  return fuzzyLoad;
}

/** Start loading the structured engine; a render reads it once `useLazySearchVersion` moves. */
export function requestSearchQuery(): void {
  loadSearchQuery().catch(() => undefined);
}

/** Start loading the close-match engine. */
export function requestSearchFuzzy(): void {
  loadSearchFuzzy().catch(() => undefined);
}

export function searchQueryModule(): QueryEngine | null {
  return queryEngine;
}

export function searchFuzzyModule(): FuzzyEngine | null {
  return fuzzyEngine;
}

const currentVersion = () => version;

/**
 * A number that moves when either engine lands. A memo that reads an engine
 * lists it as a dependency, so it runs again with the engine in hand; its
 * other inputs are read fresh then, so a result for a query typed before the
 * load can never be shown for the one typed after.
 */
export function useLazySearchVersion(): number {
  return useSyncExternalStore(listeners.subscribe, currentVersion, currentVersion);
}

/** Whether a loaded structured query carries a positive top-level `key:value` filter (e.g. `has:totp`). */
export function useHasPositiveQueryFilter(query: string, key: QueryKey, value: string): boolean {
  useLazySearchVersion();
  const engine = query.trim() && hasAdvancedQuerySyntax(query) ? searchQueryModule() : null;
  if (!engine) return false;
  const target = value.toLowerCase();
  return engine.extractFilterChips(query).some((c) => !c.negated && c.key === key && c.value.toLowerCase() === target);
}

/**
 * The words of a query a person wants to see: the query itself when it is
 * plain, its positive text terms when it is structured (`tag:work
 * encryption` reads "encryption"), and nothing until the engine has loaded.
 */
export function positiveSearchText(query: string, field?: 'body' | 'title' | 'tag'): string {
  if (!hasAdvancedQuerySyntax(query)) return query;
  return queryEngine?.extractPositiveSearchText(query, field) ?? '';
}
