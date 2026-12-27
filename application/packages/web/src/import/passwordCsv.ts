import { serializeLoginBody } from '../loginBody';
import { domainFromUrlString } from '../favicon';
import i18n from '../i18n';
import { normalizeTag } from '../notesRepo';
import { epochMs, stripBom } from './importHelpers';
import { parseKeePassXml } from './keepassXml';
import { readArchiveEntry } from './safariArchive';
import type { Importer, ImporterId, ImportedNote, ParsedImport } from './types';
import { withBareLinks } from './bareLinks';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:passwordCsv.${key}`, options);

/**
 * Browser password import adapter.
 *
 * Chrome, Edge, Brave, Opera, Vivaldi, Firefox and Safari all export
 * their saved passwords as a flat .csv with one row per login, so one
 * adapter reads all of them: the header row decides which columns to
 * take. Every row becomes a PN 'login' vault item.
 *
 * Two inputs, one parser: the bare .csv, or the .zip Safari's
 * "Export Browsing Data to File" writes around it. That archive can also
 * hold the bookmarks export, so `Passwords.csv` is picked by name.
 *
 * The three header shapes, verbatim:
 *   Chromium  name,url,username,password,note
 *             ("note" arrived in Chrome 108 - older exports have four
 *             columns and still parse)
 *   Firefox   url,username,password,httpRealm,formActionOrigin,guid,
 *             timeCreated,timeLastUsed,timePasswordChanged
 *   Safari    Title,URL,Username,Password,Notes,OTPAuth
 *
 * Firefox is the only one that carries dates (epoch milliseconds) and
 * the only one with no title column, so its titles are derived from the
 * site address. Safari is the only one that carries a TOTP key, as the
 * otpauth:// URI that `parseTotpInput` already reads.
 *
 *   KeePassXC Group,Title,Username,Password,URL,Notes,TOTP,Icon,
 *             Last Modified,Created
 *             (real export, keepassxc-cli 2.8.0, 2026-11-12: `Group` is the
 *             whole path from the database root, the Recycle Bin rows are in
 *             the file, the dates are ISO 8601, `TOTP` is an otpauth:// URI)
 *
 * Another password manager that exports CSV is one more alias in COLUMNS
 * and one more `csvImporter` row, not a new adapter: the same parser stands
 * behind every card, each with its own id and source tag.
 */

/** Header cell names each source writes, lowercased and trimmed. */
const COLUMNS = {
  // KeePass 2's CSV (1.x): Account, Login Name, Password, Web Site, Comments.
  title: ['name', 'title', 'account'],
  url: ['url', 'web site'],
  username: ['username', 'login name'],
  password: ['password'],
  notes: ['note', 'notes', 'comments'],
  totp: ['otpauth', 'totp'],
  created: ['timecreated', 'created'],
  changed: ['timepasswordchanged', 'last modified'],
  // KeePassXC's group path, root first. Its parts become tags, as a
  // foreign Bitwarden file's folders do.
  group: ['group'],
} as const;

type Field = keyof typeof COLUMNS;

/** Column index per field. -1 when this export has no such column. */
type ColumnMap = Record<Field, number>;

/** KeePassXC names its recycle bin this in English; a translated name
 *  imports as a tag, which is visible and harmless. */
const RECYCLE_BIN = 'recycle bin';

export const passwordCsvImporter: Importer = csvImporter({
  id: 'browser-passwords',
  label: 'Browser passwords',
  description:
    'The passwords .csv from Chrome, Edge, Brave, Opera, Vivaldi, Firefox, or Safari, or the .zip Safari writes. Each row becomes a login.',
  accept: '.csv,text/csv,.zip',
  sourceTag: 'browser',
});

// KeePass and KeePassXC write a CSV and a KeePass XML; the XML keeps
// everything (keepassXml.ts), so each card takes both and the extension picks.
export const keepassxcImporter: Importer = csvImporter({
  id: 'keepassxc',
  label: 'KeePassXC',
  description:
    'In KeePassXC: Database > Export > XML File (or CSV File), then drop the file here. Each entry becomes a login, its groups become tags, and the Recycle Bin stays behind.',
  accept: '.xml,text/xml,application/xml,.csv,text/csv',
  sourceTag: 'keepassxc',
  xml: 'keepassxc',
});

export const keepassImporter: Importer = csvImporter({
  id: 'keepass',
  label: 'KeePass',
  description:
    'In KeePass: File > Export > KeePass XML (2.x), then drop the .xml file here. Each entry becomes a login, its groups become tags, and the Recycle Bin stays behind.',
  accept: '.xml,text/xml,application/xml,.csv,text/csv',
  sourceTag: 'keepass',
  xml: 'keepass',
});

function csvImporter(meta: { id: ImporterId; label: string; description: string; accept: string; sourceTag: string; xml?: 'keepass' | 'keepassxc' }): Importer {
  const { xml, ...rest } = meta;
  return {
    ...rest,
    enabled: true,
    // A KeePass secure note is Markdown: its bare links are made after the
    // parse (bareLinks.ts).
    parse: withBareLinks((file: File, onProgress?: (msg: string) => void) =>
      xml && /\.xml$/i.test(file.name) ? parseKeePassXml(file, xml, onProgress) : parsePasswordCsv(file, meta.id, onProgress)),
  };
}

async function parsePasswordCsv(file: File, source: ImporterId, onProgress?: (msg: string) => void): Promise<ParsedImport> {
  onProgress?.(i18n.t('importExport:status.readingFile'));
  const text = stripBom(
    /\.zip$/i.test(file.name)
      ? await readArchiveEntry(file, 'Passwords.csv', /\.csv$/i)
      : await file.text()
  );
  if (!text.trim()) {
    throw new Error(msg('emptyFile'));
  }

  onProgress?.(msg('readingColumns'));
  const rows = csvRows(text);
  const header = (rows.shift() ?? []).map((c) => c.trim().toLowerCase());
  const columns = resolveColumns(header);

  if (columns.password < 0 || (columns.url < 0 && columns.username < 0)) {
    throw new Error(msg('noPasswordColumn'));
  }

  onProgress?.(msg('convertingLogins'));
  const notes: ImportedNote[] = [];
  const warnings: string[] = [];
  const transforms: string[] = [];

  let derivedTitles = 0;
  let totpCount = 0;
  let datedCount = 0;
  let noPassword = 0;
  let recycled = 0;

  for (const row of rows) {
    // Trailing newlines and blank separator lines both land here.
    if (row.every((c) => !c.trim())) continue;

    // The first part is the database's root group, which every entry
    // shares, so it says nothing.
    const groups = cell(row, columns.group).split('/').map((g) => g.trim()).filter(Boolean).slice(1);
    if (groups[0]?.toLowerCase() === RECYCLE_BIN) {
      recycled++;
      continue;
    }
    const tags: string[] = [];
    for (const g of groups) {
      const tag = normalizeTag(g);
      if (tag && !tags.includes(tag)) tags.push(tag);
    }

    const url = cell(row, columns.url);
    const username = cell(row, columns.username);
    // A password and a TOTP secret are taken byte for byte: a space at
    // either end is part of the secret, and trimming it locked the user out.
    const password = rawCell(row, columns.password);
    const totp = rawCell(row, columns.totp);
    if (!password) noPassword++;
    if (totp) totpCount++;

    let title = cell(row, columns.title);
    if (!title) {
      title = domainFromUrlString(url) || username;
      if (title) derivedTitles++;
    }

    const created = isoFromStamp(cell(row, columns.created));
    const changed = isoFromStamp(cell(row, columns.changed));
    if (created || changed) datedCount++;
    const now = new Date().toISOString();

    notes.push({
      title,
      body: serializeLoginBody({
        url,
        username,
        password,
        // Windows apps (KeePassXC, Chrome) write CRLF inside a quoted note;
        // a stray \r would show in the note. A password is never touched.
        notes: cell(row, columns.notes).replace(/\r\n?/g, '\n'),
        totp,
      }),
      tags,
      createdAt: created ?? changed ?? now,
      updatedAt: changed ?? created ?? now,
      type: 'login',
    });
  }

  if (notes.length === 0) {
    throw new Error(msg('noLogins'));
  }

  const writer = detectSource(header);
  if (writer) transforms.push(msg('readAs', { source: writer }));
  transforms.push(i18n.t('importLog:shared.importedLogins', { count: notes.length }));
  if (derivedTitles > 0) {
    transforms.push(
      msg('namedAfterSite', { count: derivedTitles })
    );
  }
  if (datedCount > 0) {
    transforms.push(
      msg('keptDates', { count: datedCount })
    );
  }
  if (totpCount > 0) {
    transforms.push(
      i18n.t('importLog:shared.keptTotp', { count: totpCount })
    );
  }

  const tagged = notes.filter((n) => n.tags.length > 0).length;
  if (tagged > 0) {
    transforms.push(i18n.t('importLog:shared.tags', { count: tagged }));
  }
  if (recycled > 0) {
    transforms.push(msg('skippedRecycleBin', { count: recycled }));
  }

  if (noPassword > 0) {
    warnings.push(
      msg('noPassword', { count: noPassword })
    );
  }

  return {
    notes,
    warnings,
    transforms,
    source,
  } satisfies ParsedImport;
}

type InspectRecord = (row: string[], number: number, quoted: number[], delimiter: string) => void;

/**
 * A password manager's CSV as a lowercased header and its non-blank rows,
 * through the same parser as the browser files (BOM, quotes, newlines inside
 * a field, the delimiter Excel may have swapped in).
 */
export async function readCsvTable(file: File, inspect?: InspectRecord): Promise<{ header: string[]; rows: string[][]; col: (name: string) => number }> {
  const text = stripBom(await file.text());
  const allRows = text.trim() ? csvRows(text, inspect) : [];
  const header = (allRows[0] ?? []).map((c) => c.trim().toLowerCase());
  const colIndex = new Map<string, number>();
  for (let i = 0; i < header.length; i++) {
    const h = header[i]!;
    if (!colIndex.has(h)) colIndex.set(h, i);
  }
  const rows: string[][] = [];
  for (let i = 1; i < allRows.length; i++) {
    const r = allRows[i]!;
    for (let j = 0; j < r.length; j++) {
      if (r[j]!.trim()) {
        rows.push(r);
        break;
      }
    }
  }
  return {
    header,
    rows,
    col: (name) => colIndex.get(name) ?? -1,
  };
}

/** Parse any RFC 4180 CSV/TSV string into rows, auto-sniffing `,`, `;`, or `\t` unless `delimiter` is given. */
export function parseCsvRows(text: string, delimiter?: string, onField?: (field: string) => void): string[][] {
  const clean = stripBom(text);
  if (!clean.trim()) return [];
  const sep = delimiter ?? sniffDelimiter(clean);
  return parseCsv(clean, sep, false, undefined, onField);
}

/** A CSV document as rows of fields, with the delimiter sniffed from the
 *  header. KeePass 2 writes a quote inside a field as `\"` and a backslash
 *  as `\\` (the KeePass 1.x CSV form), not as a doubled quote, so its header
 *  turns those escapes on; the header itself holds neither. */
