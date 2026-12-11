/**
 * Find and replace over the Markdown source view's raw text: the rich editor's
 * match rule (editorSearch.ts is a ProseMirror plugin, no use in a textarea) on
 * a plain string. Literal query, case-insensitive unless asked, no regex.
 */

export type TextMatch = { from: number; to: number };

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Every match of `query` in `text`, in order, never overlapping. */
export function findTextMatches(text: string, query: string, caseSensitive: boolean): TextMatch[] {
  if (!query) return [];
  const re = new RegExp(escapeRegExp(query), caseSensitive ? 'g' : 'gi');
  const out: TextMatch[] = [];
  for (const m of text.matchAll(re)) out.push({ from: m.index, to: m.index + m[0].length });
  return out;
}

/** `text` with every match replaced by `replacement`, taken literally. */
export function replaceAllText(text: string, matches: readonly TextMatch[], replacement: string): string {
  let out = '';
  let at = 0;
  for (const m of matches) {
    out += text.slice(at, m.from) + replacement;
    at = m.to;
  }
  return out + text.slice(at);
}
