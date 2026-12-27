import { escapeMarkdownText } from '../markdownEscape';
import { evaluateTable } from '../tableFormula';
import { buildPipeTable, type ColAlign } from './officeCommon';
import { MAX_DENSE_CELLS, type SpreadsheetBudget } from './spreadsheetBudget';

/** Row threshold above which we add a gentle performance warning (no rows dropped). */
export const LARGE_SHEET_ROWS = 1_000;

export interface SheetCell {
  /** Cached display value (formatted text, date, currency, number, etc.). */
  display: string;
  /** Raw numeric value when the cell is a number (used if a formula references a percent cell). */
  numericRaw?: string;
  /** Raw formula without leading `=` (OOXML or OpenFormula). */
  formula?: string;
  /** True when the formula came from OpenFormula (.ods). */
  isOdsFormula?: boolean;
  /** Lowercase palette fill name (`CELL_FILLS`), if any. */
  fill?: string | null;
  /** Cell horizontal alignment, if explicitly styled. */
  align?: ColAlign;
}

export interface ParsedSheet {
  name: string;
  cells: Map<number, Map<number, SheetCell>>;
}

export interface Stats {
  book: SpreadsheetBudget;
  sheetCount: number;
  keptFormulas: number;
  formulaFallbacks: number;
  coloredSheets: number;
  largeSheets: number;
  skippedEmptySheets: number;
  skippedLegacyXls: number;
  skippedEncrypted: number;
  sparseCollapsed: number;
  /** Files a cap left part of, named in the import log. */
  leftOut: string[];
}

/* ------------------------------------------------------------------ */
/* A1 coordinates & formula helpers                                    */
/* ------------------------------------------------------------------ */

/** Parse A1 column letters (`A` -> 0, `Z` -> 25, `AA` -> 26). */
function colLettersToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

/** Format 0-based column index to letters (`0` -> `A`, `26` -> `AA`). */
function indexToColLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Parse an Excel cell ref like `C12` or `$C$12` into 0-based `{ row, col }`. */
export function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) return null;
  const row = Number.parseInt(m[2]!, 10) - 1;
  const col = colLettersToIndex(m[1]!);
  if (!Number.isSafeInteger(row) || row < 0 || col < 0) return null;
  return { row, col };
}

