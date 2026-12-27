import { firstLetter, letterDirection } from '../textDirection';

// ─── Block direction ──────────────────────────────────────────────────
//
// A list, quote, callout or the footnotes follow the direction of their own
// text, as in the editor (editorDirection.ts); inline code does not count. The
// list gutters below are logical (padding-inline-start), so they follow the dir.

// Whether the note being rendered writes Persian, set by the outermost
// renderMarkdown call: a quote or callout renders its body with a nested
// call, and a numbered list there counts the same way as one outside.
export let notePersian: boolean | null = null;

/** The one way renderMarkdown (./blocks) sets it for a render and clears it after. */
export function setNotePersian(value: boolean | null): void { notePersian = value; }

// Stop at the first missing end tag so a clipped fragment is scanned only once.
function withoutCode(html: string): string {
  const open = /<code\b/gi;
  const close = /<\/code>/gi;
  let from = 0;
  let out = '';
  for (let match; (match = open.exec(html)); ) {
    const end = html.indexOf('>', open.lastIndex);
    if (end < 0) break;
    close.lastIndex = end + 1;
    if (!close.test(html)) break;
    out += html.slice(from, match.index) + ' ';
    from = open.lastIndex = close.lastIndex;
  }
  return out + html.slice(from);
}

const TAG = /<[^>]*(?:>|$)/g;
const ENTITY = /&#?\w+;/g;

/** The text of rendered HTML: tags, entities and inline code dropped. */
export function textOfHtml(html: string): string {
  return withoutCode(html).replace(TAG, (tag) => tag.endsWith('>') ? ' ' : tag).replace(ENTITY, ' ');
}

export function firstLetterOfHtml(html: string): string | null {
  return firstLetter(textOfHtml(html));
}

/** ` dir="rtl"` or ` dir="ltr"` from a first letter, or nothing without one. */
export function dirAttr(letter: string | null): string {
  return letter ? ` dir="${letterDirection(letter)}"` : '';
}
