import { useLayoutEffect, useReducer } from 'react';
import type { LocalNote } from '../db';
import { meaningSearch, useMeaningIndexReady } from '../onDeviceAi';
import type { MarkdownSourceHandle } from '../MarkdownSourceEditor';

/**
 * The boot side of search by meaning: the hook that asks for the list, and
 * the source view a jump lands in. The rest (`meaningMerge.tsx`) loads with
 * the model, never on the boot path.
 */

/**
 * The list with its meaning hits merged in: the word matches at once, the
 * meaning reply when it lands. Only while the meaning index is ready, which
 * it never is with Smart connections off, on a free plan or in the demo.
 */
export function useMeaningMerge(
  query: string,
  pool: readonly LocalNote[],
  lexical: LocalNote[],
  sources: readonly LocalNote[],
  gatedIdsKey: string,
  folderPaths: ReadonlyMap<string, string>,
  on: boolean,
  day: string,
): LocalNote[] {
  const ready = useMeaningIndexReady();
  const [, landed] = useReducer((n: number) => n + 1, 0);
  const mode = meaningSearch()?.readSearchMode();
  useLayoutEffect(() => {
    meaningSearch()?.askMeaning(query, pool, sources, gatedIdsKey, folderPaths, on, ready, landed, day);
  }, [mode, ready, query, pool, sources, gatedIdsKey, folderPaths, on, day]);
  return meaningSearch()?.mergedFor(lexical, query, pool, gatedIdsKey, ready && on, day) ?? lexical;
}

/** The focused side's Markdown source view, while one is mounted (`useBodyFocus` sets it), for a passage jump. */
export const jumpSource: { current: MarkdownSourceHandle | null } = { current: null };
