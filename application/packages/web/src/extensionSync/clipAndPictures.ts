import { isBoundedString as isStr, parseInboxFolder, parseInboxNewFolder, parseInboxTags, unpackInboxPicture, type InboxNewFolder, type InboxNote } from '@notes/shared/extension';
import { findNamedFolder } from '../folders';
import { createNote, normalizeTag, updateNote } from '../notesRepo';
import { buildLinkBody } from '../linkBody';
import { clipTrackers } from '../clipLink';
import type { StorePicture } from '../clipPage';
import { isUuid } from '../uuid';
import { IMPORT_FOLDER_LIMIT } from '../import/folderImport';
import type { AdoptDeps, ExtensionSyncDeps } from './store';

const PICTURE_TYPES = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;
const MAX_PICTURES = 20;
const MAX_PICTURE_BYTES = 10_000_000;
const MAX_TITLE = 1000;
const MAX_URL = 4096;
const MAX_MARKDOWN = 700 * 1024;

export function webUrl(v: unknown): string | null {
  if (!isStr(v, MAX_URL)) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

interface ParsedClip {
  mode: 'note' | 'selection' | 'bookmark';
  url: string;
  title: string;
  clip: {
    title: string; byline: string; siteName: string; published: string; description: string;
    markdown: string; images: { src: string; alt: string }[];
  } | null;
  pictures: (string | null)[];
  tags: string[];
  folder?: string;
  newFolder?: InboxNewFolder;
}

/** The shape check of a clip payload. Null refuses it. A note or selection
 *  whose page part fails the check keeps its address: it becomes a bookmark,
 *  so a save the popup confirmed is never lost without a trace. */
export function parseClip(value: unknown, rowId: string): ParsedClip | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== 'object' || v.v !== 1 || v.id !== rowId) return null;
  if (v.mode !== 'note' && v.mode !== 'selection' && v.mode !== 'bookmark') return null;
  const url = webUrl(v.url);
  if (!url || !isStr(v.title, MAX_TITLE)) return null;
  const tags = parseInboxTags(v.tags) ?? [];
  const folder = parseInboxFolder(v.folder) ?? undefined;
  const newFolder = parseInboxNewFolder(v.newFolder) ?? undefined;
  const page = v.mode === 'bookmark' ? null : parseClipPage(v);
  if (v.mode === 'bookmark' || !page) return { mode: 'bookmark', url, title: v.title, clip: null, pictures: [], tags, ...(folder ? { folder } : {}), ...(newFolder ? { newFolder } : {}) };
  return { mode: v.mode, url, title: v.title, ...page, tags, ...(folder ? { folder } : {}), ...(newFolder ? { newFolder } : {}) };
}

function parseClipPage(v: Record<string, unknown>): Pick<ParsedClip, 'clip' | 'pictures'> | null {
  const c = v.clip as Record<string, unknown> | null;
  if (!c || typeof c !== 'object') return null;
  for (const k of ['title', 'byline', 'siteName', 'published', 'description']) if (!isStr(c[k], MAX_TITLE)) return null;
  if (!isStr(c.markdown, MAX_MARKDOWN) || !c.markdown.trim()) return null;
  // Only picture tokens may name a picture: a stored one is the app's to place.
  if (c.markdown.includes('pn:img/')) return null;
  // No count limit: the row size (1.5 MiB) bounds the list, and every picture
  // past the first 20 becomes a text link, as in the app.
  if (!Array.isArray(c.images)) return null;
  const images: { src: string; alt: string }[] = [];
  for (const im of c.images as unknown[]) {
    const i = im as { src?: unknown; alt?: unknown } | null;
    const src = webUrl(i?.src);
    if (!src || !isStr(i?.alt, MAX_TITLE)) return null;
    images.push({ src, alt: i!.alt as string });
  }
  const pictures = Array.isArray(v.pictures) ? (v.pictures as unknown[]) : [];
  if (pictures.length > images.length) return null;
  if (pictures.filter((p) => p !== null).length > MAX_PICTURES) return null;
  if (pictures.some((p) => p !== null && !(typeof p === 'string' && isUuid(p)))) return null;
  return {
    clip: {
      title: c.title as string, byline: c.byline as string, siteName: c.siteName as string,
      published: c.published as string, description: c.description as string, markdown: c.markdown, images,
    },
    pictures: images.map((_, i) => (pictures[i] as string | null | undefined) ?? null),
  };
}

