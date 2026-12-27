/**
 * Notion "HTML" and "Markdown & CSV" zip importer (Settings > General > Export). Workspace exports
 * wrap `ExportBlock-<uuid>-Part-N.zip` archives (expanded one level) under `Private & Shared/`; page
 * and folder names end in a 32-char hex ID, stripped from titles. HTML exports keep columns, text
 * colors and highlights; databases export as `.csv` next to row pages, and the CSV is skipped.
 */

import type JSZip from 'jszip';
import { openZip } from './zipOpen';
import { ImportBudget, mediaTooLargeWarning, zipEntryBytes, zipEntryText } from './zipEntry';
import { buildFolderTree, commonRootPrefix } from './folderImport';
import { withBareLinks } from './bareLinks';
import { FileKeys, fileResolver, keyFileRefs, readKeyedFiles } from './fileRefs';
import { isBlobReferenced } from './blobImport';
import { mapOutsideCode, mapOutsideFences } from './codeSegments';
import { detailsToFold } from './detailsFold';
import { cleanPath, escapeTypedTags, isJunkEntry, normalizeTagList, noteLink } from './importHelpers';
import { escapeMarkdownText } from '../markdownEscape';
import { parseCsvRows } from './passwordCsv';
import { parseNotionHtml } from './notionHtml';
import { refusePrivacyNotesBackupZip } from './privacynotes';
import { isUntitledStem } from '../exportNames';
import type { ImportedNote, ParsedImport } from './types';
import i18n from '../i18n';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:notion.${key}`, options);

const MAX_INNER_ZIPS = 20;
const NOTION_ID_SUFFIX = /[ _]([0-9a-f]{32})$/i;
const BARE_NOTION_ID = /^([0-9a-f]{32})$/i;
const NOTION_URL_ID = /^https?:\/\/(?:www\.|app\.)?notion\.(?:so|com|site)\/.*?(?:[/-]|^)([0-9a-f]{32})(?:[?#].*)?$/i;

/** Markdown link (not image); bare targets allow one level of paired parens (`(1)`). */
const MD_LINK = /(?<!!)\[([^\]\n]{0,1000})\]\((?:<([^>\n]{1,2048})>|((?:[^()\n]|\([^()\n]{0,512}\)){1,2048}))\)/g;

const ASIDE_BLOCK = /^[ \t]*<aside>[ \t]*\n([\s\S]*?)^[ \t]*<\/aside>[ \t]*$/gm;

/** Leading callout emoji -> PrivacyNotes callout keyword. */
const CALLOUT_EMOJI: readonly [string, string][] = [
  ['💡', 'tip'],
  ['⚠️', 'warning'],
  ['⚠', 'warning'],
  ['ℹ️', 'info'],
  ['ℹ', 'info'],
  ['❗', 'important'],
  ['‼️', 'important'],
  ['⭐', 'important'],
  ['🌟', 'important'],
  ['🚨', 'danger'],
  ['🛑', 'danger'],
  ['🔥', 'danger'],
  ['✅', 'success'],
  ['✔️', 'success'],
  ['✔', 'success'],
  ['❌', 'failure'],
  ['✖️', 'failure'],
  ['🚫', 'failure'],
  ['🐛', 'bug'],
  ['❓', 'question'],
  ['❔', 'question'],
  ['📝', 'note'],
  ['📌', 'note'],
];

/** Map a leading Notion callout emoji to a PrivacyNotes callout keyword. */
function calloutTypeForEmoji(emoji: string): string {
  const trimmed = emoji.trim();
  for (const [icon, type] of CALLOUT_EMOJI) {
    if (trimmed.startsWith(icon)) return type;
  }
  return 'note';
}

/** Extract `<h1 class="page-title">` text from a Notion HTML export without running the full body walker. */
function readHtmlPageTitle(html: string): string {
  const m = /<h1\b[^>]*class="[^"]*\bpage-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  if (!m) return '';
  const inner = m[1]!;
  if (!inner.includes('<') && !inner.includes('&')) return inner.replace(/\s+/g, ' ').trim();
  const doc = new DOMParser().parseFromString(`<h1>${inner}</h1>`, 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Strip Notion's trailing 32-char hex ID from a filename stem or folder name. */
export function stripNotionId(raw: string): { clean: string; id: string | null } {
  const m = NOTION_ID_SUFFIX.exec(raw);
  if (m) return { clean: raw.slice(0, m.index).trim(), id: m[1]!.toLowerCase() };
  const bare = BARE_NOTION_ID.exec(raw.trim());
  if (bare) return { clean: '', id: bare[1]!.toLowerCase() };
  return { clean: raw.trim(), id: null };
}

/** Normalize a Notion CSV filename (`Name <id>.csv` or `Name <id>_all.csv`). */
function parseCsvName(filename: string): { clean: string; id: string | null } {
  let stem = filename.replace(/\.csv$/i, '');
  if (/_all$/i.test(stem)) stem = stem.slice(0, -4);
  return stripNotionId(stem);
}

/** True when a leading `# h1` matches the filename stem (including Notion's ~50-char truncation or illegal-char replacement). */
function h1MatchesStem(h1: string, cleanStem: string): boolean {
  const a = h1.trim();
  const b = cleanStem.trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const sanitized = a.replace(/[/\\:*?"<>|]/g, '').replace(/\s+/g, ' ').trim();
  if (sanitized === b) return true;
  if (b.length >= 16 && (a.startsWith(b) || sanitized.startsWith(b))) return true;
  return false;
}

/** Convert `<aside>...</aside>` Notion callouts outside fenced code into `> [!type]+` callouts. */
function convertAsides(md: string): { text: string; count: number } {
  if (!md.includes('<aside>')) return { text: md, count: 0 };
  let count = 0;
  const text = mapOutsideFences(md, (chunk) =>
    chunk.replace(ASIDE_BLOCK, (_whole, inner: string) => {
      count++;
      const trimmed = inner.replace(/^\n+|\n+$/g, '');
      if (!trimmed) return '> [!note]+';
      let keyword = 'note';
      let content = trimmed;
      for (const [emoji, type] of CALLOUT_EMOJI) {
        if (content.startsWith(emoji)) {
          keyword = type;
          content = content.slice(emoji.length).replace(/^[ \t]+/, '');
          break;
        }
      }
      const lines = content.split('\n').map((l) => (l.trim() ? `> ${l}` : '>'));
      return [`> [!${keyword}]+`, ...lines].join('\n');
    }),
  );
  return { text, count };
}

/** Preserve exact `<u>` / `</u>` underline tags while escaping all other raw HTML tags via `escapeTypedTags`. */
function escapeNonUnderlineHtml(md: string): string {
  if (!md.includes('<')) return md;
  const U_OPEN = '\uE000U_OPEN\uE001';
  const U_CLOSE = '\uE000U_CLOSE\uE001';
  const protectedMd = mapOutsideCode(md, (prose) =>
    prose.replace(/<u>([\s\S]*?)<\/u>/g, (_w, inner: string) => `${U_OPEN}${inner}${U_CLOSE}`),
  );
  const escaped = escapeTypedTags(protectedMd);
  return escaped.split(U_OPEN).join('<u>').split(U_CLOSE).join('</u>');
}

/** Extract comma-separated tags from a database row page's leading `Key: Value` property block. */
function extractDbRowTags(body: string): string[] {
  const lines = body.split('\n');
  const rawTags: string[] = [];
  for (const line of lines) {
    if (line.trim() === '') break;
    const kv = /^([A-Za-z][A-Za-z0-9 _-]{0,40}):\s*(.+)$/.exec(line);
    if (!kv) break;
    if (/^tags?$/i.test(kv[1]!.trim())) {
      for (const part of kv[2]!.split(',')) {
        const t = part.trim();
        if (t) rawTags.push(t);
      }
    }
  }
  return normalizeTagList(rawTags);
}

/**
 * Collect all cleaned non-junk file entries from a zip (expanding one level of nested Notion export zips).
 * `truncated` says `MAX_INNER_ZIPS` left part zips out, so the import can say so.
 */
async function collectZipEntries(file: File): Promise<{ entries: Map<string, JSZip.JSZipObject>; truncated: boolean }> {
  const budget = new ImportBudget();
  const outer = await openZip(file, budget);
  await refusePrivacyNotesBackupZip(outer);

  const readInto = (zip: JSZip, target: Map<string, JSZip.JSZipObject>) => {
    for (const e of Object.values(zip.files)) {
      if (e.dir) continue;
      const path = cleanPath(e.name);
      if (!path || isJunkEntry(path)) continue;
      if (!target.has(path)) target.set(path, e);
    }
  };

  const entries = new Map<string, JSZip.JSZipObject>();
  readInto(outer, entries);

  const hasDoc = [...entries.keys()].some((p) => /\.(?:md|html?)$/i.test(p));
  if (!hasDoc) {
    const zips = [...entries.entries()].filter(([p]) => /\.zip$/i.test(p));
    let truncated = false;
    if (zips.length > MAX_INNER_ZIPS) truncated = true;
    const innerZips = zips.slice(0, MAX_INNER_ZIPS);
    if (innerZips.length > 0) {
      const merged = new Map<string, JSZip.JSZipObject>();
      for (const [, entry] of innerZips) {
        const bytes = await zipEntryBytes(entry);
        const inner = await openZip(bytes, budget);
        await refusePrivacyNotesBackupZip(inner);
        readInto(inner, merged);
      }
      if (merged.size > 0) return { entries: merged, truncated };
    }
  }
  return { entries, truncated: false };
}

interface NotionDoc {
  rawPath: string;
  rawDir: string;
  relDir: string;
  cleanFolderDir: string;
  notionId: string | null;
  title: string;
  body: string;
  isHtml: boolean;
  isDbRow: boolean;
  entryDate: Date | null;
}

export const parseNotion = withBareLinks(readNotion);

async function readNotion(file: File, onProgress?: (msg: string) => void): Promise<ParsedImport> {
  onProgress?.(i18n.t('importLog:shared.readingZip'));
  const { entries, truncated } = await collectZipEntries(file);

  const mdPaths = [...entries.keys()].filter((p) => /\.md$/i.test(p)).sort();
  const htmlPaths = [...entries.keys()].filter((p) => /\.html?$/i.test(p)).sort();
  const hasNotionPageId = (path: string): boolean => {
    const filename = path.slice(path.lastIndexOf('/') + 1);
    return stripNotionId(filename.replace(/\.(?:md|html?)$/i, '')).id !== null;
  };
  const notionMdPaths = mdPaths.filter(hasNotionPageId);
  const notionHtmlPaths = htmlPaths.filter(hasNotionPageId);
  const hasNotionIds = notionMdPaths.length > 0 || notionHtmlPaths.length > 0;
  const docPaths = (hasNotionIds ? [...notionHtmlPaths, ...notionMdPaths] : [...htmlPaths, ...mdPaths]).sort();
  if (docPaths.length === 0) throw new Error(msg('notNotion'));

  // Row pages alone can make their database look like an archive wrapper.
  const rowDir = (path: string) => {
    const slash = path.lastIndexOf('/') + 1;
    const { clean, id } = stripNotionId(path.slice(slash));
    return path.slice(0, slash) + clean + (id ? ' ' + id : '');
  };
  const pageDirs = new Map<string, Set<string>>();
  for (const path of docPaths) {
    const slash = path.lastIndexOf('/');
    const dir = rowDir(path.slice(0, Math.max(0, slash)));
    const pages = pageDirs.get(dir) ?? new Set<string>();
    pages.add(stripNotionId(path.slice(slash + 1).replace(/\.(?:md|html?)$/i, '')).clean);
    pageDirs.set(dir, pages);
  }
  const databasePaths = new Set<string>();
  const uniqueDbs = new Set<string>();
  const dbFolderDirs = new Set<string>();
  for (const path of entries.keys()) {
    if (!/\.csv$/i.test(path)) continue;
    const slash = path.lastIndexOf('/');
    const dir = path.slice(0, slash + 1);
    const { clean, id } = parseCsvName(path.slice(slash + 1));
    if (!clean) continue;
    const rows = dir + clean;
    const pair = path.replace(/(?:_all)?\.csv$/i, /_all\.csv$/i.test(path) ? '.csv' : '_all.csv');
    const identified = id && pageDirs.has(`${rows} ${id}`);
    if (!identified && !entries.has(pair)) {
      // Legacy exports may omit IDs. A directory name alone also fits an
      // ordinary report, so require the CSV's title column to name row pages.
      const pages = pageDirs.get(rows);
      if (!pages) continue;
      const [, ...records] = parseCsvRows(await zipEntryText(entries.get(path)!), ',');
      if (!records.length || !records.every(([name]) => name && pages.has(name.trim()))) continue;
    }
    databasePaths.add(path);
    uniqueDbs.add(dir + (id ?? clean));
    dbFolderDirs.add(identified ? `${rows} ${id}` : rows);
  }
  const rootPrefix = commonRootPrefix([...docPaths, ...databasePaths]);
  const stripRoot = (p: string) => (rootPrefix && p.startsWith(rootPrefix) ? p.slice(rootPrefix.length) : p);

  const nowMs = Date.now();
  const fileTimeMs = file.lastModified && file.lastModified <= nowMs ? file.lastModified : nowMs;
  const fallbackIso = new Date(fileTimeMs).toISOString();

  const docs: NotionDoc[] = [];
  onProgress?.(i18n.t('importLog:shared.foundNotes', { count: docPaths.length }));

  for (const rawPath of docPaths) {
    const entry = entries.get(rawPath)!;
    const rawText = (await zipEntryText(entry)).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const slash = rawPath.lastIndexOf('/');
    const rawDir = slash >= 0 ? rawPath.slice(0, slash) : '';
    const filename = slash >= 0 ? rawPath.slice(slash + 1) : rawPath;
    const stem = filename.replace(/\.(?:md|html?)$/i, '');
    const { clean: cleanStem, id: notionId } = stripNotionId(stem);

    const relPath = stripRoot(rawPath);
    const relSlash = relPath.lastIndexOf('/');
    const relDir = relSlash >= 0 ? relPath.slice(0, relSlash) : '';
    const cleanFolderDir = relDir
      ? relDir
          .split('/')
          .map((seg) => stripNotionId(seg).clean || seg)
          .filter(Boolean)
          .join('/')
      : '';

    const isHtml = /\.html?$/i.test(rawPath);
    let body = rawText;
    let title = isUntitledStem(cleanStem) ? '' : cleanStem;
    if (isHtml) {
      const htmlTitle = readHtmlPageTitle(rawText);
      if (htmlTitle) {
        title = isUntitledStem(cleanStem) && isUntitledStem(htmlTitle) ? '' : htmlTitle;
      }
    } else {
      body = rawText.replace(/^\n+/, '');
      const h1 = /^# ([^\n]+)(?:\n|$)/.exec(body);
      if (h1) {
        const h1Text = h1[1]!.trim();
        if (isUntitledStem(cleanStem) && isUntitledStem(h1Text)) {
          title = '';
          body = body.slice(h1[0].length).replace(/^\n+/, '');
        } else if (h1MatchesStem(h1Text, cleanStem)) {
          title = h1Text;
          body = body.slice(h1[0].length).replace(/^\n+/, '');
        }
      }
    }

    const entryDate = entry.date instanceof Date && !Number.isNaN(entry.date.getTime()) && entry.date.getTime() <= nowMs + 86_400_000
      ? entry.date
      : null;

    docs.push({
      rawPath,
      rawDir,
      relDir,
      cleanFolderDir,
      notionId,
      title,
      body,
      isHtml,
      isDbRow: dbFolderDirs.has(rowDir(rawDir)),
      entryDate,
    });
  }

  const docSet = new Set(docPaths);
  const docByPath = new Map(docs.map((d) => [d.rawPath, d]));
  const docById = new Map<string, NotionDoc>();
  for (const d of docs) {
    if (d.notionId && !docById.has(d.notionId)) docById.set(d.notionId, d);
  }
  const docResolve = fileResolver(docPaths);
  // A distant database can share a basename with an ordinary local attachment.
  const resolveFile = fileResolver([...entries.keys()].filter((path) => !docSet.has(path)));
  const isDatabase = (target: string, dir: string) => /\.csv$/i.test(target) && databasePaths.has(resolveFile(target, dir) ?? '');
  const mediaResolve = (target: string, dir: string) => {
    const path = resolveFile(target, dir);
    return path && !databasePaths.has(path) ? path : null;
  };
  const keys = new FileKeys('ntfile');

  const counts = { noteLinks: 0, deadLinks: 0, callouts: 0, columns: 0, colors: 0, untitled: 0 };
  const kept: { doc: NotionDoc; note: ImportedNote }[] = [];

  onProgress?.(i18n.t('importLog:shared.buildingNotes'));

  for (const d of docs) {
    if (!d.title) counts.untitled++;

    let body: string;
    let tags: string[];

    const resolveLink = (href: string, label: string, plainText: string, pageId?: string | null): string | null => {
      const pageLink = (dest: NotionDoc) => {
        if (!dest.title) return label;
        const link = noteLink(dest.title, plainText);
        if (!link.startsWith('[[')) return label;
        counts.noteLinks++;
        return link;
      };

      // A title can contain a literal #, so try the full path before stripping a fragment.
      let hit = docResolve(href, d.rawDir);
      if (!hit && href.includes('#') && !href.startsWith('#')) {
        const base = href.slice(0, href.lastIndexOf('#'));
        if (/\.(?:html?|md)$/i.test(base)) hit = docResolve(base, d.rawDir);
      }
      const dest = hit && docByPath.get(hit);
      if (dest) return pageLink(dest);
      if (isDatabase(href, d.rawDir)) return label;

      const id = pageId ?? NOTION_URL_ID.exec(href)?.[1]?.toLowerCase();
      if (id) {
        const page = docById.get(id);
        if (page && (page.title || pageId)) return pageLink(page);
        if (!d.isHtml) return null;
      }

      const pageExtension = d.isHtml ? /\.html?(?:$|\?|#)/i : /\.md(?:$|\?|#)/i;
      if (!mediaResolve(href, d.rawDir) && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('#') && pageExtension.test(href)) {
        counts.deadLinks++;
        return label || escapeMarkdownText(href);
      }
      return null;
    };

    if (d.isHtml) {
      const parsedHtml = parseNotionHtml(d.body, {
        resolveCalloutType: calloutTypeForEmoji,
        resolveLink: (href, label, plainText, pageId) =>
          resolveLink(href, label, plainText, pageId) ?? `[${label}](${href})`,
      });
      body = parsedHtml.body;
      tags = parsedHtml.tags;
      counts.callouts += parsedHtml.callouts;
      counts.columns += parsedHtml.columns;
      counts.colors += parsedHtml.colors;
    } else {
      tags = d.isDbRow ? extractDbRowTags(d.body) : [];

      // 1. Convert <aside> callouts and <details> folds.
      const asides = convertAsides(d.body);
      counts.callouts += asides.count;
      body = detailsToFold(asides.text);

      // 2. Normalize Notion's double-spaced task checkboxes (`- [ ]  text` -> `- [ ] text`) outside code fences.
      body = mapOutsideFences(body, (chunk) =>
        chunk.replace(/^([ \t]*- \[[ xX]\]) {2,}/gm, '$1 '),
      );

      // 3. Escape raw typed HTML tags (`<script>`, `<b>`) while keeping Notion's `<u>...</u>` underline.
      body = escapeNonUnderlineHtml(body);

      // 4. Rewrite internal page links (relative `.md` paths and Notion web URLs with known 32-char IDs) to note-links.
      body = mapOutsideCode(body, (prose) =>
        prose.replace(MD_LINK, (whole, label: string, angled?: string, bare?: string) => {
          const target = (angled ?? bare!.replace(/\s+"[^"\n]*"\s*$/, '')).trim();
          if (!target) return whole;

          return resolveLink(target, label.trim(), label) ?? whole;
        }),
      );
    }

    // 5. Key referenced images and attachments under fixed-width `ntfile:` keys.
    body = keyFileRefs(body, d.rawDir, mediaResolve, keys);
    body = body.replace(/\n{3,}/g, '\n\n').trim();

    const stamp = d.entryDate ? d.entryDate.toISOString() : fallbackIso;
    kept.push({
      doc: d,
      note: {
        title: d.title,
        body,
        tags,
        createdAt: stamp,
        updatedAt: stamp,
      },
    });
  }

  const { folders, dirToFolderId } = buildFolderTree(kept.map((k) => k.doc.cleanFolderDir));
  for (const { doc, note } of kept) {
    if (!doc.cleanFolderDir) continue;
    const folderId = dirToFolderId.get(doc.cleanFolderDir);
    if (folderId) {
      note.folderId = folderId;
      note.folderPath = doc.cleanFolderDir.split('/');
    }
  }
  const notes = kept.map((k) => k.note);

  const { blobs, tooLarge } = await readKeyedFiles(keys, entries, notes);
  for (const key of blobs.keys()) {
    if (!notes.some((n) => isBlobReferenced(key, n.body))) blobs.delete(key);
  }

  const transforms: string[] = [];
  const warnings: string[] = [];
  if (folders.length) transforms.push(msg('subpageFolders', { count: folders.length }));
  if (counts.noteLinks) transforms.push(i18n.t('importLog:shared.noteLinks', { count: counts.noteLinks }));
  if (counts.columns) transforms.push(msg('columns', { count: counts.columns }));
  if (counts.callouts) transforms.push(msg('callouts', { count: counts.callouts }));
  if (counts.colors) transforms.push(msg('colors'));
  if (blobs.size) transforms.push(i18n.t('importLog:shared.attachments', { count: blobs.size }));
  const tagged = notes.filter((n) => n.tags.length).length;
  if (tagged) transforms.push(i18n.t('importLog:shared.tags', { count: tagged }));
  if (uniqueDbs.size) warnings.push(msg('databases', { count: uniqueDbs.size }));
  if (counts.deadLinks) warnings.push(msg('deadLinks', { count: counts.deadLinks }));
  if (counts.untitled) warnings.push(i18n.t('importLog:shared.missingTitle', { count: counts.untitled }));
  if (tooLarge) warnings.push(mediaTooLargeWarning(tooLarge));
  if (truncated) warnings.push(i18n.t('importLog:shared.partLeftOut', { file: file.name }));

  const parsed: ParsedImport = {
    notes,
    warnings,
    transforms,
    source: 'notion',
  };
  if (folders.length) parsed.folders = folders;
  if (blobs.size) {
    parsed.blobs = blobs;
    parsed.blobBytes = [...blobs.values()].reduce((sum, b) => sum + b.data.length, 0);
  }
  return parsed;
}
