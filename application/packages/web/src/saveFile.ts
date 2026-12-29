/**
 * Save a Blob to disk. Web clicks a hidden anchor in the user-gesture task; the native webview has no
 * download handler, so native writes via Save As and the fs plugin and verifies what landed: a failed write
 * leaves a real empty or partial file. So `saveBlob` never throws: it resolves to what became of the file.
 */
import { detectPlatform } from './devices';
import { cleanFileName } from './fileNames';
import i18n from './i18n';
import { isDemoMode } from './demo';
import { signedOutSince, signInStamp } from './liveSignIn';
import { onLockWipe } from './lockWipe';
import { localDataLocks } from './localDataLock';
import { BLOB_READ_CHUNK_BYTES } from './attachment/readBlob';

/**
 * What became of the file. A dismissed Save As dialog is the reader's own
 * choice, not a failure. A failed save may have left an empty or partial file
 * behind, so the caller tells the reader to check it.
 */
export type SaveResult =
  /** `path` is where the native Save As dialog put the file; the web
   *  download has no path the page can know. */
  | { ok: true; path?: string }
  | { ok: false; reason: 'cancelled' }
  /** `blockedFolder` is set when the reader picked a folder the desktop app
   *  never writes into; nothing was written. */
  | { ok: false; reason: 'failed'; error: unknown; blockedFolder?: string };

/**
 * Folders under home the desktop app never writes into: credential folders, places where a file
 * runs on its own, the app's own data. The write deny list in capabilities/default.json refuses
 * them whatever Save As allows; this copy only lets the app say why.
 * Spec: packages/desktop/src-tauri/capabilities/default.json (fs:allow-write-file deny)
 */
export const PROTECTED_FOLDERS = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.kube',
  '.docker',
  '.config/gh',
  '.local/share/keyrings',
  'Library/LaunchAgents',
  'Applications',
  'bin',
  'AppData',
  'Documents/WindowsPowerShell',
  'Documents/PowerShell',
  'Library/Application Support/app.privacynotes',
  'Library/Caches/app.privacynotes',
  'Library/Logs/app.privacynotes',
  'Library/WebKit',
  '.config/app.privacynotes',
  '.local/share/app.privacynotes',
  '.cache/app.privacynotes',
];

/** The protected folder `path` is inside, as a full path, or null. */
export function protectedFolder(path: string, home: string): string | null {
  const sep = home.includes('\\') ? '\\' : '/';
  const base = home.replace(/[\\/]+$/, '');
  const rel = path.replace(/\\/g, '/');
  const root = `${base.replace(/\\/g, '/')}/`;
  if (!rel.startsWith(root)) return null;
  const inside = rel.slice(root.length);
  const hit = PROTECTED_FOLDERS.find((folder) => inside.startsWith(`${folder}/`));
  return hit ? `${base}${sep}${hit.replaceAll('/', sep)}` : null;
}

/** The longest system reason a failed save shows: a plugin error can quote a whole path. */
const SAVE_REASON_MAX = 200;

/**
 * The sentence for a failed save: why a protected folder refused it, or the
 * caller's own followed by what the system said, so one failure can be told from another.
 */
export function saveFailureText(saved: { blockedFolder?: string; error?: unknown }, fallback: string): string {
  if (saved.blockedFolder) return i18n.t('importExport:saveErrors.protectedFolder', { folder: saved.blockedFolder });
  const reason = saveFailureReason(saved.error);
  return reason ? `${fallback} ${i18n.t('importExport:saveErrors.reason', { reason })}` : fallback;
}

/** The system's own words for a failed save, on one line, or '' when it gave none. */
function saveFailureReason(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const line = raw.replace(/\s+/g, ' ').trim();
  return line.length > SAVE_REASON_MAX ? `${line.slice(0, SAVE_REASON_MAX - 1)}\u2026` : line;
}

class BlockedFolderError extends Error {
  constructor(readonly folder: string) {
    super(saveFailureText({ blockedFolder: folder }, ''));
  }
}

// Manual backups check both the cancel button and ownership at each handoff.
export type SaveSignal = Pick<AbortSignal, 'throwIfAborted'>;

