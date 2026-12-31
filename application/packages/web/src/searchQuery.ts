import type { LocalNote } from './db';
import { attachmentLinks } from './fileNames';
import { effectiveNoteTags } from './inlineTags';
import { toLocalIso } from './intlFormat';
import { readLocation } from './noteLocation';
import { MARKDOWN_NOTE_TYPES, traitsOf } from './noteTypes';
import { normalizeTag } from './notesRepo/tags';
import { entryDayOf, journalDateOf } from './notesViewUtils/journalDates';
import { markdownLinks, nextStop } from './linkScan';
import { bodySaysPhrase, editedAtOf } from './notesViewUtils/listSearchAndSort';
import { deriveDisplayTitle } from './notesViewUtils/titlesAndExcerpts';
import { scheduleOf, shiftDay, weekdayOf } from './schedule';
import { loginHasTotp } from './loginBody';
import { hasVaultFiles, vaultFiles } from './vaultBody';
import { gatedSearchCopy, indexedBodyText, indexedPlaceText } from './search';
import { hasAdvancedQuerySyntax, QUERY_KEYS, type QueryKey } from './search/lazySearch';
import { extractDatedOpenTasksFromBody } from './taskReminderSyntax';
import { buildFoldedTermsPredicate, foldForMatch, textMatcher, textTermsMatcher } from './textMatch';
import { VIEW_NOTE_TYPES } from './views';

export { hasAdvancedQuerySyntax };

/**
 * The structured list query (`tag:work -draft (type:task OR is:pinned)`),
 * read in three-valued logic: a gated note answers `UNKNOWN` about its hidden
 * content, so no query or negation can tell what it holds. Unreadable input
 * stays plain words. Loaded in its own chunk (`search/lazySearch.ts`).
 */
export const FALSE = 0;
export const UNKNOWN = 1;
export const TRUE = 2;
export type Truth = typeof FALSE | typeof UNKNOWN | typeof TRUE;

/** Where a node stands; a parenthesized one also keeps the span of its parens. */
type Span = { start: number; end: number; group?: { start: number; end: number } };
export type QueryNode =
  | ({ kind: 'and' | 'or'; items: QueryNode[] } & Span)
  | ({ kind: 'not'; item: QueryNode } & Span)
  | ({ kind: 'text'; raw: string; quoted: boolean } & Span)
  | ({ kind: 'op'; key: QueryKey; value: string; quoted: boolean; raw: string } & Span);

/** What the evaluator needs from the caller: which notes are gated, folder paths, and the day. */
export interface QueryScope {
  isGated?: (n: LocalNote) => boolean;
  /** Folder id to its path of names, `Parent/Child`. */
  folderPaths?: ReadonlyMap<string, string>;
  /** The local day relative dates count from; today when left out. */
  today?: string;
  /** More body words for the one note asked about (its files' text): read by words and `body:`, never as tags, links or tasks. */
  extraBodyText?: string;
}

type Token =
  | ({ t: 'lp' | 'rp' | 'or' | 'neg' } & Span)
  | ({ t: 'word'; raw: string; quoted: boolean } & Span);

