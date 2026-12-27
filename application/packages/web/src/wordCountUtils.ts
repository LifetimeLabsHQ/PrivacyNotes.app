/**
 * Shared word count for one note and the aggregate stats. Not
 * `stripToPlainText` (notesViewUtils.ts): a preview masks a spoiler and names
 * a file in the UI language, but a count must hold every word typed and stay
 * the same in every language.
 */

import { countGraphemes } from './clipText.ts';
import { hasCJK, segmentWords } from './cjkSegment.ts';
import { isDelimiterRow, isTableMarker } from './tableDelimiterRow.ts';
import { LINE_LINK, markdownLinks, replaceMatches } from './linkScan.ts';
import { withoutDoodleData } from './doodle/doodleFence.ts';

export const READ_WPM = 230;

export function stripMarkdown(md: string): string {
  // A doodle block's text is stroke data, never words.
  const text = withoutDoodleData(md)
    // A table's delimiter row carries no words, and its dash counts are the
    // column widths: left in, each column read as a word and every dash as a
    // character, so resizing a column changed the note's count. The marker
    // lines under a table (width, cell colors) carry none either.
    .split('\n')
    .filter((line) => !isDelimiterRow(line) && !isTableMarker(line))
    .join('\n')
    // Raw HTML the editor emits (table fallback, color spans, <br>): left in,
    // every tag token counts as a word. With no `>` after a `<`, no later tag
    // can close either, so the rest is kept in one step instead of being read
    // again from every `<`.
    .replace(/<\/?[a-zA-Z][^>]*(>)?/g, (run, close?: string) => (close ? ' ' : run))
    .replace(/&(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/g, ' ') // HTML entities incl. &nbsp; (empty-paragraph marker)
    .replace(/^#{1,6}\s+/gm, '')           // heading markers
    .replace(/^(?:>\s?)+\[!(?:columns|col)(?:\|[\w-]+)?\][+-]?\s*$/gim, '') // column block syntax markers
    .replace(/^(?:>\s?)+/gm, '')           // blockquotes (incl. nested columns/callouts)
    .replace(/^- \[[ xX]\]\s*/gm, '')       // task list markers
    .replace(/^[-*+]\s+/gm, '')             // unordered list markers
    .replace(/^\d+\.\s+/gm, '')             // ordered list markers
    .replace(/^---+$/gm, '')                // horizontal rules
    .replace(/```[\s\S]*?```/g, (m) =>      // code blocks → keep inner text
      m.replace(/^```.*\n?/m, '').replace(/\n?```$/m, ''))
    .replace(/^ {0,3}\[\^[^\s\]]+\]:[ \t]?/gm, '') // footnote definitions → keep their text
    // Footnote markers. The second branch keeps a `[^` that opens none, up to
    // where a marker opening inside it would fail the same way.
    .replace(/\[\^[^\s\]]+\]|(\[\^[^\s\]]*)/g, '$1')
    // Inline footnotes keep their text. With no `]` after a `^[`, no later one
    // can close either, so the rest is kept in one step.
    .replace(/\^\[([^\]]*)(\])?/g, (run, inner: string, close?: string) => (close ? inner : run))
    // Images: `![` up to the first `](` on its line, then to the first `)`, which
    // is what the lazy `/!\[.*?\]\(.*?\)/g` found. When that fails, every later
    // picture on the line fails too, so the second branch keeps the rest of the
    // line. The lazy pattern retried every `](` from every `![`: cubic.
    .replace(/!\[(?:(?!\]\().)*\]\([^)\n\r\u2028\u2029]*\)|(!\[.*)/g, '$1');
  // Links keep their text (`/\[([^\]]*)\]\(.*?\)/g`).
  return replaceMatches(text, markdownLinks(text, LINE_LINK), (link) => link.text)
    .replace(/\|/g, ' ')                    // table pipes → spaces
    .replace(/[*_~`]+/g, '');               // bold / italic / strikethrough / inline code
}

export type SelectionCounts = {
  words: number;
  chars: number;
  lines: number;
};

/** True when two SelectionCounts snapshots represent the same counts (or both null). */
export function sameSelectionCounts(a: SelectionCounts | null, b: SelectionCounts | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.words === b.words && a.chars === b.chars && a.lines === b.lines;
}

/** Count words in already-plain visible text (no markdown stripping). Scripts such
 *  as Japanese, Lao and Thai do not put spaces between words, so a whitespace split
 *  counts a whole page as one word (which also starved the writing milestones);
 *  segment those runs into word units instead. Latin text keeps the exact
 *  whitespace split. Mixed text counts both. */
export function countPlainWords(plain: string): number {
  const text = plain.trim();
  if (!text) return 0;
  if (!hasCJK(text)) return text.split(/\s+/).filter(Boolean).length;
  return segmentWords(text).length;
}

/** Count visible characters (spaces included, whitespace runs collapsed) in plain text. */
export function countPlainChars(plain: string): number {
  return countGraphemes(plain.trim().replace(/\s+/g, ' '));
}

/** Count non-empty lines in already-plain visible text. */
export function countPlainLines(plain: string): number {
  let n = 0;
  for (const line of plain.split('\n')) {
    if (line.trim()) n += 1;
  }
  return n;
}

type ProseSelectionLeaf = {
  type: { name: string };
  attrs: Record<string, unknown>;
};

type ProseSelectionState = {
  selection: {
    empty: boolean;
    ranges: readonly { $from: { pos: number }; $to: { pos: number } }[];
  };
  doc: {
    textBetween: (
      from: number,
      to: number,
      blockSeparator?: string,
      leafText?: string | ((leafNode: ProseSelectionLeaf) => string),
    ) => string;
  };
};

/** Extract and count visible prose in a ProseMirror/TipTap editor selection.
 *  Uses `selection.ranges` so multi-cell table selections count only selected
 *  cells, and expands inline atoms (note-links, math) to their visible text. */
export function countProseSelection(state: ProseSelectionState): SelectionCounts | null {
  const { ranges, empty } = state.selection;
  if (empty) return null;
  const text = ranges
    .map((r) => state.doc.textBetween(r.$from.pos, r.$to.pos, '\n', (leaf) => {
      if (leaf.type.name === 'hardBreak') return '\n';
      if (leaf.type.name === 'footnoteReference') return '';
      const attrs = leaf.attrs as { label?: string | null; target?: string; latex?: string };
      return attrs.label || attrs.target || attrs.latex || ' ';
    }))
    .join('\n');
  return countPlainSelection(text);
}

/** Count words, characters, and lines in plain selected text (e.g. from TipTap
 *  `doc.textBetween`). Returns null when empty or whitespace-only. */
export function countPlainSelection(plain: string): SelectionCounts | null {
  const chars = countPlainChars(plain);
  if (chars === 0) return null;
  return {
    words: countPlainWords(plain),
    chars,
    lines: countPlainLines(plain),
  };
}

/** Count words, characters, and lines in selected raw Markdown (e.g. from the
 *  Markdown source textarea). Returns null when empty, whitespace-only, or
 *  syntax-only (strips to no visible prose). */
export function countMarkdownSelection(md: string): SelectionCounts | null {
  const stripped = stripMarkdown(md);
  const chars = countPlainChars(stripped);
  if (chars === 0) return null;
  return {
    words: countPlainWords(stripped),
    chars,
    lines: Math.max(1, countLines(md)),
  };
}

/** Count visible prose words in a markdown string. */
export function countWords(md: string): number {
  return countPlainWords(stripMarkdown(md));
}

/** Count visible prose characters (spaces included) in a markdown string.
 *  Mirrors countWords - strips markdown first so word and character figures
 *  agree, and collapses whitespace runs so stripped-out syntax (table pipes,
 *  HTML tags) can't inflate the count. */
export function countChars(md: string): number {
  return countPlainChars(stripMarkdown(md));
}

/** Lines of text the note shows: each paragraph, heading, list item, table
 *  row and code line is one. Blank lines between blocks, code fence markers
 *  and a table's `|---|` row are markdown syntax, not lines of the note, so
 *  the number is close to what the reader sees in both editor modes. */
export function countLines(md: string): number {
  let n = 0;
  for (const line of md.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    if (/^(```|~~~)/.test(s)) continue;
    if (/^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test(s) && s.includes('|')) continue;
    // Skip column block/column markers, bare quote separators, and empty-column &nbsp; lines.
    const unquoted = s.replace(/^(?:>\s*)+/, '').trim();
    if (!unquoted || unquoted === '&nbsp;' || /^\[!(?:columns|col)(?:\|[\w-]+)?\][+-]?$/i.test(unquoted)) continue;
    n += 1;
  }
  return n;
}
