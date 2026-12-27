import { gridBudget } from './tableGrid';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

/**
 * Cells by position, keyed by the numbers in `TableMap.map`; cached per table
 * node. Use it in cell loops instead of `table.nodeAt(pos)`, which walks the
 * rows each call and makes the loop quadratic.
 */
const cache = new WeakMap<ProseMirrorNode, Map<number, ProseMirrorNode>>();

export function tableCells(table: ProseMirrorNode): Map<number, ProseMirrorNode> {
  const hit = cache.get(table);
  if (hit) return hit;
  const cells = new Map<number, ProseMirrorNode>();
  // Positions as prosemirror-tables counts them: +1 steps into the row.
  table.forEach((row, rowOffset) => row.forEach((cell, cellOffset) => cells.set(rowOffset + 1 + cellOffset, cell)));
  cache.set(table, cells);
  return cells;
}

/** Keep hard breaks and paragraphs distinct so adjacent amounts never join. */
export function formulaCellText(cell: ProseMirrorNode): string {
  return cell.textBetween(0, cell.content.size, '\n', (node) => node.type.name === 'hardBreak' ? '\n' : '');
}

const fit = new WeakMap<ProseMirrorNode, boolean>();

export function fitsTableGrid(table: ProseMirrorNode): boolean {
  const known = fit.get(table);
  if (known !== undefined) return known;
  const budget = gridBudget(table.childCount);
  let ok = true;
  table.forEach((row, _offset, r) => {
    budget.start(r);
    row.forEach((cell) => {
      if (!budget.fits(r, cell.attrs['colspan'], cell.attrs['rowspan'])) ok = false;
    });
  });
  fit.set(table, ok);
  return ok;
}
