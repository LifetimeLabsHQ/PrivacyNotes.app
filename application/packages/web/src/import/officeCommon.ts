/**
 * Shared helpers for the Spreadsheets (.xlsx, .ods, .csv, .tsv) and
 * Documents (.docx, .odt) importers: header sniffing, strict XML parsing,
 * namespace-agnostic DOM walking, OOXML/ODF metadata, safe path resolution,
 * and pipe-table serialization.
 */
import type JSZip from 'jszip';
import { isUntitledStem } from '../exportNames';
import { tableFillMarker } from '../tableDelimiterRow';
import { cleanPath } from './importHelpers';
import { nearestHighlight } from './paletteColor';
import { ImportTooLargeError, zipEntryText } from './zipEntry';

/** OLE2 Compound Document header (legacy .xls/.doc, and encrypted OOXML). */
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

/** True when `bytes` begins with the 8-byte OLE2 Compound File signature. */
export function isOle2Header(bytes: Uint8Array): boolean {
  if (bytes.length < OLE2_MAGIC.length) return false;
  for (let i = 0; i < OLE2_MAGIC.length; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

/** True when `bytes` begins with a ZIP local header, empty archive, or spanned header. */
export function isZipHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

/** Read up to `count` leading bytes of a Blob/File without loading the whole file. */
export async function readHeadBytes(blob: Blob, count = 8): Promise<Uint8Array> {
  const buf = await blob.slice(0, count).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Parse XML strictly: refuses any `<!DOCTYPE` (blocks entity expansion / XXE)
 * and throws `invalidMessage` if the document fails to parse.
 */
export function parseOfficeXml(xml: string, invalidMessage: string): Document {
  if (/<!DOCTYPE\b/i.test(xml)) {
    throw new Error(invalidMessage);
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error(invalidMessage);
  }
  return doc;
}

/** Local tag name without XML namespace prefix (`w:p` -> `p`). */
export function localName(node: Node): string {
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  const ln = el.localName;
  if (ln) return ln;
  const idx = el.tagName.indexOf(':');
  return idx >= 0 ? el.tagName.slice(idx + 1) : el.tagName;
}

/** Direct child elements matching `name` (by local name), or all child elements when omitted. */
export function childElements(parent: ParentNode, name?: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i]!;
    if (child.nodeType !== 1) continue;
    if (!name || localName(child) === name) out.push(child as Element);
  }
  return out;
}

/** First direct child element matching `name` (by local name). */
export function firstChild(parent: ParentNode, name: string): Element | null {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i]!;
    if (child.nodeType === 1 && localName(child) === name) return child as Element;
  }
  return null;
}

/** Descendant elements matching `name` (by local name), in document order. */
export function descendants(parent: ParentNode, name: string): Element[] {
  const out: Element[] = [];
  const all = (parent as Element | Document).getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i]!;
    if (localName(el) === name) out.push(el);
  }
  return out;
}

/** Attribute value matched by local name (handles any namespace prefix). */
export function attr(el: Element, name: string): string | null {
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i]!;
    const ln = a.localName || (a.name.includes(':') ? a.name.slice(a.name.indexOf(':') + 1) : a.name);
    if (ln === name) return a.value;
  }
  return null;
}

// Only open known containers. A nested table owns its rows and must not contribute them twice.
export function* wrappedChildren(parent: Element, name: string, containers: readonly string[]): Generator<Element> {
  const todo = childElements(parent).reverse();
  while (todo.length) {
    const el = todo.pop()!;
    const tag = localName(el);
    if (tag === name) yield el;
    else if (containers.includes(tag)) {
      const children = childElements(el);
      for (let i = children.length - 1; i >= 0; i--) todo.push(children[i]!);
    }
  }
}

export function odfRows(table: Element): Generator<Element> {
  return wrappedChildren(table, 'table-row', ['table-header-rows', 'table-row-group', 'table-rows']);
}

export function odfValue(cell: Element): string {
  return attr(cell, 'string-value') || attr(cell, 'date-value') || attr(cell, 'time-value') ||
    attr(cell, 'boolean-value')?.toUpperCase() || attr(cell, 'value') || '';
}

