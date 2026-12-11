/**
 * Turning a file on disk into something the app can render, and back. The rule is fidelity,
 * not conversion: `preprocessObsidianMarkdown` must never run here (it rewrites a vault on
 * save), and front matter is kept as raw bytes in `frontMatterRaw`, never re-serialized.
 */
import { extractInlineTags, parseYamlTags } from '../notesRepo';
import type { LocalNote } from '../db';
import type { OpenedFileRef } from './fileAccess';
import type { OpenedMarkdownFile } from './types';

/** Extensions we open in the rich editor. All are plain markdown. */
const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd'];
/** Opened in the source editor instead - see `editorMode` below. */
const TEXT_EXTENSIONS = ['txt'];
const SUPPORTED_EXTENSIONS_RAW = [...MARKDOWN_EXTENSIONS, ...TEXT_EXTENSIONS];

const MARKDOWN_EXT = new RegExp(`\\.(${MARKDOWN_EXTENSIONS.join('|')})$`, 'i');
const TEXT_EXT = new RegExp(`\\.(${TEXT_EXTENSIONS.join('|')})$`, 'i');

/** Every extension this module opens, markdown and plain text alike. Shared
 *  with `import/markdown.ts`, which takes both as notes: a `.txt` opens in the
 *  SOURCE editor when it stays a file on disk, but an IMPORT copies it into a
 *  note, and Nextcloud Notes writes `.txt` by default. */
export const SUPPORTED_EXT = new RegExp(
  `\\.(${SUPPORTED_EXTENSIONS_RAW.join('|')})$`,
  'i',
);

/**
 * Every extension we open, bare (no dot): the shape both platform pickers want, and the one
 * list of what an openable file is. `fileAccess.ts` builds its picker filters from this, so
 * `.txt` cannot be openable by one route and invisible to the other. It must stay in step
 * with `fileAssociations` in `packages/desktop/src-tauri/tauri.conf.json`.
 */
export const SUPPORTED_EXTENSIONS = SUPPORTED_EXTENSIONS_RAW;

/**
 * Front-matter fence, capturing the block and the body separately, shared with the importers
 * under `import/` so the copies cannot drift. `\r?\n?` after the closing fence is
 * load-bearing: front matter ending at EOF with no newline is still front matter, and a
 * copy that demands the newline treats the whole file as body.
 */
export const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

type MarkdownEditorMode = 'rich' | 'source';

export interface AdaptedFile {
  /** Filename stem. The filename IS the title, Obsidian-style, which is what
   *  makes `[[links]]` resolve the same way in both apps. */
  title: string;
  /** Everything after the front-matter block, byte for byte. */
  body: string;
  /** The raw front-matter block WITHOUT its `---` fences, exactly as written,
   *  or null when the file had none. Kept verbatim rather than re-serialized
   *  from the parsed values, so writing a file back cannot reorder a user's
   *  keys or drop the ones we do not model. */
  frontMatter: string | null;
  /**
   * The head of the file that `body` lacks (fences, front matter, newline after the closing
   * fence) as the exact bytes: `frontMatterRaw + body === raw`, `''` with none. The editor
   * writes back through this because rebuilding the fences from `frontMatter` guesses line
   * endings, and a wrong guess on a CRLF file silently reformats the file on every save.
   */
  frontMatterRaw: string;
  /** Front-matter `tags:` plus inline `#tags` found in the body. */
  tags: string[];
  /** `.txt` opens in the source editor: it is not markdown, and running it
   *  through a parse-and-serialize round trip would turn `# thing` into a
   *  heading and four leading spaces into a code block, rewriting a file that
   *  was never markdown to begin with. */
  editorMode: MarkdownEditorMode;
}

/** True when this file is one we are willing to open at all. */
export function isSupportedFile(filename: string): boolean {
  return MARKDOWN_EXT.test(filename) || TEXT_EXT.test(filename);
}

/**
 * True when this file is plain text rather than markdown. The list rows and the file header
 * pick their icon from this. Not `adapted.editorMode === 'source'`: that is a live editor
 * setting the user can toggle on any file, and the icon must report the file on disk.
 */
export function isTextFile(filename: string): boolean {
  return TEXT_EXT.test(filename);
}

/** Filename stem, with the extension removed and nothing else changed. */
function titleFromFilename(filename: string): string {
  const base = filename.slice(filename.lastIndexOf('/') + 1);
  return base.replace(MARKDOWN_EXT, '').replace(TEXT_EXT, '');
}


/**
 * The note's own first heading, when its body opens with one. A file starting `# Abuse
 * signals` already states its title; the filename stays the fallback and the file's identity
 * on disk, which `[[links]]` resolve against. Only used for the open file, never a list row
 * (see `entryToNote`).
 */
