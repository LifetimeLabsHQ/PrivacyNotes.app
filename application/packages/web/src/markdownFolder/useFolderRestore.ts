/**
 * Reopens the remembered folder at app start, so the sidebar's file count is
 * there before anyone visits the pillar. Runs once per session at shell level;
 * on the web it scans only when `queryPermission` already answers `granted`.
 */
import { useEffect, useState } from 'react';
import { checkHandle, forgetFolder, recallFolder, rememberFolder, requestHandle } from './folderMemory';
import { directoryFromHandle, directoryFromPath, isScopeRefusal, pickDirectory } from './fileAccess';
import type { OpenedMarkdownDir } from './types';

export interface FolderRestore {
  /** A remembered browser folder whose permission lapsed. Chromium re-grants
   *  only from a user gesture, so this becomes a button rather than something
   *  the restore can resolve on its own. */
  reopen: FileSystemDirectoryHandle | null;
  /** The folder name either prompt shows, or null when there is none. On
   *  desktop it is a remembered folder the fs scope no longer holds: picked
   *  before the grants lost their static `$HOME/**` allow, or the
   *  saved scope is gone. Only a pick widens the scope again, so its button
   *  opens the picker at the folder. */
  reopenName: string | null;
  /** Call from a click. Resolves the handle, or picks the folder again on
   *  desktop, and opens the folder. */
  acceptReopen: () => Promise<void>;
}

export function useFolderRestore(
  dir: OpenedMarkdownDir | null,
  onDir: (next: OpenedMarkdownDir | null) => void,
): FolderRestore {
  const [reopen, setReopen] = useState<FileSystemDirectoryHandle | null>(null);
  const [repick, setRepick] = useState<{ path: string; name: string } | null>(null);

  useEffect(() => {
    if (dir) return;
    let cancelled = false;
    void (async () => {
      const stored = await recallFolder();
      if (!stored || cancelled) return;

      if (stored.kind === 'path') {
        const ref = await directoryFromPath(stored.path);
        const entries = await ref.scan().catch((err: unknown) => (isScopeRefusal(err) ? 'refused' as const : null));
        if (cancelled) return;
        // Kept: the folder is likely still there, the scope just lost it.
        if (entries === 'refused') { setRepick({ path: stored.path, name: ref.name }); return; }
        // A folder since moved or deleted should not haunt the UI forever.
        if (entries === null) { void forgetFolder(); return; }
        if (!cancelled) onDir({ ref, entries });
        return;
      }

      const state = await checkHandle(stored.handle);
      if (cancelled) return;
      if (state === 'lost') { void forgetFolder(); return; }
      if (state === 'needs-click') { setReopen(stored.handle); return; }
      const ref = directoryFromHandle(stored.handle);
      const entries = await ref.scan().catch(() => null);
      if (entries !== null && !cancelled) onDir({ ref, entries });
    })();
    return () => { cancelled = true; };
    // Mount-only: restoring once is the point, and re-running on every `dir`
    // change would fight the user closing the folder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function acceptReopen() {
    if (repick) {
      const ref = await pickDirectory(repick.path);
      if (!ref) return;
      if (ref.remember) await rememberFolder(ref.remember);
      onDir({ ref, entries: await ref.scan() });
      setRepick(null);
      return;
    }
    if (!reopen) return;
    if (!(await requestHandle(reopen))) return;
    const ref = directoryFromHandle(reopen);
    onDir({ ref, entries: await ref.scan() });
    setReopen(null);
  }

  return { reopen, reopenName: repick?.name ?? reopen?.name ?? null, acceptReopen };
}
