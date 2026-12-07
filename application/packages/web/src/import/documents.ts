/**
 * Documents importer: .docx (OOXML), .odt (OpenDocument Text), and .zip
 * archives of them (Microsoft Word, Google Docs, LibreOffice / OpenOffice
 * Writer, Apple Pages exports, and Google Drive Takeout).
 *
 * Format notes:
 *   - .docx: ZIP containing `word/document.xml`, optional `word/styles.xml`,
 *     `word/numbering.xml`, `word/_rels/document.xml.rels`, `word/media/*`,
 *     and `docProps/core.xml`.
 *   - .odt: ZIP containing `content.xml` (`office:text`), optional
 *     `styles.xml`, `meta.xml`, `Pictures/*`, and `META-INF/manifest.xml`.
 *   - Legacy binary .doc (OLE2) and encrypted .docx/.odt are refused with a
 *     plain message explaining how to re-save as .docx or .odt.
 */
import type JSZip from 'jszip';
import i18n from '../i18n';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import { withBareLinks } from './bareLinks';
import { mimeFromExtOrBytes } from './blobImport';
import { FileKeys } from './fileRefs';
import { buildFolderTree, commonRootPrefix } from './folderImport';
import {
  cleanPath,
  escapeScriptTags,
  escapeTypedTags,
  isJunkEntry,
  isUnsafeUrl,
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
  type OoxmlRel,
} from './officeCommon';
import { nearestHighlight, nearestTextColor } from './paletteColor';
import { refusePrivacyNotesBackupZip } from './privacynotes';
import type { ImportBlob, ImportedNote, ParsedImport } from './types';
import {
  ImportBudget,
  mediaTooLargeWarning,
  zipEntryBytes,
  zipEntryMedia,
  zipEntryText,
} from './zipEntry';
import { openZip } from './zipOpen';

const msg = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`importLog:documents.${key}`, options);

const MONO_FONT_RE = /\b(courier|consolas|menlo|monaco|mono|code|fixedsys|lucida console|inconsolata|hack|dejavu sans mono|liberation mono)\b/i;

/** Word's 16 named highlight values mapped to hex for `nearestHighlight`. */
const WORD_HIGHLIGHTS: ReadonlyMap<string, string> = new Map<string, string>([
  ['yellow', '#ffff00'],
  ['green', '#00ff00'],
  ['cyan', '#00ffff'],
  ['magenta', '#ff00ff'],
  ['blue', '#0000ff'],
  ['red', '#ff0000'],
  ['darkblue', '#000080'],
  ['darkcyan', '#008080'],
  ['darkgreen', '#008000'],
  ['darkmagenta', '#800080'],
  ['darkred', '#800000'],
  ['darkyellow', '#808000'],
  ['darkgray', '#808080'],
  ['lightgray', '#c0c0c0'],
  ['black', '#000000'],
]);

interface InlineMarks {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  sup?: boolean;
  sub?: boolean;
  color?: string | null;
  highlight?: { name: string; value: string | null } | null;
}

interface DocStats {
  docCount: number;
  formattedDocs: number;
  tableCount: number;
  imageCount: number;
  checklistDocs: number;
  tooLargeMedia: number;
  skippedLegacyDoc: number;
  skippedEncrypted: number;
  /** Files a cap left part of, named in the import log. */
  leftOut: string[];
}

interface DocOutput {
  body: string;
  createdAt: string;
  updatedAt: string;
  hadFormatting: boolean;
  tableCount: number;
  hadChecklist: boolean;
  /** `MAX_ODT_COL_REPEAT` left repeated table cells of this file out; the import says so. */
  truncated?: true;
}

/* ------------------------------------------------------------------ */
/* Shared inline formatting helpers                                    */
/* ------------------------------------------------------------------ */

/** Wrap non-whitespace core of `text` with `open`/`close`, keeping boundary spaces outside. */
function wrapInline(text: string, open: string, close: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!m || !m[2]) return text;
  return `${m[1]}${open}${m[2]}${close}${m[3]}`;
}

/** Render plain run text into Markdown with the active inline marks. */
function formatInlineRun(raw: string, marks: InlineMarks, inTableCell: boolean): string {
  if (!raw) return '';
  if (marks.code) {
    const trimmed = raw.replace(/\r\n?/g, ' ');
    const safe = inTableCell ? trimmed.split('|').join('\\|') : trimmed;
    const ticks = safe.includes('`') ? '``' : '`';
    const pad = safe.startsWith('`') || safe.endsWith('`') ? ' ' : '';
    return wrapInline(safe, `${ticks}${pad}`, `${pad}${ticks}`);
  }

  let text = escapeScriptTags(escapeTypedTags(escapeMarkdownText(raw)));
  if (inTableCell) {
    text = text.replace(/\r\n?|\n/g, '<br>');
  }

  if (marks.strike) text = wrapInline(text, '~~', '~~');
  if (marks.bold) text = wrapInline(text, '**', '**');
  if (marks.italic) text = wrapInline(text, '*', '*');
  if (marks.underline) text = wrapInline(text, '<u>', '</u>');
  if (marks.sup) text = wrapInline(text, '<sup>', '</sup>');
  if (marks.sub) text = wrapInline(text, '<sub>', '</sub>');
  if (marks.color) {
    text = wrapInline(text, `<span style="color: ${marks.color}">`, '</span>');
  }
  if (marks.highlight) {
    text = marks.highlight.value
      ? wrapInline(text, `<mark style="background-color: ${marks.highlight.value}">`, '</mark>')
      : wrapInline(text, '==', '==');
  }
  return text;
}

function formatLink(label: string, href: string): string {
  const cleanHref = href.trim();
  if (!cleanHref || isUnsafeUrl(cleanHref) || !/^(?:https?:|mailto:|tel:)/i.test(cleanHref)) {
    return label;
  }
  const safeHref = cleanHref.replace(/\s/g, '%20').replace(/\)/g, '%29');
  const trimmedLabel = label.trim();
  if (!trimmedLabel) return `<${safeHref}>`;
  return `[${trimmedLabel}](${safeHref})`;
}

function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
}

function applyAlignment(line: string, align: 'center' | 'right' | 'justify' | null): string {
  if (!align || !line.trim()) return line;
  return `<p style="text-align: ${align}">${line}</p>`;
}

/* ------------------------------------------------------------------ */
/* .docx (OOXML) parser                                                */
/* ------------------------------------------------------------------ */

interface DocxNumDef {
  type: 'bullet' | 'checkbox' | 'ordered';
}

interface DocxStyleDef {
  name: string;
  basedOn: string | null;
  headingLevel: number | null;
  isQuote: boolean;
  isCode: boolean;
  marks: InlineMarks;
}