/** The shape check of a picture payload, against the clip that names it. */
export function parsePicture(plain: Uint8Array, rowId: string): { clip: string; type: string; bytes: Uint8Array } | null {
  const got = unpackInboxPicture(plain);
  const h = got?.header as Record<string, unknown> | undefined;
  if (!got || !h || h.v !== 1 || h.id !== rowId || typeof h.clip !== 'string' || !isUuid(h.clip)) return null;
  if (typeof h.type !== 'string' || !PICTURE_TYPES.test(h.type)) return null;
  return { clip: h.clip, type: h.type, bytes: got.bytes };
}

/**
 * Where an inbox note goes. From the command line: the Agent folder. From the
 * extension's New note or the Ninja box: the root, as New note with no folder
 * open, or the folder the box read from the title line while it still exists.
 * `client` is the server's word on who posted the row (migration 0141): a
 * command line row goes to the Agent folder whatever its `from` says, since
 * the sender writes `from` (beta #184, item 5). A row from before 0141 has
 * none and keeps the rule by `from`.
 */
/** Resolve an inbox folder id: fails closed unless Pro folders are unlocked and the folder exists. */
function resolveInboxFolder(folder: string | undefined, deps: Pick<AdoptDeps, 'hasFolder' | 'foldersUnlocked'>): string | null {
  if (!folder) return null;
  if (!(deps.foldersUnlocked?.() ?? false)) return null;
  return deps.hasFolder?.(folder) ? folder : null;
}

/** Resolve an inbox folder target: creates (or reuses by name) `newFolder` when
 *  requested and Pro folders are unlocked; otherwise resolves an existing folder id.
 *  A new folder is made only while the tree holds fewer than `IMPORT_FOLDER_LIMIT`
 *  (and never without the tree); a folder of that name is still reused past it. */
export function resolveInboxFolderTarget(
  folder: string | undefined,
  newFolder: InboxNewFolder | undefined,
  deps: Pick<AdoptDeps, 'hasFolder' | 'ensureFolder' | 'foldersUnlocked' | 'folders'>,
): string | null {
  if (!(deps.foldersUnlocked?.() ?? false)) return null;
  if (newFolder && deps.ensureFolder) {
    const parentId = newFolder.parentId && deps.hasFolder?.(newFolder.parentId) ? newFolder.parentId : null;
    const tree = deps.folders?.() ?? null;
    const existing = findNamedFolder(tree ?? [], newFolder.name, parentId);
    const made = existing ?? (tree && tree.length < IMPORT_FOLDER_LIMIT ? deps.ensureFolder(newFolder.name, parentId) : null);
    if (made) return made.id;
  }
  return resolveInboxFolder(folder, deps);
}

function inboxNoteFolder(note: InboxNote, deps: Pick<ExtensionSyncDeps, 'agentFolder' | 'hasFolder' | 'ensureFolder' | 'foldersUnlocked' | 'folders'>, client?: string | null): string | null {
  if (client === 'cli' || !note.from) return deps.agentFolder?.() ?? null;
  if (note.from === 'quick') {
    if (deps.foldersUnlocked && !deps.foldersUnlocked()) return null;
    return note.folder && deps.hasFolder?.(note.folder) ? note.folder : null;
  }
  return resolveInboxFolderTarget(note.folder, note.newFolder, deps);
}

/**
 * Make the item of an opened `note` row, or of a quick note the Ninja box
 * queued while the app was locked (quickNoteQueue.ts). The body rule is
 * `inboxNoteBody` of the clip engine. `refused`: the body is too long even
 * as one code block, which no sender that checks `inboxNoteFits` sends;
 * `stopped`: the sign-in ended first.
 */
