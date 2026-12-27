/**
 * Bare URLs and emails in a markdown body become `<...>` autolinks: the parser
 * only links those and `[text](url)`. EVERY IMPORTER THAT PRODUCES A MARKDOWN
 * BODY RUNS THIS, once, via `withBareLinks` (bareLinks.ts); the test
 * a test fails for an entry that neither does nor is exempt.
 */

import {
  continueContainers,
  INDENTED_CODE,
  LIST_MARKER,
  nextFence,
  paragraphBoundary,
  QUOTE_MARKER,
  type Fence,
} from '../markdownFence';
import {
  scanNoteLinkEnd,
  scanInlineMathEnd,
  scanBareUrl,
  highlightCursor,
  scanCodeSpan,
  scanMarkdownLink,
  isAsciiLetter,
  parseSpecialHtmlHeader,
  scanHtmlTagEnd,
  scanAngleTokenEnd,
  trimUrl,
} from './linkifyScan';
import { TASK_LINE } from '../tasks/taskLines';

export {
  scanNoteLinkEnd,
  scanInlineMathEnd,
  scanCodeSpan,
  scanMarkdownLink,
  scanAngleTokenEnd,
};

interface BracketMatch {
  close: number;
  linkEnd: number;
  nested: boolean;
}

export interface LineIndex {
  lineStart: number;
  lineEnd: number;
  line: string | null;
  linkifyBareUrls: boolean;
  indexed: boolean;
  backtickLenAt: Map<number, number>;
  backtickRunsByLen: Map<number, number[]>;
  brackets: Map<number, BracketMatch>;
  lastCloseParen: number;
  noCloseParenUntil: number;
  lastCloseAngle: number;
  noCloseAngleUntil: number;
  lastDoubleCloseBracket: number;
  noDoubleCloseBracketUntil: number;
  blankNoteLinkFailUntil: number;
  lastUnescapedDollar: number;
  dollarScanPos: number;
  doubleQuoteFailUntil: number;
  singleQuoteFailUntil: number;
  tagDoubleQuoteFailUntil: number;
  tagSingleQuoteFailUntil: number;
  skipHtmlSpecial: boolean;
}

export function createLineIndex(
  lineStart: number,
  lineEnd: number,
  linkifyBareUrls = false,
): LineIndex {
  return {
    lineStart,
    lineEnd,
    line: null,
    linkifyBareUrls,
    indexed: false,
    backtickLenAt: new Map(),
    backtickRunsByLen: new Map(),
    brackets: new Map(),
    lastCloseParen: -1,
    noCloseParenUntil: -1,
    lastCloseAngle: -1,
    noCloseAngleUntil: -1,
    lastDoubleCloseBracket: -1,
    noDoubleCloseBracketUntil: -1,
    blankNoteLinkFailUntil: -1,
    lastUnescapedDollar: -1,
    dollarScanPos: lineStart,
    doubleQuoteFailUntil: -1,
    singleQuoteFailUntil: -1,
    tagDoubleQuoteFailUntil: -1,
    tagSingleQuoteFailUntil: -1,
    skipHtmlSpecial: false,
  };
}

