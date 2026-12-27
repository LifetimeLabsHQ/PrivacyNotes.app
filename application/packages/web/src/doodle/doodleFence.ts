/**
 * The doodle block's fence, for code that must not load the
 * drawing code: the note previews, search and the word count. A doodle's
 * text is stroke data, never words.
 */

import { nextStop } from '../linkScan.ts';

/** The fence language of a doodle block (doodleFormat.ts). */
export const DOODLE_FENCE = 'doodle';

/** A block's height in board units when its fence line names none. */
export const BOARD_HEIGHT_DEFAULT = 400;

/** Whether a fence's text is a doodle the block can show: the full check of
 *  every field is the board's (doodleFormat.ts), loaded with the board. */
export function looksLikeDoodle(text: string): boolean {
  try {
    const raw = JSON.parse(text.trim()) as { v?: unknown; strokes?: unknown } | null;
    return !!raw && typeof raw === 'object' && raw.v === 1 && Array.isArray(raw.strokes);
  } catch {
    return false;
  }
}

/** The body with every doodle block's data taken out. */
export function withoutDoodleData(body: string): string {
  if (!body.includes('```doodle')) return body;
  // An unfinished opener must not rescan the rest of the note. Pair only
  // identical prefixes and fence widths, with a data line between them.
  const closes = new Map<string, RegExpExecArray[]>();
  for (const match of body.matchAll(/\n([ \t>]*`{3,})[ \t]*$/gm)) {
    const key = match[1]!;
    const list = closes.get(key);
    if (list) list.push(match);
    else closes.set(key, [match]);
  }
  if (!closes.size) return body;
  for (const list of closes.values()) list.reverse();
  const newline = nextStop(body, /\n/);
  const out: string[] = [];
  let from = 0;
  for (const open of body.matchAll(/^([ \t>]*`{3,})doodle\b/gm)) {
    if (open.index < from) continue;
    const list = closes.get(open[1]!);
    if (!list) continue;
    const lineEnd = newline(open.index);
    let close = list.pop();
    while (close && close.index <= lineEnd) close = list.pop();
    if (!close) continue;
    out.push(body.slice(from, open.index));
    from = close.index + close[0].length;
  }
  return from ? out.join('') + body.slice(from) : body;
}
