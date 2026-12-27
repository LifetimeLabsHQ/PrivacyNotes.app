import { graphemesOf } from './clipText';
import { onSessionWipe } from './localKey';
import { arabicSpacing, withoutArabicArticle } from './arabicFold';
import { ASCII_ONLY, foldText } from './textFold';
import { ARABIC_LETTER } from './textDirection';

/**
 * One match of a query in a text. `rank` says where it starts: 3 at the start
 * of the text, 2 at the start of a word, 1 inside a word. `start` and `end`
 * locate the best hit in the original text. `ranges` lazily returns all hits.
 */
export type TextMatch = {
  rank: 1 | 2 | 3;
  start: number;
  end: number;
  ranges: ReadonlyArray<readonly [number, number]>;
};

/** Whether the whole query also matched as one contiguous phrase. */
export type TextTermsMatch = TextMatch & { exactPhrase: boolean };

export type SearchQueryTerm = {
  /** Raw term text, without surrounding quotes. */
  raw: string;
  /** Folded, whitespace-collapsed, trimmed form. */
  folded: string;
  /** True when enclosed in quotes ("exact phrase"). */
  quoted: boolean;
};

const WHITESPACE_RUN = /\s+/g;
const WHITESPACE = /\s/;
/** A letter, a digit or a combining mark: a character inside a word. */
export const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;
const LETTER_OR_MARK = /[\p{L}\p{M}]/u;
const COMBINING_MARK = /\p{M}/u;
const PURE_WORD = /^[\p{L}\p{N}\p{M}]+$/u;
const QUERY_TOKEN = /(?:^|(?<=\s))(?:"([^"]*)"|“([^”]*)”|«([^»]*)»)(?=$|\s)|(\S+)/g;
const REGEX_META = /[.*+?^${}()|[\]\\]/g;
const COMPOUND_MIN_UNITS = 4;
const COMPOUND_MAX_UNITS = 24;

// A filter runs on every keystroke, and the Tasks pillar matches whole note
// bodies, so a long text is folded once and remembered. The memo forgets
// everything at once when it is full, so it never grows past its limit.
const LONG_TEXT = 1000;
const REMEMBERED_TEXTS = 500;
const remembered = new Map<string, string>();

export function clearTextMatches(): void { remembered.clear(); }
onSessionWipe(clearTextMatches);

/**
 * What a match compares: the fold, with every run of whitespace as one space.
 * Exported for a caller that keeps folded copies of its own, which the notes
 * list does for the matches inside a word (`search.ts`).
 */
export function foldForMatch(text: string): string {
  return foldText(text).replace(WHITESPACE_RUN, ' ');
}

function foldedText(text: string): string {
  if (text.length < LONG_TEXT) return foldForMatch(text);
  let folded = remembered.get(text);
  if (folded === undefined) {
    if (remembered.size >= REMEMBERED_TEXTS) remembered.clear();
    folded = foldForMatch(text);
    remembered.set(text, folded);
  }
  return folded;
}

/** The character that ends at `i`, with a surrogate pair kept whole. */
function charBefore(s: string, i: number): string {
  if (i <= 0) return '';
  const low = s.charCodeAt(i - 1);
  if (low >= 0xdc00 && low <= 0xdfff && i >= 2) {
    const high = s.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return s.slice(i - 2, i);
  }
  return s.charAt(i - 1);
}

function charFrom(s: string, i: number): string {
  const code = s.codePointAt(i);
  return code === undefined ? '' : String.fromCodePoint(code);
}

/**
 * Whether `at` follows an article that the index strips from the word it
 * starts, so "امان" starts a word in "الأمان" here as it does in the index.
 */
function afterArabicArticle(folded: string, at: number): boolean {
  if (!ARABIC_LETTER.test(charBefore(folded, at))) return false;
  let start = at;
  for (let ch = charBefore(folded, start); ch && WORD_CHAR.test(ch); ch = charBefore(folded, start)) start -= ch.length;
  let end = at;
  for (let ch = charFrom(folded, end); ch && WORD_CHAR.test(ch); ch = charFrom(folded, end)) end += ch.length;
  const word = folded.slice(start, end);
  const bare = withoutArabicArticle(word);
  return bare !== null && start + word.length - bare.length === at;
}

