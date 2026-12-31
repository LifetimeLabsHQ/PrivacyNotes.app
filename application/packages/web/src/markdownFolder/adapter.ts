/**
 * Turning a file on disk into something the app can render, and back. The rule is fidelity,
 * not conversion: `preprocessObsidianMarkdown` must never run here (it rewrites a vault on
 * save), and front matter is kept as raw bytes in `frontMatterRaw`, never re-serialized.
 */
import { nextStop } from '../linkScan';
import { currentDrafts } from './fileExit';
import { extractInlineTags, parseYamlTags } from '../notesRepo';
import type { LocalNote } from '../db';
import type { FileStamp, OpenedFileRef } from './fileAccess';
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
 * under `import/`. The opening newline can also introduce the closing fence.
 * A fence must occupy its own line, including at EOF.
 */
export const FRONT_MATTER = /^---\r?\n([\s\S]*?)(?:\r?\n|(?<=\n))---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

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
export function splitFileText(raw: string) {
  const match = raw.match(FRONT_MATTER);
  const frontMatter = match ? (match[1] ?? '') : null;
  const body = match ? (match[2] ?? '') : raw;
  // The head of the file as bytes, never rebuilt from the parsed value. See
  // `frontMatterRaw` above for why re-serializing the fences is unsafe.
  const frontMatterRaw = raw.slice(0, raw.length - body.length);
  return { body, frontMatter, frontMatterRaw };
}

export function fileContents(raw: string) {
  const parts = splitFileText(raw);
  const tags = [
    ...(parts.frontMatter ? parseYamlTags(parts.frontMatter) : []),
    ...extractInlineTags(parts.body),
  ];

  return {
    ...parts,
    tags: [...new Set(tags)],
  };
}

export function adaptFile(filename: string, raw: string): AdaptedFile {
  const parts = fileContents(raw);
  return {
    ...parts,
    title: headingTitle(parts.body) ?? titleFromFilename(filename),
    editorMode: TEXT_EXT.test(filename) || needsSourceMode(parts.body) ? 'source' : 'rich',
  };
}

/** Constructs the rich editor has no node for, so its first save drops or
 *  rewrites them: an HTML comment, an Obsidian embed or comment, raw HTML it
 *  does not draw, a reference-style link definition. Code is left out of the
 *  test, because there they are text. */
