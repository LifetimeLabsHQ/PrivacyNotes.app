import { stripFrontMatterPadding } from '../noteMarkdown';
import type JSZip from 'jszip';
import i18n from '../i18n';
import { ImportTooLargeError, mediaTooLargeWarning, zipEntryMedia, zipEntryText } from './zipEntry';
import { mapOutsideCode } from './codeSegments';
import { openZip } from './zipOpen';
import type { FolderDef } from '../folders';
import { normalizeTag } from '../notesRepo';
import { FRONT_MATTER } from '../markdownFolder/adapter';
import { buildFolderTree } from './folderImport';
import { linkifyCounting } from './linkify';
import { htmlToMarkdown } from './notesnookHtml';
import { isUntitledStem } from '../exportNames';
import {
  HTML_EXT,
  MD_EXT,
  resolveRelative,
  attachmentName,
  type ConvFlags,
  type ConvCtx,
  noteLinkTarget,
  attachmentToken,
} from './notesnookLinks';
import { mimeFromExtOrBytes } from './blobImport';
import type { ImportedNote, ParsedImport } from './types';
import { isUnsafeUrl, formatMarkdownLinkTarget, isJunkEntry, noteLink } from './importHelpers';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:notesnook.${key}`, options);

/**
 * Notesnook importer for "Export all notes": a zip with one file per note in its notebook folders
 * (rebuilt as real folders) plus a flat `attachments/` folder. HTML is preferred (full tiptap markup,
 * metadata in `<meta>`); Markdown + Frontmatter is already flattened by Notesnook, and plain Markdown
 * also loses tags and timestamps. A full backup (.nnbackupz) is rejected with a pointer at the HTML export.
 */

/* ------------------------------------------------------------------ */
/* Shared helpers                                                     */
/* ------------------------------------------------------------------ */

/** Notesnook writes every attachment to one `attachments/` folder at the
 *  export root; notebook folders sit beside it. Anchored so a notebook
 *  that happens to be named "attachments" further down the tree keeps its
 *  notes. */
const ATTACHMENT_DIR = /^attachments\//i;

/**
 * Notesnook stamps dates as `DD-MM-YYYY hh:mm AM/PM` (its own format, not
 * anything Date.parse understands). Returns an ISO string, or null when
 * the shape does not match so the caller can fall back to the zip entry's
 * mtime.
 */
function parseNotesnookDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw
    .trim()
    .match(/^(\d{1,2})-(\d{1,2})-(\d{4})[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return null;

  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  let hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const meridiem = m[7]?.toUpperCase();

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const d = new Date(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(d.getTime()) || d.getDate() !== day) return null;
  return d.toISOString();
}

/** Split a `tags` value ("a, b, c") into normalized tags. */
function splitTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const tag = normalizeTag(part.replace(/^["']|["']$/g, ''));
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** The directory portion of a zip-relative path ("" for a root file). */
function dirOf(rel: string): string {
  return rel.split('/').slice(0, -1).filter(Boolean).join('/');
}

/** Blob placeholder token. Fixed width so no key is a prefix of another
 *  (the shared blob rewrite does a literal substring swap for images). */
function blobToken(index: number): string {
  return `nnatt:${String(index).padStart(6, '0')}`;
}

/**
 * Notesnook marks a note both "Pinned" and "Favorite"; we have a single
 * starred flag, which the UI labels "Pinned". Either Notesnook flag maps
 * onto it, so a favorited note does not lose its mark. Matches how the
 * Keep, Simplenote, and Standard Notes importers map their pins.
 */
function isStarred(pinned: string | null, favorite: string | null): boolean {
  return pinned === 'true' || favorite === 'true';
}

/* ------------------------------------------------------------------ */
/* Per-format note readers                                            */
/* ------------------------------------------------------------------ */

/** Everything we can learn about a note before conversion runs. */
interface RawNote {
  rel: string;
  /** Raw file text. */
  text: string;
  title: string;
  tags: string[];
  createdAt: string | null;
  updatedAt: string | null;
  /** Notesnook's Pin or Favorite property. */
  starred: boolean;
  fileDate: Date | null;
  /** Parsed document, HTML format only. */
  doc: Document | null;
  /** Body with frontmatter stripped, markdown formats only. */
  mdBody: string;
}

/** Read the `<meta>`/`<title>` header of an exported HTML note. */
function readHtmlNote(text: string, rel: string, fileDate: Date | null): RawNote {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const meta = (name: string) =>
    doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? null;

  const filenameTitle = titleFromFilename(rel);
  const title = (doc.querySelector('title')?.textContent ?? '').trim() || filenameTitle;

  // The exporter repeats the title as the body's leading <h1>. Drop it so
  // the note does not open with its own name twice.
  const body = doc.body;
  const firstEl = body?.firstElementChild;
  if (
    firstEl &&
    firstEl.tagName.toLowerCase() === 'h1' &&
    (firstEl.textContent ?? '').trim() === title
  ) {
    firstEl.remove();
  }

  return {
    rel,
    text,
    title,
    tags: splitTags(meta('tags')),
    createdAt: parseNotesnookDate(meta('created-at')),
    updatedAt: parseNotesnookDate(meta('updated-at')),
    starred: isStarred(meta('pinned'), meta('favorite')),
    fileDate,
    doc,
    mdBody: '',
  };
}

/** Title from a Notesnook filename slug ("Sub4-Note-Title.md"), or '' when the
 *  slug is only Notesnook's default name for an unnamed note - see
 *  `isUntitledStem`. */
function titleFromFilename(rel: string): string {
  const base = (rel.split('/').pop() ?? rel).replace(/\.(html?|md)$/i, '').trim();
  return isUntitledStem(base) ? '' : base;
}

/**
 * Read a markdown note, with or without Notesnook's frontmatter block.
 * The frontmatter is a fixed, flat set of keys (title, created_at,
 * updated_at, tags, pinned, favorite), so a line reader is enough.
 */
function readMarkdownNote(text: string, rel: string, fileDate: Date | null): RawNote {
  const fm = text.match(FRONT_MATTER);
  // No prototype: a `__proto__:` line is then an ordinary key.
  const meta: Record<string, string> = Object.create(null);
  let body = text;

  if (fm && fm[1] !== undefined) {
    body = fm[2] ?? '';
    for (const line of fm[1].split('\n')) {
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
      if (key) meta[key] = val;
    }
  }

  let title = meta['title'] ?? '';

  // The exporter repeats the title as the body's leading `# ` heading.
  // With no frontmatter that heading is the only title we get.
  const heading = body.match(/^\s*#\s+(.+?)\s*$/m);
  if (heading && (heading.index ?? 0) < 4) {
    const headingTitle = heading[1]!.trim();
    if (!title) title = headingTitle;
    if (headingTitle === title) {
      body = body.slice((heading.index ?? 0) + heading[0].length);
    }
  }
  if (!title) title = titleFromFilename(rel);

  return {
    rel,
    text,
    title,
    tags: splitTags(meta['tags']),
    createdAt: parseNotesnookDate(meta['created_at']),
    updatedAt: parseNotesnookDate(meta['updated_at']),
    starred: isStarred(meta['pinned'] ?? null, meta['favorite'] ?? null),
    fileDate,
    doc: null,
    mdBody: body,
  };
}

