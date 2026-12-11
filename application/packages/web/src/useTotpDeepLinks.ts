import { useEffect, useRef } from 'react';
import type { ParsedTotpUri, TotpScanResult } from '@notes/shared';
import { detectPlatform } from './devices';
import { isDemoMode } from './demo';
import { takeDeepLinks, type DeepLinkWay } from './deepLinks';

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

  // In-memory SHA-256 hex of the last handled launch/resume URL. Never persisted.
  const lastDigestRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearPendingTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    if (detectPlatform() === 'web' || isDemoMode()) return;
    let alive = true;
    let chain = Promise.resolve();

    const handleUrl = async (url: string, way: DeepLinkWay) => {
      const { parseTotpScan, totpLinkDigest } = await import('@notes/shared');
      if (!alive) return;
      const digest = totpLinkDigest(url);
      if (way !== 'open' && lastDigestRef.current === digest) return;
      lastDigestRef.current = digest;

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

    const link = takeDeepLinks('totp', (url, way) => {
      chain = chain.then(() => handleUrl(url, way)).catch(() => {});
    }, { launch: true });

    return () => {
      alive = false;
      clearPendingTimer();
      lastDigestRef.current = null;
      link.stop();
    };
  }, []);

  return { clearPendingTimer };
}
