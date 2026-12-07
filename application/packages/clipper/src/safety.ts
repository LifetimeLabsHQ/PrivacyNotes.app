/**
 * The last fence before a clip becomes a note: parse the Markdown the way
 * the note editor does (markdown-it with raw HTML on) and accept it only
 * when it holds no HTML, no picture but a stored one or a picture token, and
 * no link to a scheme other than http, https or mailto. A page that slips
 * something past the conversion rules gets its text only, every Markdown
 * character escaped, so nothing in it can be read as markup.
 * Spec: docs/internal/specs/web-clipper-stage1.md (section 7, traps)
 */
import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import { CLIP_MAX_BODY_BYTES, utf8Length } from './noteBody';

let parser: MarkdownIt | null = null;
let allLinksParser: MarkdownIt | null = null;

function md(): MarkdownIt {
  parser ??= new MarkdownIt({ html: true, breaks: true, linkify: false });
  return parser;
}

/** Parser for `editKeeps` / `appendKeeps`: keeps `validateLink` permissive so
 *  unsafe schemes like `javascript:` or `data:` still parse into link/image
 *  tokens and are explicitly rejected by our scheme allowlist rather than
 *  slipping through as plain text. Also mirrors the editor's custom markdown-it
 *  rules (inline/block math, note-links, highlights, spoilers) using custom
 *  non-HTML token types so smuggling media refs inside those delimiters fails
 *  `liveRefs` parity while legitimate math, note-link, highlight, and spoiler
 *  edits are not mistaken for raw HTML. */
const SPOILER_OUTSIDE = /[|\\]/;
const SPOILER_TERMINATORS = new Set(Array.from('\n!#$%&*+-:<=>@[\\]^_`{}~|', (c) => c.charCodeAt(0)));
const SUGGESTED_LINK_MARKER = '<!--pn-suggested-->';

function crossesPlainLine(content: string): boolean {
  return /(^|[^\\])\n/.test(content);
}

