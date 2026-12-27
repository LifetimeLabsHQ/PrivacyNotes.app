/**
 * Split Markdown into code and prose in one linear walk, so an importer can
 * convert dialect syntax without touching code. A regex that pairs fences is
 * quadratic on a crafted file and freezes the tab. An unclosed fence runs to
 * the end of its container, as in CommonMark.
 */

import { paragraphBoundary, continueContainers, LIST_MARKER, nextFence, QUOTE_MARKER, type Fence } from '../markdownFence';
import { createLineIndex, scanCodeSpan, scanMarkdownLink, scanNoteLinkEnd } from './linkify';

type CodeMode = 'indented' | 'links' | 'references';

interface Segment {
  code: boolean;
  text: string;
}

export { LIST_MARKER };

export function codeSegments(md: string, spans = true, mode?: CodeMode): Segment[] {
  const out: Segment[] = [];
  const push = (code: boolean, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.code === code) last.text += text;
    else out.push({ code, text });
  };
  const protectEscapes = mode === 'links' || mode === 'references';
  // A span may cross soft breaks in the same paragraph. Keep original
  // prefixes and line endings so callers can slice the source by offset.
  let paragraph = '';
  function flush() {
    if (!paragraph) return;
    const line = paragraph;
    paragraph = '';
    let last = 0;
    if (spans && (line.includes('`') || (protectEscapes && line.includes('\\[')))) {
      const idx = createLineIndex(0, line.length);
      for (let pos = 0; pos < line.length;) {
        if (line[pos] === '\\') {
          if (protectEscapes && line[pos + 1] === '[') {
            push(false, line.slice(last, pos));
            push(true, line.slice(pos, pos + 2));
            last = pos + 2;
          }
          pos += 2;
          continue;
        }
        // A code span in a link label belongs to that complete prose link.
        if (mode === 'references' && line[pos] === '[') {
          const end = scanNoteLinkEnd(line, pos, line.length, idx);
          if (end > pos) { pos = end; continue; }
        }
        if (mode === 'links' && line[pos] === '[') {
          const link = scanMarkdownLink(line, pos, idx);
          if (link) { pos = link.linkEnd; continue; }
        }
        if (line[pos] !== '`') { pos++; continue; }
        const { closeEnd, afterOpen } = scanCodeSpan(line, pos, idx);
        if (closeEnd < 0) { pos = afterOpen; continue; }
        push(false, line.slice(last, pos));
        push(true, line.slice(pos, closeEnd));
        last = closeEnd;
        pos = closeEnd;
      }
    }
    push(false, line.slice(last));
  }

  const lines = md.split('\n');
  const containers: ('quote' | number)[] = [];
  let fence: Fence | null = null;
  lines.forEach((line, i) => {
    const raw = i < lines.length - 1 ? line + '\n' : line;
    const { depth, text } = continueContainers(line, containers);
    let content = text;
    if (depth < containers.length) {
      flush();
      containers.length = depth;
      fence = null;
    }
    // A marker inside fenced code is literal. Only the enclosing items
    // and quotes can end that fence without a closing delimiter.
    while (!fence) {
      const marker = QUOTE_MARKER.exec(content) ?? LIST_MARKER.exec(content);
      if (!marker) break;
      flush();
      containers.push(marker[0].includes('>') ? 'quote' : marker[0].length);
      content = content.slice(marker[0].length);
    }
    const next = nextFence(fence, content);
    if (fence || next.fence) {
      flush();
      fence = next.fence;
      push(true, raw);
    } else if (!content.trim()) {
      flush();
      push(false, raw);
    } else if (mode && !paragraph && /^(?: {4}| {0,3}\t)/.test(content)) {
      push(true, raw);
    } else {
      const heading = paragraphBoundary(content) === 'heading';
      if (heading) flush();
      paragraph += raw;
      if (!mode || heading) flush();
    }
  });
  flush();
  return out;
}

/** Run `fn` over the prose of a Markdown text and leave code as it is. */
export function mapOutsideCode(md: string, fn: (prose: string) => string, mode?: CodeMode): string {
  return codeSegments(md, true, mode)
    .map((s) => (s.code ? s.text : fn(s.text)))
    .join('');
}

/** Run `fn` over everything but the fenced code. A replace of line breaks
 *  must not cut a prose part in the middle of a line. */
export function mapOutsideFences(md: string, fn: (prose: string) => string): string {
  return codeSegments(md, false)
    .map((s) => (s.code ? s.text : fn(s.text)))
    .join('');
}

/** The prose of a Markdown text, with every code part removed. */
export function proseOnly(md: string): string {
  return codeSegments(md)
    .filter((s) => !s.code)
    .map((s) => s.text)
    .join('');
}

/** Remove every `<!-- ... -->` with one forward scan; an unclosed one is left as text. */
export function stripHtmlComments(text: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = text.indexOf('<!--', pos);
    if (start < 0) break;
    const end = text.indexOf('-->', start + 4);
    if (end < 0) break;
    out += text.slice(pos, start);
    pos = end + 3;
  }
  return out + text.slice(pos);
}
