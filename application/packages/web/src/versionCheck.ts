/**
 * Polls /version.json on the server and detects when a newer build has been
 * deployed than the one running in the browser, so a "refresh to update" banner
 * can replace stale clients. Skipped in Tauri builds: desktop apps bundle their
 * own version and must not compare against the web deployment.
 */

import { VERSION } from './version';
import { isDemoMode } from './demo';
import { knownVersionFloor } from './versionFloor';

const VERSION_URL = '/version.json';
const POLL_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
const INITIAL_DELAY_MS = 30 * 1000; // 30s grace after mount
const FIRST_REPORT_RETRY_MS = 60 * 1000; // quick retry once when unguarded
const FETCH_TIMEOUT_MS = 30_000;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;

type VersionInfo = { version?: unknown; minVersion?: unknown };
type ServerVersionInfo = { version: string; minVersion: string | null };

/**
 * Compare two dotted numeric version strings.
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 * Pads missing parts with 0 so "1.2" == "1.2.0".
 */
export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10));
  const pb = b.split('.').map((n) => Number.parseInt(n, 10));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = Number.isFinite(pa[i]) ? (pa[i] as number) : 0;
    const db = Number.isFinite(pb[i]) ? (pb[i] as number) : 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

async function fetchServerVersion(): Promise<ServerVersionInfo | null> {
  try {
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
      ? AbortSignal.timeout(FETCH_TIMEOUT_MS)
      : undefined;
    // public/_headers sets Cache-Control: no-cache on /version.json and
    // wrangler.jsonc serves it directly from Assets; no query string needed.
    const res = await fetch(VERSION_URL, {
      cache: 'no-store',
      headers: { 'cache-control': 'no-cache' },
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as VersionInfo;
    if (typeof data?.version !== 'string') return null;
    const minVersion = typeof data.minVersion === 'string' && SEMVER_RE.test(data.minVersion)
      ? data.minVersion
      : null;
    return { version: data.version, minVersion };
  } catch {
    return null;
  }
}

/**
 * Polls /version.json for newer builds (`onNewer`) and any valid release floor
 * (`onFloor`). Returns a cleanup function; disabled in demo mode.
 */
export function startVersionPolling(
  onNewer: (serverVersion: string) => void,
  onFloor?: (minVersion: string) => void,
): () => void {
  if (isDemoMode()) return () => {};
  let cancelled = false;
  let inFlight = false;
  let lastCheckAt = 0;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;

  async function check(): Promise<boolean> {
    if (cancelled || inFlight) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    inFlight = true;
    try {
      const server = await fetchServerVersion();
      if (cancelled || !server) return false;
      lastCheckAt = Date.now();
      if (server.minVersion && onFloor) {
        onFloor(server.minVersion);
      }
      if (compareSemver(server.version, VERSION) > 0) {
        onNewer(server.version);
      }
      return true;
    } finally {
      inFlight = false;
    }
  }

  function schedule(delayMs = POLL_INTERVAL_MS): void {
    if (cancelled) return;
    pollTimer = setTimeout(async () => {
      await check();
      schedule();
    }, delayMs);
  }

  // No floor held yet: check at once on mount and retry quickly once on initial
  // failure so a fresh tab is not unguarded for a full poll (updaterFloor.test.ts).
  const initialTimer = setTimeout(async () => {
    const ok = await check();
    if (cancelled) return;
    const retryQuickly = !ok && knownVersionFloor() === null && !(typeof document !== 'undefined' && document.hidden);
    schedule(retryQuickly ? FIRST_REPORT_RETRY_MS : POLL_INTERVAL_MS);
  }, knownVersionFloor() === null ? 0 : INITIAL_DELAY_MS);

  function onVisibility(): void {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastCheckAt < POLL_INTERVAL_MS) return;
    void check();
  }
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    cancelled = true;
    clearTimeout(initialTimer);
    if (pollTimer) clearTimeout(pollTimer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
