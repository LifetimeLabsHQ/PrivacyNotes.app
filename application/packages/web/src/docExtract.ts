/**
 * Pure, lazy plain-text extraction for rich document attachments (.docx, .odt, .rtf).
 * Reuses the strict ZIP/XML guards from the Documents importer so untrusted files
 * cannot expand entities, overflow the stack, or blow RAM.
 */
import type JSZip from 'jszip';
import {
  attr,
  childElements,
  descendants,
  findZipEntry,
  firstChild,
  isOdfEncrypted,
  isOle2Header,
  isZipHeader,
  localName,
  odfCount,
  odfRows,
  odfValue,
  parseOfficeXml,
  wrappedChildren,
} from './import/officeCommon';
import { ImportBudget, ImportFileError, ImportTooLargeError, zipEntryText } from './import/zipEntry';
import { openZip } from './import/zipOpen';

/** Maximum compressed size for ZIP-based documents (.docx, .odt) opened in the viewer. */
export const DOC_VIEW_MAX_BYTES = 20 * 1024 * 1024;

/** Streaming head cap for linear RTF files so huge embedded-image RTFs stay responsive. */
export const RTF_READ_MAX_BYTES = 4 * 1024 * 1024;

/** Maximum extracted characters kept in the viewer. */
export const DOC_VIEW_MAX_CHARS = 500_000;

/** Maximum extracted characters inserted into a note via the chip action. */
export const DOC_INSERT_MAX_CHARS = 128_000;

const DOC_ZIP_BUDGET_BYTES = 50 * 1024 * 1024;
const DOC_ZIP_MAX_ENTRIES = 5_000;
const DOC_XML_MAX_BYTES = 20 * 1024 * 1024;
const RTF_MAX_DEPTH = 512;
const ODT_COL_REPEAT_CAP = 64;
const ODT_LIST_NEST_CAP = 64;

export type ExtractedDoc =
  | { kind: 'ok'; text: string; truncated: boolean; totalBytes: number }
  | { kind: 'encrypted' }
  | { kind: 'tooLarge'; totalBytes: number }
  | { kind: 'unsupported' };

/* ------------------------------------------------------------------ */
/* Format sniffing                                                     */
/* ------------------------------------------------------------------ */

/** True when `bytes` begins with an RTF header (`{\rtf`), allowing a BOM or leading spaces. */
function isRtfHeader(bytes: Uint8Array): boolean {
  let i = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && i < 32 && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) {
    i++;
  }
  return (
    i + 5 <= bytes.length &&
    bytes[i] === 0x7b && // {
    bytes[i + 1] === 0x5c && // \
    bytes[i + 2] === 0x72 && // r
    bytes[i + 3] === 0x74 && // t
    bytes[i + 4] === 0x66 // f
  );
}

/** Whether a filename or MIME points to RTF so callers can stream a bounded head instead of buffering the whole file. */
export function looksLikeRtf(mime: string, name: string): boolean {
  const type = mime.split(';')[0]!.trim().toLowerCase();
  if (type === 'text/rtf' || type === 'application/rtf') return true;
  return /\.rtf$/i.test(name.trim());
}

/* ------------------------------------------------------------------ */
/* RTF plain-text extractor                                            */
/* ------------------------------------------------------------------ */

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'objdata', 'objclass',
  'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
  'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'pgdsctbl', 'themedata',
  'colorschememapping', 'datastore', 'latentstyles', 'xmlnstbl', 'mmathPr', 'fldinst',
  'datafield', 'bkmkstart', 'bkmkend', 'xe', 'tc', 'rxe', 'private', 'shpinst',
  'shppict', 'nonshppict',
]);

const RTF_SPECIAL_WORDS = new Map<string, string>([
  ['par', '\n'],
  ['line', '\n'],
  ['page', '\n\n'],
  ['tab', '\t'],
  ['emdash', '\u2014'],
  ['endash', '\u2013'],
  ['lquote', '\u2018'],
  ['rquote', '\u2019'],
  ['ldblquote', '\u201c'],
  ['rdblquote', '\u201d'],
  ['bullet', '\u2022'],
  ['enspace', '\u2002'],
  ['emspace', '\u2003'],
  ['qmspace', '\u2005'],
]);