const QUOTE_PAIRS: Record<string, string> = { '"': '"', '“': '”', '«': '»' };
const KEYS = new Set<string>(QUERY_KEYS);
const SPACE = /\s/;
const NEGATABLE = /[\p{L}"“«(#]/u;

function lex(q: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < q.length) {
    const c = q[i]!;
    if (SPACE.test(c)) {
      i += 1;
      continue;
    }
    if (c === '(' || c === ')') {
      out.push({ t: c === '(' ? 'lp' : 'rp', start: i, end: i + 1 });
      i += 1;
      continue;
    }
    if (c === '-' && i + 1 < q.length && NEGATABLE.test(q[i + 1]!)) {
      out.push({ t: 'neg', start: i, end: i + 1 });
      i += 1;
      continue;
    }
    const close = QUOTE_PAIRS[c];
    const shut = close ? q.indexOf(close, i + 1) : -1;
    if (close && shut > i) {
      out.push({ t: 'word', raw: q.slice(i + 1, shut), quoted: true, start: i, end: shut + 1 });
      i = shut + 1;
      continue;
    }
    let j = i;
    while (j < q.length && !SPACE.test(q[j]!) && q[j] !== ')') {
      // A key's value may be quoted, spaces and all: title:"road map".
      const quote = q[j] === ':' && KEYS.has(q.slice(i, j).toLowerCase()) ? QUOTE_PAIRS[q[j + 1] ?? ''] : undefined;
      const end = quote ? q.indexOf(quote, j + 2) : -1;
      if (end > j + 1) {
        j = end + 1;
        break;
      }
      j += 1;
    }
    const raw = q.slice(i, j);
    out.push(raw === 'OR' ? { t: 'or', start: i, end: j } : { t: 'word', raw, quoted: false, start: i, end: j });
    i = j;
  }
  return out;
}

const VAULT_KINDS: readonly string[] = VIEW_NOTE_TYPES.vault ?? [];
const TYPE_NAMES: Record<string, readonly string[]> = {
  note: ['note'], task: ['task'], journal: ['journal'], event: ['event'], drawing: ['drawing'], canvas: ['canvas'],
  doodle: ['doodle'], contact: ['contact'], link: ['link'], bookmark: ['link'], file: ['file'], vault: VAULT_KINDS,
  ...Object.fromEntries(VAULT_KINDS.map((k) => [k, [k]])),
};

const HAS_BITS: Record<string, number> = {
  image: 1, file: 2, pdf: 4, audio: 8, task: 16, 'open-task': 32, link: 64, table: 128, code: 256, callout: 512,
  location: 1024, reminder: 2048, totp: 4096,
};
const IS_VALUES = new Set([
  'pinned', 'starred', 'archived', 'locked', 'readonly', 'protected', 'pin', 'unfiled', 'untagged', 'overdue', 'todo', 'open-tasks',
]);

const SPAN_TERM = /^(?:\d{4}(?:-\d{2}(?:-\d{2})?)?|today|yesterday|\d{1,4}d|(?:this|last)-(?:week|month|year))$/;
type Range = { from: string | null; to: string | null };

