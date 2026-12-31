/**
 * Lightweight, boot-safe spreadsheet helpers: starting pipe table, untouched
 * draft check, fast table detection, and New > Spreadsheet auto-open handoff.
 * Heavy table extraction stays lazy inside export/spreadsheet.ts.
 */

import { isDelimiterRow, isTableMarker } from '../tableDelimiterRow';

export const SPREADSHEET_DEFAULT_COLS = 5;
export const SPREADSHEET_DEFAULT_ROWS = 10;

export const FENCE_RE = /^\s*(`{3,}|~{3,})/;

/**
 * Starting pipe table for New > Spreadsheet: empty header row plus empty body
 * rows so row 1 is ready for user labels while sheet mode paints A, B, C...
 */
export function spreadsheetEmptyBody(
  cols = SPREADSHEET_DEFAULT_COLS,
  rows = SPREADSHEET_DEFAULT_ROWS,
): string {
  const safeCols = Math.max(1, cols);
  const safeRows = Math.max(2, rows);
  const emptyRow = `| ${Array.from({ length: safeCols }, () => ' ').join(' | ')} |`;
  const delimRow = `| ${Array.from({ length: safeCols }, () => '---').join(' | ')} |`;
  const bodyRows = Array.from({ length: safeRows - 1 }, () => emptyRow);
  return [emptyRow, delimRow, ...bodyRows].join('\n');
}

function isTrailingPipeEscaped(s: string): boolean {
  let slashes = 0;
  for (let i = s.length - 2; i >= 0 && s[i] === '\\'; i--) slashes++;
  return slashes % 2 === 1;
}

/** Split one Markdown pipe-table row on unescaped `|` borders. */
export function splitPipeRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !isTrailingPipeEscaped(trimmed)) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/** True when `body` holds only an empty pipe table (an untouched Spreadsheet draft). */
export function isUntouchedSpreadsheetBody(body: string): boolean {
  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && l !== '&nbsp;' && !isTableMarker(l));
  if (lines.length < 2) return false;
  if (!isDelimiterRow(lines[1]!)) return false;
  for (let i = 0; i < lines.length; i++) {
    if (i === 1) continue;
    const line = lines[i]!;
    if (!line.includes('|')) return false;
    const cells = splitPipeRow(line);
    if (cells.length === 0) return false;
    if (cells.some((c) => c.replace(/&nbsp;/gi, '').trim() !== '')) return false;
  }
  return true;
}

/** Fast check for whether a note body holds at least one exportable table outside code fences. */
export function hasMarkdownTable(md: string): boolean {
  if (!md || (!md.includes('|') && !/<table\b/i.test(md))) return false;
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let fenceChar: string | null = null;
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      if (!fenceChar) {
        fenceChar = marker[0]!;
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*$/.test(line.slice(fence[0].length))) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    if (fenceChar) continue;
    if (i + 1 < lines.length && line.includes('|') && isDelimiterRow(lines[i + 1]!)) return true;
    if (/<table\b/i.test(line)) return true;
  }
  return false;
}
