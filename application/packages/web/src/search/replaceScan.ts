import { parseFenceInfo } from '../codeFenceInfo';
import { DOODLE_FENCE } from '../doodle/doodleFence';
import { fencedBlocks } from '../markdownRender/blockScan';
import { markdownLinks, nextStop, MEDIA_PICTURE, MEDIA_FILE } from '../linkScan';

/**
 * Replace across notes, the pure part: the pattern and its static guard, the protected parts of a body, and the scan
 * for matches. No storage, no DOM, no network: the replace worker (replaceWorker.ts) runs this file alone, and the
 * page runs it for plain text, which matches in linear time.
 */

/** The longest pattern the find box takes. */
export const REPLACE_PATTERN_MAX = 200;
/** The most matches one preview lists; a replace writes only what it lists. */
export const REPLACE_MATCH_MAX = 5000;
/** How long one preview may spend matching, over every note, before it gives up: the worker running it is ended then. */
export const REPLACE_TIME_BUDGET_MS = 120;
/** The most ways a pattern may try at one place: the counts of its optional and bounded repeats and of overlapping alternatives, times 8 per unbounded repeat. */
const WAYS_MAX = 256;
const UNBOUNDED_WAYS = 8;

export interface ReplaceOptions {
  find: string;
  replace: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
}

export type PatternError = 'empty' | 'tooLong' | 'invalid' | 'unsafe' | 'slow' | 'worker';
type Compiled = { ok: true; re: RegExp } | { ok: false; error: PatternError };
type UnsafeReason = 'nested' | 'polynomial' | 'backref' | 'lookbehind' | 'tooLong';

interface Quantifier {
  len: number;
  /** The fewest times it matches: 0 for `?`, `*`, `{0,n}`. */
  least: number;
  /** Repeats without an upper bound: `*`, `+`, `{n,}`. */
  unbounded: boolean;
  /** Can repeat more than once. */
  multi: boolean;
  /** Matches a count that varies: `?`, `*`, `+`, `{0,1}`, `{2,5}`. */
  variable: boolean;
  /** The counts it can take, as the guard counts them: UNBOUNDED_WAYS for an unbounded one. */
  ways: number;
}

function quantifierAt(src: string, i: number): Quantifier | null {
  const c = src[i];
  let q: Quantifier | null = null;
  if (c === '*' || c === '+') q = { len: 1, least: c === '*' ? 0 : 1, unbounded: true, multi: true, variable: true, ways: UNBOUNDED_WAYS };
  else if (c === '?') q = { len: 1, least: 0, unbounded: false, multi: false, variable: true, ways: 2 };
  else if (c === '{') {
    const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i));
    if (m) {
      const unbounded = m[2] !== undefined && m[3] === '';
      const least = Number(m[1]);
      const most = m[2] === undefined ? least : unbounded ? Infinity : Number(m[3]);
      q = { len: m[0].length, least, unbounded, multi: most > 1, variable: most !== least, ways: unbounded ? UNBOUNDED_WAYS : Math.min(most - least + 1, 1000) };
    }
  }
  if (q && src[i + q.len] === '?') q.len += 1;
  return q;
}

/**
 * One part of a sequence as the guard reads it: an atom with its quantifier, or a group with its own. `first` and
 * `last` are the atoms it can start and end with, `all` every atom it consumes.
 */
interface Item {
  first: string[];
  last: string[];
  all: string[];
  /** An anchor, `\b`, `\B` or a lookaround: matches no character. */
  zeroWidth: boolean;
  /** Can match the empty string: `?`, `*`, `{0,n}`, an empty alternative, a zero-width part. */
  nullable: boolean;
  /** Its length varies. */
  variable: boolean;
  unbounded: boolean;
  multi: boolean;
  ways: number;
}

/**
 * A varying repeat earlier in the sequence that a later one can still meet: nothing since it is a required part that
 * shares no character with it. `seps` are the required parts read since, each of which the later repeat must share a
 * character with too.
 */
interface Open {
  edge: string[];
  unbounded: boolean;
  ways: number;
  seps: string[][];
}

