import { inlineSpans } from './markdownFence';

/**
 * Typed text kept as text in a Markdown body: what an importer writes from
 * another app's plain text, and what a Ninja ">>" adds to a list. Small on
 * purpose, so the boot path can import it without an importer.
 */

export function escapeEntityStarts(text: string): string {
  return text.replace(/&(?=#?\w+;)/g, '&amp;');
}

/** Text the user typed, escaped so markdown shows it as the same characters. */
export function escapeMarkdownText(s: string): string {
  return escapeEntityStarts(s)
    .replace(/[\\`*[\]<~$|]/g, '\\$&')
    .replace(/==/g, '=\\=')
    // An underscore inside a word never starts emphasis; one at a word edge can.
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_');
}

/** Keep a line that merely LOOKS like markdown block syntax from becoming it. */
export function guardMarkdownLineStart(s: string): string {
  if (/^\d+[.)](\s|$)/.test(s)) return s.replace(/[.)]/, '\\$&');
  if (/^(#{1,6}(\s|$)|>|[-+](\s|$)|-{2,}\s*$)/.test(s)) return `\\${s}`;
  return s;
}

/**
 * Split a single line into CommonMark inline code spans and plain-text gaps.
 * Outside code spans, backslash-escaped ASCII punctuation is literal so `\\``
 * does not open a span; an opening run of `n` backticks closes only at the next
 * run of exact length `n`, and stays literal text when unclosed.
 */
export function splitInlineCode(line: string): { text: string; code: boolean }[] {
  if (!line.includes('`')) return line ? [{ text: line, code: false }] : [];
  const segments: { text: string; code: boolean }[] = [];
  const spans: { start: number; end: number }[] = [];
  inlineSpans(line, 0, spans);
  let cursor = 0;
  for (const { start, end } of spans) {
    if (start > cursor) segments.push({ text: line.slice(cursor, start), code: false });
    segments.push({ text: line.slice(start, end), code: true });
    cursor = end;
  }
  if (cursor < line.length) segments.push({ text: line.slice(cursor), code: false });
  return segments;
}

export function mapOutsideInlineCode(line: string, map: (text: string) => string): string {
  if (!line.includes('`')) return map(line);
  return splitInlineCode(line).map(({ text, code }) => code ? text : map(text)).join('');
}
