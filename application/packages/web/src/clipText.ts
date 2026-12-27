const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;

export function graphemesOf(text: string): Iterable<{ segment: string; index: number }> {
  if (graphemes) return graphemes.segment(text);
  const out: { segment: string; index: number }[] = [];
  let index = 0;
  for (const segment of text) {
    out.push({ segment, index });
    index += segment.length;
  }
  return out;
}

/** Count user-perceived characters in a whitespace-normalized string. */
export function countGraphemes(text: string): number {
  if (!/[\u0100-\uffff]/.test(text)) return text.length;
  if (!graphemes) return Array.from(text).length;
  let count = 0;
  for (const _ of graphemes.segment(text)) count++;
  return count;
}

/**
 * The longest prefix of `s` within `max` UTF-16 units that ends on a
 * character boundary as a person sees one: an emoji, a flag or a family
 * sequence is kept whole or left out, never cut to a lone surrogate. The
 * cap itself stays in UTF-16 units, so nothing stored gets longer.
 */
export function clipGraphemes(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max <= 0) return '';
  if (graphemes) {
    const boundary = graphemes.segment(s).containing(max);
    return s.slice(0, boundary?.index ?? max);
  }
  // Without a segmenter (an older Firefox): at least keep a surrogate pair whole.
  const cut = s.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}
