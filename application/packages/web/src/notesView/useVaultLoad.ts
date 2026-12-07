import { useRef, useState, useEffect, useCallback, type Dispatch, type SetStateAction } from 'react';
import { reopenDb, type LocalNote } from '../db';

/**
 * The first read of the local vault, the first sync, the re-read when the app comes back to the front, and the
 * manual reload of the fallback screen.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useVaultLoad(args: {
  freshVaultNotice: boolean;
  refresh: () => Promise<LocalNote[]>;
  setLoadError: Dispatch<SetStateAction<boolean>>;
  runSync: () => Promise<void>;
}) {
  const { freshVaultNotice, refresh, setLoadError, runSync } = args;
  // The announcement banner stays hidden for the whole session that
  // created the vault: the fresh-vault notice marks that session, and a
  // banner over the first-run seed is noise the new user did not ask for.
  // Spec: docs/internal/backlog.md (#175, "never during onboarding or the first-run seed")
  const freshVaultSessionRef = useRef(false);
  if (freshVaultNotice) freshVaultSessionRef.current = true;

  // Whether the first sync of this session has run, failed or not. Shared items
  // wait for it: after a fresh sign-in the device holds nothing until then, and
  // the bookmark duplicate check would find nothing to match against.
  const [firstSyncDone, setFirstSyncDone] = useState(false);
  // Whether the first read of this device's vault has run: a shortcut looks
  // for its item from here, and only calls it missing after the first sync.
  const [localReadDone, setLocalReadDone] = useState(false);
  useEffect(() => {
    (async () => {
      try {
        await refresh();
        setLoadError(false);
      } catch (err) {
        // listNotes already tried a reopen+retry; if it still failed the
        // local DB is unreachable. Show the fallback instead of a blank
        // screen, then still attempt sync. (#112)
        console.error('[load] initial notes read failed:', err);
        setLoadError(true);
      }
      setLocalReadDone(true);
      await runSync().catch((err) =>
        console.error('[load] initial sync failed:', err)
      );
      setFirstSyncDone(true);
    })();
    // Once per mount. runSync gets a new identity whenever the auth context
    // renders (about once a minute), and with it in the deps every one of
    // those re-read the whole vault into new arrays, which old renders then
    // kept alive: memory grew all day (issue #643).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // iOS standalone web apps can have their IndexedDB connection severed
  // while backgrounded; on resume the content area would otherwise stay
  // blank (a soft reload reuses the dead connection - only a full app
  // kill recovers). Re-read on foreground so the list repopulates;
  // listNotes reopens the DB on failure. (#112)
  useEffect(() => {
    const revalidate = (e: Event) => {
      if (document.hidden) return;
      // pageshow also fires on every NORMAL page load, right after the
      // mount effect above already ran the initial refresh - that made
      // every boot pay a redundant full listNotes + index rebuild (#140).
      // The iOS dead-DB resume this effect exists for (#112) arrives as a
      // bfcache restore (persisted: true) or as visibilitychange.
      if (e.type === 'pageshow' && !(e as PageTransitionEvent).persisted) return;
      refresh()
        .then(() => setLoadError(false))
        .catch((err) => {
          console.error('[resume] notes re-read failed:', err);
          setLoadError(true);
        });
    };
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('pageshow', revalidate);
    return () => {
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('pageshow', revalidate);
    };
  }, [refresh]);

  // Manual recovery for the fallback UI: force a fresh connection, then
  // reload notes and kick a sync. (#112)
  const handleDbReload = useCallback(async () => {
    try {
      await reopenDb();
      await refresh();
      setLoadError(false);
      void runSync();
    } catch (err) {
      console.error('[reload] manual DB recovery failed:', err);
      setLoadError(true);
    }
  }, [refresh, runSync]);
  return { freshVaultSessionRef, firstSyncDone, localReadDone, handleDbReload };
}
