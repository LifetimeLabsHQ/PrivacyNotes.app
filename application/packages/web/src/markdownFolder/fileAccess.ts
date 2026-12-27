/**
 * One way to reach files on disk, over two very different platform APIs.
 *
 * The browser has the File System Access API, which hands back opaque handles
 * and no paths at all. The desktop app has Tauri's fs plugin, which has paths
 * and no handles. Neither can be expressed in the other's terms, so the rest of
 * the feature talks to `OpenedFileRef` / `OpenedDirectoryRef` and never learns
 * which one it got.
 *
 * A one-shot `<input type="file">` is deliberately NOT one of the backends. It
 * yields a `File` snapshot with no way to write back, which is fine for reading
 * and a dead end the moment editing exists - and a read-only path that cannot
 * grow into the real one is a second implementation to keep working.
 *
 */
import type { TFunction } from 'i18next';
import { sameBytes } from '../blobUploadRecovery';
import { detectPlatform } from '../devices';
import { formatBytes } from '../formatBytes';
import { SUPPORTED_EXTENSIONS, isSupportedFile } from './adapter';
import { currentDrafts } from './fileExit';
import { canRememberFolder, type StoredFolder } from './folderMemory';

export { stampsMatch } from './adapter';

/** Cheap change detection. Equal-size edits within a timestamp tick can pass. */
export interface FileStamp {
  size: number;
  mtime: number;
}

export interface OpenedFileRef {
  /** Filename including extension. */
  name: string;
  /** Shown to the user. A full path on desktop, a relative one inside a chosen
   *  folder, or just the name on the web, where the API withholds the location. */
  location: string;
  /** A folder row and an OS open use different display locations. */
  desktopPath?: string;
  trashIdentity?(): Promise<string | null | undefined>;
  browserHandle?: FileSystemFileHandle;
  snapshot?(preserveBom?: boolean): Promise<{ raw: string; stamp: FileStamp }>;
  read(preserveBom?: boolean): Promise<string>;
  write(text: string): Promise<void>;
  /** Current on-disk fingerprint, or null when the platform cannot answer.
   *  A null must never be treated as "unchanged" - see `stampsMatch`. */
  stamp(): Promise<FileStamp | null>;
  /** A file opened on its own in the desktop app (a double-click, the file
   *  picker): a displayable URL for a picture it names beside it or below
   *  it, which `grant_file_picture` checks and grants natively
   *  (src-tauri/src/file_pictures.rs). Absent on a file of an opened folder,
   *  whose pictures the folder resolves, and on the web. */
  resolveAsset?(relPath: string): Promise<string | null>;
}

export interface DirectoryEntry {
  /** Path relative to the chosen root, e.g. `projects/2026/api.md`. Unique
   *  within a scan, which is why it doubles as the list's React key. */
  relPath: string;
  /** Everything before the filename, `''` at the root. Shown as the row's chip
   *  because filenames collide constantly across a real vault - `daily/` and
   *  `refs/` both holding a `2026-08-13.md` is the normal case, not an edge one. */
  dir: string;
  ref: OpenedFileRef;
}

// A linked file and a list click compete for the same editor.
const requests = new WeakMap<OpenedDirectoryRef, object>();

export function beginFolderRead(dir?: OpenedDirectoryRef) {
  const token = {};
  if (dir) requests.set(dir, token);
  return () => !dir || requests.get(dir) === token;
}

