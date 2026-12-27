import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { highlightRanges, type TextMatch } from '../textMatch';

export type Mark = Pick<TextMatch, 'start' | 'end'> & Partial<Pick<TextMatch, 'ranges'>>;

function markedText(text: string, ranges: TextMatch['ranges'], from = 0) {
  if (!ranges.length) return text.slice(from);
  const parts: ReactNode[] = [];
  let cursor = from;
  for (const [start, end] of ranges) {
    if (end <= from) continue;
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<mark key={start} className="pn-search-mark">{text.slice(Math.max(from, start), end)}</mark>);
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

export function Highlighted({ text, mark, from }: { text: string; mark: Mark | null | undefined; from?: number }) {
  return mark ? markedText(text, mark.ranges ?? [[mark.start, mark.end]], from) : text;
}

type Fields = { query: string; title?: string; tag?: string };

function highlights({ query, title = query, tag = query }: Fields) {
  if (!query && !title && !tag) return null;
  const body = highlightRanges(query);
  return {
    query,
    body,
    title: title === query ? body : highlightRanges(title),
    tag: tag === query ? body : highlightRanges(tag),
  };
}

export const SearchHighlightContext = createContext<ReturnType<typeof highlights>>(null);

// Compile once for the visible results. Other lists and the open item keep their own scope.
export function SearchHighlights({ query, title, tag, children }: Fields & { children?: ReactNode }) {
  const value = useMemo(() => highlights({ query, title, tag }), [query, title, tag]);
  return <SearchHighlightContext.Provider value={value}>{children}</SearchHighlightContext.Provider>;
}

export function ResultText({ text, field = 'title', query }: { text: string; field?: 'title' | 'body' | 'tag'; query?: string }) {
  const match = useContext(SearchHighlightContext);
  const find = query === undefined ? match?.[field] : highlightRanges(query);
  return find ? markedText(text, find(text)) : text;
}
