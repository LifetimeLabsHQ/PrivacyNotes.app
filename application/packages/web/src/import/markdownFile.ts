import { extractInlineTags, normalizeTag, parseYamlTags } from '../notesRepo';
import { oneLineTitle } from '../oneLineTitle';
import { FRONT_MATTER, SUPPORTED_EXT } from '../markdownFolder/adapter';
import { isUntitledStem } from '../exportNames';
import i18n from '../i18n';
import { formatBytes } from '../formatBytes';
import { parseTrackers, stripFrontMatterPadding, unescapeQuotes, unescapeSingleQuotes } from '../noteMarkdown';
import { parseFolderPath } from './folderImport';
import { linkifyNote } from './bareLinks';
import { detailsToFold } from './detailsFold';
import type { ImportedNote } from './types';
import { FRONT_MATTER_LOCATION, FRONT_MATTER_LOCATION_NAME, LOCATION_KEY, parseFrontMatterLocation } from '../noteLocation';

export class ImportTextTooLargeError extends RangeError {
  override name = 'ImportTextTooLargeError';
}

// Chromium can resolve text() to '' past its string limit. A UTF-8 BOM
// alone also decodes to '', so check its bytes only for that tiny case.
export async function readImportText(file: File): Promise<string> {
  const text = await file.text();
  if (text || !file.size) return text;
  if (file.size === 3) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return '';
  }
  throw new ImportTextTooLargeError(i18n.t('importExport:errors.outOfMemory', { size: formatBytes(file.size) }));
}

