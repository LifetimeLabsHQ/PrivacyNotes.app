/**
 * Dynamic registration for the inline autofill content script.
 * Registered only when the browser is connected with logins AND
 * `prefs.inlineMenu !== 'off'`, so idle browsers or users who opt out pay
 * zero JS/DOM cost on web pages.
 * Spec: docs/internal/specs/inline-autofill-menu.md (section 3.1, decision E18)
 */
import { browser } from 'wxt/browser';
import { clippable } from './clipping';
import type { InlineMenuMode } from './prefs';

const INLINE_SCRIPT_ID = 'pn-inline-menu';
const INLINE_MATCHES = ['http://*/*', 'https://*/*'];

export function inlineScriptsWanted(
  connection: { logins?: boolean } | null,
  prefs: { inlineMenu: InlineMenuMode; askToSaveLogins?: boolean; askToUpdatePasswords?: boolean },
): boolean {
  return (
    connection?.logins === true &&
    (prefs.inlineMenu !== 'off' || prefs.askToSaveLogins === true || prefs.askToUpdatePasswords === true)
  );
}

let chain: Promise<unknown> = Promise.resolve();

export function syncInlineScripts(wanted: boolean): Promise<void> {
  const next = chain.then(async () => {
    const scripting = browser.scripting;
    if (!scripting?.getRegisteredContentScripts) return;
    const existing = await scripting.getRegisteredContentScripts({ ids: [INLINE_SCRIPT_ID] }).catch(() => []);
    if (!wanted) {
      if (existing.length) {
        await scripting.unregisterContentScripts({ ids: [INLINE_SCRIPT_ID] }).catch(() => undefined);
      }
      return;
    }
    const spec = {
      id: INLINE_SCRIPT_ID,
      js: ['content-scripts/inline-field.js'],
      matches: INLINE_MATCHES,
      allFrames: true,
      runAt: 'document_end' as const,
      persistAcrossSessions: true,
    };
    if (existing.length) {
      await scripting.updateContentScripts([spec as never]).catch(async () => {
        await scripting.unregisterContentScripts({ ids: [INLINE_SCRIPT_ID] }).catch(() => undefined);
        await scripting.registerContentScripts([spec as never]).catch(() => undefined);
      });
    } else {
      await scripting.registerContentScripts([spec as never]).catch((err: unknown) => {
        console.warn('[privacynotes] inline script not registered:', err instanceof Error ? err.message : 'unknown');
      });
    }
  });
  chain = next.catch(() => undefined);
  return next;
}

/** Inject the inline script into open web tabs right away (e.g. when toggled on
 *  or after an extension install/reload) so users do not have to refresh tabs. */
export async function injectInlineIntoActiveTab(allOpenTabs = false): Promise<void> {
  try {
    const tabs = await browser.tabs.query(allOpenTabs ? {} : { active: true, lastFocusedWindow: true });
    for (const tab of tabs) {
      if (!tab?.id || !tab.url || !clippable(tab.url)) continue;
      await browser.scripting
        .executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['content-scripts/inline-field.js' as never],
        })
        .catch(() => undefined);
    }
  } catch {
    // Restricted browser page or not scriptable.
  }
}

/** Tell every tracked tab to unmount its inline overlay immediately. */
export async function teardownInlineTabs(tabIds: Iterable<number>): Promise<void> {
  for (const tabId of tabIds) {
    await browser.tabs.sendMessage(tabId, { type: 'inline:teardown' }).catch(() => undefined);
  }
}