export function unsupportedOdfCell(cell: Element, format: 'ods' | 'odt'): boolean {
  return childElements(cell).some((el) => {
    const tag = localName(el);
    if (tag !== 'p') return ['frame', 'object', 'object-ole', 'table', 'list'].includes(tag) || Boolean(el.textContent?.trim());
    // A paragraph can have both readable text and an embedded object.
    return descendants(el, 'frame').some((frame) =>
      format === 'ods' || firstChild(frame, 'object') || firstChild(frame, 'object-ole') ||
      (!firstChild(frame, 'text-box') && !firstChild(frame, 'image')));
  });
}

export function odfCount(el: Element, name: string): number {
  return Math.max(1, Number.parseInt(attr(el, name) ?? '1', 10) || 1);
}

/** Look up an entry in a zip by normalized path, falling back to case-insensitive match. */
export function findZipEntry(zip: JSZip, target: string): JSZip.JSZipObject | null {
  const norm = cleanPath(target);
  if (!norm) return null;
  const direct = zip.file(norm);
  if (direct && !direct.dir) return direct;
  const lower = norm.toLowerCase();
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const cleaned = cleanPath(name);
    if (cleaned && cleaned.toLowerCase() === lower) return entry;
  }
  return null;
}

/** True when an ODF package's `META-INF/manifest.xml` marks any file as encrypted. */
export async function isOdfEncrypted(zip: JSZip): Promise<boolean> {
  const entry = findZipEntry(zip, 'META-INF/manifest.xml');
  if (!entry) return false;
  const xml = await zipEntryText(entry);
  if (/<!DOCTYPE\b/i.test(xml)) return false;
  return /encryption-data\b/i.test(xml);
}

/** Parse a date string from document metadata, returning null if missing or invalid. */
function parseValidDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  if (year < 1970 || year > 2100) return null;
  return d.toISOString();
}

export function readOoxmlDates(zip: JSZip, fallbackIso: string) {
  return readOfficeDates(zip, fallbackIso, 'docProps/core.xml', 'created', 'modified');
}

export function readOdfDates(zip: JSZip, fallbackIso: string) {
  return readOfficeDates(zip, fallbackIso, 'meta.xml', 'creation-date', 'date');
}

async function readOfficeDates(
  zip: JSZip,
  fallbackIso: string,
  path: string,
  createdTag: string,
  modifiedTag: string,
): Promise<{ createdAt: string; updatedAt: string }> {
  const entry = findZipEntry(zip, path);
  const fallback = { createdAt: fallbackIso, updatedAt: fallbackIso };
  if (!entry) return fallback;
  try {
    const doc = parseOfficeXml(await zipEntryText(entry), path);
    const created = parseValidDate(descendants(doc, createdTag)[0]?.textContent);
    const modified = parseValidDate(descendants(doc, modifiedTag)[0]?.textContent);
    return {
      createdAt: created ?? modified ?? fallbackIso,
      updatedAt: modified ?? created ?? fallbackIso,
    };
  } catch (err) {
    if (err instanceof ImportTooLargeError) throw err;
    return fallback;
  }
}