function parseBoolToggle(el: Element | null): boolean | undefined {
  if (!el) return undefined;
  const v = (attr(el, 'val') ?? '').toLowerCase();
  if (v === '0' || v === 'false' || v === 'off') return false;
  return true;
}

function readDocxRunMarks(rPr: Element | null): InlineMarks {
  if (!rPr) return {};
  const marks: InlineMarks = {};
  const b = parseBoolToggle(firstChild(rPr, 'b'));
  if (b !== undefined) marks.bold = b;
  const i = parseBoolToggle(firstChild(rPr, 'i'));
  if (i !== undefined) marks.italic = i;
  const strike =
    parseBoolToggle(firstChild(rPr, 'strike')) ?? parseBoolToggle(firstChild(rPr, 'dstrike'));
  if (strike !== undefined) marks.strike = strike;

  const uEl = firstChild(rPr, 'u');
  if (uEl) {
    const uVal = (attr(uEl, 'val') ?? 'single').toLowerCase();
    marks.underline = uVal !== 'none';
  }

  const vaEl = firstChild(rPr, 'vertAlign');
  const va = vaEl ? (attr(vaEl, 'val') ?? '').toLowerCase() : '';
  if (va === 'superscript') marks.sup = true;
  else if (va === 'subscript') marks.sub = true;

  const rFonts = firstChild(rPr, 'rFonts');
  if (rFonts) {
    const fontName = attr(rFonts, 'ascii') ?? attr(rFonts, 'hAnsi') ?? attr(rFonts, 'cs') ?? '';
    if (fontName && MONO_FONT_RE.test(fontName)) marks.code = true;
  }

  const colorEl = firstChild(rPr, 'color');
  if (colorEl) {
    const val = (attr(colorEl, 'val') ?? '').trim();
    if (/^[0-9a-fA-F]{6}$/.test(val)) {
      const mapped = nearestTextColor(`#${val}`);
      if (mapped) marks.color = mapped;
    }
  }

  const hlEl = firstChild(rPr, 'highlight');
  if (hlEl) {
    const hlName = (attr(hlEl, 'val') ?? '').toLowerCase();
    const hlHex = hlName && hlName !== 'none' ? WORD_HIGHLIGHTS.get(hlName) : undefined;
    if (hlHex) {
      const mapped = nearestHighlight(hlHex);
      if (mapped) marks.highlight = mapped;
    }
  } else {
    const shdEl = firstChild(rPr, 'shd');
    if (shdEl) {
      const fill = (attr(shdEl, 'fill') ?? '').trim();
      if (/^[0-9a-fA-F]{6}$/.test(fill)) {
        const mapped = nearestHighlight(`#${fill}`);
        if (mapped) marks.highlight = mapped;
      }
    }
  }

  return marks;
}

function headingLevelFromStyleName(idOrName: string): number | null {
  const s = idOrName.trim().toLowerCase();
  if (s === 'title') return 1;
  if (s === 'subtitle') return 2;
  const m = /^(?:heading|toc\s*heading|überschrift|titre|encabezado)\s*([1-6])$/i.exec(s);
  if (m) return Number.parseInt(m[1]!, 10);
  const compact = /^heading([1-6])$/i.exec(s);
  if (compact) return Number.parseInt(compact[1]!, 10);
  return null;
}

async function parseDocxStyles(zip: JSZip): Promise<Map<string, DocxStyleDef>> {
  const map = new Map<string, DocxStyleDef>();
  const entry = findZipEntry(zip, 'word/styles.xml');
  if (!entry) return map;
  try {
    const doc = parseOfficeXml(await zipEntryText(entry), msg('invalidXml'));
    for (const styleEl of descendants(doc, 'style')) {
      const styleId = attr(styleEl, 'styleId');
      if (!styleId) continue;
      const nameEl = firstChild(styleEl, 'name');
      const name = (nameEl ? attr(nameEl, 'val') : null) ?? styleId;
      const basedOnEl = firstChild(styleEl, 'basedOn');
      const basedOn = basedOnEl ? attr(basedOnEl, 'val') : null;

      let headingLevel = headingLevelFromStyleName(styleId) ?? headingLevelFromStyleName(name);
      const pPr = firstChild(styleEl, 'pPr');
      if (pPr && headingLevel === null) {
        const ol = firstChild(pPr, 'outlineLvl');
        if (ol) {
          const lvl = Number.parseInt(attr(ol, 'val') ?? '', 10);
          if (lvl >= 0 && lvl <= 5) headingLevel = lvl + 1;
        }
      }

      const lower = `${styleId} ${name}`.toLowerCase();
      const isQuote = /\b(quote|blockquote|blocktext|intense\s*quote)\b/.test(lower);
      const isCode = /\b(code|verbatim|preformatted|source\s*code|html\s*preformatted)\b/.test(lower);
      const marks = readDocxRunMarks(firstChild(styleEl, 'rPr'));

      map.set(styleId, { name, basedOn, headingLevel, isQuote, isCode, marks });
    }
  } catch {
    /* ignore unreadable styles.xml */
  }
  return map;
}

function resolveDocxStyle(
  styles: ReadonlyMap<string, DocxStyleDef>,
  styleId: string | null,
): { headingLevel: number | null; isQuote: boolean; isCode: boolean; marks: InlineMarks } {
  if (!styleId) return { headingLevel: null, isQuote: false, isCode: false, marks: {} };
  let headingLevel = headingLevelFromStyleName(styleId);
  let isQuote = false;
  let isCode = false;
  const chain: DocxStyleDef[] = [];
  let cur: string | null = styleId;
  let depth = 0;
  while (cur && depth < 10) {
    const def = styles.get(cur);
    if (!def) break;
    chain.push(def);
    if (headingLevel === null && def.headingLevel !== null) headingLevel = def.headingLevel;
    if (def.isQuote) isQuote = true;
    if (def.isCode) isCode = true;
    cur = def.basedOn;
    depth++;
  }
  // Merge marks from base to most specific.
  const marks: InlineMarks = {};
  for (let i = chain.length - 1; i >= 0; i--) {
    Object.assign(marks, chain[i]!.marks);
  }
  return { headingLevel, isQuote, isCode, marks };
}