function startsWord(folded: string, at: number): boolean {
  return !WORD_CHAR.test(charBefore(folded, at)) || afterArabicArticle(folded, at);
}

function rankAt(folded: string, at: number): 1 | 2 | 3 {
  // Leading whitespace, already one space, does not count.
  if (at === (folded.charCodeAt(0) === 32 ? 1 : 0)) return 3;
  return startsWord(folded, at) ? 2 : 1;
}

// A split Arabic word can lose letter joining, so keep the whole word in the mark.
function wholeWord(text: string, start: number, end: number): [number, number] {
  if (ARABIC_LETTER.test(text.slice(start, end))) {
    for (let ch = charBefore(text, start); ch && LETTER_OR_MARK.test(ch); ch = charBefore(text, start)) start -= ch.length;
    for (let ch = charFrom(text, end); ch && LETTER_OR_MARK.test(ch); ch = charFrom(text, end)) end += ch.length;
  }
  return [start, Math.max(start, end)];
}

// Project sorted, merged hits back to the original spelling in one walk. A fold
// can expand a grapheme (ß becomes ss) or collapse whitespace between hits.
function originalRanges(text: string, folded: string, spans: Array<readonly [number, number]>) {
  if (!spans.length || (folded.length === text.length && ASCII_ONLY.test(text))) return spans;
  const out: Array<readonly [number, number]> = [];
  let start = -1;
  let emitted = 0;
  let inSpace = false;
  for (const { segment, index } of graphemesOf(text)) {
    let length = 0;
    for (const ch of foldText(segment)) {
      const space = WHITESPACE.test(ch);
      if (space && inSpace) continue;
      inSpace = space;
      length += space ? 1 : ch.length;
    }
    if (length === 0) continue;
    emitted += length;
    while (out.length < spans.length && emitted > spans[out.length]![0]) {
      if (start < 0) start = index;
      if (emitted < spans[out.length]![1]) break;
      out.push(wholeWord(text, start, index + segment.length));
      start = -1;
    }
    if (out.length === spans.length) break;
  }
  while (out.length < spans.length) {
    out.push(wholeWord(text, start < 0 ? Math.min(spans[out.length]![0], text.length) : start, text.length));
    start = -1;
  }
  return mergeRanges(out);
}

// Most lists only filter, so the offsets are worked out on the first read.
function located(text: string, folded: string, needle: string, strict: boolean, hit: { from: number; to: number; rank: TextMatch['rank'] }): TextMatch {
  const { from, to, rank } = hit;
  let range: readonly [number, number] | undefined;
  const bounds = () => (range ??= originalRanges(text, folded, [[from, to]])[0]!);
  return {
    rank,
    get start() {
      return bounds()[0];
    },
    get end() {
      return bounds()[1];
    },
    get ranges() {
      return originalRanges(text, folded, mergeRanges([...literalHits(folded, needle, strict)]));
    },
  };
}

/**
 * The one matcher for every list that is not the notes index. The query folds
 * once, here, and a text matches when its fold holds the whole query as one
 * piece, anywhere: several words are one phrase, and a word inside a word
 * counts ("wagen" finds "Einkaufswagen"). Both sides go through `foldText`,
 * with each run of whitespace as one space and the query trimmed. The match
 * reported is the one with the best rank, the first of those. Chinese,
 * Japanese and Thai are not split into words, so a match inside a run of
 * their letters ranks 1. A query that folds to nothing matches nothing; an
 * empty query is the caller's to handle, and a list shows every item for it.
 */