function csvRows(text: string, inspect?: InspectRecord): string[][] {
  const delimiter = sniffDelimiter(text);
  const header = (parseCsv(firstLine(text), delimiter, false)[0] ?? []).map((c) => c.trim().toLowerCase());
  return parseCsv(text, delimiter, detectSource(header) === 'KeePass', inspect);
}

/** Split a CSV document into rows of fields, per RFC 4180: quoted
 *  fields, doubled quotes inside them, and delimiters or newlines
 *  inside them. With `backslashEscapes`, `\"` and `\\` inside a quoted
 *  field are one quote and one backslash. Slices runs directly instead
 *  of char-by-char concatenation so 25 MB exports parse in <100 ms. */
function parseCsv(text: string, delimiter: string, backslashEscapes: boolean, inspect?: InspectRecord, onField?: (field: string) => void): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  const sepCode = delimiter.charCodeAt(0);
  const len = text.length;
  let field = '';
  let segStart = 0;
  const quotedFields: number[] = [];
  let quoted = false;
  let atFieldStart = true;

  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);

    if (quoted) {
      if (backslashEscapes && c === 92 /* \ */) {
        const next = text.charCodeAt(i + 1);
        if (next === 34 /* " */ || next === 92 /* \ */) {
          if (i > segStart) field += text.slice(segStart, i);
          field += text[i + 1]!;
          i++;
          segStart = i + 1;
          continue;
        }
      }
      if (c === 34 /* " */) {
        if (i > segStart) field += text.slice(segStart, i);
        if (text.charCodeAt(i + 1) === 34) {
          field += '"';
          i++;
          segStart = i + 1;
        } else {
          quoted = false;
          segStart = i + 1;
        }
      }
      continue;
    }

    // A quote only opens a field at its start, so an apostrophe inside
    // an unquoted password stays a plain character.
    if (c === 34 /* " */ && atFieldStart) {
      if (inspect) quotedFields.push(row.length);
      quoted = true;
      atFieldStart = false;
      segStart = i + 1;
    } else if (c === sepCode) {
      if (i > segStart) field = field ? field + text.slice(segStart, i) : text.slice(segStart, i);
      onField?.(field);
      row.push(field);
      field = '';
      segStart = i + 1;
      atFieldStart = true;
    } else if (c === 10 /* \n */) {
      if (i > segStart) field = field ? field + text.slice(segStart, i) : text.slice(segStart, i);
      onField?.(field);
      row.push(field);
      inspect?.(row, rows.length + 1, quotedFields, delimiter);
      quotedFields.length = 0;
      rows.push(row);
      row = [];
      field = '';
      segStart = i + 1;
      atFieldStart = true;
    } else if (c === 13 /* \r */) {
      if (i > segStart) field = field ? field + text.slice(segStart, i) : text.slice(segStart, i);
      segStart = i + 1;
    } else {
      atFieldStart = false;
    }
  }

  if (len > segStart) field = field ? field + text.slice(segStart, len) : text.slice(segStart, len);
  if (field !== '' || row.length > 0) {
    onField?.(field);
    row.push(field);
    inspect?.(row, rows.length + 1, quotedFields, delimiter);
    rows.push(row);
  }
  return rows;
}

