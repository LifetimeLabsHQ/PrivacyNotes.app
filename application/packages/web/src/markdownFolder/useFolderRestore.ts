/**
 * Reopens the remembered folder at app start, so the sidebar's file count is
 * there before anyone visits the pillar. Runs once per session at shell level;
 * on the web it scans only when `queryPermission` already answers `granted`.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { signedOutSince, signInStamp, type SignInStamp } from '../liveSignIn';
import { canRememberFolder, checkHandle, forgetFolder, recallFolder, releaseUnusedPick, rememberFolder, requestHandle } from './folderMemory';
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
  cancelRestore: () => (selected: boolean) => void;
}

export async function scanPickedFolder(
  ref: OpenedMarkdownDir['ref'],
  current: () => boolean,
  session: SignInStamp,
) {
  let accepted = false;
  const pick = ref.remember;
  const remember = pick && canRememberFolder();
  if (pick && !remember) await releaseUnusedPick(pick);
  try {
    if (!current() || signedOutSince(session)) return null;
    const entries = await ref.scan();
    if (!current() || signedOutSince(session)) return null;
    if (remember) void rememberFolder(pick);
    accepted = true;
    return { ref, entries };
  } finally {
    if (!accepted && remember && pick.kind === 'path') await releaseUnusedPick(pick);
  }
}

export function useFolderRestore(
  dir: OpenedMarkdownDir | null,
  onDir: (next: OpenedMarkdownDir | null) => void,
  fileOpen = false,
): FolderRestore {
  const [reopen, setReopen] = useState<FileSystemDirectoryHandle | null>(null);
  const [repick, setRepick] = useState<{ path: string; name: string } | null>(null);

  const generation = useRef(0);
  const picker = useRef<{ wait: Promise<void>; resume: () => void } | null>(null);
  const invalidate = useCallback(() => {
    generation.current++;
    picker.current?.resume();
    picker.current = null;
  }, []);
  useLayoutEffect(() => {
    if (dir || fileOpen) {
      setReopen(null);
      setRepick(null);
    }
    return invalidate;
  }, [dir, fileOpen, invalidate]);

  useEffect(() => {
    if (dir || fileOpen) return;
    const request = generation.current;
    async function cancelled() {
      while (picker.current) await picker.current.wait;
      return generation.current !== request;
    }
    void (async () => {
      const stored = await recallFolder();
      if (!stored || await cancelled()) return;

      if (stored.kind === 'path') {
        const ref = await directoryFromPath(stored.path);
        if (await cancelled()) return;
        const entries = await ref.scan().catch((err: unknown) => (isScopeRefusal(err) ? 'refused' as const : null));
        if (await cancelled()) return;
        // Kept: the folder is likely still there, the scope just lost it.
        if (entries === 'refused') { setRepick({ path: stored.path, name: ref.name }); return; }
        // A folder since moved or deleted should not haunt the UI forever.
        if (entries === null) { void forgetFolder(); return; }
        onDir({ ref, entries });
        return;
      }

      const state = await checkHandle(stored.handle);
      if (await cancelled()) return;
      if (state === 'lost') { void forgetFolder(); return; }
      if (state === 'needs-click') { setReopen(stored.handle); return; }
      const ref = directoryFromHandle(stored.handle);
      const entries = await ref.scan().catch(() => null);
      if (entries !== null && !await cancelled()) onDir({ ref, entries });
    })();
    // Mount-only: restoring once is the point, and re-running on every `dir`
    // change would fight the user closing the folder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function acceptReopen() {
    const request = ++generation.current;
    const session = signInStamp();
    try {
      const ref = repick ? await pickDirectory(repick.path)
        : reopen && await requestHandle(reopen) ? directoryFromHandle(reopen) : null;
      if (!ref) return;
      const next = await scanPickedFolder(ref, () => generation.current === request, session);
      if (!next || generation.current !== request) return;
      onDir(next);
      setRepick(null);
      setReopen(null);
    } catch (err) {
      if (generation.current === request) throw err;
    }
  }

  // Canceling the picker leaves the original permission check and scan valid.
  function cancelRestore() {
    picker.current?.resume();
    let resume!: () => void;
    const wait = new Promise<void>((resolve) => { resume = resolve; });
    picker.current = { wait, resume };
    return (selected: boolean) => {
      if (picker.current?.wait !== wait) return;
      if (selected) generation.current++;
      picker.current = null;
      resume();
    };
  }
  return { cancelRestore, reopen, reopenName: repick?.name ?? reopen?.name ?? null, acceptReopen };
}