async function parseDocxNumbering(zip: JSZip): Promise<Map<string, DocxNumDef>> {
  const result = new Map<string, DocxNumDef>();
  const entry = findZipEntry(zip, 'word/numbering.xml');
  if (!entry) return result;
  try {
    const doc = parseOfficeXml(await zipEntryText(entry), msg('invalidXml'));
    const abstractMap = new Map<string, DocxNumDef>();

    for (const abs of descendants(doc, 'abstractNum')) {
      const absId = attr(abs, 'abstractNumId') ?? '';
      let type: DocxNumDef['type'] = 'bullet';
      for (const lvl of childElements(abs, 'lvl')) {
        const ilvl = Number.parseInt(attr(lvl, 'ilvl') ?? '0', 10);
        if (ilvl !== 0) continue;
        const numFmt = (firstChild(lvl, 'numFmt') ? attr(firstChild(lvl, 'numFmt')!, 'val') : '') ?? '';
        const lvlText = (firstChild(lvl, 'lvlText') ? attr(firstChild(lvl, 'lvlText')!, 'val') : '') ?? '';
        if (/[☐☑✓✔□■]/.test(lvlText)) {
          type = 'checkbox';
        } else if (
          numFmt === 'decimal' ||
          numFmt === 'upperLetter' ||
          numFmt === 'lowerLetter' ||
          numFmt === 'lowerRoman' ||
          numFmt === 'upperRoman'
        ) {
          type = 'ordered';
        } else {
          type = 'bullet';
        }
      }
      if (absId) abstractMap.set(absId, { type });
    }

    for (const numEl of descendants(doc, 'num')) {
      const numId = attr(numEl, 'numId') ?? '';
      const absRef = firstChild(numEl, 'abstractNumId');
      const absId = absRef ? (attr(absRef, 'val') ?? '') : '';
      const def = abstractMap.get(absId);
      if (numId && def) result.set(numId, def);
    }
  } catch {
    /* ignore unreadable numbering.xml */
  }
  return result;
}

async function extractImageBlob(
  zip: JSZip,
  mediaPath: string,
  fileKeys: FileKeys,
  blobs: Map<string, ImportBlob>,
  stats: DocStats,
): Promise<string | null> {
  const entry = findZipEntry(zip, mediaPath);
  if (!entry) return null;
  const key = fileKeys.keyOf(`${mediaPath}#${fileKeys.size + 1}`);
  const data = await zipEntryMedia(entry);
  if (data === null) {
    stats.tooLargeMedia++;
    return null;
  }
  const name = mediaPath.split('/').pop() ?? 'image.png';
  const mime = mimeFromExtOrBytes(name, data);
  blobs.set(key, { data, mime, name });
  stats.imageCount++;
  return key;
}