interface Group {
  /** Holds a quantifier that repeats more than once, at any depth. */
  repeats: boolean;
  /** Holds a part whose length varies (a `?`, `*`, `+` or `{m,n}`), at any depth. */
  variable: boolean;
  unbounded: boolean;
  lookbehind: boolean;
  /** A lookahead or lookbehind: it consumes nothing. */
  lookaround: boolean;
  /** Only letters, digits, spaces and `|` inside: plain alternatives. */
  plain: boolean;
  bodyStart: number;
  /** The repeats a later one can still meet, in the alternative being read. */
  open: Open[];
  /** Required parts in the alternative being read; an alternative with none makes the group nullable. */
  need: number;
  nullable: boolean;
  /** Atoms the group can start with, end with, and every atom in it; `altFirst`/`altLast` for the alternative being read. */
  first: string[];
  last: string[];
  all: string[];
  altFirst: string[];
  altLast: string[];
  altFirstDone: boolean;
  /** The ways the alternative being read can try, the most of any one before it, and how many alternatives there are. */
  ways: number;
  widest: number;
  alts: number;
  /** An alternative before this one ended on a pair of overlapping repeats. */
  tail: boolean;
}

const META = /[\\()[\]{}*+?.^$]/;
const ZERO_WIDTH = new Set(['^', '$', '\\b', '\\B']);
const NAMED_ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', f: '\f', v: '\v', 0: '\0' };
const CODE_ESCAPE = /^\\(?:x([\da-f]{2})|u([\da-f]{4})|u\{([\da-f]{1,6})\})$/i;
/** Most atoms two parts can hold before the guard counts them as sharing a character without asking. */
const MEMBERS_MAX = 256;

const nonAscii = (text: string) => [...text].some((ch) => ch.codePointAt(0)! > 127);

/** Plain alternatives that never start alike, as `(foo|bar)`: repeating them cannot backtrack. */
function distinctAlternatives(body: string): boolean {
  const firsts = body.split('|').map((a) => a.slice(0, 1));
  // Under `iu` some letters fold into ASCII ones (ſ is s, K is k): any other first letter counts as overlapping.
  if (firsts.some((f) => f === '' || nonAscii(f))) return false;
  return new Set(firsts.map((f) => f.toLowerCase())).size === firsts.length;
}

/** The one character an atom matches, or null for a class (`.`, `[...]`, `\w`, `\p{L}`). Escapes are read as the character they name. */
function literalOf(atom: string): string | null {
  if (atom[0] !== '\\') return atom !== '.' && [...atom].length === 1 ? atom : null;
  const code = CODE_ESCAPE.exec(atom);
  if (code) {
    const point = parseInt(code[1] ?? code[2] ?? code[3]!, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : null;
  }
  if (atom[1] === 'c' && atom.length === 3) return String.fromCharCode(atom.charCodeAt(2) % 32);
  if (atom.length !== 2) return null;
  const e = atom[1]!;
  if (/[a-zA-Z0-9]/.test(e)) return NAMED_ESCAPES[e] ?? null;
  return e;
}

/**
 * The characters the guard tries a pair of classes on: ASCII, Latin-1, and letters, digits and spaces of other
 * scripts, among them the ones that fold into ASCII under `iu` (ſ, K, İ).
 */
const PROBES: readonly string[] = [
  ...Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)),
  ...Array.from({ length: 96 }, (_, i) => String.fromCharCode(0xa0 + i)),
  ...'ſKİıαΩжЖب٠אकก中あア한０Ａ　  ​﻿́  ',
  '\u{1f600}',
  '\u{1d400}',
];

/** The characters an atom's source names, as more probes: two ranges that overlap share an end. */
function namedChars(atom: string): string[] {
  const out: string[] = [];
  for (const token of atom.match(/\\u\{[\da-f]+\}|\\u[\da-f]{4}|\\x[\da-f]{2}|\\c[a-z]|\\.|[^\\]/giu) ?? []) {
    const ch = literalOf(token);
    if (ch !== null) out.push(ch);
  }
  return out;
}

/** The overlap reads of one guard run: atoms as patterns, which probes each matches, pairs already asked. */
interface Probe {
  matchers: Map<string, RegExp | null>;
  hits: Map<string, Uint8Array | null>;
  pairs: Map<string, boolean>;
}

const newProbe = (): Probe => ({ matchers: new Map(), hits: new Map(), pairs: new Map() });

