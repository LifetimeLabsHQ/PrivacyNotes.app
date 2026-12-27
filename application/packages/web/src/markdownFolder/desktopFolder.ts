// Keep desktop file operations out of web startup and load them with the filesystem plugin.
import { issueAssetUrl } from './assetSource';
import {
  FileExistsError, decodeText, desktopName, isContainedRelPath, isMissingFile, isScannableFile,
  isSkippedDir, readDesktopBytes, requireVisiblePath, sortByPath,
  type DirectoryEntry, type OpenedDirectoryRef, type OpenedFileRef,
} from './fileAccess';

type TauriFs = typeof import('@tauri-apps/plugin-fs');

async function scanTauri(fs: TauriFs, root: string, prefix = ''): Promise<DirectoryEntry[]> {
  const found: DirectoryEntry[] = [];
  const base = prefix ? `${root}/${prefix.slice(0, -1)}` : root;
  for (const entry of await fs.readDir(base)) {
    // A proven directory, then a proven file. Anything else - a link, a
    // socket, an entry the plugin could not stat - is not descended into and
    // not listed.
    if (entry.isDirectory === true) {
      if (isSkippedDir(entry.name)) continue;
      found.push(...await scanTauri(fs, root, `${prefix}${entry.name}/`));
      continue;
    }
    if (!isScannableFile(entry)) continue;
    const relPath = `${prefix}${entry.name}`;
    found.push({ relPath, dir: prefix, ref: tauriFileRef(fs, `${root}/${relPath}`, relPath) });
  }
  return sortByPath(found);
}

/** A desktop file opened without its folder. Its fs grant excludes pictures,
 *  so a picture beside it is granted one at a time by the native check. */
export function loneTauriFileRef(fs: TauriFs, path: string): OpenedFileRef {
  return { ...tauriFileRef(fs, path, path), resolveAsset: (rel) => resolveLoneTauriAsset(path, rel) };
}

export function desktopDirectory(fs: TauriFs, path: string): OpenedDirectoryRef {
  const name = desktopName(path);
  return {
    name,
    location: path,
    scan: () => scanTauri(fs, path),
    resolveAsset: (rel) => resolveTauriAsset(fs, path, rel),
    createFile: async (rel, contents) => tauriFileRef(fs, await writeTauriFile(fs, path, rel, contents), rel),
    trashFile: (rel, _, id) => trashTauriFile(path, rel, id),
    writeAsset: async (rel, bytes) => { await writeTauriFile(fs, path, rel, bytes); },
  };
}

/** A picture of a lone desktop file. `grant_file_picture` refuses all but a
 *  picture at or under the file's folder with no link on the way, and grants
 *  the asset scope that one file; the string test here only saves the call. */
async function resolveLoneTauriAsset(file: string, relPath: string): Promise<string | null> {
  if (!isContainedRelPath(relPath)) return null;
  const { convertFileSrc, invoke } = await import('@tauri-apps/api/core');
  let granted: string | null;
  try {
    granted = await invoke<string | null>('grant_file_picture', { path: file, picture: relPath });
  } catch {
    return null;
  }
  return granted ? issueAssetUrl(convertFileSrc(granted)) : null;
}

/** Desktop resolves through the asset protocol, which needs no read into JS -
 *  the webview streams the file itself. Requires `assetProtocol` in
 *  tauri.conf.json and the `protocol-asset` crate feature; without both, the
 *  URL resolves to nothing. */
async function resolveTauriAsset(
  fs: TauriFs,
  root: string,
  relPath: string,
): Promise<string | null> {
  if (!isContainedRelPath(relPath)) return null;
  const full = `${root}/${relPath}`;
  try {
    if (!(await fs.exists(full))) return null;
    if (await crossesLink(fs, root, relPath)) return null;
  } catch {
    return null;
  }
  const { convertFileSrc } = await import('@tauri-apps/api/core');
  // One of the two places an asset address is made (the other is
  // `resolveLoneTauriAsset`); the picture renderers load no other.
  return issueAssetUrl(convertFileSrc(full));
}

// lstat skips link resolution only for the last segment, so check each one.
async function crossesLink(fs: TauriFs, root: string, relPath: string, creating = false): Promise<boolean> {
  let at = root;
  const separator = root.startsWith('/') ? '/' : /[/\\]/;
  for (const part of relPath.split(separator).filter((p) => p && p !== '.')) {
    at = `${at}/${part}`;
    try {
      if ((await fs.lstat(at)).isSymlink) return true;
    } catch (err) {
      if (creating && isMissingFile(err)) return false;
      throw err;
    }
  }
  return false;
}

