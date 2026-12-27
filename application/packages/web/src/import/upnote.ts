import type JSZip from 'jszip';
import {
  gunzipText,
  ImportBudget,
  ImportTooLargeError,
  mediaTooLargeWarning,
  zipEntryBytes,
  zipEntryMedia,
  zipEntryText,
} from './zipEntry';
import { openZip } from './zipOpen';
import { normalizeTag } from '../notesRepo';
import { extractInlineTags } from '../inlineTags';
import { buildFolderTree } from './folderImport';
import { linkifyCounting } from './linkify';
import {
  type ConvFlags,
  type ConvCtx,
  normalizeText,
  inlineOnly,
  localFileBasename,
  htmlToMarkdown,
} from './upnoteHtml';
import { fileResolver } from './fileRefs';
import { mimeFromExt } from './blobImport';
import type { ImportedNote, ParsedImport } from './types';
import i18n from '../i18n';
import { mapOutsideFences } from './codeSegments';

const msg = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`importLog:upnote.${key}`, options);

/**
 * UpNote importer for the zipped "Backup now" folder. The NEWEST parseable
 * `data/*.upnx` (gzipped NDJSON) is the source of truth, `files/` holds the
 * attachment bytes, and `Markdown/` is IGNORED: it flattens underline,
 * colors, highlights, folds and alignment and double-escapes math.
 */

/* ------------------------------------------------------------------ */
/* Snapshot records                                                   */
/* ------------------------------------------------------------------ */

/** UpNote serializes JS Sets as {__type__:'Set', __value__:[...]}. */
function setValues(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string');
  if (raw && typeof raw === 'object' && Array.isArray((raw as { __value__?: unknown }).__value__)) {
    return (raw as { __value__: unknown[] }).__value__.filter(
      (v): v is string => typeof v === 'string'
    );
  }
  return [];
}

interface UpNoteRecord {
  id: string;
  title: string;
  html: string;
  text: string;
  createdAt: number | null;
  updatedAt: number | null;
  pinned: boolean;
  bookmarked: boolean;
  trashed: boolean;
  isTemplate: boolean;
  tags: string[];
}

interface UpNotebook {
  id: string;
  title: string;
  parent: string;
}

interface Snapshot {
  notes: Map<string, UpNoteRecord>;
  notebooks: Map<string, UpNotebook>;
  /** notebook id -> ordered note ids (the `lists` records). */
  members: Map<string, string[]>;
  /** file id ("uuid__ext") -> original filename. */
  fileNames: Map<string, string>;
}

/**
 * Parse one .upnx snapshot (NDJSON after a `version:N` header line).
 * Individual malformed lines are skipped; the caller treats a snapshot
 * with zero usable records as unreadable and falls back to an older one.
 */
function parseSnapshot(text: string): Snapshot | null {
  const snap: Snapshot = {
    notes: new Map(),
    notebooks: new Map(),
    members: new Map(),
    fileNames: new Map(),
  };
  let records = 0;

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    let obj: { type?: string; data?: Record<string, unknown> };
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const d = obj.data;
    if (!obj.type || !d || typeof d !== 'object') continue;
    records++;

    if (obj.type === 'notes' && typeof d.id === 'string') {
      if (d.deleted === true) continue;
      snap.notes.set(d.id, {
        id: d.id,
        title: typeof d.title === 'string' ? d.title : '',
        html: typeof d.html === 'string' ? d.html : '',
        text: typeof d.text === 'string' ? d.text : '',
        createdAt: typeof d.createdAt === 'number' ? d.createdAt : null,
        updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : null,
        pinned: d.pinned === true,
        bookmarked: d.bookmarked === true,
        trashed: d.trashed === true,
        isTemplate: d.isTemplate === true,
        tags: setValues(d.tagLinks).map(normalizeTag).filter(Boolean),
      });
    } else if (obj.type === 'notebooks' && typeof d.id === 'string') {
      if (d.deleted === true) continue;
      snap.notebooks.set(d.id, {
        id: d.id,
        title: typeof d.title === 'string' ? d.title : '',
        parent: typeof d.parent === 'string' ? d.parent : '',
      });
    } else if (obj.type === 'lists' && typeof d.id === 'string') {
      // Notebook membership rides in `lists` records named
      // notebooks_<notebookId> whose content is a JSON-encoded id array.
      // (The notebooks records' own `notes` arrays are always empty.)
      const m = d.id.match(/^notebooks_(.+)$/);
      if (m && typeof d.content === 'string') {
        try {
          const ids = JSON.parse(d.content);
          if (Array.isArray(ids)) {
            snap.members.set(
              m[1]!,
              ids.filter((v): v is string => typeof v === 'string')
            );
          }
        } catch {
          // Unreadable membership list: notes fall back to the root.
        }
      }
    } else if (obj.type === 'files' && typeof d.id === 'string') {
      if (d.deleted === true) continue;
      if (typeof d.name === 'string' && d.name) snap.fileNames.set(d.id, d.name);
    }
  }

  return records > 0 ? snap : null;
}