// A quote after any candidate can start a field. Parsing once per guessed
// separator would count commas in a quoted second column of a semicolon file.
function sniffDelimiter(text: string): string {
  const candidates = [',', ';', '\t'];
  const widths: number[][] = [];
  let counts = [0, 0, 0];
  let firstSeparator = '';
  let quoted = false;
  let fieldStart = true;
  let start = 0;
  let i = 0;
  for (; i <= text.length && widths.length < 8; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') i++;
      else if (c === '"') quoted = false;
    } else if (c === '\n' || c === undefined) {
      if (i > start && !(i === start + 1 && text[start] === '\r')) widths.push(counts);
      if (widths.length === 1 && counts.filter(Boolean).length <= 1) break;
      counts = [0, 0, 0];
      start = i + 1;
      fieldStart = true;
    } else {
      quoted = fieldStart && c === '"';
      const index = candidates.indexOf(c);
      fieldStart = index >= 0;
      if (index >= 0) {
        if (widths.length === 0 && !firstSeparator) firstSeparator = c;
        counts[index] = counts[index]! + 1;
      }
    }
  }
  const header = widths[0] ?? counts;
  while (text[i] === '\r' || text[i] === '\n') i++;
  const finalRow = i >= text.length && widths.length > 1 ? widths.at(-1) : undefined;
  let best = ',';
  let bestScore = 0;
  let bestWidth = 0;
  let bestExact = 0;
  for (const [column, candidate] of candidates.entries()) {
    const width = header[column]!;
    if (!width) continue;
    const exact = widths.filter((row) => row[column] === width).length;
    // A short tail can omit trailing cells. Keep a fully consistent comma
    // parse when both widths tie and a header cell contains a semicolon.
    const shortTail = finalRow && finalRow[column]! < width && exact === widths.length - 1;
    const score = exact + (shortTail ? 1 : 0);
    const preferHeader = exact !== bestExact && candidate === firstSeparator
      && !(best === ',' && bestExact === widths.length);
    const preferExact = exact > bestExact && best !== firstSeparator;
    const winsTie = width > bestWidth || (width === bestWidth && (preferHeader || preferExact));
    if (score > bestScore || (score === bestScore && winsTie)) {
      best = candidate;
      bestScore = score;
      bestWidth = width;
      bestExact = exact;
    }
  }
  return best;
}

