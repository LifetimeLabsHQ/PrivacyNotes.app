/**
 * Client-side spreadsheet export (.csv and .xlsx) for note tables.
 * Generates OOXML workbooks directly with JSZip (already bundled for backups)
 * so there is zero new dependency and zero boot-path impact.
 */

import JSZip from 'jszip';
import { escapeXml } from '../canvas/svg';
import type { LocalNote } from '../db';
import { slugify } from '../exportNames';
import { stripHtml } from '../notesViewUtils/previewText';
import { FENCE_RE, splitPipeRow } from '../spreadsheet/spreadsheetLayout';
import { fillAt, isDelimiterRow, isTableMarker, tableFillsFromMarker, type TableFills } from '../tableDelimiterRow';
import {
  cellCurrency,
  cellNumber,
  columnLetters,
  evaluateTable,
  isFormulaText,
  type FormulaCurrency,
} from '../tableFormula';
import { saveBulkBlob } from './save';

export interface ExtractedTable {
  rows: string[][];
  hasHeader: boolean;
  fills: TableFills | null;
}

function cleanMarkdownCellText(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\\([\\*_~`[\]()#+\-!.|])/g, '$1')
    .trim();
}

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  '#10': '\n',
};

function parseSimpleHtmlTable(html: string): ExtractedTable | null {
  const rowMatches = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi);
  if (!rowMatches || rowMatches.length === 0) return null;
  const rows: string[][] = [];
  let hasHeader = false;
  for (let r = 0; r < rowMatches.length; r++) {
    const cellMatches = rowMatches[r]!.match(/<(th|td)\b[^>]*>[\s\S]*?<\/\1>/gi);
    if (!cellMatches) continue;
    if (r === 0 && cellMatches.every((c) => /^<th\b/i.test(c))) hasHeader = true;
    rows.push(
      cellMatches.map((cell) =>
        stripHtml(cell.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p\b[^>]*>/gi, '\n'))
          .replace(/&(nbsp|amp|lt|gt|quot|#39|#10);/gi, (_, name: string) => HTML_ENTITIES[name.toLowerCase()] ?? '')
          .trim(),
      ),
    );
  }
  if (rows.length === 0) return null;
  const width = Math.max(...rows.map((r) => r.length));
  const padded = rows.map((r) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill('')] : r));
  return { rows: padded, hasHeader, fills: null };
}

/** Extract every Markdown pipe table (and HTML table fallback) outside code fences. */
export function extractMarkdownTables(md: string): ExtractedTable[] {
  const tables: ExtractedTable[] = [];
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let fenceChar: string | null = null;
  let fenceLen = 0;

  let i = 0;
  while (i < lines.length) {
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
      i++;
      continue;
    }
    if (fenceChar) {
      i++;
      continue;
    }
    if (i + 1 < lines.length && line.includes('|') && isDelimiterRow(lines[i + 1]!)) {
      const headerCells = splitPipeRow(line).map(cleanMarkdownCellText);
      const rawRows: string[][] = [headerCells];
      i += 2;
      while (i < lines.length && lines[i]!.trim() !== '' && lines[i]!.includes('|') && !isTableMarker(lines[i]!)) {
        rawRows.push(splitPipeRow(lines[i]!).map(cleanMarkdownCellText));
        i++;
      }
      let fills: TableFills | null = null;
      while (i < lines.length && isTableMarker(lines[i]!)) {
        const parsedFills = tableFillsFromMarker(lines[i]!);
        if (parsedFills) fills = parsedFills;
        i++;
      }
      const width = Math.max(...rawRows.map((r) => r.length));
      const rows = rawRows.map((r) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill('')] : r));
      tables.push({ rows, hasHeader: true, fills });
      continue;
    }
    if (/<table\b/i.test(line)) {
      let chunk = line;
      while (!/<\/table>/i.test(chunk) && i + 1 < lines.length) {
        i++;
        chunk += '\n' + lines[i]!;
      }
      const htmlTable = parseSimpleHtmlTable(chunk);
      if (htmlTable) tables.push(htmlTable);
      i++;
      continue;
    }
    i++;
  }
  return tables;
}

export interface SpreadsheetExportSheet {
  name: string;
  rows: readonly (readonly string[])[];
  hasHeader?: boolean;
  fills?: TableFills | null;
}

/** Soft light-mode ARGB hex fills matching PrivacyNotes' table cell palette. */
const EXCEL_FILL_ARGB: Readonly<Record<string, string>> = {
  gray: 'FFE9ECEF',
  red: 'FFFFE3E3',
  orange: 'FFFFE8CC',
  yellow: 'FFFFF3BF',
  lime: 'FFE9FAC8',
  green: 'FFD3F9D8',
  teal: 'FFC3FAE8',
  blue: 'FFD0EBFF',
  indigo: 'FFDBE4FF',
  purple: 'FFE5DBFF',
  grape: 'FFF3D9FA',
  pink: 'FFFFDEEB',
};

const CURRENCY_NUM_FMT: Readonly<Record<string, { id: number; code: string }>> = {
  '$': { id: 164, code: '$#,##0.##' },
  '€': { id: 165, code: '€#,##0.##' },
  '£': { id: 166, code: '£#,##0.##' },
  '¥': { id: 167, code: '¥#,##0.##' },
};

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Render a cell grid as RFC 4180 CSV with UTF-8 BOM.
 * Evaluates table formulas so spreadsheet apps and plain tools see values.
 */
export function buildCsvFromGrid(grid: readonly (readonly string[])[]): string {
  const evaluated = evaluateTable(grid);
  const lines = grid.map((row, r) =>
    row
      .map((raw, c) => {
        const res = evaluated[r]?.[c];
        if (res && 'value' in res) {
          const numStr = String(res.value);
          if (!res.currency) return escapeCsvCell(numStr);
          const sep = res.currency.space ? ' ' : '';
          const formatted = res.currency.position === 'suffix'
            ? `${numStr}${sep}${res.currency.symbol}`
            : `${res.currency.symbol}${sep}${numStr}`;
          return escapeCsvCell(formatted);
        }
        // Neutralize spreadsheet formula triggers on non-numeric text cells (matches trackerCsv.ts).
        const safe = (cellNumber(raw) === null || /^[\t\r\n]/.test(raw)) && /^[\t\r\n]|^\s*[=+\-@]/.test(raw)
          ? `'${raw}`
          : raw;
        return escapeCsvCell(safe);
      })
      .join(','),
  );
  return `\uFEFF${lines.join('\r\n')}`;
}