/* ------------------------------------------------------------------ */
/* Per-note export (the phone route)                                   */
/* ------------------------------------------------------------------ */

/**
 * UpNote's phone apps export one note at a time: a title-named file zipped
 * with its media beside it by original basename (several such zips may be
 * zipped together). The Markdown flavor needs repairs: repeated title line,
 * `<br>` padding lines and `#### <br>` headings, doubled math backslashes.
 */

/** Basename shape of the BACKUP's Markdown folder files (internal ids).
 *  A zip made of only these is someone zipping the backup's Markdown
 *  folder alone - the full backup is the better import, so that zip
 *  keeps the error steering there. */
const UUID_MD_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.md$/i;

/** Markdown link/image, target either bare or angle-bracketed. */
const MD_LINK_RE = /(!?)\[([^\]]*)\]\(\s*(?:<([^>]*)>|([^)\s]+))\s*\)/g;

/** Strip markdown escapes UpNote writes into headings and labels. */
function unescapeMd(s: string): string {
  return s.replace(/\\([\\`*_{}[\]()#+.!|~<>$=-])/g, '$1');
}

/** The cells of a markdown table row, outer pipes dropped. */
function rowCells(line: string): string[] | null {
  const t = line.trim();
  if (!t.startsWith('|') || !t.endsWith('|') || t.length < 2) return null;
  return t.slice(1, -1).split('|');
}

/**
 * UpNote's markdown export writes a table's header row as BLANK cells and
 * puts the real bolded headers in the first body row. Promote that row into
 * the header slot, as renderTable does on the backup path, so the table
 * does not open with an empty row.
 */
function promoteTableHeaders(text: string): string {
  const lines = text.split('\n');
  for (let i = 0; i + 2 < lines.length; i++) {
    const header = rowCells(lines[i]!);
    if (!header || header.some((c) => c.trim())) continue;
    const sep = rowCells(lines[i + 1]!);
    if (!sep || !sep.every((c) => /^\s*:?-{3,}:?\s*$/.test(c))) continue;
    const bold = rowCells(lines[i + 2]!);
    if (!bold) continue;
    const nonEmpty = bold.filter((c) => c.trim());
    // Every non-empty cell must be one whole bold run, nothing else.
    if (nonEmpty.length === 0 || !nonEmpty.every((c) => /^\*\*[^*]+\*\*$/.test(c.trim()))) {
      continue;
    }
    lines[i] = lines[i + 2]!;
    lines.splice(i + 2, 1);
  }
  return lines.join('\n');
}

interface SingleConv {
  title: string;
  body: string;
  tags: string[];
}

/**
 * The first line of a per-note export is the note's title: a heading when
 * title-styled, bare text otherwise. A first line that is STRUCTURE (list,
 * quote, table, fence, HTML block, math, image) stays in the body and the
 * filename covers the title.
 */
function takeTitleFromFirstLine(
  text: string,
  filename: string
): { title: string; body: string } {
  const lines = text.split('\n');
  let start = 0;
  while (start < lines.length && !lines[start]!.trim()) start++;
  const first = lines[start]?.trim() ?? '';
  let title = '';
  const heading = first.match(/^#{1,6}\s+(.*)$/);
  if (heading) {
    title = unescapeMd(heading[1]!.trim());
    lines.splice(start, 1);
  } else if (first && !/^(?:[-*+>|<!$]|\d+\.|```)/.test(first)) {
    title = unescapeMd(first);
    lines.splice(start, 1);
  }
  if (!title) title = filename.replace(/\.(?:md|html?)$/i, '');
  return { title, body: lines.join('\n') };
}

/**
 * Per-note exports name media relative to this note inside its own archive.
 */
function convertSingleMarkdown(
  raw: string,
  filename: string,
  mediaToken: ConvCtx['mediaToken'],
  flags: ConvFlags
): SingleConv {
  let text = raw.replace(/\r\n?/g, '\n');

  text = mapOutsideFences(text, (seg) =>
    seg
      // Empty headings ("#### <br>") and standalone <br> spacer lines.
      .replace(/^#{1,6}\s*(?:<br\s*\/?>\s*)+$/gim, '')
      .replace(/^\s*(?:<br\s*\/?>\s*)+$/gim, '')
      // Leftover inline <br> (table cells): delete with the whitespace
      // before it, so "**header  <br>**" closes its bold cleanly.
      .replace(/\s*<br\s*\/?>/gi, '')
      // UpNote doubles every backslash inside math on export.
      .replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner: string) => `$$${inner.replace(/\\\\/g, '\\')}$$`)
      .replace(/\$([^$\n]+)\$/g, (_m, inner: string) => `$${inner.replace(/\\\\/g, '\\')}$`)
  );

  const taken = takeTitleFromFirstLine(text, filename);
  const title = taken.title;
  let body = taken.body;

  // Media references: bare basenames beside the .md in the zip.
  body = mapOutsideFences(body, (seg) =>
    seg.replace(MD_LINK_RE, (whole, bang: string, label: string, angled?: string, bare?: string) => {
      let target = (angled ?? bare ?? '').trim();
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) {
        return whole; // external, anchored, or empty: not ours
      }
      try {
        target = decodeURIComponent(target);
      } catch {
        // Keep the raw form.
      }
      const base = (target.split('/').pop() ?? '').toLowerCase();
      const token = mediaToken(angled ?? bare ?? '');
      if (token) {
        return `${bang ? '!' : ''}[${label.replace(/[[\]]/g, '')}](${token})`;
      }
      // A relative media reference whose bytes are not in the zip: a dead
      // link helps nobody, keep the visible text.
      if (/\.[a-z0-9]{1,8}$/i.test(base) && !/\.md$/i.test(base)) {
        flags.missingFiles++;
        return bang ? '' : label;
      }
      return whole;
    })
  );

  body = mapOutsideFences(body, promoteTableHeaders);
  body = body.replace(/\n{3,}/g, '\n\n').trim();
  // Shared Markdown inline-tag grammar (same as markdown.ts / obsidian.ts):
  // skips ambiguous numeric tokens and hex colors (#fff), which only the
  // HTML export disambiguates via `data-upnote-tag`.
  const tags = extractInlineTags(body);

  return { title, body, tags };
}

