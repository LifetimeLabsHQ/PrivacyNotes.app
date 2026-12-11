import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Banner } from './ui';
import { pendingCxpImport } from './credentialExchange';

/** Foreground returns ask again this many times, this far apart: the system
 *  can hand the activity over a moment after the page shows. */
const RETRIES = 3;
const RETRY_MS = 300;

/**
 * The signed-out screen on iOS while another app's Credential Exchange import
 * waits: the token stays in memory (five minutes at most) and the notes view
 * opens the import after the sign-in.
 */
export function CxpSignInNotice() {
  const { t } = useTranslation('importExport');
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    let live = true;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const look = () => {
      void pendingCxpImport().then((token) => {
        if (live) setWaiting(token !== null);
      });
    };
    const lookSoon = () => {
      for (const timer of timers) clearTimeout(timer);
      timers = [];
      look();
      for (let i = 1; i <= RETRIES; i++) timers.push(setTimeout(look, i * RETRY_MS));
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') lookSoon();
    };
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
  }, []);
  if (!waiting) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-50 bg-surface-0 pt-[var(--pn-safe-top)]">
      <Banner tone="info">{t('cxp.signInToFinish')}</Banner>
    </div>
  );
}
