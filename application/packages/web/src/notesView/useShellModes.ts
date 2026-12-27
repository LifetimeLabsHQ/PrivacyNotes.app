import { useCallback, useEffect, useState } from 'react';
import { isDemoMode, proUnlocked } from '../demo';
import {
  DEFAULT_FULL_SCREEN_SCALE,
  readFullScreenScale,
  stepFullScreenScale,
  writeFullScreenScale,
  type FullScreenScale,
} from '../fullScreen';
import type { Authed } from './shellTypes';
import type { useShellState } from './useShellState';

export function useShellModes(args: { auth: Authed }) {
  const { auth } = args;

  // Full-screen reading/presenting mode (free, desktop; GitHub #911).
  // Never persisted across reloads, like Zen; its text scale is remembered per device.
  const [fullScreenMode, setFullScreenMode] = useState(false);
  const [fullScreenScale, setFullScreenScale] = useState<FullScreenScale>(readFullScreenScale);
  const stepFullScreen = useCallback((direction: 1 | -1) => {
    setFullScreenScale((prev) => {
      const next = stepFullScreenScale(prev, direction);
      writeFullScreenScale(next);
      return next;
    });
  }, []);
  const resetFullScreenScale = useCallback(() => {
    setFullScreenScale(DEFAULT_FULL_SCREEN_SCALE);
    writeFullScreenScale(DEFAULT_FULL_SCREEN_SCALE);
  }, []);
  // Demo banner, never dismissable: the demo forgets everything when the tab
  // closes, so the warning stays up for as long as the visitor writes there.
  // Persistent chrome sits in the flow, never floating.
  // Hidden on a local dev server: the bar takes a row from every layout under
  // test, and the "Not saved" status still says the demo holds nothing.
  const devHost = typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  const showDemoBanner = isDemoMode() && !devHost;
  // Formatting toolbar visibility while in Zen. Separate from the persisted
  // `toolbarVisible` so entering Zen starts with a clean surface and the
  // in-Zen markdown toggle flips it without touching the normal pref.
  const [zenToolbar, setZenToolbar] = useState(false);
  // The public demo unlocks every client-side Pro gate so visitors can
  // try the whole app before signing up; the Pro rocket badges stay as
  // teasers because they key off isPro. See proUnlocked() in demo.ts.
  const zenUnlocked = proUnlocked(auth.isPro);
  const foldersUnlocked = proUnlocked(auth.isPro);

  return {
    fullScreenMode, setFullScreenMode, fullScreenScale, stepFullScreen, resetFullScreenScale,
    showDemoBanner, zenToolbar, setZenToolbar, zenUnlocked, foldersUnlocked,
  };
}

export function useProNotices(args: { shell: ReturnType<typeof useShellState>; auth: Authed }) {
  const { shell, auth } = args;
  const { setProActivationPending, proActivationPending, setSnapshotForbidden, setSnapshotBannerDismissed } = shell;

  // Listen for the "still not Pro after 18s of polling" signal from
  // auth.tsx::refreshProStatus. See gap #23.
  useEffect(() => {
    const onPending = () => setProActivationPending(true);
    window.addEventListener('privacynotes:pro-activation-pending', onPending);
    return () => {
      window.removeEventListener('privacynotes:pro-activation-pending', onPending);
    };
  }, []);
  // If Pro flips to true after the banner showed (e.g. webhook lands
  // late), clear the banner automatically.
  useEffect(() => {
    if (auth.status === 'authenticated' && auth.isPro && proActivationPending) {
      setProActivationPending(false);
    }
  }, [auth, proActivationPending]);
  // Auto-clear snapshotForbidden when Pro is restored. See gap #41.
  useEffect(() => {
    if (auth.status === 'authenticated' && auth.isPro) {
      setSnapshotForbidden(false);
      setSnapshotBannerDismissed(false);
    }
  }, [auth]);
}