/**
 * Rewrite the links in an already-markdown Notesnook note. The exporter writes attachment and note
 * links in angle-bracket form with an optional title, e.g. `[Sub3 Note](<./../Sub3-Note.md> "Sub3 Note")`
 * and `![name](<./attachments/<hash>-name.jpeg>)`.
 */
function rewriteMarkdownLinks(body: string, ctx: ConvCtx): string {
  // Bounded runs: with no `)` ahead, an unbounded href scanned to the end of
  // the body from every `[`, which is quadratic on a crafted note.
  const LINK_RE =
    /(!?)\[([^\]]{0,2000})\]\(\s*(?:<([^>\r\n]{0,2000})>|([^)\s>]{0,2000}))(?:\s+"([^"]{0,2000})")?\s*\)/g;

  return mapOutsideCode(body, (prose) => prose.replace(
    LINK_RE,
    (whole, bang: string, label: string, angled?: string, bare?: string) => {
      const target = (angled ?? bare ?? '').trim();
      if (!target) return whole;
      if (isUnsafeUrl(target)) return bang ? '' : label;

      const token = attachmentToken(ctx, target);
      if (token) return `${bang}[${label}](${token})`;

      const noteTitle = noteLinkTarget(ctx, target);
      if (noteTitle) {
        const nl = noteLink(noteTitle, label);
        if (!nl.startsWith('[[')) return label;
        ctx.flags.noteLinks++;
        return nl;
      }

      const resolved = resolveRelative(ctx.baseDir, target);
      if (resolved && (HTML_EXT.test(resolved) || MD_EXT.test(resolved))) {
        const nl = noteLink(label, label);
        if (!nl.startsWith('[[')) return label;
        ctx.flags.noteLinks++;
        return nl;
      }

      // External link: drop the angle brackets so tiptap-markdown parses it.
      const formatted = formatMarkdownLinkTarget(target);
      return formatted ? `${bang}[${label}](${formatted})` : label;
    }), 'links');
}