/**
 * One per-note HTML export (phone) to a clean note. It is the same shine-*
 * markup as the backup snapshot, so the HTML walker does the work; media
 * are bare basenames that localFileBasename resolves against the zip, and
 * the title comes from the first line of the produced markdown.
 */
function convertSingleHtml(
  raw: string,
  filename: string,
  ctx: ConvCtx
): SingleConv {
  const htmlTags: string[] = [];
  const md = htmlToMarkdown(raw, '', { ...ctx, htmlTags });
  const { title, body: taken } = takeTitleFromFirstLine(md, filename);
  const body = taken.replace(/\n{3,}/g, '\n\n').trim();
  const tags = [...htmlTags];
  for (const t of extractInlineTags(body)) {
    if (!tags.includes(t)) tags.push(t);
  }
  return { title, body, tags };
}

/** A per-note export file waiting for conversion. */
interface SingleInput {
  archive?: JSZip;
  name: string;
  text: string;
  date: Date | null;
  kind: 'md' | 'html';
}

async function parseSingleExports(
  texts: SingleInput[],
  mediaFiles: Map<JSZip, Map<string, JSZip.JSZipObject>>,
  onProgress?: (msg: string) => void,
  /** The file a cap left part of out, to name in the import log. */
  partLeftOutOf?: string
): Promise<ParsedImport> {
  onProgress?.(msg('foundExported', { count: texts.length }));

  // The entry object identifies both its archive and its full path. Two
  // exports may each have their own scan.pdf, even in the same folder.
  const resolvers = new Map([...mediaFiles].map(([archive, files]) => {
    const exact = fileResolver(files.keys());
    const folded = new Map([...files].map(([path, entry]) => [path.toLowerCase(), entry]));
    const legacy = fileResolver(folded.keys(), true);
    return [archive, (target: string, dir: string, base: string) => {
      const path = exact(target, dir, false);
      if (path) return files.get(path);
      const lower = dir.toLowerCase();
      const full = legacy(target, lower, false);
      if (full) return folded.get(full);
      const suffix = exact(target, dir);
      return suffix ? files.get(suffix) : folded.get(legacy(target, lower) ?? legacy(base, lower) ?? '');
    }] as const;
  }));
  const referenced = new Map<JSZip.JSZipObject, string>();
  const findMedia = (note: SingleInput, href: string) => {
    const target = href.trim().split(/[?#]/)[0]!;
    const base = localFileBasename(note.kind === 'md' ? target.replace(/^\/(?!\/)/, '') : target);
    if (!base || !note.archive) return;
    const dir = note.name.slice(0, Math.max(0, note.name.lastIndexOf('/')));
    return resolvers.get(note.archive)?.(target, dir, base);
  };
  for (const note of texts) {
    const html = note.kind === 'html';
    const links = html ? /(?:src|href)=(?:"([^"]*)"|'([^']*)')/gi : MD_LINK_RE;
    for (const m of note.text.matchAll(links)) {
      const entry = findMedia(note, (html ? m[1] ?? m[2] : m[3] ?? m[4]) ?? '');
      if (entry) referenced.set(entry, '');
    }
  }

  const blobs = new Map<string, { data: Uint8Array; mime: string; name: string }>();
  let blobBytes = 0;
  let imageCount = 0;
  let attachmentCount = 0;
  let tooLarge = 0;
  let i = 0;
  for (const entry of referenced.keys()) {
    const data = await zipEntryMedia(entry);
    if (!data) {
      tooLarge++;
      continue;
    }
    const token = blobToken(i++);
    const name = entry.name.split('/').pop() ?? entry.name;
    const mime = mimeFromExt(name);
    blobs.set(token, { data, mime, name });
    referenced.set(entry, token);
    blobBytes += data.length;
    if (mime.startsWith('image/')) imageCount++;
    else attachmentCount++;
  }

  const flags: ConvFlags = {
    underline: 0, highlights: 0, colors: 0, checklists: 0, tables: 0,
    codeBlocks: 0, callouts: 0, math: 0, noteLinks: 0, aligned: 0,
    droppedStyling: 0, missingFiles: 0, bareLinks: 0,
  };

  const out: ImportedNote[] = [];
  let mdCount = 0;
  for (const note of texts) {
    const { name, text, date, kind } = note;
    const mediaToken = (href: string) => {
      const entry = findMedia(note, href);
      return entry ? referenced.get(entry) || undefined : undefined;
    };
    const base = name.split('/').pop() ?? name;
    let conv: SingleConv;
    if (kind === 'html') {
      conv = convertSingleHtml(text, base, { mediaToken, fileIdTokens: new Map(), noteTitles: new Map(), plainMedia: false, flags });
    } else {
      mdCount++;
      conv = convertSingleMarkdown(text, base, mediaToken, flags);
    }
    const fallback =
      date && !Number.isNaN(date.getTime()) ? date.toISOString() : new Date().toISOString();
    out.push({
      title: conv.title,
      // The single funnel for this branch's bodies (rule in linkify.ts).
      body: linkifyCounting(conv.body, flags),
      tags: conv.tags,
      createdAt: fallback,
      updatedAt: fallback,
    });
  }

  const warnings: string[] = [
    mdCount > 0
      ? msg('perNoteMarkdownWarning')
      : msg('perNoteHtmlWarning'),
  ];
  if (tooLarge > 0) warnings.push(mediaTooLargeWarning(tooLarge));
  if (flags.missingFiles > 0) {
    warnings.push(msg('missingFilesInZip', { count: flags.missingFiles }));
  }
  if (partLeftOutOf) warnings.push(i18n.t('importLog:shared.partLeftOut', { file: partLeftOutOf }));

  const transforms: string[] = [];
  const tagged = out.filter((n) => n.tags.length > 0).length;
  if (tagged > 0) transforms.push(msg('keptInlineTags', { count: tagged }));
  addConversionTransforms(transforms, flags, imageCount, attachmentCount, mdCount > 0 ? 'markdown' : 'html');

  return {
    notes: out,
    warnings,
    transforms,
    source: 'upnote',
    blobBytes,
    blobs: blobs.size > 0 ? blobs : undefined,
  };
}

function addConversionTransforms(
  transforms: string[],
  flags: ConvFlags,
  imageCount: number,
  attachmentCount: number,
  format: 'backup' | 'markdown' | 'html',
): void {
  if (flags.noteLinks > 0) {
    transforms.push(i18n.t('importLog:shared.noteLinks', { count: flags.noteLinks }));
  }
  if (flags.checklists > 0) {
    transforms.push(i18n.t('importLog:shared.checklists', { count: flags.checklists }));
  }
  if (flags.callouts > 0) {
    transforms.push(msg('callouts', { count: flags.callouts }));
  }
  if (flags.tables > 0) transforms.push(i18n.t('importLog:shared.tables', { count: flags.tables }));
  if (flags.codeBlocks > 0) {
    transforms.push(i18n.t('importLog:shared.codeBlocks', { count: flags.codeBlocks }));
  }
  if (flags.math > 0) transforms.push(i18n.t('importLog:shared.math', { count: flags.math }));
  if (flags.highlights > 0) transforms.push(i18n.t('importLog:shared.highlights'));
  if (flags.colors > 0) transforms.push(msg('colors'));
  if (flags.underline > 0) transforms.push(i18n.t('importLog:shared.underline'));
  if (flags.aligned > 0) transforms.push(i18n.t('importLog:shared.aligned'));
  if (format === 'backup' && flags.droppedStyling > 0) {
    transforms.push(i18n.t('importLog:shared.droppedAlign'));
  }
  if (imageCount > 0) transforms.push(i18n.t('importLog:shared.foundImages', { count: imageCount }));
  if (attachmentCount > 0) {
    transforms.push(i18n.t('importLog:shared.foundAttachments', { count: attachmentCount }));
  }
  if (format === 'markdown') transforms.push(msg('repairedMarkdown'));
  if (flags.bareLinks > 0) transforms.push(i18n.t('importLog:shared.linkifiedBare'));
}

/* ------------------------------------------------------------------ */
/* Zip parsing                                                        */
/* ------------------------------------------------------------------ */

const MAX_INNER_ZIPS = 200;

/** Blob placeholder token. Fixed width so no key is a prefix of another. */
function blobToken(index: number): string {
  return `upnatt:${String(index).padStart(6, '0')}`;
}

export async function parseUpNote(
  file: File,
  onProgress?: (msg: string) => void
): Promise<ParsedImport> {
  const budget = new ImportBudget();
  // A bare .md or .html is a per-note export shared without its zip (a
  // note that carries no media exports as just the file).
  const bareKind = /\.html?$/i.test(file.name) ? 'html' : /\.md$/i.test(file.name) ? 'md' : null;
  if (bareKind) {
    budget.spend(file.size);
    const text = await file.text();
    return await parseSingleExports(
      [{ name: file.name, text, date: null, kind: bareKind }],
      new Map(),
      onProgress
    );
  }

  onProgress?.(i18n.t('importLog:shared.readingZip'));
  const buf = await file.arrayBuffer();
  let zip: JSZip;
  try {
    zip = await openZip(buf, budget);
  } catch (err) {
    if (err instanceof ImportTooLargeError) throw err;
    throw new Error(msg('zipUnreadable'));
  }

  // Locate the data/ snapshots anywhere in the zip: the user may have
  // zipped the backup folder's contents, the folder itself, or a parent -
  // and a stray .DS_Store beside the wrapper must not derail detection.
  // The snapshot location decides the backup root that files/ is resolved
  // against too.
  const isJunk = (path: string) =>
    path.startsWith('__MACOSX/') ||
    path.includes('/__MACOSX/') ||
    (path.split('/').pop() ?? '').startsWith('.');

  let anyEntry = false;
  const snapshotsByRoot = new Map<string, { ts: number; entry: JSZip.JSZipObject }[]>();
  zip.forEach((path, entry) => {
    if (entry.dir) return;
    anyEntry = true;
    if (isJunk(path)) return;
    const m = path.match(/^(|.*\/)data\/(\d+)\.upnx$/i);
    if (!m) return;
    const list = snapshotsByRoot.get(m[1]!) ?? [];
    list.push({ ts: Number(m[2]), entry });
    snapshotsByRoot.set(m[1]!, list);
  });
  if (!anyEntry) throw new Error(i18n.t('importLog:shared.zipEmpty'));

  if (snapshotsByRoot.size === 0) {
    // Not a backup. The other shape UpNote produces is the per-note
    // export (the only route on iOS and Android): a title-named .html or
    // .md with its media flat beside it. A zip of ONLY uuid-named .md
    // files is the backup's Markdown folder zipped alone - that user has
    // the full backup one folder up, so the error keeps steering them
    // there rather than importing the flattened rendering.
    const noteFiles: { archive: JSZip; name: string; entry: JSZip.JSZipObject; kind: 'md' | 'html' }[] = [];
    const mediaFiles = new Map<JSZip, Map<string, JSZip.JSZipObject>>();
    const addMedia = (archive: JSZip, path: string, entry: JSZip.JSZipObject) => {
      if (!mediaFiles.has(archive)) mediaFiles.set(archive, new Map());
      mediaFiles.get(archive)!.set(path, entry);
    };
    const outerZips: JSZip.JSZipObject[] = [];
    const classify = (path: string, entry: JSZip.JSZipObject, archive: JSZip) => {
      const base = path.split('/').pop() ?? '';
      if (!base) return;
      if (/\.html?$/i.test(base)) noteFiles.push({ archive, name: path, entry, kind: 'html' });
      else if (/\.md$/i.test(base)) noteFiles.push({ archive, name: path, entry, kind: 'md' });
      else if (/\.zip$/i.test(base) && archive === zip) outerZips.push(entry);
      else addMedia(archive, path, entry);
    };
    zip.forEach((path, entry) => {
      if (entry.dir || isJunk(path)) return;
      classify(path, entry, zip);
    });

    // "Select the exports in Files, Compress" on the phone produces a zip
    // OF the export zips - expand those one level so that flow just
    // works. Only when the outer zip carries no note files of its own,
    // though: with a note file at the top, a nested .zip is that note's
    // ATTACHMENT and expanding it would destroy it.
    let truncated = false;
    if (noteFiles.length === 0) {
      if (outerZips.length > MAX_INNER_ZIPS) truncated = true;
      for (const nz of outerZips.slice(0, MAX_INNER_ZIPS)) {
        try {
          const inner = await openZip(await zipEntryBytes(nz), budget);
          inner.forEach((path, entry) => {
            if (entry.dir || isJunk(path)) return;
            classify(path, entry, inner);
          });
        } catch (err) {
          if (err instanceof ImportTooLargeError) throw err;
          // Not a readable zip: leave it alone.
        }
      }
    } else {
      for (const entry of outerZips) addMedia(zip, entry.name, entry);
    }

    // A note exported as both .html and .md (same stem) imports once,
    // from the HTML - it is the lossless one.
    const htmlStems = new Map<JSZip, Set<string>>();
    for (const { archive, name, kind } of noteFiles) {
      if (kind !== 'html') continue;
      if (!htmlStems.has(archive)) htmlStems.set(archive, new Set());
      htmlStems.get(archive)!.add(name.replace(/\.html?$/i, '').toLowerCase());
    }
    const picked = noteFiles.filter(({ archive, name, kind }) =>
      kind === 'html' || !htmlStems.get(archive)?.has(name.replace(/\.md$/i, '').toLowerCase()));

    if (
      picked.length > 0 &&
      !picked.every(
        ({ name, kind }) => kind === 'md' && UUID_MD_RE.test(name.split('/').pop() ?? '')
      )
    ) {
      const texts: SingleInput[] = [];
      for (const { archive, name, entry, kind } of picked) {
        texts.push({ archive, name, text: await zipEntryText(entry), date: entry.date ?? null, kind });
      }
      return await parseSingleExports(texts, mediaFiles, onProgress, truncated ? file.name : undefined);
    }
    throw new Error(msg('notABackup'));
  }

  // Several roots would mean several backups zipped together (rare); the
  // one holding the newest snapshot wins.
  let root = '';
  let bestTs = -1;
  for (const [r, list] of snapshotsByRoot) {
    const newest = Math.max(...list.map((s) => s.ts));
    if (newest > bestTs) {
      bestTs = newest;
      root = r;
    }
  }
  const snapshotEntries = snapshotsByRoot.get(root)!.sort((a, b) => b.ts - a.ts);

  // Newest parseable snapshot wins. Each backup run writes a complete
  // snapshot named by epoch ms, but an interrupted or empty run leaves an
  // unusable artifact behind - the one seen in the wild is a complete
  // 29-byte gzip holding only the version header, and a truncated torso
  // is equally possible - so fall back through older snapshots until one
  // yields records.
  onProgress?.(msg('readingSnapshot'));
  let snap: Snapshot | null = null;
  for (const { entry } of snapshotEntries) {
    try {
      snap = parseSnapshot(await gunzipText(await zipEntryBytes(entry), entry.name));
      if (snap) break;
    } catch (err) {
      // Truncated or corrupt snapshot: try the next older one. A snapshot that
      // expands past the import limit is the one refusal that must surface,
      // or the user reads "no usable snapshot" for a file that was refused.
      if (err instanceof ImportTooLargeError) throw err;
    }
  }
  if (!snap) {
    throw new Error(msg('snapshotsUnreadable'));
  }

  const notes = [...snap.notes.values()];
  onProgress?.(i18n.t('importLog:shared.foundNotes', { count: notes.length }));

  /* ---------------- attachments ---------------- */

  const fileEntries: { base: string; entry: JSZip.JSZipObject }[] = [];
  zip.forEach((path, entry) => {
    if (entry.dir || isJunk(path) || !path.startsWith(root)) return;
    const r = path.slice(root.length);
    if (!/^files\//i.test(r)) return;
    const base = r.split('/').pop() ?? '';
    if (base) fileEntries.push({ base, entry });
  });

  // Which basenames do the notes actually reference? Extract only those,
  // so an orphaned leftover in files/ does not burn quota.
  const referenced = new Set<string>();
  const refRe = /(?:localhost|127\.0\.0\.1)(?::\d+)?\/(?:files|images)\/([^"'\s?#]+)/gi;
  for (const n of notes) {
    for (const m of n.html.matchAll(refRe)) {
      let base = m[1]!;
      try {
        base = decodeURIComponent(base);
      } catch {
        // Keep the raw form.
      }
      referenced.add(base.toLowerCase());
    }
  }

  const blobs = new Map<string, { data: Uint8Array; mime: string; name: string }>();
  const blobTokens = new Map<string, string>();
  const fileIdTokens = new Map<string, string>();

  const wanted = fileEntries.filter((f) => referenced.has(f.base.toLowerCase()));
  if (wanted.length > 0) {
    onProgress?.(i18n.t('importLog:shared.extracting', { count: wanted.length }));
  }
  let tooLarge = 0;
  for (let i = 0; i < wanted.length; i++) {
    const { base, entry } = wanted[i]!;
    const data = await zipEntryMedia(entry);
    if (!data) {
      tooLarge++;
      continue;
    }
    const token = blobToken(i);
    const mime = mimeFromExt(base);
    // The snapshot's files records carry the original filename; the bytes
    // on disk are named by UpNote's internal id ("<uuid>.<ext>", file id
    // "<uuid>__<ext>"). Prefer the original name.
    const dot = base.lastIndexOf('.');
    const fileId = dot > 0 ? `${base.slice(0, dot)}__${base.slice(dot + 1)}` : base;
    const name = snap.fileNames.get(fileId) ?? base;

    blobs.set(token, { data, mime, name });
    blobTokens.set(base.toLowerCase(), token);
    fileIdTokens.set(fileId.toLowerCase(), token);
    if ((i + 1) % 20 === 0) {
      onProgress?.(i18n.t('importLog:shared.extracted', { done: i + 1, total: wanted.length }));
    }
  }

  /* ---------------- notebooks -> folders ---------------- */

  // Full path ("A/B/C") per notebook, walking parent links. Titles keep
  // their text but lose "/" (it is the path separator here).
  const nbPath = new Map<string, string[]>();
  const pathOf = (id: string): string[] => {
    const cached = nbPath.get(id);
    if (cached) return cached;
    const segs: string[] = [];
    let cur = snap!.notebooks.get(id);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      segs.unshift(cur.title.replace(/\//g, '-').trim() || 'Notebook');
      cur = cur.parent ? snap!.notebooks.get(cur.parent) : undefined;
    }
    nbPath.set(id, segs);
    return segs;
  };

  // A note can live in several notebooks in UpNote; we file it under the
  // first and keep the extra notebooks as tags so nothing is lost.
  const primaryNotebook = new Map<string, string>();
  const extraTags = new Map<string, string[]>();
  for (const [nbId, noteIds] of snap.members) {
    if (!snap.notebooks.has(nbId)) continue;
    for (const noteId of noteIds) {
      if (!snap.notes.has(noteId)) continue;
      if (!primaryNotebook.has(noteId)) {
        primaryNotebook.set(noteId, nbId);
      } else if (primaryNotebook.get(noteId) !== nbId) {
        const tag = normalizeTag(snap.notebooks.get(nbId)!.title);
        if (tag) {
          const list = extraTags.get(noteId) ?? [];
          if (!list.includes(tag)) {
            list.push(tag);
            extraTags.set(noteId, list);
          }
        }
      }
    }
  }
  // Notes (not tag pairs) that lived in more than one notebook.
  const multiHomed = extraTags.size;

  const usedPaths = [...new Set([...primaryNotebook.values()].map((nbId) => pathOf(nbId).join('/')))];
  const { folders, dirToFolderId } = buildFolderTree(usedPaths);

  /* ---------------- notes ---------------- */

  const noteTitles = new Map<string, string>();
  for (const n of notes) noteTitles.set(n.id, n.title.trim());

  const flags: ConvFlags = {
    underline: 0,
    highlights: 0,
    colors: 0,
    checklists: 0,
    tables: 0,
    codeBlocks: 0,
    callouts: 0,
    math: 0,
    noteLinks: 0,
    aligned: 0,
    droppedStyling: 0,
    missingFiles: 0,
    bareLinks: 0,
  };
  const ctx: ConvCtx = { mediaToken: (href) => blobTokens.get(localFileBasename(href) ?? ''), fileIdTokens, noteTitles, plainMedia: false, flags };

  const out: ImportedNote[] = [];
  let templates = 0;
  let trashedCount = 0;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;

    let body: string;
    if (n.html.trim()) {
      body = htmlToMarkdown(n.html, n.title, ctx);
    } else {
      // No rich body in the snapshot: fall back to the plain-text field.
      body = normalizeText(n.text).trim();
      const want = inlineOnly(normalizeText(n.title));
      if (want && body.startsWith(want)) body = body.slice(want.length).trim();
    }
    body = linkifyCounting(body, flags);

    const tags = [...n.tags];
    for (const t of extraTags.get(n.id) ?? []) if (!tags.includes(t)) tags.push(t);
    if (n.isTemplate) {
      templates++;
      const t = normalizeTag('template');
      if (!tags.includes(t)) tags.push(t);
    }
    if (n.trashed) trashedCount++;

    const fallback = new Date().toISOString();
    const toIso = (ms: number | null) => {
      if (ms === null) return null;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };
    const createdAt = toIso(n.createdAt) ?? fallback;
    const updatedAt = toIso(n.updatedAt) ?? createdAt;

    const note: ImportedNote = {
      title: n.title.trim(),
      body,
      tags,
      createdAt,
      updatedAt,
      trashed: n.trashed,
      starred: n.pinned || n.bookmarked,
    };

    const nbId = primaryNotebook.get(n.id);
    if (nbId) {
      const segs = pathOf(nbId);
      note.folderId = dirToFolderId.get(segs.join('/')) ?? null;
      note.folderPath = segs;
    }
    out.push(note);

    if ((i + 1) % 50 === 0) {
      onProgress?.(i18n.t('importLog:shared.parsed', { done: i + 1, total: notes.length }));
    }
  }

  /* ---------------- blobs actually referenced ---------------- */

  // Ship only blobs some body still carries a token for: a file whose only
  // reference sat where the token could not be emitted (a table cell)
  // would otherwise land in storage unreachable and burn quota. Counts
  // and blobBytes describe this final set, which is what the quota
  // preflight and the preview must see.
  let blobBytes = 0;
  let imageCount = 0;
  let attachmentCount = 0;
  for (const [token, blob] of blobs) {
    if (!out.some((n) => n.body.includes(token))) {
      blobs.delete(token);
      continue;
    }
    blobBytes += blob.data.length;
    if (blob.mime.startsWith('image/')) imageCount++;
    else attachmentCount++;
  }

  /* ---------------- summary ---------------- */

  const warnings: string[] = [];
  if (tooLarge > 0) warnings.push(mediaTooLargeWarning(tooLarge));
  if (flags.missingFiles > 0) {
    warnings.push(msg('missingBackupFiles', { count: flags.missingFiles }));
  }
  const transforms: string[] = [];
  if (folders.length > 0) {
    const filed = out.filter((n) => n.folderId).length;
    transforms.push(
      msg('rebuiltFolders', { count: folders.length, filed: i18n.t('importLog:shared.filedNotes', { count: filed }) })
    );
  }
  if (multiHomed > 0) {
    transforms.push(msg('multiHomed', { count: multiHomed }));
  }
  const tagged = out.filter((n) => n.tags.length > 0).length;
  if (tagged > 0) transforms.push(i18n.t('importLog:shared.tags', { count: tagged }));
  const starred = out.filter((n) => n.starred).length;
  if (starred > 0) {
    transforms.push(msg('pinned', { count: starred }));
  }
  if (trashedCount > 0) {
    transforms.push(msg('trashed', { count: trashedCount }));
  }
  if (templates > 0) {
    transforms.push(msg('templates', { count: templates }));
  }
  addConversionTransforms(transforms, flags, imageCount, attachmentCount, 'backup');

  return {
    notes: out,
    warnings,
    transforms,
    source: 'upnote',
    blobBytes,
    blobs: blobs.size > 0 ? blobs : undefined,
    folders,
  };
}
