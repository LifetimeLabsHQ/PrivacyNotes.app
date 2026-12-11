/**
 * Safari's "Export Browsing Data to File" writes a ZIP that can hold `Bookmarks.html`,
 * `Passwords.csv`, `History.html` and more. Files are picked BY NAME: "the only file with the
 * right extension" would import a neighboring `History.html` as bookmarks.
 */

import i18n from '../i18n';
import { zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:safariArchive.${key}`, options);

/** Directories, hidden files and the junk a Mac leaves in a zip. */
function isJunk(path: string): boolean {
  if (path.startsWith('__MACOSX/') || path.includes('/__MACOSX/')) return true;
  return (path.split('/').pop() ?? '').startsWith('.');
}

/**
 * Read one named file out of the archive as text. `want` is the exact
 * basename Safari writes ('Bookmarks.html'); `ext` decides which entries
 * are candidates at all, so a sole `bookmarks.htm` still works when the
 * name does not match exactly.
 */
export async function readArchiveEntry(file: File, want: string, ext: RegExp): Promise<string> {
  const zip = await openZip(await file.arrayBuffer());
  const candidates = Object.entries(zip.files).filter(
    ([path, entry]) => !entry.dir && !isJunk(path) && ext.test(path)
  );
  if (candidates.length === 0) {
    throw new Error(msg('noEntry', { want }));
  }
  const named = candidates.find(([path]) => (path.split('/').pop() ?? '').toLowerCase() === want.toLowerCase());
  if (!named && candidates.length > 1) {
    throw new Error(msg('ambiguous', { want }));
  }
  return zipEntryText((named ?? candidates[0]!)[1]);
}
