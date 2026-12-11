import { useEffect, useRef } from 'react';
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
    if (detectPlatform() === 'web') return;
    const link = takeDeepLinks('shortcut', (url, way) => {
      const t = parseShortcut(url);
      if (!t) return;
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
