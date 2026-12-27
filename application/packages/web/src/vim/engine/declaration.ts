import { bracketAround } from './pairs';
import type { PatternContext } from './patterns';
import { allMatches } from './search';

/** A list item or a quote: what the option 'comments' has for Markdown. */
const LEADER = /^\s*(?:>|[*+-][ \t])/;

/** Whether column `col` stands outside quotes and comments. */
function inCode(text: string, col: number): boolean {
  let quote = '';
  let inComment = false;
  for (let i = 0; i < col; i++) {
    const ch = text[i]!;
    const last = text[i - 1];
    if (quote) {
      if (ch === quote && last !== '\\') quote = '';
    } else if (inComment) inComment = !(last === '*' && ch === '/');
    else if (ch === '"' || ch === "'") quote = ch;
    else if (last === '/' && ch === '*') inComment = true;
    else if (last === '/' && ch === '/') return false;
  }
  return quote === '' && !inComment;
}

/**
 * Where `gd` and `gD` go: the first use of what `pattern` finds on a line above the caret's, outside
 * comments and quotes. `local` looks from the paragraph the caret's function begins in, else from the
 * top; a use before the function itself counts only when there is none in it. With `sameBlock` one in
 * a block that ended before the caret does not count.
 */
export function findDeclaration(context: PatternContext, pattern: string, { local, sameBlock }: { local: boolean; sameBlock: boolean }): number | null {
  const { doc, caret } = context;
  const caretLine = doc.lineAt(caret).number;
  let body = 1;
  let first = 1;
  if (local) {
    body = Math.max(1, caretLine - 1);
    while (body > 1 && !doc.line(body).text.startsWith('{')) body--;
    for (first = body; first > 1 && doc.line(first).text.trim() !== ''; ) first--;
  }

  let earlier: number | null = null;
  let from = doc.line(first).from;
  for (const match of allMatches(pattern, context)) {
    const line = doc.lineAt(match.from);
    if (line.number >= caretLine) break;
    if (match.from < from || LEADER.test(line.text)) continue;
    if (sameBlock) {
      const end = bracketAround(doc, match.from, '}', 1);
      if (end !== null && doc.lineAt(end).number < caretLine) {
        from = end + 1;
        continue;
      }
    }
    if (!inCode(line.text, match.from - line.from)) {
      if (earlier !== null) break;
      continue;
    }
    if (!local || line.number >= body) return earlier ?? match.from;
    earlier = match.from;
  }
  return earlier;
}
