import type { EditorState } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { FORMULA_NAMES, cellNumber, evaluateTable } from './tableFormula';
import { formulaCellText, fitsTableGrid, tableCells } from './tableCells';

/**
 * What the insert menu writes: picking SUM in an empty cell writes `=SUM(B2:B4)`
 * already filled in, guessed from the numbers it can see. The guess is the
 * feature; a menu that wrote `=SUM()` would be slower than typing.
 */

/** A function that takes a range reads the cells around the caret; the rest do not. */
const TAKES_A_RANGE = new Set(['SUM', 'PRODUCT', 'AVG', 'AVERAGE', 'MEDIAN', 'MIN', 'MAX', 'COUNT']);

/** A bare constant is written without brackets, the way a person would type it. */
const IS_CONSTANT = new Set(['PI', 'E', 'TAU', 'PHI']);

/** The menu rows, in the order they are offered. AVERAGE is hidden: it is AVG under another name. */
export const FORMULA_MENU: readonly string[] = FORMULA_NAMES.filter((name) => name !== 'AVERAGE');

/** Bijective base 26, the inverse of the parser's reader: 0 is A, 26 is AA. */
export function columnLetters(index: number): string {
  let letters = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

export type CellAddress = { row: number; col: number };

/** Every cell of a table as plain strings, the same shape the engine reads. */
function gridOf(table: ProseMirrorNode): string[][] {
  const map = TableMap.get(table);
  const byPos = tableCells(table);
  const grid: string[][] = [];
  for (let row = 0; row < map.height; row++) {
    const cells: string[] = [];
    for (let col = 0; col < map.width; col++) {
      const pos = map.map[row * map.width + col];
      const cell = pos === undefined ? null : byPos.get(pos);
      cells.push(cell ? formulaCellText(cell) : '');
    }
    grid.push(cells);
  }
  return grid;
}

/** Where the caret is, as a grid, or null when it is outside a table. */
export function caretCell(state: EditorState): { grid: string[][]; at: CellAddress } | null {
  const { $anchor } = state.selection;
  for (let depth = $anchor.depth; depth > 0; depth--) {
    if ($anchor.node(depth).type.name !== 'table') continue;
    const table = $anchor.node(depth);
    if (!fitsTableGrid(table)) return null;
    const map = TableMap.get(table);
    // The cell is two levels below the table: the row, then the cell.
    if ($anchor.depth < depth + 2) return null;
    const cellPos = $anchor.before(depth + 2) - ($anchor.before(depth) + 1);
    const index = map.map.indexOf(cellPos);
    if (index < 0) return null;
    return { grid: gridOf(table), at: { row: Math.floor(index / map.width), col: index % map.width } };
  }
  return null;
}

/**
 * The run of numbers the person most likely means: up the column first (a total
 * sits under its column far more often), else left along the row. The run stops
 * at the first non-number, which keeps a header or blank row out of it. Null
 * when nothing is numeric; the caller then writes empty brackets.
 */
export function guessRange(grid: readonly (readonly string[])[], at: CellAddress): string | null {
  // A cell holding a formula is a number as far as the guess is concerned.
  // Reading the raw text alone was wrong in the most ordinary table there is:
  // an invoice whose line totals are `=B2*C2`, where the subtotal below them
  // found no numbers at all and offered empty brackets.
  const computed = evaluateTable(grid);
  const numberAt = (row: number, col: number) => {
    const result = computed[row]?.[col];
    if (result) return 'value' in result;
    return cellNumber(grid[row]?.[col] ?? '') !== null;
  };

  let top = at.row;
  while (top > 0 && numberAt(top - 1, at.col)) top--;
  if (top < at.row) {
    return `${columnLetters(at.col)}${top + 1}:${columnLetters(at.col)}${at.row}`;
  }

  let left = at.col;
  while (left > 0 && numberAt(at.row, left - 1)) left--;
  if (left < at.col) {
    return `${columnLetters(left)}${at.row + 1}:${columnLetters(at.col - 1)}${at.row + 1}`;
  }

  return null;
}

/**
 * The text a menu choice writes, and where the caret lands: `caret` is an offset
 * from the start of the inserted text, inside the brackets when no range was guessed.
 */
export function formulaInsertion(name: string, grid: readonly (readonly string[])[] | null, at: CellAddress | null): { text: string; caret: number } {
  if (IS_CONSTANT.has(name)) return { text: `=${name}`, caret: name.length + 1 };

  const range = TAKES_A_RANGE.has(name) && grid && at ? guessRange(grid, at) : null;
  const text = `=${name}(${range ?? ''})`;
  // With a range filled in the caret goes to the end, because the formula is
  // finished. Without one it goes between the brackets.
  return { text, caret: range ? text.length : name.length + 2 };
}