export interface OpenedDirectoryRef {
  name: string;
  location: string;
  /** What to persist so this folder reopens after a reload. Only a freshly
   *  PICKED folder carries it: one rebuilt from memory is already remembered,
   *  and rewriting it on every restore would be a pointless IndexedDB write. */
  remember?: StoredFolder;
  /** Every supported file at any depth, alphabetically by path. */
  scan(): Promise<DirectoryEntry[]>;
  /** Create a new note file at `relPath` and hand back a ref to it. Rejects
   *  with `FileExistsError` rather than overwriting: the caller picks a free
   *  name first, and picks another one if the name was taken after all. */
  createFile(relPath: string, contents: string): Promise<OpenedFileRef>;
  /** Move a file into `.trash/` inside the folder. Never an unlink - a delete
   *  the user regrets has to be recoverable in their own file manager, which is
   *  what every editor in this space does and what our spec commits to. */
  trashFile(relPath: string, expected?: FileSystemFileHandle, desktopId?: string): Promise<void>;
  /** Create an asset at `relPath`, rejecting a collision with `FileExistsError`. */
  writeAsset(relPath: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  /**
   * A displayable URL for a non-note file inside this folder, by path from the
   * root. Null when it is not there.
   *
   * Separate from `scan`, which only ever yields notes: images are referenced
   * BY notes rather than listed alongside them, so they are fetched on demand
   * and only when something points at one.
   */
  resolveAsset(relPath: string): Promise<string | null>;
}

// Only a confirmed collision is safe to retry under another name.
export class FileExistsError extends Error {
  constructor(relPath: string) {
    super(`file_exists: ${relPath}`);
    this.name = 'FileExistsError';
  }
}

// Names from a scan are a shortcut only. The filesystem has the final say,
// including when another writer wins between the scan and the create.
export async function createNumbered<T>(
  path: string,
  separator: ' ' | '-',
  create: (candidate: string) => Promise<T>,
  taken?: ReadonlySet<string>,
): Promise<T> {
  const dot = path.lastIndexOf('.');
  const split = dot > path.lastIndexOf('/') + 1 ? dot : path.length;
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? path : `${path.slice(0, split)}${separator}${i}${path.slice(split)}`;
    if (taken?.has(candidate)) continue;
    try {
      return await create(candidate);
    } catch (err) {
      if (!(err instanceof FileExistsError)) throw err;
    }
  }
}

/**
 * Directories a scan never descends into.
 *
 * Anything dot-prefixed covers `.git`, `.obsidian`, `.trash` and whatever else
 * a tool has parked there. This is a read AND a write boundary: `.obsidian`
 * holds another app's configuration, and the spec is explicit that we never
 * write into it. Not descending is how that stays true by construction rather
 * than by remembering.
 */
export function isSkippedDir(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules';
}

/** Hidden files are somebody's dotfile, not a note. */
function isSkippedFile(name: string): boolean {
  return name.startsWith('.') || !isSupportedFile(name);
}

/**
 * Whether a scan may take what `readDir` reported, on the desktop backend.
 *
 * A real file only, proven, and the wording is the point. `isSymlink !== true`
 * would read the same and let two things through: an entry the plugin could
 * not stat, which arrives with all three flags false, and any future shape
 * that does not carry the field. The plugin derives all three from one
 * `file_type()` call that does NOT traverse a link, so a symlink reports
 * `isFile: false` and an unreadable entry reports false for everything
 * (tauri-plugin-fs-2.5.2/src/commands.rs:486-501). Asking for a proven file
 * refuses both.
 *
 * What this keeps out: a link named `notes.md` pointing anywhere the static
 * grant reaches. The containment test further down guards the STRING a note
 * supplies, refusing `..` and absolute paths; a link needs neither, and Tauri
 * resolves it before checking its scope. So the escape is in what the folder
 * contains, not in what a note asks for, and it is refused where the folder
 * is read - the same shape `isSkippedDir` uses, and for the same reason: to
 * be true by construction rather than by remembering.
 *
 */
export function isScannableFile(entry: {
  name: string;
  isFile?: boolean;
  isDirectory?: boolean;
  isSymlink?: boolean;
}): boolean {
  return entry.isFile === true && !isSkippedFile(entry.name);
}

/* ── Single file ──────────────────────────────────────────────────── */

/**
 * Ask the user for a file and return a handle we can read and write.
 *
 * Resolves null when the user cancels, which is not an error and must not be
 * reported as one.
 */
export async function pickFile(): Promise<OpenedFileRef | null> {
  if (detectPlatform() === 'desktop') {
    const [{ open }, fs, { loneTauriFileRef }] = await Promise.all([
      import('../nativeShell'),
      import('@tauri-apps/plugin-fs'),
      import('./desktopFolder'),
    ]);
    const picked = await open({
      directory: false,
      filters: [{ name: 'Markdown', extensions: SUPPORTED_EXTENSIONS }],
    });
    return typeof picked === 'string' ? loneTauriFileRef(fs, picked) : null;
  }

  const picker = (window as unknown as {
    showOpenFilePicker?: (opts: unknown) => Promise<FileSystemFileHandle[]>;
  }).showOpenFilePicker;
  if (!picker) return null;

  try {
    const [handle] = await picker({
      multiple: false,
      types: [{ description: 'Markdown', accept: { 'text/markdown': SUPPORTED_EXTENSIONS.map((e) => `.${e}`) } }],
    });
    // The API gives no path by design, and inventing one would be a lie in the
    // UI. The name is what the user picked and what they will recognise.
    if (!handle) return null;
    for (const draft of currentDrafts()) {
      const prior = draft.file.ref;
      if (!draft.busy || !prior.browserHandle) continue;
      try {
        if (await handle.isSameEntry(prior.browserHandle)) return prior;
      } catch { /* A name alone cannot identify a browser file. */ }
    }
    return handleFileRef(handle, handle.name);
  } catch {
    // The picker throws AbortError when the user cancels. Every other failure
    // here (a blocked permission, a detached user gesture) is equally "no file
    // was chosen" from the caller's point of view.
    return null;
  }
}