const LOST_IN_RICH = /<!--|!\[\[|%%|<(?:kbd|iframe|video|audio|details|summary|abbr|object|embed|script|style|template|dialog|svg|ruby|rt|rp|input)\b|^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]/im;

// A fence uses the longest opening prefix with an exact closing line.
// Looking backward indexes the nearest closer of each width, so a shorter
// fallback or an unclosed example costs only the opening line's length.
function outsideFences(body: string): string {
  const ticks = new Map<number, number>();
  const tildes = new Map<number, number>();
  const spans: [number, number][] = [];
  // Multiline anchors accept all four line boundaries. Only LF finishes
  // the opening info string, so defer closer candidates until that boundary.
  const pending: [Map<number, number>, number, number][] = [];
  for (let end = body.length; end >= 0;) {
    let start = end;
    while (start && !/[\n\r\u2028\u2029]/.test(body[start - 1]!)) start--;
    const line = body.slice(start, end);
    const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (match) {
      const marker = match[1]!;
      const closers = marker[0] === '~' ? tildes : ticks;
      for (let width = marker.length; width >= 3; width--) {
        const close = closers.get(width);
        if (close !== undefined) { spans.push([start, close]); break; }
      }
      if (/^[ \t]*$/.test(line.slice(match[0].length))) pending.push([closers, marker.length, end]);
    }
    end = start - 1;
    if (body[end] === '\n') {
      for (const [map, width, close] of pending) map.set(width, close);
      pending.length = 0;
    }
  }
  let from = 0;
  let out = '';
  for (let i = spans.length - 1; i >= 0; i--) {
    const [start, end] = spans[i]!;
    if (start < from) continue;
    out += body.slice(from, start);
    from = end;
  }
  return out + body.slice(from);
}

function hasPictureTitle(body: string) {
  const stop = nextStop(body, /[\]\n]/);
  const space = nextStop(body, /\s/);
  const nonspace = nextStop(body, /\S/);
  for (let i = body.indexOf('!['); i >= 0;) {
    const end = stop(i + 1);
    if (body.startsWith('](', end)) {
      const at = space(end + 1);
      if (at > end + 2 && at < body.length && /["'(]/.test(body[nonspace(at)] ?? '')) return true;
    }
    i = body.indexOf('![', end + 1);
  }
  return false;
}

function needsSourceMode(body: string): boolean {
  const prose = outsideFences(body)
    .replace(/`[^`\n]*`/g, '')
    .replace(/<!--suggested-->/g, '');
  return LOST_IN_RICH.test(prose)
    || /<https?:\/\/[^<>\s]*(?:[_~]|==)[^<>\s]*>/i.test(prose)
    || /<a\b(?:[^<>"']|"[^"]*"|'[^']*')*>\s*<\/a\s*>|<[a-z](?:[^<>"']|"[^"]*"|'[^']*')*\stitle\s*=/i.test(prose)
    || hasPictureTitle(prose);
}

/**
 * The rich editor's serialized body, minus what the editor adds that the file never had: an
 * empty last paragraph after a table or code block (caret room) serializes as `&nbsp;`,
 * a junk line, and the serializer drops the final newline. `body` decides both.
 */
export function tidyRichSave(serialized: string, body: string): string {
  let end = serialized.length;
  if (!body.trimEnd().endsWith('&nbsp;')) {
    let i = end;
    while (i && /\s/.test(serialized[i - 1]!)) i--;
    while (serialized.endsWith('&nbsp;', i)) {
      i -= 6;
      while (i && /\s/.test(serialized[i - 1]!)) i--;
      end = i;
    }
  }
  while (serialized[end - 1] === '\n') {
    end--;
    if (serialized[end - 1] === '\r') end--;
  }
  return serialized.slice(0, end) + (body.match(/\r?\n$/)?.[0] ?? '');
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

/** True when the two fingerprints describe the same file contents.
 *
 *  A null on either side means "cannot tell", and cannot-tell is treated as
 *  CHANGED. That is the safe direction: refusing to write costs the user a
 *  click, writing over an edit we failed to notice costs them their work. */
export function stampsMatch(a: FileStamp | null, b: FileStamp | null): boolean {
  if (!a || !b) return false;
  return a.size === b.size && a.mtime === b.mtime;
}

async function readBetweenStamps(ref: OpenedFileRef) {
  const before = await ref.stamp();
  const raw = await ref.read(true);
  const stamp = await ref.stamp();
  if ((before || stamp) && !stampsMatch(before, stamp)) throw new Error('file_changed');
  return { raw, stamp };
}

/**
 * Read a file from disk into the shape the file pane opens. The list pane's
 * rows, the operating system's "Open with" and the quick switcher all open a
 * file this one way.
 */
export async function readOpenedFile(ref: OpenedFileRef, options?: { reload: true }): Promise<OpenedMarkdownFile> {
  // A picker may return the same entry after an external editor changed its
  // encoding. Only an explicit reload needs to discard the recoverable text.
  if (!options?.reload) {
    for (const draft of currentDrafts()) {
      if (draft.file.ref === ref && draft.busy) return draft.file;
    }
  }
  const desktopId = !ref.resolveAsset && ref.trashIdentity ? await ref.trashIdentity() : undefined;
  const { raw: decoded, stamp } = await (ref.snapshot?.(true) ?? readBetweenStamps(ref));
  const utf8Bom = decoded.startsWith('\uFEFF');
  const raw = utf8Bom ? decoded.slice(1) : decoded;
  return { ref, raw, stamp, desktopId, utf8Bom, adapted: adaptFile(ref.name, raw), reloadToken: 0 };
}
