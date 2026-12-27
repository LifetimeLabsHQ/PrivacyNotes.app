import type { LineIndex } from './linkify';
import { SUGGESTED_LINK_MARKER } from '../noteLinks';

// Punctuation that almost never ends a real URL. `)` and `]` are balanced
// apart, since they can sit inside one (Wikipedia names, `a[]`). `*`, `_` and
// `~` are emphasis delimiters the URL matcher does not stop at: `**https://x.com**`
// would emit `**<https://x.com**>`, breaking the link and leaving the bold open.
const TRAILING_PUNCT_RE = /[.,;:!?"'}*_~]/;

function lineIndexOf(input: string, idx: LineIndex, needle: string, from: number): number {
  if (from >= idx.lineEnd) return -1;
  if (idx.line === null) idx.line = input.slice(idx.lineStart, idx.lineEnd);
  const rel = idx.line.indexOf(needle, Math.max(0, from - idx.lineStart));
  return rel < 0 ? -1 : idx.lineStart + rel;
}

function findNextRunAfter(runs: readonly number[], pos: number): number {
  let lo = 0;
  let hi = runs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (runs[mid]! <= pos) lo = mid + 1;
    else hi = mid;
  }
  return lo < runs.length ? runs[lo]! : -1;
}

/**
 * Match a `[[target]]` or `[[target|label]]` note-link (plus optional
 * `<!--suggested-->` suffix) starting at `input[pos] === '['` within `bound`,
 * mirroring `wikiLinkRule` (`NoteLink.tsx`) in O(1) amortized time.
 */
export function scanNoteLinkEnd(
  input: string,
  pos: number,
  bound: number,
  idx: LineIndex,
): number {
  if (pos + 3 >= bound || pos < idx.noDoubleCloseBracketUntil) return -1;
  if (input.charCodeAt(pos) !== 0x5b || input.charCodeAt(pos + 1) !== 0x5b) return -1;
  if (pos > 0 && input.charCodeAt(pos - 1) === 0x21) return -1;

  if (idx.lastDoubleCloseBracket < pos + 2) {
    idx.lastDoubleCloseBracket = lineIndexOf(input, idx, ']]', pos + 2);
    if (idx.lastDoubleCloseBracket < 0) {
      idx.noDoubleCloseBracketUntil = idx.lineEnd;
      return -1;
    }
  }
  const closeIdx = idx.lastDoubleCloseBracket;
  if (closeIdx + 2 > bound) return -1;
  if (pos + 2 <= idx.blankNoteLinkFailUntil) return -1;

  let k = pos + 2;
  while (k < closeIdx && /\s/.test(input[k]!)) k++;
  if (k >= closeIdx || input.charCodeAt(k) === 0x7c) {
    idx.blankNoteLinkFailUntil = k;
    return -1;
  }

  const end = closeIdx + 2;
  if (
    end + SUGGESTED_LINK_MARKER.length <= bound &&
    input.startsWith(SUGGESTED_LINK_MARKER, end)
  ) {
    return end + SUGGESTED_LINK_MARKER.length;
  }
  return end;
}

/**
 * Match `$...$` inline math starting at `input[pos] === '$'` within `bound`
 * (`bound <= idx.lineEnd`), mirroring `inlineMathRule` (`editorInlineSyntax.ts`)
 * in O(1) amortized time across the line.
 */
export function scanInlineMathEnd(
  input: string,
  pos: number,
  bound: number,
  idx: LineIndex,
): number {
  const start = pos + 1;
  if (start >= bound) return -1;
  if (input.charCodeAt(start) === 0x24 || /\s/.test(input[start]!)) return -1;

  if (idx.lastUnescapedDollar < start) {
    let q = Math.max(start, idx.dollarScanPos);
    while (q < idx.lineEnd) {
      if (input.charCodeAt(q) === 0x24 && input.charCodeAt(q - 1) !== 0x5c) {
        break;
      }
      q++;
    }
    idx.dollarScanPos = q + 1;
    idx.lastUnescapedDollar = q;
  }

  const end = idx.lastUnescapedDollar;
  if (end <= start || end >= bound) return -1;
  if (/\s/.test(input[end - 1]!) || /\d/.test(input[end + 1] ?? '')) return -1;
  return end + 1;
}