/** An atom as a pattern of its own, case folded; null when it does not compile alone. */
function matcherOf(p: Probe, atom: string): RegExp | null {
  if (p.matchers.has(atom)) return p.matchers.get(atom)!;
  const lit = literalOf(atom);
  let re: RegExp | null = null;
  try {
    re = new RegExp(lit !== null ? `[\\u{${lit.codePointAt(0)!.toString(16)}}]` : atom, 'iu');
  } catch {
    re = null;
  }
  p.matchers.set(atom, re);
  return re;
}

function hitsOf(p: Probe, atom: string): Uint8Array | null {
  if (p.hits.has(atom)) return p.hits.get(atom)!;
  const re = matcherOf(p, atom);
  const hits = re ? Uint8Array.from(PROBES, (ch) => (re.test(ch) ? 1 : 0)) : null;
  p.hits.set(atom, hits);
  return hits;
}

/** Whether two atoms can match the same character. A class the guard cannot read alone counts as matching anything. */
function overlap(p: Probe, a: string, b: string): boolean {
  if (a === b) return true;
  const la = literalOf(a);
  const lb = literalOf(b);
  if (la !== null && lb !== null) return la.toLowerCase() === lb.toLowerCase() || nonAscii(la + lb);
  const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
  const known = p.pairs.get(key);
  if (known !== undefined) return known;
  const ha = hitsOf(p, a);
  const hb = hitsOf(p, b);
  let shared = !ha || !hb || ha.some((hit, i) => hit === 1 && hb[i] === 1);
  if (!shared) {
    const ra = matcherOf(p, a)!;
    const rb = matcherOf(p, b)!;
    shared = [...namedChars(a), ...namedChars(b)].some((ch) => ra.test(ch) && rb.test(ch));
  }
  p.pairs.set(key, shared);
  return shared;
}

function overlapAny(p: Probe, xs: readonly string[], ys: readonly string[]): boolean {
  if (xs.length * ys.length > MEMBERS_MAX) return xs.length > 0 && ys.length > 0;
  return xs.some((x) => ys.some((y) => overlap(p, x, y)));
}

/**
 * Why a pattern could run for a very long time, read before it is compiled: a repeated group that repeats or varies
 * inside or whose alternatives overlap, two varying repeats that can share a character with only optional, zero-width
 * or shared parts between them and something after them that can fail, more than WAYS_MAX ways to try at one place, a
 * back reference, an unbounded lookbehind, or too long a pattern. Null when safe. The worker's time budget backs it.
 */
