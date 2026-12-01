import { withoutArabicArticle } from './arabicFold';
import { ASCII_ONLY, foldText } from './textFold';
import { ARABIC_LETTER } from './textDirection';

/**
 * One match of a query in a text. `rank` says where it starts: 3 at the start
 * of the text, 2 at the start of a word, 1 inside a word. `start` and `end`
 * are offsets into the text as written, for a highlight.
 */
export type TextMatch = { rank: 1 | 2 | 3; start: number; end: number };

/**
 * Multi-term match in one text. `exactPhrase` is true when the full query
 * matched as one contiguous run; `ranges` holds the sorted, merged highlight
 * spans in the original text (computed lazily on first read).
 */
export type TextTermsMatch = TextMatch & {
  exactPhrase: boolean;
  ranges: ReadonlyArray<readonly [number, number]>;
};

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
// Spec: docs/internal/design-decisions.md (search core)
const LONG_TEXT = 1000;
const REMEMBERED_TEXTS = 500;
const remembered = new Map<string, string>();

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

const graphemes =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function graphemesOf(text: string): Iterable<{ segment: string; index: number }> {
  if (graphemes) return graphemes.segment(text);
  const out: { segment: string; index: number }[] = [];
  let index = 0;
  for (const segment of text) {
    out.push({ segment, index });
    index += segment.length;
  }
  return out;
}

/**
 * The folded range [from, to) as offsets into the text as written. The fold
 * changes lengths (ß becomes "ss", İ loses its dot, a mark goes), so the walk
 * folds the text one grapheme at a time, with the same whitespace rule, and
 * stops at the end of the match. A range that ends inside a grapheme takes the
 * whole grapheme, and in Arabic the whole word, because a mark that splits an
 * Arabic word can break its letter joining. The range never leaves the text.
 */
function originalRange(text: string, folded: string, from: number, to: number): [number, number] {
  if (folded.length === text.length && ASCII_ONLY.test(text)) return [from, to];
  let start = -1;
  let end = text.length;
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
    if (start < 0 && emitted + length > from) start = index;
    emitted += length;
    if (emitted >= to) {
      end = index + segment.length;
      break;
    }
  }
  if (start < 0) start = Math.min(from, text.length);
  if (ARABIC_LETTER.test(text.slice(start, end))) {
    for (let ch = charBefore(text, start); ch && LETTER_OR_MARK.test(ch); ch = charBefore(text, start)) start -= ch.length;
    for (let ch = charFrom(text, end); ch && LETTER_OR_MARK.test(ch); ch = charFrom(text, end)) end += ch.length;
  }
  return [start, Math.max(start, end)];
}

// Most lists only filter, so the offsets are worked out on the first read.
function located(text: string, folded: string, from: number, to: number, rank: 1 | 2 | 3): TextMatch {
  let range: [number, number] | undefined;
  const bounds = () => (range ??= originalRange(text, folded, from, to));
  return {
    rank,
    get start() {
      return bounds()[0];
    },
    get end() {
      return bounds()[1];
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
 * Spec: docs/internal/design-decisions.md (search core)
 */
export function textMatcher(query: string): (text: string) => TextMatch | null {
  const needle = foldForMatch(query).trim();
  if (!needle) return () => null;
  return (text) => {
    const folded = foldedText(text);
    const span = findInFolded(folded, needle);
    if (!span) return null;
    return located(text, folded, span.from, span.to, span.rank);
  };
}

function findInFolded(folded: string, needle: string): { from: number; to: number; rank: 1 | 2 | 3 } | null {
  let at = folded.indexOf(needle);
  if (at < 0) return null;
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
};

function compileTerms(query: string): CompiledTerm[] {
  return parseSearchQuery(query).map((term) => ({
    term,
    compound: term.quoted ? null : compoundSplitRegex(term.folded),
  }));
}

function matchCompiledInFolded(
  folded: string,
  compiled: CompiledTerm,
): { from: number; to: number; rank: 1 | 2 | 3; direct: boolean } | null {
  const direct = findInFolded(folded, compiled.term.folded);
  if (direct) return { ...direct, direct: true };
  if (!compiled.compound) return null;
  const hit = compiled.compound.exec(folded);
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

function locatedMany(
  text: string,
  folded: string,
  spans: ReadonlyArray<{ from: number; to: number }>,
  rank: 1 | 2 | 3,
  exactPhrase: boolean,
): TextTermsMatch {
  let resolved: Array<readonly [number, number]> | undefined;
  const getRanges = () =>
    (resolved ??= mergeRanges(spans.map((s) => originalRange(text, folded, s.from, s.to))));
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
      return getRanges();
    },
  };
}

/**
 * Fast predicate over already-folded text (such as `foldedNotes` in `search.ts`):
 * every term must appear in `folded`, with quoted terms matched literally on one
 * line and unquoted pure words allowed to match a two-word compound split.
 */
export function buildFoldedTermsPredicate(query: string): ((folded: string) => boolean) | null {
  const compiled = compileTerms(query);
  if (compiled.length === 0) return null;
  // Check longer/quoted terms first so the cheapest `.includes` rejects early.
  const ordered = [...compiled].sort(
    (a, b) => Number(b.term.quoted) - Number(a.term.quoted) || b.term.folded.length - a.term.folded.length,
  );
  return (folded) => {
    for (const { term, compound } of ordered) {
      if (folded.includes(term.folded)) continue;
      if (!compound || !compound.test(folded)) return false;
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
      return locatedMany(text, folded, [hit], hit.rank, hit.direct);
    }
    if (fullNeedle) {
      const whole = findInFolded(folded, fullNeedle);
      if (whole) return locatedMany(text, folded, [whole], whole.rank, true);
    }
    const spans: Array<{ from: number; to: number }> = [];
    let minRank: 1 | 2 | 3 = 3;
    for (const c of compiled) {
      const hit = matchCompiledInFolded(folded, c);
      if (!hit) return null;
      spans.push(hit);
      if (hit.rank < minRank) minRank = hit.rank;
    }
    return locatedMany(text, folded, spans, minRank, false);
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
    for (const { term, compound } of compiled) {
      let matched = false;
      for (const folded of foldedFields) {
        if (folded.includes(term.folded) || (compound !== null && compound.test(folded))) {
          matched = true;
          break;
        }
      }
      if (!matched) return false;
    }
    return true;
  };
}