function headingTitle(body: string): string | null {
  // Only the FIRST non-empty line, and only an h1. A heading further down is a
  // section, not the document's name.
  const firstLine = body.split('\n').find((l) => l.trim() !== '');
  // The closing hashes come off with trims, not a lazy group: `(.+?)\s*#*\s*$` is cubic on a
  // heading line ending in spaces, and this runs on every file the folder reads.
  const match = firstLine?.match(/^\s{0,3}#\s+(.*)$/);
  return match?.[1]?.trimEnd().replace(/#+$/, '').trim() || null;
}

/**
 * Split a file's text into the parts the app needs, changing none of them. Nothing trims,
 * normalizes line endings or reflows, so `frontMatterRaw` and `body` concatenate back to
 * the input; A test pins that, including CRLF and trailing
 * whitespace that carries meaning. Rich saves put `frontMatterRaw` back (`scheduleSave`).
 */
export function adaptFile(filename: string, raw: string): AdaptedFile {
  const match = raw.match(FRONT_MATTER);
  const frontMatter = match ? (match[1] ?? '') : null;
  const body = match ? (match[2] ?? '') : raw;
  // The head of the file as bytes, never rebuilt from the parsed value. See
  // `frontMatterRaw` above for why re-serializing the fences is unsafe.
  const frontMatterRaw = raw.slice(0, raw.length - body.length);

  const tags = [
    ...(frontMatter ? parseYamlTags(frontMatter) : []),
    ...extractInlineTags(body),
  ];

  return {
    title: headingTitle(body) ?? titleFromFilename(filename),
    body,
    frontMatter,
    frontMatterRaw,
    tags: [...new Set(tags)],
    editorMode: TEXT_EXT.test(filename) || needsSourceMode(body) ? 'source' : 'rich',
  };
}

/** Constructs the rich editor has no node for, so its first save drops or
 *  rewrites them: an HTML comment, an Obsidian embed or comment, raw HTML it
 *  does not draw, a reference-style link definition. Code is left out of the
 *  test, because there they are text. */
const LOST_IN_RICH = /<!--|!\[\[|%%|<(?:kbd|iframe|video|audio|details|summary|abbr|object|embed|script|style|template|dialog)\b|^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]/im;

/**
 * Whether a file opens in the source editor because the rich one would lose part of it on
 * the first keystroke. Its files default to source mode, silently; rich is one switch away.
 */
function needsSourceMode(body: string): boolean {
  const prose = body
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/<!--suggested-->/g, '');
  return LOST_IN_RICH.test(prose);
}

/**
 * The rich editor's serialized body, minus what the editor adds that the file never had: an
 * empty last paragraph after a table or code block (caret room) serializes as `&nbsp;`,
 * a junk line, and the serializer drops the final newline. `body` decides both.
 */
export function tidyRichSave(serialized: string, body: string): string {
  let out = serialized;
  if (!/&nbsp;\s*$/.test(body)) out = out.replace(/(?:\s*&nbsp;)+\s*$/, '');
  const eol = body.match(/\r?\n$/)?.[0] ?? '';
  return out.replace(/(?:\r?\n)+$/, '') + eol;
}

/**
 * A scanned file dressed as a note, so `NoteRow` renders it without a second row component
 * that would drift; every store field is pinned to its inert value. The title is the FILENAME,
 * not the heading `adaptFile` prefers: headings arrive later from `useTagIndex`, and titling
 * rows from them would rename rows and reshuffle the title sort under the cursor.
 */
export function entryToNote(
  relPath: string,
  meta: { tags: string[]; excerpt: string; mtime: number | null; size: number | null } | undefined,
): LocalNote {
  const iso = meta?.mtime != null ? new Date(meta.mtime).toISOString() : '';
  return {
    id: relPath,
    title: titleFromFilename(relPath),
    body: meta?.excerpt ?? '',
    tags: meta?.tags ?? [],
    createdAt: iso,
    updatedAt: iso,
    dirty: 0,
    deleted: 0,
    trashed: 0,
    starred: 0,
    locked: 0,
    pinProtected: 0,
    type: 'note',
    folderId: null,
  };
}

/**
 * Read a file from disk into the shape the file pane opens. The list pane's
 * rows, the operating system's "Open with" and the quick switcher all open a
 * file this one way.
 */
export async function readOpenedFile(ref: OpenedFileRef): Promise<OpenedMarkdownFile> {
  const raw = await ref.read();
  return { ref, raw, stamp: await ref.stamp(), adapted: adaptFile(ref.name, raw), reloadToken: 0 };
}