export function textMatcher(query: string, strict = false): (text: string) => TextMatch | null {
  const needle = foldForMatch(query).trim();
  if (!needle) return () => null;
  return (text) => {
    const folded = foldedText(text);
    const span = findInFolded(folded, needle, strict);
    if (!span) return null;
    return located(text, folded, needle, strict, span);
  };
}

function* occurrences(text: string, needle: string) {
  if (!needle) return;
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
    yield [i, i + needle.length] as const;
  }
}

// A space preserves offsets. Joining Persian words requires mapping every
// removed half-space back to its original position before marking the hit.
function* halfSpaceRanges(text: string, needle: string) {
  const spaced = arabicSpacing(text, ' ');
  yield* occurrences(spaced, arabicSpacing(needle, ' '));
  const joined = arabicSpacing(text, '');
  const target = arabicSpacing(needle, '');
  if ((joined === text && target === needle) || !joined.includes(target)) return;
  const positions: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === spaced[i]) positions.push(i);
  }
  for (const [from, to] of occurrences(joined, target)) yield [positions[from]!, positions[to - 1]! + 1] as const;
}

function halfSpaceHit(text: string, needle: string) {
  if (!text.includes('\u200c') && !needle.includes('\u200c')) return null;
  const hit = halfSpaceRanges(text, needle).next().value;
  return hit ? { from: hit[0], to: hit[1], rank: rankAt(text, hit[0]) } : null;
}

function findInFolded(folded: string, needle: string, strict = false): { from: number; to: number; rank: 1 | 2 | 3 } | null {
  let at = folded.indexOf(needle);
  if (at < 0) return strict ? null : halfSpaceHit(folded, needle);
  let best = at;
  let rank = rankAt(folded, at);
  while (rank === 1) {
    at = folded.indexOf(needle, at + 1);
    if (at < 0) break;
    if (startsWord(folded, at)) {
      best = at;
      rank = 2;
    }
  }
  return { from: best, to: best + needle.length, rank };
}

/**
 * Parse a search query into terms: matched quoted phrases ("...", “...”, «...»)
 * stay one exact phrase term (`quoted: true`), and unquoted words split on
 * whitespace. Single-word punctuated tokens ("encrypted-images", "crypto.ts")
 * remain one term; lone unmatched quotes stay literal ("5\" screen").
 */
export function parseSearchQuery(query: string): SearchQueryTerm[] {
  const out: SearchQueryTerm[] = [];
  const seen = new Set<string>();
  QUERY_TOKEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = QUERY_TOKEN.exec(query)) !== null) {
    const quotedText = m[1] ?? m[2] ?? m[3];
    const quoted = quotedText !== undefined;
    const raw = (quoted ? quotedText : m[4]!).trim();
    const folded = foldForMatch(raw).trim();
    if (!folded) continue;
    const key = `${quoted ? 'q' : 't'}:${folded}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ raw, folded, quoted });
  }
  return out;
}

/**
 * Matches a single pure-word folded term split across two consecutive whole
 * words on one line (space, hyphen or underscore): "cleanup" finds "clean up",
 * "clean-up" and "clean_up", while whole-word boundaries prevent "cats" from
 * matching "cat sat". Never crosses a newline.
 */
function compoundSplitRegex(foldedTerm: string): RegExp | null {
  if (!PURE_WORD.test(foldedTerm)) return null;
  const units: string[] = [];
  for (const ch of foldedTerm) {
    if (COMBINING_MARK.test(ch) && units.length > 0) units[units.length - 1] += ch;
    else units.push(ch);
  }
  if (units.length < COMPOUND_MIN_UNITS || units.length > COMPOUND_MAX_UNITS) return null;
  const alts: string[] = [];
  for (let i = 1; i < units.length; i++) {
    const left = units.slice(0, i).join('').replace(REGEX_META, '\\$&');
    const right = units.slice(i).join('').replace(REGEX_META, '\\$&');
    alts.push(`${left}[ \\-_]+${right}`);
  }
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])(?:${alts.join('|')})(?![\\p{L}\\p{N}\\p{M}])`, 'u');
}