function lastOfMonth(y: number, m: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

/** The days one date word names, both ends kept. Weeks start on Monday. */
function spanOf(word: string, today: string): Range | null {
  if (!SPAN_TERM.test(word)) return null;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const monday = shiftDay(today, -((weekdayOf(today) + 6) % 7));
  const lastMonth = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  const month = (yy: number, mm: number): Range => ({ from: `${yy}-${String(mm).padStart(2, '0')}-01`, to: lastOfMonth(yy, mm) });
  switch (word) {
    case 'today': return { from: today, to: today };
    case 'yesterday': return { from: shiftDay(today, -1), to: shiftDay(today, -1) };
    case 'this-week': return { from: monday, to: shiftDay(monday, 6) };
    case 'last-week': return { from: shiftDay(monday, -7), to: shiftDay(monday, -1) };
    case 'this-month': return month(y, m);
    case 'last-month': return month(lastMonth.y, lastMonth.m);
    case 'this-year': return { from: `${y}-01-01`, to: `${y}-12-31` };
    case 'last-year': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  }
  if (word.endsWith('d')) {
    const days = Number(word.slice(0, -1));
    return days > 0 ? { from: shiftDay(today, 1 - days), to: today } : null;
  }
  if (word.length === 4) return { from: `${word}-01-01`, to: `${word}-12-31` };
  const mm = Number(word.slice(5, 7));
  if (mm < 1 || mm > 12) return null;
  if (word.length === 7) return month(Number(word.slice(0, 4)), mm);
  const dd = Number(word.slice(8, 10));
  return dd >= 1 && dd <= Number(lastOfMonth(Number(word.slice(0, 4)), mm).slice(8)) ? { from: word, to: word } : null;
}

/** A date value: one span, a range `A..B` with either end open, or a comparator. */
function rangeOf(value: string, today: string, plain: boolean): Range | null {
  const v = value.toLowerCase();
  const cmp = /^(>=|<=|>|<)(.+)$/.exec(v);
  if (cmp) {
    const s = plain ? null : spanOf(cmp[2]!, today);
    if (!s) return null;
    if (cmp[1] === '>') return { from: shiftDay(s.to!, 1), to: null };
    if (cmp[1] === '>=') return { from: s.from, to: null };
    if (cmp[1] === '<') return { from: null, to: shiftDay(s.from!, -1) };
    return { from: null, to: s.to };
  }
  const dots = v.indexOf('..');
  if (dots >= 0) {
    if (plain) return null;
    const a = v.slice(0, dots);
    const b = v.slice(dots + 2);
    const sa = a ? spanOf(a, today) : null;
    const sb = b ? spanOf(b, today) : null;
    if ((!a && !b) || (a && !sa) || (b && !sb)) return null;
    return { from: sa?.from ?? null, to: sb?.to ?? null };
  }
  return spanOf(v, today);
}

const PLAIN_DATE_KEYS = new Set(['before', 'after']);
const DATE_KEYS = new Set(['created', 'edited', 'updated', 'before', 'after', 'on']);

/** Whether a key's value reads; a value that does not keeps the term a plain word. */
function validValue(key: QueryKey, value: string): boolean {
  if (!value.trim()) return false;
  const v = value.toLowerCase();
  if (key === 'tag') return normalizeTag(value.replace(/\/\*$/, '')) !== '';
  if (key === 'type') return Object.hasOwn(TYPE_NAMES, v);
  if (key === 'is') return IS_VALUES.has(v);
  if (key === 'has') return Object.hasOwn(HAS_BITS, v);
  if (DATE_KEYS.has(key)) return rangeOf(value, '2000-01-01', PLAIN_DATE_KEYS.has(key)) !== null;
  return true;
}

const KEY_VALUE = /^([\p{L}]+):(.+)$/su;
const TAG_START = /^#\p{L}/u;

function wordNode(tok: Extract<Token, { t: 'word' }>, first: boolean): QueryNode {
  const span = { start: tok.start, end: tok.end };
  if (tok.quoted) return { kind: 'text', raw: tok.raw, quoted: true, ...span };
  // A `#tag` after another word filters by tag; the query's first word, whatever `(` or `-` opens it, or a number (`PR #123`), stays a word.
  if (!first && TAG_START.test(tok.raw) && normalizeTag(tok.raw.slice(1)) !== '') {
    return { kind: 'op', key: 'tag', value: tok.raw.slice(1), quoted: false, raw: tok.raw, ...span };
  }
  const kv = KEY_VALUE.exec(tok.raw);
  const key = kv?.[1]!.toLowerCase();
  if (kv && key && KEYS.has(key)) {
    let value = kv[2]!;
    const close = QUOTE_PAIRS[value[0]!];
    const quoted = !!close && value.length > 1 && value.endsWith(close);
    if (quoted) value = value.slice(1, -1);
    if (validValue(key as QueryKey, value)) return { kind: 'op', key: key as QueryKey, value, quoted, raw: tok.raw, ...span };
  }
  return { kind: 'text', raw: tok.raw, quoted: false, ...span };
}

class Unreadable extends Error {}

function parseTokens(toks: Token[]): QueryNode {
  let p = 0;
  let words = 0;
  const at = (): Token | undefined => toks[p];
  // A compound node spans its tokens, closing parens included.
  const spanFrom = (from: number): Span => ({ start: toks[from]!.start, end: toks[p - 1]!.end });
  const parseOr = (): QueryNode => {
    const from = p;
    const items = [parseAnd()];
    while (at()?.t === 'or') {
      p += 1;
      items.push(parseAnd());
    }
    return items.length === 1 ? items[0]! : { kind: 'or', items, ...spanFrom(from) };
  };
  const parseAnd = (): QueryNode => {
    const from = p;
    const items: QueryNode[] = [];
    while (p < toks.length && at()!.t !== 'or' && at()!.t !== 'rp') items.push(parseUnary());
    if (items.length === 0) throw new Unreadable();
    return items.length === 1 ? items[0]! : { kind: 'and', items, ...spanFrom(from) };
  };
  const parseUnary = (): QueryNode => {
    const from = p;
    const tok = at()!;
    p += 1;
    if (tok.t === 'neg') {
      if (p >= toks.length || at()!.t === 'or' || at()!.t === 'rp') throw new Unreadable();
      const item = parseUnary();
      return { kind: 'not', item, ...spanFrom(from) };
    }
    if (tok.t === 'lp') {
      const inner = parseOr();
      if (at()?.t !== 'rp') throw new Unreadable();
      p += 1;
      return { ...inner, group: spanFrom(from) };
    }
    if (tok.t === 'word') return wordNode(tok, (words += 1) === 1);
    throw new Unreadable();
  };
  const node = parseOr();
  if (p !== toks.length) throw new Unreadable();
  return node;
}

/** The query as its words, each a plain term: what a query the parser cannot read means. */
function literalNode(q: string): QueryNode | null {
  const items: QueryNode[] = [];
  for (const m of q.matchAll(/\S+/g)) items.push({ kind: 'text', raw: m[0], quoted: false, start: m.index, end: m.index + m[0].length });
  if (items.length === 0) return null;
  return items.length === 1 ? items[0]! : { kind: 'and', items, start: items[0]!.start, end: items.at(-1)!.end };
}

/** The tree of a query, or null for an empty one. Never throws. */
export function parseQuery(query: string): QueryNode | null {
  if (!query.trim()) return null;
  try {
    return parseTokens(lex(query));
  } catch {
    return literalNode(query);
  }
}

type Fold = { body: string; trackers: unknown; text: string };
const foldCache = [new WeakMap<LocalNote, Fold>(), new WeakMap<LocalNote, Fold>()];
const bodyFoldCache = new WeakMap<LocalNote, Fold>();

/** The note as folded lines (title, body, tags, place), read through its gated copy when gated, kept per note. */
function foldedNote(n: LocalNote, gated: boolean): string {
  const cache = foldCache[gated ? 1 : 0]!;
  const hit = cache.get(n);
  if (hit && hit.body === n.body && hit.trackers === n.trackers) return hit.text;
  const safe = gated ? gatedSearchCopy(n) : n;
  const text = [safe.title, ...indexedBodyText(safe).split('\n'), ...safe.tags, indexedPlaceText(safe)].map(foldForMatch).join('\n');
  cache.set(n, { body: n.body, trackers: n.trackers, text });
  return text;
}

function foldedBody(n: LocalNote): string {
  const hit = bodyFoldCache.get(n);
  if (hit && hit.body === n.body && hit.trackers === n.trackers) return hit.text;
  const text = indexedBodyText(n).split('\n').map(foldForMatch).join('\n');
  bodyFoldCache.set(n, { body: n.body, trackers: n.trackers, text });
  return text;
}

const TASK_LINE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[ xX]\]/m;
const OPEN_TASK_LINE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[ \]/m;
const TABLE_RULE = /^[ \t]*(?:\|[ \t]*)?:?-{3,}:?[ \t]*\|/m;
const CODE = /^[ \t]*(?:`{3,}|~{3,})|`[^`\n]+`/m;
const CALLOUT = /^[ \t]*>[ \t]*\[![\p{L}\p{N}_-]+\]/mu;

function hasLink(body: string): boolean {
  if (/\bhttps?:\/\/\S/.test(body)) return true;
  const close = nextStop(body, /[\]\n]/);
  for (let i = body.indexOf('[['); i >= 0; i = body.indexOf('[[', i + 1)) {
    const end = close(i + 1);
    if (end > i + 2 && body.startsWith(']]', end)) return true;
  }
  return false;
}

/** Which `has:` file-family bits one attachment's MIME type and name set. */
function fileMetaBits(mime: string, name: string): number {
  let bits = HAS_BITS.file!;
  if (/^image\//i.test(mime)) bits |= HAS_BITS.image!;
  if (/^application\/pdf$/i.test(mime) || /\.pdf$/i.test(name)) bits |= HAS_BITS.pdf!;
  if (/^audio\//i.test(mime)) bits |= HAS_BITS.audio!;
  return bits;
}

/** The kinds of file a body attaches: any file at all, and pictures, PDFs and sound by type or name. */
function fileFamilyBits(body: string): number {
  if (!body.includes('pn:file/')) return 0;
  let bits = HAS_BITS.file!;
  for (const link of attachmentLinks(body, { acrossLines: true, anyId: true })) {
    bits |= fileMetaBits(link.mime, link.name);
  }
  return bits;
}

type Bits = { body: string; trackers: unknown; bits: number };
const bitCache = new WeakMap<LocalNote, Bits>();

/** What a note holds, one bit per `has:` kind, kept per note and read again only when its body or trackers change. */
function structureBits(n: LocalNote): number {
  const hit = bitCache.get(n);
  if (hit && hit.body === n.body && hit.trackers === n.trackers) return hit.bits;
  let bits = 0;
  if (MARKDOWN_NOTE_TYPES.includes(n.type)) {
    const body = indexedBodyText(n);
    const has = (re: RegExp, bit: number) => {
      if (re.test(body)) bits |= bit;
    };
    if (body.includes('pn:img/') || markdownLinks(body, { picture: true, oneLine: true, target: 'line', targetIs: /./ }).length) bits |= HAS_BITS.image!;
    has(TASK_LINE, HAS_BITS.task!);
    has(OPEN_TASK_LINE, HAS_BITS['open-task']!);
    if (hasLink(body)) bits |= HAS_BITS.link!;
    has(TABLE_RULE, HAS_BITS.table!);
    has(CODE, HAS_BITS.code!);
    has(CALLOUT, HAS_BITS.callout!);
    bits |= fileFamilyBits(body);
  } else if (hasVaultFiles(n.type) && n.body.includes('pn:file/')) {
    for (const file of vaultFiles(n.body)) bits |= fileMetaBits(file.mime, file.name);
  }
  if (loginHasTotp(n)) bits |= HAS_BITS.totp!;
  if (readLocation(n.trackers)) bits |= HAS_BITS.location!;
  if ((scheduleOf(n.trackers, n.type)?.alerts?.length ?? 0) > 0) bits |= HAS_BITS.reminder!;
  bitCache.set(n, { body: n.body, trackers: n.trackers, bits });
  return bits;
}

const dayCache = new WeakMap<LocalNote, { created: string; edited: string; at: string }>();

function daysOf(n: LocalNote): { created: string; edited: string } {
  const edited = editedAtOf(n);
  const hit = dayCache.get(n);
  if (hit && hit.at === edited) return hit;
  const days = { created: toLocalIso(new Date(n.createdAt)), edited: toLocalIso(new Date(edited)), at: edited };
  dayCache.set(n, days);
  return days;
}

/** The day an item is for: a journal entry's day, a scheduled item's day, else the day it was made. */
function itemDay(n: LocalNote): string {
  const { dated } = traitsOf(n.type);
  if (dated === 'entry') return entryDayOf(n);
  if (dated === 'schedule') return journalDateOf(n) ?? daysOf(n).created;
  return daysOf(n).created;
}

const inRange = (day: string, r: Range) => (r.from === null || day >= r.from) && (r.to === null || day <= r.to);
const truth = (b: boolean): Truth => (b ? TRUE : FALSE);

type Evaluate = (n: LocalNote, gated: boolean) => Truth;

type FoldOf = (n: LocalNote, gated: boolean) => string;

/** A fold with the scope's extra body words after it; a gated note never takes them. */
function withExtra(fold: FoldOf, scope: QueryScope): FoldOf {
  if (!scope.extraBodyText) return fold;
  const extra = scope.extraBodyText.split('\n').map(foldForMatch).join('\n');
  return (n, gated) => (gated ? fold(n, gated) : `${fold(n, gated)}\n${extra}`);
}

function textEval(raw: string, quoted: boolean, fold: FoldOf): Evaluate {
  const wrapped = !quoted ? raw : raw.includes('"') ? `“${raw}”` : `"${raw}"`;
  const pred = buildFoldedTermsPredicate(wrapped);
  if (!pred) return () => TRUE;
  const phrase = quoted ? textMatcher(raw, true) : null;
  return (n, gated) => truth(pred(fold(n, gated)) || (!gated && phrase !== null && bodySaysPhrase(n, phrase)));
}

function opEval(node: Extract<QueryNode, { kind: 'op' }>, scope: QueryScope, today: string): Evaluate {
  const { key, value, quoted } = node;
  const v = value.toLowerCase();
  switch (key) {
    case 'tag': {
      const branch = value.endsWith('/*');
      const want = foldForMatch(normalizeTag(branch ? value.slice(0, -2) : value));
      return (n, gated) => truth(effectiveNoteTags(n, gated).some((t) => {
        const f = foldForMatch(t);
        return f === want || (branch && f.startsWith(`${want}/`));
      }));
    }
    case 'folder': {
      const branch = value.endsWith('/*');
      const want = foldForMatch(branch ? value.slice(0, -2) : value).replace(/\s*\/\s*/g, '/');
      const hits = new Set<string>();
      for (const [id, path] of scope.folderPaths ?? []) {
        const f = foldForMatch(path);
        const leaf = f.slice(f.lastIndexOf('/') + 1);
        if (f === want || leaf === want || (branch && (f.startsWith(`${want}/`) || f.includes(`/${want}/`)))) hits.add(id);
      }
      return (n) => truth(n.folderId != null && hits.has(n.folderId));
    }
    case 'type': {
      const types = new Set(TYPE_NAMES[v]);
      return (n) => truth(types.has(n.type));
    }
    case 'title': {
      const match = quoted ? textMatcher(value, true) : textTermsMatcher(value);
      return (n, gated) => truth(match(deriveDisplayTitle(n, gated)) !== null);
    }
    case 'body': {
      const ev = textEval(value, quoted, withExtra((n) => foldedBody(n), scope));
      return (n, gated) => (gated ? UNKNOWN : ev(n, false));
    }
    case 'place': {
      const match = quoted ? textMatcher(value, true) : textTermsMatcher(value);
      return (n, gated) => (gated ? UNKNOWN : truth(match(indexedPlaceText(n)) !== null));
    }
    case 'has': {
      const bit = HAS_BITS[v]!;
      return (n, gated) => (gated ? UNKNOWN : truth((structureBits(n) & bit) !== 0));
    }
    case 'is':
      return isEval(v, today);
    default:
      return dateEval(key, rangeOf(value, today, PLAIN_DATE_KEYS.has(key))!);
  }
}

function isEval(v: string, today: string): Evaluate {
  switch (v) {
    case 'pinned':
    case 'starred': return (n) => truth(n.starred === 1);
    case 'archived': return (n) => truth(n.archived === 1);
    case 'locked':
    case 'readonly': return (n) => truth(n.locked === 1);
    case 'protected':
    case 'pin': return (n) => truth(n.pinProtected === 1);
    case 'unfiled': return (n) => truth(!n.folderId);
    // Gated: a header tag answers; with none, an inline tag in the body might.
    case 'untagged': return (n, gated) => (n.tags.length > 0 ? FALSE : gated ? UNKNOWN : truth(effectiveNoteTags(n).length === 0));
    case 'overdue':
      return (n, gated) => {
        if (gated) return UNKNOWN;
        if (!MARKDOWN_NOTE_TYPES.includes(n.type)) return FALSE;
        return truth(extractDatedOpenTasksFromBody(n.body).some((task) => task.reminder.day < today));
      };
    default: return (n, gated) => (gated ? UNKNOWN : truth((structureBits(n) & HAS_BITS['open-task']!) !== 0));
  }
}

function dateEval(key: QueryKey, r: Range): Evaluate {
  if (key === 'created') return (n) => truth(inRange(daysOf(n).created, r));
  if (key === 'edited' || key === 'updated') return (n) => truth(inRange(daysOf(n).edited, r));
  // The day a dated item is for lives in its trackers: behind a gate, unknown.
  const test = key === 'before' ? (d: string) => d < r.from! : key === 'after' ? (d: string) => d > r.to! : (d: string) => inRange(d, r);
  return (n, gated) => (gated && traitsOf(n.type).dated !== null ? UNKNOWN : truth(test(itemDay(n))));
}

/** With `free`, a plain word outside any negation reads as true: what the query's structure alone keeps. */
function compile(node: QueryNode, scope: QueryScope, today: string, free = false): Evaluate {
  switch (node.kind) {
    case 'text': return free && !node.quoted ? () => TRUE : textEval(node.raw, node.quoted, withExtra(foldedNote, scope));
    case 'op': return opEval(node, scope, today);
    case 'not': {
      const inner = compile(node.item, scope, today);
      return (n, gated) => (2 - inner(n, gated)) as Truth;
    }
    case 'and': {
      const items = node.items.map((i) => compile(i, scope, today, free));
      return (n, gated) => {
        let out: Truth = TRUE;
        for (const ev of items) {
          const r = ev(n, gated);
          if (r === FALSE) return FALSE;
          if (r < out) out = r;
        }
        return out;
      };
    }
    case 'or': {
      const items = node.items.map((i) => compile(i, scope, today, free));
      return (n, gated) => {
        let out: Truth = FALSE;
        for (const ev of items) {
          const r = ev(n, gated);
          if (r === TRUE) return TRUE;
          if (r > out) out = r;
        }
        return out;
      };
    }
  }
}

/** The truth of a parsed query for one note: true, false, or unknown when it rests on a gated note's content. */
export function evaluateNote(node: QueryNode, n: LocalNote, scope: QueryScope = {}): Truth {
  return compile(node, scope, scope.today ?? toLocalIso(new Date()))(n, Boolean(scope.isGated?.(n)));
}

/** Whether a note is listed for a query: only a definite true lists it. */
export function matchesQuery(query: string, n: LocalNote, scope: QueryScope = {}): boolean {
  const node = parseQuery(query);
  return node !== null && evaluateNote(node, n, scope) === TRUE;
}

export interface QueryFilterOptions extends QueryScope {
  compareFallback?: (a: LocalNote, b: LocalNote) => number;
  /** The plain index's ranking of the query's positive words (`searchNotes`). */
  rank?: (text: string) => readonly string[];
}

/** The notes of `list` a query lists: the ranked ones first, then the rest in the caller's order. */
export function filterByQuery(query: string, list: readonly LocalNote[], opts: QueryFilterOptions = {}): LocalNote[] {
  const node = parseQuery(query);
  if (!node) return [];
  const ev = compile(node, opts, opts.today ?? toLocalIso(new Date()));
  const gated = new Set<string>();
  const hits = list.filter((n) => {
    const shut = Boolean(opts.isGated?.(n));
    if (shut) gated.add(n.id);
    return ev(n, shut) === TRUE;
  });
  const words = opts.rank ? positiveText(node) : '';
  const order = new Map<string, number>();
  // The index may still hold a gated note's body from before a relock: a
  // gated note never takes a place from it, only from the caller's order.
  if (words) opts.rank!(words).forEach((id, i) => {
    if (!gated.has(id)) order.set(id, i);
  });
  if (order.size === 0) {
    if (opts.compareFallback) hits.sort(opts.compareFallback);
    return hits;
  }
  const ranked = hits.filter((n) => order.has(n.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const rest = hits.filter((n) => !order.has(n.id));
  if (opts.compareFallback) rest.sort(opts.compareFallback);
  return [...ranked, ...rest];
}

/**
 * The notes of `list` a query's filters keep, its plain words outside any
 * negation read as true (`tag:work (budget OR finance)` keeps the notes
 * tagged work): the notes search by meaning may score for it.
 */
export function filterByStructuralQuery(query: string, list: readonly LocalNote[], scope: QueryScope = {}): LocalNote[] {
  const node = parseQuery(query);
  if (!node) return [...list];
  const ev = compile(node, scope, scope.today ?? toLocalIso(new Date()), true);
  return list.filter((n) => ev(n, Boolean(scope.isGated?.(n))) === TRUE);
}

function walkPositive(node: QueryNode, visit: (n: Extract<QueryNode, { kind: 'text' | 'op' }>) => void): void {
  if (node.kind === 'not') return;
  if ('items' in node) for (const item of node.items) walkPositive(item, visit);
  else visit(node);
}

function positiveText(node: QueryNode, field: 'body' | 'title' | 'tag' = 'body'): string {
  const words: string[] = [];
  walkPositive(node, (n) => {
    if (n.kind === 'text') words.push(n.quoted ? `"${n.raw}"` : n.raw);
    else if (n.key === field) {
      const value = field === 'tag' ? normalizeTag(n.value.replace(/\/\*$/, '')) : n.value;
      words.push(n.quoted ? `"${value}"` : value);
    }
  });
  return words.join(' ');
}

/** The words to find of a query, its operators and negated parts left out: for the find bar and the snippets. */
export function extractPositiveSearchText(query: string, field: 'body' | 'title' | 'tag' = 'body'): string {
  const node = parseQuery(query);
  return node ? positiveText(node, field) : '';
}

/** The plain words of a query that are neither quoted nor negated, with where each stands. */
export function freeTextTerms(query: string): Array<{ raw: string; start: number; end: number }> {
  const node = parseQuery(query);
  const out: Array<{ raw: string; start: number; end: number }> = [];
  if (node) walkPositive(node, (n) => {
    if (n.kind === 'text' && !n.quoted) out.push({ raw: n.raw, start: n.start, end: n.end });
  });
  return out;
}

export interface FilterChip {
  key: QueryKey;
  value: string;
  negated: boolean;
  /** The text of the chip as it stands in the query, its minus included. */
  raw: string;
  start: number;
  end: number;
}

/**
 * The structured filters of a query that stand alone at its top level (a
 * filter, or a negated one), in the order typed, for a row of removable
 * chips. One inside an OR or a negated group is not a filter of its own, so
 * it gets no chip: taking it out would change what the rest means.
 */
export function extractFilterChips(query: string): FilterChip[] {
  const node = parseQuery(query);
  if (!node) return [];
  const out: FilterChip[] = [];
  for (const item of node.kind === 'and' && !node.group ? node.items : [node]) {
    const op = item.kind === 'op' ? item : item.kind === 'not' && item.item.kind === 'op' ? item.item : null;
    if (!op) continue;
    const { start, end } = item.group ?? item;
    out.push({ key: op.key, value: op.value, negated: item !== op, raw: query.slice(start, end), start, end });
  }
  return out;
}

/** The query with one chip taken out, the space around it closed up. */
export function removeFilterChip(query: string, chip: FilterChip): string {
  let { start, end } = chip;
  if (query.slice(start, end) !== chip.raw) {
    start = query.indexOf(chip.raw);
    if (start < 0) return query;
    end = start + chip.raw.length;
  }
  const head = query.slice(0, start).replace(/\s+$/, '');
  const tail = query.slice(end).replace(/^\s+/, '');
  return head && tail ? `${head} ${tail}` : head || tail;
}