async function parseDocxZip(
  zip: JSZip,
  fallbackIso: string,
  fileKeys: FileKeys,
  blobs: Map<string, ImportBlob>,
  stats: DocStats,
): Promise<DocOutput> {
  const docEntry = findZipEntry(zip, 'word/document.xml');
  if (!docEntry) throw new Error(msg('unsupportedFile'));

  const doc = parseOfficeXml(await zipEntryText(docEntry), msg('invalidXml'));
  const bodyEl = descendants(doc, 'body')[0];
  if (!bodyEl) {
    return { body: '', createdAt: fallbackIso, updatedAt: fallbackIso, hadFormatting: false, tableCount: 0, hadChecklist: false };
  }

  const [styles, numDefs, rels, dates] = await Promise.all([
    parseDocxStyles(zip),
    parseDocxNumbering(zip),
    parseOoxmlRels(zip, 'word/_rels/document.xml.rels', 'word'),
    readOoxmlDates(zip, fallbackIso),
  ]);

  let hadFormatting = false;
  let tableCount = 0;
  let hadChecklist = false;

  // Map image rId -> placeholder key (extracted lazily per document).
  const extractedImages = new Map<string, string | null>();
  const resolveImageKey = async (rId: string): Promise<string | null> => {
    if (extractedImages.has(rId)) return extractedImages.get(rId)!;
    const rel: OoxmlRel | undefined = rels.get(rId);
    if (!rel || rel.external) {
      extractedImages.set(rId, null);
      return null;
    }
    const key = await extractImageBlob(zip, rel.target, fileKeys, blobs, stats);
    extractedImages.set(rId, key);
    return key;
  };

  /** Convert inline children of a paragraph (`w:r`, `w:hyperlink`, `w:sdt`) into Markdown text + image placeholders. */
  const renderParagraphInline = async (
    para: Element,
    baseMarks: InlineMarks,
    inTableCell: boolean,
  ): Promise<{ text: string; images: string[]; checkboxState: 'checked' | 'unchecked' | null }> => {
    let text = '';
    const images: string[] = [];
    let checkboxState: 'checked' | 'unchecked' | null = null;

    const renderRun = async (run: Element, inherited: InlineMarks): Promise<string> => {
      const rPr = firstChild(run, 'rPr');
      const rStyleEl = rPr ? firstChild(rPr, 'rStyle') : null;
      const rStyleId = rStyleEl ? attr(rStyleEl, 'val') : null;
      const styleMarks = rStyleId ? resolveDocxStyle(styles, rStyleId).marks : {};
      const ownMarks = readDocxRunMarks(rPr);
      const merged: InlineMarks = { ...inherited, ...styleMarks, ...ownMarks };
      if (
        ownMarks.bold ||
        ownMarks.italic ||
        ownMarks.underline ||
        ownMarks.strike ||
        ownMarks.color ||
        ownMarks.highlight ||
        ownMarks.code
      ) {
        hadFormatting = true;
      }

      let out = '';
      for (const ch of childElements(run)) {
        const ln = localName(ch);
        if (ln === 't') {
          const val = ch.textContent ?? '';
          if (val) out += formatInlineRun(val, merged, inTableCell);
        } else if (ln === 'tab') {
          out += ' ';
        } else if (ln === 'br' || ln === 'cr') {
          out += inTableCell ? '<br>' : '\\\n';
        } else if (ln === 'drawing') {
          for (const blip of descendants(ch, 'blip')) {
            const rId = attr(blip, 'embed');
            if (rId) {
              const key = await resolveImageKey(rId);
              if (key) images.push(`![](${key})`);
            }
          }
        } else if (ln === 'pict') {
          for (const imgData of descendants(ch, 'imagedata')) {
            const rId = attr(imgData, 'id');
            if (rId) {
              const key = await resolveImageKey(rId);
              if (key) images.push(`![](${key})`);
            }
          }
        }
      }
      return out;
    };

    // Content controls, insertions and smart tags are read in place with a list of their own, not one call per level:
    // thousands of them nested in a stranger's file overflowed the call stack and failed the import.
    const walkChildren = async (container: Element): Promise<void> => {
      const todo = childElements(container).reverse();
      const readInPlace = (el: Element) => {
        const kids = childElements(el);
        for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
      };
      while (todo.length > 0) {
        const ch = todo.pop()!;
        const ln = localName(ch);
        if (ln === 'r') {
          text += await renderRun(ch, baseMarks);
        } else if (ln === 'hyperlink') {
          const rId = attr(ch, 'id');
          const rel = rId ? rels.get(rId) : null;
          let linkLabel = '';
          for (const run of childElements(ch, 'r')) {
            linkLabel += await renderRun(run, baseMarks);
          }
          if (rel && rel.external) {
            text += formatLink(linkLabel, rel.target);
          } else {
            text += linkLabel;
          }
        } else if (ln === 'sdt') {
          const sdtPr = firstChild(ch, 'sdtPr');
          const cb = sdtPr ? firstChild(sdtPr, 'checkbox') : null;
          if (cb) {
            const checkedEl = firstChild(cb, 'checked');
            const val = checkedEl ? (attr(checkedEl, 'val') ?? '0') : '0';
            checkboxState = val === '1' || val === 'true' ? 'checked' : 'unchecked';
            // Skip checkbox glyph text inside `<w:sdtContent>`.
            continue;
          }
          const sdtContent = firstChild(ch, 'sdtContent');
          if (sdtContent) readInPlace(sdtContent);
        } else if (ln === 'ins' || ln === 'smartTag') {
          readInPlace(ch);
        }
      }
    };

    await walkChildren(para);
    return { text, images, checkboxState };
  };

  /** Convert a `<w:tbl>` to a GFM pipe table. */
  const renderTable = async (tbl: Element): Promise<string> => {
    const rows: string[][] = [];
    const fills: (string | null)[][] = [];
    for (const tr of childElements(tbl, 'tr')) {
      const rowCells: string[] = [];
      const rowFills: (string | null)[] = [];
      for (const tc of childElements(tr, 'tc')) {
        const tcPr = firstChild(tc, 'tcPr');
        const shd = tcPr ? firstChild(tcPr, 'shd') : null;
        const fill = colorToCellFill(shd ? attr(shd, 'fill') : null);
        rowFills.push(fill);

        const parts: string[] = [];
        for (const p of childElements(tc, 'p')) {
          const { text, images } = await renderParagraphInline(p, {}, true);
          const combined = [text.trim(), ...images].filter(Boolean).join(' ');
          if (combined) parts.push(combined);
        }
        rowCells.push(parts.join('<br>'));
      }
      if (rowCells.length > 0) {
        rows.push(rowCells);
        fills.push(rowFills);
      }
    }
    if (rows.length === 0) return '';
    tableCount++;
    const hasFills = fills.some((r) => r.some(Boolean));
    return buildPipeTable(rows, hasFills ? { fills } : undefined);
  };

  const blocks: string[] = [];
  const orderedCounters = new Map<string, number>();
  let listLines: string[] = [];
  let codeLines: string[] = [];

  const flushList = () => {
    if (listLines.length > 0) {
      blocks.push(listLines.join('\n'));
      listLines = [];
    }
  };
  const flushCode = () => {
    if (codeLines.length > 0) {
      const fence = codeLines.some((l) => l.includes('```')) ? '````' : '```';
      blocks.push(`${fence}\n${codeLines.join('\n')}\n${fence}`);
      codeLines = [];
    }
  };

  const processLeafBlock = async (el: Element): Promise<void> => {
    const ln = localName(el);

    if (ln === 'tbl') {
      flushList();
      flushCode();
      orderedCounters.clear();
      const tableMd = await renderTable(el);
      if (tableMd) blocks.push(tableMd);
      return;
    }

    if (ln !== 'p') return;

    const pPr = firstChild(el, 'pPr');
    const pStyleEl = pPr ? firstChild(pPr, 'pStyle') : null;
    const pStyleId = pStyleEl ? attr(pStyleEl, 'val') : null;
    const styleInfo = resolveDocxStyle(styles, pStyleId);

    // Direct paragraph outlineLvl overrides style.
    let headingLevel = styleInfo.headingLevel;
    if (pPr && headingLevel === null) {
      const ol = firstChild(pPr, 'outlineLvl');
      if (ol) {
        const lvl = Number.parseInt(attr(ol, 'val') ?? '', 10);
        if (lvl >= 0 && lvl <= 5) headingLevel = lvl + 1;
      }
    }

    // List properties.
    let numId: string | null = null;
    let ilvl = 0;
    const numPr = pPr ? firstChild(pPr, 'numPr') : null;
    if (numPr) {
      const numIdEl = firstChild(numPr, 'numId');
      const ilvlEl = firstChild(numPr, 'ilvl');
      numId = numIdEl ? attr(numIdEl, 'val') : null;
      // Word's list levels run 0 to 8; the level sets the indent of each line.
      ilvl = ilvlEl ? Math.min(8, Math.max(0, Number.parseInt(attr(ilvlEl, 'val') ?? '0', 10) || 0)) : 0;
      if (numId === '0') numId = null;
    }

    // Paragraph alignment.
    let align: 'center' | 'right' | 'justify' | null = null;
    const jcEl = pPr ? firstChild(pPr, 'jc') : null;
    const jc = jcEl ? (attr(jcEl, 'val') ?? '').toLowerCase() : '';
    if (jc === 'center') align = 'center';
    else if (jc === 'right' || jc === 'end') align = 'right';
    else if (jc === 'both' || jc === 'distribute') align = 'justify';

    // Horizontal border on an empty paragraph -> divider (`---`).
    const pBdr = pPr ? firstChild(pPr, 'pBdr') : null;
    const bottomBdr = pBdr ? firstChild(pBdr, 'bottom') : null;
    const bdrVal = bottomBdr ? (attr(bottomBdr, 'val') ?? '').toLowerCase() : '';
    const hasBottomRule = Boolean(bottomBdr && bdrVal && bdrVal !== 'none' && bdrVal !== 'nil');

    // If paragraph is a code block style, read plain text into a code fence.
    if (styleInfo.isCode && !numId && headingLevel === null) {
      flushList();
      orderedCounters.clear();
      const rawLine = descendants(el, 't').map((t) => t.textContent ?? '').join('');
      codeLines.push(rawLine);
      return;
    }
    flushCode();

    // Suppress style-level bold/italic on headings (headings already carry visual weight).
    const baseMarks = headingLevel !== null ? {} : styleInfo.marks;
    const { text, images, checkboxState } = await renderParagraphInline(el, baseMarks, false);
    const trimmedText = text.trim();

    if (!trimmedText && images.length === 0) {
      if (hasBottomRule) {
        flushList();
        orderedCounters.clear();
        blocks.push('---');
      }
      return;
    }

    if (checkboxState) {
      hadChecklist = true;
      const box = checkboxState === 'checked' ? '[x]' : '[ ]';
      listLines.push(`${'  '.repeat(ilvl)}- ${box} ${trimmedText}`);
      for (const img of images) listLines.push(`${'  '.repeat(ilvl + 1)}${img}`);
      return;
    }

    if (numId) {
      const def = numDefs.get(numId);
      const indent = '  '.repeat(ilvl);
      if (def?.type === 'checkbox') {
        hadChecklist = true;
        listLines.push(`${indent}- [ ] ${trimmedText}`);
      } else if (def?.type === 'ordered') {
        const key = `${numId}-${ilvl}`;
        const n = (orderedCounters.get(key) ?? 0) + 1;
        orderedCounters.set(key, n);
        listLines.push(`${indent}${n}. ${trimmedText}`);
      } else {
        listLines.push(`${indent}- ${trimmedText}`);
      }
      for (const img of images) listLines.push(`${indent}  ${img}`);
      return;
    }

    flushList();
    orderedCounters.clear();

    if (headingLevel !== null && trimmedText) {
      const prefix = '#'.repeat(Math.min(6, Math.max(1, headingLevel)));
      blocks.push(`${prefix} ${trimmedText.replace(/\\\n/g, '<br>')}`);
      for (const img of images) blocks.push(img);
      return;
    }

    if (styleInfo.isQuote && trimmedText) {
      const quoted = trimmedText
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
      blocks.push(quoted);
      for (const img of images) blocks.push(img);
      return;
    }

    if (trimmedText) {
      const guarded = guardMarkdownLineStart(trimmedText);
      blocks.push(applyAlignment(guarded, align));
    }
    for (const img of images) blocks.push(img);
  };

  // Content controls are opened in place with a list of their own, not one call per level: thousands of them nested
  // in a stranger's file overflowed the call stack and failed the import.
  const processBlock = async (el: Element): Promise<void> => {
    const todo = [el];
    while (todo.length > 0) {
      const cur = todo.pop()!;
      if (localName(cur) !== 'sdt') {
        await processLeafBlock(cur);
        continue;
      }
      const content = firstChild(cur, 'sdtContent');
      const kids = content ? childElements(content) : [];
      for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
    }
  };

  for (const child of childElements(bodyEl)) {
    await processBlock(child);
  }
  flushList();
  flushCode();

  return {
    body: collapseBlankLines(blocks.join('\n\n')),
    createdAt: dates.createdAt,
    updatedAt: dates.updatedAt,
    hadFormatting,
    tableCount,
    hadChecklist,
  };
}

