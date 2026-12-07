/**
 * Cross-platform "save a Blob to disk".
 *
 * On web we use the classic hidden-anchor + `download` attribute trick. In the
 * native (Tauri) webview that trick is a silent no-op - the webview has no
 * download handler - so exports, "Save QR", and phrase backups all did nothing
 * on desktop. On native we instead open a Save As dialog and write the bytes
 * with the fs plugin.
 *
 * The web branch runs synchronously up to the anchor click, so the download
 * starts inside the user-gesture task that made the call.
 *
 * The native branch verifies what actually landed on disk before it resolves.
 * On Android `save()` is ACTION_CREATE_DOCUMENT, which creates the file the
 * moment the user taps Save, and on iOS the dialog exports an empty placeholder
 * before the app writes - so every way the following write can fail leaves a
 * real, empty or partial file behind. A caller that does not hear about the
 * failure is worse than useless here: the user walks away holding a backup
 * that will not restore. Reported as issue #193. So `saveBlob` never throws:
 * it resolves to what became of the file, and the sink check refuses any call
 * whose result is dropped.
 *
 * Spec: docs/contrib/gotchas.md (native webview has no download handler; Android
 * SAF writes need a truncate-free retry and a size check)
 */
import { detectPlatform } from './devices';
import { cleanFileName } from './fileNames';
import i18n from './i18n';
import { localDataLocks } from './localDataLock';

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
 * The folders under the home folder that the desktop app never writes into:
 * credential folders, places where a file runs on its own, and the app's own
 * data. The write deny list in capabilities/default.json refuses them whatever
 * the Save As dialog allows; this copy only lets the app say why (issue #673).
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
 * caller's own followed by what the system said. Without that reason a save
 * that failed once could not be told apart from any other (#719).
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

export async function saveBlob(blob: Blob, filename: string): Promise<SaveResult> {
  // Every caller's name, an attachment's from a note included, reaches the
  // browser's download and the native Save dialog in the same clean form.
  filename = cleanFileName(filename, 'download');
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
    const path = await saveNative(blob, filename);
    return path ? { ok: true, path } : { ok: false, reason: 'cancelled' };
  } catch (error) {
    if (error instanceof BlockedFolderError) {
      return { ok: false, reason: 'failed', error, blockedFolder: error.folder };
    }
    return { ok: false, reason: 'failed', error };
  }
}

/** The saved path, or null when the reader dismisses the dialog; throws when
 *  the bytes did not all land. */
async function saveNative(blob: Blob, filename: string): Promise<string | null> {
  // Native: the webview cannot download, so prompt for a location and write the
  // bytes ourselves. `save` returns null when the user cancels the dialog.
  const [{ save }, fs] = await Promise.all([
    import('./nativeShell'),
    import('@tauri-apps/plugin-fs'),
  ]);
  const path = await save({ defaultPath: filename });
  if (!path) return null;
  // The fs plugin would refuse the write with a scope error that names no
  // reason, so the reader hears which folder and why before anything is written.
  if (detectPlatform() === 'desktop') {
    const { homeDir } = await import('@tauri-apps/api/path');
    const folder = protectedFolder(path, await homeDir());
    if (folder) throw new BlockedFolderError(folder);
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());

  try {
    await writeAndCheck(fs, path, bytes);
  } catch (err) {
    // A failed save must not leave part of the file under its final name;
    // emptied, not removed, as in saveStreamNative.
    await fs.writeFile(path, new Uint8Array(0)).catch(() => {});
    throw err;
  }
  return path;
}

/** Writes `bytes` to the file the dialog made, and throws unless they all landed. */
async function writeAndCheck(
  fs: typeof import('@tauri-apps/plugin-fs'),
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  try {
    await fs.writeFile(path, bytes);
  } catch (err) {
    // plugin-fs opens the target in "wt" (write + truncate) mode. On Android
    // that mode reaches the DocumentsProvider behind the content:// URI, and
    // providers are free not to implement truncate - Drive-style ones reject
    // the open outright. The document the picker just created is empty by
    // definition, so appending is equivalent to writing: retry without the
    // truncate flag rather than hand back a 0-byte file. Only retry when the
    // target is confirmed still empty, so a write that died halfway can never
    // be appended to.
    if ((await fileSize(fs, path)) !== 0) throw err;
    await fs.writeFile(path, bytes, { append: true });
  }

  // Confirm the bytes are really there. `fileSize` returns null when the
  // platform cannot answer, and an unanswerable check must not fail a save
  // that probably worked - only a definite mismatch throws.
  const written = await fileSize(fs, path);
  if (written !== null && written !== bytes.length) {
    throw new Error(
      i18n.t('importExport:saveErrors.shortWrite', {
        written,
        expected: bytes.length,
      }),
    );
  }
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
 * Stream decrypted bytes directly to disk without buffering the whole file in
 * memory. Prompts for the destination first (so user gestures stay live and
 * cancelling costs zero network traffic), then runs `produce(sink)`.
 *
 * Never throws: resolves to `SaveResult` (`tools/sinks.mjs` enforces reading
 * it, matching `saveBlob`).
 */
export async function saveStreamToDisk(
  filename: string,
  produce: (sink: StreamSaveSink) => Promise<void>,
  opts: { mime?: string } = {},
): Promise<SaveResult> {
  filename = cleanFileName(filename, 'download');

  if (detectPlatform() !== 'web') {
    try {
      const path = await saveStreamNative(filename, produce);
      return path ? { ok: true, path } : { ok: false, reason: 'cancelled' };
    } catch (error) {
      if (error instanceof BlockedFolderError) {
        return { ok: false, reason: 'failed', error, blockedFolder: error.folder };
      }
      return { ok: false, reason: 'failed', error };
    }
  }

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
      const writable = await handle.createWritable();
      try {
        await produce({
          async write(chunk) {
            if (chunk.byteLength === 0) return;
            await writable.write(chunk as Uint8Array<ArrayBuffer>);
          },
        });
        await writable.close();
        return { ok: true };
      } catch (error) {
        await writable.abort().catch(() => {});
        return { ok: false, reason: 'failed', error };
      }
    }
  }

  // Web path 2: OPFS temporary file (keeps multi-GB downloads off JS heap in
  // Firefox / Safari), falling back to Blob parts if OPFS writable is absent.
  try {
    const opfs = await tryOpenOpfsTemp();
    if (opfs) {
      try {
        await produce({
          async write(chunk) {
            if (chunk.byteLength === 0) return;
            await opfs.writable.write(chunk as Uint8Array<ArrayBuffer>);
          },
        });
        await opfs.writable.close();
        // Closed: from here a sign-out removes it, even before the download
        // starts. A sign-out during the close itself still passes it by (the
        // lock is held, and an open writable may refuse the removal); the
        // timer, or the next start sweep, removes that one.
        const done = () => (handedOff.delete(opfs.name) ? opfs.cleanup() : Promise.resolve());
        handedOff.set(opfs.name, done);
        const file = await opfs.handle.getFile();
        const blob = opts.mime ? file.slice(0, file.size, opts.mime) : file;
        triggerAnchorDownload(blob, filename, () => {
          void done();
        });
        return { ok: true };
      } catch (error) {
        await opfs.writable.abort().catch(() => {});
        handedOff.delete(opfs.name);
        await opfs.cleanup();
        return { ok: false, reason: 'failed', error };
      }
    }

    const parts: BlobPart[] = [];
    await produce({
      async write(chunk) {
        if (chunk.byteLength === 0) return;
        parts.push(new Uint8Array(chunk));
      },
    });
    triggerAnchorDownload(new Blob(parts, { type: opts.mime || 'application/octet-stream' }), filename);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: 'failed', error };
  }
}