export function unsafeRegexReason(src: string): UnsafeReason | null {
  if (src.length > REPLACE_PATTERN_MAX) return 'tooLong';
  const probe = newProbe();
  const group = (bodyStart: number, lookbehind = false, lookaround = false, plain = false): Group => ({
    repeats: false, variable: false, unbounded: false, lookbehind, lookaround, plain, bodyStart, open: [], need: 0, nullable: false,
    first: [], last: [], all: [], altFirst: [], altLast: [], altFirstDone: false, ways: 1, widest: 1, alts: 1, tail: false,
  });
  const stack: Group[] = [group(0, false, false, true)];
  let polynomial = false;
  // A pair of overlapping repeats with nothing after it yet: it backtracks only when something after it can fail.
  let tail = false;

  /** Ends the alternative being read: its first and last atoms join the group's, and an empty one makes it nullable. */
  const endAlternative = (g: Group) => {
    if (g.need === 0) g.nullable = true;
    g.first.push(...g.altFirst);
    g.last.push(...g.altLast);
    g.widest = Math.max(g.widest, g.ways);
    g.need = 0;
    g.open = [];
    g.altFirst = [];
    g.altLast = [];
    g.altFirstDone = false;
    g.ways = 1;
  };

  /** Reads one part into the sequence `g` is reading. */
  const place = (g: Group, item: Item) => {
    g.ways = Math.min(1e9, g.ways * item.ways);
    if (g.ways > WAYS_MAX) polynomial = true;
    if (item.zeroWidth) return;
    g.all.push(...item.all);
    if (!g.altFirstDone) g.altFirst.push(...item.first);
    if (!item.nullable) g.altFirstDone = true;
    g.altLast = item.nullable ? [...g.altLast, ...item.last] : [...item.last];
    const right = item.multi ? item.all : item.first;
    if (item.variable) {
      for (const o of g.open) {
        if (!(item.unbounded || o.unbounded || o.ways * item.ways > WAYS_MAX)) continue;
        if (overlapAny(probe, o.edge, right) && o.seps.every((s) => overlapAny(probe, s, right))) tail = true;
      }
    }
    if (!item.nullable) {
      g.need += 1;
      // A required part keeps apart the repeats before it from the ones after it, unless they can share its characters.
      g.open = g.open.filter((o) => overlapAny(probe, o.edge, item.all));
      for (const o of g.open) o.seps.push(item.all);
    }
    if (item.variable) g.open.push({ edge: item.multi ? item.all : item.last, unbounded: item.unbounded, ways: item.ways, seps: [] });
  };

  let i = 0;
  while (i < src.length) {
    const top = stack[stack.length - 1]!;
    const c = src[i]!;
    if (c === '|') {
      endAlternative(top);
      top.alts += 1;
      top.tail ||= tail;
      tail = false;
      i += 1;
      continue;
    }
    if (c === ')' && stack.length > 1) {
      const g = stack.pop()!;
      endAlternative(g);
      const body = src.slice(g.bodyStart, i);
      i += 1;
      const q = quantifierAt(src, i);
      if (q) {
        if (q.multi && (g.repeats || g.variable)) return 'nested';
        if (q.multi && body.includes('|') && !(g.plain && distinctAlternatives(body))) return 'nested';
        i += q.len;
      }
      if (g.lookbehind && g.unbounded) return 'lookbehind';
      const parent = stack[stack.length - 1]!;
      parent.repeats ||= g.repeats || Boolean(q?.multi);
      parent.variable ||= g.variable || Boolean(q?.variable);
      parent.unbounded ||= g.unbounded || Boolean(q?.unbounded);
      // Overlapping alternatives are each tried, even unrepeated: `(a|a)` twice over is four ways.
      const alts = g.alts > 1 && !(g.plain && distinctAlternatives(body)) ? g.alts : 1;
      tail ||= g.tail;
      place(parent, {
        first: g.first,
        last: g.last,
        all: g.all,
        zeroWidth: g.lookaround,
        nullable: g.lookaround || g.nullable || q?.least === 0,
        variable: g.variable || g.alts > 1 || Boolean(q?.variable),
        unbounded: g.unbounded || Boolean(q?.unbounded),
        multi: Boolean(q?.multi),
        ways: g.widest * alts * (q?.ways ?? 1),
      });
      continue;
    }
    if (tail) polynomial = true;
    if (c === '(') {
      const prefix = /^\((\?(?:<=|<!|[:=!]|<[^>]*>))?/.exec(src.slice(i))![0];
      top.plain = false;
      const lookbehind = prefix === '(?<=' || prefix === '(?<!';
      stack.push(group(i + prefix.length, lookbehind, lookbehind || prefix === '(?=' || prefix === '(?!', true));
      i += prefix.length;
      continue;
    }
    // One atom: an escape (`\x61`, `\u{61}`, `\cA` and `\p{L}` whole), a class, or a single character (an astral one whole).
    let end = i + (src.codePointAt(i)! > 0xffff ? 2 : 1);
    if (c === '\\') {
      const next = src[i + 1] ?? '';
      if (/[1-9]/.test(next) || (next === 'k' && src[i + 2] === '<')) return 'backref';
      end = i + 2;
      if ((next === 'p' || next === 'P' || next === 'u') && src[end] === '{') end = src.includes('}', end) ? src.indexOf('}', end) + 1 : src.length;
      else end += next === 'x' ? 2 : next === 'u' ? 4 : next === 'c' ? 1 : 0;
      end = Math.min(end, src.length);
      top.plain = false;
    } else if (c === '[') {
      while (end < src.length && src[end] !== ']') end += src[end] === '\\' ? 2 : 1;
      end += 1;
      top.plain = false;
    } else if (META.test(c)) {
      top.plain = false;
    }
    const atom = src.slice(i, end);
    i = end;
    const q = quantifierAt(src, i);
    if (q) {
      top.repeats ||= q.multi;
      top.variable ||= q.variable;
      top.unbounded ||= q.unbounded;
      top.plain = false;
      i += q.len;
    }
    const zeroWidth = ZERO_WIDTH.has(atom);
    const atoms = zeroWidth ? [] : [atom];
    place(top, {
      first: atoms,
      last: atoms,
      all: atoms,
      zeroWidth,
      nullable: zeroWidth || q?.least === 0,
      variable: Boolean(q?.variable),
      unbounded: Boolean(q?.unbounded),
      multi: Boolean(q?.multi),
      ways: q?.ways ?? 1,
    });
  }
  // The pattern's own alternatives are each tried at every place, as a group's are.
  const root = stack[0]!;
  const rootAlts = root.alts > 1 && !(root.plain && distinctAlternatives(src)) ? root.alts : 1;
  if (Math.max(root.widest, root.ways) * rootAlts > WAYS_MAX) polynomial = true;
  return polynomial ? 'polynomial' : null;
}

/** The find box as a global pattern, or why it cannot run. Plain text is matched as typed. */
export function compileFind(opts: ReplaceOptions): Compiled {
  const { find } = opts;
  if (!find) return { ok: false, error: 'empty' };
  if (find.length > REPLACE_PATTERN_MAX) return { ok: false, error: 'tooLong' };
  if (opts.regex && unsafeRegexReason(find)) return { ok: false, error: 'unsafe' };
  const flags = `gu${opts.caseSensitive ? '' : 'i'}${opts.regex ? 'm' : ''}`;
  const source = opts.regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    // Validate the raw pattern first so unclosed tokens cannot absorb the whole-word wrapper.
    const raw = new RegExp(source, flags);
    if (!opts.wholeWord) return { ok: true, re: raw };
    return { ok: true, re: new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_])(?:${source})(?![\\p{L}\\p{N}\\p{M}_])`, flags) };
  } catch {
    return { ok: false, error: 'invalid' };
  }
}

interface Span {
  start: number;
  end: number;
}

// All open brackets before the same unescaped close share a target. Read
// the label only once, including for partial links still being typed.
function mediaSpans(body: string): Span[] {
  const spans: Span[] = [];
  if (!body.includes('pn:')) return spans;
  const start = /!?\[|pn:(?:img|file|pending)\/[\w-]+/g;
  const target = /\]\(pn:(?:img|file|pending)\//y;
  const close = nextStop(body, /[)\s]/);
  const suffix = nextStop(body, /[}\n]/);
  let labelEnd = -1;
  for (let m = start.exec(body); m; m = start.exec(body)) {
    if (m[0].startsWith('pn:')) {
      spans.push({ start: m.index, end: start.lastIndex });
      continue;
    }
    if (m.index < labelEnd) continue;
    labelEnd = start.lastIndex;
    while (labelEnd < body.length && body[labelEnd] !== ']' && body[labelEnd] !== '\n') {
      if (body[labelEnd] === '\\') {
        if (/[\n\r\u2028\u2029]/.test(body[labelEnd + 1] ?? '')) break;
        labelEnd++;
      }
      labelEnd++;
    }
    target.lastIndex = labelEnd;
    if (!target.test(body)) continue;
    const paren = close(target.lastIndex - 1);
    if (body[paren] !== ')') continue;
    let end = paren + 1;
    if (body[end] === '{' && body[suffix(end)] === '}') end = suffix(end) + 1;
    spans.push({ start: m.index, end });
    start.lastIndex = end;
  }
  return spans;
}

function drawingSpans(body: string): Span[] {
  const spans: Span[] = [];
  if (!body.includes('doodle')) return spans;
  const lines = body.split('\n');
  const offsets = [0];
  for (const line of lines) offsets.push(offsets[offsets.length - 1]! + line.length + 1);
  for (const { start, end, info } of fencedBlocks(lines)) {
    if (parseFenceInfo(info).language !== DOODLE_FENCE) continue;
    spans.push({ start: offsets[start]!, end: end < lines.length ? offsets[end + 1]! - 1 : body.length });
  }
  return spans;
}

function storedMedia(body: string): Span[] {
  if (!body.includes('pn:')) return [];
  const links = markdownLinks(body, { ...MEDIA_PICTURE, balancedLabel: true, newline: false });
  if (body.includes('pn:file/')) {
    for (const file of markdownLinks(body, { ...MEDIA_FILE, balancedLabel: true, newline: false, notAfterBang: true })) links.push(file);
  }
  return links.filter(({ index }) => {
    // An odd backslash before ! turns a picture into literal punctuation and a link.
    let start = index;
    while (start > 0 && body[start - 1] === '\\') start--;
    return (index - start) % 2 === 0;
  }).map(({ index, end }) => ({ start: index, end }));
}

export function preservedContent(body: string): string {
  const spans = [...storedMedia(body), ...drawingSpans(body)];
  return JSON.stringify([body.match(/pn:(?:img|file|pending)\/[\w-]+/g), spans.map(({ start, end }) => body.slice(start, end))]);
}

/**
 * The parts of a body a replace never touches: an image or an attachment
 * with its label, a bare encrypted or pending media reference, a note link
 * (`[[Note#Heading]]`), and a doodle block with its stroke data (to the end
 * of the note when its fence never closes).
 */
export function protectedSpans(body: string): Span[] {
  const spans = mediaSpans(body);
  const close = nextStop(body, /[\]\n]/);
  for (let i = body.indexOf('[['); i >= 0;) {
    const end = close(i + 1);
    if (body.startsWith(']]', end)) spans.push({ start: i, end: end + 2 });
    i = body.indexOf('[[', end + 1);
  }
  for (const span of storedMedia(body)) spans.push(span);
  for (const span of drawingSpans(body)) spans.push(span);
  spans.sort((a, b) => a.start - b.start);
  const merged: Span[] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.start < last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged;
}

/** The stretches of a body between its protected spans: the only text a pattern ever runs over. */
function openStretches(body: string): Span[] {
  const spans = protectedSpans(body);
  if (spans.length === 0) return [{ start: 0, end: body.length }];
  const out: Span[] = [];
  let at = 0;
  for (const s of spans) {
    if (s.start > at) out.push({ start: at, end: s.start });
    at = Math.max(at, s.end);
  }
  if (at < body.length) out.push({ start: at, end: body.length });
  return out;
}

// A protected span cuts the input but cannot create a line boundary.
// Preserve literal anchors, escapes, character classes and capture numbers.
function stretchPattern(re: RegExp, left: boolean, right: boolean): RegExp {
  const source = re.source.replace(/\\.|\[(?:\\.|[^\]\\])*\]|[\^$]/gu, (token) => {
    if (token === '^' && left) return '(?<=[\\n\\r\\u2028\\u2029])';
    if (token === '$' && right) return '(?=[\\n\\r\\u2028\\u2029])';
    return token;
  });
  return source === re.source ? re : new RegExp(source, re.flags);
}