type CompiledTerm = {
  term: SearchQueryTerm;
  compound: RegExp | null;
  /** Exact necessary condition for a single-split compound match: at least one
   *  half of the folded term must appear contiguously inside the text. */
  compoundHalfA: string;
  compoundHalfB: string;
};

function compileTerms(query: string): CompiledTerm[] {
  return parseSearchQuery(query).map((term) => {
    const compound = term.quoted ? null : compoundSplitRegex(term.folded);
    if (!compound) return { term, compound: null, compoundHalfA: '', compoundHalfB: '' };
    const mid = Math.floor(term.folded.length / 2);
    return {
      term,
      compound,
      compoundHalfA: term.folded.slice(0, mid),
      compoundHalfB: term.folded.slice(mid),
    };
  });
}

function possibleCompound(folded: string, c: CompiledTerm) {
  return c.compound && (folded.includes(c.compoundHalfA) || folded.includes(c.compoundHalfB)) ? c.compound : null;
}

function matchesCompound(folded: string, c: CompiledTerm): boolean {
  if (!c.term.quoted && halfSpaceHit(folded, c.term.folded)) return true;
  return possibleCompound(folded, c)?.test(folded) ?? false;
}

function matchCompiledInFolded(
  folded: string,
  compiled: CompiledTerm,
): { from: number; to: number; rank: 1 | 2 | 3; direct: boolean } | null {
  const direct = findInFolded(folded, compiled.term.folded, compiled.term.quoted);
  if (direct) return { ...direct, direct: true };
  const hit = possibleCompound(folded, compiled)?.exec(folded);
  if (!hit) return null;
  return { from: hit.index, to: hit.index + hit[0].length, rank: rankAt(folded, hit.index), direct: false };
}

function mergeRanges(spans: Array<readonly [number, number]>): Array<readonly [number, number]> {
  if (spans.length <= 1) return spans;
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out: Array<readonly [number, number]> = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const [start, end] = sorted[i]!;
    const prev = out[out.length - 1]!;
    if (start <= prev[1]) out[out.length - 1] = [prev[0], Math.max(prev[1], end)];
    else out.push([start, end]);
  }
  return out;
}

function* literalHits(folded: string, needle: string, strict: boolean) {
  yield* occurrences(folded, needle);
  if (!strict && (folded.includes('\u200c') || needle.includes('\u200c'))) yield* halfSpaceRanges(folded, needle);
}

// Terms can land in different fields. Collect every occurrence in the displayed
// field without changing which hit ranks the result or anchors its snippet.
function fieldRanges(text: string, folded: string, terms: CompiledTerm[]) {
  const spans: Array<readonly [number, number]> = [];
  for (const c of terms) {
    const needle = c.term.folded;
    const compound = possibleCompound(folded, c);
    for (const span of literalHits(folded, needle, c.term.quoted)) spans.push(span);
    if (compound) {
      for (const m of folded.matchAll(new RegExp(compound.source, 'gu'))) spans.push([m.index, m.index + m[0].length]);
    }
  }
  return originalRanges(text, folded, mergeRanges(spans));
}

export function highlightRanges(query: string) {
  const terms = compileTerms(query);
  return (text: string) => terms.length ? fieldRanges(text, foldedText(text), terms) : [];
}

// Keep the ranked hit in view. Only the original text can match, never the ellipses.
export function matchWindow(line: string, query: string, hit: TextMatch, side: number) {
  const from = Math.max(0, hit.start - side);
  const to = Math.min(line.length, hit.end + side);
  const head = from > 0 ? '...' : '';
  const visible = line.slice(from, to);
  const ranges = highlightRanges(query)(visible).map(([a, b]) => [a + head.length, b + head.length] as const);
  return {
    text: `${head}${visible}${to < line.length ? '...' : ''}`,
    start: hit.start - from + head.length,
    end: hit.end - from + head.length,
    ranges,
  };
}

