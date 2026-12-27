import { utf8ByteLength } from '../vaultStorage';
import { ZIP_TEXT_ENTRY_LIMIT } from './zipEntry';

// Sparse workbooks and database views expand into dense pipe tables. Reserve
// their dimensions before iterating the grid, including every repeated view.
export class TableBudget {
  private cells = 500_000;
  private bytes = ZIP_TEXT_ENTRY_LIMIT;

  // A rejected view must leave its allowance for the next one.
  copy(): TableBudget {
    const copy = new TableBudget();
    copy.cells = this.cells;
    copy.bytes = this.bytes;
    return copy;
  }

  reserve(rows: number, columns: number): boolean {
    const cells = rows * columns;
    // Each cell adds " | ", each line adds "|\n", and one separator row follows the header.
    const bytes = rows * (columns * 3 + 2) + columns * 6 + 1;
    if (cells > this.cells || bytes > this.bytes) return false;
    this.cells -= cells;
    this.bytes -= bytes;
    return true;
  }

  text(value: string): boolean {
    this.bytes -= utf8ByteLength(value);
    return this.bytes >= 0;
  }
}