/* ------------------------------------------------------------------ */
/* Backup (.nnbackupz) detection                                      */
/* ------------------------------------------------------------------ */

/**
 * A Notesnook full backup is a zip with a `.nnbackup` marker and numbered chunk files. Every
 * attachment inside it is separately encrypted with xchacha20-poly1305, which the export path does
 * not require, so detect it and point the user at the export instead of an unrecognized-zip failure.
 */
function isBackupArchive(zip: JSZip, filename: string): boolean {
  if (/\.nnbackupz?$/i.test(filename)) return true;
  let found = false;
  zip.forEach((path) => {
    const name = path.split('/').pop() ?? '';
    if (name === '.nnbackup' || /^\d+-(plain|encrypted)-[0-9a-f]+$/i.test(name)) {
      found = true;
    }
  });
  return found;
}

/* ------------------------------------------------------------------ */
/* Zip parser                                                         */
/* ------------------------------------------------------------------ */

interface ParseZipResult {
  notes: ImportedNote[];
  folders: FolderDef[];
  blobs: Map<string, { data: Uint8Array; mime: string; name: string }>;
  blobBytes: number;
  format: 'html' | 'markdown';
  hadFrontMatter: boolean;
  flags: ConvFlags;
  imageCount: number;
  attachmentCount: number;
  tooLarge: number;
}