/**
 * A ref for a path the OS handed us, rather than one the user picked in-app.
 *
 * Desktop only: this exists for the file-association path, where the double
 * click happened in Finder or Explorer and there was never a picker. The web
 * has no equivalent and never will - a page cannot be handed a path.
 */
export async function openPath(path: string): Promise<OpenedFileRef | null> {
  if (detectPlatform() !== 'desktop') return null;
  const [fs, { loneTauriFileRef }] = await Promise.all([import('@tauri-apps/plugin-fs'), import('./desktopFolder')]);
  return loneTauriFileRef(fs, path);
}

/* ── Folder ───────────────────────────────────────────────────────── */

/** Rebuild a directory ref from a remembered desktop path - no picker, because
 *  the user already chose it and the saved fs scope holds it. When the scope
 *  does not, its scan is refused (`isScopeRefusal`). */
export async function directoryFromPath(path: string): Promise<OpenedDirectoryRef> {
  const [fs, { desktopDirectory }] = await Promise.all([import('@tauri-apps/plugin-fs'), import('./desktopFolder')]);
  return desktopDirectory(fs, path);
}

/** Rebuild a directory ref from a remembered browser handle. The caller is
 *  responsible for having confirmed permission first - see `folderMemory`. */
export function directoryFromHandle(dir: FileSystemDirectoryHandle): OpenedDirectoryRef {
  return {
    name: dir.name,
    location: dir.name,
    scan: () => scanHandles(dir, ''),
    resolveAsset: (rel) => resolveHandleAsset(dir, rel),
    createFile: (rel, contents) => withFolderLock(() => createHandleFile(dir, rel, contents)),
    trashFile: (rel, expected) => withFolderLock(() => trashHandleFile(dir, rel, expected)),
    writeAsset: (rel, bytes) => withFolderLock(async () => { await writeHandleFile(dir, rel, bytes); }),
  };
}

/**
 * Ask the user for a folder. Null on cancel, same contract as `pickFile`.
 *
 * Built by the two factories above rather than by a third and fourth object
 * literal: a freshly picked folder differs from a restored one in exactly one
 * field, `remember`, and a ref assembled twice is a ref where the picked path
 * and the restored path quietly stop behaving alike.
 */