// A folder scan excludes attachments. Reserve the path while a paste is
// pending, even across separate directory refs for the same desktop folder.
const creating = new Set<string>();

async function writeTauriFile(
  fs: TauriFs,
  root: string,
  relPath: string,
  payload: string | Uint8Array<ArrayBuffer>,
): Promise<string> {
  requireVisiblePath(relPath);
  const full = `${root}/${relPath}`;
  if (creating.has(full)) throw new FileExistsError(relPath);
  creating.add(full);
  try {
    if (await fs.exists(full)) throw new FileExistsError(relPath);
    if (await crossesLink(fs, root, relPath, true)) throw new Error('Invalid file path');
    const dir = full.slice(0, full.lastIndexOf('/'));
    if (dir !== root) await fs.mkdir(dir, { recursive: true });
    try {
      if (typeof payload === 'string') await fs.writeTextFile(full, payload, { createNew: true });
      else await fs.writeFile(full, payload, { createNew: true });
    } catch (err) {
      // The plugin returns localized OS messages with stable error numbers
      // for EEXIST on Unix and ERROR_FILE_EXISTS / ALREADY_EXISTS on Windows.
      if (/\(os error (17|80|183)\)$/.test(String(err)) && await fs.exists(full)) throw new FileExistsError(relPath);
      throw err;
    }
    return full;
  } finally {
    creating.delete(full);
  }
}

async function trashTauriFile(root: string, relPath: string, expected?: string): Promise<void> {
  // Moving a file into `<root>/.trash/` runs natively (markdown_trash.rs)
  // rather than through `plugin-fs`: with `requireLiteralLeadingDot` on, the
  // picked folder's `<root>/**` scope intentionally does not reach any dot-path
  // inside it (keeping `.obsidian`, `.git`, etc. out of reach), so `fs.mkdir`
  // and `fs.rename` to `.trash` are refused on Unix.
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('trash_markdown_file', expected ? { root, relPath, expected } : { root, relPath });
}

// The folder, picker and OS open share the same staging name.
const writesInFlight = new Map<string, Promise<void>>();

function replaceTauriFile(path: string, text: string): Promise<void> {
  const key = desktopIdentity(path);
  const run = (writesInFlight.get(key) ?? Promise.resolve()).then(async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('replace_markdown_file', { path, text });
  });
  const settled = run.then(() => {}, () => {});
  writesInFlight.set(key, settled);
  void settled.then(() => {
    if (writesInFlight.get(key) === settled) writesInFlight.delete(key);
  });
  return run;
}

// Windows folder rows append slash-separated names to a native path.
// A backslash can be part of a Unix filename.
function desktopIdentity(path: string) {
  const unix = path.startsWith('/');
  return unix ? path.replace(/\/{2,}/g, '/') : path.replace(/[\\/]+/g, '/');
}

export async function saveDesktopCopy(ref: OpenedFileRef, raw: string, suggestedName: string): Promise<boolean> {
  const [{ save }, fs] = await Promise.all([import('../nativeShell'), import('@tauri-apps/plugin-fs')]);
  const path = await save({ defaultPath: suggestedName });
  if (!path) return false;
  if (desktopIdentity(path) === ref.desktopPath) throw new FileExistsError(path);
  await fs.writeTextFile(path, raw, { createNew: true });
  return true;
}

function tauriFileRef(fs: TauriFs, path: string, location: string): OpenedFileRef {
  return {
    name: desktopName(path),
    desktopPath: desktopIdentity(path),
    async trashIdentity() {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const id = await invoke<string | boolean>('same_markdown_file', { path, other: path, identity: true });
        // Older shells return a boolean, or predate the comparison command.
        return id === true ? undefined : typeof id === 'string' && id ? id : null;
      } catch (err) {
        return /same_markdown_file.*(?:not found|not allowed|unknown command)/i.test(String(err)) ? undefined : null;
      }
    },
    location,
    read: async (preserveBom) => decodeText(new Uint8Array(await readDesktopBytes(path, 'text')), preserveBom),
    write: (text) => replaceTauriFile(path, text),
    stamp: async () => {
      try {
        const s = await fs.stat(path);
        // `mtime` is a Date or null depending on what the platform reports.
        // Falling back to 0 would make every stamp compare equal, silently
        // disabling the clobber guard, so an unknown mtime returns null and
        // lets the caller decide.
        const mtime = s.mtime ? s.mtime.getTime() : null;
        return mtime === null ? null : { size: s.size, mtime };
      } catch {
        return null;
      }
    },
  };
}
