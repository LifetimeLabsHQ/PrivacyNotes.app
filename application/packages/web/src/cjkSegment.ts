// Search and word counts share dictionary boundaries for scripts without
// spaces between words. Korean uses spaces even when the text mixes in Hanja.

// Keep the fast path for space-delimited scripts. Include supplementary Han
// and Myanmar extensions, which a BMP block range misses.
const DICTIONARY_SCRIPT = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

export function hasCJK(s: string): boolean {
  return DICTIONARY_SCRIPT.test(s);
}

const wordSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null;

// Only switch tokenizers for runs that need it. An unrelated Han character
// elsewhere must not change the boundaries of "state-of-the-art" or "a.b".
export function segmentWords(s: string, splitOther?: (run: string) => string[]): string[] {
  const out: string[] = [];
  for (const run of s.split(/\s+/)) {
    if (!run) continue;
    if (!hasCJK(run)) {
      if (splitOther) {
        for (const word of splitOther(run)) if (word) out.push(word);
      } else out.push(run);
    } else if (wordSegmenter) {
      for (const seg of wordSegmenter.segment(run)) {
        if (seg.isWordLike) out.push(seg.segment);
      }
    } else {
      // Preserve the non-dictionary words even on engines without ICU.
      let word = '';
      for (const ch of run) {
        if (!hasCJK(ch)) {
          word += ch;
          continue;
        }
        if (word) out.push(word);
        word = '';
        out.push(ch);
      }
      if (word) out.push(word);
    }
  }
  return out;
}
