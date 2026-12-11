/**
 * Rescans the folder when the window returns to the front: nothing watches it,
 * and Obsidian, git, agents and Finder write to it while this app is behind.
 * One scan at a time.
 */
import { useEffect, useRef } from 'react';
import type { DirectoryEntry } from './fileAccess';
import type { OpenedMarkdownDir } from './types';

/** Floor between two automatic scans: a closing dialog, devtools and the folder
 *  picker also fire focus. */
const MIN_INTERVAL_MS = 2000;

/** Whether two scans list the same files; sorted by path, so a walk. Paths
 *  only: a new array each focus would make `useTagIndex` re-stat the whole
 *  vault, so a file edited elsewhere keeps its row until Rescan. */
function samePaths(a: DirectoryEntry[], b: DirectoryEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i]!.relPath !== b[i]!.relPath) return false;
  return true;
}

export function useFolderRefresh(
  dir: OpenedMarkdownDir | null,
  onDir: (next: OpenedMarkdownDir) => void,
) {
  // Both through refs so the listeners are bound once for the life of the view
  // rather than being torn down and re-added on every render of a component
  // this size.
  const dirRef = useRef(dir);
  dirRef.current = dir;
  const onDirRef = useRef(onDir);
  onDirRef.current = onDir;
  const lastRunRef = useRef(0);
  const runningRef = useRef(false);

  useEffect(() => {
    async function refresh() {
      const current = dirRef.current;
      if (!current || runningRef.current) return;
      // A background tab can fire `focus` on the window inside it. Nothing there
      // is visible to refresh, and the user has not come back yet.
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastRunRef.current < MIN_INTERVAL_MS) return;
      lastRunRef.current = now;
      runningRef.current = true;
      try {
        const entries = await current.ref.scan();
        const latest = dirRef.current;
        // The user may have closed or swapped the folder mid-scan. Publishing
        // now would put one folder's files under another folder's path.
        if (!latest || latest.ref.location !== current.ref.location) return;
        if (samePaths(latest.entries, entries)) return;
        onDirRef.current({ ref: current.ref, entries });
      } catch {
        // Nobody asked for this scan, so nobody should be told it failed. A
        // revoked permission or a folder that went away surfaces the moment the
        // user does ask for something, with the context to make sense of it.
      } finally {
        runningRef.current = false;
      }
    }

    const onFocus = () => void refresh();
    // `focus` alone misses a browser tab switch, where the window never lost
    // focus - only the tab went to the back.
    const onVisibility = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
}