function tryScanLinkDest(input: string, openParen: number, idx: LineIndex): number {
  const { lineEnd } = idx;
  if (openParen >= lineEnd || input.charCodeAt(openParen) !== 0x28) return -1;
  if (openParen < idx.noCloseParenUntil) return -1;
  if (idx.lastCloseParen <= openParen) {
    idx.lastCloseParen = lineIndexOf(input, idx, ')', openParen + 1);
    if (idx.lastCloseParen < 0) {
      idx.noCloseParenUntil = lineEnd;
      return -1;
    }
  }
  return scanLinkDestinationEnd(input, openParen, idx);
}

function bareUrlPrefixLen(input: string, pos: number): number {
  const ch = input.charCodeAt(pos);
  if (ch === 0x68) {
    if (input.startsWith('https://', pos)) return 8;
    if (input.startsWith('http://', pos)) return 7;
  } else if (ch === 0x6d && input.startsWith('mailto:', pos)) {
    return 7;
  }
  return 0;
}

// Each pass visits URL starts in order. Count non-overlapping pairs once,
// including pairs in skipped spans, and reset at the next line.
export function highlightCursor(input: string, start = 0) {
  let pos = start;
  let open = false;
  return (end: number): boolean => {
    while (pos < end) {
      const ch = input[pos++];
      if (ch === '\n') open = false;
      else if (ch === '=' && pos < end && input[pos] === '=') {
        open = !open;
        pos++;
      }
    }
    return open;
  };
}

export function scanBareUrl(
  input: string,
  pos: number,
  highlighted: (pos: number) => boolean,
  lineEnd: number,
  idx?: LineIndex,
): number {
  const prefixLen = bareUrlPrefixLen(input, pos);
  if (prefixLen === 0) return -1;
  let end = pos + prefixLen;
  while (end < lineEnd) {
    const c = input.charCodeAt(end);
    if (c <= 0x20 || c === 0x7f || c === 0x3c || c === 0x3e || c === 0x60 || c === 0x22) {
      break;
    }
    if (c === 0x21 && end + 1 < lineEnd && input.charCodeAt(end + 1) === 0x5b) {
      if (!idx) break;
      ensureLineIndexed(input, idx);
      if (idx.brackets.has(end + 1)) break;
    } else if (c === 0x5b) {
      if (idx) {
        ensureLineIndexed(input, idx);
        if (idx.brackets.has(end) || scanNoteLinkEnd(input, end, lineEnd, idx) > end) break;
      } else {
        // While building the index, only a literal [] can be part of the URL.
        if (end + 1 >= lineEnd || input.charCodeAt(end + 1) !== 0x5d ||
          (end + 2 < lineEnd && input.charCodeAt(end + 2) === 0x28)) break;
        end += 2;
        continue;
      }
    }
    end++;
  }
  if (end === pos + prefixLen) return -1;
  const rawMatch = input.slice(pos, end);
  const inHighlight = rawMatch.endsWith('==') && highlighted(pos);
  const { url } = trimUrl(rawMatch, inHighlight);
  return url.length > 0 ? pos + url.length : -1;
}