/** A regex replacement as String.replace reads it: `$1`, `$<name>`, `$&`, `$$`. */
function expand(template: string, m: RegExpExecArray, body: string): string {
  return template.replace(/\$(\$|&|`|'|<([^>]*)>|\d{1,2})/g, (whole: string, token: string, name: string | undefined) => {
    if (token === '$') return '$';
    if (token === '&') return m[0];
    if (token === '`') return body.slice(0, m.index);
    if (token === "'") return body.slice(m.index + m[0].length);
    if (name !== undefined) return m.groups ? (m.groups[name] ?? '') : whole;
    const two = Number(token);
    if (token.length === 2 && two > 0 && two < m.length) return m[two] ?? '';
    const one = Number(token[0]);
    if (one > 0 && one < m.length) return (m[one] ?? '') + token.slice(1);
    return whole;
  });
}

export interface ReplaceMatch {
  /** Its place among the note's matches: the key a person leaves one out by. */
  index: number;
  start: number;
  end: number;
  text: string;
  replacement: string;
}

/**
 * The matches of `re` in a body, each stretch between protected spans read on its own: a pattern never scans a doodle's
 * strokes or a link's target, and no match reaches across a protected span. Null once `deadline` (a `performance.now()`
 * time) has passed, checked before each stretch, after each match and after the last run that found nothing.
 */