/* ------------------------------------------------------------------ */
/* .odt (OpenDocument Text) parser                                     */
/* ------------------------------------------------------------------ */

interface OdtStyleDef {
  parent: string | null;
  marks: InlineMarks;
  align: 'center' | 'right' | 'justify' | null;
  fill: string | null;
  isQuote: boolean;
  isCode: boolean;
}

function collectOdtStyles(doc: Document, map: Map<string, OdtStyleDef>): void {
  for (const styleEl of descendants(doc, 'style')) {
    const name = attr(styleEl, 'name');
    if (!name) continue;
    const parent = attr(styleEl, 'parent-style-name');
    const displayName = attr(styleEl, 'display-name') ?? name;
    const marks: InlineMarks = {};

    const tp = firstChild(styleEl, 'text-properties');
    if (tp) {
      const fw = (attr(tp, 'font-weight') ?? '').toLowerCase();
      if (fw === 'bold' || fw === '700' || fw === '800' || fw === '900') marks.bold = true;
      else if (fw === 'normal' || fw === '400') marks.bold = false;

      const fs = (attr(tp, 'font-style') ?? '').toLowerCase();
      if (fs === 'italic' || fs === 'oblique') marks.italic = true;
      else if (fs === 'normal') marks.italic = false;

      const ul = (attr(tp, 'text-underline-style') ?? '').toLowerCase();
      if (ul && ul !== 'none') marks.underline = true;

      const lt = (attr(tp, 'text-line-through-style') ?? '').toLowerCase();
      if (lt && lt !== 'none') marks.strike = true;

      const pos = (attr(tp, 'text-position') ?? '').toLowerCase();
      if (pos.startsWith('super')) marks.sup = true;
      else if (pos.startsWith('sub')) marks.sub = true;

      const font = attr(tp, 'font-name') ?? attr(tp, 'font-family') ?? '';
      if (font && MONO_FONT_RE.test(font)) marks.code = true;

      const color = attr(tp, 'color');
      if (color) {
        const mapped = nearestTextColor(color);
        if (mapped) marks.color = mapped;
      }

      const bg = attr(tp, 'background-color');
      if (bg && bg.toLowerCase() !== 'transparent') {
        const mapped = nearestHighlight(bg);
        if (mapped) marks.highlight = mapped;
      }
    }

    let align: 'center' | 'right' | 'justify' | null = null;
    const pp = firstChild(styleEl, 'paragraph-properties');
    if (pp) {
      const ta = (attr(pp, 'text-align') ?? '').toLowerCase();
      if (ta === 'center') align = 'center';
      else if (ta === 'end' || ta === 'right') align = 'right';
      else if (ta === 'justify') align = 'justify';
    }

    const cp = firstChild(styleEl, 'table-cell-properties');
    const fill = colorToCellFill(cp ? attr(cp, 'background-color') : null);

    const lower = `${name} ${displayName}`.toLowerCase();
    const isQuote = /\b(quotations?|blockquote)\b/.test(lower);
    const isCode = /\b(preformatted|source\s*text|code)\b/.test(lower);

    map.set(name, { parent, marks, align, fill, isQuote, isCode });
  }
}

function resolveOdtStyle(
  styles: ReadonlyMap<string, OdtStyleDef>,
  name: string | null,
): { marks: InlineMarks; align: 'center' | 'right' | 'justify' | null; fill: string | null; isQuote: boolean; isCode: boolean } {
  if (!name) return { marks: {}, align: null, fill: null, isQuote: false, isCode: false };
  const chain: OdtStyleDef[] = [];
  let cur: string | null = name;
  let depth = 0;
  while (cur && depth < 12) {
    const def = styles.get(cur);
    if (!def) break;
    chain.push(def);
    cur = def.parent;
    depth++;
  }
  const marks: InlineMarks = {};
  let align: 'center' | 'right' | 'justify' | null = null;
  let fill: string | null = null;
  let isQuote = false;
  let isCode = false;
  for (let i = chain.length - 1; i >= 0; i--) {
    const def = chain[i]!;
    Object.assign(marks, def.marks);
    if (def.align !== null) align = def.align;
    if (def.fill !== null) fill = def.fill;
    if (def.isQuote) isQuote = true;
    if (def.isCode) isCode = true;
  }
  return { marks, align, fill, isQuote, isCode };
}

