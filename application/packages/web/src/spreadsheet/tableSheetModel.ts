/**
 * Pure spreadsheet model, mutations, TSV paste, staged size warnings, and
 * lossless TipTap table conversion for full-screen Sheet mode.
 */

import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model';
import { TableMap } from '@tiptap/pm/tables';
import {
  carryRowFormulas,
  cellNumber,
  columnLetters,
  evaluateTable,
  formatFormulaValue,
  isFormulaText,
  rewriteFormulaForEdit,
  type FormulaResult,
  type TableStructureEdit,
} from '../tableFormula';
import { fitsTableGrid, formulaCellText, tableCells } from '../tableCells';
import { tableFillMarker, type TableFills } from '../tableDelimiterRow';

interface SheetCell {
  text: string;
  fill: string | null;
  /** Original ProseMirror cell kept intact until the user edits this cell's text. */
  preservedNode?: ProseMirrorNode | null;
}

export interface SheetModel {
  rows: SheetCell[][];
  hasHeader: boolean;
}

type SheetWarningStage = 'soft' | 'high' | 'limit';

export interface SheetSizeWarning {
  stage: SheetWarningStage;
  tone: 'info' | 'warning' | 'danger';
  rows: number;
  sharePct: number;
}

/** Matches WordCount's BIG_TABLE_ROWS for stage 1 and NOTE_MAX_STORED_BYTES for sync ceiling. */
export const SHEET_WARN_ROWS_SOFT = 200;
export const SHEET_WARN_ROWS_HIGH = 600;
const SHEET_SYNC_LIMIT_BYTES = 1_048_576;
const SHEET_SYNC_WARN_FRACTION = 0.7;
export const SHEET_MAX_COLS = 64;
export const SHEET_MAX_ROWS = 2000;

function isPlainTextCell(cell: ProseMirrorNode): boolean {
  if ((cell.attrs.colspan ?? 1) > 1 || (cell.attrs.rowspan ?? 1) > 1) return false;
  if (cell.childCount === 0) return true;
  if (cell.childCount !== 1) return false;
  const p = cell.firstChild;
  if (!p || p.type.name !== 'paragraph') return false;
  if (p.childCount === 0) return true;
  if (p.childCount !== 1) return false;
  const child = p.firstChild;
  return Boolean(child?.isText && child.marks.length === 0);
}

/** Read a ProseMirror table node into a SheetModel while preserving rich cells. */
export function readTableToSheet(table: ProseMirrorNode): SheetModel {
  if (!fitsTableGrid(table)) {
    return { rows: [[{ text: '', fill: null }]], hasHeader: true };
  }
  const map = TableMap.get(table);
  const byPos = tableCells(table);
  const seen = new Set<number>();
  let hasHeader = false;
  const rows: SheetCell[][] = [];

  for (let r = 0; r < map.height; r++) {
    const row: SheetCell[] = [];
    for (let c = 0; c < map.width; c++) {
      const pos = map.map[r * map.width + c];
      const cell = pos === undefined ? null : byPos.get(pos);
      if (pos === undefined || !cell) {
        row.push({ text: '', fill: null });
        continue;
      }
      if (r === 0 && cell.type.name === 'tableHeader') hasHeader = true;
      const duplicateSpan = seen.has(pos);
      seen.add(pos);
      const fill = typeof cell.attrs.fill === 'string' && cell.attrs.fill ? cell.attrs.fill : null;
      if (duplicateSpan) {
        row.push({ text: '', fill });
        continue;
      }
      const text = formulaCellText(cell);
      row.push({
        text,
        fill,
        preservedNode: isPlainTextCell(cell) ? null : cell,
      });
    }
    rows.push(row);
  }
  if (rows.length === 0) rows.push([{ text: '', fill: null }]);
  return { rows, hasHeader };
}

/** Extract plain string 2D grid from a SheetModel for formula evaluation or export. */
export function sheetToGrid(sheet: SheetModel): string[][] {
  return sheet.rows.map((r) => r.map((c) => c.text));
}

/** Extract TableFills record for spreadsheet export. */
export function sheetToFills(sheet: SheetModel): TableFills | null {
  const fills: TableFills = {};
  let any = false;
  sheet.rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (cell.fill) {
        fills[`r${r}c${c}`] = cell.fill;
        any = true;
      }
    });
  });
  return any ? fills : null;
}