function locatedMany(
  text: string,
  folded: string,
  terms: CompiledTerm[],
  spans: ReadonlyArray<{ from: number; to: number }>,
  rank: 1 | 2 | 3,
  exactPhrase: boolean,
): TextTermsMatch {
  let resolved: Array<readonly [number, number]> | undefined;
  let highlights: TextTermsMatch['ranges'] | undefined;
  const getRanges = () =>
    (resolved ??= originalRanges(text, folded, mergeRanges(spans.map((s) => [s.from, s.to]))));
  return {
    rank,
    exactPhrase,
    get start() {
      return getRanges()[0]![0];
    },
    get end() {
      return getRanges()[0]![1];
    },
    get ranges() {
      return highlights ??= fieldRanges(text, folded, terms);
    },
  };
}

/**
 * Fast predicate over already-folded text: every term must match (quoted terms
 * literally on one line, unquoted words allowing two-word compound splits).
 * Optional `rankTerm` orders checks rarest-first (by index df).
 */
export function buildFoldedTermsPredicate(
  query: string,
  rankTerm?: (foldedTerm: string) => number,
): ((folded: string) => boolean) | null {
  const compiled = compileTerms(query);
  if (compiled.length === 0) return null;
  const ordered = [...compiled].sort((a, b) => {
    if (rankTerm) {
      const ra = rankTerm(a.term.folded);
      const rb = rankTerm(b.term.folded);
      if (ra !== rb) return ra - rb;
    }
    return Number(b.term.quoted) - Number(a.term.quoted) || b.term.folded.length - a.term.folded.length;
  });
  return (folded) => {
    for (const c of ordered) {
      if (folded.includes(c.term.folded)) continue;
      if (!matchesCompound(folded, c)) return false;
    }
    return true;
  };
}

/**
 * Multi-term matcher for one text string (titles, filenames, labels): every
 * parsed term must match, in any order, with exact contiguous phrases marked
 * `exactPhrase: true` and compound splits ("cleanup" -> "Clean Up") matched
 * for unquoted words. Quoted terms stay exact.
 */
export function textTermsMatcher(query: string): (text: string) => TextTermsMatch | null {
  const compiled = compileTerms(query);
  if (compiled.length === 0) return () => null;
  const hasQuoted = compiled.some((c) => c.term.quoted);
  const fullNeedle = !hasQuoted ? foldForMatch(query).trim() : '';

  return (text) => {
    const folded = foldedText(text);
    if (compiled.length === 1) {
      const hit = matchCompiledInFolded(folded, compiled[0]!);
      if (!hit) return null;
      return locatedMany(text, folded, compiled, [hit], hit.rank, hit.direct);
    }
    if (fullNeedle) {
      const whole = findInFolded(folded, fullNeedle);
      if (whole) return locatedMany(text, folded, compiled, [whole], whole.rank, true);
    }
    const spans: Array<{ from: number; to: number }> = [];
    let minRank: 1 | 2 | 3 = 3;
    for (const c of compiled) {
      const hit = matchCompiledInFolded(folded, c);
      if (!hit) return null;
      spans.push(hit);
      if (hit.rank < minRank) minRank = hit.rank;
    }
    return locatedMany(text, folded, compiled, spans, minRank, false);
  };
}

/**
 * Multi-term boolean matcher across several fields of one item (e.g. a task's
 * text and its parent note's title, or a file's name and note title): every
 * parsed term must match at least one field, in any order.
 */
export function queryMatchesFields(query: string): (fields: readonly string[]) => boolean {
  const compiled = compileTerms(query);
  if (compiled.length === 0) return () => false;
  return (fields) => {
    const foldedFields: string[] = [];
    for (const field of fields) {
      if (field) foldedFields.push(foldedText(field));
    }
    if (foldedFields.length === 0) return false;
    for (const c of compiled) {
      let matched = false;
      for (const folded of foldedFields) {
        if (folded.includes(c.term.folded) || matchesCompound(folded, c)) {
          matched = true;
          break;
        }
      }
      if (!matched) return false;
    }
    return true;
  };
}
