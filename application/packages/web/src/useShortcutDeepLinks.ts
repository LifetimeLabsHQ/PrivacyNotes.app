import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isDemoMode } from './demo';
import { signedOutSince, signInStamp } from './liveSignIn';
import { detectPlatform } from './devices';
import { takeDeepLinks } from './deepLinks';
import { parseShortcut, type ShortcutTarget } from './noteShortcut';

const LAST_KEY = 'privacynotes.shortcut.lastNative';

/**
 * Shortcut links (`privacynotes://note/<id>`, the phone app link), heard only
 * while the vault is open; `getCurrent()` replays the launch link after a
 * reload, so `launch` and `resume` skip a repeat, and `open` always opens.
 */
export function useShortcutDeepLinks(onTarget: (t: ShortcutTarget) => void): void {
  const onTargetRef = useRef(onTarget);
  onTargetRef.current = onTarget;

  useEffect(() => {
    if (detectPlatform() === 'web' || isDemoMode()) return;
    const stamp = signInStamp();
    let lastDelivery = -1;
    let lastUrl = '';
    const link = takeDeepLinks('shortcut', (url, way, delivery) => {
      const t = parseShortcut(url);
      if (!t || signedOutSince(stamp)) return;
      if (delivery !== undefined) {
        // Android can change the current URL without an open event.
        if (delivery < lastDelivery || (delivery === lastDelivery && url === lastUrl)) return;
        lastUrl = url;
        lastDelivery = delivery;
        void invoke('take_deep_links', { action: { consumeShortcut: { url, delivery } } }).catch(() => {});
        onTargetRef.current(t);
        return;
      }
      try {
        if (way !== 'open' && sessionStorage.getItem(LAST_KEY) === url) return;
        sessionStorage.setItem(LAST_KEY, url);
      } catch {
        /* storage unavailable: the link opens, a replay may open it again */
      }
      onTargetRef.current(t);
    }, { launch: true });
    return link.stop;
  }, []);
}
