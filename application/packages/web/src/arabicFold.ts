// Arabic search normalization ("folding"): strips diacritics and unifies
// letter-shape variants so a query typed without tashkeel/alef distinctions
// still matches note text that carries them, as Lucene's ArabicNormalizer does.
// Kept out of search.ts so the script-handling modules stay small.

// Covers every character foldArabic touches. One test against this range is
// the fast path for the many terms (Latin, CJK) it leaves untouched.
const ARABIC_RANGE = /[؀-ۿ]/;

const TASHKEEL_OR_TATWEEL = /[ً-ْـ]/g;
const ALEF_VARIANTS = /[آأإٱ]/g;
const ARABIC_INDIC_DIGIT = /[٠-٩۰-۹]/g;

/**
 * Strips tashkeel and tatweel, unifies alef variants (أ إ آ ٱ -> ا), alef
 * maqsura (ى -> ي) and teh marbuta (ة -> ه), and maps both Arabic-Indic digit
 * blocks to ASCII 0-9. Terms with no Arabic-range characters pass unchanged.
 */
export function foldArabic(term: string): string {
  if (!ARABIC_RANGE.test(term)) return term;
  return term
    .replace(TASHKEEL_OR_TATWEEL, '')
    .replace(ALEF_VARIANTS, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(ARABIC_INDIC_DIGIT, (d) => {
      const code = d.codePointAt(0) as number;
      return String(code <= 0x0669 ? code - 0x0660 : code - 0x06f0);
    });
}

// The definite article as Arabic writes it, joined to its word: alone, or
// behind a one-letter conjunction or preposition (li- drops the article's
// alef). One per line, so the list does not reorder on screen.
const ARTICLES = [
  'وال', // wa-al
  'بال', // bi-al
  'كال', // ka-al
  'فال', // fa-al
  'لل', // li-l
  'ال', // al
];

/**
 * The word without its joined definite article, or null. "الأمان" is one token,
 * so a prefix search for "أمان" cannot reach it; the index stores this bare form
 * too. At least two letters must remain (Lucene light-stemmer rule): "الم" (pain)
 * stays whole. Takes a term already through foldArabic, which makes "أل" "ال".
 */
export function withoutArabicArticle(term: string): string | null {
  const first = term.charCodeAt(0);
  if (!(first >= 0x0600 && first <= 0x06ff)) return null;
  for (const article of ARTICLES) {
    if (term.length >= article.length + 2 && term.startsWith(article)) return term.slice(article.length);
  }
  return null;
}
