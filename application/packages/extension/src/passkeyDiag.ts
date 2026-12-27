/**
 * Secret-free passkey diagnostic trace ring buffer and trusted-context console
 * inspector. Accepts only allowlisted reason codes and sanitized hostnames
 * (never credentials, challenges, userHandles, paths, queries, or tokens).
 */
import { browser } from 'wxt/browser';
import { readConnection } from './connection';
import { isUnlocked } from './logins';
import { passkeysReleased } from './passkeyRelease';
import {
  PASSKEY_TRACE_KEY,
  PASSKEY_TRACE_REASONS,
  type PasskeyTraceEntry,
  type PasskeyTraceKind,
  type PasskeyTraceOutcome,
  type PasskeyTraceReason,
} from './passkeyWire';
import { readPrefs } from './prefs';

const PASSKEY_TRACE_MAX = 20;
const VALID_KINDS = new Set<string>(['create', 'get', 'scripts']);
const VALID_OUTCOMES = new Set<string>(['prompt', 'fallback', 'armed', 'done', 'error']);
const VALID_REASONS = new Set<string>(PASSKEY_TRACE_REASONS);

/** Serialize trace writes independently of `serial()` so early refusals never
 *  block behind slow network calls and concurrent traces never clobber entries. */
let traceChain: Promise<unknown> = Promise.resolve();

function sanitizeHost(kind: PasskeyTraceKind, origin: string): string {
  if (kind === 'scripts' && !origin) return '';
  if (!origin) return 'invalid';
  try {
    const u = new URL(origin);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === 'localhost')) return u.host;
    return 'invalid';
  } catch {
    return 'invalid';
  }
}

/** Append one allowlisted, secret-free diagnostic entry to `storage.session`. */
export function recordPasskeyTrace(
  kind: PasskeyTraceKind,
  origin: string,
  outcome: PasskeyTraceOutcome,
  reason: PasskeyTraceReason,
  at = Date.now(),
): Promise<void> {
  if (!VALID_KINDS.has(kind) || !VALID_OUTCOMES.has(outcome) || !VALID_REASONS.has(reason)) {
    return Promise.resolve();
  }
  const host = sanitizeHost(kind, origin);
  const next = traceChain.then(async () => {
    try {
      const session = browser.storage?.session;
      if (!session?.get || !session?.set) return;
      const prev = ((await session.get(PASSKEY_TRACE_KEY))[PASSKEY_TRACE_KEY] as PasskeyTraceEntry[] | undefined) ?? [];
      const updated = [...prev.slice(-(PASSKEY_TRACE_MAX - 1)), { at, kind, host, outcome, reason }];
      await session.set({ [PASSKEY_TRACE_KEY]: updated });
    } catch {
      // Diagnostic trace must never affect passkey decisions.
    }
  });
  traceChain = next.catch(() => undefined);
  return next;
}

interface PasskeyDiagStatus {
  released: boolean;
  connected: boolean;
  loginsScope: boolean;
  offerPasskeys: boolean;
  unlocked: boolean;
  passkeyCount: number;
  excludedCount: number;
  activeRequests: number;
  conditionalSlots: number;
}

/** Attach a read-only secret-free `globalThis.__pnPasskeyDiag()` helper in
 *  trusted extension contexts (background/popup DevTools only, never pages). */
export function installPasskeyDiag(readCounts: () => Promise<{ activeRequests: number; conditionalSlots: number }>): void {
  const dump = async () => {
    const [connection, prefs, unlocked, counts, countObj] = await Promise.all([
      readConnection().catch(() => null),
      readPrefs().catch(() => null),
      isUnlocked().catch(() => false),
      readCounts().catch(() => ({ activeRequests: 0, conditionalSlots: 0 })),
      browser.storage?.local?.get('passkeyCount').catch(() => ({})),
    ]);
    const status: PasskeyDiagStatus = {
      released: passkeysReleased(),
      connected: !!connection,
      loginsScope: connection?.logins === true,
      offerPasskeys: prefs?.offerPasskeys === true,
      unlocked,
      passkeyCount: Number((countObj as Record<string, unknown> | undefined)?.passkeyCount) || 0,
      excludedCount: prefs?.excludedDomains.length ?? 0,
      activeRequests: counts.activeRequests,
      conditionalSlots: counts.conditionalSlots,
    };
    const scripts = await browser.scripting?.getRegisteredContentScripts?.({ ids: ['pn-passkey-page', 'pn-passkey-relay'] })
      .then((list) => list.map((s) => ({ id: s.id, allFrames: !!s.allFrames, world: s.world ?? 'ISOLATED', runAt: s.runAt })))
      .catch(() => []);
    const traceObj = (await browser.storage?.session?.get(PASSKEY_TRACE_KEY).catch(() => ({}))) as Record<string, unknown> | undefined;
    const trace = (traceObj?.[PASSKEY_TRACE_KEY] as PasskeyTraceEntry[] | undefined) ?? [];
    const formatted = trace.map((e) => ({ time: new Date(e.at).toISOString(), kind: e.kind, host: e.host, outcome: e.outcome, reason: e.reason }));
    return { status, scripts, trace: formatted };
  };
  try {
    Object.defineProperty(globalThis, '__pnPasskeyDiag', { value: dump, configurable: true, writable: false });
  } catch {
    // Non-extensible global in tests: ignore.
  }
}
