import type { LocalNote } from './db';
import { hasCJK } from './cjkSegment';
import { plainLine } from './plainLine';
import { gatedSearchCopy, indexedBodyText, indexedPlaceText } from './search';
import { filterByQuery, freeTextTerms, type QueryFilterOptions } from './searchQuery';
import { foldForMatch } from './textMatch';

/**
 * Close matches for a search that found nothing: each plain word of five
 * letters or more that no note holds is swapped for the nearest word the
 * caller's own list holds, by edit distance. Loaded in its own chunk, and
 * only by the notes list and Ninja.
 */
export interface FuzzyCorrection {
  /** The word as typed. */
  typed: string;
  /** The word it was read as, spelled as a note spells it. */
  matched: string;
}

export interface FuzzyResult {
  notes: LocalNote[];
  corrections: FuzzyCorrection[];
  /** The query with every correction made. */
  query: string;
}

const LETTERS_ONLY = /^[\p{L}\p{M}]+$/u;
const THAI = /\p{Script=Thai}/u;
const WORDS = /[\p{L}\p{M}]+/gu;

const lengthOf = (word: string) => [...word].length;

/** Whether a word may be read as a typo: letters only, five or more, in a script that spaces its words. */
export function fuzzyEligible(word: string): boolean {
  return LETTERS_ONLY.test(word) && !hasCJK(word) && !THAI.test(word) && lengthOf(word) >= 5;
}

/** How many edits a typed word may be from the word it means: one up to eight letters, two from nine. */
export function maxDistanceFor(word: string): 0 | 1 | 2 {
  if (!fuzzyEligible(word)) return 0;
  return lengthOf(word) >= 9 ? 2 : 1;
}

/**
 * Edits between two words, a swap of two neighbours counting as one; any
 * count over `max` comes back as `max + 1`, found early.
 */
export function damerauLevenshtein(a: string, b: string, max: number): number {
  const s = [...a];
  const t = [...b];
  if (Math.abs(s.length - t.length) > max) return max + 1;
  let prev2: number[] = [];
  let prevBest = 0;
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) d = Math.min(d, prev2[j - 2]! + 1);
      row.push(d);
      if (d < best) best = d;
    }
    if (best > max && prevBest > max) return max + 1;
    prevBest = best;
    prev2 = prev;
    prev = row;
  }
  return Math.min(prev[t.length]!, max + 1);
}

type Vocab = { body: string; trackers: unknown; words: Map<string, string> };
const vocabCache = [new WeakMap<LocalNote, Vocab>(), new WeakMap<LocalNote, Vocab>()];

/** A note's words, folded, each with its own spelling: read from its gated copy when gated, never a vault secret. */
function vocabularyOf(n: LocalNote, gated: boolean): Map<string, string> {
  const cache = vocabCache[gated ? 1 : 0]!;
  const hit = cache.get(n);
  if (hit && hit.body === n.body && hit.trackers === n.trackers) return hit.words;
  const safe = gated ? gatedSearchCopy(n) : n;
  const words = new Map<string, string>();
  // Corrections print the original spelling in the list. Apply the same spoiler mask as a snippet.
  const body = indexedBodyText(safe);
  const visible = body.includes('|') ? body.split('\n').map(plainLine).join('\n') : body;
  for (const text of [safe.title, visible, ...safe.tags, indexedPlaceText(safe)]) {
    for (const m of text.matchAll(WORDS)) {
      const folded = foldForMatch(m[0]);
      if (lengthOf(folded) >= 3 && !words.has(folded)) words.set(folded, m[0]);
    }
  }
  cache.set(n, { body: n.body, trackers: n.trackers, words });
  return words;
}

/**
 * The close-match pass over `list`, the caller's own scope and its only
 * vocabulary. Quoted, negated, short and numeric words stay as typed. Null
 * when nothing needed a correction or the corrected query lists nothing; a
 * correction is reported only for a word a listed note holds.
 */
export function recoverFuzzy(query: string, list: readonly LocalNote[], scope: QueryFilterOptions = {}): FuzzyResult | null {
  const terms = freeTextTerms(query).filter((t) => fuzzyEligible(t.raw));
  if (terms.length === 0) return null;
  const isGated = scope.isGated;
  const vocab = new Map<string, { spelling: string; count: number }>();
  for (const n of list) {
    for (const [folded, spelling] of vocabularyOf(n, Boolean(isGated?.(n)))) {
      const seen = vocab.get(folded);
      if (seen) seen.count += 1;
      else vocab.set(folded, { spelling, count: 1 });
    }
  }
  const swaps: Array<{ start: number; end: number; typed: string; folded: string; spelling: string }> = [];
  for (const term of terms) {
    const folded = foldForMatch(term.raw);
    let known = false;
    for (const word of vocab.keys()) {
      if (word.includes(folded)) {
        known = true;
        break;
      }
    }
    if (known) continue;
    const max = maxDistanceFor(term.raw);
    let best: { word: string; d: number; count: number } | null = null;
    for (const [word, info] of vocab) {
      if (!LETTERS_ONLY.test(word)) continue;
      const d = damerauLevenshtein(folded, word, max);
      if (d > max) continue;
      if (!best || d < best.d || (d === best.d && (info.count > best.count || (info.count === best.count && word < best.word)))) {
        best = { word, d, count: info.count };
      }
    }
    if (best) swaps.push({ start: term.start, end: term.end, typed: term.raw, folded: best.word, spelling: vocab.get(best.word)!.spelling });
  }
  if (swaps.length === 0) return null;
  let corrected = query;
  for (const s of [...swaps].sort((a, b) => b.start - a.start)) corrected = `${corrected.slice(0, s.start)}${s.spelling}${corrected.slice(s.end)}`;
  const notes = filterByQuery(corrected, list, { ...scope, rank: undefined });
  if (notes.length === 0) return null;
  const corrections = swaps
    .filter((s) => notes.some((n) => vocabularyOf(n, Boolean(isGated?.(n))).has(s.folded)))
    .map((s) => ({ typed: s.typed, matched: s.spelling }));
  return corrections.length > 0 ? { notes, corrections, query: corrected } : null;
}
