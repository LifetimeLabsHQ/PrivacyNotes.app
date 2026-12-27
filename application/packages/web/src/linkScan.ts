/**
 * Markdown links and pictures in one forward pass. Each field ends at its
 * first stop (`]`, `)`), so a regex re-reads from every bracket: a long run
 * with no stop costs quadratic time, cubic when lazy. `nextStop` remembers the
 * stop. A test compares each caller to its old regex.
 */

/**
 * The first index after `i` whose character matches `stop` (one character
 * class), or the length. Calls that only move forward read the text between
 * two stops once.
 */
export function nextStop(body: string, stop: RegExp): (i: number) => number {
  let from = 0;
  let at = -1;
  return (i) => {
    if (i < from || i >= at) {
      from = i;
      at = i + 1;
      while (at < body.length && !stop.test(body[at]!)) at++;
    }
    return at;
  };
}

/**
 * Find the closing quote of a CommonMark quoted title on the same line,
 * skipping backslash-escaped characters. Memoized like `nextStop` so a long
 * run of unclosed quotes stays linear.
 */
function nextQuoteClose(body: string, quote: string): (start: number) => number {
  let from = 0;
  let at = -1;
  return (start) => {
    if (start < from || start >= at) {
      from = start;
      at = start;
      while (at < body.length) {
        const ch = body[at]!;
        if (ch === '\n' || ch === '\r') break;
        if (ch === '\\' && at + 1 < body.length && body[at + 1] !== '\n' && body[at + 1] !== '\r') {
          at += 2;
          continue;
        }
        if (ch === quote) break;
        at++;
      }
    }
    return at;
  };
}

/** Where a link target ends: `[^)]*\)`, `[^)\s]+\)` or `.*?\)`. */
const TARGET_STOPS = { paren: /\)/, space: /[)\s]/, line: /[)\n\r\u2028\u2029]/ } as const;

export type LinkShape = {
  /** Opens on `![` instead of `[`. */
  picture?: boolean;
  /** In editor source, labels can contain escaped brackets and nested pairs. */
  balancedLabel?: boolean;
  /** A zip path with spaces or parentheses is enclosed in angle brackets. */
  angleTarget?: boolean;
  /** A `[` right after a `!` opens nothing: `(?<!!)\[`. */
  notAfterBang?: boolean;
  /** The text stops at a line break: `[^\]\n]*` instead of `[^\]]*`. */
  oneLine?: boolean;
  /** The text holds at least one character: `[^\]]+`. */
  textRequired?: boolean;
  /** How the target ends. A `space` target holds at least one character. */
  target: keyof typeof TARGET_STOPS;
  /** The whole target must match this. */
  targetIs?: RegExp;
  /** An optional CommonMark quoted title after the target (` "title"` or ` 'title'`). */
  title?: boolean;
  /** An optional `{...}` after the link, `(?:\{([^}]*)\})?`. */
  suffix?: boolean;
  /** An optional line break after the link (and suffix), `\n?`. */
  newline?: boolean;
};

export type LinkMatch = {
  /** Where the match starts, at `[` or at the `!` of `![`. */
  index: number;
  /** Just after the match. */
  end: number;
  text: string;
  target: string;
  /** Raw title segment including its leading space and quotes (e.g. ` "caption"`), or undefined. */
  rawTitle?: string | undefined;
  /** Inside the `{...}`, or undefined when there is none. */
  suffix: string | undefined;
};

// Pair once, so a line with many open labels still takes one pass.
function labelEnds(body: string) {
  const open: number[] = [];
  const pairs = new Map<number, number>();
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\') { i++; continue; }
    if (body[i] === '[') open.push(i);
    if (body[i] === ']' && open.length) pairs.set(open.pop()!, i);
  }
  return (start: number) => pairs.get(start) ?? body.length;
}

