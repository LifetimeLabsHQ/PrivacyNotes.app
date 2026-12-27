const MAX_COLSPAN = 64;
const MAX_ROWSPAN = 200;
export const MAX_CELLS = 20_000;

export function normalizeSpan(cell: HTMLElement, key: 'colspan' | 'rowspan'): number {
  const raw = cell.getAttribute(key);
  if (raw === null) return 1;
  const limit = key === 'colspan' ? MAX_COLSPAN : MAX_ROWSPAN;
  const value = /^\d+$/.test(raw.trim()) ? Math.min(limit, Number(raw)) || 1 : 1;
  // TipTap also reads the original attribute after the global parse rule.
  if (raw !== String(value)) cell.setAttribute(key, String(value));
  return value;
}

/** Width includes the cells still occupying this row from earlier merges. */
export function gridBudget(height: number) {
  const ends = new Map<number, number>();
  let carried = 0;
  let width = 0;
  return {
    start(row: number) {
      carried -= ends.get(row) ?? 0;
      width = carried;
    },
    fits(row: number, cols: number, rows: number) {
      width += cols;
      if (rows > 1) {
        carried += cols;
        ends.set(row + rows, (ends.get(row + rows) ?? 0) + cols);
      }
      return width * height <= MAX_CELLS;
    },
  };
}

/** Normalize before the schema reads attributes and TableMap allocates its grid. */
export function normalizeSpans(table: HTMLTableElement): boolean {
  const rows = Array.from(table.rows);
  const budget = gridBudget(rows.length);
  let fits = true;
  rows.forEach((row, r) => {
    budget.start(r);
    for (const cell of Array.from(row.cells)) {
      const cols = normalizeSpan(cell, 'colspan');
      const height = normalizeSpan(cell, 'rowspan');
      if (!budget.fits(r, cols, height)) fits = false;
    }
  });
  if (fits) return true;
  for (const row of rows) {
    for (const cell of Array.from(row.cells)) {
      cell.removeAttribute('colspan');
      cell.removeAttribute('rowspan');
    }
  }
  return rows.every((row) => row.cells.length * rows.length <= MAX_CELLS);
}
