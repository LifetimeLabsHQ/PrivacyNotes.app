/**
 * How a markdown body reads, line by line, for the line merge of bodyMerge.ts:
 * each line's role and the containers around it, read the way markdown-it
 * and the editor read them. Pure, like the merge.
 */
import type { BodyMergeBailReason } from './bodyMerge';
import { nextFence, type Fence } from './markdownFence';
import { dashCounts, isTableMarker, tableFillsFromMarker, tableWidthFromMarker } from './tableDelimiterRow';

/** A multi-line block found in the base: `[start, end)`. */
export type Block = { start: number; end: number };

/** A pipe table in the base: header at `start`, rows `[start + 2, rowsEnd)`, marker lines `[rowsEnd, end)`. */
export type Table = Block & { rowsEnd: number; cols: number; fills: boolean };

/** An HTML block as markdown-it reads it: `kind` is its CommonMark start condition, 1 to 7. */
type HtmlBlock = Block & { kind: number };

/**
 * How one body reads, line by line. `sig` names each line's markdown role
 * ('' for plain text): front matter, fence, math, table or HTML block, with
 * enough detail (fence run, column count, a colored row's position, the HTML
 * block kind) that a line moved into another block of the same kind still
 * reads as different.
 */
export type Doc = {
  strip: string[];
  sig: string[];
  fmEnd: number | null;
  unclosedFence: boolean;
  unclosedMath: number;
  /** An HTML block that runs to a closing marker (a comment, `<pre>`) and never finds it. */
  unclosedHtml: boolean;
  /** HTML elements still open at the end of the body, which the browser would wrap the rest in. */
  openTags: string;
  /** Lines that open, close or end an HTML block. */
  htmlEdge: Uint8Array;
  /** Callout openers (or lines that look like one) whose block a line without a quote marker follows. */
  calloutEdge: Uint8Array;
  /** Set when a container could not be read for sure: the merge refuses rather than guess. */
  unsure: BodyMergeBailReason | null;
  tables: Table[];
  math: Block[];
  html: HtmlBlock[];
};

// ---------------------------------------------------------------------------
// Markdown structure

/**
 * A line without any container prefix or indentation: quote, callout and
 * columns markers, list markers, footnote labels and all leading whitespace. Coarser than
 * markdown-it on purpose: the delimiter checks read it, so an indented line
 * that only looks like a fence still counts as one there.
 */
function stripContainerPrefix(line: string, expired: () => boolean): string {
  let s = line;
  for (let count = 1; ; count++) {
    if (count % 256 === 0 && expired()) return '';
    const m = /^[ \t]*(?:>[ ]?|(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)|\[\^[^ \]]+\]:)/.exec(s);
    if (!m || m[0].length === 0) break;
    s = s.slice(m[0].length);
  }
  return s.replace(/^[ \t]+/, '');
}

/** A line inside `depth` quotes without their markers, or null when it has fewer (the quote ended there). */
function insideQuotes(line: string, depth: number): string | null {
  let s = line;
  for (let k = 0; k < depth; k++) {
    const m = /^ {0,3}>/.exec(s);
    if (!m) return null;
    s = s.slice(m[0].length);
    if (s[0] === ' ') s = s.slice(1);
  }
  return s;
}

function quoteCount(line: string, expired: () => boolean): number {
  let depth = 0;
  for (;;) {
    const rest = insideQuotes(line, 1);
    if (rest === null) break;
    if (++depth % 256 === 0 && expired()) break;
    line = rest;
  }
  return depth;
}

const MAX_CONTAINERS = 64;
const HTML_TOKEN_PASSES = 8;

/**
 * The list items that may still be open, by quote depth: each item is the
 * column its content starts at inside that quote. `fuzzy` marks a depth where
 * a lazy line or a marker markdown-it may read as text left some of them
 * possibly closed, so any of them (or none) may hold the next line.
 */
type Containers = { overflow?: boolean; cols: number[][]; fuzzy: boolean[]; q: number; para: boolean };

/** One line read through its quote and list containers, the way markdown-it's block rules see it. */
type LineRead = {
  q: number;
  /** The column the text starts at inside its innermost quote. */
  n: number;
  /** The content columns of the list items that may hold the text (0: none). */
  cs: number[];
  /** A block can start here: under four columns past its container in every reading. Null when the readings disagree or a tab blurs the column. */
  block: boolean | null;
  marker: boolean;
  /** A list marker right after a paragraph line that markdown-it may read as text instead. */
  loose: boolean;
  text: string;
  /** In line order: items closed past column `pop`, or an item opened at column `push`. */
  ops: { q: number; pop?: number; push?: number }[];
};