// Bare URL matcher. Terminators: whitespace, angle brackets (would mean
// it's already an autolink), backticks (code span), double quotes, and
// control characters, which markdown refuses inside an autolink: the text
// after one would then be read as markdown.
// A bare `www.` is left alone: too many false positives ("filename.txt").
// eslint-disable-next-line no-control-regex -- stop URL match at ASCII control characters
const URL_RE = /(?:https?:\/\/|mailto:)[^\s<>`"\x00-\x1f\x7f]+/g;

/**
 * Bare email addresses, no `mailto:`. Group 2 is the address, group 1 the run
 * of `.+-` before it, which stays text. The domain needs a dot (rules out
 * `@media`, `@user`, `@tiptap/core`). The lookbehind starts a match only where
 * a run starts: trying every start froze an import on a long `a.a.a.` token.
 */
const EMAIL_RE = /(?<![\w.+-])([.+-]*)(\w[\w.+-]*@[\w-]+(?:\.[\w-]+)+\b)/g;

/**
 * Text this module's pass would rewrite: a bare URL or email. Exported for the
 * HTML importers (upnote, notesnook), which drop an aligned `<p style=...>`
 * block around such text: an autolink inside an HTML block reads as a broken
 * tag and the address vanishes. Kept beside URL_RE / EMAIL_RE so it cannot drift.
 */
export const BARE_LINKABLE_RE = /(?:https?:\/\/|mailto:)|(?<![\w.+-])[.+-]*\w[\w.+-]*@[\w-]+(?:\.[\w-]+)+\b/;

type Span = { start: number; end: number };

function isBlockMathPrefix(input: string, start: number, end: number): boolean {
  let k = start;
  while (k < end) {
    const c = input.charCodeAt(k);
    if (c === 0x20 || c === 0x09 || c === 0x3e) {
      k++;
      continue;
    }
    if (
      (c === 0x2d || c === 0x2b || c === 0x2a) &&
      k + 1 < end &&
      (input.charCodeAt(k + 1) === 0x20 || input.charCodeAt(k + 1) === 0x09)
    ) {
      k += 2;
      while (k < end && (input.charCodeAt(k) === 0x20 || input.charCodeAt(k) === 0x09)) k++;
      if (
        k + 3 < end &&
        input.charCodeAt(k) === 0x5b &&
        (input.charCodeAt(k + 1) === 0x20 ||
          input.charCodeAt(k + 1) === 0x78 ||
          input.charCodeAt(k + 1) === 0x58) &&
        input.charCodeAt(k + 2) === 0x5d &&
        (input.charCodeAt(k + 3) === 0x20 || input.charCodeAt(k + 3) === 0x09)
      ) {
        k += 4;
      }
      continue;
    }
    if (c >= 0x30 && c <= 0x39) {
      let d = k + 1;
      while (d < end && input.charCodeAt(d) >= 0x30 && input.charCodeAt(d) <= 0x39) d++;
      if (
        d + 1 < end &&
        (input.charCodeAt(d) === 0x2e || input.charCodeAt(d) === 0x29) &&
        (input.charCodeAt(d + 1) === 0x20 || input.charCodeAt(d + 1) === 0x09)
      ) {
        k = d + 2;
        continue;
      }
    }
    return false;
  }
  return true;
}

function skipQuotePrefix(input: string, start: number, end: number): number {
  let k = start;
  while (k < end) {
    let sp = 0;
    while (sp < 3 && k + sp < end && input.charCodeAt(k + sp) === 0x20) sp++;
    if (k + sp < end && input.charCodeAt(k + sp) === 0x3e) {
      k += sp + 1;
      if (k < end && (input.charCodeAt(k) === 0x20 || input.charCodeAt(k) === 0x09)) k++;
    } else {
      break;
    }
  }
  return k;
}

function isBlankOrQuoteBlank(input: string, start: number, end: number): boolean {
  let k = skipQuotePrefix(input, start, end);
  while (k < end) {
    const c = input.charCodeAt(k);
    if (c !== 0x20 && c !== 0x09) return false;
    k++;
  }
  return true;
}

type HtmlBlockKind = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const HTML_BLOCK_TYPE1_OPEN_RE = /^<(?:script|pre|style|textarea)(?=[\s>]|$)/i;
const HTML_BLOCK_TYPE1_CLOSE_RE = /<\/(?:script|pre|style|textarea)>/i;

const HTML_BLOCK_TAG_RE =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[\s>]|\/?>|$)/i;

function detectHtmlBlockStart(input: string, start: number, end: number): HtmlBlockKind {
  let k = skipQuotePrefix(input, start, end);
  let sp = 0;
  while (sp < 4 && k < end && input.charCodeAt(k) === 0x20) {
    k++;
    sp++;
  }
  if (sp >= 4 || k >= end || input.charCodeAt(k) !== 0x3c) return 0;
  if (k + 1 >= end) return 0;
  const c1 = input.charCodeAt(k + 1);
  if (c1 === 0x21) {
    if (input.startsWith('<!--', k)) return 2;
    if (input.startsWith('<![CDATA[', k)) return 5;
    if (k + 2 < end && isAsciiLetter(input.charCodeAt(k + 2))) return 4;
    return 0;
  }
  if (c1 === 0x3f) return 3;
  const head = input.slice(k, Math.min(end, k + 24));
  if (HTML_BLOCK_TYPE1_OPEN_RE.test(head)) return 1;
  if (HTML_BLOCK_TAG_RE.test(head)) return 6;
  return 0;
}

function htmlBlockClosesOnLine(kind: HtmlBlockKind, lineSlice: string): boolean {
  switch (kind) {
    case 1:
      return HTML_BLOCK_TYPE1_CLOSE_RE.test(lineSlice);
    case 2:
      return lineSlice.includes('-->');
    case 3:
      return lineSlice.includes('?>');
    case 4:
      return lineSlice.includes('>');
    case 5:
      return lineSlice.includes(']]>');
    default:
      return false;
  }
}

function nestedLinkNeedsOuterSkip(destSlice: string): boolean {
  const inner = destSlice.slice(1, -1);
  if (!inner || inner.endsWith('==')) return true;
  // eslint-disable-next-line no-control-regex -- reject ASCII control characters in link target
  if (inner.includes('$') || /[\s"'<>\\`\x00-\x1f\x7f]/.test(inner)) return true;
  if (!/^(?:https?:\/\/|mailto:)/i.test(inner)) return true;
  return trimUrl(inner, false).trailing !== '';
}

