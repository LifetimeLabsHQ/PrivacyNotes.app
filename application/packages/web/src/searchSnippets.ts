import { Fragment, createElement, type ReactNode } from 'react';
import type { LocalNote } from './db';
import { MARKDOWN_NOTE_TYPES } from './noteTypes';
import { previewLines } from './notesViewUtils/previewText';
import { plainLine } from './plainLine';
import { indexedBodyText } from './search';
import { Highlighted, type Mark } from './search/Highlights';
import { matchWindow, parseSearchQuery, textMatcher, textTermsMatcher } from './textMatch';
import { formNotesText } from './vaultBody';

/** The marks inside a word that the pre-check of a line drops ("**bo**ld"). */
const EMPHASIS_MARKS = /[*_~`=\\]/g;
/** How many characters of context a snippet keeps on each side of the match. */
const SNIPPET_SIDE = 40;

export type BodySnippet = Mark & { text: string };

/**
 * One line of a body around the first word of the query it holds, for a hit
 * on the text and not the title: the line as plain text, cut to a window
 * around the match, with the match's offsets for a highlight. The words are
 * tried in query order; null when the body holds none of them.
 */
export function bodySnippet(body: string, query: string): BodySnippet | null {
  const parsed = parseSearchQuery(query);
  const preferred = parsed.filter((t) => t.raw.length > 1 || t.quoted);
  const terms = preferred.length > 0 ? preferred : parsed;
  const lines = previewLines(body);
  for (const term of terms) {
    const match = term.quoted ? textMatcher(term.raw, true) : textTermsMatcher(term.raw);
    const bare = term.raw.replace(EMPHASIS_MARKS, '') || term.raw;
    const could = term.quoted ? textMatcher(bare) : textTermsMatcher(bare);
    for (const raw of lines) {
      // Stripping a line costs far more than matching it, and a long body
      // has thousands: strip only a line whose raw text, its emphasis and
      // escape marks dropped, could hold the word.
      if (!could(raw.replace(EMPHASIS_MARKS, ''))) continue;
      const line = plainLine(raw);
      const m = line ? match(line) : null;
      if (m) return matchWindow(line, query, m, SNIPPET_SIDE);
    }
  }
  return null;
}

/**
 * A snippet taken ONLY from the freeform Markdown `notes` box of a bookmark,
 * vault item or contact (`formNotesText`): never touches passwords, card
 * numbers, keys or raw JSON, and still masks spoilers through `bodySnippet`.
 */
export function formNotesSnippet(n: LocalNote, query: string): BodySnippet | null {
  if (n.type === 'taskItem' || !query.trim()) return null;
  const notes = formNotesText(n);
  return notes ? bodySnippet(notes, query) : null;
}

/**
 * A searched row's snippet: the body line holding the query, read through
 * `indexedBodyText` (no doodle stroke data) and the preview's stripper (no
 * spoiler). Form types quote ONLY their Markdown `notes` box (`formNotesSnippet`),
 * never secrets or structured data fields. Null behind a lock or for an empty query.
 */
export function noteSearchSnippet(n: LocalNote, query: string, locked: boolean): BodySnippet | null {
  if (locked || !query.trim()) return null;
  if (!MARKDOWN_NOTE_TYPES.includes(n.type)) return formNotesSnippet(n, query);
  const body = indexedBodyText(n);
  return body ? bodySnippet(body, query) : null;
}

/** How much of the line before the match a row or tile keeps: a narrow one shows about thirty characters, and the marked word must be among them. */
const ROW_LEAD = 18;

// Keep the match in view on narrow rows, cutting long leads at a word boundary.
export function highlightedSnippet(s: BodySnippet): ReactNode {
  let from = 0;
  if (s.start > ROW_LEAD) {
    from = s.start - ROW_LEAD;
    const space = s.text.slice(from, s.start).search(/\s/);
    if (space !== -1) from += space + 1;
  }
  return createElement('span', { dir: 'auto' }, from ? '...' : null, createElement(Highlighted, { text: s.text, mark: s, from }));
}

/**
 * A preview led by where its words came from ("Matched by meaning", "PDF · p. 3"):
 * the badge on a compact line of its own above the snippet, so a long label
 * never pushes the marked word past the edge of a narrow row or tile.
 */
export function badgedSnippet(badge: ReactNode, line: ReactNode): ReactNode {
  return createElement(
    Fragment,
    null,
    createElement('span', { className: 'pn-preview-badge' }, badge),
    createElement('span', { className: 'pn-preview-snippet' }, line),
  );
}
