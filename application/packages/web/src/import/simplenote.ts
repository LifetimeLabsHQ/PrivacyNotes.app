import { zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';
import { withBareLinks } from './bareLinks';
import { mapOutsideFences } from './codeSegments';
import i18n from '../i18n';
import type { Importer, ImportedNote, ParsedImport } from './types';
import { escapeTypedTags, isoOrNow, normalizeTagList } from './importHelpers';

const msg = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`importLog:simplenote.${key}`, options);

/**
 * Simplenote import adapter for the official export .zip. `source/notes.json` ({ activeNotes,
 * trashedNotes }) is the authority; the flat .txt mirrors are ignored. Trashed notes may lack
 * pinned, markdown and collaboratorEmails. Simplenote has no title field: the first line of
 * `content` is the title and the rest the body, so every note gets a real title.
 */

interface SnNote {
  id?: string;
  content?: string;
  creationDate?: string;
  lastModified?: string;
  pinned?: boolean;
  markdown?: boolean;
  tags?: string[];
  collaboratorEmails?: string[];
}

interface SnExport {
  activeNotes?: SnNote[];
  trashedNotes?: SnNote[];
}

const simplenoteImporterBase: Importer = {
  id: 'simplenote',
  label: 'Simplenote',
  description:
    'Export from Simplenote (Settings -> Tools -> Export Notes). Drop the .zip.',
  accept: '.zip,.json,application/zip,application/json',
  enabled: true,
  sourceTag: 'simplenote',

  async parse(file, onProgress) {
    onProgress?.(i18n.t('importExport:status.readingFile'));
    const jsonText = await extractNotesJson(file, onProgress);

    onProgress?.(i18n.t('importLog:shared.parsingJson'));
    let data: SnExport;
    try {
      data = JSON.parse(jsonText) as SnExport;
    } catch {
      throw new Error(msg('invalidJson'));
    }

    const active = Array.isArray(data?.activeNotes) ? data.activeNotes : [];
    const trashed = Array.isArray(data?.trashedNotes) ? data.trashedNotes : [];

    if (active.length === 0 && trashed.length === 0) {
      throw new Error(msg('noNotes'));
    }

    onProgress?.(i18n.t('importLog:shared.buildingNotes'));
    const notes: ImportedNote[] = [];
    const warnings: string[] = [];

    let starredCount = 0;
    let trashedImportCount = 0;
    let blankGhostCount = 0;
    let markdownCount = 0;
    let collaboratorCount = 0;

    const processNote = (raw: SnNote, isTrashed: boolean) => {
      const rawContent = raw.content ?? '';

      // Split first line as title, rest as body.
      const newlineIdx = rawContent.indexOf('\n');
      let rawTitle: string;
      let rawBody: string;
      if (newlineIdx === -1) {
        // Single-line note: entire content is the title, body is empty.
        rawTitle = rawContent.trim();
        rawBody = '';
      } else {
        rawTitle = rawContent.slice(0, newlineIdx).trim();
        rawBody = rawContent.slice(newlineIdx + 1).replace(/^\n+/, '');
      }

      // Strip leading markdown heading markers from the title if present
      // (some users prefix with "# " in Simplenote's markdown mode).
      rawTitle = rawTitle.replace(/^#{1,6}\s+/, '');

      // Blank ghost: no title, no body. Skip silently.
      if (!rawTitle && !rawBody.trim()) {
        blankGhostCount++;
        return;
      }

      const rawTags = Array.isArray(raw.tags) ? raw.tags : [];
      const pinned = raw.pinned === true;
      const isMarkdown = raw.markdown === true;
      const collabs = Array.isArray(raw.collaboratorEmails)
        ? raw.collaboratorEmails.filter((e) => typeof e === 'string' && e.trim())
        : [];

      if (pinned) starredCount++;
      if (isTrashed) trashedImportCount++;
      if (isMarkdown) markdownCount++;
      if (collabs.length > 0) collaboratorCount++;

      // Simplenote is plain text: every \n is a real line break, but TipTap's markdown
      // parser collapses a single \n into a space. A <br> per single newline (a hardBreak in
      // tiptap-markdown, html: true) keeps the tight spacing; paragraph breaks are untouched.
      // Lines that start block syntax (lists, headings, quotes), fences and tables get none: a
      // <br> breaks parsing or shows as text. A prose part's start (the blank line after a fence)
      // and end (a fence or nothing) get none either. A line starting with inline code keeps its <br>.
      const hardBroken = mapOutsideFences(isMarkdown ? rawBody : escapeTypedTags(rawBody), (prose) => {
        const whitespace = /\s*/y;
        let nextText = 0;
        return prose.replace(/(?<!\n)\n(?!\n)/g, (_, offset: number) => {
          if (offset === 0 || offset + 1 === prose.length) return '\n';
          const nextBreak = prose.indexOf('\n', offset + 1);
          const after = prose.slice(offset + 1, nextBreak < 0 ? prose.length : nextBreak);
          const line = prose.slice(prose.lastIndexOf('\n', offset - 1) + 1, offset);
          if (/^(?:[-*+] |\d+\. |#{1,6} |> |```|~~~)/.test(after)) return '\n';
          // A whitespace-only spacer before a table must stay blank. Reuse
          // the end of the whitespace run for breaks inside that same run.
          if (nextText <= offset) {
            whitespace.lastIndex = offset + 1;
            whitespace.test(prose);
            nextText = whitespace.lastIndex;
          }
          if (/^\s*\|/.test(line) || prose[nextText] === '|') return '\n';
          return '<br>\n';
        });
      });

      // Bare URLs become links after the parse (withBareLinks).
      notes.push({
        title: rawTitle,
        body: hardBroken,
        tags: normalizeTagList(rawTags),
        createdAt: isoOrNow(raw.creationDate),
        updatedAt: isoOrNow(raw.lastModified ?? raw.creationDate),
        starred: pinned,
        trashed: isTrashed,
        ...(typeof raw.id === 'string' && raw.id ? { sourceKey: raw.id } : {}),
      });
    };

    for (const n of active) processNote(n, false);
    for (const n of trashed) processNote(n, true);

    // Transforms (accent-colored, positive).
    const transforms: string[] = [];
    if (starredCount > 0) {
      transforms.push(i18n.t('importLog:shared.keptStarred', { count: starredCount }));
    }
    if (trashedImportCount > 0) {
      transforms.push(i18n.t('importLog:shared.restoredTrashed', { count: trashedImportCount }));
    }
    if (markdownCount > 0) {
      transforms.push(msg('markdownMode', { count: markdownCount }));
    }

    // Warnings (amber-colored, potential issues).
    if (blankGhostCount > 0) {
      warnings.push(msg('blank', { count: blankGhostCount }));
    }
    if (collaboratorCount > 0) {
      warnings.push(msg('collaborators', { count: collaboratorCount }));
    }

    return {
      notes,
      warnings,
      transforms,
      source: 'simplenote',
    } satisfies ParsedImport;
  },
};

/** The importer with the bare-link pass after its parse (bareLinks.ts). */
export const simplenoteImporter: Importer = { ...simplenoteImporterBase, parse: withBareLinks(simplenoteImporterBase.parse) };

/**
 * Extract the notes.json payload from whatever the user gave us:
 *   - .zip containing source/notes.json
 *   - the notes.json file directly
 */
async function extractNotesJson(
  file: File,
  onProgress?: (m: string) => void
): Promise<string> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.zip')) {
    onProgress?.(i18n.t('importLog:shared.unzipping'));
    const zip = await openZip(file);

    // Look for source/notes.json first (official export structure).
    let entry = zip.file('source/notes.json');
    // Fall back to notes.json at root in case the user re-zipped.
    if (!entry) entry = zip.file('notes.json');
    // Last resort: find any .json file that looks like the export.
    if (!entry) {
      const candidates = Object.values(zip.files).filter(
        (f) => !f.dir && f.name.toLowerCase().endsWith('.json')
      );
      if (candidates.length === 1) entry = candidates[0]!;
    }

    if (!entry) {
      throw new Error(msg('noNotesJson'));
    }
    return zipEntryText(entry);
  }

  // .json or anything else - read as text.
  return file.text();
}