export async function createInboxNote(
  note: InboxNote,
  itemId: string,
  deps: Pick<ExtensionSyncDeps, 'agentFolder' | 'hasFolder' | 'ensureFolder' | 'foldersUnlocked' | 'folders' | 'isCurrent'>,
  client?: string | null,
): Promise<'created' | 'refused' | 'stopped'> {
  const { inboxNoteBody } = await import('@notes/clipper');
  const body = inboxNoteBody(note.markdown);
  if (body === null) return 'refused';
  const tags = [...new Set(note.tags.map(normalizeTag).filter(Boolean))];
  if (!deps.isCurrent()) return 'stopped';
  await createNote(note.title.trim(), body, tags, false, 'note', inboxNoteFolder(note, deps, client), { id: itemId, counted: false });
  return 'created';
}

/**
 * The clip as the in-app clipper saves it: a bookmark row makes the bookmark,
 * a note row makes only the note, which names its page in `clipSource`
 * (issue 703: a second bookmark item doubled every clip); when the note
 * checks refuse it, the bookmark stands in. Duplicate bookmark URLs are never
 * dropped so the same URL can live in multiple folders or tag sets (#998).
 * `stopped`: the sign-in changed during the build; nothing more is written,
 * nothing settles.
 */
export async function adoptClip(
  deps: AdoptDeps,
  clip: ParsedClip,
  itemId: string,
  held: ({ type: string; bytes: Uint8Array } | undefined)[],
): Promise<'created' | 'none' | 'stopped'> {
  const tags = [...new Set(clip.tags.map(normalizeTag).filter(Boolean))];
  const folderId = resolveInboxFolderTarget(clip.folder, clip.newFolder, deps);
  const saveBookmark = async (): Promise<'created' | 'none' | 'stopped'> => {
    if (!deps.isCurrent()) return 'stopped';
    await createNote(clip.title, buildLinkBody(clip.url), tags, false, 'link', folderId, { id: itemId, counted: false });
    return 'created';
  };
  if (clip.mode === 'bookmark' || !clip.clip) return saveBookmark();
  const { finishClip } = await import('../clipPage');
  // Each picture is stored only while the sign-in is the one that opened the
  // clip; after a change the rest fail and the note is not written.
  const store = deps.storePicture ?? (await import('../EncryptedImage')).storePictureQuietly;
  const storePicture: StorePicture = (file, reserved) =>
    deps.isCurrent() ? store(file, reserved) : Promise.resolve({ failure: 'failed' as const });
  const { clipLabels } = await import('../clipMessages');
  type Held = { bytes: Uint8Array; contentType: string } | { failure: 'skipped' | 'failed' | 'limit' };
  let wanted = 0;
  // The per-clip limits hold whatever the extension sent.
  let bytes = 0;
  const limited = clip.pictures.map((p): Held => {
    if (p === null) return { failure: 'skipped' };
    const got = held[wanted++];
    if (!got) return { failure: 'failed' };
    bytes += got.bytes.length;
    return bytes > MAX_PICTURE_BYTES ? { failure: 'limit' } : { bytes: got.bytes, contentType: got.type };
  });
  try {
    const saved = await finishClip(
      { clip: clip.clip, source: { html: '', url: clip.url }, held: limited, pictureBytes: bytes },
      clipLabels(),
      undefined,
      storePicture,
    );
    if (!deps.isCurrent()) return 'stopped';
    const note = await createNote(saved.title || clip.title, saved.body, tags, false, 'note', folderId, { id: itemId, counted: false });
    if (deps.isCurrent()) await updateNote(note.id, { trackers: clipTrackers(clip.url) }, undefined, { edit: false });
    return 'created';
  } catch {
    // Too long for a note, or unsafe once placed: the bookmark stands in.
    return saveBookmark();
  }
}
