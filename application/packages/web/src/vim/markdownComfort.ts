import type { Text } from '@codemirror/state';
import { displayColOf, makeIndent } from './engine/index';

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const INDENT_FENCE_RE = /^(?: {4,}|\t+)(`{3,}|~{3,})/;
const ATX_HEADING_RE = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const TABLE_RE = /^ {0,3}\|.*\|[ \t]*$/;
const HR_RE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST_RE = /^([ \t]*(?:[-*+] (?:\[[ xX]\] )?|\d+[.)] ))(.*)$/;
const QUOTE_RE = /^([ \t]*(?:>[ \t]?)+)(.*)$/;

/** Returns `[char, len]` if `text` opens a CommonMark fenced code block
 *  (backtick fence info strings cannot contain backticks per CommonMark 4.5). */
function openFence(text: string, re: RegExp): [string, number] | null {
  const m = re.exec(text);
  if (!m) return null;
  const run = m[1]!;
  const ch = run[0]!;
  if (ch === '`' && text.slice(m[0].length).includes('`')) return null;
  return [ch, run.length];
}

/** Marks lines inside YAML frontmatter and fenced code blocks (top-level,
 *  blockquote-nested, or indented/list-nested, backtick or tilde 3+ chars). */
export function fencedLineMask(lines: readonly string[]): Uint8Array {
  const mask = new Uint8Array(lines.length);
  let start = 0;
  if (lines.length >= 2 && /^---[ \t]*$/.test(lines[0]!)) {
    for (let k = 1; k < lines.length; k++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[k]!)) {
        for (let j = 0; j <= k; j++) mask[j] = 1;
        start = k + 1;
        break;
      }
    }
  }
  let fenceChar = '';
  let fenceLen = 0;
  let fenceKind: 'top' | 'quote' | 'indent' = 'top';
  let quoteDepth = 0;
  const qDepth = (prefix: string) => (prefix.match(/>/g) ?? []).length;

  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!;
    if (!fenceChar) {
      if (!line.includes('```') && !line.includes('~~~')) continue;
      const top = openFence(line, FENCE_RE);
      if (top) {
        [fenceChar, fenceLen] = top;
        fenceKind = 'top';
        mask[i] = 1;
        continue;
      }
      const qm = QUOTE_RE.exec(line);
      if (qm) {
        const qf = openFence(qm[2]!, FENCE_RE);
        if (qf) {
          [fenceChar, fenceLen] = qf;
          fenceKind = 'quote';
          quoteDepth = qDepth(qm[1]!);
          mask[i] = 1;
          continue;
        }
      }
      const ind = openFence(line, INDENT_FENCE_RE);
      if (ind) {
        [fenceChar, fenceLen] = ind;
        fenceKind = 'indent';
        mask[i] = 1;
      }
    } else if (fenceKind === 'quote') {
      const qm = QUOTE_RE.exec(line);
      if (!qm || qDepth(qm[1]!) < quoteDepth) {
        fenceChar = '';
        fenceLen = 0;
        i--;
        continue;
      }
      mask[i] = 1;
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(qm[2]!)) {
        fenceChar = '';
        fenceLen = 0;
      }
    } else if (fenceKind === 'indent') {
      mask[i] = 1;
      const closeRe = new RegExp(`^[ \\t]*${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
    } else {
      mask[i] = 1;
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }
  return mask;
}

/** Where `]]` and the like stop: the Markdown ATX headings outside fenced code blocks. */
export function headingLines(doc: Text): ReadonlySet<number> | null {
  const lines = doc.toString().split('\n');
  const mask = fencedLineMask(lines);
  const found = new Set<number>();
  lines.forEach((text, i) => { if (!mask[i] && ATX_HEADING_RE.test(text)) found.add(i + 1); });
  return found.size > 0 ? found : null;
}

interface ReflowOptions { textwidth: number; tabstop?: number; joinspaces?: boolean; expandtab?: boolean }

/** `prefix` with its indent made anew as 'expandtab' and 'tabstop' have it. */
function indentAnew(prefix: string, { tabstop = 4, expandtab = true }: ReflowOptions): string {
  const old = /^[ \t]*/.exec(prefix)![0];
  return makeIndent(displayColOf(old, old.length, tabstop), { expandtab, tabstop }) + prefix.slice(old.length);
}

/** `next` behind `text`, with one blank between them, or two after a sentence with 'joinspaces'; none before a `)` or behind a tab. */
function joinText(text: string, next: string, joinspaces: boolean): string {
  const rest = next.trimStart();
  if (rest.startsWith(')') || text.endsWith('\t')) return text + rest;
  return `${text}${/\s$/.test(text) ? '' : ' '}${joinspaces && /[.!?]\s?$/.test(text) ? ' ' : ''}${rest}`;
}

/** Breaks `text` at the last blank that fits. What stands between two words of one line stays as it is. */
function wrapWords(text: string, firstPrefix: string, contPrefix: string, { textwidth, tabstop = 4 }: ReflowOptions): string[] {
  const parts = text.trimStart().match(/\S+|\s+/g);
  if (!parts) return [firstPrefix];
  const width = textwidth > 0 ? textwidth : 79;
  const out: string[] = [];
  let line = firstPrefix + parts[0]!;
  for (let i = 1; i < parts.length; i += 2) {
    const [gap, word] = [parts[i]!, parts[i + 1] ?? ''];
    const longer = line + gap + word;
    if (word === '' || displayColOf(longer, longer.length, tabstop) <= width) line = longer;
    else {
      out.push(line);
      line = contPrefix + word;
    }
  }
  out.push(line);
  return out;
}

/**
 * `gq`: reflows lines `[startLine, endLine]` (0-based) to `textwidth` (default 79)
 * while leaving frontmatter, fenced code blocks, Markdown tables, ATX headings,
 * and horizontal rules verbatim, and preserving list hanging indents and
 * blockquote prefixes.
 */
export function reflowMarkdownRange(
  allLines: readonly string[],
  startLine: number,
  endLine: number,
  options: ReflowOptions,
): string[] {
  const join = (parts: readonly string[]) => parts.reduce((text, next) => joinText(text, next, !!options.joinspaces));
  const mask = fencedLineMask(allLines);
  const out: string[] = [];
  let i = startLine;
  while (i <= endLine) {
    const line = allLines[i]!;
    if (
      mask[i]
      || line.trim() === ''
      || ATX_HEADING_RE.test(line)
      || TABLE_RE.test(line)
      || HR_RE.test(line)
    ) {
      out.push(line);
      i++;
      continue;
    }
    const qm = QUOTE_RE.exec(line);
    if (qm) {
      const inner = qm[2]!;
      if (
        inner.trim() === ''
        || ATX_HEADING_RE.test(inner)
        || TABLE_RE.test(inner)
        || HR_RE.test(inner)
        || LIST_RE.test(inner)
      ) {
        out.push(line);
        i++;
        continue;
      }
      const prefix = qm[1]!;
      const parts = [inner];
      let j = i + 1;
      while (j <= endLine && !mask[j]) {
        const nextQ = QUOTE_RE.exec(allLines[j]!);
        if (!nextQ || nextQ[1]!.trim() !== prefix.trim() || nextQ[2]!.trim() === '') break;
        if (ATX_HEADING_RE.test(nextQ[2]!) || TABLE_RE.test(nextQ[2]!) || HR_RE.test(nextQ[2]!) || LIST_RE.test(nextQ[2]!)) break;
        parts.push(nextQ[2]!);
        j++;
      }
      out.push(...wrapWords(join(parts), prefix, prefix, options));
      i = j;
      continue;
    }
    const lm = LIST_RE.exec(line);
    const prefix = indentAnew(lm?.[1] ?? /^[ \t]*/.exec(line)![0], options);
    const contPrefix = lm ? ' '.repeat(prefix.length) : prefix;
    const parts = [lm?.[2] ?? line];
    let j = i + 1;
    while (j <= endLine && !mask[j]) {
      const nl = allLines[j]!;
      if (
        nl.trim() === ''
        || ATX_HEADING_RE.test(nl)
        || TABLE_RE.test(nl)
        || HR_RE.test(nl)
        || LIST_RE.test(nl)
        || QUOTE_RE.test(nl)
      ) {
        break;
      }
      parts.push(nl);
      j++;
    }
    out.push(...wrapWords(join(parts), prefix, contPrefix, options));
    i = j;
  }
  return out;
}