// A suggestion can come from a note. Only the picker chooses the folder.
function saveName(raw: string): string {
  const name = cleanFileName(raw, 'download').replace(/^\.{1,2}(?=[/\\])/, '').replace(/[/\\:]/g, '_');
  return name === '.' || name === '..' ? 'download' : name;
}

export async function saveBlob(blob: Blob, filename: string, signal?: SaveSignal): Promise<SaveResult> {
  // Every caller's name, an attachment's from a note included, reaches the
  // browser's download and the native Save dialog in the same clean form.
  filename = saveName(filename);
  if (detectPlatform() === 'web') {
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      // Defer revoke so the browser has time to start the download.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
    // The browser owns the download from here and reports nothing back.
    return { ok: true };
  }

  try {
    const path = await saveNative(blob, filename, signal);
    return path ? { ok: true, path } : { ok: false, reason: 'cancelled' };
  } catch (error) {
    if (error instanceof BlockedFolderError) {
      return { ok: false, reason: 'failed', error, blockedFolder: error.folder };
    }
    return { ok: false, reason: 'failed', error };
  }
}

/** The saved path, or null when the reader dismisses the dialog; throws when
 *  the bytes did not all land. Reads the blob in bounded slices so WebKit's
 *  100 MiB Blob.arrayBuffer() ceiling and single-IPC limits are never hit. */
async function saveNative(blob: Blob, filename: string, signal?: SaveSignal): Promise<string | null> {
  return saveStreamNative(filename, async (sink) => {
    const expected = blob.size;
    let written = 0;
    const incomplete = () => new Error(i18n.t('importExport:saveErrors.shortWrite', { written, expected }));
    if (expected === 0) await sink.write(new Uint8Array(0));
    for (let offset = 0; offset < expected; offset += BLOB_READ_CHUNK_BYTES) {
      signal?.throwIfAborted();
      const end = Math.min(expected, offset + BLOB_READ_CHUNK_BYTES);
      const slice = offset === 0 && end === expected ? blob : blob.slice(offset, end);
      const chunk = new Uint8Array(await slice.arrayBuffer());
      if (chunk.byteLength !== end - offset) throw incomplete();
      await sink.write(chunk);
      written += chunk.byteLength;
    }
    if (written !== expected) throw incomplete();
  }, signal);
}

/** Bytes currently on disk at `path`, or null when the size cannot be read
 *  (stat unsupported for this target, permission denied, file gone). */
async function fileSize(
  fs: typeof import('@tauri-apps/plugin-fs'),
  path: string,
): Promise<number | null> {
  try {
    return (await fs.stat(path)).size;
  } catch {
    return null;
  }
}

/** Sink passed to `saveStreamToDisk`'s producer for chunk-by-chunk writes. */
export interface StreamSaveSink {
  write(chunk: Uint8Array): Promise<void>;
}

interface FilePickerWindow extends Window {
  showSaveFilePicker?: (opts?: { suggestedName?: string }) => Promise<{
    createWritable(): Promise<{
      write(data: Uint8Array<ArrayBuffer>): Promise<void>;
      close(): Promise<void>;
      abort(): Promise<void>;
    }>;
  }>;
}

/**
 * Stream decrypted bytes directly to disk without buffering the whole file. Prompts for the
 * destination first (user gestures stay live, cancelling costs no network traffic), then runs `produce(sink)`.
 * Never throws: resolves to `SaveResult` (`tools/sinks.mjs` enforces reading it, as for `saveBlob`).
 */