/** Resolve an internal OOXML relationship target relative to `baseDir` (e.g. `xl` or `word`). */
function resolveOoxmlTarget(baseDir: string, rawTarget: string): string | null {
  const trimmed = rawTarget.trim().replace(/\\/g, '/');
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return cleanPath(trimmed);
  const parts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  for (const seg of trimmed.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.length > 0 ? parts.join('/') : null;
}

export interface OoxmlRel {
  target: string;
  external: boolean;
  type: string;
}

/** Parse an OOXML `.rels` file into a map of `Id -> { target, external, type }`. */
export async function parseOoxmlRels(
  zip: JSZip,
  relsPath: string,
  baseDir: string,
): Promise<Map<string, OoxmlRel>> {
  const map = new Map<string, OoxmlRel>();
  const entry = findZipEntry(zip, relsPath);
  if (!entry) return map;
  try {
    const xml = await zipEntryText(entry);
    if (/<!DOCTYPE\b/i.test(xml)) return map;
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return map;
    for (const rel of descendants(doc, 'Relationship')) {
      const id = attr(rel, 'Id');
      const rawTarget = attr(rel, 'Target');
      if (!id || !rawTarget) continue;
      const mode = attr(rel, 'TargetMode') ?? '';
      const external = mode.toLowerCase() === 'external';
      const type = attr(rel, 'Type') ?? '';
      if (external) {
        map.set(id, { target: rawTarget.trim(), external: true, type });
      } else {
        const resolved = resolveOoxmlTarget(baseDir, rawTarget);
        if (resolved) map.set(id, { target: resolved, external: false, type });
      }
    }
  } catch (err) {
    if (err instanceof ImportTooLargeError) throw err;
    /* ignore unreadable rels */
  }
  return map;
}

/** Best-effort ISO timestamp from a File's `lastModified`, else now. */
export function fileFallbackIso(file: { lastModified?: number }): string {
  const ms = file.lastModified;
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

/** Derive a note title from a file name, returning `''` for default "Untitled" stems. */
export function titleFromFileName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? '';
  const stem = base.replace(/\.[^.]+$/, '').trim();
  return isUntitledStem(stem) ? '' : stem;
}

/** Map a CSS hex/rgb color (or OOXML 6/8-digit RGB like `FFFF00` / `FFFFFF00`) to a lowercase CELL_FILLS name. */
export function colorToCellFill(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let css = raw.trim();
  if (!css || css.toLowerCase() === 'auto' || css.toLowerCase() === 'transparent') return null;
  if (/^[0-9a-fA-F]{8}$/.test(css)) {
    // OOXML ARGB (e.g. FFDBEAFE): alpha is first two hex digits.
    const alpha = parseInt(css.slice(0, 2), 16);
    if (alpha < 26) return null;
    css = `#${css.slice(2)}`;
  } else if (/^[0-9a-fA-F]{6}$/.test(css)) {
    css = `#${css}`;
  }
  const direct = nearestHighlight(css);
  if (direct) return direct.name.toLowerCase();

  // Office apps often use very light pastel table fills (e.g. #DBEAFE, #DCFCE7, #E8F0FE)
  // whose lightness sits just above nearestHighlight's 0.92 white cutoff. Preserve clearly
  // tinted pastels (chroma >= 18) while still ignoring white and near-white neutral grays.
  const hex = /^#([0-9a-fA-F]{6})$/.exec(css)?.[1];
  if (hex) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min >= 18) {
      // Deepen lightness to ~0.80 while keeping exact hue and boosting chroma out of the pastel gray zone.
      const mid = (max + min) / 2;
      const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(204 + (v - mid) * 2)));
      const hit = nearestHighlight(`rgb(${clamp(r)}, ${clamp(g)}, ${clamp(b)})`);
      if (hit) return hit.name.toLowerCase();
    }
  }
  return null;
}

export type ColAlign = 'left' | 'center' | 'right' | null;

/** Format a rectangular table of already-escaped cell strings into a GFM pipe table + optional fill marker. */
export function buildPipeTable(
  rows: readonly (readonly string[])[],
  options?: {
    alignments?: readonly ColAlign[];
    fills?: readonly (readonly (string | null)[])[];
  },
): string {
  if (rows.length === 0) return '';
  let colCount = 1;
  for (const row of rows) colCount = Math.max(colCount, row.length);
  const alignments = options?.alignments ?? [];

  const formatRow = (row: readonly string[]): string => {
    const cells: string[] = [];
    for (let c = 0; c < colCount; c++) {
      cells.push(row[c] ?? '');
    }
    return `| ${cells.join(' | ')} |`;
  };

  const delimCells: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const align = alignments[c] ?? null;
    if (align === 'center') delimCells.push(':---:');
    else if (align === 'right') delimCells.push('---:');
    else if (align === 'left') delimCells.push(':---');
    else delimCells.push('---');
  }

  const lines: string[] = [formatRow(rows[0]!), `| ${delimCells.join(' | ')} |`];
  for (let r = 1; r < rows.length; r++) {
    lines.push(formatRow(rows[r]!));
  }

  if (options?.fills) {
    const normalizedFills = options.fills.map((row) => {
      const out: (string | null)[] = [];
      for (let c = 0; c < colCount; c++) out.push(row[c] ?? null);
      return out;
    });
    const marker = tableFillMarker(normalizedFills);
    if (marker) lines.push(marker);
  }

  return lines.join('\n');
}