function ensureLineIndexed(input: string, idx: LineIndex): void {
  if (idx.indexed) return;
  idx.indexed = true;
  const { lineStart, lineEnd } = idx;

  // Index every maximal contiguous backtick run on the line so `scanCodeSpan`
  // can find CommonMark's matching closing run in logarithmic time. When a run
  // starts right after `\`, `escape` consumes the first backtick and `backticks`
  // opens on the remaining `ticks - 1` backticks starting at `i + 1`.
  let i = lineStart;
  while (i < lineEnd) {
    if (input.charCodeAt(i) === 0x60) {
      let p = i + 1;
      while (p < lineEnd && input.charCodeAt(p) === 0x60) p++;
      const ticks = p - i;
      idx.backtickLenAt.set(i, ticks);
      if (ticks > 1 && i > lineStart && input.charCodeAt(i - 1) === 0x5c) {
        idx.backtickLenAt.set(i + 1, ticks - 1);
      }
      let list = idx.backtickRunsByLen.get(ticks);
      if (!list) {
        list = [];
        idx.backtickRunsByLen.set(ticks, list);
      }
      list.push(i);
      i = p;
      continue;
    }
    i++;
  }

  // Pair `[` / `![` with `](destination)` in left-to-right token precedence
  // order, skipping escapes, code spans, `[[...]]` note-links, `<...>` HTML
  // tags/autolinks, `$...$` inline math, and completed link destinations, while
  // enforcing CommonMark's rule against nested links inside link labels.
  const stack: {
    open: number;
    isImage: boolean;
    nested: boolean;
    hasInnerLink: boolean;
  }[] = [];
  const highlighted = highlightCursor(input, lineStart);
  i = lineStart;
  while (i < lineEnd) {
    const ch = input.charCodeAt(i);
    if (ch === 0x5c && i + 1 < lineEnd) {
      const next = input.charCodeAt(i + 1);
      if (next === 0x20) {
        i++;
        continue;
      }
      if (next === 0x5d && stack.length > 0) {
        stack[stack.length - 1]!.nested = true;
      }
      i += 2;
      continue;
    }
    if (ch === 0x60) {
      const { closeEnd, afterOpen } = scanCodeSpan(input, i, idx);
      i = closeEnd >= 0 ? closeEnd : afterOpen;
      continue;
    }
    if (ch === 0x21 && i + 1 < lineEnd && input.charCodeAt(i + 1) === 0x5b) {
      if (stack.length > 0) stack[stack.length - 1]!.nested = true;
      stack.push({
        open: i + 1,
        isImage: true,
        nested: false,
        hasInnerLink: false,
      });
      i += 2;
      continue;
    }
    if (ch === 0x5b) {
      const noteLinkEnd = scanNoteLinkEnd(input, i, lineEnd, idx);
      if (noteLinkEnd > i) {
        const closeAfter = input.startsWith(
          SUGGESTED_LINK_MARKER,
          noteLinkEnd - SUGGESTED_LINK_MARKER.length,
        )
          ? noteLinkEnd - SUGGESTED_LINK_MARKER.length
          : noteLinkEnd;
        const canOuterLink =
          (stack.length === 0 || stack[stack.length - 1]!.isImage) &&
          input.charCodeAt(i + 2) !== 0x5b &&
          !input.slice(i + 2, closeAfter - 2).includes('[') &&
          tryScanLinkDest(input, closeAfter, idx) > 0;
        if (!canOuterLink) {
          if (stack.length > 0 && !stack[stack.length - 1]!.isImage) {
            stack[stack.length - 1]!.hasInnerLink = true;
          }
          i = noteLinkEnd;
          continue;
        }
      }
      if (stack.length > 0) stack[stack.length - 1]!.nested = true;
      stack.push({
        open: i,
        isImage: false,
        nested: false,
        hasInnerLink: false,
      });
      i++;
      continue;
    }
    if (ch === 0x5d) {
      if (stack.length > 0) {
        const top = stack.pop()!;
        if (stack.length > 0 && top.nested) {
          stack[stack.length - 1]!.nested = true;
        }
        const canFormLink = top.isImage || !top.hasInnerLink;
        const linkEnd = canFormLink ? tryScanLinkDest(input, i + 1, idx) : -1;
        if (linkEnd > 0) {
          idx.brackets.set(top.open, { close: i, linkEnd, nested: top.nested });
          if (!top.isImage && stack.length > 0) {
            stack[stack.length - 1]!.hasInnerLink = true;
          }
          i = linkEnd;
          continue;
        }
        if (!top.isImage && top.hasInnerLink && stack.length > 0) {
          stack[stack.length - 1]!.hasInnerLink = true;
        }
      }
      i++;
      continue;
    }
    if (ch === 0x3c) {
      const tagEnd = scanAngleTokenEnd(input, i, idx, false);
      i = tagEnd > i ? tagEnd : i + 1;
      continue;
    }
    if (idx.linkifyBareUrls && stack.length === 0 && (ch === 0x68 || ch === 0x6d)) {
      const bareEnd = scanBareUrl(input, i, highlighted, lineEnd);
      if (bareEnd > i) {
        i = bareEnd;
        continue;
      }
    }
    if (ch === 0x24) {
      const mathEnd = scanInlineMathEnd(input, i, lineEnd, idx);
      i = mathEnd > i ? mathEnd : i + 1;
      continue;
    }
    i++;
  }

  idx.lastCloseParen = -1;
  idx.lastCloseAngle = -1;
  idx.lastDoubleCloseBracket = -1;
  idx.blankNoteLinkFailUntil = -1;
  idx.lastUnescapedDollar = -1;
  idx.dollarScanPos = lineStart;
  idx.skipHtmlSpecial = false;
}

/**
 * If `input[pos]` opens an unescaped CommonMark inline code span on `idx`'s
 * line, return the index right after its matching closing backtick run; else
 * return `closeEnd: -1` and `afterOpen` past the opening run.
 */