export function scanBody(body: string, re: RegExp, replace: string, regex: boolean, limit: number, deadline: number, changesOnly = false): ReplaceMatch[] | null {
  if (performance.now() > deadline) return null;
  const out: ReplaceMatch[] = [];
  let lastEnd = -1;
  let index = 0;
  const variants: RegExp[] = [re];
  const anchored = regex && re.multiline && /[\^$]/.test(re.source);
  const stretches = openStretches(body);
  if (performance.now() > deadline) return null;
  for (const stretch of stretches) {
    if (performance.now() > deadline) return null;
    const text = body.slice(stretch.start, stretch.end);
    const left = anchored && stretch.start > 0 && !/[\n\r\u2028\u2029]/.test(body[stretch.start - 1]!);
    const right = anchored && stretch.end < body.length && !/[\n\r\u2028\u2029]/.test(body[stretch.end]!);
    const pattern = variants[Number(left) + 2 * Number(right)] ??= stretchPattern(re, left, right);
    pattern.lastIndex = 0;
    for (let m = pattern.exec(text); m !== null && out.length < limit; m = pattern.exec(text)) {
      if (performance.now() > deadline) return null;
      const start = stretch.start + m.index;
      const end = start + m[0].length;
      if (start === end) {
        pattern.lastIndex = m.index + (text.codePointAt(m.index)! > 0xffff ? 2 : 1);
        // An empty match right after a match is the same place, as an editor's replace reads it.
        if (start === lastEnd) continue;
      } else {
        lastEnd = end;
      }
      m.index = start;
      const replacement = regex ? expand(replace, m, body) : replace;
      // Identical replacements disappear from the preview without renumbering unchecked matches.
      if (!changesOnly || replacement !== m[0]) out.push({ index, start, end, text: m[0], replacement });
      index += 1;
    }
    // A run that found nothing took its time too.
    if (performance.now() > deadline) return null;
    if (out.length >= limit) break;
  }
  return out;
}

