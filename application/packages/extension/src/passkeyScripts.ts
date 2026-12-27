/**
 * Runtime registration and open-tab injection for the two passkey content
 * scripts (`passkey-page.js` in MAIN world, `passkey-relay.js` in ISOLATED).
 */
import { browser } from 'wxt/browser';
import { isDomainExcluded } from './notifyDecision';
import { recordPasskeyTrace } from './passkeyDiag';
import { parseAllowedOrigin } from './passkeyDoor';

const SCRIPT_IDS = ['pn-passkey-page', 'pn-passkey-relay'];

/**
 * Whether the two scripts belong on pages: the release switch, a connection with
 * logins, and "Offer passkeys", the door's own first checks, so a browser that
 * would never offer a passkey has no script on any page.
 */
export function passkeyScriptsWanted(released: boolean, connection: { logins?: boolean } | null, prefs: { offerPasskeys: boolean }): boolean {
  return released && connection?.logins === true && prefs.offerPasskeys;
}

/** One change to the registration at a time: the setting can change twice
 *  before the browser has answered the first. */
let scriptsChain: Promise<unknown> = Promise.resolve();

function samePatterns(actual: string[] | undefined, expected: string[]): boolean {
  return (actual?.length ?? 0) === expected.length && expected.every((pattern) => actual?.includes(pattern));
}

/** Return true when already loaded pages may have missed document_start.
 * A normal worker wake leaves healthy persisted registrations in place. */
export function syncPasskeyScripts(wanted: boolean, matches: string[], defaults: string[], force = false, excluded: readonly string[] = []): Promise<boolean> {
  const excludeMatches = [...new Set([...defaults, ...excluded.flatMap((host) => [`*://*.${host}/*`, `*://*.${host}./*`])])];
  const next = scriptsChain.then(async () => {
    const scripting = browser.scripting;
    if (!scripting?.getRegisteredContentScripts) {
      if (wanted) void recordPasskeyTrace('scripts', '', 'error', 'script_api_missing');
      return false;
    }
    const haveScripts = await scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS }).catch(() => []);
    const have = haveScripts.map((s) => s.id);
    if (!wanted) {
      if (have.length) await scripting.unregisterContentScripts({ ids: have }).catch(() => undefined);
      return false;
    }
    const common = { matches, excludeMatches, runAt: 'document_start' as const, allFrames: true, persistAcrossSessions: true };
    const scripts = [
      { ...common, id: SCRIPT_IDS[0]!, js: ['content-scripts/passkey-page.js'], world: 'MAIN' as const },
      { ...common, id: SCRIPT_IDS[1]!, js: ['content-scripts/passkey-relay.js'], world: 'ISOLATED' as const },
    ];
    const complete = scripts.every((spec) => have.includes(spec.id));
    if (!force && complete && scripts.every((spec) => {
      const s = haveScripts.find((item) => item.id === spec.id)!;
      return s.allFrames && s.runAt === common.runAt && s.persistAcrossSessions !== false &&
        (s.world ?? 'ISOLATED') === spec.world && s.js?.length === 1 && s.js[0]?.replace(/^\//, '') === spec.js[0] &&
        samePatterns(s.matches, matches) && samePatterns(s.excludeMatches, excludeMatches);
    })) return false;
    if (complete && scripting.updateContentScripts) {
      try {
        await scripting.updateContentScripts(scripts);
        return true;
      } catch {
        // A stale registration may require full replacement.
      }
    }
    if (have.length) await scripting.unregisterContentScripts({ ids: have }).catch(() => undefined);
    try {
      await scripting.registerContentScripts(scripts);
    } catch (err) {
      void recordPasskeyTrace('scripts', '', 'error', 'script_register_failed');
      console.warn('[privacynotes] passkey scripts not registered:', err instanceof Error ? err.message : 'unknown');
      return false;
    }
    return true;
  });
  scriptsChain = next.catch(() => undefined);
  return next;
}