function mdAllLinks(): MarkdownIt {
  if (!allLinksParser) {
    allLinksParser = new MarkdownIt({ html: true, breaks: true, linkify: false });
    allLinksParser.validateLink = () => true;

    // Mirror `packages/web/src/editorSpoiler.ts` (`textStopsAtPipe` + `spoilerRule`).
    allLinksParser.inline.ruler.at('text', (state, silent) => {
      let pos = state.pos;
      while (pos < state.posMax && !SPOILER_TERMINATORS.has(state.src.charCodeAt(pos))) pos++;
      if (pos === state.pos) return false;
      if (!silent) state.pending += state.src.slice(state.pos, pos);
      state.pos = pos;
      return true;
    });
    allLinksParser.inline.ruler.before('text', 'pn_spoiler', (state, silent) => {
      const { src, pos } = state;
      if (src[pos] !== '|' || src[pos + 1] !== '|') return false;
      if (pos > 0 && SPOILER_OUTSIDE.test(src[pos - 1] ?? '')) return false;
      const start = pos + 2;
      if (start >= state.posMax || /[\s|]/.test(src[start] ?? '')) return false;
      const end = src.indexOf('||', start);
      if (end < 0 || end + 2 > state.posMax) return false;
      if (crossesPlainLine(src.slice(start, end))) return false;
      if (/[\s\\]/.test(src[end - 1] ?? '')) return false;
      if (src[end + 2] === '|') return false;
      if (silent) {
        state.pos = end + 2;
        return true;
      }
      state.push('pn_spoiler_open', '', 1);
      const oldMax = state.posMax;
      state.pos = start;
      state.posMax = end;
      state.md.inline.tokenize(state);
      state.pos = end + 2;
      state.posMax = oldMax;
      state.push('pn_spoiler_close', '', -1);
      return true;
    });

    // Mirror `packages/web/src/editorInlineSyntax.ts` inlineMathRule (`$...$`).
    allLinksParser.inline.ruler.push('pn_inline_math', (state, silent) => {
      const { src, pos } = state;
      if (src[pos] !== '$' || src[pos + 1] === '$') return false;
      const start = pos + 1;
      if (/\s/.test(src[start] ?? '')) return false;
      let search = start;
      let end = -1;
      while (search < state.posMax) {
        const idx = src.indexOf('$', search);
        if (idx < 0) break;
        if (src[idx - 1] === '\\') {
          search = idx + 1;
          continue;
        }
        end = idx;
        break;
      }
      if (end <= start) return false;
      const latex = src.slice(start, end);
      if (/\s/.test(src[end - 1] ?? '') || /\d/.test(src[end + 1] ?? '') || latex.includes('\n')) return false;
      if (!silent) {
        const token = state.push('pn_inline_math', '', 0);
        token.content = latex;
      }
      state.pos = end + 1;
      return true;
    });

    // Mirror `packages/web/src/editorInlineSyntax.ts` highlightRule (`==...==`).
    allLinksParser.inline.ruler.push('pn_highlight', (state, silent) => {
      const { src, pos } = state;
      if (src[pos] !== '=' || src[pos + 1] !== '=') return false;
      const start = pos + 2;
      if (/[\s=]/.test(src[start] ?? '') || start >= state.posMax) return false;
      const end = src.indexOf('==', start);
      if (end < 0 || end === start || end + 2 > state.posMax) return false;
      const content = src.slice(start, end);
      if (crossesPlainLine(content)) return false;
      if (/\s/.test(src[end - 1] ?? '')) return false;
      if (silent) {
        state.pos = end + 2;
        return true;
      }
      state.push('pn_highlight_open', '', 1);
      const oldMax = state.posMax;
      state.pos = start;
      state.posMax = end;
      state.md.inline.tokenize(state);
      state.pos = end + 2;
      state.posMax = oldMax;
      state.push('pn_highlight_close', '', -1);
      return true;
    });

    // Mirror `packages/web/src/NoteLink.tsx` wikiLinkRule (`[[...]]`).
    allLinksParser.inline.ruler.push('pn_wiki_link', (state, silent) => {
      const { src, pos, posMax } = state;
      if (src.charCodeAt(pos) !== 0x5B || src.charCodeAt(pos + 1) !== 0x5B) return false;
      if (pos > 0 && src.charCodeAt(pos - 1) === 0x21) return false;
      const closeIdx = src.indexOf(']]', pos + 2);
      if (closeIdx < 0 || closeIdx > posMax) return false;
      const inner = src.slice(pos + 2, closeIdx);
      if (!inner.trim()) return false;
      const pipeIdx = inner.indexOf('|');
      const target = pipeIdx >= 0 ? inner.slice(0, pipeIdx).trim() : inner.trim();
      if (!target) return false;
      const suggested = src.startsWith(SUGGESTED_LINK_MARKER, closeIdx + 2);
      if (!silent) {
        const token = state.push('pn_wiki_link', '', 0);
        token.content = inner;
      }
      state.pos = closeIdx + 2 + (suggested ? SUGGESTED_LINK_MARKER.length : 0);
      return true;
    });

    // Mirror `packages/web/src/editorInlineSyntax.ts` blockMathRule (`$$...$$`).
    allLinksParser.block.ruler.before(
      'fence',
      'pn_block_math',
      (state, startLine, endLine, silent) => {
        const start = state.bMarks[startLine]! + state.tShift[startLine]!;
        const max = state.eMarks[startLine]!;
        if (start + 2 > max || state.src.slice(start, start + 2) !== '$$') return false;
        const firstLine = state.src.slice(start + 2, max).trimEnd();
        let latex: string;
        let lastLine = startLine;
        if (firstLine.endsWith('$$') && firstLine.length > 2) {
          latex = firstLine.slice(0, -2);
        } else {
          const lines: string[] = firstLine ? [firstLine] : [];
          let found = false;
          for (let line = startLine + 1; line <= endLine; line++) {
            const lStart = state.bMarks[line]! + state.tShift[line]!;
            const lMax = state.eMarks[line]!;
            const text = state.src.slice(lStart, lMax).trimEnd();
            if (text.endsWith('$$')) {
              const head = text.slice(0, -2);
              if (head) lines.push(head);
              lastLine = line;
              found = true;
              break;
            }
            lines.push(text);
          }
          if (!found) return false;
          latex = lines.join('\n');
        }
        latex = latex.trim();
        if (!latex) return false;
        if (silent) return true;
        const token = state.push('pn_block_math', '', 0);
        token.content = latex;
        token.map = [startLine, lastLine + 1];
        token.block = true;
        state.line = lastLine + 1;
        return true;
      },
      { alt: ['paragraph', 'reference', 'blockquote', 'list'] },
    );
  }
  return allLinksParser;
}