const RTF_CODEPAGES = new Map<number, string>([
  [874, 'windows-874'],
  [932, 'shift_jis'],
  [936, 'gbk'],
  [949, 'euc-kr'],
  [950, 'big5'],
  [1250, 'windows-1250'],
  [1251, 'windows-1251'],
  [1252, 'windows-1252'],
  [1253, 'windows-1253'],
  [1254, 'windows-1254'],
  [1255, 'windows-1255'],
  [1256, 'windows-1256'],
  [1257, 'windows-1257'],
  [1258, 'windows-1258'],
  [10000, 'macintosh'],
  [65001, 'utf-8'],
]);

function makeDecoder(label: string): TextDecoder {
  try {
    return new TextDecoder(label);
  } catch {
    return new TextDecoder('windows-1252');
  }
}

function hexNibble(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x41 && b <= 0x46) return b - 0x41 + 10;
  if (b >= 0x61 && b <= 0x66) return b - 0x61 + 10;
  return -1;
}

/** Decode RTF bytes to clean plain text, stripping control tables, metadata and embedded binary payloads. */
export function extractRtfText(
  bytes: Uint8Array,
  maxChars = DOC_VIEW_MAX_CHARS,
): { text: string; truncated: boolean } {
  const len = bytes.length;
  const stack: { uc: number; skip: boolean }[] = [{ uc: 1, skip: false }];
  let depth = 0;
  let overflowSkip = 0;
  let decoder = makeDecoder('windows-1252');
  let hexBuf: number[] = [];
  let skipFallback = 0;
  const chunks: string[] = [];
  let outLen = 0;
  let truncated = false;
  let rowCells: string[] | null = null;
  let rowLen = 0;
  let cellBuf = '';

  const cur = () => stack[stack.length - 1]!;
  const isSkipping = () => overflowSkip > 0 || cur().skip;

  const pushText = (s: string) => {
    if (!s || truncated) return;
    if (outLen + s.length > maxChars) {
      chunks.push(s.slice(0, maxChars - outLen));
      outLen = maxChars;
      truncated = true;
      return;
    }
    chunks.push(s);
    outLen += s.length;
  };

  const flushRow = (trailingNewline: boolean) => {
    if (rowCells === null) return;
    const tail = cellBuf.replace(/\s+/g, ' ').trim();
    if (tail) rowCells.push(tail);
    if (rowCells.some(Boolean)) {
      pushText(trailingNewline ? `${rowCells.join(' | ')}\n` : rowCells.join(' | '));
    }
    rowCells = null;
    rowLen = 0;
    cellBuf = '';
  };

  const appendCell = (s: string) => {
    if (!s || truncated) return;
    const sep = rowCells!.length > 0 ? 3 : 0;
    const used = rowLen + sep + cellBuf.length;
    const room = maxChars - outLen;
    if (used + s.length > room) {
      const take = Math.max(0, room - used);
      if (take > 0) cellBuf += s.slice(0, take);
      flushRow(false);
      truncated = true;
      return;
    }
    cellBuf += s;
  };

  const flushHex = () => {
    if (hexBuf.length === 0) return;
    const decoded = decoder.decode(new Uint8Array(hexBuf));
    hexBuf = [];
    if (rowCells !== null) appendCell(decoded);
    else pushText(decoded);
  };

  const emit = (s: string) => {
    flushHex();
    if (rowCells !== null) appendCell(s);
    else pushText(s);
  };

  let i = 0;
  if (len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;

  while (i < len && !truncated) {
    const b = bytes[i]!;

    if (b === 0x7b) { // {
      flushHex();
      skipFallback = 0;
      if (depth >= RTF_MAX_DEPTH) {
        overflowSkip++;
      } else {
        const parent = cur();
        stack.push({ uc: parent.uc, skip: parent.skip });
        depth++;
      }
      i++;
      continue;
    }

    if (b === 0x7d) { // }
      flushHex();
      skipFallback = 0;
      if (overflowSkip > 0) {
        overflowSkip--;
      } else if (stack.length > 1) {
        stack.pop();
        depth--;
      }
      i++;
      continue;
    }

    if (b === 0x0d || b === 0x0a) {
      i++;
      continue;
    }

    if (b === 0x5c) { // \
      i++;
      if (i >= len) break;
      const next = bytes[i]!;

      // Hex escape \'hh: buffer consecutive escapes so multi-byte codepages (UTF-8, CJK) decode intact.
      if (next === 0x27) { // '
        if (i + 2 < len) {
          const hi = hexNibble(bytes[i + 1]!);
          const lo = hexNibble(bytes[i + 2]!);
          i += 3;
          if (hi >= 0 && lo >= 0 && !isSkipping()) {
            if (skipFallback > 0) {
              skipFallback--;
            } else {
              hexBuf.push((hi << 4) | lo);
            }
          }
        } else {
          i++;
        }
        continue;
      }

      flushHex();

      // Ignorable destination group {\*\...}.
      if (next === 0x2a) { // *
        if (stack.length > 1) cur().skip = true;
        i++;
        continue;
      }

      // Escaped literal characters and line break.
      if (next === 0x5c || next === 0x7b || next === 0x7d) {
        i++;
        if (!isSkipping()) {
          if (skipFallback > 0) skipFallback--;
          else emit(String.fromCharCode(next));
        }
        continue;
      }
      if (next === 0x0a || next === 0x0d) {
        i++;
        if (next === 0x0d && i < len && bytes[i] === 0x0a) i++;
        if (!isSkipping()) emit('\n');
        continue;
      }
      if (next === 0x7e) { // \~ non-breaking space
        i++;
        if (!isSkipping()) emit('\u00a0');
        continue;
      }
      if (next === 0x5f) { // \_ non-breaking hyphen
        i++;
        if (!isSkipping()) emit('-');
        continue;
      }
      if (next === 0x2d) { // \- optional hyphen
        i++;
        continue;
      }

      // ASCII control word: [a-zA-Z]+ followed by optional signed integer and optional space delimiter.
      if ((next >= 0x41 && next <= 0x5a) || (next >= 0x61 && next <= 0x7a)) {
        const wordStart = i;
        while (i < len && ((bytes[i]! >= 0x41 && bytes[i]! <= 0x5a) || (bytes[i]! >= 0x61 && bytes[i]! <= 0x7a))) {
          i++;
        }
        // RTF control words are at most 32 ASCII letters; cap the slice to prevent stack overflow on crafted input.
        const word = String.fromCharCode(...bytes.subarray(wordStart, Math.min(i, wordStart + 32)));

        let hasParam = false;
        let param = 0;
        if (i < len && (bytes[i] === 0x2d || (bytes[i]! >= 0x30 && bytes[i]! <= 0x39))) {
          let sign = 1;
          if (bytes[i] === 0x2d) {
            sign = -1;
            i++;
          }
          const numStart = i;
          while (i < len && bytes[i]! >= 0x30 && bytes[i]! <= 0x39) {
            param = param * 10 + (bytes[i]! - 0x30);
            i++;
          }
          hasParam = i > numStart;
          param *= sign;
        }
        if (i < len && bytes[i] === 0x20) i++;

        // \binN skips N raw binary bytes even inside skipped groups so braces inside binary data never desync depth.
        if (word === 'bin') {
          if (hasParam && param > 0) i = Math.min(len, i + param);
          continue;
        }

        if (word === 'ansicpg' && hasParam) {
          const label = RTF_CODEPAGES.get(param);
          if (label) decoder = makeDecoder(label);
          continue;
        }
        if (word === 'mac') {
          decoder = makeDecoder('macintosh');
          continue;
        }
        if (word === 'uc' && hasParam) {
          cur().uc = Math.max(0, Math.min(param, 16));
          continue;
        }

        if (RTF_SKIP_DESTINATIONS.has(word)) {
          if (stack.length > 1) cur().skip = true;
          continue;
        }

        if (isSkipping()) continue;

        if (word === 'u' && hasParam) {
          const code = param < 0 ? param + 65536 : param;
          if (code >= 0 && code <= 0xffff) emit(String.fromCharCode(code));
          skipFallback = cur().uc;
          continue;
        }

        if (word === 'trowd') {
          if (rowCells !== null && (rowCells.length > 0 || cellBuf.trim())) flushRow(true);
          rowCells = [];
          rowLen = 0;
          cellBuf = '';
          continue;
        }
        if (word === 'cell') {
          if (rowCells === null) {
            rowCells = [];
            rowLen = 0;
          }
          const clean = cellBuf.replace(/\s+/g, ' ').trim();
          const sep = rowCells.length > 0 ? 3 : 0;
          const room = maxChars - outLen;
          if (rowLen + sep + clean.length > room) {
            const take = Math.max(0, room - rowLen - sep);
            if (take > 0) rowCells.push(clean.slice(0, take));
            cellBuf = '';
            flushRow(false);
            truncated = true;
            continue;
          }
          rowCells.push(clean);
          rowLen += sep + clean.length;
          cellBuf = '';
          continue;
        }
        if (word === 'row') {
          if (rowCells !== null) flushRow(true);
          else emit('\n');
          continue;
        }

        const mapped = RTF_SPECIAL_WORDS.get(word);
        if (mapped !== undefined) {
          skipFallback = 0;
          emit(mapped);
        }
        continue;
      }

      // Any other single-character control symbol: skip safely.
      i++;
      continue;
    }

    // Plain character byte.
    if (!isSkipping()) {
      if (skipFallback > 0) {
        skipFallback--;
      } else if (b < 0x80) {
        flushHex();
        if (rowCells !== null) appendCell(String.fromCharCode(b));
        else pushText(String.fromCharCode(b));
      } else {
        hexBuf.push(b);
      }
    }
    i++;
  }

  flushHex();
  if (rowCells !== null) flushRow(false);

  return { text: cleanExtractedText(chunks.join('')), truncated };
}

function documentBlocks(maxChars: number) {
  const blocks: string[] = [];
  return {
    charCount: 0,
    truncated: false,
    get separator() { return blocks.length > 0 ? 2 : 0; },
    append(block: string) {
      if (!block || this.truncated) return;
      const sep = this.separator;
      if (this.charCount + sep + block.length > maxChars) {
        const room = Math.max(0, maxChars - this.charCount - sep);
        if (room > 0) blocks.push(block.slice(0, room));
        this.charCount = maxChars;
        this.truncated = true;
        return;
      }
      blocks.push(block);
      this.charCount += sep + block.length;
    },
    result() {
      return { text: cleanExtractedText(blocks.join('\n\n')), truncated: this.truncated };
    },
  };
}

/* ------------------------------------------------------------------ */
/* DOCX plain-text extractor                                           */
/* ------------------------------------------------------------------ */

async function extractDocxText(zip: JSZip, maxChars: number): Promise<{ text: string; truncated: boolean }> {
  const docEntry = findZipEntry(zip, 'word/document.xml');
  if (!docEntry) throw new ImportFileError('missing word/document.xml');
  const doc = parseOfficeXml(await zipEntryText(docEntry, DOC_XML_MAX_BYTES), 'invalid xml');
  const body = descendants(doc, 'body')[0];
  if (!body) return { text: '', truncated: false };

  const output = documentBlocks(maxChars);
  let listLines: string[] = [];
  let listChars = 0;

  const flushList = () => {
    if (listLines.length === 0) return;
    output.append(listLines.join('\n'));
    listLines = [];
    listChars = 0;
  };

  const usedChars = () => output.charCount + (listLines.length > 0 ? output.separator + listChars : 0);
  const nextLimit = () => Math.max(0, maxChars - usedChars()) + 1;

  const readRunText = (run: Element, limit: number): { text: string; hit: boolean } => {
    let out = '';
    for (const ch of childElements(run)) {
      const ln = localName(ch);
      let piece = '';
      if (ln === 't') piece = ch.textContent ?? '';
      else if (ln === 'tab') piece = '\t';
      else if (ln === 'br' || ln === 'cr') piece = '\n';
      else continue;
      if (!piece) continue;
      if (out.length + piece.length >= limit) {
        out += piece.slice(0, Math.max(0, limit - out.length));
        return { text: out, hit: true };
      }
      out += piece;
    }
    return { text: out, hit: false };
  };

  const readParagraph = (
    para: Element,
    limit: number,
  ): { text: string; checkbox: 'checked' | 'unchecked' | null; hit: boolean } => {
    let text = '';
    let checkbox: 'checked' | 'unchecked' | null = null;
    let hit = false;
    const todo = childElements(para).reverse();
    while (todo.length > 0) {
      const ch = todo.pop()!;
      const ln = localName(ch);
      if (ln === 'r') {
        const res = readRunText(ch, Math.max(1, limit - text.length));
        text += res.text;
        if (res.hit || text.length >= limit) {
          hit = true;
          break;
        }
      } else if (ln === 'hyperlink' || ln === 'ins' || ln === 'smartTag') {
        const kids = childElements(ch);
        for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
      } else if (ln === 'sdt') {
        const sdtPr = firstChild(ch, 'sdtPr');
        const cb = sdtPr ? firstChild(sdtPr, 'checkbox') : null;
        if (cb) {
          const checkedEl = firstChild(cb, 'checked');
          const val = checkedEl ? (attr(checkedEl, 'val') ?? '0') : '0';
          checkbox = val === '1' || val === 'true' ? 'checked' : 'unchecked';
          continue;
        }
        const content = firstChild(ch, 'sdtContent');
        if (content) {
          const kids = childElements(content);
          for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
        }
      }
    }
    return { text: text.trim(), checkbox, hit };
  };

  const controls = ['sdt', 'sdtContent'];
  const renderTable = (tbl: Element, limit: number): { text: string; hit: boolean } => {
    const rows: string[] = [];
    let tableLen = 0;
    let tableHit = false;
    for (const tr of wrappedChildren(tbl, 'tr', controls)) {
      if (tableLen >= limit) {
        tableHit = true;
        break;
      }
      const rowBudget = Math.max(1, limit - tableLen - (rows.length > 0 ? 1 : 0));
      const cells: string[] = [];
      let rowLen = 0;
      for (const tc of wrappedChildren(tr, 'tc', controls)) {
        const sep = cells.length > 0 ? 3 : 0;
        const cellLimit = Math.max(1, rowBudget - rowLen - sep);
        const parts: string[] = [];
        let cellLen = 0;
        let cellHit = false;
        for (const p of wrappedChildren(tc, 'p', [...controls, 'tbl', 'tr', 'tc'])) {
          const partSep = parts.length > 0 ? 1 : 0;
          const res = readParagraph(p, Math.max(1, cellLimit - cellLen - partSep));
          if (res.text) {
            const clean = res.text.replace(/\n+/g, ' ');
            parts.push(clean);
            cellLen += partSep + clean.length;
          }
          if (res.hit || cellLen >= cellLimit) {
            cellHit = true;
            break;
          }
        }
        const cellText = parts.join(' ');
        cells.push(cellText);
        rowLen += sep + cellText.length;
        if (cellHit || rowLen >= rowBudget) {
          tableHit = true;
          break;
        }
      }
      if (cells.some(Boolean)) {
        const rowStr = cells.join(' | ');
        tableLen += (rows.length > 0 ? 1 : 0) + rowStr.length;
        rows.push(rowStr);
      }
      if (tableHit || tableLen >= limit) {
        tableHit = true;
        break;
      }
    }
    return { text: rows.join('\n'), hit: tableHit };
  };

  const todo = childElements(body).reverse();
  while (todo.length > 0 && !output.truncated) {
    const el = todo.pop()!;
    const ln = localName(el);
    if (ln === 'sdt') {
      const content = firstChild(el, 'sdtContent');
      if (content) {
        const kids = childElements(content);
        for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
      }
      continue;
    }
    if (ln === 'tbl') {
      flushList();
      if (output.truncated) break;
      const tblRes = renderTable(el, nextLimit());
      if (tblRes.text) output.append(tblRes.text);
      if (tblRes.hit) output.truncated = true;
      continue;
    }
    if (ln !== 'p') continue;

    const pPr = firstChild(el, 'pPr');
    const numPr = pPr ? firstChild(pPr, 'numPr') : null;
    const numIdEl = numPr ? firstChild(numPr, 'numId') : null;
    const numId = numIdEl ? attr(numIdEl, 'val') : null;
    const hasList = Boolean(numPr && numId && numId !== '0');
    const ilvlEl = numPr ? firstChild(numPr, 'ilvl') : null;
    const ilvl = ilvlEl ? Math.min(8, Math.max(0, Number.parseInt(attr(ilvlEl, 'val') ?? '0', 10) || 0)) : 0;

    const { text, checkbox, hit } = readParagraph(el, nextLimit());
    if (!text) {
      if (hit) {
        flushList();
        output.truncated = true;
      }
      continue;
    }

    if (checkbox || hasList) {
      const prefix = checkbox ? `${'  '.repeat(ilvl)}${checkbox === 'checked' ? '[x]' : '[ ]'} ` : `${'  '.repeat(ilvl)}\u2022 `;
      const entry = `${prefix}${text}`;
      listChars += (listLines.length > 0 ? 1 : 0) + entry.length;
      listLines.push(entry);
      if (hit || usedChars() > maxChars) {
        flushList();
        output.truncated = true;
      }
    } else {
      flushList();
      output.append(text);
      if (hit) output.truncated = true;
    }
  }
  flushList();

  return output.result();
}

/* ------------------------------------------------------------------ */
/* ODT plain-text extractor                                            */
/* ------------------------------------------------------------------ */

async function extractOdtText(zip: JSZip, maxChars: number): Promise<{ text: string; truncated: boolean }> {
  const contentEntry = findZipEntry(zip, 'content.xml');
  if (!contentEntry) throw new ImportFileError('missing content.xml');
  const contentDoc = parseOfficeXml(await zipEntryText(contentEntry, DOC_XML_MAX_BYTES), 'invalid xml');
  const textRoot = descendants(contentDoc, 'text')[0];
  if (!textRoot) return { text: '', truncated: false };

  const output = documentBlocks(maxChars);

  const nextLimit = () => Math.max(0, maxChars - output.charCount - output.separator) + 1;

  const readInline = (root: Element, limit: number): { text: string; hit: boolean } => {
    let out = '';
    const push = (piece: string): boolean => {
      if (!piece) return false;
      if (out.length + piece.length >= limit) {
        out += piece.slice(0, Math.max(0, limit - out.length));
        return true;
      }
      out += piece;
      return false;
    };
    const stack: { node: Node; next: number }[] = [{ node: root, next: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const node = top.node;
      if (top.next >= node.childNodes.length) {
        stack.pop();
        continue;
      }
      const child = node.childNodes[top.next++]!;
      if (child.nodeType === 3) {
        if (push(child.nodeValue ?? '')) return { text: out.trim(), hit: true };
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const ln = localName(el);
      if (ln === 's') {
        const spaces = Math.min(odfCount(el, 'c'), 64);
        const room = Math.max(0, limit - out.length);
        if (spaces >= room) {
          out += ' '.repeat(room);
          return { text: out.trim(), hit: true };
        }
        out += ' '.repeat(spaces);
      } else if (ln === 'tab') {
        if (push('\t')) return { text: out.trim(), hit: true };
      } else if (ln === 'line-break') {
        if (push('\n')) return { text: out.trim(), hit: true };
      } else if (ln === 'note-citation' || ln === 'annotation') continue;
      else if (ln === 'frame') {
        const box = firstChild(el, 'text-box');
        if (box) stack.push({ node: box, next: 0 });
      } else {
        stack.push({ node: el, next: 0 });
      }
    }
    return { text: out.trim(), hit: false };
  };

  const readTable = (tableEl: Element, limit: number): { text: string; hit: boolean } => {
    const rows: string[] = [];
    let tableLen = 0;
    let tableHit = false;
    for (const rowEl of odfRows(tableEl)) {
      if (tableLen >= limit) {
        tableHit = true;
        break;
      }
      const rowBudget = Math.max(1, limit - tableLen - (rows.length > 0 ? 1 : 0));
      const cells: string[] = [];
      let rowLen = 0;
      const rawCells = childElements(rowEl).filter((ch) => {
        const ln = localName(ch);
        return ln === 'table-cell' || ln === 'covered-table-cell';
      });
      for (let ci = 0; ci < rawCells.length; ci++) {
        const cellEl = rawCells[ci]!;
        const ln = localName(cellEl);
        const repRaw = Number.parseInt(attr(cellEl, 'number-columns-repeated') ?? '1', 10);
        const repeat = Number.isFinite(repRaw) && repRaw > 1 ? Math.min(repRaw, ODT_COL_REPEAT_CAP) : 1;
        if (ln === 'covered-table-cell') {
          if (ci < rawCells.length - 1) {
            for (let k = 0; k < repeat; k++) {
              const sep = cells.length > 0 ? 3 : 0;
              if (rowLen + sep >= rowBudget) {
                tableHit = true;
                break;
              }
              cells.push('');
              rowLen += sep;
            }
          }
          if (tableHit) break;
          continue;
        }
        const firstSep = cells.length > 0 ? 3 : 0;
        const cellLimit = Math.max(1, rowBudget - rowLen - firstSep);
        const parts: string[] = [];
        let cellLen = 0;
        let cellHit = false;
        for (const p of childElements(cellEl, 'p')) {
          const partSep = parts.length > 0 ? 1 : 0;
          const res = readInline(p, Math.max(1, cellLimit - cellLen - partSep));
          if (res.text) {
            const clean = res.text.replace(/\n+/g, ' ');
            parts.push(clean);
            cellLen += partSep + clean.length;
          }
          if (res.hit || cellLen >= cellLimit) {
            cellHit = true;
            break;
          }
        }
        let text = parts.join(' ');
        if (!text) {
          const rawVal = odfValue(cellEl);
          if (rawVal.length >= cellLimit) {
            text = rawVal.slice(0, cellLimit);
            cellHit = true;
          } else {
            text = rawVal;
          }
        }
        const count = !text && ci === rawCells.length - 1 ? 1 : repeat;
        for (let k = 0; k < count; k++) {
          const sep = cells.length > 0 ? 3 : 0;
          if (rowLen + sep + text.length >= rowBudget) {
            const room = Math.max(0, rowBudget - rowLen - sep);
            if (room > 0) cells.push(text.slice(0, room));
            rowLen = rowBudget;
            tableHit = true;
            break;
          }
          cells.push(text);
          rowLen += sep + text.length;
        }
        if (cellHit || tableHit) {
          tableHit = true;
          break;
        }
      }
      if (cells.some(Boolean)) {
        const rowStr = cells.join(' | ');
        tableLen += (rows.length > 0 ? 1 : 0) + rowStr.length;
        rows.push(rowStr);
      }
      if (tableHit || tableLen >= limit) {
        tableHit = true;
        break;
      }
    }
    return { text: rows.join('\n'), hit: tableHit };
  };

  type ListState = { lines: string[]; len: number; limit: number; hit: boolean };
  const readList = (listEl: Element, depth: number, state: ListState): void => {
    const indent = '  '.repeat(Math.min(depth, 9));
    for (const itemEl of childElements(listEl, 'list-item')) {
      if (state.hit || state.len >= state.limit) {
        state.hit = true;
        return;
      }
      let wroteFirst = false;
      const flat = depth + 1 >= ODT_LIST_NEST_CAP;
      const todo = childElements(itemEl).reverse();
      while (todo.length > 0) {
        if (state.hit || state.len >= state.limit) {
          state.hit = true;
          return;
        }
        const ch = todo.pop()!;
        const ln = localName(ch);
        if (ln === 'p' || ln === 'h') {
          const prefix = wroteFirst ? `${indent}  ` : `${indent}\u2022 `;
          const sep = state.lines.length > 0 ? 1 : 0;
          const lineBudget = Math.max(1, state.limit - state.len - sep - prefix.length);
          const res = readInline(ch, lineBudget);
          if (res.text) {
            const entry = `${prefix}${res.text}`;
            state.lines.push(entry);
            state.len += sep + entry.length;
            wroteFirst = true;
          }
          if (res.hit || state.len >= state.limit) {
            state.hit = true;
            return;
          }
        } else if (ln === 'list' && flat) {
          for (const item of childElements(ch, 'list-item').reverse()) {
            const kids = childElements(item);
            for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
          }
        } else if (ln === 'list') {
          readList(ch, depth + 1, state);
        }
      }
    }
  };

  const todo = childElements(textRoot).reverse();
  while (todo.length > 0 && !output.truncated) {
    const ch = todo.pop()!;
    const ln = localName(ch);
    const box = ln === 'frame' ? firstChild(ch, 'text-box') : null;
    if (ln === 'section' || box) {
      const kids = childElements(box ?? ch);
      for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
      continue;
    }
    if (ln === 'h' || ln === 'p') {
      const res = readInline(ch, nextLimit());
      if (res.text) output.append(res.text);
      if (res.hit) output.truncated = true;
      continue;
    }
    if (ln === 'list') {
      const state: ListState = { lines: [], len: 0, limit: nextLimit(), hit: false };
      readList(ch, 0, state);
      if (state.lines.length > 0) output.append(state.lines.join('\n'));
      if (state.hit) output.truncated = true;
      continue;
    }
    if (ln === 'table') {
      const res = readTable(ch, nextLimit());
      if (res.text) output.append(res.text);
      if (res.hit) output.truncated = true;
    }
  }

  return output.result();
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

function cleanExtractedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Sniff magic bytes and extract readable plain text from `.docx`, `.odt`, or `.rtf`.
 * Rejects oversized ZIP containers, encrypted documents, and legacy binary `.doc` cleanly.
 */
export async function extractDocumentText(
  bytes: Uint8Array,
  filename: string,
  totalBytes = bytes.byteLength,
  maxChars = DOC_VIEW_MAX_CHARS,
): Promise<ExtractedDoc> {
  const effectiveTotal = Math.max(totalBytes, bytes.byteLength);

  if (isRtfHeader(bytes)) {
    const head = bytes.byteLength > RTF_READ_MAX_BYTES ? bytes.subarray(0, RTF_READ_MAX_BYTES) : bytes;
    try {
      const res = extractRtfText(head, maxChars);
      return {
        kind: 'ok',
        text: res.text,
        truncated: res.truncated || effectiveTotal > head.byteLength,
        totalBytes: effectiveTotal,
      };
    } catch {
      return { kind: 'unsupported' };
    }
  }

  if (isOle2Header(bytes)) {
    // Password-protected .docx/.odt files are wrapped in an OLE2 container.
    if (/\.(?:docx|odt)$/i.test(filename.trim())) return { kind: 'encrypted' };
    return { kind: 'unsupported' };
  }

  if (isZipHeader(bytes)) {
    if (effectiveTotal > DOC_VIEW_MAX_BYTES || bytes.byteLength < effectiveTotal) {
      return { kind: 'tooLarge', totalBytes: effectiveTotal };
    }
    try {
      const budget = new ImportBudget(DOC_ZIP_BUDGET_BYTES, DOC_ZIP_MAX_ENTRIES, DOC_ZIP_BUDGET_BYTES);
      const zip = await openZip(bytes, budget);
      if (findZipEntry(zip, 'word/document.xml')) {
        const res = await extractDocxText(zip, maxChars);
        return { kind: 'ok', text: res.text, truncated: res.truncated, totalBytes: effectiveTotal };
      }
      if (await isOdfEncrypted(zip)) {
        return { kind: 'encrypted' };
      }
      if (findZipEntry(zip, 'content.xml')) {
        const res = await extractOdtText(zip, maxChars);
        return { kind: 'ok', text: res.text, truncated: res.truncated, totalBytes: effectiveTotal };
      }
      return { kind: 'unsupported' };
    } catch (err) {
      if (err instanceof ImportTooLargeError) return { kind: 'tooLarge', totalBytes: effectiveTotal };
      return { kind: 'unsupported' };
    }
  }

  return { kind: 'unsupported' };
}
