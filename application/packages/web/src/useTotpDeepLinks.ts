import { useEffect, useRef } from 'react';
import type { ParsedTotpUri, TotpScanResult } from '@notes/shared';
import { detectPlatform } from './devices';
import { hasLiveSignIn, signedOutSince, signInStamp } from './liveSignIn';
import { isDemoMode } from './demo';
import { takeDeepLinks } from './deepLinks';

// The modal unmounts on lock. Keep only a digest across remounts.
let lastDigest: string | null = null;
const TTL_MS = 5 * 60 * 1000;

export type TotpDeepLinkEvent =
  | { kind: 'parsed'; parsed: ParsedTotpUri }
  | { kind: 'error'; reason: Extract<TotpScanResult, { ok: false }>['reason'] };

/**
 * Receives `otpauth://` URLs the OS opens on native builds. Mounted only in
 * the unlocked `NotesView`, so no secret is attached behind the lock. The raw
 * URI (the 2FA secret) is never stored or logged; dedup holds a digest only.
 */
export function useTotpDeepLinks(
  onEvent: (event: TotpDeepLinkEvent) => void,
  onExpire?: () => void,
): { clearPendingTimer: () => void } {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  const timerRef = useRef<number | null>(null);

  const clearPendingTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    if (detectPlatform() === 'web' || isDemoMode()) return;
    const stamp = signInStamp();
    let alive = true;
    let chain = Promise.resolve();

    const handleUrl = async (url: string, delivery: number | undefined) => {
      const { parseTotpScan, totpLinkDigest } = await import('@notes/shared');
      // Identical scans can be distinct native deliveries, even on unlock.
      const digest = totpLinkDigest(`${delivery}:${url}`);
      const replay = lastDigest === digest;
      lastDigest = digest;
      if (!alive || replay || !hasLiveSignIn() || signedOutSince(stamp)) return;

      const result = parseTotpScan(url);
      if (!result.ok) {
        onEventRef.current({ kind: 'error', reason: result.reason });
        return;
      }

      clearPendingTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        onExpireRef.current?.();
      }, TTL_MS);

      onEventRef.current({ kind: 'parsed', parsed: result.value });
    };

    const link = takeDeepLinks('totp', (url, _way, delivery) => {
      chain = chain.then(() => handleUrl(url, delivery)).catch(() => {});
    }, { launch: true });

    return () => {
      alive = false;
      clearPendingTimer();
      link.stop();
    };
  }, []);

  return { clearPendingTimer };
}