const PICTURE = /^(?:pn-clip:\d+|pn:img\/[0-9a-f-]{36})$/;
const LINK = /^(?:https?:|mailto:)/i;
const BLOB_REF_EXACT = /^pn:(?:img|file)\/[0-9a-f-]{36}$/;
const IMAGE_REF_GLOBAL = /pn:img\/([0-9a-f-]{36})/g;
const FILE_REF_GLOBAL = /pn:file\/([0-9a-f-]{36})/g;
const ANY_BLOB_REF_GLOBAL = /pn:(?:img|file)\/[0-9a-f-]{36}/g;

/** Whether `markdown` reads, in the editor, as nothing but text, stored or
 *  token pictures and web links. */
export function isSafeMarkdown(markdown: string): boolean {
  const walk = (tokens: Token[]): boolean => {
    for (const t of tokens) {
      if (t.type === 'html_block' || t.type === 'html_inline') return false;
      if (t.type === 'image' && !PICTURE.test(t.attrGet('src') ?? '')) return false;
      if (t.type === 'link_open' && !LINK.test(t.attrGet('href') ?? '')) return false;
      if (t.children && !walk(t.children)) return false;
    }
    return true;
  };
  try {
    return walk(md().parse(markdown, {}));
  } catch {
    return false;
  }
}

interface ParsedRefDef {
  href: string;
  title: string;
}

interface BodyInspection {
  /** Multiset of live references as `<place>:<pn:img|file/...>`, sorted. */
  liveRefs: string[];
  /** Exact raw HTML token contents -> occurrence count. */
  htmlCounts: Map<string, number>;
  /** All Markdown image `src` targets. */
  imageTargets: Set<string>;
  /** All Markdown link `href` targets. */
  linkTargets: Set<string>;
  /** Reference link definitions from markdown-it's `env.references`. */
  references: Record<string, ParsedRefDef>;
  /** Raw plain-text extractor sets (matching imageProcessing.ts / attachmentStore.ts). */
  rawImageIds: Set<string>;
  rawFileIds: Set<string>;
}

function extractAllIds(text: string, re: RegExp): Set<string> {
  const out = new Set<string>();
  const r = new RegExp(re.source, re.flags);
  let m: RegExpExecArray | null;
  while ((m = r.exec(text)) !== null) {
    if (m[1]) out.add(m[1]);
  }
  return out;
}

const CALLOUT_HEADER_LINE = /^[\s>]*>\s*\[![\w-]+\]?[+-]?/;