async function parseZip(
  file: File,
  onProgress?: (msg: string) => void
): Promise<ParseZipResult> {
  onProgress?.(i18n.t('importLog:shared.readingZip'));
  const buf = await file.arrayBuffer();
  let zip: JSZip;
  try {
    zip = await openZip(buf);
  } catch (err) {
    if (err instanceof ImportTooLargeError) throw err;
    throw new Error(msg('zipUnreadable'));
  }

  if (isBackupArchive(zip, file.name)) throw new Error(msg('backupError'));

  // Collect candidate paths so we can strip a wrapping folder if the user
  // zipped the export directory rather than its contents. Only a folder
  // named like the zip is a wrapper: Notesnook's own zip of one notebook's
  // notes also holds a single top folder, and that one is the notebook.
  const allPaths: string[] = [];
  zip.forEach((path, entry) => {
    if (!entry.dir && !isJunkEntry(path)) allPaths.push(path);
  });
  if (allPaths.length === 0) throw new Error(i18n.t('importLog:shared.zipEmpty'));

  let prefix = '';
  const firstSlash = allPaths[0]!.indexOf('/');
  if (firstSlash > 0) {
    const candidate = allPaths[0]!.slice(0, firstSlash + 1);
    const zipName = file.name.replace(/\.zip$/i, '').replace(/ \(?\d+\)?$/, '');
    if (
      candidate.slice(0, -1).toLowerCase() === zipName.toLowerCase() &&
      allPaths.every((p) => p.startsWith(candidate))
    ) {
      prefix = candidate;
    }
  }

  const htmlFiles: [string, JSZip.JSZipObject][] = [];
  const mdFiles: [string, JSZip.JSZipObject][] = [];
  const blobFiles: [string, JSZip.JSZipObject][] = [];

  zip.forEach((path, entry) => {
    if (entry.dir || isJunkEntry(path)) return;
    const rel = prefix ? path.slice(prefix.length) : path;
    if (!rel) return;
    if (ATTACHMENT_DIR.test(rel)) {
      blobFiles.push([rel, entry]);
    } else if (HTML_EXT.test(rel)) {
      htmlFiles.push([rel, entry]);
    } else if (MD_EXT.test(rel)) {
      mdFiles.push([rel, entry]);
    }
  });

  // Prefer HTML when a zip somehow carries both: it is the lossless one.
  const format: 'html' | 'markdown' = htmlFiles.length > 0 ? 'html' : 'markdown';
  const noteFiles = format === 'html' ? htmlFiles : mdFiles;

  if (noteFiles.length === 0) {
    throw new Error(msg('noNotes'));
  }

  onProgress?.(i18n.t('importLog:shared.foundNotes', { count: noteFiles.length }));

  // Conversion needs stable tokens, but only referenced files need bytes.
  const attachmentTokens = new Map(blobFiles.map(([rel], i) => [rel.toLowerCase(), blobToken(i)]));

  // Pass 1: read every note's header so note-links can resolve to the
  // target's real title rather than its filename slug.
  const raws: RawNote[] = [];
  let hadFrontMatter = false;
  for (let i = 0; i < noteFiles.length; i++) {
    const [rel, entry] = noteFiles[i]!;
    const text = await zipEntryText(entry);
    const fileDate = entry.date ?? null;
    if (format === 'html') {
      raws.push(readHtmlNote(text, rel, fileDate));
    } else {
      const raw = readMarkdownNote(text, rel, fileDate);
      if (/^---\r?\n/.test(text)) hadFrontMatter = true;
      raws.push(raw);
    }
    if ((i + 1) % 50 === 0) {
      onProgress?.(msg('reading', { current: i + 1, total: noteFiles.length }));
    }
  }

  const pathToTitle = new Map<string, string>();
  for (const raw of raws) {
    if (raw.title) pathToTitle.set(raw.rel.toLowerCase(), raw.title);
  }

  // Notebook nesting -> real folders, at any depth.
  const { folders, dirToFolderId } = buildFolderTree(raws.map((r) => dirOf(r.rel)));

  // Pass 2: convert bodies.
  const flags: ConvFlags = {
    underline: 0,
    highlights: 0,
    checklists: 0,
    tables: 0,
    codeBlocks: 0,
    aligned: 0,
    colors: 0,
    droppedColors: 0,
    fontSizes: 0,
    droppedStyling: 0,
    droppedAlign: 0,
    noteLinks: 0,
    math: 0,
    callouts: 0,
    bareLinks: 0,
  };
  const notes: ImportedNote[] = [];

  for (let i = 0; i < raws.length; i++) {
    const raw = raws[i]!;
    const ctx: ConvCtx = {
      baseDir: dirOf(raw.rel),
      attachmentTokens,
      pathToTitle,
      flags,
    };

    let body: string;
    if (raw.doc && raw.doc.body) {
      body = htmlToMarkdown(raw.doc.body, ctx);
    } else {
      body = stripFrontMatterPadding(rewriteMarkdownLinks(raw.mdBody, ctx)).trimEnd();
    }
    body = linkifyCounting(body, flags);

    const fallback =
      raw.fileDate && !Number.isNaN(raw.fileDate.getTime())
        ? raw.fileDate.toISOString()
        : new Date().toISOString();
    const createdAt = raw.createdAt ?? fallback;
    const updatedAt = raw.updatedAt ?? raw.createdAt ?? fallback;

    const note: ImportedNote = {
      title: raw.title,
      body,
      tags: raw.tags,
      createdAt,
      updatedAt,
      starred: raw.starred,
      sourceKey: raw.rel,
    };

    const dir = dirOf(raw.rel);
    if (dir) {
      note.folderId = dirToFolderId.get(dir) ?? null;
      note.folderPath = dir.split('/').filter(Boolean);
    }
    notes.push(note);

    if ((i + 1) % 50 === 0) {
      onProgress?.(i18n.t('importLog:shared.parsed', { done: i + 1, total: raws.length }));
    }
  }

  // Only ship blobs the notes actually reference; an orphaned attachment
  // would otherwise burn quota with no way to reach it. Sizes and counts
  // are taken from this set, not the raw zip, so the quota preflight and
  // the preview both describe what really lands.
  const referenced = new Map<string, { data: Uint8Array; mime: string; name: string }>();
  let blobBytes = 0;
  let imageCount = 0;
  let attachmentCount = 0;
  const needed = new Set<string>();
  for (const note of notes) for (const match of note.body.matchAll(/\]\((nnatt:\d{6})\)/g)) needed.add(match[1]!);
  let tooLarge = 0;
  if (needed.size) onProgress?.(i18n.t('importLog:shared.extracting', { count: needed.size }));
  for (const [i, [rel, entry]] of blobFiles.entries()) {
    const token = blobToken(i);
    if (!needed.has(token)) continue;
    const data = await zipEntryMedia(entry);
    if (!data) {
      tooLarge++;
      for (const note of notes) {
        if (!note.body.includes(token)) continue;
        const target = '../'.repeat(note.folderPath?.length ?? 0) + rel;
        note.body = note.body.replaceAll(`](${token})`, () => `](${formatMarkdownLinkTarget(target)})`);
      }
      continue;
    }
    const blob = { data, mime: mimeFromExtOrBytes(rel, data), name: attachmentName(rel) };
    if ((referenced.size + 1) % 20 === 0) {
      onProgress?.(i18n.t('importLog:shared.extracted', { done: referenced.size + 1, total: needed.size }));
    }
    referenced.set(token, blob);
    blobBytes += blob.data.length;
    if (blob.mime.startsWith('image/')) imageCount++;
    else attachmentCount++;
  }

  return {
    notes,
    folders,
    blobs: referenced,
    blobBytes,
    format,
    hadFrontMatter,
    flags,
    imageCount,
    attachmentCount,
    tooLarge,
  };
}