/** Every match of `re` outside the protected spans, with what replaces it. */
export function findMatches(body: string, re: RegExp, replace: string, regex: boolean, limit = REPLACE_MATCH_MAX): ReplaceMatch[] {
  return scanBody(body, re, replace, regex, limit, Infinity) ?? [];
}

/** The body with the kept matches replaced. */
export function applyMatches(body: string, matches: readonly ReplaceMatch[]): string {
  let out = '';
  let at = 0;
  for (const m of matches) {
    out += body.slice(at, m.start) + m.replacement;
    at = m.end;
  }
  return out + body.slice(at);
}

/** A note as the scan reads it. */
export interface ScanNote {
  id: string;
  body: string;
}

export interface ScanResult {
  /** The notes a replace would change, in order, each with the matches that change it. */
  notes: { id: string; matches: ReplaceMatch[] }[];
  total: number;
  capped: boolean;
  error?: PatternError;
}

/**
 * The matches of a compiled pattern over notes, up to REPLACE_MATCH_MAX in all; a match that replaces with itself is
 * left out. `error: 'slow'` once `deadline` passes, checked before each note and inside each.
 */
export function scanNotes(notes: readonly ScanNote[], re: RegExp, opts: ReplaceOptions, deadline: number): ScanResult {
  const out: ScanResult['notes'] = [];
  let total = 0;
  let capped = false;
  for (const n of notes) {
    // One extra change detects truncation even if the last note alone fills the preview.
    const remaining = REPLACE_MATCH_MAX - total;
    const matches = performance.now() > deadline ? null : scanBody(n.body, re, opts.replace, Boolean(opts.regex), remaining + 1, deadline, true);
    if (!matches) return { notes: [], total: 0, capped: false, error: 'slow' };
    if (matches.length > remaining) {
      matches.length = remaining;
      capped = true;
    }
    if (matches.length) out.push({ id: n.id, matches });
    total += matches.length;
    if (capped) break;
  }
  return { notes: out, total, capped };
}

/** What the page sends the replace worker: the notes a replace may write, the options, the time budget. */
export interface ReplaceRequest {
  id: number;
  notes: readonly ScanNote[];
  opts: ReplaceOptions;
  budgetMs: number;
}

/** What the worker answers: first that it started reading (the page's hard stop counts from then), then the scan. */
export type ReplaceReply = { id: number; kind: 'start' } | ({ id: number; kind: 'done' } & ScanResult);

/** One request, start to end: nothing is kept after it. */
export function handleReplace(req: ReplaceRequest): ReplaceReply {
  const deadline = performance.now() + req.budgetMs;
  const compiled = compileFind(req.opts);
  if (!compiled.ok) return { id: req.id, kind: 'done', notes: [], total: 0, capped: false, error: compiled.error };
  return { id: req.id, kind: 'done', ...scanNotes(req.notes, compiled.re, req.opts, deadline) };
}