export async function pickDirectory(defaultPath?: string): Promise<OpenedDirectoryRef | null> {
  if (detectPlatform() === 'desktop') {
    const { open } = await import('../nativeShell');
    // `recursive` is what the picker passes to `allow_directory`, and it is the
    // difference between granting `<picked>/*` and `<picked>/**`. Without it a
    // vault scans its top level and then fails on every subfolder, because the
    // static capability grants carry no allow at all.
    const remember = canRememberFolder();
    const picked = await open({ directory: true, recursive: true, defaultPath, ...(!remember && { sessionOnly: true }) });
    if (typeof picked !== 'string') return null;
    const ref = await directoryFromPath(picked);
    return remember ? { ...ref, remember: { kind: 'path', path: picked } } : ref;
  }

  const picker = (window as unknown as {
    showDirectoryPicker?: (opts?: unknown) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  if (!picker) return null;

  try {
    // `readwrite` up front: asking again at the first save would put a
    // permission prompt in the middle of someone typing.
    const dir = await picker({ mode: 'readwrite' });
    return { ...directoryFromHandle(dir), remember: { kind: 'handle', handle: dir } };
  } catch {
    return null;
  }
}

async function scanHandles(
  dir: FileSystemDirectoryHandle,
  prefix: string,
): Promise<DirectoryEntry[]> {
  const found: DirectoryEntry[] = [];
  // `entries()` is an async iterator; the cast keeps this compiling against
  // lib.dom versions that predate its typing.
  const iterable = dir as unknown as AsyncIterable<[string, FileSystemHandle]>;
  for await (const [name, handle] of iterable) {
    if (handle.kind === 'directory') {
      if (isSkippedDir(name)) continue;
      found.push(...await scanHandles(handle as FileSystemDirectoryHandle, `${prefix}${name}/`));
      continue;
    }
    if (isSkippedFile(name)) continue;
    const relPath = `${prefix}${name}`;
    found.push({ relPath, dir: prefix, ref: handleFileRef(handle as FileSystemFileHandle, relPath) });
  }
  return sortByPath(found);
}

/**
 * Alphabetical by path.
 *
 * Deliberately NOT the by-modified default the rest of the app uses. Sorting by
 * mtime means a `stat` per file during the scan - one syscall each on desktop,
 * a whole `getFile()` per handle on the web - which is the difference between a
 * folder opening instantly and a folder crawling. Ordering by recency belongs
 * with a lazily-populated mtime, not with a scan that blocks the first paint.
 */
export function sortByPath(entries: DirectoryEntry[]): DirectoryEntry[] {
  return entries.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

/**
 * True when a note-supplied relative path stays inside the opened folder.
 *
 * Rejects any segment equal to `..`, and any absolute or root-relative path.
 * The path comes from note text (an `![alt](path)` image reference), so a
 * shared vault or a single .md file a user was sent could otherwise address a
 * file anywhere on disk by walking up out of the folder. The web backend gets
 * this for free, because the File System Access API rejects `..` in
 * `getDirectoryHandle`; the Tauri backend joins a raw string, and the asset
 * scope reaches every folder the person opened, so this check keeps a
 * picture inside the one the note belongs to.
 */
export function isContainedRelPath(relPath: string): boolean {
  if (relPath === '') return false;
  // Absolute (`/x`, `C:\x`) or protocol-relative is not a contained path.
  if (/^([a-zA-Z]:)?[/\\]/.test(relPath)) return false;
  return relPath
    .split(/[/\\]/)
    .every((seg) => seg !== '..');
}

async function resolveHandleAsset(
  root: FileSystemDirectoryHandle,
  relPath: string,
): Promise<string | null> {
  if (!isContainedRelPath(relPath)) return null;
  const parts = relPath.split('/').filter((p) => p && p !== '.');
  const name = parts.pop();
  if (!name) return null;
  try {
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    const file = await (await dir.getFileHandle(name)).getFile();
    return URL.createObjectURL(file);
  } catch {
    return null;
  }
}

/** Where a deleted file goes. Matches what Obsidian does, so a vault shared
 *  between the two apps has one recycle bin rather than two. */
const TRASH_DIR = '.trash';

/** Walk to a directory, creating each missing segment. */
async function ensureDir(root: FileSystemDirectoryHandle, parts: string[]): Promise<FileSystemDirectoryHandle> {
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
  return dir;
}

// Browser handles have no path or exclusive create. Use one origin-wide lock
// even when different tabs got different handles for the same directory.
let pendingChange = Promise.resolve();
function withFolderLock<T>(change: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('privacynotes-markdown-folder', change);
  }
  const run = pendingChange.then(change);
  pendingChange = run.then(() => {}, () => {});
  return run;
}

async function requireMissing(dir: FileSystemDirectoryHandle, name: string): Promise<void> {
  try {
    await dir.getFileHandle(name);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') return;
    throw err;
  }
  throw new FileExistsError(name);
}

// A browser create also opens existing files. Check again after grabbing the
// writer, and never open a writer at all for an empty new note.
async function createHandleEntry(
  dir: FileSystemDirectoryHandle,
  name: string,
  payload: string | Uint8Array<ArrayBuffer>,
): Promise<FileSystemFileHandle> {
  await requireMissing(dir, name);
  const handle = await dir.getFileHandle(name, { create: true });
  await writeEmptyEntry(handle, payload);
  return handle;
}

async function writeEmptyEntry(handle: FileSystemFileHandle, payload: string | Uint8Array<ArrayBuffer>) {
  const name = handle.name;
  if ((await handle.getFile()).size !== 0) throw new FileExistsError(name);
  if (payload.length === 0) return;
  const options = { keepExistingData: false, mode: 'exclusive' };
  const writer = await handle.createWritable(options);
  try {
    await writer.write(payload);
    if ((await handle.getFile()).size !== 0) throw new FileExistsError(name);
    await writer.close();
  } catch (err) {
    await writer.abort().catch(() => {});
    throw err;
  }
}

// A download does not tell us whether the copy was saved. Only a completed
// write to a separate destination can release a conflicting draft.
export async function saveMarkdownCopy(ref: OpenedFileRef, raw: string): Promise<boolean> {
  const suggestedName = ref.name.replace(/(\.[^.]+)$/, ' 2$1');
  if (detectPlatform() === 'desktop') {
    const { saveDesktopCopy } = await import('./desktopFolder');
    return saveDesktopCopy(ref, raw, suggestedName);
  }
  const picker = (window as unknown as {
    showSaveFilePicker(opts: { suggestedName: string }): Promise<FileSystemFileHandle>;
  }).showSaveFilePicker;
  let copy: FileSystemFileHandle;
  try {
    copy = await picker.call(window, { suggestedName });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return false;
    throw err;
  }
  if (!ref.browserHandle || await copy.isSameEntry(ref.browserHandle)) throw new FileExistsError(copy.name);
  await writeEmptyEntry(copy, raw);
  return true;
}

export function requireVisiblePath(path: string) {
  if (!isContainedRelPath(path) || path.split(/[/\\]/).some((part) => !part || part.startsWith('.'))) {
    throw new Error('Invalid file path');
  }
}

async function writeHandleFile(
  root: FileSystemDirectoryHandle,
  relPath: string,
  payload: string | Uint8Array<ArrayBuffer>,
): Promise<FileSystemFileHandle> {
  requireVisiblePath(relPath);
  const parts = relPath.split('/').filter(Boolean);
  const name = parts.pop()!;
  const dir = await ensureDir(root, parts);
  return createHandleEntry(dir, name, payload);
}

async function createHandleFile(
  root: FileSystemDirectoryHandle,
  relPath: string,
  contents: string,
): Promise<OpenedFileRef> {
  return handleFileRef(await writeHandleFile(root, relPath, contents), relPath);
}

async function trashHandleFile(root: FileSystemDirectoryHandle, relPath: string, expected?: FileSystemFileHandle): Promise<void> {
  const parts = relPath.split('/').filter(Boolean);
  const name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  const source = await dir.getFileHandle(name) as FileSystemFileHandle & {
    move?(to: FileSystemDirectoryHandle, name: string): Promise<void>;
  };
  if (expected && !(await expected.isSameEntry(source))) throw new Error('file_changed');
  const trash = await ensureDir(root, [TRASH_DIR]);
  let canMove = typeof source.move === 'function';
  await createNumbered(name, ' ', async (candidate) => {
    await requireMissing(trash, candidate);
    if (canMove) {
      try {
        await source.move!(trash, candidate);
        return;
      } catch (err) {
        // Some browsers only implement move for origin-private storage.
        if (!(err instanceof DOMException && err.name === 'NotSupportedError')) throw err;
        canMove = false;
      }
    }
    const original = new Uint8Array(await (await source.getFile()).arrayBuffer());
    await createHandleEntry(trash, candidate, original);
    // Reopen by name so an intervening replacement is visible even if the
    // original handle still points at the detached file.
    for (const [parent, leaf] of [[trash, candidate], [dir, name]] as const) {
      const file = await (await parent.getFileHandle(leaf)).getFile();
      if (file.size !== original.length || !sameBytes(original, new Uint8Array(await file.arrayBuffer()))) {
        throw new Error('file_changed');
      }
    }
    if (expected && !(await expected.isSameEntry(await dir.getFileHandle(name)))) throw new Error('file_changed');
    await dir.removeEntry(name);
  });
}

/* ── Backends ─────────────────────────────────────────────────────── */

/** The largest file the pane opens. One 50 MB `.md`, from a folder or a
 *  double-click, froze the desktop app and then took the webview down (external
 *  report, 2026-10-24, bug report 34); a note nobody writes by hand is
 *  past this, and it still opens in any other editor. */
const TEXT_READ_MAX_BYTES = 8 * 1024 * 1024;

/**
 * A file's bytes as text, or a throw when they are not UTF-8. The lossy
 * decode read a PNG, a zip or a UTF-16 note named `.md` as mojibake, filled
 * the tag rail with junk from it, and the first save wrote the U+FFFD text
 * over the original bytes (bug report 35). A file that throws here stays
 * listed and cannot be opened, so it is never written.
 */
export function decodeText(bytes: Uint8Array, preserveBom = false): string {
  if (bytes.byteLength > TEXT_READ_MAX_BYTES) throw new FileOpenError('tooLarge');
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBom }).decode(bytes);
  } catch {
    throw new FileOpenError('notText');
  }
}