export function scanCodeSpan(
  input: string,
  pos: number,
  idx: LineIndex,
): { closeEnd: number; afterOpen: number } {
  ensureLineIndexed(input, idx);
  const ticks = idx.backtickLenAt.get(pos);
  if (ticks === undefined) return { closeEnd: -1, afterOpen: pos + 1 };
  const runs = idx.backtickRunsByLen.get(ticks);
  const matchStart = runs ? findNextRunAfter(runs, pos) : -1;
  if (matchStart >= 0) {
    return { closeEnd: matchStart + ticks, afterOpen: pos + ticks };
  }
  return { closeEnd: -1, afterOpen: pos + ticks };
}

function scanLinkDestinationEnd(input: string, openParen: number, idx: LineIndex): number {
  const { lineEnd } = idx;
  let k = openParen + 1;
  while (k < lineEnd && (input[k] === ' ' || input[k] === '\t')) k++;
  if (k >= lineEnd) return -1;

  if (input.charCodeAt(k) === 0x3c) {
    k++;
    while (k < lineEnd) {
      const ch = input.charCodeAt(k);
      if (ch === 0x3c) return -1;
      if (ch === 0x3e) {
        k++;
        break;
      }
      if (ch === 0x5c && k + 1 < lineEnd) {
        k += 2;
        continue;
      }
      k++;
    }
    if (k > lineEnd || input.charCodeAt(k - 1) !== 0x3e) return -1;
  } else {
    let depth = 0;
    while (k < lineEnd) {
      const ch = input.charCodeAt(k);
      if (ch <= 0x20 || ch === 0x7f) break;
      if (ch === 0x5c && k + 1 < lineEnd) {
        if (input.charCodeAt(k + 1) === 0x20) {
          k++;
          break;
        }
        k += 2;
        continue;
      }
      if (ch === 0x28) {
        depth++;
        if (depth > 32) return -1;
      } else if (ch === 0x29) {
        if (depth === 0) return k + 1;
        depth--;
      }
      k++;
    }
    if (depth !== 0) return -1;
  }

  const afterDest = k;
  while (k < lineEnd && (input[k] === ' ' || input[k] === '\t')) k++;
  if (k < lineEnd && input.charCodeAt(k) === 0x29) return k + 1;
  if (k === afterDest || k >= lineEnd) return -1;
  const quote = input.charCodeAt(k);
  if (quote !== 0x22 && quote !== 0x27 && quote !== 0x28) return -1;
  if (quote === 0x22 && k < idx.doubleQuoteFailUntil) return -1;
  if (quote === 0x27 && k < idx.singleQuoteFailUntil) return -1;
  const closeMarker = quote === 0x28 ? 0x29 : quote;
  k++;
  while (k < lineEnd) {
    const ch = input.charCodeAt(k);
    if (ch === closeMarker) {
      k++;
      while (k < lineEnd && (input[k] === ' ' || input[k] === '\t')) k++;
      return k < lineEnd && input.charCodeAt(k) === 0x29 ? k + 1 : -1;
    }
    if (quote === 0x28 && ch === 0x28) return -1;
    if (ch === 0x5c && k + 1 < lineEnd) {
      k += 2;
      continue;
    }
    k++;
  }
  if (quote === 0x22) idx.doubleQuoteFailUntil = lineEnd;
  else if (quote === 0x27) idx.singleQuoteFailUntil = lineEnd;
  return -1;
}

/**
 * Match `[label](destination)` starting at `input[pos] === '['` in O(1)
 * amortized time using `idx`'s pre-indexed bracket pairs.
 */
export function scanMarkdownLink(
  input: string,
  pos: number,
  idx: LineIndex,
): { closeBracket: number; linkEnd: number; nested: boolean } | null {
  ensureLineIndexed(input, idx);
  const match = idx.brackets.get(pos);
  if (!match) return null;
  return { closeBracket: match.close, linkEnd: match.linkEnd, nested: match.nested };
}