function collectOdtListStyles(doc: Document, map: Map<string, Map<number, 'ordered' | 'bullet'>>): void {
  for (const ls of descendants(doc, 'list-style')) {
    const name = attr(ls, 'name');
    if (!name) continue;
    const levels = new Map<number, 'ordered' | 'bullet'>();
    for (const ch of childElements(ls)) {
      const ln = localName(ch);
      const lvl = Number.parseInt(attr(ch, 'level') ?? '1', 10) || 1;
      if (ln === 'list-level-style-number') levels.set(lvl, 'ordered');
      else if (ln === 'list-level-style-bullet') levels.set(lvl, 'bullet');
    }
    map.set(name, levels);
  }
}

/** How deep ODT lists nest before the deeper ones continue the item they sit in; a list style defines 10 levels. */
const ODT_LIST_NEST_CAP = 64;

async function parseOdtZip(
  zip: JSZip,
  fallbackIso: string,
  fileKeys: FileKeys,
  blobs: Map<string, ImportBlob>,
  stats: DocStats,
): Promise<DocOutput> {
  if (await isOdfEncrypted(zip)) {
    throw new Error(msg('encrypted'));
  }
  const contentEntry = findZipEntry(zip, 'content.xml');
  if (!contentEntry) throw new Error(msg('unsupportedFile'));

  const contentDoc = parseOfficeXml(await zipEntryText(contentEntry), msg('invalidXml'));
  const styles = new Map<string, OdtStyleDef>();
  const listStyles = new Map<string, Map<number, 'ordered' | 'bullet'>>();

  const stylesEntry = findZipEntry(zip, 'styles.xml');
  if (stylesEntry) {
    try {
      const stylesDoc = parseOfficeXml(await zipEntryText(stylesEntry), msg('invalidXml'));
      collectOdtStyles(stylesDoc, styles);
      collectOdtListStyles(stylesDoc, listStyles);
    } catch {
      /* ignore optional styles.xml errors */
    }
  }
  collectOdtStyles(contentDoc, styles);
  collectOdtListStyles(contentDoc, listStyles);

  const dates = await readOdfDates(zip, fallbackIso);
  const textRoot = descendants(contentDoc, 'text')[0];
  if (!textRoot) throw new Error(msg('unsupportedFile'));

  let hadFormatting = false;
  let tableCount = 0;
  let truncated = false;

  // An inline element the walk below steps into: its marks, the next child to read, its text so far, and the target
  // when it is a link (its text becomes the label).
  type InlineFrame = { el: Element; marks: InlineMarks; next: number; out: string; href: string | null };

  /** A leaf's text, or the frame of an element whose children are read next. */
  const openInline = async (
    node: Node,
    inherited: InlineMarks,
    inTableCell: boolean,
    images: string[],
  ): Promise<string | InlineFrame> => {
    if (node.nodeType === 3) {
      const val = node.nodeValue ?? '';
      return val ? formatInlineRun(val, inherited, inTableCell) : '';
    }
    if (node.nodeType !== 1) return '';
    const el = node as Element;
    const ln = localName(el);

    if (ln === 's') {
      const count = Math.min(Number.parseInt(attr(el, 'c') ?? '1', 10) || 1, 64);
      return ' '.repeat(count);
    }
    if (ln === 'tab') return ' ';
    if (ln === 'line-break') return inTableCell ? '<br>' : '\\\n';

    if (ln === 'frame') {
      const imgEl = descendants(el, 'image')[0];
      const href = imgEl ? attr(imgEl, 'href') : null;
      if (href) {
        const cleaned = cleanPath(href);
        if (cleaned) {
          const key = await extractImageBlob(zip, cleaned, fileKeys, blobs, stats);
          if (key) images.push(`![](${key})`);
        }
      }
      return '';
    }

    if (ln === 'a') return { el, marks: inherited, next: 0, out: '', href: attr(el, 'href') ?? '' };

    if (ln === 'span') {
      const styleName = attr(el, 'style-name');
      const resolved = resolveOdtStyle(styles, styleName);
      if (
        resolved.marks.bold ||
        resolved.marks.italic ||
        resolved.marks.underline ||
        resolved.marks.strike ||
        resolved.marks.color ||
        resolved.marks.highlight ||
        resolved.marks.code
      ) {
        hadFormatting = true;
      }
      return { el, marks: { ...inherited, ...resolved.marks }, next: 0, out: '', href: null };
    }

    // Skip notes/annotations metadata wrappers cleanly; walk other inline containers.
    if (ln === 'note-citation') return '';
    return { el, marks: inherited, next: 0, out: '', href: null };
  };

  // Walked with a stack of its own, not one call per level: spans or links nested thousands deep in a stranger's
  // file overflowed the call stack and failed the import. The text is the same, in the same order.
  const renderInline = async (
    node: Node,
    inherited: InlineMarks,
    inTableCell: boolean,
    images: string[],
  ): Promise<string> => {
    const stack: InlineFrame[] = [];
    let result = '';
    const emit = (text: string) => {
      const top = stack[stack.length - 1];
      if (top) top.out += text;
      else result += text;
    };
    const step = async (n: Node, marks: InlineMarks) => {
      const opened = await openInline(n, marks, inTableCell, images);
      if (typeof opened === 'string') emit(opened);
      else stack.push(opened);
    };
    await step(node, inherited);
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      if (top.next < top.el.childNodes.length) {
        await step(top.el.childNodes[top.next++]!, top.marks);
        continue;
      }
      stack.pop();
      emit(top.href === null ? top.out : formatLink(top.out, top.href));
    }
    return result;
  };

  const renderOdtTable = async (tableEl: Element): Promise<string> => {
    const rows: string[][] = [];
    const fills: (string | null)[][] = [];
    const rowEls: Element[] = [];
    // Row groups are opened in place on a list, not one call per level: thousands nested overflowed the stack.
    const todo = childElements(tableEl).reverse();
    while (todo.length > 0) {
      const ch = todo.pop()!;
      const ln = localName(ch);
      if (ln === 'table-row') rowEls.push(ch);
      else if (ln === 'table-header-rows' || ln === 'table-row-group') {
        const kids = childElements(ch);
        for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
      }
    }

    const MAX_ODT_COL_REPEAT = 64;
    for (const rowEl of rowEls) {
      const cells: string[] = [];
      const rowFills: (string | null)[] = [];
      const rawCells = childElements(rowEl).filter((ch) => {
        const ln = localName(ch);
        return ln === 'table-cell' || ln === 'covered-table-cell';
      });
      for (let ci = 0; ci < rawCells.length; ci++) {
        const cellEl = rawCells[ci]!;
        const ln = localName(cellEl);
        const repRaw = Number.parseInt(attr(cellEl, 'number-columns-repeated') ?? '1', 10);
        const repeat = Number.isFinite(repRaw) && repRaw > 1 ? Math.min(repRaw, MAX_ODT_COL_REPEAT) : 1;
        if (ln === 'covered-table-cell') {
          for (let k = 0; k < repeat; k++) {
            cells.push('');
            rowFills.push(null);
          }
          continue;
        }
        const style = resolveOdtStyle(styles, attr(cellEl, 'style-name'));
        const parts: string[] = [];
        for (const p of childElements(cellEl, 'p')) {
          const images: string[] = [];
          let line = '';
          for (let i = 0; i < p.childNodes.length; i++) {
            line += await renderInline(p.childNodes[i]!, {}, true, images);
          }
          const combined = [line.trim(), ...images].filter(Boolean).join(' ');
          if (combined) parts.push(combined);
        }
        const cellText = parts.join('<br>');
        const count = !cellText && !style.fill && ci === rawCells.length - 1 ? 1 : repeat;
        // Blank repeats past the cap drop nothing a person wrote; a cell with text or a fill does.
        if ((cellText || style.fill) && repRaw > MAX_ODT_COL_REPEAT) truncated = true;
        for (let k = 0; k < count; k++) {
          cells.push(cellText);
          rowFills.push(style.fill);
        }
      }
      if (cells.length > 0) {
        rows.push(cells);
        fills.push(rowFills);
      }
    }
    if (rows.length === 0) return '';
    tableCount++;
    const hasFills = fills.some((r) => r.some(Boolean));
    return buildPipeTable(rows, hasFills ? { fills } : undefined);
  };

  const blocks: string[] = [];
  let codeLines: string[] = [];
  const flushCode = () => {
    if (codeLines.length > 0) {
      const fence = codeLines.some((l) => l.includes('```')) ? '````' : '```';
      blocks.push(`${fence}\n${codeLines.join('\n')}\n${fence}`);
      codeLines = [];
    }
  };

  const renderList = async (
    listEl: Element,
    depth: number,
    inheritedStyleName: string | null,
    outLines: string[],
  ): Promise<void> => {
    const styleName = attr(listEl, 'style-name') ?? inheritedStyleName;
    // ODT list levels run 1 to 10; deeper nesting keeps the deepest indent.
    const level = Math.min(depth, 9);
    const kind = styleName ? listStyles.get(styleName)?.get(level + 1) ?? 'bullet' : 'bullet';
    const indent = '  '.repeat(level);
    let counter = 0;

    for (const itemEl of childElements(listEl, 'list-item')) {
      counter++;
      const marker = kind === 'ordered' ? `${counter}. ` : '- ';
      let wroteFirst = false;

      // Past ODT_LIST_NEST_CAP the deeper lists are walked here, with no further call: each level of nesting was one
      // more frame of the stack, and a stranger file of thousands of levels overflowed it. Their paragraphs, in
      // document order, continue this item.
      const flat = depth + 1 >= ODT_LIST_NEST_CAP;
      const todo = childElements(itemEl).reverse();
      while (todo.length > 0) {
        const ch = todo.pop()!;
        const ln = localName(ch);
        if (ln === 'p' || ln === 'h') {
          const images: string[] = [];
          let line = '';
          for (let i = 0; i < ch.childNodes.length; i++) {
            line += await renderInline(ch.childNodes[i]!, {}, false, images);
          }
          const trimmed = line.trim();
          if (trimmed) {
            outLines.push(wroteFirst ? `${indent}  ${trimmed}` : `${indent}${marker}${trimmed}`);
            wroteFirst = true;
          }
          for (const img of images) {
            outLines.push(`${indent}  ${img}`);
            wroteFirst = true;
          }
        } else if (ln === 'list' && flat) {
          // One push each: a spread of an item's children is one argument each, and too many overflow the stack too.
          for (const item of childElements(ch, 'list-item').reverse()) {
            const kids = childElements(item);
            for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
          }
        } else if (ln === 'list') {
          await renderList(ch, depth + 1, styleName, outLines);
        }
      }
    }
  };

  // Sections are read in place with a list of their own, not one call per level: sections nested thousands deep in a
  // stranger's file overflowed the call stack and failed the import.
  const walkBlocks = async (container: Element): Promise<void> => {
    const todo = childElements(container).reverse();
    while (todo.length > 0) {
      const ch = todo.pop()!;
      const ln = localName(ch);
      if (ln === 'section') {
        const kids = childElements(ch);
        for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]!);
        continue;
      }

      if (ln === 'h') {
        flushCode();
        const level = Math.min(6, Math.max(1, Number.parseInt(attr(ch, 'outline-level') ?? '1', 10) || 1));
        const images: string[] = [];
        let line = '';
        for (let i = 0; i < ch.childNodes.length; i++) {
          line += await renderInline(ch.childNodes[i]!, {}, false, images);
        }
        const trimmed = line.trim();
        if (trimmed) blocks.push(`${'#'.repeat(level)} ${trimmed.replace(/\\\n/g, '<br>')}`);
        for (const img of images) blocks.push(img);
        continue;
      }

      if (ln === 'p') {
        const styleInfo = resolveOdtStyle(styles, attr(ch, 'style-name'));
        if (styleInfo.isCode) {
          codeLines.push(ch.textContent ?? '');
          continue;
        }
        flushCode();
        const images: string[] = [];
        let line = '';
        for (let i = 0; i < ch.childNodes.length; i++) {
          line += await renderInline(ch.childNodes[i]!, styleInfo.marks, false, images);
        }
        const trimmed = line.trim();
        if (trimmed) {
          if (styleInfo.isQuote) {
            blocks.push(
              trimmed
                .split('\n')
                .map((l) => `> ${l}`)
                .join('\n'),
            );
          } else {
            blocks.push(applyAlignment(guardMarkdownLineStart(trimmed), styleInfo.align));
          }
        }
        for (const img of images) blocks.push(img);
        continue;
      }

      if (ln === 'list') {
        flushCode();
        const listLines: string[] = [];
        await renderList(ch, 0, null, listLines);
        if (listLines.length > 0) blocks.push(listLines.join('\n'));
        continue;
      }

      if (ln === 'table') {
        flushCode();
        const tableMd = await renderOdtTable(ch);
        if (tableMd) blocks.push(tableMd);
      }
    }
  };

  await walkBlocks(textRoot);
  flushCode();

  return {
    body: collapseBlankLines(blocks.join('\n\n')),
    createdAt: dates.createdAt,
    updatedAt: dates.updatedAt,
    hadFormatting,
    tableCount,
    hadChecklist: false,
    ...(truncated ? { truncated: true as const } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Main entry point                                                    */
/* ------------------------------------------------------------------ */

type SupportedDocExt = '.docx' | '.odt';

function documentExt(name: string): SupportedDocExt | '.doc' | '.zip' | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.docx')) return '.docx';
  if (lower.endsWith('.odt')) return '.odt';
  if (lower.endsWith('.doc')) return '.doc';
  if (lower.endsWith('.zip')) return '.zip';
  return null;
}

function recordDocNote(
  output: DocOutput,
  fileName: string,
  parentSegments: string[],
  notes: ImportedNote[],
  dirPaths: Set<string>,
  stats: DocStats,
): void {
  if (output.truncated) stats.leftOut.push(fileName);
  if (!output.body.trim()) return;
  stats.docCount++;
  if (output.hadFormatting) stats.formattedDocs++;
  stats.tableCount += output.tableCount;
  if (output.hadChecklist) stats.checklistDocs++;

  const dirKey = parentSegments.join('/');
  if (dirKey) dirPaths.add(dirKey);

  notes.push({
    title: titleFromFileName(fileName),
    body: output.body,
    tags: [],
    createdAt: output.createdAt,
    updatedAt: output.updatedAt,
    ...(parentSegments.length > 0 ? { folderPath: parentSegments } : {}),
  });
}

async function parseDocumentsRaw(
  file: File,
  onProgress?: (msg: string) => void,
): Promise<ParsedImport> {
  onProgress?.(i18n.t('importExport:status.readingFile'));
  const ext = documentExt(file.name);
  const head = await readHeadBytes(file);
  const fallbackIso = fileFallbackIso(file);

  if (ext === '.doc') {
    throw new Error(msg('legacyDoc'));
  }
  if ((ext === '.docx' || ext === '.odt') && isOle2Header(head)) {
    throw new Error(msg('encrypted'));
  }

  const notes: ImportedNote[] = [];
  const warnings: string[] = [];
  const transforms: string[] = [];
  const dirPaths = new Set<string>();
  const blobs = new Map<string, ImportBlob>();
  const fileKeys = new FileKeys('docimg');
  const stats: DocStats = {
    docCount: 0,
    formattedDocs: 0,
    tableCount: 0,
    imageCount: 0,
    checklistDocs: 0,
    tooLargeMedia: 0,
    skippedLegacyDoc: 0,
    skippedEncrypted: 0,
    leftOut: [],
  };

  const budget = new ImportBudget();

  if (ext === '.docx') {
    if (!isZipHeader(head)) throw new Error(msg('unsupportedFile'));
    const zip = await openZip(file, budget);
    const out = await parseDocxZip(zip, fallbackIso, fileKeys, blobs, stats);
    recordDocNote(out, file.name, [], notes, dirPaths, stats);
  } else if (ext === '.odt') {
    if (!isZipHeader(head)) throw new Error(msg('unsupportedFile'));
    const zip = await openZip(file, budget);
    const out = await parseOdtZip(zip, fallbackIso, fileKeys, blobs, stats);
    recordDocNote(out, file.name, [], notes, dirPaths, stats);
  } else if (ext === '.zip' || isZipHeader(head)) {
    onProgress?.(i18n.t('importLog:shared.readingZip'));
    const zip = await openZip(file, budget);
    await refusePrivacyNotesBackupZip(zip);

    if (findZipEntry(zip, 'word/document.xml')) {
      const out = await parseDocxZip(zip, fallbackIso, fileKeys, blobs, stats);
      recordDocNote(out, file.name, [], notes, dirPaths, stats);
    } else if (findZipEntry(zip, 'content.xml') && findZipEntry(zip, 'mimetype')) {
      const out = await parseOdtZip(zip, fallbackIso, fileKeys, blobs, stats);
      recordDocNote(out, file.name, [], notes, dirPaths, stats);
    } else {
      const entries: { path: string; ext: SupportedDocExt; entry: JSZip.JSZipObject }[] = [];
      for (const [rawPath, entry] of Object.entries(zip.files)) {
        if (entry.dir || isJunkEntry(rawPath)) continue;
        const cleaned = cleanPath(rawPath);
        if (!cleaned) continue;
        const childExt = documentExt(cleaned);
        if (childExt === '.doc') {
          stats.skippedLegacyDoc++;
          continue;
        }
        if (childExt === '.docx' || childExt === '.odt') {
          entries.push({ path: cleaned, ext: childExt, entry });
        }
      }

      if (entries.length === 0) {
        if (stats.skippedLegacyDoc > 0) throw new Error(msg('legacyDoc'));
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

        const bytes = await zipEntryBytes(item.entry);
        if (isOle2Header(bytes)) {
          stats.skippedEncrypted++;
          continue;
        }
        if (!isZipHeader(bytes)) continue;
        const innerZip = await openZip(bytes, budget);
        try {
          const out =
            item.ext === '.docx'
              ? await parseDocxZip(innerZip, entryIso, fileKeys, blobs, stats)
              : await parseOdtZip(innerZip, entryIso, fileKeys, blobs, stats);
          recordDocNote(out, fileName, parentSegs, notes, dirPaths, stats);
        } catch (err) {
          if (err instanceof Error && err.message === msg('encrypted')) {
            stats.skippedEncrypted++;
            continue;
          }
          throw err;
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

  const { folders, dirToFolderId } = buildFolderTree([...dirPaths]);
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

  if (stats.formattedDocs > 0) {
    transforms.push(i18n.t('importLog:shared.preservedFormatting', { count: stats.formattedDocs }));
  }
  if (stats.tableCount > 0) {
    transforms.push(i18n.t('importLog:shared.tables', { count: stats.tableCount }));
  }
  if (stats.checklistDocs > 0) {
    transforms.push(i18n.t('importLog:shared.checklists', { count: stats.checklistDocs }));
  }
  if (stats.imageCount > 0) {
    transforms.push(i18n.t('importLog:shared.foundImages', { count: stats.imageCount }));
  }
  if (folders.length > 0) {
    transforms.push(
      msg('rebuiltFolders', {
        count: folders.length,
        filed: i18n.t('importLog:shared.filedNotes', { count: filedCount }),
      }),
    );
  }

  if (stats.tooLargeMedia > 0) {
    warnings.push(mediaTooLargeWarning(stats.tooLargeMedia));
  }
  if (stats.skippedLegacyDoc > 0) {
    warnings.push(msg('skippedLegacyDoc', { count: stats.skippedLegacyDoc }));
  }
  if (stats.skippedEncrypted > 0) {
    warnings.push(msg('skippedEncrypted', { count: stats.skippedEncrypted }));
  }
  for (const name of stats.leftOut) warnings.push(i18n.t('importLog:shared.partLeftOut', { file: name }));

  return {
    notes,
    warnings,
    transforms,
    source: 'documents',
    ...(blobs.size > 0 ? { blobs } : {}),
    ...(folders.length > 0 ? { folders } : {}),
  };
}

export const parseDocuments = withBareLinks(parseDocumentsRaw);