/** The fs plugin's own scope refusal ("forbidden path: ..."), which a new
 *  pick of the same folder cures. An OS refusal (os error 1 or 13) is not
 *  one: no pick changes it. */
export function isScopeRefusal(err: unknown): boolean {
  return /forbidden path/i.test(err instanceof Error ? err.message : String(err ?? ''));
}

/** A refusal of our own, so the message can say which one. */
class FileOpenError extends Error {
  constructor(readonly reason: 'tooLarge' | 'notText' | 'backupTooLarge', readonly limit = TEXT_READ_MAX_BYTES) {
    super(reason);
  }
}

export function isMissingFile(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return (err instanceof DOMException && err.name === 'NotFoundError') || /os error (2|3)\b|no such file/i.test(message);
}

/**
 * Why a file did not open, in words the reader can act on. The bare "Couldn't
 * open that file." left them guessing between a moved file, a file that is too
 * big and a place the app may not read. The native side rejects with a string
 * and the browser with a DOMException, so both shapes are read here.
 */
export function openFailedText(t: TFunction, err: unknown): string {
  if (err instanceof FileOpenError) {
    if (err.reason === 'backupTooLarge') return t('shell:markdown.openFailedBackupTooLarge', { limit: formatBytes(err.limit) });
    return err.reason === 'tooLarge'
      ? t('shell:markdown.openFailedTooLarge', { limit: formatBytes(err.limit) })
      : t('shell:markdown.openFailedNotText');
  }
  const name = err instanceof DOMException ? err.name : '';
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (isMissingFile(err)) {
    return t('shell:markdown.openFailedMissing');
  }
  if (
    name === 'NotAllowedError' || name === 'SecurityError' ||
    /forbidden path|not allowed|os error (1|13)\b|permission denied|operation not permitted/i.test(message)
  ) {
    return t('shell:markdown.openFailedDenied');
  }
  return t('shell:markdown.openFailed');
}

