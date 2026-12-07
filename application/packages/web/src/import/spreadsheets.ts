/**
 * Spreadsheets importer: .xlsx (OOXML), .ods (OpenDocument), .csv, .tsv,
 * and .zip archives of them (Excel, Google Sheets, LibreOffice / OpenOffice
 * Calc, Apple Numbers exports, and Google Drive Takeout).
 *
 * Format notes:
 *   - .xlsx: ZIP containing `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`,
 *     `xl/sharedStrings.xml`, `xl/styles.xml`, `xl/worksheets/sheet*.xml`,
 *     and optional `docProps/core.xml`.
 *   - .ods: ZIP containing `content.xml` (`office:spreadsheet` / `table:table`),
 *     optional `styles.xml`, `meta.xml`, and `META-INF/manifest.xml`.
 *   - .csv / .tsv: RFC 4180 delimited text parsed via `parseCsvRows` in
 *     `passwordCsv.ts`.
 *   - Legacy binary .xls (OLE2) and encrypted .xlsx/.ods are refused with a
 *     plain message explaining how to re-save as .xlsx or .csv.
 *
 * Formulas:
 *   - Formulas that `tableFormula.ts` evaluates cleanly stay live (`=SUM(...)`),
 *     including Excel shared formulas and OpenFormula `[.A1:.B5]` ranges.
 *   - Formulas using spreadsheet-only functions (`IF`, `VLOOKUP`, cross-sheet
 *     references, etc.) fall back to the file's cached value with a warning,
 *     iterating to a fixed point so downstream `=SUM(...)` cells stay live.
 */
import type JSZip from 'jszip';
import i18n from '../i18n';
import { evaluateTable } from '../tableFormula';
import { withBareLinks } from './bareLinks';
import { buildFolderTree, commonRootPrefix } from './folderImport';
import {
  cleanPath,
  escapeScriptTags,
  escapeTypedTags,
  isJunkEntry,
  stripBom,
} from './importHelpers';
import {
  attr,
  buildPipeTable,
  childElements,
  colorToCellFill,
  descendants,
  fileFallbackIso,
  findZipEntry,
  firstChild,
  isOdfEncrypted,
  isOle2Header,
  isZipHeader,
  localName,
  parseOfficeXml,
  parseOoxmlRels,
  readHeadBytes,
  readOdfDates,
  readOoxmlDates,
  titleFromFileName,
  type ColAlign,
} from './officeCommon';
import { parseCsvRows } from './passwordCsv';
import { refusePrivacyNotesBackupZip } from './privacynotes';
import type { ImportedNote, ParsedImport } from './types';
import { ImportBudget, zipEntryBytes, zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';

const msg = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`importLog:spreadsheets.${key}`, options);

/** Row threshold above which we add a gentle performance warning (no rows dropped). */
const LARGE_SHEET_ROWS = 1_000;
/** Max dense grid cells before collapsing huge sparse empty gaps (e.g. a stray cell at XFD1048576). */
const MAX_DENSE_CELLS = 500_000;
/** Cap for expanding repeated non-empty ODS cells/rows so crafted files cannot OOM. */
const MAX_ODS_REPEAT_NONEMPTY = 500;
/** Cap for advancing past empty ODS repeated rows/cols inside a sheet. */
const MAX_ODS_REPEAT_EMPTY = 10_000;

interface SheetCell {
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

interface ParsedSheet {
  name: string;
  cells: Map<number, Map<number, SheetCell>>;
}

interface WorkbookResult {
  sheets: ParsedSheet[];
  createdAt: string;
  updatedAt: string;
  skippedEmpty: number;
  /** `MAX_ODS_REPEAT_NONEMPTY` left repeated cells or rows of this file out; the import says so. */
  truncated?: true;
}

interface Stats {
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
function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) return null;
  const row = Number.parseInt(m[2]!, 10) - 1;
  const col = colLettersToIndex(m[1]!);
  if (!Number.isSafeInteger(row) || row < 0 || col < 0) return null;
  return { row, col };
}

