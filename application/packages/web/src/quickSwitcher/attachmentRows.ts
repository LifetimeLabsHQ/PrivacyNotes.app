import { useCallback, useMemo, type RefObject } from 'react';
import type { LocalNote } from '../db';
import { attachmentSearch, useAttachmentIndexOn, useFileText } from '../search/attachmentSearch';
import { switcherFolderPaths, type SwitcherSearch } from './searchRows';
import { TEXT_LIMIT, TEXT_MIN, type QuickSwitcherProps, type Row } from './types';

/**
 * The items a jump query finds by the text of their files, under the ones it
 * finds otherwise, while search inside files is on, among the items the word
 * rows read (no trashed item, no health-only journal day). A gated item (no
 * body for the switcher) is never read; the index checks every other rule.
 */
export function useAttachmentRows(a: {
  on: boolean;
  q: string;
  search: SwitcherSearch;
  bodyOf: RefObject<QuickSwitcherProps['bodyOf']>;
  taken: readonly Row[];
  folders?: Parameters<typeof switcherFolderPaths>[0];
}): Row[] {
  const { on, q, bodyOf, taken, folders } = a;
  const { live: notes, findLive } = a.search;
  const folderPaths = useMemo(() => switcherFolderPaths(folders), [folders]);
  const active = useAttachmentIndexOn(on) && on && q.trim().length >= TEXT_MIN;
  const isGated = useCallback((n: LocalNote) => bodyOf.current(n) === null, [bodyOf]);
  const version = useFileText(active, notes, isGated);
  return useMemo(() => {
    void version;
    const m = attachmentSearch();
    if (!active || !m) return [];
    const shown = new Set(taken.flatMap((r) => (r.kind === 'item' || r.kind === 'text' ? [r.n.id] : [])));
    return [...m.attachmentHits(q, notes, { isGated, folderPaths })]
      .flatMap(([id, hit]): Row[] => {
        const n = findLive(id);
        return n && !shown.has(id) ? [{ kind: 'text', n, snippet: hit.snippet, attachment: m.hitLabel(hit), blobId: hit.blobId }] : [];
      })
      .slice(0, TEXT_LIMIT);
  }, [active, version, q, notes, findLive, isGated, taken, folderPaths]).filter((row) => row.kind === 'text' && !isGated(row.n));
}