/** Convert a SheetModel back into a ProseMirror table node, preserving untouched rich cells. */
export function buildTableFromSheet(
  schema: Schema,
  sheet: SheetModel,
  prevTable?: ProseMirrorNode | null,
): ProseMirrorNode {
  const tableType = schema.nodes['table']!;
  const rowType = schema.nodes['tableRow']!;
  const headerType = schema.nodes['tableHeader']!;
  const cellType = schema.nodes['tableCell']!;
  const paraType = schema.nodes['paragraph']!;

  const colCount = Math.max(1, sheet.rows.reduce((m, r) => Math.max(m, r.length), 0));
  const prevFirstRow = prevTable?.firstChild;
  const keepColWidths = prevFirstRow && prevFirstRow.childCount === colCount;
  const colWidths: (number[] | null)[] = Array.from({ length: colCount }, (_, c) => {
    if (!keepColWidths || !prevFirstRow) return null;
    const prevCell = prevFirstRow.child(c);
    return Array.isArray(prevCell.attrs.colwidth) ? (prevCell.attrs.colwidth as number[]) : null;
  });

  const pmRows: ProseMirrorNode[] = sheet.rows.map((row, r) => {
    const useHeader = sheet.hasHeader && r === 0;
    const targetType = useHeader ? headerType : cellType;
    const pmCells: ProseMirrorNode[] = [];
    for (let c = 0; c < colCount; c++) {
      const cell = row[c] ?? { text: '', fill: null };
      const colwidth = colWidths[c] ?? null;
      if (cell.preservedNode && cell.preservedNode.type === targetType) {
        const attrs = { ...cell.preservedNode.attrs, fill: cell.fill ?? null, colwidth };
        pmCells.push(targetType.create(attrs, cell.preservedNode.content));
        continue;
      }
      const lines = cell.text.split('\n');
      const content = lines.map((line) =>
        line.length > 0 ? paraType.create(null, schema.text(line)) : paraType.create(),
      );
      pmCells.push(targetType.create({ fill: cell.fill ?? null, colwidth }, content));
    }
    return rowType.create(null, pmCells);
  });

  const tableAttrs = prevTable ? { ...prevTable.attrs } : {};
  return tableType.create(tableAttrs, pmRows);
}

function rewriteAllFormulas(rows: SheetCell[][], edit: TableStructureEdit): SheetCell[][] {
  return rows.map((row) =>
    row.map((cell) => {
      if (!isFormulaText(cell.text)) return cell;
      const rewritten = rewriteFormulaForEdit(cell.text, edit);
      return rewritten === cell.text ? cell : { ...cell, text: rewritten, preservedNode: null };
    }),
  );
}

export function setSheetCellText(sheet: SheetModel, row: number, col: number, text: string): SheetModel {
  if (row < 0 || row >= sheet.rows.length || col < 0 || col >= (sheet.rows[row]?.length ?? 0)) return sheet;
  const cur = sheet.rows[row]![col]!;
  if (cur.text === text) return sheet;
  const rows = sheet.rows.map((r, ri) =>
    ri !== row ? r : r.map((c, ci) => (ci !== col ? c : { ...c, text, preservedNode: null })),
  );
  return { ...sheet, rows };
}

export function setSheetCellFill(sheet: SheetModel, row: number, col: number, fill: string | null): SheetModel {
  if (row < 0 || row >= sheet.rows.length || col < 0 || col >= (sheet.rows[row]?.length ?? 0)) return sheet;
  const cur = sheet.rows[row]![col]!;
  if (cur.fill === fill) return sheet;
  const rows = sheet.rows.map((r, ri) =>
    ri !== row ? r : r.map((c, ci) => (ci !== col ? c : { ...c, fill })),
  );
  return { ...sheet, rows };
}

