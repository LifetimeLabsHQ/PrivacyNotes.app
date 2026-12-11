import { useEffect, useRef, useSyncExternalStore } from 'react';
import { isDemoMode } from '../demo';
import { detectPlatform } from '../devices';
import { activeImportCount, subscribeActiveImports } from '../import/importModal/activeImports';
import type { useShellState } from './useShellState';

/** How often a foreground return asks again, and how far apart: the system
 *  can hand the activity over a moment after the page shows. */
const RETRIES = 3;
const RETRY_MS = 300;

type Shell = ReturnType<typeof useShellState>;

/**
 * iOS 26 Credential Exchange: opens an import another app handed over in the Import window at
 * the preview. The token waits in memory in the native layer (CxpHook); the notes view asks for
 * it once ready and when the app returns to the front, and waits while an import already runs.
 */
export function useCredentialExchange(args: {
  /** The notes view is ready (also after an unlock: the view mounts then). */
  firstSyncDone: boolean;
  setShowSettings: Shell['setShowSettings'];
  setImportExportModal: Shell['setImportExportModal'];
  flashToast: Shell['flashToast'];
}) {
  const { firstSyncDone, setShowSettings, setImportExportModal, flashToast } = args;
  const activeImports = useSyncExternalStore(subscribeActiveImports, activeImportCount, activeImportCount);
  // The setters of the latest render, read when a token turns up.
  const latest = useRef({ setShowSettings, setImportExportModal, flashToast });
  latest.current = { setShowSettings, setImportExportModal, flashToast };
  // A token taken is opened even when a re-run of the effect started meanwhile.
  const mounted = useRef(true);
  // The last token taken: a look that read it before it was used up skips it.
  const taken = useRef<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    // iOS only, and the wrappers load then: nothing of this sits on the boot path.
    if (!firstSyncDone || activeImports > 0 || detectPlatform() !== 'ios' || isDemoMode()) return;
    const wrappers = import('../credentialExchange');
    let live = true;
    let taking = false;
    let timers: ReturnType<typeof setTimeout>[] = [];

    // One look at a time: a burst of foreground events (visibilitychange,
    // focus and pageshow together) runs one, and the others wait their retry.
    async function look(): Promise<boolean> {
      if (!live || taking) return false;
      taking = true;
      try {
        const { pendingCxpImport, consumeCxpImport, isQuietCxpFailure, cxpFailureMessage } = await wrappers;
        const token = await pendingCxpImport();
        if (!live || !token || token === taken.current) return false;
        taken.current = token;
        const { setShowSettings, setImportExportModal, flashToast } = latest.current;
        setShowSettings(false);
        try {
          const file = await consumeCxpImport(token);
          if (mounted.current) setImportExportModal({ open: true, tab: 'import', initialImport: { importerId: 'cxf', file } });
        } catch (err) {
          // A cancel on the system's sheet, or a token already used up, says nothing.
          if (mounted.current && !isQuietCxpFailure(err)) flashToast(cxpFailureMessage(err));
        }
        return true;
      } finally {
        taking = false;
      }
    }

    function lookSoon() {
      // A look in flight answers the whole burst; its own retries follow it.
      if (taking) return;
      for (const timer of timers) clearTimeout(timer);
      timers = [];
      void look().then((found) => {
        if (found || !live) return;
        for (let i = 1; i <= RETRIES; i++) timers.push(setTimeout(() => void look(), i * RETRY_MS));
      });
    }

    function onVisible() {
      if (document.visibilityState === 'visible') lookSoon();
    }

    lookSoon();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', lookSoon);
    window.addEventListener('pageshow', lookSoon);
    return () => {
      live = false;
      for (const timer of timers) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', lookSoon);
      window.removeEventListener('pageshow', lookSoon);
    };
  }, [firstSyncDone, activeImports]);
}
