/**
 * Runtime registration and open-tab injection for the two passkey content
 * scripts (`passkey-page.js` in MAIN world, `passkey-relay.js` in ISOLATED).
 */
import { browser } from 'wxt/browser';
import { isOurOrigin } from './passkeyWire';

const SCRIPT_IDS = ['pn-passkey-page', 'pn-passkey-relay'];

function isAllowedPasskeyUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) return false;
    return !isOurOrigin(url.origin);
  } catch {
    return false;
  }
}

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

/**
 * The page script and the relay are registered at run time, only while wanted
 * (`passkeyScriptsWanted`), so a build with the switch off declares no script on
 * any page. Both go in one call, so a browser that refuses the main world gets
 * neither. A persisted registration without `allFrames` is replaced.
 */
export function syncPasskeyScripts(wanted: boolean, matches: string[], excludeMatches: string[]): Promise<void> {
  const next = scriptsChain.then(async () => {
    const scripting = browser.scripting;
    if (!scripting?.getRegisteredContentScripts) return;
    const haveScripts = await scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS }).catch(() => []);
    const have = haveScripts.map((s) => s.id);
    if (!wanted) {
      if (have.length) await scripting.unregisterContentScripts({ ids: have }).catch(() => undefined);
      return;
    }
    if (have.length === SCRIPT_IDS.length && haveScripts.every((s) => s.allFrames === true)) return;
    if (have.length) await scripting.unregisterContentScripts({ ids: have }).catch(() => undefined);
    const common = { matches, excludeMatches, runAt: 'document_start' as const, allFrames: true, persistAcrossSessions: true };
    try {
      await scripting.registerContentScripts([
        { ...common, id: SCRIPT_IDS[0]!, js: ['content-scripts/passkey-page.js'], world: 'MAIN' },
        { ...common, id: SCRIPT_IDS[1]!, js: ['content-scripts/passkey-relay.js'] },
      ] as never);
    } catch (err) {
      console.warn('[privacynotes] passkey scripts not registered:', err instanceof Error ? err.message : 'unknown');
    }
  });
  scriptsChain = next.catch(() => undefined);
  return next;
}

/** Registered scripts reach only pages loaded later, so the open tabs get both
 *  scripts, in each frame that lacks the relay (serialized on `scriptsChain`).
 *  The probe runs in the page, so it repeats `isOurOrigin`: our own pages and
 *  opaque or insecure frames get nothing. */
export function injectPasskeyScriptsIntoOpenTabs(): Promise<void> {
  const next = scriptsChain.then(async () => {
    const scripting = browser.scripting;
    if (!scripting?.executeScript || !browser.tabs?.query) return;
    try {
      const tabs = await browser.tabs.query({});
      for (const tab of tabs) {
        if (tab.id == null || !isAllowedPasskeyUrl(tab.url)) continue;
        const tabId = tab.id;
        const probe = await scripting
          .executeScript({
            target: { tabId, allFrames: true },
            func: () => {
              if (self.origin === 'null' || !isSecureContext) return true;
              const o = location.origin;
              if (
                /^https:\/\/([^/]+\.)?privacynotes\.app$/.test(o) ||
                o === 'http://localhost:5173' ||
                o === 'http://localhost:5174'
              ) {
                return true;
              }
              return Boolean((globalThis as { __pnPasskeyRelay?: boolean }).__pnPasskeyRelay);
            },
          })
          .catch(() => null);
        if (!probe) continue;
        const missingFrames = probe
          .filter((r) => r.result === false && typeof r.frameId === 'number')
          .map((r) => r.frameId as number);
        if (missingFrames.length === 0) continue;
        // Inject per frame (relay first in ISOLATED, then page in MAIN) so one
        // closed or restricted iframe cannot abort injection for other frames.
        await Promise.all(
          missingFrames.map(async (frameId) => {
            await scripting
              .executeScript({
                target: { tabId, frameIds: [frameId] },
                files: ['content-scripts/passkey-relay.js' as never],
              })
              .catch(() => undefined);
            await scripting
              .executeScript({
                target: { tabId, frameIds: [frameId] },
                files: ['content-scripts/passkey-page.js' as never],
                world: 'MAIN',
              } as never)
              .catch(() => undefined);
          }),
        );
      }
    } catch {
      // Restricted pages or host permissions not yet granted.
    }
  });
  scriptsChain = next.catch(() => undefined);
  return next;
}
