/**
 * Raindrop.io importer: the CSV of a backup (All bookmarks > Export > Get
 * backup, then Settings > Backups) or of one collection (Export > CSV), bare
 * or inside a collection's export ZIP (which also holds `export.html` and
 * `export.txt`). The CSV is the only Raindrop
 * file that keeps the excerpt and the highlights; the HTML keeps only the
 * note and imports through the browser bookmarks row.
 *
 * Format facts from a real export made in the web app: columns `id,title,
 * note,excerpt,url,folder,tags,created,cover,highlights,favorite`. `folder` is the collection path joined with
 * " / ", `Unsorted` for Raindrop's inbox. `tags` joined with ", " (Raindrop
 * splits a tag at a comma when it saves, so the join is safe). `highlights`
 * is blocks split by a blank line, each `Highlight:<text>` and an optional
 * `\nSticky notes:<note>`; the color is not in the file.
 *
 * Mapping: one bookmark per row, under the same "Bookmarks" root the browser
 * importer uses. The note (Markdown, as typed), the excerpt and the
 * highlights become the bookmark's notes. A favorite is starred. Covers are
 * left out with a warning: the app shows each site's icon instead.
 */

import { bookmarkHttpUrl, buildLinkBody, linkDomain, updateLinkBody } from '../linkBody';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import i18n from '../i18n';
import { buildFolderTree } from './folderImport';
import { cleanPath, isJunkEntry, normalizeTagList } from './importHelpers';
import { linkifyLiteralText, linkifyMarkdown } from './linkify';
import { readCsvTable } from './passwordCsv';
import { openZip } from './zipOpen';
import { zipEntryText } from './zipEntry';
import { nextTask } from '../nextTask';
import type { ImportedNote, ParsedImport } from './types';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:raindrop.${key}`, options);

/** The root every imported bookmark lands under, as in browserBookmarks.ts. */
const ROOT_FOLDER = 'Bookmarks';
/** Raindrop's inbox. Its bookmarks go to the root, not a folder of that name. */
const UNSORTED = 'Unsorted';
const COLUMNS = ['title', 'url', 'folder'];

/** Plain text kept as the same characters in Markdown, bare URLs linked. */
function plainToMarkdown(text: string): string {
  return text
    .split('\n')
    .map((line) => guardMarkdownLineStart(linkifyLiteralText(line, escapeMarkdownText).markdown))
    .join('\n');
}

/** `Highlight:<text>` blocks, each with its optional sticky note. */
export function parseHighlights(cell: string): Array<{ text: string; note: string }> {
  const out: Array<{ text: string; note: string }> = [];
  for (const block of cell.replace(/\r\n?/g, '\n').split(/\n\n(?=Highlight:)/)) {
    if (!block.startsWith('Highlight:')) continue;
    const rest = block.slice('Highlight:'.length);
    const at = rest.indexOf('\nSticky notes:');
    const text = (at < 0 ? rest : rest.slice(0, at)).trim();
    const note = at < 0 ? '' : rest.slice(at + '\nSticky notes:'.length).trim();
    if (text) out.push({ text, note });
  }
  return out;
}

/** The bookmark's notes: Raindrop's note, the excerpt, then the highlights. */
function raindropNotes(note: string, excerpt: string, highlights: Array<{ text: string; note: string }>): string {
  const parts: string[] = [];
  if (note.trim()) parts.push(linkifyMarkdown(note.trim()));
  if (excerpt.trim()) parts.push(plainToMarkdown(excerpt.trim()));
  if (highlights.length > 0) {
    parts.push(`## ${msg('highlightsHeading')}`);
    for (const h of highlights) {
      parts.push(plainToMarkdown(h.text).split('\n').map((l) => `> ${l}`).join('\n'));
      if (h.note) parts.push(plainToMarkdown(h.note));
    }
  }
  return parts.join('\n\n');
}

async function csvFile(file: File): Promise<File> {
  if (!/\.zip$/i.test(file.name)) return file;
  const zip = await openZip(file);
  const entry = Object.values(zip.files).find((e) => {
    if (e.dir || isJunkEntry(e.name)) return false;
    const path = cleanPath(e.name);
    return path !== null && !isJunkEntry(path) && /(^|\/)[^/]*\.csv$/i.test(path);
  });
  if (!entry) throw new Error(msg('noCsv'));
  return new File([await zipEntryText(entry)], 'export.csv', { type: 'text/csv' });
}

