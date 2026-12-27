import type JSZip from 'jszip';
import { guardMarkdownLineStart } from '../markdownEscape';
import type { FileKeys } from './fileRefs';
import { codeTicks } from './importHelpers';
import {
  attr,
  buildPipeTable,
  childElements,
  colorToCellFill,
  descendants,
  findZipEntry,
  firstChild,
  localName,
  wrappedChildren,
  parseOfficeXml,
  parseOoxmlRels,
  readOoxmlDates,
} from './officeCommon';
import { nearestHighlight, nearestTextColor } from './paletteColor';
import type { ImportBlob } from './types';
import { ImportTooLargeError, zipEntryText } from './zipEntry';
import {
  msg,
  MONO_FONT_RE,
  type InlineMarks,
  type DocStats,
  type DocOutput,
  formatInlineRun,
  formatLink,
  collapseBlankLines,
  applyAlignment,
  documentImages,
} from './documentCommon';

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

function readDocxRunMarks(rPr: Element | null, bodyRun = false): InlineMarks {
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
    // Word export writes the print stylesheet's ink on ordinary runs. A Gray
    // mark would override the editor theme and print too faintly on white.
    const defaultInk = bodyRun && /^4a4a4a$/i.test(val) && !attr(colorEl, 'themeColor');
    if (!defaultInk && /^[0-9a-fA-F]{6}$/.test(val)) {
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
  } catch (err) {
    if (err instanceof ImportTooLargeError) throw err;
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
  } catch (err) {
    if (err instanceof ImportTooLargeError) throw err;
  }
  return result;
}

export async function parseDocxZip(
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

  // Stop at the first exhausted budget before inflating another optional part.
  const styles = await parseDocxStyles(zip);
  const numDefs = await parseDocxNumbering(zip);
  const rels = await parseOoxmlRels(zip, 'word/_rels/document.xml.rels', 'word');
  const dates = await readOoxmlDates(zip, fallbackIso);

  let hadFormatting = false;
  let tableCount = 0;
  let hadChecklist = false;
  let truncated = false;

  const imageKey = documentImages(zip, fileKeys, blobs, stats);
  const resolveImageKey = (rId: string) => {
    const rel = rels.get(rId);
    return rel && !rel.external ? imageKey(rel.target, rId) : null;
  };

  /** Convert inline children of a paragraph (`w:r`, `w:hyperlink`, `w:sdt`) into Markdown text + image placeholders. */
  const renderParagraphInline = async (
    para: Element,
    baseMarks: InlineMarks,
    context: 'body' | 'styled' | 'cell',
  ): Promise<{ text: string; images: string[]; checkboxState: 'checked' | 'unchecked' | null }> => {
    const inTableCell = context === 'cell';
    let text = '';
    const images: string[] = [];
    let checkboxState: 'checked' | 'unchecked' | null = null;

    const renderRun = async (run: Element, inherited: InlineMarks): Promise<string> => {
      const rPr = firstChild(run, 'rPr');
      const rStyleEl = rPr ? firstChild(rPr, 'rStyle') : null;
      const rStyleId = rStyleEl ? attr(rStyleEl, 'val') : null;
      const styleMarks = rStyleId ? resolveDocxStyle(styles, rStyleId).marks : {};
      const ownMarks = readDocxRunMarks(rPr, context !== 'styled' && !rStyleId && !inherited.color);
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
    const controls = ['sdt', 'sdtContent'];
    const MAX_DOCX_COLS = 256;
    const MAX_DOCX_TABLE_CELLS = 50_000;
    let maxCols = 0;
    for (const tr of wrappedChildren(tbl, 'tr', controls)) {
      const rawCells = [...wrappedChildren(tr, 'tc', controls)];
      if (rawCells.length === 0) continue;
      const plannedCols = Math.min(rawCells.length, MAX_DOCX_COLS);
      if (rawCells.length > MAX_DOCX_COLS) truncated = true;
      const nextMaxCols = Math.max(maxCols, plannedCols);
      // Cap the dense rectangular grid buildPipeTable materializes before rendering cells or registering media.
      if ((rows.length + 1) * nextMaxCols > MAX_DOCX_TABLE_CELLS) {
        truncated = true;
        break;
      }
      const rowCells: string[] = [];
      const rowFills: (string | null)[] = [];
      for (let ci = 0; ci < plannedCols; ci++) {
        const tc = rawCells[ci]!;
        const tcPr = firstChild(tc, 'tcPr');
        const shd = tcPr ? firstChild(tcPr, 'shd') : null;
        const fill = colorToCellFill(shd ? attr(shd, 'fill') : null);
        rowFills.push(fill);

        const parts: string[] = [];
        for (const p of wrappedChildren(tc, 'p', [...controls, 'tbl', 'tr', 'tc'])) {
          const { text, images } = await renderParagraphInline(p, {}, 'cell');
          const combined = [text.trim(), ...images].filter(Boolean).join(' ');
          if (combined) parts.push(combined);
        }
        rowCells.push(parts.join('<br>'));
      }
      maxCols = nextMaxCols;
      rows.push(rowCells);
      fills.push(rowFills);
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
      const code = codeLines.join('\n');
      const fence = codeTicks(code);
      blocks.push(`${fence}\n${code}\n${fence}`);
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
    const body = headingLevel === null && (!pStyleId || pStyleId === 'Normal' || pStyleId === 'ListParagraph');
    const { text, images, checkboxState } = await renderParagraphInline(el, baseMarks, body ? 'body' : 'styled');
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
    ...(truncated ? { truncated: true as const } : {}),
  };
}