function scanEscapedBracketPseudoLink(
  input: string,
  backslashPos: number,
  lineEnd: number,
): number {
  const labelLimit = Math.min(lineEnd, backslashPos + 2048);
  let j = backslashPos + 2;
  while (j < labelLimit) {
    const c = input.charCodeAt(j);
    if (c === 0x5c && j + 1 < lineEnd) {
      const next = input.charCodeAt(j + 1);
      if (next === 0x5b) return -1;
      if (next === 0x5d) {
        if (j + 2 >= lineEnd || input.charCodeAt(j + 2) !== 0x28) return -1;
        const destLimit = Math.min(lineEnd, j + 2051);
        let k = j + 3;
        while (k < destLimit) {
          const dc = input.charCodeAt(k);
          if (dc === 0x29) return k > j + 3 ? k + 1 : -1;
          if (
            (dc < 0x20 && dc !== 0x09) ||
            dc === 0x7f ||
            dc === 0x24 ||
            dc === 0x5b ||
            dc === 0x5d ||
            dc === 0x28 ||
            dc === 0x3c ||
            dc === 0x3e ||
            dc === 0x60 ||
            dc === 0x5c
          ) {
            return -1;
          }
          k++;
        }
        return -1;
      }
      j += 2;
      continue;
    }
    if (c === 0x5b || c === 0x5d || c === 0x60 || c === 0x3c || c === 0x24) return -1;
    j++;
  }
  return -1;
}