/* ------------------------------------------------------------------ */
/* Public importer                                                    */
/* ------------------------------------------------------------------ */

export async function parseNotesnook(
  file: File,
  onProgress?: (msg: string) => void
): Promise<ParsedImport> {
  const {
    notes,
    folders,
    blobs,
    blobBytes,
    format,
    hadFrontMatter,
    flags,
    imageCount,
    attachmentCount,
    tooLarge,
  } = await parseZip(file, onProgress);

  const warnings: string[] = [];
  if (tooLarge > 0) warnings.push(mediaTooLargeWarning(tooLarge));
  if (format === 'markdown') {
    warnings.push(
      hadFrontMatter
        ? msg('frontmatterExport')
        : msg('plainMarkdownExport')
    );
  }
  const transforms: string[] = [];
  if (folders.length > 0) {
    const filed = notes.filter((n) => n.folderId).length;
    transforms.push(
      i18n.t('importLog:shared.foldersFromNotebooks', { count: folders.length, filed: i18n.t('importLog:shared.filedNotes', { count: filed }) })
    );
  }
  const tagged = notes.filter((n) => n.tags.length > 0).length;
  if (tagged > 0) {
    transforms.push(i18n.t('importLog:shared.tags', { count: tagged }));
  }
  const starred = notes.filter((n) => n.starred).length;
  if (starred > 0) {
    transforms.push(
      msg('markedPinned', { count: starred })
    );
  }
  if (flags.noteLinks > 0) {
    transforms.push(
      i18n.t('importLog:shared.noteLinks', { count: flags.noteLinks })
    );
  }
  if (flags.callouts > 0) {
    transforms.push(
      msg('callouts', { count: flags.callouts })
    );
  }
  if (flags.checklists > 0) {
    transforms.push(
      i18n.t('importLog:shared.checklists', { count: flags.checklists })
    );
  }
  if (flags.tables > 0) {
    transforms.push(i18n.t('importLog:shared.tables', { count: flags.tables }));
  }
  if (flags.codeBlocks > 0) {
    transforms.push(i18n.t('importLog:shared.codeBlocks', { count: flags.codeBlocks }));
  }
  if (flags.underline > 0) {
    transforms.push(i18n.t('importLog:shared.underline'));
  }
  if (flags.highlights > 0) {
    transforms.push(i18n.t('importLog:shared.highlights'));
  }
  if (flags.math > 0) {
    transforms.push(i18n.t('importLog:shared.math', { count: flags.math }));
  }
  if (flags.aligned > 0) {
    transforms.push(i18n.t('importLog:shared.aligned'));
  }
  if (flags.droppedAlign > 0) {
    transforms.push(i18n.t('importLog:shared.droppedAlign'));
  }
  if (flags.colors > 0) {
    transforms.push(msg('colors', { count: flags.colors }));
  }
  if (flags.droppedColors > 0) {
    transforms.push(msg('droppedColors'));
  }
  if (flags.fontSizes > 0) {
    transforms.push(msg('fontSizes', { count: flags.fontSizes }));
  }
  if (flags.droppedStyling > 0) {
    transforms.push(msg('droppedStyling'));
  }
  if (imageCount > 0) {
    transforms.push(i18n.t('importLog:shared.foundImages', { count: imageCount }));
  }
  if (attachmentCount > 0) {
    transforms.push(
      i18n.t('importLog:shared.foundAttachments', { count: attachmentCount })
    );
  }
  if (flags.bareLinks > 0) transforms.push(i18n.t('importLog:shared.linkifiedBare'));

  return {
    notes,
    warnings,
    transforms,
    source: 'notesnook',
    blobBytes,
    blobs: blobs.size > 0 ? blobs : undefined,
    folders,
  };
}

/**
 * The same HTML conversion for a note from another app that stores HTML with
 * no export folder around it, so there are no relative links or attachment
 * files to resolve. Standard Notes' rich-text editors are the caller.
 */
export function htmlNoteToMarkdown(html: string, entryLink?: ConvCtx['entryLink']): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return htmlToMarkdown(doc.body, {
    entryLink,
    baseDir: '',
    attachmentTokens: new Map(),
    pathToTitle: new Map(),
    flags: {
      underline: 0,
      highlights: 0,
      checklists: 0,
      tables: 0,
      codeBlocks: 0,
      aligned: 0,
      colors: 0,
      droppedColors: 0,
      fontSizes: 0,
      droppedStyling: 0,
      droppedAlign: 0,
      noteLinks: 0,
      math: 0,
      callouts: 0,
      bareLinks: 0,
    },
  });
}
