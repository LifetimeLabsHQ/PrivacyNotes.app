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
 * basename Safari writes ('Bookmarks.html'); a recognized alias can also
 * match before the single-file fallback. `ext` limits the candidates.
 */
export async function readArchiveEntry(file: File, want: string, ext: RegExp, options?: { alternateName?: string; exclude?: RegExp; onFallback?: () => void }): Promise<string> {
  const zip = await openZip(file);
  const candidates = Object.entries(zip.files).filter(
    ([path, entry]) => !entry.dir && !isJunk(path) && ext.test(path)
  );
  if (candidates.length === 0) {
    throw new Error(msg('noEntry', { want }));
  }
  const findNamed = (name: string) => candidates.find(
    ([path]) => path.split('/').pop()?.toLowerCase() === name.toLowerCase(),
  );
  const named = findNamed(want) ?? (options?.alternateName ? findNamed(options.alternateName) : undefined);
  if (!named && candidates.length > 1) {
    throw new Error(msg('ambiguous', { want }));
  }
  const [path, entry] = named ?? candidates[0]!;
  if (!named) {
    const name = path.split('/').pop() ?? '';
    if (options?.exclude?.test(name)) throw new Error(msg('noEntry', { want }));
    options?.onFallback?.();
  }
  return zipEntryText(entry);
}
