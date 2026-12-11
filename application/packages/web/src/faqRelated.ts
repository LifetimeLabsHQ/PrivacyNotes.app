/**
 * Which questions a FAQ leaf lists as related. Scored from the ENGLISH catalog
 * only, so every locale shows the same ids. Build time, in Node: import only
 * import-free modules (`relatedCore.ts`).
 */

import { cosine, documentFrequencies, termCounts, termVector } from './relatedCore.ts';

type Entry = { q: string; a: string[] };
type Row = { id: string; group: string };

/** How many related questions a leaf lists. */
export const RELATED_COUNT = 6;

// Score weights. A link outranks any word overlap short of a near-duplicate.
const LINK_ONE_WAY = 0.35;
const LINK_BOTH_WAYS = 0.5;
const SAME_GROUP = 0.05;

const LINK = /\]\(\/help\/([a-z0-9-]+)\/?\)/g;

// Words too common in English to say anything about a topic. Product words
// such as "notes" or "settings" are left to the IDF weighting.
const STOP = new Set(
  ('the and for are but not you your yours with that this from have has had was were will would can could ' +
    'into onto out over under than then them they their there these those what when where which while who whom ' +
    'why how all any each every one two its it\'s also only just more most less such some same other own very ' +
    'about after again before between both does done doing down off once our ours too until upon via yet nor ' +
    'there here because being been get gets got make makes made like way ever never always still even much many')
    .split(' ')
);

function tokens(text: string): string[] {
  return text
    .replace(/\]\([^)]*\)/g, ']') // drop link targets, keep link text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

function links(e: Entry): Set<string> {
  const out = new Set<string>();
  for (const par of e.a) for (const m of par.matchAll(LINK)) if (m[1]) out.add(m[1]);
  return out;
}

/**
 * The related ids for every entry, best first. `rows` gives the page order,
 * which also breaks ties, and the group of each entry. Entries without a
 * question are skipped, as the leaf pages skip them.
 */
export function relatedFaq(rows: ReadonlyArray<Row>, entries: Record<string, Entry | undefined>): Map<string, string[]> {
  const present = rows.flatMap((r, order) => {
    const e = entries[r.id];
    return e?.q ? [{ id: r.id, group: r.group, order, e, links: links(e) }] : [];
  });

  // Term frequencies (the question counted twice), then unit-length TF-IDF vectors.
  const tfs = present.map(({ e }) => termCounts([...tokens(e.q), ...tokens(e.q), ...tokens(e.a.join(' '))]));
  const df = documentFrequencies(tfs);
  const nodes = present.map((node, i) => ({ ...node, vec: termVector(tfs[i]!, df, present.length) }));

  const result = new Map<string, string[]>();
  for (const a of nodes) {
    const scored = nodes
      .filter((b) => b !== a)
      .map((b) => {
        let score = cosine(a.vec, b.vec);
        const there = a.links.has(b.id);
        const back = b.links.has(a.id);
        if (there && back) score += LINK_BOTH_WAYS;
        else if (there || back) score += LINK_ONE_WAY;
        if (a.group === b.group) score += SAME_GROUP;
        return { id: b.id, score, order: b.order };
      });
    scored.sort((x, y) => y.score - x.score || x.order - y.order);
    result.set(a.id, scored.slice(0, RELATED_COUNT).map((s) => s.id));
  }
  return result;
}