const LIST_MARKER = /^(?:[-*+]|(\d{1,9})[.)])(?=[ \t]|$)/;
const THEMATIC_BREAK = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/;
/** markdown-it-footnote's definition start: a label without spaces. */
const FOOTNOTE_DEF = /^\[\^[^ \]]+\]:/;
/** The editor's callout opener (calloutBlockRule in Callout.tsx), read from the `>` on. */
const CALLOUT = /^>\s?\[!([\w-]+)(?:\|[\w-]+)?\][+-]?\s?(.*)$/;
/** A callout opener anywhere in a line, behind any container prefix. */
const CALLOUT_ANYWHERE = />\s?\[![\w-]+(?:\|[\w-]+)?\]/;

/** `asRow`: the line is read as a further row of a table, which a footnote definition does not end. */
function readLine(raw: string, st: Containers, asRow = false): LineRead {
  let columns: number[] | undefined;
  const ops: LineRead['ops'] = [];
  let s = raw;
  let q = 0;
  let col = 0;
  let marker = false;
  let loose = false;
  for (;;) {
    const sp = /^[ \t]*/.exec(s)![0];
    const text = s.slice(sp.length);
    const n = col + sp.length;
    const open: number[] = columns ?? (st.cols[q] ?? []).filter((c) => c <= n);
    if (q + open.length > MAX_CONTAINERS || ops.length > MAX_CONTAINERS * 2) {
      st.overflow = true;
      return { q, n, cs: [0], block: null, marker, loose, text, ops: [] };
    }
    const cs = st.fuzzy[q] ? [...new Set([0, ...open])] : [open.reduce((max, c) => Math.max(max, c), 0)];
    const read = (block: boolean | null): LineRead => ({ q, n, cs, block, marker, loose, text, ops });
    if (text === '') return read(true);
    ops.push({ q, pop: n });
    if (sp.includes('\t')) return read(null);
    const near = cs.filter((c) => n - c <= 3).length;
    if (near < cs.length) return read(near === 0 ? false : null);
    columns = open;
    if (text[0] === '>') {
      columns = undefined;
      s = text.slice(1);
      if (s[0] === ' ') s = s.slice(1);
      q++;
      col = 0;
      continue;
    }
    if (THEMATIC_BREAK.test(text)) return read(true);
    const m = LIST_MARKER.exec(text);
    if (!m) {
      const fn = FOOTNOTE_DEF.exec(text);
      // A definition ends no quote: after a quote's paragraph, markdown-it reads it as a lazy line of that paragraph.
      if (!fn || asRow || (st.para && q < st.q)) return read(true);
      // A pipe may make the line a table header instead, which markdown-it tries first.
      if (text.includes('|') || cs.length > 1) return read(null);
      const after = text.slice(fn[0].length);
      const spaces = /^[ \t]*/.exec(after)![0];
      if (spaces.includes('\t')) return read(null);
      // markdown-it-footnote reads the definition's blocks four columns past its container. The
      // first line counts from the colon, and its indent below those four columns counts on top.
      const c = cs[0]! + 4;
      const rel = spaces.length < c ? spaces.length : spaces.length - c;
      marker = true;
      open.push(c);
      ops.push({ q, push: c });
      s = after.slice(spaces.length);
      col = c + rel;
      continue;
    }
    const after = text.slice(m[0].length);
    if (after[0] === '\t') return read(null);
    const spaces = /^ */.exec(after)![0].length;
    const empty = after.trim() === '';
    // CommonMark: five or more spaces after the marker start indented code one column in.
    const gap = empty || spaces >= 5 ? 1 : spaces;
    marker = true;
    // An empty item or an ordered one not starting at 1 cannot interrupt a paragraph.
    if (st.para && (empty || (m[1] !== undefined && Number(m[1]) !== 1))) loose = true;
    const c = n + m[0].length + gap;
    open.push(c);
    ops.push({ q, push: c });
    s = after.slice(Math.min(gap, spaces));
    col = c;
  }
}

/**
 * Applies a block-level line's container changes; a line that may be lazy,
 * or that cannot be read for sure, only blurs them. True when the line may be
 * a lazy continuation of a paragraph in a quote or list item it would
 * otherwise close.
 */
function commitLine(st: Containers, r: LineRead): boolean {
  const soft = r.loose || r.block === null || (st.para && !r.marker && r.text !== '');
  let closes = st.q > r.q;
  for (const op of r.ops) {
    const cols = (st.cols[op.q] ??= []);
    if (op.push !== undefined) {
      if (!cols.includes(op.push)) cols.push(op.push);
      if (cols.length > MAX_CONTAINERS) st.overflow = true;
      if (soft) st.fuzzy[op.q] = true;
      continue;
    }
    const keep = cols.filter((c) => c <= op.pop!);
    if (keep.length === cols.length) continue;
    closes = true;
    if (soft) st.fuzzy[op.q] = true;
    else {
      st.cols[op.q] = keep;
      if (!keep.length) st.fuzzy[op.q] = false;
    }
  }
  if (soft) {
    for (let l = r.q + 1; l < st.cols.length; l++) if (st.cols[l]!.length) st.fuzzy[l] = true;
  } else {
    st.cols.length = Math.min(st.cols.length, r.q + 1);
    st.fuzzy.length = Math.min(st.fuzzy.length, r.q + 1);
  }
  // A lazy line keeps the deeper container open for the lines after it.
  st.q = soft ? Math.max(st.q, r.q) : r.q;
  return soft && st.para && closes;
}