export async function saveStreamToDisk(
  filename: string,
  produce: (sink: StreamSaveSink) => Promise<void>,
  opts: { mime?: string; signal?: SaveSignal } = {},
): Promise<SaveResult> {
  filename = saveName(filename);

  if (detectPlatform() !== 'web') {
    try {
      const path = await saveStreamNative(filename, produce, opts.signal);
      return path ? { ok: true, path } : { ok: false, reason: 'cancelled' };
    } catch (error) {
      if (error instanceof BlockedFolderError) {
        return { ok: false, reason: 'failed', error, blockedFolder: error.folder };
      }
      return { ok: false, reason: 'failed', error };
    }
  }

  const { signal } = downloads;
  const stamp = signInStamp();
  const cancelled = () => signal.aborted || signedOutSince(stamp);
  const checkDownload = () => {
    opts.signal?.throwIfAborted();
    if (cancelled()) throw new DOMException('Download cancelled', 'AbortError');
  };
  // Web path 1: Chromium File System Access API (true direct-to-disk stream).
  const picker = typeof window !== 'undefined' ? (window as FilePickerWindow).showSaveFilePicker : undefined;
  if (typeof picker === 'function') {
    let handle: Awaited<ReturnType<typeof picker>> | null = null;
    try {
      handle = await picker({ suggestedName: filename });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: false, reason: 'cancelled' };
      }
      // SecurityError / gesture-expired / blocked picker: fall through to OPFS/Blob.
      handle = null;
    }
    if (handle) {
      if (cancelled()) return { ok: false, reason: 'cancelled' };
      const writable = await handle.createWritable();
      const stop = () => { void writable.abort().catch(() => {}); };
      signal.addEventListener('abort', stop, { once: true });
      try {
        checkDownload();
        await produce({
          async write(chunk) {
            if (chunk.byteLength === 0) return;
            checkDownload();
            await writable.write(chunk as Uint8Array<ArrayBuffer>);
          },
        });
        checkDownload();
        await writable.close();
        return { ok: true };
      } catch (error) {
        await writable.abort().catch(() => {});
        return cancelled() ? { ok: false, reason: 'cancelled' } : { ok: false, reason: 'failed', error };
      } finally {
        signal.removeEventListener('abort', stop);
      }
    }
  }

  // Web path 2: OPFS temporary file (keeps multi-GB downloads off JS heap in
  // Firefox / Safari), falling back to Blob parts if OPFS writable is absent.
  try {
    checkDownload();
    const opening = tryOpenOpfsTemp();
    let closing: Promise<void> | undefined;
    let cleanup: Promise<void> | undefined;
    const done = () => cleanup ??= opening.then(async (temp) => {
      if (!temp) return;
      // A close in progress can still publish its file after an abort.
      try {
        if (closing) await closing;
        else await temp.writable.abort();
      } catch {
        // A writer can already be closed or in an error state.
      } finally {
        await temp.cleanup();
      }
    }).finally(() => activeDownloads.delete(done));
    activeDownloads.add(done);
    const opfs = await opening;
    if (opfs) {
      try {
        checkDownload();
        await produce({
          async write(chunk) {
            checkDownload();
            if (chunk.byteLength) await opfs.writable.write(chunk as Uint8Array<ArrayBuffer>);
          },
        });
        checkDownload();
        closing = opfs.writable.close();
        await closing;
        checkDownload();
        const file = await opfs.handle.getFile();
        checkDownload();
        const blob = opts.mime ? file.slice(0, file.size, opts.mime) : file;
        triggerAnchorDownload(blob, filename, done);
        return { ok: true };
      } catch (error) {
        await done();
        return cancelled() ? { ok: false, reason: 'cancelled' } : { ok: false, reason: 'failed', error };
      }
    }
    activeDownloads.delete(done);
    checkDownload();
    const parts: BlobPart[] = [];
    await produce({
      async write(chunk) {
        if (chunk.byteLength === 0) return;
        checkDownload();
        parts.push(new Uint8Array(chunk));
      },
    });
    checkDownload();
    triggerAnchorDownload(new Blob(parts, { type: opts.mime || 'application/octet-stream' }), filename);
    return { ok: true };
  } catch (error) {
    return cancelled() ? { ok: false, reason: 'cancelled' } : { ok: false, reason: 'failed', error };
  }
}

