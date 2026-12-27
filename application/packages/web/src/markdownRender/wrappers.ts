/**
 * The ways into the renderer that wrap renderMarkdown: the fallback to plain
 * text, note-links as links inside the app, line spacing, kept blank lines.
 */
import { joinParagraphLinesHtml } from '../paragraphLines';
import type { LineSpacing } from '../theme';
import { escapeHtml } from '../escapeHtml';
import { setLinkIcons, setNoteLinkAnchors } from './inline';
import { detectListItem } from './lists';
import { renderMarkdown } from './blocks';

/**
 * renderMarkdown, degraded to escaped source if it throws.
 *
 * For the burn viewer, whose row is consumed before the page paints: the app
 * carries no error boundary, so a throw under it blanks the screen and the
 * one-time note is gone. Plain text the reader can still copy beats nothing.
 * Nothing in the renderer is known to throw, which is what a net is for.
 */
/**
 * A note body as HTML for a page that leaves the editor (the burn viewer, the
 * HTML and PDF export), laid out for the given line spacing: on Compact and
 * Tight a run of paragraphs is one paragraph with a break per line, so a copy
 * out of the page keeps the note's blank lines. Spec: ../paragraphLines.ts
 */
export function renderNoteBody(html: string, spacing: LineSpacing): string {
  return spacing === 'normal' ? html : joinParagraphLinesHtml(html);
}

/**
 * A vault item's Notes box is a plain text field, so every blank line in it
 * is one the person typed to see. Markdown folds a run of blank lines into
 * one paragraph break; this keeps each blank line after the first as an
 * empty line (`&nbsp;`, the editor's own empty paragraph), all in one
 * paragraph between the two blocks. Fenced code keeps its lines as typed.
 * A run inside a list (between two items, or before an indented line) stays
 * as typed: an empty paragraph there would end the list, so a numbered list
 * would count from 1 again and a nested item would show as text.
 */
export function keepBlankLines(md: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  let blanks = 0;
  let prev = '';
  for (const line of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (fence === null && line.trim() === '') {
      blanks++;
      continue;
    }
    const inList = /^\s/.test(line) || (detectListItem(line) !== null && (detectListItem(prev) !== null || /^\s/.test(prev)));
    if (blanks && out.length) {
      out.push('');
      for (let i = 1; i < blanks; i++) out.push(inList ? '' : '&nbsp;');
      if (!inList && blanks > 1) out.push('');
    }
    blanks = 0;
    prev = line;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === null && mark) fence = mark;
    else if (fence !== null && mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
    out.push(line);
  }
  return out.join('\n');
}

/**
 * `renderMarkdownSafe` for a view inside the app, where a note-link can open
 * its note: each `[[Note]]` becomes `<a href="#" data-note-link="Note">`, and
 * the caller's click handler follows it. Exports and shares keep plain text.
 */
export function renderMarkdownWithNoteLinks(md: string, locale?: string): string {
  setNoteLinkAnchors(true);
  try {
    return renderMarkdownSafe(md, locale);
  } finally {
    setNoteLinkAnchors(false);
  }
}

export function renderMarkdownSafe(md: string, locale?: string, options?: { favicons?: boolean }): string {
  const previous = setLinkIcons(options?.favicons !== false);
  try {
    return renderMarkdown(md, locale);
  } catch (err) {
    console.error('[render] falling back to plain text:', err);
    return `<pre>${escapeHtml(md)}</pre>`;
  } finally {
    setLinkIcons(previous);
  }
}
