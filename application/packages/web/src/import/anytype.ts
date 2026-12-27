import type { ImportBlob, ImportedNote, ParsedImport } from './types';
import type JSZip from 'jszip';
import { ImportBudget, ZIP_TEXT_ENTRY_LIMIT, mediaTooLargeWarning, zipEntryMedia, zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';
import { normalizeTag } from '../notesRepo';
import { createFolder, type FolderDef } from '../folders';
import { IMPORT_FOLDER_LIMIT } from './folderImport';
import { withBareLinks } from './bareLinks';
import { noteLinkTarget } from '../noteLinks';
import { importedFileMime, isBlobReferenced } from './blobImport';
import { detailsToFold } from './detailsFold';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import i18n from '../i18n';
import { codeTicks, num, sanitizeBlockLatex, str } from './importHelpers';
import {
  msg, type Json, isObj, own, strList, enumName, normPath, paletteName, CALLOUT_BY_COLOR,
  readMarks, type Mark, type Mode, type InlineCtx, safeUrl, renderInline, newCounts,
} from './anytypeText';
import { parseAnytypeMarkdown } from './anytypeMarkdown';

/**
 * Anytype importer: Any-Block v1 JSON (primary; entries use `/` or, from
 * Windows, `\`; shape in anytype-heart `pb/protos/snapshot.proto`) or the
 * lossy Markdown export. Toggles import folded: Anytype keeps the open state
 * on the device only.
 */

// models.proto: Block.Content.Text.Style and Mark.Type, in enum order.
const TEXT_STYLES = ['Paragraph', 'Header1', 'Header2', 'Header3', 'Header4', 'Quote', 'Code', 'Title', 'Checkbox', 'Marked', 'Numbered', 'Toggle', 'Description', 'Callout', 'ToggleHeader1', 'ToggleHeader2', 'ToggleHeader3'] as const;
const LAYOUT_STYLES = ['Row', 'Column', 'Div', 'Header', 'TableRows', 'TableColumns'] as const;
const LATEX_PROCESSORS = ['Latex', 'Mermaid', 'Chart', 'Youtube', 'Vimeo', 'Soundcloud', 'GoogleMaps', 'Miro', 'Figma', 'Twitter', 'OpenStreetMap', 'Reddit', 'Facebook', 'Instagram', 'Telegram', 'GithubGist', 'Codepen', 'Bilibili', 'Excalidraw', 'Kroki', 'Graphviz', 'Sketchfab', 'Image', 'Drawio', 'Spotify'] as const;
const FILE_TYPES = ['None', 'File', 'Image', 'Video', 'Audio', 'PDF'] as const;
const ALIGNS = ['AlignLeft', 'AlignCenter', 'AlignRight', 'AlignJustify'] as const;

// models.proto: ObjectType.Layout.
const LAYOUT_BASIC = 0;
const LAYOUT_TODO = 2;
const LAYOUT_SET = 3;
const LAYOUT_NOTE = 9;
const LAYOUT_BOOKMARK = 11;
const LAYOUT_COLLECTION = 14;
const NOTE_LAYOUTS = new Set([LAYOUT_BASIC, LAYOUT_TODO, LAYOUT_NOTE, LAYOUT_BOOKMARK]);

// models.proto: RelationFormat.
const FMT_NUMBER = 2;
const FMT_STATUS = 3;
const FMT_DATE = 4;
const FMT_FILE = 5;
const FMT_CHECKBOX = 6;
const FMT_TAG = 11;
const FMT_OBJECT = 100;

/** A key Anytype makes for a property the person created (a BSON object id). */
const CUSTOM_KEY = /^[0-9a-f]{24}$/;

/** The top-level folders of one space in the export. */
const SPACE_DIRS = /^(?:(.*)\/)?(objects|types|relations|relationsOptions|templates|filesObjects|files)\/([^/]+)$/;

/* ------------------------------------------------------------------ */
/* The Any-Block JSON export                                           */
/* ------------------------------------------------------------------ */

interface AnyObject {
  id: string;
  sbType: string;
  details: Json;
  blocks: Map<string, Json>;
  objectTypes: string[];
  collection: string[];
}

interface FileObject {
  name: string;
  mime: string;
  /** Normalized path of the bytes inside the zip, or '' when the export has none. */
  path: string;
}

function readSnapshot(raw: unknown): AnyObject | null {
  const snapshot = own(raw, 'snapshot');
  const data = own(snapshot, 'data');
  const details = own(data, 'details');
  if (!isObj(details)) return null;
  const id = str(own(details, 'id'));
  const blocks = new Map<string, Json>();
  const list = own(data, 'blocks');
  if (Array.isArray(list)) for (const b of list) if (isObj(b) && typeof b.id === 'string') blocks.set(b.id, b);
  return {
    id,
    sbType: str(own(raw, 'sbType')),
    details,
    blocks,
    objectTypes: strList(own(data, 'objectTypes')),
    collection: strList(own(own(data, 'collections'), 'objects')),
  };
}

function layoutOf(o: AnyObject): number {
  return num(own(o.details, 'resolvedLayout')) ?? num(own(o.details, 'layout')) ?? LAYOUT_BASIC;
}

/** Unix seconds from the file, or null for a value no real page has. */
function isoFromSeconds(v: unknown, nowMs: number): string | null {
  const s = num(v);
  if (s === null || s <= 0) return null;
  const ms = s * 1000;
  if (ms > nowMs + 366 * 86_400_000) return null;
  return new Date(ms).toISOString();
}

/** The first line of text in a block tree, for a page with no name. */
function firstLine(o: AnyObject): string {
  const seen = new Set<string>();
  const walk = (id: string, depth: number): string => {
    if (seen.has(id) || depth > 64) return '';
    seen.add(id);
    const b = o.blocks.get(id);
    if (!b) return '';
    const text = own(b, 'text');
    if (isObj(text) && id !== 'title') {
      const style = enumName(own(text, 'style'), TEXT_STYLES, 'Paragraph');
      const line = str(own(text, 'text')).split('\n').find((l) => l.trim()) ?? '';
      if (style !== 'Code' && style !== 'Title' && line.trim()) return line.trim().slice(0, 200);
    }
    for (const c of strList(own(b, 'childrenIds'))) {
      const found = walk(c, depth + 1);
      if (found) return found;
    }
    return '';
  };
  return walk(o.id, 0);
}

interface Chunk {
  text: string;
  /** A list item: the next item of the same kind follows on the next line. */
  list?: 'bullet' | 'number' | 'task';
}

function joinChunks(chunks: Chunk[]): string {
  let out = '';
  chunks.forEach((c, i) => {
    if (i > 0) {
      const prev = chunks[i - 1]!;
      out += prev.list && prev.list === c.list ? '\n' : '\n\n';
    }
    out += c.text;
  });
  return out;
}

const indentLines = (text: string, pad: string): string => text.split('\n').map((l) => (l ? pad + l : l)).join('\n');
const quoteLines = (text: string): string[] => text.split('\n').map((l) => (l ? `> ${l}` : '>'));

async function parseAnyBlock(entries: Map<string, JSZip.JSZipObject>, file: File, onProgress?: (msg: string) => void): Promise<ParsedImport> {
  onProgress?.(msg('readingObjects'));
  const nowMs = Date.now();
  const objects: AnyObject[] = [];
  const typeKeys = new Map<string, string>();
  const relations = new Map<string, { name: string; format: number }>();
  const options = new Map<string, string>();
  const fileObjects = new Map<string, FileObject>();
  let templates = 0;
  let damaged = 0;

  for (const [path, entry] of entries) {
    const m = SPACE_DIRS.exec(path);
    if (!m || m[2] === 'files' || !m[3]!.endsWith('.pb.json')) continue;
    const root = m[1] ? `${m[1]}/` : '';
    let raw: unknown;
    try {
      raw = JSON.parse(await zipEntryText(entry));
    } catch (err) {
      if (err instanceof SyntaxError) {
        damaged++;
        continue;
      }
      throw err;
    }
    const o = readSnapshot(raw);
    if (!o) {
      damaged++;
      continue;
    }
    const d = o.details;
    switch (m[2]) {
      case 'objects':
        if (o.sbType === 'Template') templates++;
        else if (o.sbType === 'FileObject') fileObjects.set(o.id, fileObjectOf(d, root));
        else objects.push(o);
        break;
      case 'templates':
        templates++;
        break;
      case 'types':
        if (o.id) typeKeys.set(o.id, str(own(d, 'uniqueKey')));
        break;
      case 'relations': {
        const key = str(own(d, 'relationKey'));
        if (key) relations.set(key, { name: str(own(d, 'name')), format: num(own(d, 'relationFormat')) ?? 0 });
        break;
      }
      case 'relationsOptions':
        if (o.id) options.set(o.id, str(own(d, 'name')));
        break;
      case 'filesObjects':
        if (o.id) fileObjects.set(o.id, fileObjectOf(d, root));
        break;
    }
  }

  const typeKey = (o: AnyObject): string => o.objectTypes[0] ?? typeKeys.get(str(own(o.details, 'type'))) ?? '';
  const isNoteObject = (o: AnyObject): boolean =>
    o.sbType === 'Page' && NOTE_LAYOUTS.has(layoutOf(o)) && typeKey(o) !== 'ot-template' && own(o.details, 'isHidden') !== true && own(o.details, 'isDeleted') !== true;

  const pages = objects.filter(isNoteObject);
  const sets = objects.filter((o) => o.sbType === 'Page' && layoutOf(o) === LAYOUT_SET).length;
  const collections = objects.filter((o) => o.sbType === 'Page' && layoutOf(o) === LAYOUT_COLLECTION);
  const byId = new Map(objects.map((o) => [o.id, o]));

  if (pages.length === 0) throw new Error(msg('noPages'));

  // Titles first: every note-link needs its target's title.
  const titles = new Map<string, string>();
  for (const o of pages) {
    const name = str(own(o.details, 'name')).replace(/\s+/g, ' ').trim();
    titles.set(o.id, layoutOf(o) === LAYOUT_NOTE || !name ? firstLine(o) : name);
  }

  const counts = newCounts();
  const blobs = new Map<string, ImportBlob>();
  const blobKeyOf = new Map<string, string | null>();

  /** The blob key of one file object, read on first use; null when the bytes are not in the export. */
  const fileKey = async (id: string): Promise<string | null> => {
    if (blobKeyOf.has(id)) return blobKeyOf.get(id)!;
    const fo = fileObjects.get(id);
    const entry = fo?.path ? entries.get(fo.path) : undefined;
    let key: string | null = null;
    if (fo && entry) {
      const data = await zipEntryMedia(entry);
      if (data) {
        key = `anytype-file:${String(blobs.size + 1).padStart(6, '0')}`;
        const declared = fo.mime.split(';')[0]!.trim().toLowerCase();
        const mime = importedFileMime(fo.name, declared, data);
        blobs.set(key, { data: new Uint8Array(data), mime, name: fo.name });
      } else counts.tooLarge++;
    }
    blobKeyOf.set(id, key);
    return key;
  };
  const fileName = (id: string): string => fileObjects.get(id)?.name ?? '';
  const missingFileMarker = (name: string): string => `\`[file: ${(name || '?').replace(/`/g, "'")} - not in the Anytype export]\``;

  const noteLink = (id: string, label: string, mode: Mode): string | null => {
    const title = titles.get(id);
    if (title === undefined) return null;
    const target = noteLinkTarget(title);
    const clean = label.replace(/[[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!target) return clean ? escapeMarkdownText(clean) : null;
    counts.noteLinks++;
    return mode === 'cell' || !clean || clean === target ? `[[${target}]]` : `[[${target}|${clean}]]`;
  };

  /**
   * A mark that names an object. A file object is linked in a second pass,
   * because reading its bytes is async: the renderer leaves a placeholder.
   */
  const pendingFiles = new Map<string, { id: string; label: string }>();
  const inlineCtx: InlineCtx = {
    output: new ImportBudget(ZIP_TEXT_ENTRY_LIMIT),
    counts,
    objectLink(id, label, mode) {
      const link = noteLink(id, label, mode);
      if (link !== null) return link;
      if (fileObjects.has(id) && mode !== 'html') {
        const token = `\u0000anytype-pending-${pendingFiles.size}\u0000`;
        pendingFiles.set(token, { id, label });
        return token;
      }
      if (!byId.has(id)) counts.missingLinks++;
      return null;
    },
  };

  const textOf = (b: Json, mode: Mode, extra: Mark[] = []): string => {
    const t = own(b, 'text');
    const text = str(own(t, 'text'));
    const marks = [...readMarks(own(t, 'marks'), text.length), ...extra];
    return renderInline(text, marks, mode, inlineCtx);
  };

  /** Whole-block colors become marks over the whole text. */
  const blockColorMarks = (b: Json): Mark[] => {
    const t = own(b, 'text');
    const len = str(own(t, 'text')).length;
    const out: Mark[] = [];
    const color = str(own(t, 'color'));
    const bg = str(own(b, 'backgroundColor'));
    if (color && color !== 'default') out.push({ from: 0, to: len, type: 'TextColor', param: color });
    if (bg && bg !== 'default') out.push({ from: 0, to: len, type: 'BackgroundColor', param: bg });
    return out;
  };

  const renderTable = (b: Json, o: AnyObject): string => {
    const kids = strList(own(b, 'childrenIds')).map((id) => o.blocks.get(id));
    const layout = (k: Json | undefined) => enumName(own(own(k, 'layout'), 'style'), LAYOUT_STYLES, '');
    const cols = strList(own(kids.find((k) => layout(k) === 'TableColumns'), 'childrenIds'));
    const rows = strList(own(kids.find((k) => layout(k) === 'TableRows'), 'childrenIds'));
    if (cols.length === 0 || rows.length === 0) return '';
    counts.tables++;
    const cellText = (rowId: string, colId: string) => {
      const cell = o.blocks.get(`${rowId}-${colId}`);
      if (!cell || !isObj(own(cell, 'text'))) return ' ';
      // escapeMarkdownText already escapes a typed pipe; a pipe a link adds is encoded.
      return textOf(cell, 'cell').trim() || ' ';
    };
    const grid = rows.map((r) => ({ header: own(own(o.blocks.get(r), 'tableRow'), 'isHeader') === true, cells: cols.map((c) => cellText(r, c)) }));
    const firstIsHeader = grid[0]!.header;
    const header = firstIsHeader ? grid[0]!.cells : cols.map(() => ' ');
    const body = firstIsHeader ? grid.slice(1) : grid;
    return [
      `| ${header.join(' | ')} |`,
      `| ${cols.map(() => '---').join(' | ')} |`,
      ...body.map((r) => `| ${r.cells.join(' | ')} |`),
    ].join('\n');
  };

  /**
   * Row, Column and Div layout blocks only group their children (Anytype
   * wraps long pages in Divs of 50 blocks), so they are opened in place: a
   * numbered list that runs across two of them keeps counting.
   */
  const expandLayout = (ids: string[], o: AnyObject, seen: Set<string>, depth: number): string[] => {
    const out: string[] = [];
    for (const id of ids) {
      const b = o.blocks.get(id);
      const layout = own(b, 'layout');
      const style = isObj(layout) ? enumName(own(layout, 'style'), LAYOUT_STYLES, 'Div') : '';
      if (b && (style === 'Row' || style === 'Column' || style === 'Div') && !seen.has(id) && depth < 48) {
        seen.add(id);
        if (str(own(b, 'backgroundColor')) && str(own(b, 'backgroundColor')) !== 'default') counts.droppedColors++;
        out.push(...expandLayout(strList(own(b, 'childrenIds')), o, seen, depth + 1));
      } else out.push(id);
    }
    return out;
  };

  const resolveObjectRef = async (id: string): Promise<string | null> => {
    const link = noteLink(id, '', 'md');
    if (link) return link;
    if (fileObjects.has(id)) {
      const key = await fileKey(id);
      if (key) return `[${escapeMarkdownText(fileName(id))}](${key})`;
      counts.missingFiles++;
      return missingFileMarker(fileName(id));
    }
    const name = str(own(byId.get(id)?.details, 'name')).trim();
    return name ? escapeMarkdownText(name) : null;
  };

  const renderBlocks = async (ids: string[], o: AnyObject, seen: Set<string>, depth: number): Promise<Chunk[]> => {
    const chunks: Chunk[] = [];
    let number = 0;
    for (const id of expandLayout(ids, o, seen, depth)) {
      if (seen.has(id) || depth > 48) continue;
      seen.add(id);
      const b = o.blocks.get(id);
      if (!b) continue;
      const kids = strList(own(b, 'childrenIds'));
      const children = () => renderBlocks(kids, o, seen, depth + 1);
      const text = own(b, 'text');
      const style = isObj(text) ? enumName(own(text, 'style'), TEXT_STYLES, 'Paragraph') : '';
      if (style !== 'Numbered') number = 0;
      const align = enumName(own(b, 'align'), ALIGNS, 'AlignLeft');
      const alignCss = align === 'AlignCenter' ? 'center' : align === 'AlignRight' ? 'right' : align === 'AlignJustify' ? 'justify' : '';

      if (isObj(text)) {
        if (style === 'Title' || id === 'title') continue;
        if (style === 'Description' || id === 'description') continue; // written from details
        const raw = str(own(text, 'text'));
        const colors = style === 'Code' || style === 'Callout' ? [] : blockColorMarks(b);
        if (alignCss && !['Paragraph', 'Header1', 'Header2', 'Header3', 'Header4'].includes(style)) counts.droppedAlign++;

        if (style === 'Code') {
          if (blockColorMarks(b).length) counts.droppedColors++;
          counts.codeBlocks++;
          const rawLang = str(own(own(b, 'fields'), 'lang')).trim();
          const lang = /^[\w#+.-]{1,30}$/.test(rawLang) && !/^(plain|plaintext|text|none)$/i.test(rawLang) ? rawLang : '';
          const fence = codeTicks(raw);
          chunks.push({ text: `${fence}${lang}\n${raw}\n${fence}` });
          chunks.push(...(await children()));
          continue;
        }

        if (style === 'Marked' || style === 'Numbered' || style === 'Checkbox') {
          const kind = style === 'Marked' ? 'bullet' : style === 'Numbered' ? 'number' : 'task';
          if (kind === 'number') number++;
          if (kind === 'task') counts.checklists++;
          const marker = kind === 'bullet' ? '- ' : kind === 'number' ? `${number}. ` : `- [${own(text, 'checked') === true ? 'x' : ' '}] `;
          const pad = kind === 'number' ? ' '.repeat(marker.length) : '  ';
          const lines = textOf(b, 'md', colors).split('\n');
          const own0 = `${marker}${lines.map((l, i) => (i === 0 ? l : `${pad}${l || '&nbsp;'}`)).join('\\\n')}`.trimEnd();
          const sub = await children();
          chunks.push({ text: sub.length ? `${own0}\n${indentLines(joinChunks(sub), pad)}` : own0, list: kind });
          continue;
        }

        if (style === 'Toggle' || style.startsWith('ToggleHeader')) {
          counts.folds++;
          const title = textOf(b, 'md', colors).replace(/\\?\n/g, ' ').trim();
          const body = joinChunks(await children());
          chunks.push({ text: [`> [!fold]- ${title}`.trimEnd(), ...(body ? quoteLines(body) : [])].join('\n') });
          continue;
        }

        if (style === 'Callout') {
          counts.callouts++;
          const name = paletteName(str(own(b, 'backgroundColor'))) ?? paletteName(str(own(text, 'color')));
          const type = (name && CALLOUT_BY_COLOR.get(name)) || 'note';
          const inner = textOf(b, 'md');
          const own0 = inner.trim() ? inner.split('\n').map((l) => guardMarkdownLineStart(l) || '&nbsp;').join('\\\n') : '';
          const body = joinChunks([...(own0 ? [{ text: own0 }] : []), ...(await children())]);
          chunks.push({ text: [`> [!${type}]+`, ...(body ? quoteLines(body) : [])].join('\n') });
          continue;
        }

        if (style === 'Quote') {
          const lines = textOf(b, 'md', colors).split('\n');
          // A blank line inside the text is a paragraph break inside the quote.
          const parts: string[] = [];
          lines.forEach((l, i) => {
            if (!l) {
              parts.push('');
              return;
            }
            const next = lines[i + 1];
            parts.push(guardMarkdownLineStart(l) + (next ? '\\' : ''));
          });
          const sub = joinChunks(await children());
          chunks.push({ text: [...quoteLines(parts.join('\n')), ...(sub ? ['>', ...quoteLines(sub)] : [])].join('\n') });
          continue;
        }

        const heading = /^Header([1-4])$/.exec(style);
        if (heading) {
          const level = Number(heading[1]);
          if (!raw.trim()) {
            chunks.push(...(await children()));
            continue;
          }
          if (alignCss) {
            counts.aligned++;
            chunks.push({ text: `<h${level} style="text-align: ${alignCss}">${textOf(b, 'html', colors).replace(/<br>/g, ' ')}</h${level}>` });
          } else chunks.push({ text: `${'#'.repeat(level)} ${textOf(b, 'md', colors).replace(/\n/g, ' ')}` });
          chunks.push(...(await children()));
          continue;
        }

        // Paragraph, and any style this reader does not know, as a paragraph.
        if (!raw.trim()) chunks.push({ text: '&nbsp;' });
        else if (alignCss) {
          counts.aligned++;
          chunks.push({ text: `<p style="text-align: ${alignCss}">${textOf(b, 'html', colors)}</p>` });
        } else {
          const lines = textOf(b, 'md', colors).split('\n');
          chunks.push({ text: lines.map((l) => guardMarkdownLineStart(l) || '&nbsp;').join('\\\n') });
        }
        chunks.push(...(await children()));
        continue;
      }

      if (str(own(b, 'backgroundColor')) && str(own(b, 'backgroundColor')) !== 'default') counts.droppedColors++;
      if (alignCss) counts.droppedAlign++;

      if (isObj(own(b, 'layout'))) continue; // the header (title, description, featured properties: from details)
      if (isObj(own(b, 'smartblock'))) {
        chunks.push(...(await children()));
        continue;
      }
      if (isObj(own(b, 'div'))) {
        chunks.push({ text: '---' });
        continue;
      }
      if (isObj(own(b, 'table'))) {
        const t = renderTable(b, o);
        if (t) chunks.push({ text: t });
        continue;
      }
      const latex = own(b, 'latex');
      if (isObj(latex)) {
        const src = str(own(latex, 'text')).trim();
        if (!src) continue;
        const label = enumName(own(latex, 'processor'), LATEX_PROCESSORS, 'Latex');
        const proc = label.length > 0 && label.length <= 30 && !/[^\w+-]/.test(label) ? label : 'Latex';
        if (proc === 'Latex') {
          counts.math++;
          chunks.push({ text: `$$${sanitizeBlockLatex(src)}$$` });
        } else {
          const mermaid = proc === 'Mermaid';
          counts[mermaid ? 'mermaid' : 'embeds']++;
          const url = !mermaid && /^https?:\/\/\S+$/i.test(src) ? safeUrl(src, 'md') : null;
          if (url) chunks.push({ text: `[${escapeMarkdownText(src)}](${url})` });
          else {
            const fence = codeTicks(src);
            chunks.push({ text: `${fence}${proc.toLowerCase()}\n${src}\n${fence}` });
          }
        }
        continue;
      }
      const bookmark = own(b, 'bookmark');
      if (isObj(bookmark)) {
        const url = safeUrl(str(own(bookmark, 'url')), 'md');
        if (!url) continue;
        const title = str(own(bookmark, 'title')).replace(/\s+/g, ' ').trim();
        chunks.push({ text: `[${escapeMarkdownText(title || str(own(bookmark, 'url')).trim())}](${url})` });
        continue;
      }
      const link = own(b, 'link');
      if (isObj(link)) {
        const target = str(own(link, 'targetBlockId'));
        const ref = await resolveObjectRef(target);
        if (ref !== null) chunks.push({ text: ref });
        else counts.missingLinks++;
        continue;
      }
      const fileBlock = own(b, 'file');
      if (isObj(fileBlock)) {
        const target = str(own(fileBlock, 'targetObjectId'));
        if (!target) {
          if (str(own(fileBlock, 'name'))) {
            counts.missingFiles++;
            chunks.push({ text: missingFileMarker(str(own(fileBlock, 'name'))) });
          }
          continue;
        }
        const name = fileName(target) || str(own(fileBlock, 'name'));
        const key = await fileKey(target);
        if (!key) {
          counts.missingFiles++;
          chunks.push({ text: missingFileMarker(name) });
          continue;
        }
        const image = enumName(own(fileBlock, 'type'), FILE_TYPES, 'File') === 'Image';
        const label = name.replace(/[[\]]/g, '');
        chunks.push({ text: image ? `![${label}](${key})` : `[${label}](${key})` });
        continue;
      }
      if (isObj(own(b, 'featuredRelations'))) continue;
      // Table of contents, a property block, an inline set or collection view, a widget.
      counts.droppedBlocks++;
      if (kids.length) chunks.push(...(await children()));
    }
    return chunks;
  };

  /** A custom property value as text, or '' when it holds nothing. */
  const propertyValue = async (format: number, value: unknown): Promise<string> => {
    if (format === FMT_NUMBER) {
      const n = num(value);
      return n === null ? '' : String(n);
    }
    if (format === FMT_DATE) {
      const iso = isoFromSeconds(value, nowMs);
      if (!iso) return '';
      return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
    }
    if (format === FMT_STATUS || format === FMT_TAG) {
      return strList(value).map((id) => options.get(id) ?? '').filter(Boolean).map(escapeMarkdownText).join(', ');
    }
    if (format === FMT_OBJECT || format === FMT_FILE) {
      const parts: string[] = [];
      for (const id of strList(value)) {
        const ref = await resolveObjectRef(id);
        if (ref !== null) parts.push(ref);
      }
      return parts.join(', ');
    }
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (Array.isArray(value)) return strList(value).map((v) => escapeMarkdownText(v.replace(/\s+/g, ' ').trim())).filter(Boolean).join(', ');
    return escapeMarkdownText(str(value).replace(/\s+/g, ' ').trim());
  };

  // Collections become folders; a page in several goes into the first.
  onProgress?.(i18n.t('importLog:shared.buildingNotes'));
  collections.sort((a, b) => str(own(a.details, 'name')).localeCompare(str(own(b.details, 'name'))) || a.id.localeCompare(b.id));
  const pageIds = new Set(pages.map((p) => p.id));
  const memberOf = new Map<string, string>();
  let multiCollection = 0;
  const counted = new Set<string>();
  for (const c of collections) {
    if (own(c.details, 'isArchived') === true) continue;
    for (const id of c.collection) {
      if (!pageIds.has(id)) continue;
      if (!memberOf.has(id)) memberOf.set(id, c.id);
      else if (memberOf.get(id) !== c.id && !counted.has(id)) {
        counted.add(id);
        multiCollection++;
      }
    }
  }
  let folderDefs: FolderDef[] = [];
  const folderOf = new Map<string, { id: string; name: string }>();
  let droppedFolders = 0;
  for (const c of collections) {
    if (![...memberOf.values()].includes(c.id)) continue;
    const name = str(own(c.details, 'name')).replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const res = folderDefs.length < IMPORT_FOLDER_LIMIT ? createFolder(folderDefs, name, null) : null;
    if (!res) {
      droppedFolders++;
      continue;
    }
    folderDefs = res.folders;
    folderOf.set(c.id, { id: res.created.id, name: res.created.name });
  }

  const notes: ImportedNote[] = [];
  let starred = 0;
  let binned = 0;
  let tagged = 0;
  const fileTime = file.lastModified && file.lastModified <= nowMs ? new Date(file.lastModified).toISOString() : new Date(nowMs).toISOString();

  for (const o of pages) {
    const d = o.details;
    const layout = layoutOf(o);
    const title = titles.get(o.id) ?? '';
    const top: string[] = [];
    const isTask = layout === LAYOUT_TODO || typeKey(o) === 'ot-task';
    if (isTask) {
      counts.tasks++;
      top.push(`- [${own(d, 'done') === true ? 'x' : ' '}] ${escapeMarkdownText(title)}`.trimEnd());
    }
    if (layout === LAYOUT_BOOKMARK) {
      const url = safeUrl(str(own(d, 'source')), 'md');
      if (url) top.push(`[${escapeMarkdownText(title || str(own(d, 'source')))}](${url})`);
    }
    const props: string[] = [];
    for (const key of Object.keys(d)) {
      if (!CUSTOM_KEY.test(key)) continue;
      const rel = relations.get(key);
      if (!rel) continue;
      const label = escapeMarkdownText(rel.name.replace(/\s+/g, ' ').trim() || key);
      if (rel.format === FMT_CHECKBOX) {
        if (typeof d[key] === 'boolean') props.push(`- [${d[key] ? 'x' : ' '}] ${label}`);
        continue;
      }
      const value = await propertyValue(rel.format, d[key]);
      if (value) props.push(`- ${label}: ${value}`);
    }
    if (props.length) {
      counts.properties++;
      top.push(props.join('\n'));
    }
    const description = str(own(d, 'description')).trim();
    if (description) top.push(description.split('\n').map((l) => guardMarkdownLineStart(escapeMarkdownText(l)) || '&nbsp;').join('\\\n'));

    inlineCtx.output = new ImportBudget(ZIP_TEXT_ENTRY_LIMIT);
    const root = o.blocks.get(o.id);
    const chunks = root ? await renderBlocks(strList(own(root, 'childrenIds')), o, new Set([o.id]), 0) : [];
    // An empty paragraph at the very end is the cursor line every page has.
    while (chunks.length && chunks[chunks.length - 1]!.text === '&nbsp;') chunks.pop();
    let body = joinChunks([...top.map((t) => ({ text: t })), ...chunks]);

    // File links a mention named, now that their bytes can be read.
    for (const [token, { id, label }] of pendingFiles) {
      if (!body.includes(token)) continue;
      const key = await fileKey(id);
      const text = escapeMarkdownText(label.replace(/[[\]]/g, ''));
      body = body.split(token).join(key ? `[${text}](${key})` : text);
      if (!key) counts.missingFiles++;
    }
    pendingFiles.clear();

    body = detailsToFold(body);

    if (str(own(d, 'iconEmoji')) || str(own(d, 'iconImage'))) counts.icons++;
    if (str(own(d, 'coverId')) || (num(own(d, 'coverType')) ?? 0) > 0) counts.covers++;

    const seen = new Set<string>();
    const tags = strList(own(d, 'tag'))
      .map((id) => normalizeTag(options.get(id) ?? ''))
      .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
    if (tags.length) tagged++;

    const createdAt = isoFromSeconds(own(d, 'createdDate'), nowMs) ?? fileTime;
    const updatedAt = isoFromSeconds(own(d, 'lastModifiedDate'), nowMs) ?? createdAt;
    // Anytype's isArchived is its Bin: the page was moved to the bin.
    const inBin = own(d, 'isArchived') === true;
    const isStarred = own(d, 'isFavorite') === true;
    if (inBin) binned++;
    if (isStarred) starred++;
    const folder = folderOf.get(memberOf.get(o.id) ?? '');
    notes.push({
      title,
      body,
      tags,
      createdAt,
      updatedAt,
      ...(inBin ? { trashed: true } : {}),
      ...(isStarred ? { starred: true } : {}),
      ...(isTask ? { type: 'task' as const } : {}),
      ...(folder ? { folderId: folder.id, folderPath: [folder.name] } : {}),
    });
  }

  for (const [key] of blobs) {
    if (!notes.some((n) => isBlobReferenced(key, n.body))) blobs.delete(key);
  }

  const transforms: string[] = [];
  const warnings: string[] = [];
  const t = (key: string, count: number) => {
    if (count > 0) transforms.push(msg(key, { count }));
  };
  const w = (key: string, count: number) => {
    if (count > 0) warnings.push(msg(key, { count }));
  };
  if (folderDefs.length) transforms.push(msg('collections', { count: folderDefs.length }));
  if (counts.noteLinks) transforms.push(i18n.t('importLog:shared.noteLinks', { count: counts.noteLinks }));
  if (blobs.size) transforms.push(i18n.t('importLog:shared.attachments', { count: blobs.size }));
  if (counts.checklists) transforms.push(i18n.t('importLog:shared.checklists', { count: counts.checklists }));
  if (counts.tables) transforms.push(i18n.t('importLog:shared.tables', { count: counts.tables }));
  if (counts.codeBlocks) transforms.push(i18n.t('importLog:shared.codeBlocks', { count: counts.codeBlocks }));
  if (counts.math) transforms.push(i18n.t('importLog:shared.math', { count: counts.math }));
  t('mermaid', counts.mermaid);
  t('callouts', counts.callouts);
  t('toggles', counts.folds);
  t('embeds', counts.embeds);
  t('tasks', counts.tasks);
  t('properties', counts.properties);
  if (counts.colors) transforms.push(msg('colors'));
  if (counts.aligned) transforms.push(i18n.t('importLog:shared.aligned'));
  if (tagged) transforms.push(i18n.t('importLog:shared.tags', { count: tagged }));
  if (starred) transforms.push(i18n.t('importLog:shared.keptStarred', { count: starred }));
  if (binned) transforms.push(i18n.t('importLog:shared.restoredTrashed', { count: binned }));
  if (counts.tooLarge) warnings.push(mediaTooLargeWarning(counts.tooLarge));
  w('missingFiles', counts.missingFiles);
  w('missingLinks', counts.missingLinks);
  w('severalCollections', multiCollection);
  w('droppedFolders', droppedFolders);
  w('sets', sets);
  w('templates', templates);
  w('droppedBlocks', counts.droppedBlocks);
  w('icons', counts.icons);
  w('covers', counts.covers);
  w('droppedColors', counts.droppedColors);
  if (counts.droppedAlign) warnings.push(i18n.t('importLog:shared.droppedAlign'));
  w('damaged', damaged);

  const parsed: ParsedImport = {
    notes,
    warnings,
    transforms,
    source: 'anytype',
  };
  if (folderDefs.length) parsed.folders = folderDefs;
  if (blobs.size) {
    parsed.blobs = blobs;
    parsed.blobBytes = [...blobs.values()].reduce((sum, b) => sum + b.data.length, 0);
  }
  return parsed;
}

function fileObjectOf(d: Json, root: string): FileObject {
  const base = str(own(d, 'name')).replace(/[\\/]/g, '-').trim();
  const ext = str(own(d, 'fileExt')).replace(/[^\w]/g, '');
  const name = base && ext && !base.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${base}.${ext}` : base || (ext ? `file.${ext}` : 'file');
  const source = normPath(str(own(d, 'source')));
  return { name, mime: str(own(d, 'fileMimeType')), path: source ? normPath(`${root}${source}`) : '' };
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

export const parseAnytype = withBareLinks(readAnytype);

async function readAnytype(file: File, onProgress?: (msg: string) => void): Promise<ParsedImport> {
  onProgress?.(i18n.t('importLog:shared.readingZip'));
  let zip: JSZip;
  try {
    zip = await openZip(file);
  } catch {
    throw new Error(msg('notAnytype'));
  }
  // Normalized path -> entry. A Windows export writes backslashes.
  const zipEntries = new Map<string, JSZip.JSZipObject>();
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const path = normPath(entry.name);
    if (path && !path.startsWith('__MACOSX/') && !zipEntries.has(path)) zipEntries.set(path, entry);
  }
  const entries = new Map(zipEntries);
  // One folder around everything (a zipped export folder) is not part of the layout.
  const keys = [...entries.keys()];
  const first = keys[0] ?? '';
  const wrap = first.includes('/') ? first.slice(0, first.indexOf('/') + 1) : '';
  if (wrap && !/^(?:objects|types|relations|relationsOptions|templates|filesObjects|files|schemas|spaces)\/$/.test(wrap) && keys.every((p) => p.startsWith(wrap))) {
    entries.clear();
    for (const p of keys) entries.set(p.slice(wrap.length), zipEntries.get(p)!);
  }

  if (entries.size === 0) throw new Error(i18n.t('importLog:shared.zipEmpty'));
  const paths = [...entries.keys()];
  if (paths.some((p) => /(?:^|\/)objects\/[^/]+\.pb\.json$/.test(p))) return parseAnyBlock(entries, file, onProgress);
  if (paths.some((p) => /(?:^|\/)(?:objects|types|relations)\/[^/]+\.pb$/.test(p))) throw new Error(msg('binaryExport'));
  if (paths.some((p) => /^schemas\/[^/]+\.schema\.json$/.test(p))) return parseAnytypeMarkdown(entries, file, onProgress);
  // A Markdown export without schemas still names one in every front matter.
  for (const p of paths.filter((x) => /\.md$/i.test(x)).slice(0, 5)) {
    const head = (await zipEntryText(entries.get(p)!, 64 * 1024 * 1024)).slice(0, 400);
    if (/^---\r?\n# yaml-language-server: \$schema=schemas[\\/]/.test(head)) return parseAnytypeMarkdown(entries, file, onProgress);
  }
  throw new Error(msg('notAnytype'));
}