/** Pipe-table cells in a row, the way markdown-it counts them: a pipe after a backslash is text, outer pipes open and close the row. */
export function cellCount(line: string): number {
  const t = line.trim();
  let pipes = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '|' && t[i - 1] !== '\\') pipes++;
  }
  let cells = pipes + 1;
  if (t.startsWith('|')) cells--;
  if (t.length > 1 && t.endsWith('|') && t[t.length - 2] !== '\\') cells--;
  return cells;
}

/**
 * The column count of a pipe table's delimiter row, read the way markdown-it
 * reads it: only pipes, dashes, colons and spaces, and no pipe needed, so a
 * bare `---` under a one-column header makes a table. Null when it is not one.
 */
function delimiterCols(text: string): number | null {
  if (!/^[-:|][-:|\s]*$/.test(text) || /^-\s/.test(text)) return null;
  return dashCounts(text)?.length ?? null;
}

/** A line markdown-it ends a pipe table at with no blank line: a heading, a rule or a fence. Quotes and list items end it by their container. */
function endsTable(text: string): boolean {
  return ATX_HEADING.test(text) || THEMATIC_BREAK.test(text) || nextFence(null, text, 0).isFence;
}

/** What a line could open, for a line whose containers cannot be read for sure. */
function structureOf(text: string): BodyMergeBailReason | null {
  if (/^(?:`{3,}|~{3,})/.test(text)) return 'markdown-fence';
  if (/^\$\$|\$\$\s*$/.test(text)) return 'markdown-math';
  if (text.startsWith('<')) return 'markdown-html';
  if (text.includes('|')) return 'markdown-table';
  return null;
}

// markdown-it's HTML block rule (CommonMark 4.6), with `html: true` as the editor loads notes.
const HTML_BLOCK_NAMES =
  'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|' +
  'fieldset|figcaption|figure|footer|form|frame|frameset|h1|h2|h3|h4|h5|h6|head|header|hr|html|iframe|legend|li|link|' +
  'main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|' +
  'title|tr|track|ul';
const HTML_ATTR = `(?:\\s+[a-zA-Z_:][a-zA-Z0-9:._-]*(?:\\s*=\\s*(?:[^"'=<>\`\\x00-\\x20]+|'[^']*'|"[^"]*"))?)`;
const HTML_OPEN_TAG = `<([A-Za-z][A-Za-z0-9\\-]*)${HTML_ATTR}*\\s*(\\/?)>`;
const HTML_CLOSE_TAG = `<\\/([A-Za-z][A-Za-z0-9\\-]*)\\s*>`;

/** Each kind's start, and for kinds 1 to 5 the marker that ends it; kinds 6 and 7 end at a blank line. */
const HTML_BLOCKS: [RegExp, RegExp | null][] = [
  [/^<(?:script|pre|style|textarea)(?=\s|>|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--/, /--!?>/],
  [/^<\?/, /\?>/],
  [/^<![A-Za-z]/, />/],
  [/^<!\[CDATA\[/, /\]\]>/],
  [new RegExp(`^</?(?:${HTML_BLOCK_NAMES})(?=\\s|/?>|$)`, 'i'), null],
  [new RegExp(`^(?:${HTML_OPEN_TAG}|${HTML_CLOSE_TAG})\\s*$`), null],
];

/** The kind (1 to 7) of HTML block a line at a block start opens, or 0. */
function htmlKind(text: string): number {
  if (text[0] !== '<') return 0;
  return HTML_BLOCKS.findIndex(([start]) => start.test(text)) + 1;
}

const HTML_TAG = new RegExp(`${HTML_OPEN_TAG}|${HTML_CLOSE_TAG}`, 'g');
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

/** A comment, processing instruction, declaration or CDATA section that closes on the line it opens on. */
const HTML_SPECIAL_CLOSED = /<!---?>|<!--[\s\S]*?--!?>|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<![A-Za-z][^>]*>/y;
/** What is left of one that does not: its opener, or its closer. */
const HTML_SPECIAL_OPEN = /<!--|<\?|<!\[CDATA\[|<![A-Za-z]/;
const HTML_SPECIAL_CLOSE = /--!?>|\?>|\]\]>/;

function unclosedSpecial(text: string, raw: boolean) {
  const comment = Math.max(text.lastIndexOf('-->'), raw ? text.lastIndexOf('--!>') : -1);
  const instruction = text.lastIndexOf('?>');
  const data = text.lastIndexOf(']]>');
  return (i: number) =>
    (text.startsWith('<!--', i) && i + 4 > comment && !text.startsWith('<!-->', i) && !text.startsWith('<!--->', i)) ||
    (text.startsWith('<?', i) && i + 2 > instruction) ||
    (text.startsWith('<![CDATA[', i) && i + 9 > data);
}

// Removing one token may join two fragments into another. Only reconsider
// a bounded number of layers, and never rescan an unclosed suffix.
function stripClosedSpecial(input: string, deadline: number): string | null {
  let out = input;
  for (let pass = 0; pass < HTML_TOKEN_PASSES; pass++) {
    if (performance.now() > deadline) return null;
    if (!HTML_SPECIAL_OPEN.test(out)) return out;
    const unclosed = unclosedSpecial(out, true);
    const end = out.lastIndexOf('>');
    const pieces: string[] = [];
    let start = 0, tokens = 0;
    for (let i = out.indexOf('<'); i >= 0 && i < end; i = out.indexOf('<', i + 1)) {
      if (++tokens % 256 === 0 && performance.now() > deadline) return null;
      if (unclosed(i)) continue;
      HTML_SPECIAL_CLOSED.lastIndex = i;
      if (!HTML_SPECIAL_CLOSED.test(out)) continue;
      pieces.push(out.slice(start, i));
      start = HTML_SPECIAL_CLOSED.lastIndex;
      i = start - 1;
    }
    if (!pieces.length) return out;
    out = pieces.join('') + out.slice(start);
  }
  return HTML_SPECIAL_OPEN.test(out) ? null : out;
}

/**
 * The elements a line opens (positive) or closes (negative) without a match
 * on the same line, outside code spans. A tag start the line ends inside may
 * close on the next line, so it counts as one too. In raw HTML (`raw`, an
 * HTML block's line) a comment, processing instruction, declaration or CDATA
 * section left open counts as `<!`, and the browser reads everything after
 * it into it; in a paragraph those run over lines only within the paragraph,
 * which the line roles track.
 */
function tagChanges(line: string, raw: boolean, deadline: number): Map<string, number> {
  const text = line.replace(/(`+)[^`]*?\1/g, '');
  const net = new Map<string, number>();
  if (raw) {
    // Backticks are text in raw HTML.
    const rest = stripClosedSpecial(line, deadline);
    if (rest === null) return net.set('<!?', 1);
    const d = (HTML_SPECIAL_OPEN.test(rest) ? 1 : 0) - (HTML_SPECIAL_CLOSE.test(rest) ? 1 : 0);
    if (d) net.set('<!', d);
  }
  let tags = 0;
  for (const m of text.matchAll(HTML_TAG)) {
    if (++tags % 256 === 0 && performance.now() > deadline) return net.set('<!?', 1);
    const name = (m[1] ?? m[3] ?? '').toLowerCase();
    if (VOID_TAGS.has(name) || m[2] === '/') continue;
    net.set(name, (net.get(name) ?? 0) + (m[1] ? 1 : -1));
  }
  for (const [name, n] of net) if (n === 0) net.delete(name);
  if (/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?$/.test(text.replace(HTML_TAG, ''))) net.set('<', 1);
  return net;
}

/** markdown-it's html_inline at one position (html_re.mjs): a tag, comment, processing instruction, declaration or CDATA section. */
const INLINE_HTML = new RegExp(
  `${HTML_OPEN_TAG}|${HTML_CLOSE_TAG}|<!---?>|<!--(?:[^-]|-[^-]|--[^>])*-->|<[?][\\s\\S]*?[?]>|<![A-Za-z][^>]*>|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>`,
  'y',
);

/**
 * The inline HTML of one paragraph that runs over a line break, which the
 * editor drops or reads as one tag with every line inside it: read left to
 * right the way markdown-it does, after backslash escapes and code spans.
 * Each as its first and last line in the paragraph.
 */
function inlineHtmlOverLines(lines: string[], deadline: number): [number, number][] | null {
  const text = lines.join('\n');
  const starts: number[] = [];
  for (let k = 0, at = 0; k < lines.length; at += lines[k]!.length + 1, k++) starts.push(at);
  const lineOf = (pos: number) => {
    let lo = 0;
    for (let hi = starts.length - 1; lo < hi; ) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  // Where each length of backtick run occurs, and how far the scan has passed in each list: a code span
  // closes at the next run of its opener's length.
  const runs = new Map<number, { at: number[]; next: number }>();
  // Cursor jumps can skip every exact byte boundary. Count iterations instead.
  let steps = 0;
  const expired = () => ++steps % 256 === 0 && performance.now() > deadline;
  for (const m of text.matchAll(/`+/g)) {
    if (expired()) return null;
    const r = runs.get(m[0].length) ?? { at: [], next: 0 };
    r.at.push(m.index);
    runs.set(m[0].length, r);
  }
  const lastGt = text.lastIndexOf('>');
  const unclosed = unclosedSpecial(text, false);
  const out: [number, number][] = [];
  for (let i = 0; i < text.length; ) {
    if (expired()) return null;
    const ch = text[i];
    if (ch === '\\' && /[!-/:-@[-`{-~]/.test(text[i + 1] ?? '')) {
      i += 2;
      continue;
    }
    if (ch === '`') {
      let len = 1;
      while (text[i + len] === '`') {
        if (expired()) return null;
        len++;
      }
      const r = runs.get(len);
      while (r && r.next < r.at.length && r.at[r.next]! < i + len) {
        if (expired()) return null;
        r.next++;
      }
      const close = r?.at[r.next];
      i = close === undefined ? i + len : close + len;
      continue;
    }
    if (ch === '<' && i < lastGt) {
      if (unclosed(i)) {
        i++;
        continue;
      }
      INLINE_HTML.lastIndex = i;
      const m = INLINE_HTML.exec(text);
      if (m) {
        const end = i + m[0].length;
        if (m[0].includes('\n')) out.push([lineOf(i), lineOf(end - 1)]);
        i = end;
        continue;
      }
    }
    i++;
  }
  return out;
}

/** Whether a paragraph line opens a comment, processing instruction, declaration or CDATA section it does not close. */
export function opensInlineSpecial(line: string, deadline: number): boolean {
  const rest = stripClosedSpecial(line.replace(/(`+)[^`]*?\1/g, ''), deadline);
  return rest === null || HTML_SPECIAL_OPEN.test(rest);
}

/** The tag changes of a line with this role: raw HTML in an HTML block, inline HTML anywhere else. */
export function lineTags(role: string, line: string, deadline: number): Map<string, number> {
  return tagChanges(renderedPart(role, line, deadline), role.startsWith('h') && role !== 'hn', deadline);
}

/**
 * The part of a line with this role whose tags reach the page as markup:
 * none of code, a formula or front matter, and of a comment (or another
 * block that runs to a marker) only what follows its closing marker.
 */
function renderedPart(role: string, line: string, deadline: number): string {
  if (/^(?:f|m|F|t[HS])/.test(role)) return '';
  const m = /^h[oix]([2-5])$/.exec(role);
  if (!m) return line;
  const close = new RegExp(HTML_BLOCKS[Number(m[1]) - 1]![1]!.source, 'g');
  let end = -1, count = 0;
  for (const c of line.matchAll(close)) {
    if (++count % 256 === 0 && performance.now() > deadline) return '';
    end = c.index + c[0].length;
  }
  return end < 0 ? '' : line.slice(end);
}

/** Callouts nested deeper than this are not read: the merge refuses. */
const CALLOUT_MAX_DEPTH = 16;

/** How a body reads; `level` counts the callouts around it, whose bodies are read as documents of their own. */
export function analyze(lines: string[], level = 0, deadline = Infinity): Doc {
  const n = lines.length;
  const raw: string[] = [];
  const strip: string[] = [];
  const sig = Array.from({ length: n }, () => '');
  const doc: Doc = {
    strip,
    sig,
    fmEnd: null,
    unclosedFence: false,
    unclosedMath: 0,
    unclosedHtml: false,
    openTags: '',
    htmlEdge: new Uint8Array(n),
    calloutEdge: new Uint8Array(n),
    unsure: null,
    tables: [],
    math: [],
    html: [],
  };
  const unsure = (reason: BodyMergeBailReason) => {
    doc.unsure ??= reason;
  };

  let i = 0;
  if (level > CALLOUT_MAX_DEPTH) {
    unsure('markdown-container');
    return doc;
  }
  const expired = () => {
    if (performance.now() <= deadline) return false;
    unsure('edit-cap');
    return true;
  };
  for (const line of lines) {
    if (expired()) return doc;
    const text = line.replace(/\r?\n$/, '');
    raw.push(text);
    strip.push(stripContainerPrefix(text, expired));
    if (doc.unsure) return doc;
  }
  // Front matter only opens a note, never a callout body.
  if (level === 0 && n && raw[0] === '---') {
    for (let j = 1; j < n; j++) {
      if (raw[j] === '---' || raw[j] === '...') {
        doc.fmEnd = j;
        break;
      }
    }
  }
  if (doc.fmEnd !== null) {
    for (; i <= doc.fmEnd; i++) sig[i] = 'F';
  }

  // The first line at or after each index that could close a math block.
  const closer = new Int32Array(n + 1).fill(-1);
  for (let j = n - 1; j >= 0; j--) closer[j] = raw[j]!.trimEnd().endsWith('$$') ? j : closer[j + 1]!;
  // For each line, the next one with fewer quote markers: where a quote ends at the latest.
  const quotes = raw.map((line) => quoteCount(line, expired));
  if (doc.unsure) return doc;
  const quoteEnd = new Int32Array(n).fill(n);
  const stack: number[] = [];
  for (let j = n - 1; j >= 0; j--) {
    while (stack.length && quotes[stack[stack.length - 1]!]! >= quotes[j]!) stack.pop();
    quoteEnd[j] = stack.length ? stack[stack.length - 1]! : n;
    stack.push(j);
  }

  const st: Containers = { cols: [[]], fuzzy: [false], q: 0, para: false };
  let fence: { f: Fence; q: number; cs: number[] } | null = null;
  /**
   * Whether the line before is part of an open paragraph, which a lone tag
   * line (an HTML block of kind 7) cannot interrupt. Null when unclear.
   */
  let para: boolean | null = false;
  // The open paragraph's lines and their inline text, for inline HTML running over lines; and where joining two was unclear.
  let pLines: number[] = [];
  let pText: string[] = [];
  let pFuzzy: number[] = [];
  const flushPara = () => {
    if (pLines.length > 1) {
      const spans = inlineHtmlOverLines(pText, deadline);
      if (!spans) unsure('edit-cap');
      for (const [a, b] of spans ?? []) {
        if (pFuzzy.some((f) => a < f && f <= b)) unsure('markdown-html');
        for (let t = a; t <= b; t++) sig[pLines[t]!] = 'hn';
      }
    }
    pLines = [];
    pText = [];
    pFuzzy = [];
  };
  /** Adds a line of paragraph text: `open` says whether it continues the paragraph above (null: unclear). */
  const paraLine = (k: number, text: string, open: boolean | null) => {
    if (open === false || (pLines.length && pLines[pLines.length - 1] !== k - 1)) flushPara();
    else if (open === null && pLines.length) pFuzzy.push(pLines.length);
    pLines.push(k);
    pText.push(text);
  };
  while (i < n) {
    if (expired() || doc.unsure) return doc;
    if (fence) {
      const inner = insideQuotes(raw[i]!, fence.q);
      if (inner !== null) {
        const t = inner.trimStart();
        const lead = inner.slice(0, inner.length - t.length);
        // A tab may stand for one to four columns: both ends must agree.
        const widths = lead.includes('\t') ? [lead.replace(/\t/g, ' ').length, lead.replace(/\t/g, '    ').length] : [lead.length];
        const outside = (w: number) => fence!.cs.map((c) => t !== '' && w < c);
        const closes = (w: number) => fence!.cs.map((c) => w - c <= 3 && nextFence(fence!.f, t, 0).fence === null);
        const out = widths.flatMap(outside);
        const close = widths.flatMap(closes);
        if (out.some((x) => x !== out[0]) || close.some((x) => x !== close[0])) unsure('markdown-fence');
        if (!out[0]) {
          const tag = fence.f.char + fence.f.len;
          sig[i] = (close[0] ? 'fx' : 'fc') + tag;
          if (close[0]) fence = null;
          para = false;
          i++;
          continue;
        }
      }
      // The quote or list item holding the fence ended, and the fence with it.
      fence = null;
    }

    if (CALLOUT_ANYWHERE.test(raw[i]!)) {
      const lead = /^[ \t]*/.exec(raw[i]!)![0];
      const m = CALLOUT.exec(raw[i]!.slice(lead.length));
      // Only a callout at the top of its document is read; one in a quote or list item refuses.
      if (m && st.q === 0 && !lead.includes('\t') && lead.length <= 3 && (st.cols[0] ?? []).every((c) => c > lead.length)) {
        i = callout(i, m);
        st.cols = [[]];
        st.fuzzy = [false];
        st.q = 0;
        st.para = false;
        para = false;
        continue;
      }
      unsure('markdown-container');
    }

    const qBefore = st.q;
    const r = readLine(raw[i]!, st);
    const lazy = commitLine(st, r);
    if (st.overflow) { unsure('markdown-container'); return doc; }
    st.para = false;
    const s = r.text;
    const paraBefore: boolean | null = para;
    para = false;
    if (r.block !== true) {
      // Indented code, a lazy line, or a line whose container is unclear.
      if (r.block === null) {
        const reason = structureOf(s) ?? (FOOTNOTE_DEF.test(s) ? 'markdown-container' : null);
        if (reason) unsure(reason);
        if (s !== '') paraLine(i, s, null);
        para = null;
      } else {
        // A lazy line goes on with the paragraph; with none open, or in a new quote or list item, it is indented code.
        para = s === '' || r.marker || r.q > qBefore ? false : paraBefore;
        if (para !== false) paraLine(i, s, para);
      }
      // Indented code holds no paragraph a lazy line could join.
      st.para = s !== '' && para !== false;
      i++;
      continue;
    }
    // A quote inside a list item: where its later lines must start is not modeled.
    const nested = r.q > 0 && st.cols.slice(0, r.q).some((c) => c.length > 0);
    // A new list item or quote starts with no paragraph open; a marker that may be text leaves it unclear.
    const paraOpen = r.loose ? null : r.marker || r.q > qBefore ? false : paraBefore;

    const sepRead = i + 1 < n && s.includes('|') ? rowAt(i + 1, r) : false;
    const cols = sepRead ? delimiterCols(sepRead.text) : null;
    if (sepRead === null && delimiterCols(strip[i + 1]!) !== null) unsure('markdown-table');
    if (cols !== null && cellCount(s) === cols) {
      // markdown-it starts no table on a lazy line: the paragraph above swallows it.
      if (nested || lazy) unsure('markdown-table');
      let j = i + 2;
      for (; j < n; j++) {
        const row = rowAt(j, r);
        if (row === null) unsure('markdown-table');
        if (!row || isTableMarker(row.text) || endsTable(row.text)) break;
        // An HTML block or a formula may end the table too, depending on lines further down.
        if (/^(?:<|\$\$)/.test(row.text)) {
          unsure('markdown-table');
          break;
        }
      }
      const rowsEnd = j;
      // The editor takes a width marker, then a colors marker, and leaves any other line to the blocks after.
      let fills = false;
      for (let width = true; j < n && !fills; j++, width = false) {
        const row = rowAt(j, r);
        if (!row || !isTableMarker(row.text)) break;
        fills = tableFillsFromMarker(row.text) !== null;
        if (!fills && !(width && tableWidthFromMarker(row.text) !== null)) break;
      }
      doc.tables.push({ start: i, end: j, rowsEnd, cols, fills });
      // Cell colors name rows by position (the header is r0), so a colored table's rows carry theirs.
      const color = fills ? 'f' : '';
      sig[i] = 'tH' + cols + color;
      sig[i + 1] = 'tS' + cols;
      for (let k = i + 2; k < rowsEnd; k++) sig[k] = 'tR' + cols + (fills ? color + (k - i - 1) : '');
      for (let k = rowsEnd; k < j; k++) sig[k] = 'tM' + cols;
      i = j;
      continue;
    }

    if (s.startsWith('$$')) {
      const first = s.slice(2).trimEnd();
      if (first.endsWith('$$') && first.length > 2) {
        // The editor's one-line formula; with nothing between the dollars it is text.
        if (first.slice(0, -2).trim()) sig[i] = 'm1';
        else {
          st.para = para = true;
          paraLine(i, s, paraOpen);
        }
        i++;
        continue;
      }
      if (nested || (r.q > 0 && quotes[i] !== r.q)) unsure('markdown-math');
      const end = closer[i + 1]!;
      // Inside a quote the search stops where the quote ends; a line that may be a lazy part of it is unclear.
      const bound = r.q > 0 ? quoteEnd[i]! : n;
      if (end >= 0 && end < bound) {
        const textAt = (k: number) => (insideQuotes(raw[k]!, r.q) ?? '').trim();
        let latex = first.trim() !== '' || textAt(end).slice(0, -2).trim() !== '';
        for (let k = i + 1; !latex && k < end; k++) latex = textAt(k) !== '';
        if (latex) {
          doc.math.push({ start: i, end: end + 1 });
          sig[i] = 'mo';
          for (let k = i + 1; k < end; k++) sig[k] = 'mi';
          sig[end] = 'mc';
          i = end + 1;
          continue;
        }
        // The editor reads no formula in an empty pair and tries the next `$$`.
        st.para = para = true;
        paraLine(i, s, paraOpen);
        i++;
        continue;
      }
      if (end >= 0 && bound < n && raw[bound]!.trim() !== '') unsure('markdown-math');
      // markdown-it reads a `$$` with no closer as plain text.
      doc.unclosedMath++;
      st.para = para = true;
      paraLine(i, s, paraOpen);
      i++;
      continue;
    }
    const f = nextFence(null, s, 0);
    if (f.isFence && f.fence) {
      if (nested) unsure('markdown-fence');
      fence = { f: f.fence, q: r.q, cs: r.cs };
      sig[i] = 'fo' + fence.f.char + fence.f.len;
      i++;
      continue;
    }
    let kind = htmlKind(s);
    if (kind === 7 && paraOpen !== false) {
      if (paraOpen === null) unsure('markdown-html');
      kind = 0;
    }
    if (kind) {
      i = htmlBlock(i, r, kind, nested);
      continue;
    }
    st.para = true;
    // A heading, a rule or a setext underline closes the paragraph; a link reference definition is not modeled.
    if (/^\[[^\]]*\]:/.test(s)) para = null;
    else para = !(s === '' || ATX_HEADING.test(s) || THEMATIC_BREAK.test(s) || (paraBefore !== false && /^=+\s*$/.test(s)));
    if (para !== false) paraLine(i, s, paraOpen);
    i++;
  }
  flushPara();
  doc.unclosedFence ||= fence !== null;

  // Elements left open carry on past their block: the browser wraps everything after them.
  const depth = new Map<string, number>();
  for (let k = 0; k < n; k++) {
    if (expired()) return doc;
    const tags = lineTags(sig[k]!, raw[k]!, deadline);
    if (expired()) return doc;
    if (tags.has('<!?')) { unsure('markdown-html'); return doc; }
    for (const [name, d] of tags) depth.set(name, Math.max(0, (depth.get(name) ?? 0) + d));
  }
  doc.openTags = [...depth].filter(([, d]) => d > 0).map(([name, d]) => name + d).sort().join(' ');
  return doc;

  /**
   * Reads the callout line `i` opens the way calloutBlockRule does: it runs
   * to the first line that does not start with `>` (no lazy line, any
   * indent), and its body, those lines without their first `>`, is read as a
   * document of its own (a column's title is its first line). Returns the
   * line after it.
   */
  function callout(i: number, m: RegExpExecArray): number {
    const body: string[] = [];
    // A quote reads a `>` past three spaces or a tab, or a tab after it, differently: refuse rather than guess which.
    const quoteless = (line: string) => /^(?: {4,}|[ ]*\t)|^[ \t]*>[^\S ]/.test(line);
    if (quoteless(raw[i]!)) unsure('markdown-container');
    let j = i + 1;
    for (; j < n && /^[ \t]*>/.test(raw[j]!); j++) {
      if (quoteless(raw[j]!)) unsure('markdown-container');
      body.push(raw[j]!.replace(/^[ \t]*>\s?/, '') + '\n');
    }
    // The body is parsed as one text, where an empty last line is no line at all.
    if (body[body.length - 1] === '\n') body.pop();
    const titled = m[1]!.toLowerCase() === 'col' && m[2]!.trim() !== '';
    if (titled) body.unshift(m[2]! + '\n');
    const at = titled ? i : i + 1;
    if (doc.unsure || expired()) return j;
    const sub = analyze(body, level + 1, deadline);
    for (let t = 0; t < body.length; t++) {
      sig[at + t] = sub.sig[t]!;
      doc.htmlEdge[at + t] = sub.htmlEdge[t]!;
      doc.calloutEdge[at + t] = sub.calloutEdge[t]!;
    }
    const move = <B extends Block>(b: B): B => ({ ...b, start: b.start + at, end: b.end + at });
    doc.tables.push(...sub.tables.map((t) => ({ ...move(t), rowsEnd: t.rowsEnd + at })));
    doc.math.push(...sub.math.map(move));
    doc.html.push(...sub.html.map(move));
    if (sub.unsure) unsure(sub.unsure);
    doc.unclosedFence ||= sub.unclosedFence;
    doc.unclosedMath += sub.unclosedMath;
    doc.unclosedHtml ||= sub.unclosedHtml;
    // The next line starts a block of its own, where a quote would take it in as a lazy line.
    if (j < n && raw[j]!.trim() !== '') doc.calloutEdge[i] = 1;
    return j;
  }

  /**
   * Reads the HTML block of `kind` that line `i` opens, the way markdown-it
   * does: kinds 1 to 5 run to their closing marker, blank lines included;
   * kinds 6 and 7 run to the next blank line. Either ends early at a line
   * outside the quote or list item it sits in. Returns the line after it.
   */
  function htmlBlock(i: number, r: LineRead, kind: number, nested: boolean): number {
    const close = HTML_BLOCKS[kind - 1]![1];
    let closed = close !== null && close.test(r.text);
    let j = i + 1;
    let cut = false;
    for (; !closed && j < n; j++) {
      const inner = insideQuotes(raw[j]!, r.q);
      if (inner === null) {
        // A blank line ends the quote; any other line is lazy or ends it, and either way ends the block.
        if (raw[j]!.trim() !== '') unsure('markdown-html');
        cut = true;
        break;
      }
      const t = inner.trimStart();
      if (t === '') {
        if (close === null) break;
        continue;
      }
      const lead = inner.slice(0, inner.length - t.length);
      const widths = lead.includes('\t') ? [lead.replace(/\t/g, ' ').length, lead.replace(/\t/g, '    ').length] : [lead.length];
      const out = widths.flatMap((w) => r.cs.map((c) => w < c));
      if (out.some((x) => x !== out[0])) unsure('markdown-html');
      if (out[0]) {
        cut = true;
        break;
      }
      if (close?.test(t)) closed = true;
    }
    if (close !== null && !closed) {
      // The browser reads the rest of the page into an unclosed comment or `<pre>`, past the block's container.
      if (cut) unsure('markdown-html');
      else doc.unclosedHtml = true;
    }
    // A quote inside a list item: where its later lines must start is not modeled.
    if (nested && (j > i + 1 || !closed)) unsure('markdown-html');
    for (let k = i; k < j; k++) sig[k] = 'hi' + kind;
    sig[i] = 'ho' + kind;
    doc.htmlEdge[i] = 1;
    if (closed && j - 1 > i) sig[j - 1] = 'hx' + kind;
    if (closed) doc.htmlEdge[j - 1] = 1;
    else if (j < n) doc.htmlEdge[j] = 1;
    doc.html.push({ start: i, end: j, kind });
    return j;
  }

  /**
   * Line `j` read as a further line of the table whose header `h` is: in the
   * same quote and list item, not a new item, not blank, and indented under
   * four columns past the item. False when it ends the table, null when the
   * containers leave that unclear.
   */
  function rowAt(j: number, h: LineRead): LineRead | false | null {
    const row = readLine(raw[j]!, st, true);
    if (st.overflow) unsure('markdown-container');
    if (row.block === null) return null;
    if (row.q !== h.q || row.marker || row.text === '') return false;
    const fits = h.cs.filter((c) => row.n >= c && row.n - c <= 3).length;
    return fits === h.cs.length ? row : fits === 0 ? false : null;
  }
}
