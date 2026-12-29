import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { LocalNote } from '../db';
import { createListeners } from '../listeners';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from '../localKey';
import { onLockWipe } from '../lockWipe';
import { meaningSearch, useMeaningIndexReady } from '../onDeviceAi';
import type { PassageHit } from '../search/semanticHost';
import { switcherFolderPaths, type SwitcherSearch } from './searchRows';
import { TEXT_LIMIT, TEXT_MIN, type QuickSwitcherProps, type Row } from './types';

const resets = createListeners();
onLockWipe(resets.notify);
onLocalDataKeyCleared(resets.notify);
onLocalDataKeyReplaced(resets.notify);

/**
 * The items a jump query finds by meaning alone, under the ones it finds by
 * their words, while smart search is on, among the items the word rows read
 * (no trashed item, no health-only journal day). A gated item (no body for
 * the switcher) is never scored. A reply for an older query is dropped.
 */
export function useMeaningRows(a: {
  on: boolean;
  q: string;
  search: SwitcherSearch;
  bodyOf: RefObject<QuickSwitcherProps['bodyOf']>;
  items: readonly Row[];
  textRows: readonly Row[];
  folders?: Parameters<typeof switcherFolderPaths>[0];
}): Row[] {
  const { on, q, bodyOf, items, textRows, folders } = a;
  const { live: notes, findLive } = a.search;
  const folderPaths = useMemo(() => switcherFolderPaths(folders), [folders]);
  // Never ready with Smart connections off, on a free plan or in the demo.
  const active = useMeaningIndexReady(on) && on && q.trim().length >= TEXT_MIN;
  const [reply, setReply] = useState<{ q: string; notes: LocalNote[]; hits: PassageHit[] } | null>(null);
  useEffect(() => {
    let current = true;
    setReply(null);
    const m = meaningSearch();
    if (!active || !m || m.readSearchMode() !== 'smart') return;
    const unsubscribe = resets.subscribe(() => {
      current = false;
      setReply(null);
    });
    void m.meaningHits({ query: q, pool: notes, sources: notes, isGated: (n) => bodyOf.current(n) === null, folderPaths, prune: false }).then((hits) => {
      if (current) setReply({ q, notes, hits });
    }, () => undefined);
    return () => { current = false; unsubscribe(); };
  }, [active, q, notes, bodyOf, folderPaths]);
  return useMemo(() => {
    if (!active || reply?.q !== q || reply.notes !== notes) return [];
    const taken = new Set([...items, ...textRows].flatMap((r) => (r.kind === 'item' || r.kind === 'text' ? [r.n.id] : [])));
    return reply.hits
      .flatMap((h): Row[] => {
        const n = findLive(h.noteId);
        return n && !taken.has(n.id) ? [{ kind: 'text', n, snippet: null, meaning: h.previewText }] : [];
      })
      .slice(0, TEXT_LIMIT);
  }, [active, reply, q, notes, findLive, items, textRows]).filter((row) => row.kind === 'text' && bodyOf.current(row.n) !== null);
}