export function insertSheetRow(sheet: SheetModel, atRow: number, carryFromAbove = false): SheetModel {
  if (sheet.rows.length >= SHEET_MAX_ROWS) return sheet;
  const colCount = sheet.rows[0]?.length ?? 1;
  const clamped = Math.max(0, Math.min(sheet.rows.length, atRow));
  const rewritten = rewriteAllFormulas(sheet.rows, { kind: 'insertRow', at: clamped });

  let carried: (string | null)[] | null = null;
  if (carryFromAbove && clamped > (sheet.hasHeader ? 1 : 0)) {
    const sourceRow = rewritten[clamped - 1]!.map((c) => c.text);
    carried = carryRowFormulas(sourceRow, clamped - 1, clamped);
  }

  const newRow: SheetCell[] = Array.from({ length: colCount }, (_, c) => ({
    text: carried?.[c] ?? '',
    fill: null,
  }));
  const rows = [...rewritten.slice(0, clamped), newRow, ...rewritten.slice(clamped)];
  return { ...sheet, rows };
}

export function deleteSheetRow(sheet: SheetModel, atRow: number): SheetModel {
  const minRows = sheet.hasHeader ? 2 : 1;
  if (sheet.rows.length <= minRows) return sheet;
  if (atRow < 0 || atRow >= sheet.rows.length) return sheet;
  if (sheet.hasHeader && atRow === 0) return sheet;
  const without = [...sheet.rows.slice(0, atRow), ...sheet.rows.slice(atRow + 1)];
  const rows = rewriteAllFormulas(without, { kind: 'deleteRow', at: atRow, count: 1 });
  return { ...sheet, rows };
}

export function insertSheetCol(sheet: SheetModel, atCol: number): SheetModel {
  const colCount = sheet.rows[0]?.length ?? 1;
  if (colCount >= SHEET_MAX_COLS) return sheet;
  const clamped = Math.max(0, Math.min(colCount, atCol));
  const rewritten = rewriteAllFormulas(sheet.rows, { kind: 'insertCol', at: clamped });
  const rows = rewritten.map((row) => [
    ...row.slice(0, clamped),
    { text: '', fill: null },
    ...row.slice(clamped),
  ]);
  return { ...sheet, rows };
}

export function deleteSheetCol(sheet: SheetModel, atCol: number): SheetModel {
  const colCount = sheet.rows[0]?.length ?? 1;
  if (colCount <= 1 || atCol < 0 || atCol >= colCount) return sheet;
  const without = sheet.rows.map((row) => [...row.slice(0, atCol), ...row.slice(atCol + 1)]);
  const rows = rewriteAllFormulas(without, { kind: 'deleteCol', at: atCol, count: 1 });
  return { ...sheet, rows };
}

/** Sort body rows by column (numeric-first, then locale text). Header row stays pinned. */
export function sortSheetByCol(sheet: SheetModel, col: number, dir: 'asc' | 'desc', locale = 'en'): SheetModel {
  const startRow = sheet.hasHeader ? 1 : 0;
  if (sheet.rows.length - startRow <= 1) return sheet;
  const grid = sheetToGrid(sheet);
  const evaluated = evaluateTable(grid);

  const indexed = sheet.rows.slice(startRow).map((row, idx) => {
    const r = startRow + idx;
    const raw = row[col]?.text ?? '';
    const res = evaluated[r]?.[col];
    const num = res && 'value' in res ? res.value : cellNumber(raw);
    return { row, raw: raw.trim(), num };
  });

  const factor = dir === 'asc' ? 1 : -1;
  indexed.sort((a, b) => {
    const aEmpty = a.raw === '';
    const bEmpty = b.raw === '';
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    if (a.num !== null && b.num !== null) return (a.num - b.num) * factor;
    if (a.num !== null) return -1;
    if (b.num !== null) return 1;
    return a.raw.localeCompare(b.raw, locale, { numeric: true, sensitivity: 'base' }) * factor;
  });

  const rows = [...sheet.rows.slice(0, startRow), ...indexed.map((x) => x.row)];
  return { ...sheet, rows };
}

/** Parse clipboard TSV (from Excel, Sheets, Numbers, or another table) into a 2D array. */
function parseTsvClipboard(tsv: string): string[][] {
  const normalized = tsv.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (!trimmed) return [];
  return trimmed.split('\n').map((line) => line.split('\t'));
}