function hasBlobToken(list: Token[]): boolean {
  for (const t of list) {
    if (t.type === 'image') {
      if (/^pn:(?:img|file)\//i.test(t.attrGet('src') ?? '')) return true;
    } else if (t.type === 'link_open') {
      if (/^pn:(?:img|file)\//i.test(t.attrGet('href') ?? '')) return true;
    }
    if (t.children && hasBlobToken(t.children)) return true;
  }
  return false;
}

function inspectBody(markdown: string): BodyInspection | null {
  const env: { references?: Record<string, ParsedRefDef> } = {};
  let tokens: Token[];
  try {
    tokens = mdAllLinks().parse(markdown, env);
  } catch {
    return null;
  }
  // Reject any blob reference sitting on a callout header line (`> [!info] ![...](pn:img/...)`
  // or `> [!columns] ![...](pn:img/...)`), including CommonMark backslash escapes, HTML entities,
  // and reference links (`![a][r]` -> `[r]: pn:img/...`): `Callout.tsx` either discards the
  // header title (columns) or restricts CalloutTitle to `inline*` while EncryptedImage is
  // `group: 'block'`, silently dropping the picture on the user's next edit.
  for (const line of markdown.split('\n')) {
    const match = CALLOUT_HEADER_LINE.exec(line);
    if (!match) continue;
    if (/pn:(?:img|file)\//i.test(line)) return null;
    const rest = line.slice(match[0].length);
    if (rest.trim().length > 0) {
      let headerTokens: Token[];
      try {
        headerTokens = mdAllLinks().parseInline(rest, { references: env.references });
      } catch {
        return null;
      }
      if (hasBlobToken(headerTokens)) return null;
    }
  }
  const liveRefs: string[] = [];
  const htmlCounts = new Map<string, number>();
  const imageTargets = new Set<string>();
  const linkTargets = new Set<string>();

  let unsafeLinkedBlob = false;
  const walk = (list: Token[]) => {
    let openBlobLinkDepth = 0;
    for (const t of list) {
      if (t.type === 'html_block' || t.type === 'html_inline') {
        htmlCounts.set(t.content, (htmlCounts.get(t.content) ?? 0) + 1);
        const r = new RegExp(ANY_BLOB_REF_GLOBAL.source, ANY_BLOB_REF_GLOBAL.flags);
        let m: RegExpExecArray | null;
        while ((m = r.exec(t.content)) !== null) {
          liveRefs.push(`html:${m[0]}`);
        }
      } else if (t.type === 'image') {
        // An image wrapped inside a `pn:file/` or `pn:img/` link (`[![alt](pn:img/A)](pn:file/B)`)
        // is unwrapped by EncryptedImage's `image_attrs` rule, dropping the non-http href on save.
        if (openBlobLinkDepth > 0) unsafeLinkedBlob = true;
        const src = t.attrGet('src') ?? '';
        imageTargets.add(src);
        if (BLOB_REF_EXACT.test(src)) liveRefs.push(`image:${src}`);
        // Do NOT recurse into `image.children`: markdown-it stores alt-text tokens there
        // (e.g. `![![b](pn:img/Y)](pn:img/X)`), which render as plain alt text and are dropped
        // on the next editor save.
        continue;
      } else if (t.type === 'link_open') {
        const href = t.attrGet('href') ?? '';
        linkTargets.add(href);
        if (BLOB_REF_EXACT.test(href)) {
          liveRefs.push(`link:${href}`);
          openBlobLinkDepth += 1;
        }
      } else if (t.type === 'link_close') {
        if (openBlobLinkDepth > 0) openBlobLinkDepth -= 1;
      }
      if (t.children) walk(t.children);
    }
  };
  walk(tokens);
  if (unsafeLinkedBlob) return null;
  liveRefs.sort();
  return {
    liveRefs,
    htmlCounts,
    imageTargets,
    linkTargets,
    references: env.references ?? {},
    rawImageIds: extractAllIds(markdown, IMAGE_REF_GLOBAL),
    rawFileIds: extractAllIds(markdown, FILE_REF_GLOBAL),
  };
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/**
 * Whether an agent edit from `oldBody` to `newBody` preserves every blob
 * reference in its live editor position and introduces no new HTML, no new
 * reference link definitions, no new picture targets, and no unsafe links.
 * Spec: docs/internal/specs/cli-local-access.md (section 5.5, step 4)
 */
export function editKeeps(oldBody: string, newBody: string): boolean {
  if (utf8Length(newBody) > CLIP_MAX_BODY_BYTES) return false;
  const before = inspectBody(oldBody);
  const after = inspectBody(newBody);
  if (!before || !after) return false;

  // 1. Live references (place + id) match one for one.
  if (before.liveRefs.length !== after.liveRefs.length) return false;
  for (let i = 0; i < before.liveRefs.length; i++) {
    if (before.liveRefs[i] !== after.liveRefs[i]) return false;
  }

  // 2. Raw plain-text extractor sets match (nothing added/removed in dead text).
  if (!setsEqual(before.rawImageIds, after.rawImageIds)) return false;
  if (!setsEqual(before.rawFileIds, after.rawFileIds)) return false;

  // 3. No new or modified reference definitions (`[label]: target`).
  for (const [key, def] of Object.entries(after.references)) {
    const prev = Object.hasOwn(before.references, key) ? before.references[key] : undefined;
    if (!prev || prev.href !== def.href || prev.title !== def.title) return false;
  }

  // 4. No new raw HTML tokens (keeping or removing existing tokens is allowed,
  //    subject to rule 1 keeping any blob-carrying HTML token).
  for (const [html, count] of after.htmlCounts) {
    if (count > (before.htmlCounts.get(html) ?? 0)) return false;
  }

  // 5. No new picture targets; any new link target must be http, https, or mailto.
  for (const src of after.imageTargets) {
    if (!before.imageTargets.has(src)) return false;
  }
  for (const href of after.linkTargets) {
    if (!before.linkTargets.has(href) && !LINK.test(href)) return false;
  }

  return true;
}

/**
 * Check an append operation: `addedText` alone must pass `isSafeMarkdown` with
 * zero pictures and zero reference definitions, AND the joined body must pass
 * `editKeeps(oldBody, joined)` (including the 700 KiB cap).
 * Spec: docs/internal/specs/cli-local-access.md (section 5.5, step 4, Append)
 */
export function appendKeeps(oldBody: string, addedText: string): { ok: true; joined: string } | { ok: false } {
  if (!isSafeMarkdown(addedText)) return { ok: false };
  const piece = inspectBody(addedText);
  if (!piece) return { ok: false };
  if (piece.imageTargets.size > 0) return { ok: false };
  if (Object.keys(piece.references).length > 0) return { ok: false };
  const joined = oldBody ? `${oldBody}\n\n${addedText}` : addedText;
  if (!editKeeps(oldBody, joined)) return { ok: false };
  return { ok: true, joined };
}

const LIVE_IMAGE_SRC = /^pn:img\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * Whether an inbox/CLI note body is safe Markdown with ZERO image tokens and
 * ZERO blob references (even when obfuscated via CommonMark backslash escapes
 * like `pn\:img\/<uuid>` or HTML entities like `pn&#58;img/<uuid>`).
 */
export function isSafeInboxMarkdown(markdown: string): boolean {
  if (!isSafeMarkdown(markdown)) return false;
  const inspected = inspectBody(markdown);
  if (!inspected) return false;
  if (inspected.imageTargets.size > 0) return false;
  if (inspected.liveRefs.length > 0) return false;
  if (inspected.rawImageIds.size > 0 || inspected.rawFileIds.size > 0) return false;
  return true;
}

/**
 * Extract live `pn:img/<uuid>` image references from parsed Markdown tokens.
 * Only real `image` tokens are returned: code fences, inline code, links,
 * HTML comments, raw HTML, plain text, and nested alt-text tokens inside
 * `image.children` are never matched. Deduplicated in appearance order.
 */
export function extractLiveImages(markdown: string): { id: string; alt: string }[] {
  let tokens: Token[];
  try {
    tokens = mdAllLinks().parse(markdown, {});
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const out: { id: string; alt: string }[] = [];
  const walk = (list: Token[]) => {
    for (const t of list) {
      if (t.type === 'image') {
        const src = t.attrGet('src') ?? '';
        const m = LIVE_IMAGE_SRC.exec(src);
        if (m) {
          const id = m[1]!;
          if (!seen.has(id)) {
            seen.add(id);
            out.push({ id, alt: t.content });
          }
        }
        continue;
      }
      if (t.children) walk(t.children);
    }
  };
  walk(tokens);
  return out;
}

/**
 * Check an image attach operation: `newBody` must add exactly one live
 * `image:<newImageRef>` token compared to `oldBody` (so an unclosed fence,
 * open HTML comment, or malformed alt cannot swallow or break out of the
 * picture syntax), add no other blob ref in live or dead text, introduce no
 * new raw HTML, no new links, and no new reference definitions, and stay
 * within the body size cap.
 */
export function attachKeeps(oldBody: string, newBody: string, newImageRef: string): boolean {
  if (!LIVE_IMAGE_SRC.test(newImageRef)) return false;
  if (utf8Length(newBody) > CLIP_MAX_BODY_BYTES) return false;
  const before = inspectBody(oldBody);
  const after = inspectBody(newBody);
  if (!before || !after) return false;

  const expectedLive = [...before.liveRefs, `image:${newImageRef}`].sort();
  if (expectedLive.length !== after.liveRefs.length) return false;
  for (let i = 0; i < expectedLive.length; i++) {
    if (expectedLive[i] !== after.liveRefs[i]) return false;
  }

  const expectedUuid = newImageRef.slice('pn:img/'.length).toLowerCase();
  const expectedRawImages = new Set(before.rawImageIds);
  expectedRawImages.add(expectedUuid);
  if (!setsEqual(expectedRawImages, after.rawImageIds)) return false;
  if (!setsEqual(before.rawFileIds, after.rawFileIds)) return false;

  for (const [key, def] of Object.entries(after.references)) {
    const prev = Object.hasOwn(before.references, key) ? before.references[key] : undefined;
    if (!prev || prev.href !== def.href || prev.title !== def.title) return false;
  }

  for (const [html, count] of after.htmlCounts) {
    if (count > (before.htmlCounts.get(html) ?? 0)) return false;
  }

  for (const src of after.imageTargets) {
    if (src !== newImageRef && !before.imageTargets.has(src)) return false;
  }
  for (const href of after.linkTargets) {
    if (!before.linkTargets.has(href)) return false;
  }

  return true;
}

/** `text` as Markdown that is only text: every ASCII punctuation character
 *  escaped, paragraphs kept. */
export function plainMarkdown(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((block) => block.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((block) => block.replace(/[!-/:-@[-`{-~]/g, (c) => `\\${c}`))
    .join('\n\n');
}