async function saveStreamNative(
  filename: string,
  produce: (sink: StreamSaveSink) => Promise<void>,
): Promise<string | null> {
  const [{ save }, fs] = await Promise.all([
    import('./nativeShell'),
    import('@tauri-apps/plugin-fs'),
  ]);
  const path = await save({ defaultPath: filename });
  if (!path) return null;
  if (detectPlatform() === 'desktop') {
    const { homeDir } = await import('@tauri-apps/api/path');
    const folder = protectedFolder(path, await homeDir());
    if (folder) throw new BlockedFolderError(folder);
  }

  let totalWritten = 0;
  let wroteFirst = false;
  // Set before the first write is tried: from then on the path may hold part of the file.
  let touched = false;

  const writeFirst = async (chunk: Uint8Array) => {
    touched = true;
    try {
      await fs.writeFile(path, chunk);
    } catch (err) {
      // Android SAF DocumentsProviders can refuse truncate mode ("wt") on a
      // newly created empty URI; retry with append only when confirmed empty.
      if ((await fileSize(fs, path)) !== 0) throw err;
      await fs.writeFile(path, chunk, { append: true });
    }
    wroteFirst = true;
    totalWritten += chunk.byteLength;
  };

  try {
    await produce({
      async write(chunk) {
        if (!wroteFirst) {
          await writeFirst(chunk);
          return;
        }
        if (chunk.byteLength === 0) return;
        await fs.writeFile(path, chunk, { append: true });
        totalWritten += chunk.byteLength;
      },
    });

    if (!wroteFirst) {
      await writeFirst(new Uint8Array(0));
    }

    const written = await fileSize(fs, path);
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

function triggerAnchorDownload(blob: Blob, filename: string, afterRevoke?: () => void): void {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => {
      URL.revokeObjectURL(url);
      afterRevoke?.();
    }, 30_000);
  }
}

/**
 * This tab's temp files written and closed (handed to the browser and
 * waiting for their 30 second timer), each with its removal. This tab holds their locks, so a sweep
 * that leaves a locked file alone (`keepRunning`) would pass them by.
 */
const handedOff = new Map<string, () => Promise<void>>();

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
  name: string;
  handle: FileSystemFileHandle;
  writable: { write(data: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void>; abort(): Promise<void> };
  cleanup: () => Promise<void>;
} | null> {
  let release = () => {};
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    const tmpName = `${OPFS_TEMP_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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
    }).createWritable();
    return {
      name: tmpName,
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
 * Remove the temp files of browser saves (`pn-dl-*`) from the origin private
 * file system: a page that ended before its 30 second timer left one behind,
 * decrypted. A wipe and a sign-out remove every one; `keepRunning` (the start
 * sweep, and the demo, which shares the origin with a real install) leaves
 * the file of a save that still runs in some tab: its lock is held, or,
 * without Web Locks, it is younger than a day. This tab's own files whose
 * download has started go at once in every case. Never throws.
 */
export async function removeDownloadTemps(opts: { keepRunning?: boolean } = {}): Promise<void> {
  try {
    await Promise.all([...handedOff.values()].map((done) => done()));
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
