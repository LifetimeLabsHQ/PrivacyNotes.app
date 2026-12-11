// Shared word segmentation for scripts without spaces between words (Japanese,
// Chinese, Thai), used by search.ts and wordCountUtils.ts so both agree on a
// "word". Without Intl.Segmenter (ICU, in every browser we ship to) it falls
// back to per-character CJK handling: over-matches, never under-matches.
// Korean is not CJK here: it delimits words with spaces, so whitespace works.

// Han (unified + ext A + compatibility ideographs), Hiragana, Katakana,
// halfwidth Katakana, and the Thai block (Thai spaces clauses, never words, so
// ICU segments it by dictionary). Not Hangul, and not the fullwidth
// Latin/punctuation block.
const CJK_SOURCE = '\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u3040-\\u309f\\u30a0-\\u30ff\\uff66-\\uff9f\\u0e00-\\u0e7f';
const CJK_TEST = new RegExp(`[${CJK_SOURCE}]`);
const CJK_SPLIT = new RegExp(`([${CJK_SOURCE}])`, 'g');

/** True when the string contains Han, Kana or Thai, i.e. text the space-based
 *  tokenizer and word counter get wrong. */
export function hasCJK(s: string): boolean {
  return CJK_TEST.test(s);
}

const wordSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null;

/**
 * Word-like segments of a string that contains CJK or Thai. Latin runs
 * segment into their own words, CJK and Thai runs into ICU word units. The
 * segmenter is locale-independent: a note's script is independent of the UI
 * language, so search and word count segment the same way in every UI language.
 */
export function segmentWords(s: string): string[] {
  if (wordSegmenter) {
    const out: string[] = [];
    for (const seg of wordSegmenter.segment(s)) {
      if (seg.isWordLike) out.push(seg.segment);
    }
    return out;
  }
  // Fallback (no Intl.Segmenter): isolate each Han, Kana or Thai character as
  // its own token and whitespace-split the rest.
  return s.replace(CJK_SPLIT, ' $1 ').split(/\s+/).filter(Boolean);
}
