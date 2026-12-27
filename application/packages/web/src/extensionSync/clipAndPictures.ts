import { unpackInboxPicture, type InboxNewFolder, type InboxNote, type ParsedInboxClip } from '@notes/shared/extension';
import { findNamedFolder } from '../folders';
import { createNote, normalizeTag } from '../notesRepo';
import { buildLinkBody } from '../linkBody';
import { clipTrackers } from '../clipLink';
import type { StorePicture } from '../clipPage';
import { isUuid } from '../uuid';
import { IMPORT_FOLDER_LIMIT } from '../import/folderImport';
import type { AdoptDeps, ExtensionSyncDeps } from './store';

const PICTURE_TYPES = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;
const MAX_PICTURE_BYTES = 10_000_000;

export { parseInboxClip as parseClip } from '@notes/shared/extension';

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
  clip: ParsedInboxClip,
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
  const { ClipError } = await import('../clipDownload');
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
  let saved;
  try {
    saved = await finishClip(
      { clip: clip.clip, source: { html: '', url: clip.url }, held: limited, pictureBytes: bytes },
      clipLabels(),
      undefined,
      storePicture,
    );
  } catch (err) {
    if (!(err instanceof ClipError)) throw err;
    return saveBookmark();
  }
  if (!deps.isCurrent()) return 'stopped';
  // A failed write must leave the inbox row for retry, never overwrite it with a bookmark.
  await createNote(saved.title || clip.title, saved.body, tags, false, 'note', folderId, {
    id: itemId, counted: false, trackers: clipTrackers(clip.url),
  });
  return 'created';
}