async function saveStreamNative(
  filename: string,
  produce: (sink: StreamSaveSink) => Promise<void>,
  signal?: SaveSignal,
): Promise<string | null> {
  const [{ save }, fs] = await Promise.all([
    import('./nativeShell'),
    import('@tauri-apps/plugin-fs'),
  ]);
  signal?.throwIfAborted();
  const path = await save({ defaultPath: filename });
  if (!path) return null;
  signal?.throwIfAborted();
  if (detectPlatform() === 'desktop') {
    const { homeDir } = await import('@tauri-apps/api/path');
    const folder = protectedFolder(path, await homeDir());
    if (folder) throw new BlockedFolderError(folder);
    // Only Rust owns the private sibling. Until the producer finishes and
    // the length matches, the selected file must stay intact.
    const { invoke } = await import('@tauri-apps/api/core');
    const id = await invoke<number>('save_export', { path });
    let bytes = 0;
    try {
      await produce({
        async write(chunk) {
          signal?.throwIfAborted();
          if (!chunk.byteLength) return;
          for (let at = 0; at < chunk.byteLength; at += BLOB_READ_CHUNK_BYTES) {
            signal?.throwIfAborted();
            const piece = at === 0 && chunk.byteLength <= BLOB_READ_CHUNK_BYTES
              ? chunk
              : chunk.subarray(at, Math.min(chunk.byteLength, at + BLOB_READ_CHUNK_BYTES));
            await invoke('save_export', piece, { headers: { 'x-export-id': String(id) } });
            bytes += piece.byteLength;
          }
        },
      });
      signal?.throwIfAborted();
      await invoke('save_export', { id, bytes });
      return path;
    } catch (err) {
      await invoke('save_export', { id }).catch(() => {});
      throw err;
    }
  }

  let totalWritten = 0;
  let wroteFirst = false;
  // Set before the first write is tried: from then on the path may hold part of the file.
  let touched = false;

  const writeFirst = async (chunk: Uint8Array) => {
    signal?.throwIfAborted();
    touched = true;
    try {
      await fs.writeFile(path, chunk);
    } catch (err) {
      // Android SAF DocumentsProviders can refuse truncate mode ("wt") on a
      // newly created empty URI; retry with append only when confirmed empty.
      if ((await fileSize(fs, path)) !== 0) throw err;
      signal?.throwIfAborted();
      await fs.writeFile(path, chunk, { append: true });
    }
    wroteFirst = true;
    totalWritten += chunk.byteLength;
  };

  try {
    await produce({
      async write(chunk) {
        if (!wroteFirst && chunk.byteLength === 0) {
          await writeFirst(chunk);
          return;
        }
        if (chunk.byteLength === 0) return;
        for (let at = 0; at < chunk.byteLength; at += BLOB_READ_CHUNK_BYTES) {
          const piece = at === 0 && chunk.byteLength <= BLOB_READ_CHUNK_BYTES
            ? chunk
            : chunk.subarray(at, Math.min(chunk.byteLength, at + BLOB_READ_CHUNK_BYTES));
          if (!wroteFirst) {
            await writeFirst(piece);
            continue;
          }
          signal?.throwIfAborted();
          await fs.writeFile(path, piece, { append: true });
          totalWritten += piece.byteLength;
        }
      },
    });

    if (!wroteFirst) {
      await writeFirst(new Uint8Array(0));
    }

    const written = await fileSize(fs, path);
    signal?.throwIfAborted();
    if (written !== null && written !== totalWritten) {
      throw new Error(
        i18n.t('importExport:saveErrors.shortWrite', {
          written,
          expected: totalWritten,
        }),
      );
    }
  } catch (err) {
    // A failed or cancelled save must not leave part of the file (decrypted
    // bytes, a cut backup zip) under its final name; the web paths abort the
    // same way. Removing is not granted (capabilities/default.json) and cannot
    // reach an Android content URI, so the file is emptied. A provider that
    // refuses truncate keeps what it has, so the caller's warning stays true.
    if (touched) await fs.writeFile(path, new Uint8Array(0)).catch(() => {});
    throw err;
  }
  return path;
}

let downloads = new AbortController();
const activeDownloads = new Set<() => Promise<void>>();
const handedOff = new Set<() => Promise<void>>();

