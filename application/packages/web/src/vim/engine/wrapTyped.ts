import type { VimOptions } from './types';
import { lineIndentCols, makeIndent } from './formatters';
import { charDisplayWidth, charEndAt, displayColOf, isBlankChar } from './unicode';

/** Characters vim types in one go when a command types them. */
export const TOGETHER = /^[ -/1-\]_-~]$/;

export interface LineBreak { from: number; to: number; insert: string }

/** The blanks between the words of `line`, each with the display column it begins at. */
function gaps(line: string, tabstop: number): { from: number; to: number; col: number }[] {
  const found: { from: number; to: number; col: number }[] = [];
  let col = 0;
  for (let at = 0; at < line.length; ) {
    const end = charEndAt(line, at);
    if (!isBlankChar(line[at]!)) col += charDisplayWidth(line.slice(at, end), col, tabstop);
    else {
      const last = found.at(-1);
      if (last?.to === at) last.to = end;
      else found.push({ from: at, to: end, col });
      col += charDisplayWidth(line[at]!, col, tabstop);
    }
    at = end;
  }
  return found[0]?.from === 0 ? found.slice(1) : found;
}

/** The blanks at which a line breaks: the last that fit, or else the first there are. Vim looks no further than eight times the width. */
export function gapFor(line: string, textwidth: number, tabstop: number): { from: number; to: number } | undefined {
  const places = gaps(line, tabstop).filter((p) => p.from < 8 * textwidth);
  return places.filter((p) => p.col <= textwidth).at(-1) ?? places[0];
}

/**
 * The breaks that 'textwidth' puts in as `typed` comes behind `before` on a line, each place counted
 * from the start of `before`. A character past the width breaks its line (vim's `internal_format`). `last` is where the last of the
 * runs begins that vim types in one go, up to the width, when a command types them. `closes` when a break came right before a
 * character, where 'autoindent' takes the blanks behind the caret too.
 */
export function breaksFor(before: string, typed: string, options: VimOptions): { breaks: LineBreak[]; last: number; closes: boolean } {
  const { textwidth, tabstop, autoindent } = options;
  const text = before + typed;
  const breaks: LineBreak[] = [];
  let line = before;
  let col = displayColOf(line, line.length, tabstop);
  // A line without a place to break has none until a blank is typed.
  let solid = false;
  let last = before.length;
  let goesOn = false;
  let closes = false;
  for (let at = before.length; at < text.length; ) {
    const end = charEndAt(text, at);
    const char = text.slice(at, end);
    if (!goesOn || col >= textwidth || !TOGETHER.test(char)) last = at;
    goesOn = TOGETHER.test(char);
    if (char === '\n') [line, col, solid] = ['', 0, false];
    else {
      if (isBlankChar(char)) solid = false;
      else {
        while (!solid && col + charDisplayWidth(char, col, tabstop) > textwidth) {
          const place = gapFor(line, textwidth, tabstop);
          if (!place) {
            solid = true;
            break;
          }
          const indent = autoindent ? makeIndent(lineIndentCols(line, tabstop), options) : '';
          breaks.push({ from: at - line.length + place.from, to: at - line.length + place.to, insert: `\n${indent}` });
          closes ||= autoindent && place.to === line.length;
          line = indent + line.slice(place.to);
          col = displayColOf(line, line.length, tabstop);
        }
      }
      col += charDisplayWidth(char, col, tabstop);
      line += char;
    }
    at = end;
  }
  return { breaks, last, closes };
}