/** Which browser wrote this, from the columns only it has. Used for the
 *  transform message, so the user can see the file was read as intended. */
function detectSource(header: string[]): string | null {
  if (header.includes('group') && header.includes('last modified')) return 'KeePassXC';
  if (header.includes('login name') && header.includes('web site')) return 'KeePass';
  if (header.includes('timepasswordchanged')) return 'Firefox';
  if (header.includes('otpauth')) return 'Safari';
  if (header.includes('name') && header.includes('url')) return 'Chrome';
  return null;
}

function resolveColumns(header: string[]): ColumnMap {
  const map = {} as ColumnMap;
  for (const field of Object.keys(COLUMNS) as Field[]) {
    map[field] = header.findIndex((cell) => (COLUMNS[field] as readonly string[]).includes(cell));
  }
  return map;
}

function cell(row: string[], index: number): string {
  return rawCell(row, index).trim();
}

function rawCell(row: string[], index: number): string {
  if (index < 0) return '';
  return row[index] ?? '';
}

/** Firefox writes its timestamps as epoch milliseconds, KeePassXC as ISO
 *  8601 in UTC ("2024-03-01T10:00:00Z"); other counts go by their size. */
export function isoFromStamp(raw: string): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (!/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  const d = new Date(epochMs(n));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function firstLine(text: string): string {
  const end = text.indexOf('\n');
  return end < 0 ? text : text.slice(0, end);
}