function handleFileRef(handle: FileSystemFileHandle, location: string): OpenedFileRef {
  async function snapshot(preserveBom?: boolean) {
    const file = await handle.getFile();
    if (file.size > TEXT_READ_MAX_BYTES) throw new FileOpenError('tooLarge');
    const raw = decodeText(new Uint8Array(await file.arrayBuffer()), preserveBom);
    return { raw, stamp: { size: file.size, mtime: file.lastModified } };
  }
  return {
    name: handle.name,
    location,
    browserHandle: handle,
    snapshot,
    read: async (preserveBom) => (await snapshot(preserveBom)).raw,
    write: async (text) => {
      // `createWritable` writes to a swap file and swaps it in on close, so a
      // crash mid-write leaves the original intact rather than truncated.
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
    },
    stamp: async () => {
      try {
        const f = await handle.getFile();
        return { size: f.size, mtime: f.lastModified };
      } catch {
        return null;
      }
    },
  };
}

export function desktopName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

// One native read checks the opened handle and caps the bytes even if
// the file grows or reports a false size between stat and read.
export async function readDesktopBytes(path: string, kind: 'text' | number): Promise<ArrayBuffer> {
  const max = kind === 'text' ? TEXT_READ_MAX_BYTES : kind;
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<ArrayBuffer>('read_opened_file', { path, max });
  } catch (err) {
    if (err === 'tooLarge' && /\.pnbackupz?$/i.test(path)) throw new FileOpenError('backupTooLarge', max);
    if (err === 'tooLarge' || (err === 'notText' && kind === 'text')) throw new FileOpenError(err, max);
    throw err;
  }
}

/**
 * Whether a file's `location` is a real filesystem path.
 *
 * Only the desktop app has one. The File System Access API withholds it by
 * design - the browser hands back an opaque handle and no way to learn where it
 * came from - so a path-based action (today just Copy path) is desktop-only, and
 * offering it on the web would be a menu row that cannot work.
 *
 * No `revealInFolder` or `openWithDefaultApp` helper belongs here, deliberately;
 * `rowMenu` in MarkdownListPane.tsx records the reason for each. Either one would
 * need its own capability grant to work: `opener:default` does not carry
 * `reveal-item-in-dir`, and a helper missing its grant fails silently at runtime
 * with a clean `cargo check`.
 */
export function hasRealPath(): boolean {
  return detectPlatform() === 'desktop';
}
