import type { LocalNote } from '../db';
import { parseSearchQuery } from '../textMatch';
import { extractPositiveSearchText, filterByStructuralQuery, hasAdvancedQuerySyntax } from '../searchQuery';
import { isPassageSource } from './passageChunker';
import { searchPassages, syncPassages, type PassageHit } from './semanticHost';

export { retainPassages, wipeSemanticIndex, type PassageHit } from './semanticHost';

/**
 * Search by meaning merged into the list search: loaded on the first smart
 * search, never on the boot path.
 */

/** The k of reciprocal rank fusion. */
const RRF_K = 60;

/**
 * The notes a query may score by meaning: the list's own pool (space, pillar,
 * folder, tag, Other toggles), never a gated or unread one, and only those its
 * filters keep: `tag:work budget` scores notes tagged work, "budget" by meaning,
 * and `budget OR tag:work` every note, its plain words read as true.
 */
export function semanticCandidates(
  query: string,
  pool: readonly LocalNote[],
  isGated: (n: LocalNote) => boolean,
  folderPaths?: ReadonlyMap<string, string>,
): LocalNote[] {
  const open = pool.filter((n) => isPassageSource(n, isGated));
  if (!hasAdvancedQuerySyntax(query) && !parseSearchQuery(query).some((term) => term.quoted)) return open;
  return filterByStructuralQuery(query, open, { isGated, folderPaths });
}

/** The meaning hits of a query among its candidates, after the passages caught up with `sources`. */
export async function meaningHits(a: {
  query: string;
  pool: readonly LocalNote[];
  sources: readonly LocalNote[];
  isGated: (n: LocalNote) => boolean;
  folderPaths?: ReadonlyMap<string, string>;
  /** False when `sources` is not every live item (the quick switcher's): the rest stay indexed. */
  prune?: boolean;
}): Promise<PassageHit[]> {
  const words = hasAdvancedQuerySyntax(a.query) ? extractPositiveSearchText(a.query) : a.query;
  if (!words.trim()) return [];
  await syncPassages(a.sources, a.isGated, a.prune);
  return searchPassages(words, semanticCandidates(a.query, a.pool, a.isGated, a.folderPaths).map((n) => n.id));
}

/**
 * Weighted reciprocal rank fusion, word matches first: 2 / (60 + word rank)
 * plus 1 / (60 + meaning rank), so a note both find rises among the word
 * matches. A note found by meaning alone comes after every word match and
 * carries its passage for the row to show.
 */
export function mergeHybrid(
  lexical: readonly LocalNote[],
  hits: readonly PassageHit[],
  pool: readonly LocalNote[],
): { notes: LocalNote[]; passages: Map<string, PassageHit> } {
  const fused = new Map<string, number>();
  lexical.forEach((n, i) => fused.set(n.id, 2 / (RRF_K + i + 1)));
  hits.forEach((h, i) => {
    const lex = fused.get(h.noteId);
    if (lex !== undefined) fused.set(h.noteId, lex + 1 / (RRF_K + i + 1));
  });
  const byId = new Map(pool.map((n) => [n.id, n]));
  const passages = new Map<string, PassageHit>();
  const meaningOnly: LocalNote[] = [];
  for (const h of hits) {
    const n = byId.get(h.noteId);
    if (!n || fused.has(h.noteId)) continue;
    passages.set(h.noteId, h);
    meaningOnly.push(n);
  }
  const words = [...lexical].sort((x, y) => fused.get(y.id)! - fused.get(x.id)!);
  return { notes: [...words, ...meaningOnly], passages };
}