export async function parseRaindrop(file: File, onProgress?: (status: string) => void): Promise<ParsedImport> {
  const { rows, col } = await readCsvTable(await csvFile(file));
  if (COLUMNS.some((c) => col(c) < 0)) throw new Error(msg('notRaindrop'));
  const cUrl = col('url');
  const cTitle = col('title');
  const cNote = col('note');
  const cExcerpt = col('excerpt');
  const cHighlights = col('highlights');
  const cTags = col('tags');
  const cCreated = col('created');
  const cFolder = col('folder');
  const cCover = col('cover');
  const cFavorite = col('favorite');
  const at = (row: string[], idx: number) => (idx < 0 ? '' : (row[idx] ?? ''));

  const now = new Date().toISOString();
  const maxMs = Date.now() + 86_400_000;
  const notes: ImportedNote[] = [];
  const dirSet = new Set<string>();
  const folderSegCache = new Map<string, { path: string[]; key: string }>();
  const rootOnly = { path: [ROOT_FOLDER], key: ROOT_FOLDER };
  let skipped = 0;
  let covers = 0;

  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && (i % 5000) === 0) {
      onProgress?.(`${i18n.t('importExport:status.readingFile')} (${i.toLocaleString()} / ${rows.length.toLocaleString()})`);
      await nextTask();
    }
    const row = rows[i]!;
    const url = at(row, cUrl).trim();
    const target = /^https?:\/\//i.test(url) ? bookmarkHttpUrl(url) : null;
    if (!target) {
      skipped++;
      continue;
    }
    // Raindrop stores the URL or bare domain as the title of a bookmark with none.
    const rawTitle = at(row, cTitle).trim();
    const title = rawTitle === url || rawTitle === linkDomain(target) ? '' : rawTitle;
    const noteCell = at(row, cNote);
    const excerptCell = at(row, cExcerpt);
    const hlCell = at(row, cHighlights);
    const text = noteCell || excerptCell || hlCell
      ? raindropNotes(noteCell, excerptCell, hlCell ? parseHighlights(hlCell) : [])
      : '';
    const body = text ? updateLinkBody(buildLinkBody(target), { notes: text }) : buildLinkBody(target);
    const tagsCell = at(row, cTags);
    const tags = tagsCell ? normalizeTagList(tagsCell.split(',')) : [];
    const createdCell = at(row, cCreated);
    let created = now;
    if (createdCell) {
      const ms = Date.parse(createdCell);
      if (!Number.isNaN(ms) && ms > 0 && ms <= maxMs) created = new Date(ms).toISOString();
    }
    const folder = at(row, cFolder).trim();
    let folderInfo = rootOnly;
    if (folder && folder !== UNSORTED) {
      const cached = folderSegCache.get(folder);
      if (cached) {
        folderInfo = cached;
      } else {
        const segments = folder.split(' / ').map((s) => s.trim().replace(/\//g, '-')).filter(Boolean);
        const path = [ROOT_FOLDER, ...segments];
        folderInfo = { path, key: path.join('/') };
        folderSegCache.set(folder, folderInfo);
      }
    }
    dirSet.add(folderInfo.key);
    if (cCover >= 0 && at(row, cCover).trim()) covers++;
    const fav = cFavorite >= 0 && at(row, cFavorite).trim().toLowerCase() === 'true';
    notes.push({
      title,
      body,
      tags,
      createdAt: created,
      updatedAt: created,
      type: 'link',
      folderPath: folderInfo.path,
      ...(fav ? { starred: true } : {}),
    });
  }
  // The browser importer's wording: the same refusal.
  if (notes.length === 0) throw new Error(i18n.t('importLog:browserBookmarks.noBookmarks'));

  const warnings: string[] = [];
  if (skipped > 0) warnings.push(msg('skipped', { count: skipped }));
  if (covers > 0) warnings.push(msg('covers', { count: covers }));

  const { folders, dirToFolderId } = buildFolderTree([...dirSet]);
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    n.folderId = dirToFolderId.get((n.folderPath ?? []).join('/')) ?? null;
  }

  return {
    notes,
    warnings,
    transforms: [],
    source: 'raindrop',
    folders,
  };
}