/** Paste a 2D string grid starting at (startRow, startCol), auto-expanding rows/cols safely. */
export function pasteTsvIntoSheet(sheet: SheetModel, startRow: number, startCol: number, tsv: string): SheetModel {
  const parsed = parseTsvClipboard(tsv);
  if (parsed.length === 0) return sheet;

  const pasteCols = parsed.reduce((m, r) => Math.max(m, r.length), 0);
  const targetRows = Math.min(SHEET_MAX_ROWS, Math.max(sheet.rows.length, startRow + parsed.length));
  const targetCols = Math.min(SHEET_MAX_COLS, Math.max(sheet.rows[0]?.length ?? 1, startCol + pasteCols));

  const rows: SheetCell[][] = Array.from({ length: targetRows }, (_, r) => {
    const existing = sheet.rows[r];
    return Array.from({ length: targetCols }, (_, c) => existing?.[c] ?? { text: '', fill: null });
  });

  for (let r = 0; r < parsed.length && startRow + r < targetRows; r++) {
    const srcRow = parsed[r]!;
    for (let c = 0; c < srcRow.length && startCol + c < targetCols; c++) {
      rows[startRow + r]![startCol + c] = {
        ...rows[startRow + r]![startCol + c]!,
        text: srcRow[c]!,
        preservedNode: null,
      };
    }
  }
  return { ...sheet, rows };
}

/** Estimate encrypted stored bytes of this table alone for staged size warnings. */
function estimateSheetStoredBytes(sheet: SheetModel): number {
  let mdBytes = 0;
  const enc = new TextEncoder();
  const colCount = sheet.rows[0]?.length ?? 1;
  // Delimiter row (~6 bytes per col)
  mdBytes += colCount * 6 + 4;
  for (const row of sheet.rows) {
    let lineLen = 2;
    for (const cell of row) {
      lineLen += enc.encode(cell.text).length + 3;
    }
    mdBytes += lineLen + 1;
  }
  const fillLine = tableFillMarker(sheet.rows.map((r) => r.map((c) => c.fill)));
  if (fillLine) mdBytes += fillLine.length + 1;
  // AEAD overhead + 4/3 base64 inflation, matching WordCount.tsx.
  return Math.ceil(((mdBytes + 28) * 4) / 3);
}

/**
 * Staged size/performance warning for Sheet mode:
 * - soft: 200+ rows (matches WordCount's large-table threshold)
 * - high: 600+ rows or >= 70% of the 1 MB sync limit
 * - limit: over the 1 MB sync limit
 */
export function sheetSizeWarning(sheet: SheetModel): SheetSizeWarning | null {
  const rows = sheet.rows.length;
  const estBytes = estimateSheetStoredBytes(sheet);
  const sharePct = Math.min(100, Math.floor((estBytes / SHEET_SYNC_LIMIT_BYTES) * 100));

  if (estBytes > SHEET_SYNC_LIMIT_BYTES) {
    return { stage: 'limit', tone: 'danger', rows, sharePct: 100 };
  }
  if (estBytes >= SHEET_SYNC_LIMIT_BYTES * SHEET_SYNC_WARN_FRACTION || rows >= SHEET_WARN_ROWS_HIGH) {
    return { stage: 'high', tone: 'warning', rows, sharePct: Math.min(99, sharePct) };
  }
  if (rows >= SHEET_WARN_ROWS_SOFT) {
    return { stage: 'soft', tone: 'info', rows, sharePct };
  }
  return null;
}

/** Format one cell's display text given evaluated formula results. */
export function displayCellValue(
  raw: string,
  result: FormulaResult | null | undefined,
  locale: string,
): { text: string; isFormula: boolean; isNumeric: boolean; isError: boolean } {
  if (isFormulaText(raw)) {
    if (result && 'value' in result) {
      return {
        text: formatFormulaValue(result.value, locale, result.currency),
        isFormula: true,
        isNumeric: true,
        isError: false,
      };
    }
    return { text: raw, isFormula: true, isNumeric: false, isError: Boolean(result && 'error' in result) };
  }
  return { text: raw, isFormula: false, isNumeric: cellNumber(raw) !== null, isError: false };
}

/** Format A1-style address like "B4" for the formula bar. */
export function cellAddressLabel(row: number, col: number): string {
  return `${columnLetters(col)}${row + 1}`;
}