// eslint-disable-next-line no-control-regex -- reject control chars and spaces in scheme autolink
const SCHEME_AUTOLINK_RE = /^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}):([^<>\x00-\x20]*)>$/;
const EMAIL_AUTOLINK_RE =
  /^<[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*>$/;
const BAD_AUTOLINK_PROTO_RE = /^(?:vbscript|javascript|file|data):/i;
const DATA_IMAGE_AUTOLINK_RE = /^data:image\/(?:gif|png|jpeg|webp);/i;

export function isAsciiLetter(ch: number): boolean {
  const lc = ch | 0x20;
  return lc >= 0x61 && lc <= 0x7a;
}

function isMarkdownAutolink(slice: string): boolean {
  if (EMAIL_AUTOLINK_RE.test(slice)) return true;
  if (!SCHEME_AUTOLINK_RE.test(slice)) return false;
  const inner = slice.slice(1, -1);
  return !BAD_AUTOLINK_PROTO_RE.test(inner) || DATA_IMAGE_AUTOLINK_RE.test(inner);
}

export function parseSpecialHtmlHeader(
  input: string,
  pos: number,
  limit: number,
): { immediateEnd: number; start: number; terminator: string } | null {
  if (pos + 2 >= limit) return null;
  const c1 = input.charCodeAt(pos + 1);
  if (c1 === 0x21) {
    if (input.startsWith('<!--', pos)) {
      if (pos + 5 <= limit && input.startsWith('>', pos + 4)) {
        return { immediateEnd: pos + 5, start: -1, terminator: '' };
      }
      if (pos + 6 <= limit && input.startsWith('->', pos + 4)) {
        return { immediateEnd: pos + 6, start: -1, terminator: '' };
      }
      return { immediateEnd: -1, start: pos + 4, terminator: '-->' };
    }
    if (input.startsWith('<![CDATA[', pos)) {
      return { immediateEnd: -1, start: pos + 9, terminator: ']]>' };
    }
    if (isAsciiLetter(input.charCodeAt(pos + 2))) {
      return { immediateEnd: -1, start: pos + 3, terminator: '>' };
    }
    return null;
  }
  if (c1 === 0x3f) {
    return { immediateEnd: -1, start: pos + 2, terminator: '?>' };
  }
  return null;
}

function scanSpecialHtmlLineEnd(input: string, pos: number, idx: LineIndex): number {
  const spec = parseSpecialHtmlHeader(input, pos, idx.lineEnd);
  if (!spec) return -1;
  if (spec.immediateEnd > 0) return spec.immediateEnd;
  if (spec.start > idx.lineEnd || idx.skipHtmlSpecial) return -1;
  const end = lineIndexOf(input, idx, spec.terminator, spec.start);
  if (end < 0) {
    idx.skipHtmlSpecial = true;
    return -1;
  }
  return end + spec.terminator.length;
}

export function scanHtmlTagEnd(input: string, pos: number, idx: LineIndex): number {
  const { lineEnd } = idx;
  let k = pos + 1;
  if (k >= lineEnd) return -1;
  const closing = input.charCodeAt(k) === 0x2f;
  if (closing) k++;
  if (k >= lineEnd) return -1;
  const first = input.charCodeAt(k);
  if (!((first >= 0x41 && first <= 0x5a) || (first >= 0x61 && first <= 0x7a))) return -1;
  k++;
  while (k < lineEnd) {
    const c = input.charCodeAt(k);
    if (
      (c >= 0x41 && c <= 0x5a) ||
      (c >= 0x61 && c <= 0x7a) ||
      (c >= 0x30 && c <= 0x39) ||
      c === 0x2d
    ) {
      k++;
    } else {
      break;
    }
  }
  if (closing) {
    while (k < lineEnd && (input[k] === ' ' || input[k] === '\t')) k++;
    return k < lineEnd && input.charCodeAt(k) === 0x3e ? k + 1 : -1;
  }
  while (k < lineEnd) {
    const wsStart = k;
    while (k < lineEnd && (input[k] === ' ' || input[k] === '\t')) k++;
    if (k >= lineEnd) return -1;
    const ch = input.charCodeAt(k);
    if (ch === 0x3e) return k + 1;
    if (ch === 0x2f) {
      return k + 1 < lineEnd && input.charCodeAt(k + 1) === 0x3e ? k + 2 : -1;
    }
    if (k === wsStart) return -1;
    if (
      !((ch >= 0x41 && ch <= 0x5a) || (ch >= 0x61 && ch <= 0x7a) || ch === 0x5f || ch === 0x3a)
    ) {
      return -1;
    }
    k++;
    while (k < lineEnd) {
      const ac = input.charCodeAt(k);
      if (
        (ac >= 0x41 && ac <= 0x5a) ||
        (ac >= 0x61 && ac <= 0x7a) ||
        (ac >= 0x30 && ac <= 0x39) ||
        ac === 0x5f ||
        ac === 0x2e ||
        ac === 0x3a ||
        ac === 0x2d
      ) {
        k++;
      } else {
        break;
      }
    }
    const afterName = k;
    while (k < lineEnd && (input[k] === ' ' || input[k] === '\t')) k++;
    if (k >= lineEnd || input.charCodeAt(k) !== 0x3d) {
      k = afterName;
      continue;
    }
    k++;
    while (k < lineEnd && (input[k] === ' ' || input[k] === '\t')) k++;
    if (k >= lineEnd) return -1;
    const vc = input.charCodeAt(k);
    if (vc === 0x22) {
      if (k < idx.tagDoubleQuoteFailUntil) return -1;
      const closeQ = lineIndexOf(input, idx, '"', k + 1);
      if (closeQ < 0) {
        idx.tagDoubleQuoteFailUntil = lineEnd;
        return -1;
      }
      k = closeQ + 1;
    } else if (vc === 0x27) {
      if (k < idx.tagSingleQuoteFailUntil) return -1;
      const closeQ = lineIndexOf(input, idx, "'", k + 1);
      if (closeQ < 0) {
        idx.tagSingleQuoteFailUntil = lineEnd;
        return -1;
      }
      k = closeQ + 1;
    } else {
      const valStart = k;
      while (k < lineEnd) {
        const uc = input.charCodeAt(k);
        if (
          uc <= 0x20 ||
          uc === 0x22 ||
          uc === 0x27 ||
          uc === 0x3d ||
          uc === 0x3c ||
          uc === 0x3e ||
          uc === 0x60
        ) {
          break;
        }
        k++;
      }
      if (k === valStart) return -1;
    }
  }
  return -1;
}

/**
 * Match an autolink or CommonMark inline HTML token at `input[pos] === '<'`, in
 * linear time. When `escapedOpen` is true (`\<`), special HTML is rejected and
 * any `$`, `` ` ``, `[` or `]` disqualifies it, so escaped prose angle
 * brackets never swallow following syntax.
 */
export function scanAngleTokenEnd(
  input: string,
  pos: number,
  idx: LineIndex,
  escapedOpen = false,
): number {
  const { lineEnd } = idx;
  if (pos + 2 >= lineEnd) return -1;
  const c1 = input.charCodeAt(pos + 1);
  if (c1 <= 0x20 || c1 === 0x3c || c1 === 0x3e) return -1;
  if (!escapedOpen && (c1 === 0x21 || c1 === 0x3f)) {
    return scanSpecialHtmlLineEnd(input, pos, idx);
  }
  if (pos < idx.noCloseAngleUntil) return -1;
  if (idx.lastCloseAngle <= pos) {
    idx.lastCloseAngle = lineIndexOf(input, idx, '>', pos + 1);
    if (idx.lastCloseAngle < 0) {
      idx.noCloseAngleUntil = lineEnd;
      return -1;
    }
  }
  const tagEnd = scanHtmlTagEnd(input, pos, idx);
  if (tagEnd > pos) {
    if (escapedOpen && /[$`[\]]/.test(input.slice(pos, tagEnd))) return -1;
    return tagEnd;
  }
  const gt = idx.lastCloseAngle;
  if (gt - pos > 2048) return -1;
  const slice = input.slice(pos, gt + 1);
  if (escapedOpen && /[$`[\]]/.test(slice)) return -1;
  return isMarkdownAutolink(slice) ? gt + 1 : -1;
}

/**
 * Split a URL match into the URL and the trailing characters that are not part
 * of it. `literal` text has no markdown, so `*`, `_` and `~` at the end are the
 * URL's own. Brackets are counted once, so a long run of them stays linear.
 */
export function trimUrl(match: string, inHighlight: boolean, literal = false): { url: string; trailing: string } {
  let parens = 0;
  let brackets = 0;
  for (let i = 0; i < match.length; i++) {
    const ch = match[i];
    if (ch === '(') parens++;
    else if (ch === ')') parens--;
    else if (ch === '[') brackets++;
    else if (ch === ']') brackets--;
  }
  let end = match.length;
  while (end > 0) {
    const last = match[end - 1]!;
    if (last === ')' || last === ']') {
      // Balanced: the closing sign belongs to the URL (Wikipedia article
      // names like "Foo_(bar)", query keys like "a[]"). Keep it.
      if ((last === ')' ? parens : brackets) >= 0) break;
      if (last === ')') parens++;
      else brackets++;
      end--;
    } else if (TRAILING_PUNCT_RE.test(last) && !(literal && /[*_~]/.test(last))) {
      end--;
    } else if (inHighlight && match.endsWith('==', end)) {
      end -= 2;
      inHighlight = false;
    } else {
      break;
    }
  }
  return { url: match.slice(0, end), trailing: match.slice(end) };
}
