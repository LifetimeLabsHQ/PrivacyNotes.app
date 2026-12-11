/** An open code fence: its character and how many of it opened the block. */
export type Fence = { char: string; len: number };

/** A line that opens or closes a top-level fence; group 1 is its run. */
export const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * The fence state after one line, and whether it is a fence line. CommonMark:
 * 3+ backticks or tildes open (no backtick in a backtick fence's info); only a
 * run of the same character, at least as long, with nothing after, closes.
 * `maxIndent` is 3 at the top level, any depth without list tracking.
 */
export function nextFence(open: Fence | null, line: string, maxIndent = 3): { fence: Fence | null; isFence: boolean } {
  const m = /^([ \t]*)(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m || m[1]!.length > maxIndent) return { fence: open, isFence: false };
  const char = m[2]![0]!;
  const len = m[2]!.length;
  if (open === null) {
    if (char === '`' && m[3]!.includes('`')) return { fence: null, isFence: false };
    return { fence: { char, len }, isFence: true };
  }
  if (char === open.char && len >= open.len && m[3]!.trim() === '') return { fence: null, isFence: true };
  return { fence: open, isFence: false };
}