/** Shift relative A1 references inside an Excel shared formula by `(dRow, dCol)`. */
function shiftSharedFormula(formula: string, dRow: number, dCol: number): string {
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
  let text = escapeScriptTags(escapeTypedTags(normalized));
  // Escape pipe (column delimiter), backticks, tildes, brackets, backslashes, emphasis stars,
  // double-equals (highlight), double-pipe (spoiler), and paired/double `$` (math) while leaving
  // single currency `$1,200` untouched so `tableFormula.ts` reads it cleanly.
  text = text
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/[`~*[\]]/g, '\\$&')
    .replace(/==/g, '=\\=')
    .replace(/\$\$/g, '\\$\\$')
    .replace(/(^|[^\p{L}\p{N}])_|_(?=$|[^\p{L}\p{N}])/gu, (hit) => hit.replace('_', '\\_'));
  // If two or more `$` appear in the same cell (e.g. `$a + $b`), escape them so KaTeX does not trigger.
  if (text.indexOf('$') !== text.lastIndexOf('$')) {
    text = text.replace(/(?<!\\)\$/g, '\\$');
  }
  return text.replace(/\n/g, '<br>');
}

/* ------------------------------------------------------------------ */
/* Excel number & date formatting                                      */
/* ------------------------------------------------------------------ */

const BUILTIN_DATE_FMT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const BUILTIN_TIME_ONLY_IDS = new Set([18, 19, 20, 21, 45, 46, 47]);
const BUILTIN_PERCENT_IDS = new Set([9, 10]);

/** Common Excel indexed fill colors (indices 10..53) for legacy `.xlsx` fills. */
const EXCEL_INDEXED_COLORS: ReadonlyMap<number, string> = new Map<number, string>([
  [10, '#FF0000'], [11, '#00FF00'], [12, '#0000FF'], [13, '#FFFF00'], [14, '#FF00FF'], [15, '#00FFFF'],
  [16, '#800000'], [17, '#008000'], [18, '#000080'], [19, '#808000'], [20, '#800080'], [21, '#008080'],
  [22, '#C0C0C0'], [23, '#808080'], [40, '#00CCFF'], [41, '#CCFFFF'], [42, '#CCFFCC'], [43, '#FFFF99'],
  [44, '#99CCFF'], [45, '#FF99CC'], [46, '#CC99FF'], [47, '#FFCC99'], [48, '#3366FF'], [49, '#33CCCC'],
  [50, '#99CC00'], [51, '#FFCC00'], [52, '#FF9900'], [53, '#FF6600'],
]);

function stripFormatLiterals(code: string): string {
  return code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '');
}

function classifyNumFmt(
  numFmtId: number,
  customFormats: ReadonlyMap<number, string>,
): { kind: 'date' | 'time' | 'percent' | 'currency' | 'number'; currency?: string } {
  if (BUILTIN_TIME_ONLY_IDS.has(numFmtId)) return { kind: 'time' };
  if (BUILTIN_DATE_FMT_IDS.has(numFmtId)) return { kind: 'date' };
  if (BUILTIN_PERCENT_IDS.has(numFmtId)) return { kind: 'percent' };

  const code = customFormats.get(numFmtId);
  if (!code) return { kind: 'number' };

  const firstSection = code.split(';')[0] ?? code;
  const cleaned = stripFormatLiterals(firstSection);

  // Extract an explicit currency symbol from OOXML `[$<sym>-<lcid>]` tags
  // (ignoring locale-only `[$-409]` tags whose `$` is syntax, not USD) or from
  // outside `[...]` brackets (e.g. `$#,##0.00`, `"€"#,##0.00`).
  const bracketSym = /\[\$([^-\]]+)/.exec(firstSection)?.[1];
  const unbracketed = firstSection.replace(/\[[^\]]*\]/g, '');
  const currencyMatch = /([$€£¥])/.exec(bracketSym ?? '') ?? /([$€£¥])/.exec(unbracketed);
  if (currencyMatch && !/[yYdD]/.test(cleaned)) {
    return { kind: 'currency', currency: currencyMatch[1]! };
  }
  if (cleaned.includes('%')) return { kind: 'percent' };
  if (/[yYdD]/.test(cleaned)) return { kind: 'date' };
  if (/[hHsS]/.test(cleaned) && !/[#0]/.test(cleaned)) return { kind: 'time' };
  return { kind: 'number' };
}

function formatExcelDate(serial: number, date1904: boolean, timeOnly: boolean): string {
  if (!Number.isFinite(serial)) return '';
  if (timeOnly || (serial >= 0 && serial < 1)) {
    const totalMins = Math.round((serial % 1) * 24 * 60);
    const hh = String(Math.floor(totalMins / 60) % 24).padStart(2, '0');
    const mm = String(totalMins % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  }
  const baseMs = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const wholeDays = Math.floor(serial);
  const frac = serial - wholeDays;
  const ms = baseMs + wholeDays * 86_400_000 + Math.round(frac * 86_400_000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  if (frac > 0.0005 && frac < 0.9995) {
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
  }
  return `${yyyy}-${mm}-${dd}`;
}

function formatPlainNumber(n: number): string {
  if (!Number.isFinite(n)) return '';
  // Avoid IEEE-754 dust like 19.990000000000002 while keeping precision.
  const clean = Number(n.toPrecision(12));
  return String(clean);
}

function formatExcelNumber(
  raw: string,
  fmt: { kind: 'date' | 'time' | 'percent' | 'currency' | 'number'; currency?: string },
  date1904: boolean,
): { display: string; numericRaw: string } {
  const n = Number(raw);
  if (!Number.isFinite(n)) return { display: raw, numericRaw: raw };
  const numericRaw = formatPlainNumber(n);

  if (fmt.kind === 'date') return { display: formatExcelDate(n, date1904, false), numericRaw };
  if (fmt.kind === 'time') return { display: formatExcelDate(n, date1904, true), numericRaw };
  if (fmt.kind === 'percent') {
    const pct = Number((n * 100).toPrecision(10));
    return { display: `${pct}%`, numericRaw };
  }
  if (fmt.kind === 'currency' && fmt.currency) {
    const abs = Math.abs(n);
    const formatted = Number.isInteger(abs)
      ? abs.toLocaleString('en-US')
      : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return { display: n < 0 ? `-${fmt.currency}${formatted}` : `${fmt.currency}${formatted}`, numericRaw };
  }
  return { display: numericRaw, numericRaw };
}

/* ------------------------------------------------------------------ */
/* .xlsx (OOXML) parser                                                */
/* ------------------------------------------------------------------ */

interface XlsxStyle {
  numFmtId: number;
  fill: string | null;
  align: ColAlign;
}

interface XlsxStyles {
  customFormats: Map<number, string>;
  cellXfs: XlsxStyle[];
}

async function parseXlsxStyles(zip: JSZip): Promise<XlsxStyles> {
  const empty: XlsxStyles = { customFormats: new Map(), cellXfs: [] };
  const entry = findZipEntry(zip, 'xl/styles.xml');
  if (!entry) return empty;
  try {
    const doc = parseOfficeXml(await zipEntryText(entry), msg('invalidXml'));
    const customFormats = new Map<number, string>();
    const numFmtsEl = descendants(doc, 'numFmts')[0];
    if (numFmtsEl) {
      for (const nf of childElements(numFmtsEl, 'numFmt')) {
        const id = Number.parseInt(attr(nf, 'numFmtId') ?? '', 10);
        const code = attr(nf, 'formatCode');
        if (Number.isFinite(id) && code) customFormats.set(id, code);
      }
    }

    const fills: (string | null)[] = [];
    const fillsEl = descendants(doc, 'fills')[0];
    if (fillsEl) {
      for (const fillEl of childElements(fillsEl, 'fill')) {
        const pat = firstChild(fillEl, 'patternFill');
        const patType = pat ? (attr(pat, 'patternType') ?? '').toLowerCase() : '';
        if (!pat || !patType || patType === 'none' || patType === 'gray125') {
          fills.push(null);
          continue;
        }
        const fg = firstChild(pat, 'fgColor');
        let fillName: string | null = null;
        if (fg) {
          const rgb = attr(fg, 'rgb');
          const indexed = attr(fg, 'indexed');
          if (rgb) {
            fillName = colorToCellFill(rgb);
          } else if (indexed !== null) {
            const idx = Number.parseInt(indexed, 10);
            const hex = EXCEL_INDEXED_COLORS.get(idx);
            if (hex) fillName = colorToCellFill(hex);
          }
        }
        fills.push(fillName);
      }
    }

    const cellXfs: XlsxStyle[] = [];
    const xfsEl = descendants(doc, 'cellXfs')[0];
    if (xfsEl) {
      for (const xf of childElements(xfsEl, 'xf')) {
        const numFmtId = Number.parseInt(attr(xf, 'numFmtId') ?? '0', 10) || 0;
        const fillId = Number.parseInt(attr(xf, 'fillId') ?? '-1', 10);
        const alignEl = firstChild(xf, 'alignment');
        const horiz = (alignEl ? attr(alignEl, 'horizontal') : null)?.toLowerCase() ?? '';
        const align: ColAlign =
          horiz === 'center' || horiz === 'centercontinuous'
            ? 'center'
            : horiz === 'right'
              ? 'right'
              : horiz === 'left'
                ? 'left'
                : null;
        cellXfs.push({
          numFmtId,
          fill: fillId >= 0 && fillId < fills.length ? fills[fillId]! : null,
          align,
        });
      }
    }
    return { customFormats, cellXfs };
  } catch {
    return empty;
  }
}

async function parseXlsxSharedStrings(zip: JSZip): Promise<string[]> {
  const entry = findZipEntry(zip, 'xl/sharedStrings.xml');
  if (!entry) return [];
  const doc = parseOfficeXml(await zipEntryText(entry), msg('invalidXml'));
  const out: string[] = [];
  for (const si of childElements(doc.documentElement, 'si')) {
    let text = '';
    for (const child of childElements(si)) {
      const name = localName(child);
      if (name === 't') {
        text += child.textContent ?? '';
      } else if (name === 'r') {
        const t = firstChild(child, 't');
        if (t) text += t.textContent ?? '';
      }
      // Skip `<rPh>` phonetic runs.
    }
    out.push(text);
  }
  return out;
}

async function parseXlsxZip(zip: JSZip, fallbackIso: string): Promise<WorkbookResult> {
  const wbEntry = findZipEntry(zip, 'xl/workbook.xml');
  if (!wbEntry) throw new Error(msg('unsupportedFile'));

  const wbDoc = parseOfficeXml(await zipEntryText(wbEntry), msg('invalidXml'));
  const wbPr = descendants(wbDoc, 'workbookPr')[0];
  const date1904 = wbPr ? attr(wbPr, 'date1904') === '1' || attr(wbPr, 'date1904') === 'true' : false;

  const rels = await parseOoxmlRels(zip, 'xl/_rels/workbook.xml.rels', 'xl');
  const [sharedStrings, styles, dates] = await Promise.all([
    parseXlsxSharedStrings(zip),
    parseXlsxStyles(zip),
    readOoxmlDates(zip, fallbackIso),
  ]);

  const sheetEls = descendants(wbDoc, 'sheet');
  const sheets: ParsedSheet[] = [];
  let skippedEmpty = 0;

  for (let i = 0; i < sheetEls.length; i++) {
    const sheetEl = sheetEls[i]!;
    const sheetName = (attr(sheetEl, 'name') ?? `Sheet ${i + 1}`).trim() || `Sheet ${i + 1}`;
    const rId = attr(sheetEl, 'id');
    const rel = rId ? rels.get(rId) : null;
    const sheetPath = rel && !rel.external ? rel.target : `xl/worksheets/sheet${i + 1}.xml`;
    const sheetEntry = findZipEntry(zip, sheetPath);
    if (!sheetEntry) continue;

    const sheetDoc = parseOfficeXml(await zipEntryText(sheetEntry), msg('invalidXml'));
    const sheetData = descendants(sheetDoc, 'sheetData')[0];
    if (!sheetData) {
      skippedEmpty++;
      continue;
    }

    const cells = new Map<number, Map<number, SheetCell>>();
    const sharedMasters = new Map<string, { baseRow: number; baseCol: number; formula: string }>();
    let nextRow = 0;

    for (const rowEl of childElements(sheetData, 'row')) {
      const rAttr = attr(rowEl, 'r');
      const rowIdx = rAttr ? Number.parseInt(rAttr, 10) - 1 : nextRow;
      if (!Number.isSafeInteger(rowIdx) || rowIdx < 0) continue;
      nextRow = rowIdx + 1;

      let nextCol = 0;
      for (const cEl of childElements(rowEl, 'c')) {
        const refAttr = attr(cEl, 'r');
        const parsedRef = refAttr ? parseCellRef(refAttr) : null;
        const r = parsedRef ? parsedRef.row : rowIdx;
        const c = parsedRef ? parsedRef.col : nextCol;
        nextCol = c + 1;

        const t = (attr(cEl, 't') ?? '').trim();
        const sIdx = Number.parseInt(attr(cEl, 's') ?? '-1', 10);
        const style = sIdx >= 0 && sIdx < styles.cellXfs.length ? styles.cellXfs[sIdx]! : null;

        // Read formula (including Excel shared-formula masters and followers).
        let formula: string | undefined;
        const fEl = firstChild(cEl, 'f');
        if (fEl) {
          const fText = (fEl.textContent ?? '').trim();
          const fType = (attr(fEl, 't') ?? '').toLowerCase();
          const si = attr(fEl, 'si');
          if (fType === 'shared' && si !== null) {
            if (fText) {
              sharedMasters.set(si, { baseRow: r, baseCol: c, formula: fText });
              formula = fText;
            } else {
              const master = sharedMasters.get(si);
              if (master) {
                formula = shiftSharedFormula(master.formula, r - master.baseRow, c - master.baseCol);
              }
            }
          } else if (fText) {
            formula = fText;
          }
        }

        // Read value.
        let display = '';
        let numericRaw: string | undefined;
        const vEl = firstChild(cEl, 'v');
        const vText = vEl?.textContent ?? '';

        if (t === 's') {
          const idx = Number.parseInt(vText, 10);
          display = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx]! : '';
        } else if (t === 'inlineStr') {
          const isEl = firstChild(cEl, 'is');
          if (isEl) {
            display = descendants(isEl, 't').map((el) => el.textContent ?? '').join('');
          }
        } else if (t === 'b') {
          display = vText === '1' || vText.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
        } else if (t === 'str' || t === 'e') {
          display = vText;
        } else if (vText !== '') {
          const fmt = style
            ? classifyNumFmt(style.numFmtId, styles.customFormats)
            : { kind: 'number' as const };
          const formatted = formatExcelNumber(vText, fmt, date1904);
          display = formatted.display;
          numericRaw = formatted.numericRaw;
        }

        if (!display && !formula && !style?.fill) continue;
        let rowMap = cells.get(r);
        if (!rowMap) {
          rowMap = new Map();
          cells.set(r, rowMap);
        }
        rowMap.set(c, {
          display,
          ...(numericRaw !== undefined ? { numericRaw } : {}),
          ...(formula !== undefined ? { formula } : {}),
          fill: style?.fill ?? null,
          align: style?.align ?? null,
        });
      }
    }

    if (hasAnyContent(cells)) {
      sheets.push({ name: sheetName, cells });
    } else {
      skippedEmpty++;
    }
  }

  return { sheets, createdAt: dates.createdAt, updatedAt: dates.updatedAt, skippedEmpty };
}

/* ------------------------------------------------------------------ */
/* .ods (OpenDocument Spreadsheet) parser                              */
/* ------------------------------------------------------------------ */

interface OdsStyleInfo {
  fill: string | null;
  align: ColAlign;
  parent: string | null;
}

function collectOdsStyles(doc: Document, map: Map<string, OdsStyleInfo>): void {
  for (const styleEl of descendants(doc, 'style')) {
    const name = attr(styleEl, 'name');
    if (!name) continue;
    const parent = attr(styleEl, 'parent-style-name');
    const cellProps = firstChild(styleEl, 'table-cell-properties');
    const paraProps = firstChild(styleEl, 'paragraph-properties');
    const bg = cellProps ? attr(cellProps, 'background-color') : null;
    const ta = paraProps ? (attr(paraProps, 'text-align') ?? '').toLowerCase() : '';
    const align: ColAlign =
      ta === 'center'
        ? 'center'
        : ta === 'end' || ta === 'right'
          ? 'right'
          : ta === 'start' || ta === 'left'
            ? 'left'
            : null;
    map.set(name, {
      fill: colorToCellFill(bg),
      align,
      parent,
    });
  }
}

function resolveOdsStyle(
  map: ReadonlyMap<string, OdsStyleInfo>,
  name: string | null,
): { fill: string | null; align: ColAlign } {
  let fill: string | null = null;
  let align: ColAlign = null;
  let cur = name;
  let depth = 0;
  while (cur && depth < 12) {
    const s = map.get(cur);
    if (!s) break;
    if (fill === null && s.fill !== null) fill = s.fill;
    if (align === null && s.align !== null) align = s.align;
    cur = s.parent;
    depth++;
  }
  return { fill, align };
}

function readOdsCellText(cellEl: Element): string {
  const paras = childElements(cellEl, 'p');
  if (paras.length === 0) return '';
  const walk = (node: Node): string => {
    if (node.nodeType === 3) return node.nodeValue ?? '';
    if (node.nodeType !== 1) return '';
    const el = node as Element;
    const ln = localName(el);
    if (ln === 's') {
      const count = Math.min(Number.parseInt(attr(el, 'c') ?? '1', 10) || 1, 64);
      return ' '.repeat(count);
    }
    if (ln === 'tab') return ' ';
    if (ln === 'line-break') return '\n';
    let out = '';
    for (let i = 0; i < el.childNodes.length; i++) out += walk(el.childNodes[i]!);
    return out;
  };
  return paras.map((p) => walk(p)).join('\n');
}

async function parseOdsZip(zip: JSZip, fallbackIso: string): Promise<WorkbookResult> {
  if (await isOdfEncrypted(zip)) {
    throw new Error(msg('encrypted'));
  }
  const contentEntry = findZipEntry(zip, 'content.xml');
  if (!contentEntry) throw new Error(msg('unsupportedFile'));

  const contentDoc = parseOfficeXml(await zipEntryText(contentEntry), msg('invalidXml'));
  const styleMap = new Map<string, OdsStyleInfo>();
  const stylesEntry = findZipEntry(zip, 'styles.xml');
  if (stylesEntry) {
    try {
      const stylesDoc = parseOfficeXml(await zipEntryText(stylesEntry), msg('invalidXml'));
      collectOdsStyles(stylesDoc, styleMap);
    } catch {
      /* ignore optional styles.xml errors */
    }
  }
  collectOdsStyles(contentDoc, styleMap);

  const dates = await readOdfDates(zip, fallbackIso);
  const spreadsheet = descendants(contentDoc, 'spreadsheet')[0];
  if (!spreadsheet) throw new Error(msg('unsupportedFile'));

  const sheets: ParsedSheet[] = [];
  let skippedEmpty = 0;
  let truncated = false;

  const tables = childElements(spreadsheet, 'table');
  for (let ti = 0; ti < tables.length; ti++) {
    const tableEl = tables[ti]!;
    const name = (attr(tableEl, 'name') ?? `Sheet ${ti + 1}`).trim() || `Sheet ${ti + 1}`;
    const cells = new Map<number, Map<number, SheetCell>>();
    let rowIdx = 0;

    // Collect rows (unwrapping `<table:table-header-rows>` and `<table:table-row-group>`).
    const rowEls: Element[] = [];
    const collectRows = (parent: Element) => {
      for (const ch of childElements(parent)) {
        const ln = localName(ch);
        if (ln === 'table-row') rowEls.push(ch);
        else if (ln === 'table-header-rows' || ln === 'table-row-group') collectRows(ch);
      }
    };
    collectRows(tableEl);

    for (const rowEl of rowEls) {
      const rowRepeatRaw = Number.parseInt(attr(rowEl, 'number-rows-repeated') ?? '1', 10) || 1;
      const rowCells = new Map<number, SheetCell>();
      let colIdx = 0;
      let rowHasData = false;

      for (const cellEl of childElements(rowEl)) {
        const ln = localName(cellEl);
        if (ln !== 'table-cell' && ln !== 'covered-table-cell') continue;
        const colRepeatRaw = Number.parseInt(attr(cellEl, 'number-columns-repeated') ?? '1', 10) || 1;

        if (ln === 'covered-table-cell') {
          colIdx += Math.min(colRepeatRaw, MAX_ODS_REPEAT_EMPTY);
          continue;
        }

        const styleName = attr(cellEl, 'style-name');
        const { fill, align } = resolveOdsStyle(styleMap, styleName);
        const formulaAttr = attr(cellEl, 'formula')?.trim() || undefined;
        let display = readOdsCellText(cellEl).trim();
        let numericRaw: string | undefined;
        const valType = attr(cellEl, 'value-type');
        const rawVal = attr(cellEl, 'value');

        if (valType === 'float' || valType === 'currency' || valType === 'percentage') {
          if (rawVal) numericRaw = formatPlainNumber(Number(rawVal));
          if (!display && numericRaw !== undefined) {
            if (valType === 'percentage') {
              display = `${Number((Number(rawVal) * 100).toPrecision(10))}%`;
            } else {
              display = numericRaw;
            }
          }
        } else if (valType === 'date' && !display) {
          display = attr(cellEl, 'date-value') ?? '';
        } else if (valType === 'boolean' && !display) {
          display = (attr(cellEl, 'boolean-value') ?? '').toUpperCase();
        }

        if (!display && !formulaAttr) {
          // Empty cell (possibly trailing repeated 1024+ times in LibreOffice): never materialize.
          colIdx += Math.min(colRepeatRaw, MAX_ODS_REPEAT_EMPTY);
          continue;
        }

        rowHasData = true;
        const repeat = Math.min(colRepeatRaw, MAX_ODS_REPEAT_NONEMPTY);
        if (colRepeatRaw > MAX_ODS_REPEAT_NONEMPTY) truncated = true;
        for (let k = 0; k < repeat; k++) {
          rowCells.set(colIdx + k, {
            display,
            ...(numericRaw !== undefined ? { numericRaw } : {}),
            ...(formulaAttr !== undefined ? { formula: formulaAttr, isOdsFormula: true } : {}),
            fill,
            align,
          });
        }
        colIdx += repeat;
      }

      if (!rowHasData) {
        rowIdx += Math.min(rowRepeatRaw, MAX_ODS_REPEAT_EMPTY);
        continue;
      }

      const repeatRows = Math.min(rowRepeatRaw, MAX_ODS_REPEAT_NONEMPTY);
      if (rowRepeatRaw > MAX_ODS_REPEAT_NONEMPTY) truncated = true;
      for (let r = 0; r < repeatRows; r++) {
        cells.set(rowIdx + r, new Map(rowCells));
      }
      rowIdx += repeatRows;
    }

    if (hasAnyContent(cells)) {
      sheets.push({ name, cells });
    } else {
      skippedEmpty++;
    }
  }

  return {
    sheets,
    createdAt: dates.createdAt,
    updatedAt: dates.updatedAt,
    skippedEmpty,
    ...(truncated ? { truncated: true as const } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* CSV / TSV -> ParsedSheet                                            */
/* ------------------------------------------------------------------ */

function parseDelimitedText(text: string, forcedDelimiter?: string): ParsedSheet | null {
  const rows = parseCsvRows(stripBom(text), forcedDelimiter);
  const cells = new Map<number, Map<number, SheetCell>>();
  let r = 0;
  for (const row of rows) {
    if (row.every((c) => !c.trim())) continue;
    const rowMap = new Map<number, SheetCell>();
    for (let c = 0; c < row.length; c++) {
      const val = row[c] ?? '';
      if (!val.trim()) continue;
      rowMap.set(c, { display: val });
    }
    if (rowMap.size > 0) {
      cells.set(r, rowMap);
      r++;
    }
  }
  return cells.size > 0 ? { name: '', cells } : null;
}

/* ------------------------------------------------------------------ */
/* Grid normalization, hybrid formula evaluation & Markdown output     */
/* ------------------------------------------------------------------ */

function hasAnyContent(cells: ReadonlyMap<number, ReadonlyMap<number, SheetCell>>): boolean {
  for (const row of cells.values()) {
    for (const cell of row.values()) {
      if (cell.display.trim() || cell.formula) return true;
    }
  }
  return false;
}

/** Convert one sparse `ParsedSheet` into a Markdown pipe table and update stats. */
function renderSheetToMarkdown(sheet: ParsedSheet, stats: Stats): string {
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
      const evaluated = evaluateTable(evalGrid);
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

  return buildPipeTable(mdRows, {
    alignments,
    ...(hasFills ? { fills } : {}),
  });
}

/* ------------------------------------------------------------------ */
/* Main entry point                                                    */
/* ------------------------------------------------------------------ */

type SupportedExt = '.xlsx' | '.ods' | '.csv' | '.tsv';

function spreadsheetExt(name: string): SupportedExt | '.xls' | '.zip' | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.xlsx')) return '.xlsx';
  if (lower.endsWith('.ods')) return '.ods';
  if (lower.endsWith('.csv')) return '.csv';
  if (lower.endsWith('.tsv')) return '.tsv';
  if (lower.endsWith('.xls')) return '.xls';
  if (lower.endsWith('.zip')) return '.zip';
  return null;
}

function addWorkbookNotes(
  wb: WorkbookResult,
  fileName: string,
  parentSegments: string[],
  notes: ImportedNote[],
  dirPaths: Set<string>,
  stats: Stats,
): void {
  const fileTitle = titleFromFileName(fileName);
  stats.skippedEmptySheets += wb.skippedEmpty;
  if (wb.truncated) stats.leftOut.push(fileName);
  if (wb.sheets.length === 0) return;

  const multiSheet = wb.sheets.length > 1;
  const folderSegs = multiSheet && fileTitle ? [...parentSegments, fileTitle] : [...parentSegments];
  const dirKey = folderSegs.join('/');
  if (dirKey) dirPaths.add(dirKey);

  for (const sheet of wb.sheets) {
    const body = renderSheetToMarkdown(sheet, stats);
    if (!body) continue;
    stats.sheetCount++;
    const title = multiSheet ? sheet.name : fileTitle || sheet.name;
    notes.push({
      title,
      body,
      tags: [],
      createdAt: wb.createdAt,
      updatedAt: wb.updatedAt,
      ...(folderSegs.length > 0 ? { folderPath: folderSegs } : {}),
    });
  }
}

async function parseSpreadsheetsRaw(
  file: File,
  onProgress?: (msg: string) => void,
): Promise<ParsedImport> {
  onProgress?.(i18n.t('importExport:status.readingFile'));
  const ext = spreadsheetExt(file.name);
  const head = await readHeadBytes(file);
  const fallbackIso = fileFallbackIso(file);

  if (ext === '.xls') {
    throw new Error(msg('legacyXls'));
  }
  if ((ext === '.xlsx' || ext === '.ods') && isOle2Header(head)) {
    throw new Error(msg('encrypted'));
  }

  const notes: ImportedNote[] = [];
  const warnings: string[] = [];
  const transforms: string[] = [];
  const dirPaths = new Set<string>();
  const stats: Stats = {
    sheetCount: 0,
    keptFormulas: 0,
    formulaFallbacks: 0,
    coloredSheets: 0,
    largeSheets: 0,
    skippedEmptySheets: 0,
    skippedLegacyXls: 0,
    skippedEncrypted: 0,
    sparseCollapsed: 0,
    leftOut: [],
  };

  const budget = new ImportBudget();

  if (ext === '.csv' || ext === '.tsv') {
    const text = await file.text();
    const sheet = parseDelimitedText(text, ext === '.tsv' ? '\t' : undefined);
    if (!sheet) throw new Error(msg('emptyFile'));
    addWorkbookNotes(
      { sheets: [sheet], createdAt: fallbackIso, updatedAt: fallbackIso, skippedEmpty: 0 },
      file.name,
      [],
      notes,
      dirPaths,
      stats,
    );
  } else if (ext === '.xlsx') {
    if (!isZipHeader(head)) throw new Error(msg('unsupportedFile'));
    const zip = await openZip(file, budget);
    const wb = await parseXlsxZip(zip, fallbackIso);
    addWorkbookNotes(wb, file.name, [], notes, dirPaths, stats);
  } else if (ext === '.ods') {
    if (!isZipHeader(head)) throw new Error(msg('unsupportedFile'));
    const zip = await openZip(file, budget);
    const wb = await parseOdsZip(zip, fallbackIso);
    addWorkbookNotes(wb, file.name, [], notes, dirPaths, stats);
  } else if (ext === '.zip' || isZipHeader(head)) {
    onProgress?.(i18n.t('importLog:shared.readingZip'));
    const zip = await openZip(file, budget);
    await refusePrivacyNotesBackupZip(zip);

    // Check if the user renamed an .xlsx/.ods to .zip.
    if (findZipEntry(zip, 'xl/workbook.xml')) {
      const wb = await parseXlsxZip(zip, fallbackIso);
      addWorkbookNotes(wb, file.name, [], notes, dirPaths, stats);
    } else if (findZipEntry(zip, 'content.xml') && findZipEntry(zip, 'mimetype')) {
      const wb = await parseOdsZip(zip, fallbackIso);
      addWorkbookNotes(wb, file.name, [], notes, dirPaths, stats);
    } else {
      const entries: { path: string; ext: SupportedExt; entry: JSZip.JSZipObject }[] = [];
      for (const [rawPath, entry] of Object.entries(zip.files)) {
        if (entry.dir || isJunkEntry(rawPath)) continue;
        const cleaned = cleanPath(rawPath);
        if (!cleaned) continue;
        const childExt = spreadsheetExt(cleaned);
        if (childExt === '.xls') {
          stats.skippedLegacyXls++;
          continue;
        }
        if (childExt === '.xlsx' || childExt === '.ods' || childExt === '.csv' || childExt === '.tsv') {
          entries.push({ path: cleaned, ext: childExt, entry });
        }
      }

      if (entries.length === 0) {
        if (stats.skippedLegacyXls > 0) throw new Error(msg('legacyXls'));
        throw new Error(msg('unsupportedFile'));
      }

      const prefix = commonRootPrefix(entries.map((e) => e.path));
      onProgress?.(i18n.t('importLog:shared.buildingNotes'));

      for (const item of entries) {
        const relPath = prefix ? item.path.slice(prefix.length) : item.path;
        const parts = relPath.split('/').filter(Boolean);
        const fileName = parts.pop() ?? relPath;
        const parentSegs = parts;
        const entryIso =
          item.entry.date && !Number.isNaN(item.entry.date.getTime())
            ? item.entry.date.toISOString()
            : fallbackIso;

        if (item.ext === '.csv' || item.ext === '.tsv') {
          const text = await zipEntryText(item.entry);
          const sheet = parseDelimitedText(text, item.ext === '.tsv' ? '\t' : undefined);
          if (sheet) {
            addWorkbookNotes(
              { sheets: [sheet], createdAt: entryIso, updatedAt: entryIso, skippedEmpty: 0 },
              fileName,
              parentSegs,
              notes,
              dirPaths,
              stats,
            );
          } else {
            stats.skippedEmptySheets++;
          }
        } else {
          const bytes = await zipEntryBytes(item.entry);
          if (isOle2Header(bytes)) {
            stats.skippedEncrypted++;
            continue;
          }
          if (!isZipHeader(bytes)) continue;
          const innerZip = await openZip(bytes, budget);
          try {
            const wb =
              item.ext === '.xlsx'
                ? await parseXlsxZip(innerZip, entryIso)
                : await parseOdsZip(innerZip, entryIso);
            addWorkbookNotes(wb, fileName, parentSegs, notes, dirPaths, stats);
          } catch (err) {
            if (err instanceof Error && err.message === msg('encrypted')) {
              stats.skippedEncrypted++;
              continue;
            }
            throw err;
          }
        }
      }
    }
  } else {
    throw new Error(msg('unsupportedFile'));
  }

  if (notes.length === 0) {
    if (stats.skippedEncrypted > 0) throw new Error(msg('encrypted'));
    throw new Error(msg('emptyFile'));
  }

  // Rebuild folders if multi-sheet workbooks or zip subdirectories produced folder paths.
  const folderList = [...dirPaths];
  const { folders, dirToFolderId } = buildFolderTree(folderList);
  let filedCount = 0;
  for (const note of notes) {
    if (note.folderPath && note.folderPath.length > 0) {
      const id = dirToFolderId.get(note.folderPath.join('/'));
      if (id) {
        note.folderId = id;
        filedCount++;
      }
    }
  }

  transforms.push(msg('importedSheets', { count: stats.sheetCount }));
  if (stats.keptFormulas > 0) {
    transforms.push(msg('keptFormulas', { count: stats.keptFormulas }));
  }
  if (stats.coloredSheets > 0) {
    transforms.push(msg('keptCellColors', { count: stats.coloredSheets }));
  }
  if (folders.length > 0) {
    transforms.push(
      msg('rebuiltFolders', {
        count: folders.length,
        filed: i18n.t('importLog:shared.filedNotes', { count: filedCount }),
      }),
    );
  }

  if (stats.formulaFallbacks > 0) {
    warnings.push(msg('formulaFallback', { count: stats.formulaFallbacks }));
  }
  if (stats.largeSheets > 0) {
    warnings.push(msg('largeSheet', { count: stats.largeSheets, rows: LARGE_SHEET_ROWS }));
  }
  if (stats.skippedEmptySheets > 0) {
    warnings.push(msg('skippedEmptySheets', { count: stats.skippedEmptySheets }));
  }
  if (stats.skippedLegacyXls > 0) {
    warnings.push(msg('skippedLegacyXls', { count: stats.skippedLegacyXls }));
  }
  if (stats.skippedEncrypted > 0) {
    warnings.push(msg('skippedEncrypted', { count: stats.skippedEncrypted }));
  }
  if (stats.sparseCollapsed > 0) {
    warnings.push(msg('sparseGapCollapsed', { count: stats.sparseCollapsed }));
  }
  for (const name of stats.leftOut) warnings.push(i18n.t('importLog:shared.partLeftOut', { file: name }));

  return {
    notes,
    warnings,
    transforms,
    source: 'spreadsheets',
    ...(folders.length > 0 ? { folders } : {}),
  };
}

export const parseSpreadsheets = withBareLinks(parseSpreadsheetsRaw);
