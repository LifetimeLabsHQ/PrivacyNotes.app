import { useDeferredValue, useEffect, useMemo, type RefObject } from 'react';
import type { LocalNote } from '../db';
import type { SwitcherMode } from '../switcherQuery';
import { useToday } from '../ListGroupHeader';
import { intlLocale } from '../languages';
import { searchIndexReady } from '../search';
import { formNotesSnippet } from '../searchSnippets';
import { textHit } from '../switcherQuery';
import { hasAdvancedQuerySyntax, positiveSearchText, requestSearchFuzzy, searchFuzzyModule, searchQueryModule, useLazySearchVersion } from '../search/lazySearch';
import { useAttachmentRows } from './attachmentRows';
import { useMeaningRows } from './meaningRows';
import { buildTextRows, switcherFolderPaths, switcherSearch, type SwitcherSearch } from './searchRows';
import { SNIPPET_TYPES, TEXT_LIMIT, type QuickSwitcherProps, type Row } from './types';

type TextRowArgs = Parameters<typeof buildTextRows>[0];

export function useSwitcherSearch(notes: LocalNote[]) {
  const day = useToday();
  return useMemo(() => (void day, switcherSearch(notes)), [notes, day]);
}

/**
 * Search the selected Space using the list's engines. An exact hit in a file
 * takes precedence over a suggestion by meaning or a spelling correction.
 */
export function useFoundRows(a: {
  mode: SwitcherMode;
  actionsFor: TextRowArgs['actionsFor'];
  q: string;
  items: Row[];
  search: SwitcherSearch;
  titleOf: QuickSwitcherProps['titleOf'];
  bodyOf: RefObject<QuickSwitcherProps['bodyOf']>;
  folders?: TextRowArgs['folders'];
  isolated?: boolean;
}): Row[] {
  const { mode, actionsFor, q, items, search, titleOf, bodyOf, folders, isolated = false } = a;
  const lazySearchVersion = useLazySearchVersion();
  const readTextRows = useMemo(() => {
    void lazySearchVersion;
    const build = () => buildTextRows({ mode, actionsFor, q, items, search, titleOf, bodyOf: bodyOf.current, folders, isolated });
    const rows = build();
    // A PIN can expire without a new reader. Recheck only displayed hits, and
    // let structured queries keep matching public fields after a relock.
    const gated = (row: Row) => row.kind === 'text' && bodyOf.current(row.n) === null;
    const gates = rows.map(gated);
    return () => rows.some((row, i) => gated(row) !== gates[i]) ? build() : rows;
  }, [mode, actionsFor, q, items, search, titleOf, bodyOf, folders, isolated, lazySearchVersion]);
  const textRows = readTextRows();
  const on = mode === 'jump' && !actionsFor;
  const taken = useMemo(() => [...items, ...textRows], [items, textRows]);
  const fileRows = useAttachmentRows({ on: on && !isolated, q, search, bodyOf, taken, folders });
  const exact = useMemo(() => fileRows.length ? [...textRows, ...fileRows] : textRows, [textRows, fileRows]);
  const meaning = useMeaningRows({ on: on && !isolated, q, search, bodyOf, items, textRows: exact, folders });
  const deferred = useDeferredValue(q);
  const close = !isolated && on && !items.length && !exact.length && deferred === q && q.length >= 5
    && searchIndexReady() && (!hasAdvancedQuerySyntax(q) || !!searchQueryModule());
  useEffect(() => {
    if (close) requestSearchFuzzy();
  }, [close]);
  const suggestions = useMemo((): Row[] => {
    void lazySearchVersion;
    const engine = close && searchFuzzyModule();
    if (!engine) return [];
    const live = search.live.filter((n) => !n.deleted && bodyOf.current(n) !== null);
    const result = engine.recoverFuzzy(q, live, { folderPaths: switcherFolderPaths(folders) });
    if (!result) return [];
    const words = positiveSearchText(result.query);
    const correction = new Intl.ListFormat(intlLocale()).format(result.corrections.map((c) => c.matched));
    return result.notes.slice(0, TEXT_LIMIT).map((n) => {
      const body = bodyOf.current(n);
      const markdown = n.type === 'taskItem' || SNIPPET_TYPES.has(n.type);
      const snippet = body === null ? null
        : markdown ? (textHit(body, words, true)?.snippet ?? null)
        : formNotesSnippet(n, words);
      return { kind: 'text', n, correction, correctedQuery: result.query, snippet };
    });
  }, [close, lazySearchVersion, search, q, bodyOf, folders]);
  if (suggestions.length) return suggestions.filter((row) => row.kind === 'text' && bodyOf.current(row.n) !== null);
  return meaning.length ? [...exact, ...meaning] : exact;
}
