import { browser } from 'wxt/browser';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { INLINE_CLICK_GUARD_MS } from './inlineSecurity';
import { watchUnlock } from './logins';
import { lookalikeSite } from './match';

export interface SiteWarning {
  host: string;
  savedHost: string;
  challenge: string;
  step: 1 | 2;
}

/** Background memory only. Losing the worker also loses all exceptions. */
const sites = new Map<number, {
  warning: SiteWarning;
  active: () => Promise<boolean>;
  after: number;
  trusted: boolean;
}>();

export function clearSiteTrust(tabId?: number, challenge?: string): void {
  if (tabId === undefined) return sites.clear();
  const current = sites.get(tabId);
  if (!challenge || (current && !current.trusted && current.warning.challenge === challenge)) sites.delete(tabId);
}

function siteHost(url?: string): string | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try { return new URL(url).hostname; } catch { return null; }
}

/** A tab switch interrupts review. Completed trust belongs to the tab for as long as it stays on that host. */
export function onTrustTabChanged(tabId?: number, url?: string): void {
  if (tabId === undefined) {
    for (const [id, site] of sites) if (!site.trusted) sites.delete(id);
    return;
  }
  const current = sites.get(tabId);
  if (current && (!current.trusted || current.warning.host !== siteHost(url))) sites.delete(tabId);
}

export async function getSiteWarning(tabId: number, pageUrl: string, logins: readonly LoginCopyEntry[]): Promise<SiteWarning | 'locked' | null> {
  const risk = lookalikeSite(logins, pageUrl);
  if (!risk) return null;
  const active = await watchUnlock().catch(() => null);
  if (!active) return 'locked';
  const current = sites.get(tabId);
  if (current && current.warning.host === risk.host && current.warning.savedHost === risk.savedHost && await current.active().catch(() => false)) {
    if (sites.get(tabId) !== current) return 'locked';
    return current.trusted ? null : current.warning;
  }
  if (sites.get(tabId) !== current) return 'locked';
  const warning: SiteWarning = { ...risk, step: 1, challenge: crypto.randomUUID() };
  sites.set(tabId, { warning, active, after: Date.now() + INLINE_CLICK_GUARD_MS, trusted: false });
  return warning;
}

export async function advanceSiteTrust(tabId: number, challenge: string, stillOpen?: () => boolean): Promise<SiteWarning | 'trusted' | null> {
  const current = sites.get(tabId);
  if (!current || current.trusted || current.warning.challenge !== challenge || Date.now() < current.after) return null;
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (siteHost(tab?.url) !== current.warning.host || !await current.active().catch(() => false) || (stillOpen && !stillOpen())) {
    clearSiteTrust(tabId, challenge);
    return null;
  }
  if (sites.get(tabId) !== current || current.warning.challenge !== challenge || current.trusted) return null;
  if (current.warning.step === 2) {
    current.trusted = true;
    return 'trusted';
  }
  current.warning = { ...current.warning, step: 2, challenge: crypto.randomUUID() };
  current.after = Date.now() + INLINE_CLICK_GUARD_MS;
  return current.warning;
}