/** Shift relative A1 references inside an Excel shared formula by `(dRow, dCol)`. */
export function shiftSharedFormula(formula: string, dRow: number, dCol: number): string {
  if (dRow === 0 && dCol === 0) return formula;
  return formula.replace(
    /(?<![A-Za-z0-9_!.])(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/g,
    (match, colAbs: string, colStr: string, rowAbs: string, rowStr: string) => {
      const col = colLettersToIndex(colStr) + (colAbs ? 0 : dCol);
      const row = Number.parseInt(rowStr, 10) - 1 + (rowAbs ? 0 : dRow);
      if (col < 0 || row < 0) return match;
      return `${colAbs}${indexToColLetters(col)}${rowAbs}${row + 1}`;
    },
  );
}

/**
 * Normalize an OOXML or OpenFormula expression into `tableFormula.ts` syntax,
 * shifting every cell reference by `(-rowOffset, -colOffset)` when leading empty
 * rows/columns were trimmed. Returns null if the formula uses unsupported syntax
 * (cross-sheet refs, strings, comparisons, out-of-bounds shifted refs).
 */
function normalizeFormula(
  raw: string,
  isOds: boolean,
  rowOffset: number,
  colOffset: number,
): string | null {
  let expr = raw.trim();
  if (isOds) {
    // Strip OpenFormula / legacy Calc namespace prefixes (`of:=`, `oooc:=`, `msoxl:=`).
    expr = expr.replace(/^[A-Za-z0-9_]+:/, '').trim();
  }
  if (expr.startsWith('=')) expr = expr.slice(1).trim();
  if (!expr) return null;

  // Reject string literals, comparisons, array braces, and Excel cross-sheet refs.
  if (/["'!<>=&{}]/.test(expr)) return null;

  if (isOds) {
    // Convert ODS bracket refs `[.$A$1:.$B$5]` or `[.A1]` to plain A1 refs;
    // any non-empty sheet name before the dot (e.g. `[Sheet2.A1]`) is rejected.
    let crossSheet = false;
    expr = expr.replace(/\[([^\]]+)\]/g, (_m, inner: string) => {
      const parts = inner.split(':');
      if (parts.length > 2) {
        crossSheet = true;
        return '';
      }
      const mapped = parts.map((part) => {
        const dot = part.indexOf('.');
        if (dot < 0) {
          crossSheet = true;
          return '';
        }
        const sheetPart = part.slice(0, dot).trim();
        if (sheetPart !== '' && sheetPart !== '$') {
          crossSheet = true;
          return '';
        }
        return part.slice(dot + 1).trim();
      });
      return mapped.join(':');
    });
    if (crossSheet) return null;
    // OpenFormula uses `;` as the function argument separator.
    expr = expr.replace(/;/g, ',');
  }

  // Strip Excel future-function prefix (`_xlfn.`).
  expr = expr.replace(/\b_xlfn\./gi, '');

  // Map exact mathematical equivalents to `tableFormula.ts` names.
  expr = expr.replace(/\bLOG10\s*\(/gi, 'LOG(');
  expr = expr.replace(/\bLN\s*\(([^(),]+)\)/gi, 'LOG($1, E)');
  expr = expr.replace(/\bEXP\s*\(\s*1\s*\)/gi, 'E');
  expr = expr.replace(/\bCEILING\.MATH\s*\(([^(),]+)\)/gi, 'CEIL($1)');
  expr = expr.replace(/\bFLOOR\.MATH\s*\(([^(),]+)\)/gi, 'FLOOR($1)');
  expr = expr.replace(/\bCEILING\s*\(([^(),]+)\s*,\s*1\s*\)/gi, 'CEIL($1)');
  expr = expr.replace(/\bFLOOR\s*\(([^(),]+)\s*,\s*1\s*\)/gi, 'FLOOR($1)');

  // Strip `$` anchors and shift every A1 cell reference by (-rowOffset, -colOffset).
  let outOfBounds = false;
  expr = expr.replace(
    /(?<![A-Za-z0-9_])\$?([A-Za-z]{1,3})\$?(\d+)(?![A-Za-z0-9_(])/g,
    (_m, colStr: string, rowStr: string) => {
      const col = colLettersToIndex(colStr) - colOffset;
      const row = Number.parseInt(rowStr, 10) - 1 - rowOffset;
      if (col < 0 || row < 0) {
        outOfBounds = true;
        return '';
      }
      return `${indexToColLetters(col)}${row + 1}`;
    },
  );
  if (outOfBounds) return null;

  // Reject any remaining characters outside `tableFormula.ts`'s tokenizer alphabet.
  if (!/^[A-Za-z0-9\s.,:()+\-*/^]+$/.test(expr)) return null;
  return `=${expr}`;
}

/** Escape a formula string for a GFM pipe cell (matching `plainFormulaCell` in editorTables.ts). */
function serializeFormulaCell(formula: string): string {
  // Two or more `*` would parse as Markdown emphasis (`=A2*B2*2`), so escape `*` then.
  const first = formula.indexOf('*');
  if (first >= 0 && first !== formula.lastIndexOf('*')) {
    return formula.replace(/[\\*]/g, '\\$&');
  }
  return formula;
}

/** Escape a non-formula spreadsheet cell so it stays literal inside a GFM pipe table. */
function escapeSheetCell(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  // A lone currency sign must stay readable by the formula evaluator.
  let text = escapeMarkdownText(normalized);
  const dollar = normalized.indexOf('$');
  if (dollar >= 0 && dollar === normalized.lastIndexOf('$')) text = text.replace('\\$', '$');
  return text.replace(/\n/g, '<br>');
}

/* ------------------------------------------------------------------ */
/* Grid normalization, hybrid formula evaluation & Markdown output     */
/* ------------------------------------------------------------------ */

export function hasAnyContent(cells: ReadonlyMap<number, ReadonlyMap<number, SheetCell>>): boolean {
  for (const row of cells.values()) {
    for (const cell of row.values()) {
      if (cell.display.trim() || cell.formula) return true;
    }
  }
  return false;
}

/** Convert one sparse `ParsedSheet` into a Markdown pipe table and update stats. */
export function renderSheetToMarkdown(sheet: ParsedSheet, stats: Stats): string {
  // Determine populated bounds (ignoring fill-only cells so trailing styled empty cells don't explode the grid).
  let minRow = Infinity;
  let maxRow = -1;
  let minCol = Infinity;
  let maxCol = -1;
  let populatedCells = 0;

  for (const [r, row] of sheet.cells) {
    for (const [c, cell] of row) {
      if (!cell.display.trim() && !cell.formula) continue;
      if (r < minRow) minRow = r;
      if (r > maxRow) maxRow = r;
      if (c < minCol) minCol = c;
      if (c > maxCol) maxCol = c;
      populatedCells++;
    }
  }
  if (maxRow < 0 || maxCol < 0) return '';

  const spanRows = maxRow - minRow + 1;
  const spanCols = maxCol - minCol + 1;
  const isSparseBomb =
    spanRows * spanCols > MAX_DENSE_CELLS && populatedCells < spanRows * spanCols * 0.2;

  let rowIndexes: number[];
  let colIndexes: number[];
  let formulasAllowed = true;

  if (isSparseBomb) {
    // Collapse empty runs so a stray cell at row 1,000,000 does not create 1,000,000 blank rows.
    stats.sparseCollapsed++;
    formulasAllowed = false;
    const usedRows = [...sheet.cells.keys()]
      .filter((r) => r >= minRow && r <= maxRow)
      .sort((a, b) => a - b);
    const usedColSet = new Set<number>();
    for (const r of usedRows) {
      const row = sheet.cells.get(r)!;
      for (const [c, cell] of row) {
        if (c >= minCol && c <= maxCol && (cell.display.trim() || cell.formula)) usedColSet.add(c);
      }
    }
    rowIndexes = usedRows;
    colIndexes = [...usedColSet].sort((a, b) => a - b);
  } else {
    rowIndexes = [];
    for (let r = minRow; r <= maxRow; r++) rowIndexes.push(r);
    colIndexes = [];
    for (let c = minCol; c <= maxCol; c++) colIndexes.push(c);
  }

  const rowCount = rowIndexes.length;
  const colCount = colIndexes.length;
  stats.book.grid(rowCount * colCount);
  if (rowCount > LARGE_SHEET_ROWS) stats.largeSheets++;

  // Build dense cell objects, candidate text grid (for `evaluateTable`), fills, and column alignment votes.
  const dense: (SheetCell | null)[][] = [];
  const evalGrid: string[][] = [];
  const activeFormula: boolean[][] = [];
  const fills: (string | null)[][] = [];
  const alignCounts = Array.from({ length: colCount }, () => ({ left: 0, center: 0, right: 0 }));

  for (let ri = 0; ri < rowCount; ri++) {
    const srcRow = sheet.cells.get(rowIndexes[ri]!);
    const dRow: (SheetCell | null)[] = [];
    const eRow: string[] = [];
    const fRow: boolean[] = [];
    const fillRow: (string | null)[] = [];

    for (let ci = 0; ci < colCount; ci++) {
      const cell = srcRow?.get(colIndexes[ci]!) ?? null;
      dRow.push(cell);
      fillRow.push(cell?.fill ?? null);

      if (cell?.align && ri > 0) {
        alignCounts[ci]![cell.align]++;
      }

      if (cell?.formula) {
        const normalized = formulasAllowed
          ? normalizeFormula(cell.formula, Boolean(cell.isOdsFormula), minRow, minCol)
          : null;
        if (normalized) {
          eRow.push(normalized);
          fRow.push(true);
        } else {
          // Unsupported formula syntax: fall back to cached display value immediately.
          stats.formulaFallbacks++;
          eRow.push(cell.display || `=${cell.formula}`);
          fRow.push(false);
        }
      } else {
        eRow.push(cell?.display ?? '');
        fRow.push(false);
      }
    }

    dense.push(dRow);
    evalGrid.push(eRow);
    activeFormula.push(fRow);
    fills.push(fillRow);
  }

  // Fixed-point formula check via `tableFormula.ts`: any formula that fails evaluation
  // or disagrees with the spreadsheet's cached numeric result (e.g. SUM/COUNT over
  // formatted cells like "25%" that tableFormula does not parse) falls back to its
  // cached display value, then re-checks so downstream sums stay live.
  let anyActiveFormula = activeFormula.some((row) => row.some(Boolean));
  if (anyActiveFormula) {
    for (let pass = 0; pass < 10; pass++) {
      const evaluated = evaluateTable(evalGrid, stats.book.visits);
      let demoted = false;
      for (let ri = 0; ri < rowCount; ri++) {
        for (let ci = 0; ci < colCount; ci++) {
          if (!activeFormula[ri]![ci]) continue;
          const res = evaluated[ri]?.[ci];
          const cell = dense[ri]![ci]!;
          let mismatch = false;
          if (res && !('error' in res) && cell.numericRaw !== undefined && !/\bRAND\s*\(/i.test(evalGrid[ri]![ci]!)) {
            const cached = Number(cell.numericRaw);
            if (Number.isFinite(cached)) {
              const tol = Math.max(1e-6, Math.abs(cached) * 1e-4);
              mismatch = Math.abs(res.value - cached) > tol;
            }
          }
          if (!res || 'error' in res || mismatch) {
            activeFormula[ri]![ci] = false;
            evalGrid[ri]![ci] = cell.display || `=${cell.formula ?? ''}`;
            stats.formulaFallbacks++;
            demoted = true;
          }
        }
      }
      if (!demoted) break;
    }
  }

  // Build final Markdown cell strings and count live formulas.
  const mdRows: string[][] = [];
  for (let ri = 0; ri < rowCount; ri++) {
    const outRow: string[] = [];
    for (let ci = 0; ci < colCount; ci++) {
      if (activeFormula[ri]![ci]) {
        stats.keptFormulas++;
        outRow.push(serializeFormulaCell(evalGrid[ri]![ci]!));
      } else {
        outRow.push(escapeSheetCell(evalGrid[ri]![ci]!));
      }
      stats.book.cell(outRow[ci]!);
    }
    mdRows.push(outRow);
  }

  // Majority alignment per column (only apply center/right when styled data rows agree).
  const alignments: ColAlign[] = alignCounts.map((counts) => {
    const total = counts.left + counts.center + counts.right;
    if (total === 0) return null;
    if (counts.center / total >= 0.6) return 'center';
    if (counts.right / total >= 0.6) return 'right';
    return null;
  });

  const hasFills = fills.some((row) => row.some(Boolean));
  if (hasFills) stats.coloredSheets++;

  return stats.book.table(buildPipeTable(mdRows, {
    alignments,
    ...(hasFills ? { fills } : {}),
  }));
}
