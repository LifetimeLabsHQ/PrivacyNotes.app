import { firstLetter, letterDirection } from '../textDirection';

// ─── Block direction ──────────────────────────────────────────────────
//
// A list, quote, callout or the footnotes read the way their own text
// does, as in the editor (editorDirection.ts): a Persian list puts its
// bullets on the right in an English export, and an English list keeps
// them on the left in the burn viewer of an Arabic app. A task row turns
// on its own too, and inline code does not count, the same as there. The list gutters below are logical
// (padding-inline-start), so they follow the dir.
// Spec: docs/internal/design/patterns/061-070.md (section 67)

// Whether the note being rendered writes Persian, set by the outermost
// renderMarkdown call: a quote or callout renders its body with a nested
// call, and a numbered list there counts the same way as one outside.
export let notePersian: boolean | null = null;

/** The one way renderMarkdown (./blocks) sets it for a render and clears it after. */
export function setNotePersian(value: boolean | null): void { notePersian = value; }

const CODE_SPAN = /<code\b[^>]*>[\s\S]*?<\/code>/gi;
const TAG = /<[^>]*>/g;
const ENTITY = /&#?\w+;/g;

/** The text of rendered HTML: tags, entities and inline code dropped. */
export function textOfHtml(html: string): string {
  return html.replace(CODE_SPAN, ' ').replace(TAG, ' ').replace(ENTITY, ' ');
}

export function firstLetterOfHtml(html: string): string | null {
  return firstLetter(textOfHtml(html));
}

/** ` dir="rtl"` or ` dir="ltr"` from a first letter, or nothing without one. */
export function dirAttr(letter: string | null): string {
  return letter ? ` dir="${letterDirection(letter)}"` : '';
}
