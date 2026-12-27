import type JSZip from 'jszip';
import { guardMarkdownLineStart } from '../markdownEscape';
import type { FileKeys } from './fileRefs';
import { cleanPath, codeTicks } from './importHelpers';
import {
  attr,
  buildPipeTable,
  childElements,
  colorToCellFill,
  descendants,
  findZipEntry,
  firstChild,
  isOdfEncrypted,
  localName,
  odfCount,
  odfRows,
  odfValue,
  unsupportedOdfCell,
  parseOfficeXml,
  readOdfDates,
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

function hasOdtMedia(cellEl: Element): boolean {
  const all = cellEl.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i]!;
    const ln = localName(el);
    if (ln === 'frame' || ln === 'image' || ln === 'object' || ln === 'line-break') return true;
    if (ln === 'a' && attr(el, 'href')?.trim()) return true;
  }
  return false;
}

export async function parseOdtZip(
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
    } catch (err) {
      if (err instanceof ImportTooLargeError) throw err;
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
  const imageKey = documentImages(zip, fileKeys, blobs, stats);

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
      const count = Math.min(odfCount(el, 'c'), 64);
      return ' '.repeat(count);
    }
    if (ln === 'tab') return ' ';
    if (ln === 'line-break') return inTableCell ? '<br>' : '\\\n';

    if (ln === 'frame') {
      const box = firstChild(el, 'text-box');
      if (box) return { el: box, marks: inherited, next: 0, out: '', href: null };
      const imgEl = descendants(el, 'image')[0];
      const href = imgEl ? attr(imgEl, 'href') : null;
      if (href) {
        const cleaned = cleanPath(href);
        if (cleaned) {
          const key = await imageKey(cleaned);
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
        const child = top.el.childNodes[top.next++]!;
        if (localName(top.el) === 'text-box') {
          if (child.nodeType !== 1) continue;
          if (top.out) top.out += '<br>';
        }
        await step(child, top.marks);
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
    const MAX_ODT_COL_REPEAT = 64;
    const MAX_ODT_COLS = 256;
    const MAX_ODT_TABLE_CELLS = 50_000;
    let maxCols = 0;
    for (const rowEl of odfRows(tableEl)) {
      const rawCells = childElements(rowEl).filter((ch) => {
        const ln = localName(ch);
        return ln === 'table-cell' || ln === 'covered-table-cell';
      });
      const plan: {
        cellEl: Element;
        ln: string;
        repeat: number;
        style: ReturnType<typeof resolveOdtStyle> | null;
      }[] = [];
      let plannedCols = 0;
      for (let ci = 0; ci < rawCells.length; ci++) {
        const cellEl = rawCells[ci]!;
        const ln = localName(cellEl);
        const repRaw = Number.parseInt(attr(cellEl, 'number-columns-repeated') ?? '1', 10);
        const repeat = Number.isFinite(repRaw) && repRaw > 1 ? Math.min(repRaw, MAX_ODT_COL_REPEAT) : 1;
        const style = ln === 'covered-table-cell' ? null : resolveOdtStyle(styles, attr(cellEl, 'style-name'));
        const hasContent =
          ln !== 'covered-table-cell' &&
          Boolean(style?.fill || cellEl.textContent?.trim() || odfValue(cellEl) || hasOdtMedia(cellEl));
        // Blank repeats past the cap drop nothing a person wrote; a cell with content or a fill does.
        if (hasContent && repRaw > MAX_ODT_COL_REPEAT) truncated = true;
        const count = ln !== 'covered-table-cell' && !hasContent && ci === rawCells.length - 1 ? 1 : repeat;
        const room = MAX_ODT_COLS - plannedCols;
        if (room > 0) plannedCols += Math.min(count, room);
        plan.push({ cellEl, ln, repeat, style });
      }
      // Check dense grid budget before rendering cells so rejected rows never register images or spend quota.
      if (plannedCols > 0 && (rows.length + 1) * Math.max(maxCols, plannedCols) > MAX_ODT_TABLE_CELLS) {
        truncated = true;
        break;
      }
      const cells: string[] = [];
      const rowFills: (string | null)[] = [];
      for (let ci = 0; ci < plan.length; ci++) {
        const { cellEl, ln, repeat, style } = plan[ci]!;
        if (ln === 'covered-table-cell') {
          const room = MAX_ODT_COLS - cells.length;
          if (room <= 0) continue;
          const add = Math.min(repeat, room);
          for (let k = 0; k < add; k++) {
            cells.push('');
            rowFills.push(null);
          }
          continue;
        }
        if (cells.length >= MAX_ODT_COLS) {
          if (style!.fill || cellEl.textContent?.trim() || odfValue(cellEl) || hasOdtMedia(cellEl)) truncated = true;
          continue;
        }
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
        const cellText = parts.join('<br>') || formatInlineRun(odfValue(cellEl), {}, true);
        if (unsupportedOdfCell(cellEl, 'odt') || (!cellText && attr(cellEl, 'formula'))) stats.unsupportedCells++;
        const count = !cellText && !style!.fill && ci === plan.length - 1 ? 1 : repeat;
        const room = MAX_ODT_COLS - cells.length;
        const add = Math.min(count, room);
        if ((cellText || style!.fill || hasOdtMedia(cellEl)) && count > room) truncated = true;
        for (let k = 0; k < add; k++) {
          cells.push(cellText);
          rowFills.push(style!.fill);
        }
      }
      if (cells.length > 0) {
        const nextMaxCols = Math.max(maxCols, cells.length);
        // Cap the dense rectangular grid buildPipeTable materializes so wide + tall tables cannot OOM.
        if ((rows.length + 1) * nextMaxCols > MAX_ODT_TABLE_CELLS) {
          truncated = true;
          break;
        }
        maxCols = nextMaxCols;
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
      const code = codeLines.join('\n');
      const fence = codeTicks(code);
      blocks.push(`${fence}\n${code}\n${fence}`);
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
      const box = ln === 'frame' ? firstChild(ch, 'text-box') : null;
      if (ln === 'section' || box) {
        const kids = childElements(box ?? ch);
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