function triggerAnchorDownload(blob: Blob, filename: string, cleanup?: () => Promise<void>): void {
  const url = URL.createObjectURL(blob);
  const release = async () => {
    if (!handedOff.delete(release)) return;
    clearTimeout(timer);
    URL.revokeObjectURL(url);
    await cleanup?.();
  };
  const timer = setTimeout(() => void release(), 30_000);
  handedOff.add(release);
  const a = document.createElement('a');
  try {
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
  } catch (error) {
    void release();
    throw error;
  } finally {
    a.remove();
  }
}

export function cancelDownloads(): Promise<void> {
  return removeDownloadTemps({ keepRunning: isDemoMode(), cancelHere: true });
}

// A tab lock must leave downloads in other signed-in tabs running.
onLockWipe(() => { void removeDownloadTemps({ keepRunning: true, cancelHere: true }); });

/** Name prefix of the temp file a browser save writes through (`tryOpenOpfsTemp`). */
const OPFS_TEMP_PREFIX = 'pn-dl-';
/** Without Web Locks, a temp file older than this belongs to no running save. */
const OPFS_TEMP_STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Hold the Web Lock named after a temp file until the returned release runs
 * (or the page ends), so a start sweep in another tab leaves the file of a
 * save that still runs alone. Resolves once held; without Web Locks at once.
 */
async function holdTempLock(name: string): Promise<() => void> {
  const locks = localDataLocks();
  if (!locks) return () => {};
  let release = () => {};
  await new Promise<void>((held) => {
    locks
      .request(name, () => {
        held();
        return new Promise<void>((done) => { release = done; });
      })
      .catch(() => held());
  });
  return () => release();
}

async function tryOpenOpfsTemp(): Promise<{
  handle: FileSystemFileHandle;
  writable: { write(data: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void>; abort(): Promise<void> };
  cleanup: () => Promise<void>;
} | null> {
  let release = () => {};
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    const tmpName = `${OPFS_TEMP_PREFIX}${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    // The lock comes before the file: a sweep never sees this file unheld.
    release = await holdTempLock(tmpName);
    const handle = await root.getFileHandle(tmpName, { create: true });
    if (typeof (handle as { createWritable?: unknown }).createWritable !== 'function') {
      await root.removeEntry(tmpName).catch(() => {});
      release();
      return null;
    }
    const writable = await (handle as unknown as {
      createWritable(): Promise<{ write(data: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
    }).createWritable().catch(async (error) => {
      await root.removeEntry(tmpName).catch(() => {});
      throw error;
    });
    return {
      handle,
      writable,
      cleanup: async () => {
        await root.removeEntry(tmpName).catch(() => {});
        release();
      },
    };
  } catch {
    release();
    return null;
  }
}

/**
 * Remove the temp files of browser saves (`pn-dl-*`) from the origin private file system: a page
 * that ended before its 30 second timer left one, decrypted. A wipe and a sign-out remove every one;
 * `keepRunning` (start sweep, tab lock, demo) keeps a save still running in some tab (lock held, or younger than a
 * day without Web Locks). This tab's started downloads always go. Never throws.
 */
export async function removeDownloadTemps(opts: { keepRunning?: boolean; cancelHere?: boolean } = {}): Promise<void> {
  try {
    const pending = [...handedOff];
    if (!opts.keepRunning || opts.cancelHere) {
      downloads.abort();
      downloads = new AbortController();
      pending.push(...activeDownloads);
    }
    await Promise.all(pending.map((done) => done()));
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return;
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (name.startsWith(OPFS_TEMP_PREFIX)) names.push(name);
    }
    const locks = opts.keepRunning ? localDataLocks() : null;
    for (const name of names) {
      const remove = () => root.removeEntry(name).catch(() => {});
      if (!opts.keepRunning) {
        await remove();
      } else if (locks) {
        await locks
          .request(name, { ifAvailable: true }, async (lock) => {
            if (lock) await remove();
          })
          .catch(() => {});
      } else {
        const born = Number(name.slice(OPFS_TEMP_PREFIX.length).split('-')[0]);
        if (!(Date.now() - born < OPFS_TEMP_STALE_MS)) await remove();
      }
    }
  } catch {
    /* no private file system here */
  }
}