function extendMathSpanPastEnclosingHtmlTag(
  input: string,
  from: number,
  mathEnd: number,
  idx: LineIndex,
): number {
  let lt = from;
  while (lt < mathEnd) {
    if (
      input.charCodeAt(lt) === 0x3c &&
      (lt === idx.lineStart || input.charCodeAt(lt - 1) !== 0x5c)
    ) {
      const tagEnd = scanHtmlTagEnd(input, lt, idx);
      if (tagEnd > mathEnd) {
        return /[[`$\]]/.test(input.slice(mathEnd, tagEnd)) ? mathEnd : tagEnd;
      }
      if (tagEnd > lt) {
        lt = tagEnd;
        continue;
      }
    }
    lt++;
  }
  return mathEnd;
}

function findParagraphEnd(input: string, fromLineEnd: number, segEnd: number): number {
  let p = fromLineEnd;
  while (p < segEnd && input.charCodeAt(p) === 0x0a) {
    const lineStart = p + 1;
    const nl = input.indexOf('\n', lineStart);
    const lEnd = nl < 0 || nl > segEnd ? segEnd : nl;
    if (
      isBlankOrQuoteBlank(input, lineStart, lEnd) ||
      detectHtmlBlockStart(input, lineStart, lEnd) !== 0
    ) {
      return p;
    }
    p = lEnd;
  }
  return p;
}

/**
 * Collect the spans to skip in `[segStart, segEnd)` outside fenced code, in
 * markdown-it's precedence order, so `$` inside code, links or tag attributes
 * never pairs with a later `$...$`. An INDENTED code block is not skipped
 * (four spaces after a list item is continuation); a URL in one is linkified.
 */
function scanSegmentSkips(input: string, segStart: number, segEnd: number, out: Span[]): void {
  let pos = segStart;
  let lineEnd = -1;
  let idx = createLineIndex(segStart, segStart, true);
  let noBlockMathClose = false;
  let escapedAngleAt = -1;
  let htmlBlockKind: HtmlBlockKind = 0;
  let paraEnd = -1;
  let paraSkipHtmlSpecial = false;
  const highlighted = highlightCursor(input, segStart);

  const refreshLine = (atLineStart: boolean) => {
    const nl = input.indexOf('\n', pos);
    lineEnd = nl < 0 || nl > segEnd ? segEnd : nl;
    const actualStart = atLineStart
      ? pos
      : Math.max(segStart, input.lastIndexOf('\n', pos - 1) + 1);
    idx = createLineIndex(actualStart, lineEnd, true);
    escapedAngleAt = -1;
    if (!atLineStart) return;
    if (htmlBlockKind !== 0) {
      if (htmlBlockKind === 6 && isBlankOrQuoteBlank(input, pos, lineEnd)) {
        htmlBlockKind = 0;
        paraEnd = -1;
        paraSkipHtmlSpecial = false;
      } else {
        out.push({ start: pos, end: lineEnd });
        if (htmlBlockKind !== 6 && htmlBlockClosesOnLine(htmlBlockKind, input.slice(pos, lineEnd))) {
          htmlBlockKind = 0;
        }
        pos = lineEnd;
      }
      return;
    }
    if (isBlankOrQuoteBlank(input, pos, lineEnd)) {
      paraEnd = -1;
      paraSkipHtmlSpecial = false;
      return;
    }
    const kind = detectHtmlBlockStart(input, pos, lineEnd);
    if (kind !== 0) {
      paraEnd = -1;
      paraSkipHtmlSpecial = false;
      out.push({ start: pos, end: lineEnd });
      if (kind === 6 || !htmlBlockClosesOnLine(kind, input.slice(pos, lineEnd))) {
        htmlBlockKind = kind;
      }
      pos = lineEnd;
    }
  };
  refreshLine(segStart === 0 || input.charCodeAt(segStart - 1) === 0x0a);

  while (pos < segEnd) {
    if (pos > lineEnd) refreshLine(pos === 0 || input.charCodeAt(pos - 1) === 0x0a);
    if (pos >= segEnd) break;
    const ch = input.charCodeAt(pos);
    if (ch === 0x0a) {
      pos++;
      refreshLine(true);
      continue;
    }
    if (ch === 0x5c && pos + 1 < lineEnd) {
      const next = input.charCodeAt(pos + 1);
      if (next === 0x20) {
        pos++;
        continue;
      }
      if (next === 0x5b) {
        const pseudoEnd = scanEscapedBracketPseudoLink(input, pos, lineEnd);
        if (pseudoEnd > pos) {
          out.push({ start: pos, end: pseudoEnd });
          pos = pseudoEnd;
          continue;
        }
      } else if (next === 0x3c) {
        escapedAngleAt = pos + 1;
        pos++;
        continue;
      }
      pos += 2;
      continue;
    }
    if (ch === 0x60) {
      const { closeEnd, afterOpen } = scanCodeSpan(input, pos, idx);
      if (closeEnd >= 0) {
        out.push({ start: pos, end: closeEnd });
        pos = closeEnd;
      } else {
        pos = afterOpen;
      }
      continue;
    }
    if (ch === 0x5b) {
      const link = scanMarkdownLink(input, pos, idx);
      if (link) {
        if (
          !link.nested ||
          nestedLinkNeedsOuterSkip(input.slice(link.closeBracket + 1, link.linkEnd))
        ) {
          out.push({ start: pos, end: link.linkEnd });
        } else {
          out.push({ start: pos, end: link.closeBracket + 1 });
        }
        pos = link.linkEnd;
        continue;
      }
      const noteLinkEnd = scanNoteLinkEnd(input, pos, lineEnd, idx);
      if (noteLinkEnd > pos) {
        out.push({ start: pos, end: noteLinkEnd });
        pos = noteLinkEnd;
        continue;
      }
      pos++;
      continue;
    }
    if (ch === 0x3c) {
      const isEscaped = escapedAngleAt === pos;
      let tagEnd = scanAngleTokenEnd(input, pos, idx, isEscaped);
      if (tagEnd < 0 && !isEscaped && pos + 2 < segEnd) {
        const c1 = input.charCodeAt(pos + 1);
        if ((c1 === 0x21 || c1 === 0x3f) && !paraSkipHtmlSpecial) {
          if (paraEnd < lineEnd) paraEnd = findParagraphEnd(input, lineEnd, segEnd);
          if (paraEnd > lineEnd) {
            const spec = parseSpecialHtmlHeader(input, pos, paraEnd);
            if (spec && spec.start > 0 && spec.start <= paraEnd) {
              const pSlice = input.slice(spec.start, paraEnd);
              const rel = pSlice.indexOf(spec.terminator);
              if (rel >= 0) {
                tagEnd = spec.start + rel + spec.terminator.length;
              } else {
                paraSkipHtmlSpecial = true;
              }
            }
          } else {
            paraSkipHtmlSpecial = true;
          }
        }
      }
      if (tagEnd > pos) {
        out.push({ start: pos, end: tagEnd });
        pos = tagEnd;
        if (pos > lineEnd) refreshLine(pos === 0 || input.charCodeAt(pos - 1) === 0x0a);
        continue;
      }
      pos++;
      continue;
    }
    if (ch === 0x68 || ch === 0x6d) {
      const bareEnd = scanBareUrl(input, pos, highlighted, idx.lineEnd, idx);
      if (bareEnd > pos) {
        pos = bareEnd;
        continue;
      }
      pos++;
      continue;
    }
    if (ch === 0x24) {
      if (
        pos + 1 < segEnd &&
        input.charCodeAt(pos + 1) === 0x24 &&
        isBlockMathPrefix(input, idx.lineStart, pos)
      ) {
        if (!noBlockMathClose) {
          const close = input.indexOf('$$', pos + 2);
          if (close >= 0 && close + 2 <= segEnd) {
            out.push({ start: pos, end: close + 2 });
            pos = close + 2;
            if (pos > lineEnd) refreshLine(pos === 0 || input.charCodeAt(pos - 1) === 0x0a);
            continue;
          }
          noBlockMathClose = true;
        }
        pos += 2;
        while (pos < segEnd && input.charCodeAt(pos) === 0x24) pos++;
        continue;
      }
      const mathEnd = scanInlineMathEnd(input, pos, lineEnd, idx);
      if (mathEnd > pos) {
        const safeEnd = extendMathSpanPastEnclosingHtmlTag(input, pos + 1, mathEnd, idx);
        out.push({ start: pos, end: safeEnd });
        pos = mathEnd;
        continue;
      }
      pos++;
      continue;
    }
    pos++;
  }
}

function mergeSpans(spans: Span[]): Span[] {
  spans.sort((a, b) => a.start - b.start);
  const merged: Span[] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) {
      last.end = Math.max(last.end, s.end);
    } else {
      merged.push({ ...s });
    }
  }
  return merged;
}

function blockCodeSpans(input: string, taskList: boolean): Span[] {
  if (!/`{3}|~{3}| {4}|\t/.test(input)) return [];
  const spans: Span[] = [];
  const containers: ('quote' | number)[] = [];
  let fence: Fence | null = null;
  let start = 0;
  let offset = 0;
  let inParagraph = false;
  for (const line of input.split('\n')) {
    const lineStart = offset;
    offset += line.length + 1;
    const { depth, text } = continueContainers(line, containers);
    if (depth < containers.length) {
      if (fence && !text.trim() && containers.slice(depth).every((c) => typeof c === 'number')) continue;
      containers.length = depth;
      fence = null;
    }
    let content = text;
    let boundary = fence ? null : paragraphBoundary(content);
    while (!fence && !boundary && containers.length < 100) {
      const marker = QUOTE_MARKER.exec(content) ?? LIST_MARKER.exec(content);
      if (!marker) break;
      containers.push(marker[0].includes('>') ? 'quote' : marker[0].length);
      content = content.slice(marker[0].length);
      inParagraph = false;
      boundary = paragraphBoundary(content);
    }
    // A code block cannot interrupt a paragraph, even when a continuation is indented.
    if (!fence && INDENTED_CODE.test(content)) {
      // Importers can start a task list at any depth, without a parent on the previous line.
      if (!inParagraph && !(taskList && TASK_LINE.test(content))) spans.push({ start: lineStart, end: offset - 1 });
      else if (!content.trim()) inParagraph = false;
      continue;
    }
    const next = nextFence(fence, content);
    if (next.isFence) {
      if (fence) spans.push({ start, end: offset - 1 });
      else start = lineStart;
    }
    fence = next.fence;
    inParagraph = !fence && !next.isFence && !boundary && Boolean(content.trim());
  }
  return spans;
}

export function linkifyMarkdown(input: string, taskList = false): string {
  if (!input) return input;

  // Keep code blocks outside the inline scan so their tokens cannot pair with prose.
  const codeBlocks = blockCodeSpans(input, taskList);
  const skipSpans: Span[] = [...codeBlocks];
  let segCursor = 0;
  for (const block of codeBlocks) {
    if (segCursor < block.start) {
      scanSegmentSkips(input, segCursor, block.start, skipSpans);
    }
    segCursor = block.end;
  }
  if (segCursor < input.length) {
    scanSegmentSkips(input, segCursor, input.length, skipSpans);
  }
  const merged = mergeSpans(skipSpans);

  // Walk the input: copy skipped regions verbatim, run the linkify pass
  // on the gaps between them.
  const parts: string[] = [];
  let cursor = 0;
  for (const span of merged) {
    if (cursor < span.start) {
      parts.push(linkifyPlainSegment(input.slice(cursor, span.start)));
    }
    parts.push(input.slice(span.start, span.end));
    cursor = span.end;
  }
  if (cursor < input.length) {
    parts.push(linkifyPlainSegment(input.slice(cursor)));
  }
  return parts.join('');
}

/** An autolink as the link pass writes one: `<https://...>`, `<mailto:...>` or `<me@example.com>`. */
const AUTOLINK_RE = /<(?:https?:\/\/[^<>\s]+|mailto:[^<>\s]+|[^<>\s@]+@[^<>\s@]+)>/g;
const autolinks = (text: string): number => text.match(AUTOLINK_RE)?.length ?? 0;

/** `linkifyMarkdown` for a converter that links its own text (upnote,
 *  notesnook): the autolinks it adds count in `counter.bareLinks`, so the
 *  converter says "Made bare URLs clickable" only when it made a link. */
export function linkifyCounting(body: string, counter: { bareLinks: number }): string {
  const out = linkifyMarkdown(body);
  if (out !== body) counter.bareLinks += Math.max(0, autolinks(out) - autolinks(body));
  return out;
}

function linkifyPlainSegment(text: string): string {
  return linkifyEmails(linkifyUrls(text));
}

/**
 * Wrap bare emails in `<...>` autolinks, AFTER the URL pass, so an address
 * inside an autolink or a URL's query string is behind an angle bracket.
 * Emits the BARE form `<me@example.com>`: CommonMark adds `mailto:` to the
 * href itself, and writing the prefix shows it in the note body.
 */
function linkifyEmails(text: string): string {
  return text.replace(EMAIL_RE, (whole: string, lead: string, match: string, at: number, src: string) => {
    const offset = at + lead.length;
    // Skip anything already inside an autolink we just produced, and anything
    // that is really the tail of a longer token (an already-linkified URL).
    const before = src.slice(Math.max(0, offset - 8), offset);
    if (/<(?:mailto:)?$/.test(before) || /[/@:]$/.test(before)) return whole;
    if (src[offset + match.length] === '>') return whole;
    return `${lead}<${match}>`;
  });
}

function linkifyUrls(text: string): string {
  const highlighted = highlightCursor(text);
  return text.replace(URL_RE, (match: string, offset: number) => {
    // Inside an open `==highlight==` on this line, a closing `==` is the
    // highlight's, not the URL's. Outside one, `=` stays: base64 padding
    // ends real URLs.
    const inHighlight = match.endsWith('==') && highlighted(offset);
    const { url, trailing } = trimUrl(match, inHighlight);
    // Degenerate: the whole match was punctuation somehow. Leave it alone.
    if (url.length === 0) return match;
    return `<${url}>${trailing}`;
  });
}

/**
 * Text from an app that shows every character literally: each bare URL and
 * email becomes an autolink and the rest goes through `escape`, which must never
 * reach a URL (an escaped `_` there lands in the href as `%5C`). `wrap` writes
 * the autolink for a caller that must escape inside it (a table cell: `|` splits).
 */
export function linkifyLiteralText(
  text: string,
  escape: (s: string) => string,
  wrap: (url: string) => string = (url) => `<${url}>`,
): { markdown: string; links: number } {
  let links = 0;
  const gap = (s: string): string => {
    let out = '';
    let cursor = 0;
    for (const m of s.matchAll(EMAIL_RE)) {
      const at = (m.index ?? 0) + m[1]!.length;
      // The tail of a longer token (`user:me@x.com`, `a/b@c.com`) stays text.
      if (at > 0 && /[/@:]/.test(s[at - 1]!)) continue;
      out += `${escape(s.slice(cursor, at))}<${m[2]}>`;
      cursor = at + m[2]!.length;
      links++;
    }
    return out + escape(s.slice(cursor));
  };
  let markdown = '';
  let cursor = 0;
  for (const m of text.matchAll(URL_RE)) {
    const at = m.index ?? 0;
    const { url } = trimUrl(m[0], false, true);
    if (!url) continue;
    markdown += `${gap(text.slice(cursor, at))}${wrap(url)}`;
    cursor = at + url.length;
    links++;
  }
  return { markdown: markdown + gap(text.slice(cursor)), links };
}
