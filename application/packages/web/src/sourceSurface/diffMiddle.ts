/**
 * Changed middle of two texts: replaces `a`'s [from, to) with `insert`, or null
 * when equal. Prefix and suffix never overlap and never split a UTF-16 surrogate
 * pair, so mapping carets through an outside edit stays safe on emoji.
 */
export function diffMiddle(a: string, b: string): { from: number; to: number; insert: string } | null {
  if (a === b) return null;
  const short = Math.min(a.length, b.length);
  let start = 0;
  while (start < short && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  if (start > 0 && isHigh(a.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < short - start && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
  if (end > 0 && isLow(a.charCodeAt(a.length - end))) end--;
  return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
