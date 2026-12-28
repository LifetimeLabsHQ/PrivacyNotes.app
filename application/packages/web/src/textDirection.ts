/**
 * Which way a block of the user's own text reads: the direction of its first
 * letter (UAX #9, as `dir="auto"` does), not the app language. The editor and
 * the export renderer both ask here, so a note reads the same in both.
 */
export type TextDirection = 'rtl' | 'ltr';

// Resolve start against the row, even when dir="auto" reverses the text and its ellipsis.
// Chromium still uses the prefixed value.
export const ITEM_TEXT_ALIGN = '[text-align:-webkit-match-parent] [text-align:match-parent]';

const LETTER = /\p{L}/u;

// The scripts whose letters are strong right-to-left (bidi class R or AL).
const RTL_LETTER =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}]/u;

export const ARABIC_LETTER = /\p{Script=Arabic}/u;

// Letters and digits that Persian writes and Arabic does not: pe, che, zhe,
// gaf, the Persian kaf and yeh, and the Persian digits. Arabic text uses its
// own kaf and yeh (U+0643, U+064A), so a note that holds any of these is
// written in Persian or a language that counts the same way (Urdu, Kurdish).
const PERSIAN_MARK = /[پچژکگی۰-۹]/;

// Arabic's own teh marbuta, kaf and yeh, which Persian writes otherwise.
const ARABIC_MARK = /[ةكي]/;

/** The first letter in the text, or null when it holds none (digits, symbols, emoji). */
export function firstLetter(text: string): string | null {
  return LETTER.exec(text)?.[0] ?? null;
}

/** The direction a letter reads in. */
export function letterDirection(letter: string): TextDirection {
  return RTL_LETTER.test(letter) ? 'rtl' : 'ltr';
}

/** The direction of the text's first letter, or null when it has none. */
export function textDirection(text: string): TextDirection | null {
  const letter = firstLetter(text);
  return letter ? letterDirection(letter) : null;
}

/** True when the text holds a letter or digit that only Persian-family writing uses. */
export function writesPersian(text: string): boolean {
  return PERSIAN_MARK.test(text);
}

/**
 * The digits a numbered list counts in: Persian for an Arabic-script list
 * that writes Persian, else null (Arabic and Hebrew keep 1, 2, 3). The list's
 * own letters decide first; shared ones go by the note. The arguments are
 * functions so the text is read only for Arabic script.
 */
export function listNumerals(
  letter: string | null,
  listText: () => string,
  notePersian: () => boolean,
): 'persian' | null {
  if (!letter || !ARABIC_LETTER.test(letter)) return null;
  const text = listText();
  if (PERSIAN_MARK.test(text)) return 'persian';
  if (ARABIC_MARK.test(text)) return null;
  return notePersian() ? 'persian' : null;
}
