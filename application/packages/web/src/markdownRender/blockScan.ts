/**
 * Line scanners of the block pass that write no HTML themselves: table cell
 * borders, fenced code, display math.
 */
import { nextFence } from '../markdownFence';

/** A table row split on each `|` that no backslash escapes. A backslash
 *  escapes the character after it, so `\\|` is a literal backslash and then
 *  a real cell border. */
export function splitUnescapedPipes(row: string): string[] {
  const cells: string[] = [];
  let start = 0;
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\') { i++; continue; }
    if (row[i] === '|') {
      cells.push(row.slice(start, i));
      start = i + 1;
    }
  }
  cells.push(row.slice(start));
  return cells;
}

/**
 * Every fenced code block of `text`, as CommonMark and the editor's
 * markdown-it read one: a run of three or more backticks or tildes at the
 * start of a line (after a container's `> ` or indent, or a list marker),
 * closed by a run of the same character at least as long, alone on its
 * line. A fence left open runs to the end. A backtick fence's info has no
 * backtick. Each block is replaced by what `place` returns for it; the
 * prefix in front of the opening run stays (beta #216 item 1).
 */
export function replaceFences(text: string, place: (info: string, body: string, prefix: string) => string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  // One way to read each prefix character, so a long prefix costs its length.
  const container = /^(?:[ \t>]|(?:[-*+]|\d{1,9}[.)])[ \t](?:\[[ xX]\][ \t])?)*/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const prefix = container.exec(line)![0];
    const fence = nextFence(null, line.slice(prefix.length)).fence;
    if (!fence) {
      out.push(line);
      continue;
    }
    let end = i + 1;
    while (end < lines.length && nextFence(fence, lines[end]!.replace(/^[ \t>]*/, '')).fence) end++;
    const info = line.slice(prefix.length + fence.len);
    out.push(prefix + place(info, lines.slice(i + 1, end).join('\n'), prefix));
    i = end;
  }
  return out.join('\n');
}

/** The text before a trailing `$$[ \t]*` on `s`, or null when `s` does not end with one. */
function stripClosingDollars(s: string): string | null {
  let end = s.length;
  while (end > 0 && (s[end - 1] === ' ' || s[end - 1] === '\t')) end--;
  return end >= 2 && s[end - 1] === '$' && s[end - 2] === '$' ? s.slice(0, end - 2) : null;
}

/**
 * Every `$$...$$` display-math block in `text` (one-line or multi-line, with
 * optional trailing spaces or tabs on the closing line), matched in one linear
 * pass over the lines. When a `$$` opener finds no closing line anywhere below
 * it, no later `$$` line can close either, so the rest of the body is copied
 * once without backtracking.
 */
export function replaceDisplayMath(
  text: string,
  place: (whole: string, tex: string) => string | null,
): string {
  if (!text.includes('$$')) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.startsWith('$$')) {
      out.push(line);
      continue;
    }
    const singleTex = stripClosingDollars(line.slice(2));
    if (singleTex !== null) {
      out.push(place(line, singleTex) ?? line);
      continue;
    }
    let end = i + 1;
    let closeHead: string | null = null;
    while (end < lines.length) {
      closeHead = stripClosingDollars(lines[end]!);
      if (closeHead !== null) break;
      end++;
    }
    if (closeHead === null) {
      for (let k = i; k < lines.length; k++) out.push(lines[k]!);
      break;
    }
    const whole = lines.slice(i, end + 1).join('\n');
    const mid = end > i + 1 ? '\n' + lines.slice(i + 1, end).join('\n') : '';
    const tex = line.slice(2) + mid + '\n' + closeHead;
    const replaced = place(whole, tex);
    if (replaced !== null) {
      out.push(replaced);
    } else {
      for (let k = i; k <= end; k++) out.push(lines[k]!);
    }
    i = end;
  }
  return out.join('\n');
}
