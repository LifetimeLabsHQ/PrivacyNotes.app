import i18n from '../i18n';
import { utf8ByteLength } from '../vaultStorage';
import { ImportBudgetError } from './zipEntry';

export const MAX_DENSE_CELLS = 500_000;
const OUTPUT_BYTES = 64 * 1024 * 1024;
const FORMULA_VISITS = 2_000_000;

export interface SheetLimits {
  cells?: number;
  bytes?: number;
  visits?: number;
}

/** Shared across the import. Sparse input and the rectangular table are two views of the same data. */
export class SpreadsheetBudget {
  private readonly maxCells: number;
  private fields = 0;
  private rendered = 0;
  private readonly remainingBytes: { expanded: number; output: number };
  private characters = 0;
  readonly visits: { remaining: number };
  unsupportedCells = 0;

  constructor({ cells = MAX_DENSE_CELLS, bytes = OUTPUT_BYTES, visits = FORMULA_VISITS }: SheetLimits) {
    this.visits = { remaining: visits };
    this.maxCells = cells;
    this.remainingBytes = { expanded: bytes, output: bytes };
  }

  private spend(phase: 'expanded' | 'output', bytes: number): void {
    this.remainingBytes[phase] -= bytes;
    if (this.remainingBytes[phase] < 0) throw new ImportBudgetError(i18n.t('importLog:spreadsheets.tooMuchText'));
  }

  private check(count: number): void {
    if (count > this.maxCells) {
      throw new ImportBudgetError(i18n.t('importLog:spreadsheets.tooManyCells', { max: this.maxCells }));
    }
  }

  grid(count: number): void {
    this.rendered += count;
    this.check(this.rendered);
  }

  field(display: string, formula = '', count = 1): void {
    this.fields += count;
    this.check(this.fields);
    this.spend('expanded', (utf8ByteLength(display) + utf8ByteLength(formula)) * count);
  }

  // Reserve the shared expression before copying it, then account for wider shifted references.
  shift(master: string, shift: () => string): string {
    const bytes = utf8ByteLength(master);
    this.spend('expanded', bytes);
    const shifted = shift();
    this.spend('expanded', Math.max(0, utf8ByteLength(shifted) - bytes));
    return shifted;
  }

  cell(text: string): void {
    this.spend('output', utf8ByteLength(text));
    this.characters += text.length;
  }

  table(body: string): string {
    // Separators, alignment and palette markers are ASCII. The cells already paid their UTF-8 cost.
    this.spend('output', body.length - this.characters);
    this.characters = 0;
    return body;
  }
}