/**
 * Translate a PrivacyNotes table formula (Capacities function names, open
 * column ranges like `B2:B`) into a standard Excel formula string without the
 * leading `=`.
 */
export function toExcelFormula(source: string, rowCount: number): string {
  let body = source.trim();
  if (body.startsWith('=')) body = body.slice(1).trim();
  // Expand open column ranges like `B2:B` -> `B2:B10` so Excel accepts them.
  const lastRow = Math.max(1, rowCount);
  body = body.replace(/\b([A-Za-z]+)(\d+):([A-Za-z]+)(?!\d)/g, (_m, c1: string, r1: string, c2: string) =>
    `${c1.toUpperCase()}${r1}:${c2.toUpperCase()}${lastRow}`,
  );
  // Translate Capacities aliases to standard Excel function names.
  body = body.replace(/\b([A-Za-z]+)\s*\(/g, (_m, fn: string) => {
    const up = fn.toUpperCase();
    if (up === 'AVG') return 'AVERAGE(';
    if (up === 'CEIL') return 'CEILING(';
    return `${up}(`;
  });
  // Translate bare constants (`PI`, `E`, `TAU`, `PHI`) outside cell refs.
  body = body.replace(/(?<![A-Za-z0-9_])(PI|TAU|PHI|E)(?![A-Za-z0-9_(])/gi, (match) => {
    const up = match.toUpperCase();
    if (up === 'PI') return 'PI()';
    if (up === 'TAU') return '(2*PI())';
    if (up === 'PHI') return '((1+SQRT(5))/2)';
    if (up === 'E') return 'EXP(1)';
    return match;
  });
  return body;
}

/** Sanitize and deduplicate worksheet names for Excel's 31-char limit. */
function uniqueSheetNames(rawNames: readonly string[]): string[] {
  const used = new Set<string>();
  return rawNames.map((raw, i) => {
    let base = raw.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!base) base = `Sheet ${i + 1}`;
    base = base.slice(0, 31).trim() || `Sheet ${i + 1}`;
    let candidate = base;
    let n = 2;
    while (used.has(candidate.toLowerCase())) {
      const suffix = ` ${n++}`;
      candidate = `${base.slice(0, 31 - suffix.length).trim()}${suffix}`;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

interface StyleRegistry {
  fillIds: Map<string, number>;
  fillList: string[];
  xfMap: Map<string, number>;
  xfList: { fontId: number; fillId: number; numFmtId: number }[];
}

function createStyleRegistry(): StyleRegistry {
  // fillId 0 = none, 1 = gray125 (required by OOXML), 2 = header fill
  const fillList = ['none', 'gray125', 'FFF1F3F5'];
  const fillIds = new Map<string, number>([['__header__', 2]]);
  // xf 0 = default plain cell
  const xfList = [{ fontId: 0, fillId: 0, numFmtId: 0 }];
  const xfMap = new Map<string, number>([['0:0:0', 0]]);
  return { fillIds, fillList, xfMap, xfList };
}

function styleIndexFor(
  reg: StyleRegistry,
  opts: { bold?: boolean; fillName?: string | null; headerBg?: boolean; currency?: FormulaCurrency | null },
): number {
  const fontId = opts.bold ? 1 : 0;
  let fillId = 0;
  if (opts.fillName && Object.hasOwn(EXCEL_FILL_ARGB, opts.fillName)) {
    const existing = reg.fillIds.get(opts.fillName);
    if (existing !== undefined) {
      fillId = existing;
    } else {
      fillId = reg.fillList.length;
      reg.fillList.push(EXCEL_FILL_ARGB[opts.fillName]!);
      reg.fillIds.set(opts.fillName, fillId);
    }
  } else if (opts.headerBg) {
    fillId = 2;
  }
  const numFmtId = opts.currency && Object.hasOwn(CURRENCY_NUM_FMT, opts.currency.symbol)
    ? CURRENCY_NUM_FMT[opts.currency.symbol]!.id
    : 0;
  const key = `${fontId}:${fillId}:${numFmtId}`;
  const hit = reg.xfMap.get(key);
  if (hit !== undefined) return hit;
  const idx = reg.xfList.length;
  reg.xfList.push({ fontId, fillId, numFmtId });
  reg.xfMap.set(key, idx);
  return idx;
}

function buildStylesXml(reg: StyleRegistry): string {
  const numFmts = Object.values(CURRENCY_NUM_FMT)
    .map((f) => `<numFmt numFmtId="${f.id}" formatCode="${escapeXml(f.code)}"/>`)
    .join('');
  const fills = reg.fillList
    .map((entry) => {
      if (entry === 'none') return '<fill><patternFill patternType="none"/></fill>';
      if (entry === 'gray125') return '<fill><patternFill patternType="gray125"/></fill>';
      return `<fill><patternFill patternType="solid"><fgColor rgb="${entry}"/><bgColor indexed="64"/></patternFill></fill>`;
    })
    .join('');
  const xfs = reg.xfList
    .map(
      (x) =>
        `<xf numFmtId="${x.numFmtId}" fontId="${x.fontId}" fillId="${x.fillId}" borderId="0" xfId="0"${
          x.numFmtId ? ' applyNumberFormat="1"' : ''
        }${x.fontId ? ' applyFont="1"' : ''}${x.fillId ? ' applyFill="1"' : ''}/>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="${Object.keys(CURRENCY_NUM_FMT).length}">${numFmts}</numFmts>
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="${reg.fillList.length}">${fills}</fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="${reg.xfList.length}">${xfs}</cellXfs>
</styleSheet>`;
}

function buildWorksheetXml(sheet: SpreadsheetExportSheet, reg: StyleRegistry): string {
  const { rows, hasHeader = true, fills = null } = sheet;
  const evaluated = evaluateTable(rows);
  const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const colWidths = Array<number>(colCount).fill(10);

  const rowXmls: string[] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    const cellXmls: string[] = [];
    for (let c = 0; c < row.length; c++) {
      const raw = row[c] ?? '';
      const fillName = fillAt(fills, r, c);
      const isHeaderRow = hasHeader && r === 0;
      const ref = `${columnLetters(c)}${r + 1}`;
      const evalResult = evaluated[r]?.[c];

      if (isFormulaText(raw) && evalResult && 'value' in evalResult) {
        const s = styleIndexFor(reg, {
          bold: isHeaderRow,
          fillName,
          headerBg: isHeaderRow,
          currency: evalResult.currency ?? null,
        });
        const formula = escapeXml(toExcelFormula(raw, rows.length));
        const shownLen = String(evalResult.value).length + (evalResult.currency ? 2 : 0);
        colWidths[c] = Math.min(48, Math.max(colWidths[c] ?? 10, shownLen + 3));
        cellXmls.push(`<c r="${ref}"${s ? ` s="${s}"` : ''}><f>${formula}</f><v>${evalResult.value}</v></c>`);
        continue;
      }

      const num = cellNumber(raw);
      // Preserve leading-zero strings like "001" as text rather than numeric 1.
      const keepAsText = /^0\d+/.test(raw.trim());
      if (num !== null && !keepAsText) {
        const currency = cellCurrency(raw);
        const s = styleIndexFor(reg, {
          bold: isHeaderRow,
          fillName,
          headerBg: isHeaderRow,
          currency,
        });
        colWidths[c] = Math.min(48, Math.max(colWidths[c] ?? 10, raw.length + 3));
        cellXmls.push(`<c r="${ref}"${s ? ` s="${s}"` : ''}><v>${num}</v></c>`);
        continue;
      }

      const s = styleIndexFor(reg, {
        bold: isHeaderRow,
        fillName,
        headerBg: isHeaderRow,
      });
      if (raw === '' && s === 0) continue;
      const longestLine = raw.split('\n').reduce((m, line) => Math.max(m, line.length), 0);
      colWidths[c] = Math.min(48, Math.max(colWidths[c] ?? 10, longestLine + 3));
      if (raw === '') {
        cellXmls.push(`<c r="${ref}" s="${s}"/>`);
      } else {
        const preserve = /^\s|\s$|\n/.test(raw) ? ' xml:space="preserve"' : '';
        cellXmls.push(
          `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ''}><is><t${preserve}>${escapeXml(raw)}</t></is></c>`,
        );
      }
    }
    if (cellXmls.length > 0) {
      rowXmls.push(`<row r="${r + 1}">${cellXmls.join('')}</row>`);
    }
  }

  const colsXml = colWidths.length
    ? `<cols>${colWidths
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
        .join('')}</cols>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowXmls.join('')}</sheetData>
</worksheet>`;
}

/** Build a valid OOXML `.xlsx` archive containing one or more worksheets. */
export async function buildXlsxBytes(sheets: readonly SpreadsheetExportSheet[]): Promise<Uint8Array> {
  const safeSheets = sheets.length > 0 ? sheets : [{ name: 'Sheet 1', rows: [['']] }];
  const names = uniqueSheetNames(safeSheets.map((s) => s.name));
  const reg = createStyleRegistry();
  const zip = new JSZip();

  const sheetOverrides: string[] = [];
  const wbSheets: string[] = [];
  const wbRels: string[] = [];

  for (let i = 0; i < safeSheets.length; i++) {
    const idx = i + 1;
    const xml = buildWorksheetXml(safeSheets[i]!, reg);
    zip.file(`xl/worksheets/sheet${idx}.xml`, xml);
    sheetOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
    wbSheets.push(`<sheet name="${escapeXml(names[i]!)}" sheetId="${idx}" r:id="rId${idx}"/>`);
    wbRels.push(
      `<Relationship Id="rId${idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx}.xml"/>`,
    );
  }

  const stylesRelId = safeSheets.length + 1;
  wbRels.push(
    `<Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  );

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetOverrides.join('')}
</Types>`,
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${wbSheets.join('')}</sheets>
</workbook>`,
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${wbRels.join('')}
</Relationships>`,
  );

  zip.file('xl/styles.xml', buildStylesXml(reg));

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

function tablesToSheets(tables: readonly ExtractedTable[], baseTitle: string): SpreadsheetExportSheet[] {
  if (tables.length === 1) {
    return [{ name: baseTitle || 'Sheet 1', rows: tables[0]!.rows, hasHeader: tables[0]!.hasHeader, fills: tables[0]!.fills }];
  }
  return tables.map((t, i) => ({
    name: `Table ${i + 1}`,
    rows: t.rows,
    hasHeader: t.hasHeader,
    fills: t.fills,
  }));
}

/** Export one table grid as a `.csv` file. */
export async function exportTableCsv(
  grid: readonly (readonly string[])[],
  title?: string,
): Promise<void> {
  const csv = buildCsvFromGrid(grid);
  const name = `${slugify(title || 'spreadsheet') || 'spreadsheet'}.csv`;
  await saveBulkBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name);
}

/** Export one or more tables as an Excel `.xlsx` workbook. */
export async function exportTableXlsx(
  sheets: readonly SpreadsheetExportSheet[],
  title?: string,
): Promise<void> {
  const bytes = await buildXlsxBytes(sheets);
  const name = `${slugify(title || 'spreadsheet') || 'spreadsheet'}.xlsx`;
  await saveBulkBlob(
    new Blob([bytes.buffer as ArrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    name,
  );
}

/** Export the first table of a note as `.csv`. */
export async function exportSingleCsv(note: LocalNote): Promise<void> {
  const tables = extractMarkdownTables(note.body ?? '');
  if (tables.length === 0) return;
  await exportTableCsv(tables[0]!.rows, note.title);
}

/** Export all tables of a note (one worksheet per table) as `.xlsx`. */
export async function exportSingleXlsx(note: LocalNote): Promise<void> {
  const tables = extractMarkdownTables(note.body ?? '');
  if (tables.length === 0) return;
  await exportTableXlsx(tablesToSheets(tables, note.title), note.title);
}