/** Minimal YAML front-matter parser - just the fields we care about. */
function parseFrontMatter(content: string): {
  meta: Record<string, string>;
  tagList: string[];
  body: string;
} {
  const fmMatch = content.match(FRONT_MATTER);
  if (!fmMatch || fmMatch[1] === undefined) {
    return { meta: {}, tagList: [], body: content };
  }

  // No prototype: a `__proto__:` line is then an ordinary key.
  const meta: Record<string, string> = Object.create(null);
  const yaml = fmMatch[1];
  let tagList: string[] = [];
  const lines = yaml.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim();
    const blockTags = key === 'tags' && (!val || val.startsWith('#'));
    meta[key] = blockTags ? '' : val;
    if (!blockTags) continue;
    const tagLines = ['tags:'];
    while (i + 1 < lines.length) {
      const next = lines[i + 1]!;
      if (!/^\s*(?:#.*)?$/.test(next) && !/^\s*-\s+/.test(next)) break;
      i++;
      if (/^\s*-\s+/.test(next)) tagLines.push(next);
    }
    tagList = parseYamlTags(tagLines.join('\n'));
  }

  return { meta, tagList, body: fmMatch[2] ?? '' };
}

/** Extract tags from YAML front-matter value like `[tag1, tag2]`. */
function parseTags(raw: string | undefined): string[] {
  if (!raw) return [];
  // Strip brackets and split on comma.
  const stripped = raw.replace(/^\[/, '').replace(/\]$/, '');
  return stripped
    .split(',')
    .map((t) => normalizeTag(t))
    .filter(Boolean);
}

/** A YAML string value without its quotes. Only the outer pair goes, so a
 *  title written as `"'quoted'"` keeps its own single quotes, and a
 *  double-quoted value also loses the writer's escape (`unescapeQuotes`). */
function unquote(s: string | undefined): string {
  if (!s) return '';
  if (s.length < 2) return s;
  if (s.startsWith('"') && s.endsWith('"')) return unescapeQuotes(s.slice(1, -1));
  if (s.startsWith("'") && s.endsWith("'")) return unescapeSingleQuotes(s.slice(1, -1));
  return s;
}

/**
 * A front-matter date as the instant the app stores. A date-only value is that
 * local day at noon (MonthGrid.tsx), so the note lands on the same day in every
 * zone; midnight UTC is the evening before west of Greenwich. A zoneless
 * date-time is local time. Null when it does not parse. Shared with obsidian.ts.
 */
export function parseFrontMatterDate(raw: string | undefined): string | null {
  const value = unquote(raw).trim();
  if (!value) return null;
  const local = value.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/);
  const at = Date.parse(local ? `${local[1]}T${local[2] ?? '12:00:00'}` : value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/** Derive a title from a filename (strip extension, un-slugify). A default
 * name like "Untitled.md" or "untitled-2.md" is treated as "no title" -
 * see `isUntitledStem`. Returning "" lets the live first-body-line
 * derivation take over. */
function titleFromFilename(name: string): string {
  const stripped = name
    .replace(SUPPORTED_EXT, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return isUntitledStem(stripped) ? '' : stripped;
}

/** One file, plus what it turned out to carry - the transforms line has to
 *  say what actually happened, and "it has tags" does not imply "it had
 *  front matter": inline #tags are read here too. */
export interface ParsedOne {
  note: ImportedNote;
  hadFrontMatter: boolean;
  hadInlineTags: boolean;
  readingCopy: boolean;
}

export function parseOneMd(
  content: string,
  filename: string,
  fileDate: Date | null,
): ParsedOne {
  const { meta, tagList, body } = parseFrontMatter(content);
  // Plain markdown files often carry no front-matter dates. Fall back to
  // the file's modified time (from the zip entry, or the dropped file's
  // lastModified) before resorting to the import time.
  const fallback =
    fileDate && !Number.isNaN(fileDate.getTime())
      ? fileDate.toISOString()
      : new Date().toISOString();

  const title =
    unquote(meta['title']) ||
    titleFromFilename(filename);

  // Front-matter tags plus the ones written inline in the prose: the same
  // note must import with the same tags whichever importer row the user
  // clicks. The grammar lives in notesRepo so the two cannot drift.
  const tags = meta['tags'] ? parseTags(meta['tags']) : tagList;
  const inline = extractInlineTags(body);
  for (const t of inline) {
    if (!tags.includes(t)) tags.push(t);
  }

  // Dates - fall back to file/import time if not present or invalid.
  const createdAt = parseFrontMatterDate(meta['created']) ?? fallback;
  const updatedAt = parseFrontMatterDate(meta['updated']) ?? fallback;

  // Trackers ride in the front-matter as one JSON line (see noteMarkdown.ts).
  // Only `journal`, `task`, `event` and `template` are honoured as a type here, the types
  // whose body is real markdown: a plain .md exported from a VAULT item carries the readable `vaultToMarkdown` prose as its body, so
  // trusting a `type: login` line would restore that prose as a login and
  // hide every field. The backup importer, which reads bodies that really are
  // vault JSON, is the one allowed to rebuild those.
  const trackers = parseTrackers(meta['trackers']);
  // `folder: A/B` is the portable membership our own exports write. The zip
  // supplies the parent directory unless a shared wrapper hid the note's folder.
  // A single dropped file has only this field.
  const declaredFolder = parseFolderPath(meta['folder']);
  const isJournal = meta['type'] === 'journal' || (trackers !== undefined && !meta['type']);
  // The place joins the trackers only after the journal test above: a note
  // that has a place and nothing else is still a note.
  const place = parseFrontMatterLocation(meta[FRONT_MATTER_LOCATION], unquote(meta[FRONT_MATTER_LOCATION_NAME]));
  const carried = place ? { ...trackers, [LOCATION_KEY]: place } : trackers;
  // A task list, an event and a template name themselves; a note is the default.
  const isTask = meta['type'] === 'task';
  const isEvent = meta['type'] === 'event';
  const isTemplate = meta['type'] === 'template';

  const note: ImportedNote = {
    ...(declaredFolder.length ? { folderPath: declaredFolder } : {}),
    ...(carried ? { trackers: carried } : {}),
    ...(isJournal ? { type: 'journal' as const } : isTask ? { type: 'task' as const } : isEvent ? { type: 'event' as const } : isTemplate ? { type: 'template' as const } : {}),
    title,
    // Bare URLs and emails are made links after the parse (`withBareLinks`
    // on parseMarkdown, `linkifyNote` in parseMarkdownFile). Newline-only,
    // not `.trim()`: trimming eats the leading spaces of a note that opens
    // with an indented code block, demoting it to a paragraph. See
    // stripFrontMatterPadding.
    body: detailsToFold(stripFrontMatterPadding(body)),
    tags,
    createdAt,
    updatedAt,
  };
  return {
    note,
    hadFrontMatter: Object.keys(meta).length > 0,
    hadInlineTags: inline.length > 0,
    readingCopy: meta['type'] === 'note' && !!meta['id'] &&
      ['starred', 'trashed', 'locked'].every((key) => meta[key] === 'true' || meta[key] === 'false'),
  };
}

/**
 * One markdown file converted as an IMPORT converts it: front matter becomes
 * title, tags, dates and trackers, and the body comes back without the block.
 * Exported for the Markdown pillar's "Save to notes" button, so both doors give
 * the same note; the raw YAML block would render as a rule plus a setext heading.
 */
export function parseMarkdownFile(filename: string, content: string): ImportedNote {
  // The bare-link pass runs here too: this door makes no import run.
  const note = linkifyNote(parseOneMd(content, filename, null).note);
  // This door stores through createNote rather than applyImport, so it gives
  // the title the one-line rule applyImport gives every other import.
  return { ...note, title: oneLineTitle(note.title) };
}