/** Every match of the pattern `shape` describes, as its global regex finds them. */
export function markdownLinks(body: string, shape: LinkShape): LinkMatch[] {
  const matches: LinkMatch[] = [];
  const opener = shape.picture ? '![' : '[';
  const close = shape.balancedLabel ? labelEnds(body) : nextStop(body, shape.oneLine ? /[\]\n]/ : /\]/);
  const targetEnd = nextStop(body, shape.title ? /[)\s]/ : TARGET_STOPS[shape.target]);
  const angleEnd = shape.angleTarget ? nextStop(body, /[>\r\n]/) : null;
  const parenEnd = shape.title && shape.target === 'paren' ? nextStop(body, TARGET_STOPS.paren) : null;
  const dqClose = shape.title ? nextQuoteClose(body, '"') : null;
  const sqClose = shape.title ? nextQuoteClose(body, "'") : null;
  const suffixEnd = shape.suffix ? nextStop(body, /\}/) : null;
  let index = body.indexOf(opener);
  while (index >= 0) {
    const match = linkAt(index);
    if (match) matches.push(match);
    index = body.indexOf(opener, match ? match.end : index + 1);
  }
  return matches;

  function linkAt(index: number): LinkMatch | null {
    if (shape.notAfterBang && body[index - 1] === '!') return null;
    const textAt = index + opener.length;
    const q = close(textAt - 1);
    if (body[q] !== ']' || body[q + 1] !== '(') return null;
    if (shape.textRequired && q === textAt) return null;
    const angled = angleEnd && body[q + 2] === '<';
    const w = angled ? angleEnd(q + 2) + 1 : targetEnd(q + 1);
    if (angled && body[w - 1] !== '>') return null;
    let target: string;
    let rawTitle: string | undefined;
    let closeParen = w;
    if (body[w] === ')') {
      target = body.slice(q + 2, w);
    } else if (shape.title && (body[w] === ' ' || body[w] === '\t') && (body[w + 1] === '"' || body[w + 1] === "'")) {
      const quote = body[w + 1]!;
      const qEnd = (quote === '"' ? dqClose! : sqClose!)(w + 2);
      if (body[qEnd] !== quote || body[qEnd + 1] !== ')') return null;
      target = body.slice(q + 2, w);
      rawTitle = body.slice(w, qEnd + 1);
      closeParen = qEnd + 1;
    } else if (parenEnd) {
      // No valid quoted title started here; fall back to scanning to `)` as `target: 'paren'` did.
      const p = parenEnd(w);
      if (body[p] !== ')') return null;
      target = body.slice(q + 2, p);
      closeParen = p;
    } else {
      return null;
    }
    if (angled) target = target.slice(1, -1);
    if (shape.target === 'space' && !target) return null;
    if (shape.targetIs && !shape.targetIs.test(target)) return null;
    let end = closeParen + 1;
    let suffix: string | undefined;
    if (suffixEnd && body[end] === '{') {
      const s = suffixEnd(end);
      if (body[s] === '}') {
        suffix = body.slice(end + 1, s);
        end = s + 1;
      }
    }
    if (shape.newline && body[end] === '\n') end++;
    return { index, end, text: body.slice(textAt, q), target, ...(rawTitle !== undefined ? { rawTitle } : {}), suffix };
  }
}

/**
 * `body` with each match replaced by what `replace` returns for it; a null
 * keeps the match as written, as a replace callback returning the match does.
 */
export function replaceMatches<M extends { index: number; end: number }>(
  body: string,
  matches: readonly M[],
  replace: (match: M) => string | null,
): string {
  let out = '';
  let last = 0;
  for (const m of matches) {
    const next = replace(m);
    if (next === null) continue;
    out += body.slice(last, m.index) + next;
    last = m.end;
  }
  return last === 0 && out === '' ? body : out + body.slice(last);
}

// The shapes in use, each with the regex it replaced.

const FILE_ID = /^pn:file\/[0-9a-f-]{36}$/;

/** A file link, not a picture placed from Files:
 *  `/(?<!!)\[[^\]]*\]\(pn:file\/[0-9a-f-]{36}\)/g`. */
export const FILE_LINK: LinkShape = { notAfterBang: true, target: 'paren', targetIs: FILE_ID };

/** A picture placed from Files, with optional caption:
 *  `/!\[([^\]\n]*)\]\((pn:file\/[0-9a-f-]{36})(?:[ \t](?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'))?\)/g`. */
export const FILE_PICTURE: LinkShape = { picture: true, oneLine: true, target: 'paren', targetIs: FILE_ID, title: true };

/** Any picture, with optional caption. */
export const ANY_PICTURE: LinkShape = { picture: true, target: 'paren', title: true };

/** A link whose target ends on its line: `/\[([^\]]*)\]\(.*?\)/g`. */
export const LINE_LINK: LinkShape = { target: 'line' };

/** A web link: `/\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g`. */
export const WEB_LINK: LinkShape = { target: 'space', targetIs: /^https?:\/\/./ };

/** A picture with a target and its `{...}` attributes:
 *  `/!\[([^\]]*)\]\(([^)\s]+)\)(?:\{([^}]*)\})?/g`. */
export const RENDER_PICTURE: LinkShape = { picture: true, target: 'space', suffix: true };

/** A picture with a target and optional caption. */
export const SRC_PICTURE: LinkShape = { picture: true, target: 'space', title: true };

/** A link with text and a target: `/\[([^\]]+)\]\(([^)\s]+)\)/g`. */
export const RENDER_LINK: LinkShape = { textRequired: true, target: 'space' };

/** A picture from the picture store, with optional caption. */
export const IMG_PICTURE: LinkShape = { picture: true, target: 'paren', targetIs: /^pn:img\//, title: true };

/** Any link to a file: `/\[([^\]]*)\]\(pn:file\/[^)]*\)/g`. */
export const ANY_FILE_LINK: LinkShape = { target: 'paren', targetIs: /^pn:file\// };

/** A stored picture with optional caption, attributes and line break. */
export const MEDIA_PICTURE: LinkShape = {
  picture: true, target: 'paren', targetIs: /^pn:(?:img|file)\/[0-9a-f-]{36}$/, title: true, suffix: true, newline: true,
};

/** A file link with its line break: `/\[[^\]]*\]\(pn:file\/([0-9a-f-]{36})\)\n?/g`. */
export const MEDIA_FILE: LinkShape = { target: 'paren', targetIs: FILE_ID, newline: true };