/** Registered scripts reach only pages loaded later, so the open tabs get both
 *  scripts, in each unfinished frame (serialized on `scriptsChain`).
 *  The probe runs in the page, so it repeats `isOurOrigin`: our own pages and
 *  opaque or insecure frames get nothing. */
export function injectPasskeyScriptsIntoOpenTabs(excluded: readonly string[] = [], current = () => true): Promise<void> {
  const next = scriptsChain.then(async () => {
    const scripting = browser.scripting;
    if (!current() || !scripting?.executeScript || !browser.tabs?.query) return;
    try {
      const registered = await scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS });
      if (!SCRIPT_IDS.every((id) => registered.some((script) => script.id === id))) {
        void recordPasskeyTrace('scripts', '', 'fallback', 'script_unregistered');
        return;
      }
      if (!current()) return;
      const tabs = await browser.tabs.query({ discarded: false });
      let injectFailed = false;
      for (const tab of tabs) {
        if (!current()) return;
        if (tab.id == null || !tab.url || !parseAllowedOrigin(tab.url) || isDomainExcluded(tab.url, excluded)) continue;
        const tabId = tab.id;
        const probeFrames = (target: { tabId: number; allFrames?: boolean }) => scripting.executeScript({
          target,
          func: () => {
            if (self.origin === 'null' || !isSecureContext) return true;
            const o = location.origin;
            if (!o.startsWith('https://') && location.hostname !== 'localhost') return true;
            if (
              /^https:\/\/([^/]+\.)?privacynotes\.app$/.test(o) ||
              o === 'http://localhost:5173' ||
              o === 'http://localhost:5174'
            ) {
              return true;
            }
            const g = globalThis as { __pnPasskeyRelay?: boolean; __pnPasskeyRepair?: boolean };
            return g.__pnPasskeyRelay && !g.__pnPasskeyRepair ? true : { origin: o, relay: !!g.__pnPasskeyRelay };
          },
        });
        // Some browsers reject the entire injection if one child is restricted.
        const probe = await probeFrames({ tabId, allFrames: true })
          .catch(() => current() ? probeFrames({ tabId }).catch(() => null) : null);
        if (!current()) return;
        if (!probe) continue;
        // Inject per frame (relay first in ISOLATED, then page in MAIN) so one
        // closed or restricted iframe cannot abort injection for other frames.
        await Promise.all(
          probe.map(async (frame) => {
            const status = frame.result;
            if (!status || typeof status !== 'object' || isDomainExcluded(status.origin, excluded) || typeof frame.frameId !== 'number') return;
            const documentId = (frame as { documentId?: string }).documentId;
            const target = documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [frame.frameId!] };
            // The relay alone cannot distinguish a complete registration from an
            // interrupted repair. Keep the pending flag in this document's isolated world.
            const mark = (pending: boolean) => scripting.executeScript({
              target, args: [pending],
              func: (value: boolean) => {
                (globalThis as { __pnPasskeyRepair?: boolean }).__pnPasskeyRepair = value;
              },
            });
            try {
              if (!status.relay) {
                if (!current()) return;
                await mark(true);
                if (!current()) return;
                await scripting.executeScript({ target, files: ['content-scripts/passkey-relay.js' as never] });
              }
              if (!current()) return;
              await scripting.executeScript({ target, files: ['content-scripts/passkey-page.js' as never], world: 'MAIN' });
              // Always clear repair flag once passkey-page.js actually ran, even if a newer revision started.
              await mark(false).catch(() => undefined);
            } catch {
              injectFailed = true;
            }
          }),
        );
      }
      if (injectFailed) void recordPasskeyTrace('scripts', '', 'error', 'script_inject_failed');
    } catch {
      void recordPasskeyTrace('scripts', '', 'error', 'script_inject_failed');
    }
  });
  scriptsChain = next.catch(() => undefined);
  return next;
}
