/**
 * Address-bar omnibox (`pn <query>`): searches only the local unlocked copy
 * (nothing leaves the browser) and opens the picked item or the popup search.
 */
import { browser, type Browser } from 'wxt/browser';
import type { CopyEntry } from '@notes/shared/extension';
import { vendorHost } from '@web/customBody';
import { customPresetBadgeKey } from '@web/customPresets';
import { escapeMarkup } from './clipping';
import { startI18n, t } from './i18n';
import { allEntries, isUnlocked, shortcutUrl } from './logins';
import { searchEntries } from './match';
import type { PopupRoute } from './route';
import { activeTab } from './tabs';

const UNLOCK_SUGGESTION = 'pn:unlock';

function secondLine(e: CopyEntry): string {
  switch (e.kind) {
    case 'login':
      return e.username || e.urls[0] || '';
    case 'card':
      return [e.network, e.number ? `•••• ${e.number.replace(/\D/g, '').slice(-4)}` : ''].filter(Boolean).join(' ');
    case 'ssh':
      return [e.host, e.keyType].filter(Boolean).join(' · ');
    case 'identity':
      return [e.email || e.company || e.username, e.phone].filter(Boolean).join(' · ');
    case 'custom':
      return [t(customPresetBadgeKey(e.preset)), e.website ? vendorHost(e.website) : ''].filter(Boolean).join(' · ');
    case 'bookmark':
      return e.url.replace(/^https?:\/\/(www\.)?/, '');
  }
}

function destination(e: CopyEntry): string {
  return e.kind === 'bookmark' ? e.url : shortcutUrl(e.item);
}

export async function omniboxSuggestions(text: string): Promise<Browser.omnibox.SuggestResult[]> {
  await startI18n();
  if (!(await isUnlocked())) return [{ content: UNLOCK_SUGGESTION, description: escapeMarkup(t('vault.omniboxUnlock')) }];
  const found = await allEntries();
  if (!found) return [{ content: UNLOCK_SUGGESTION, description: escapeMarkup(t('vault.omniboxUnlock')) }];
  const tab = await activeTab();
  const seen = new Set<string>();
  const out: Browser.omnibox.SuggestResult[] = [];
  for (const e of searchEntries(found.entries.filter((x) => x.kind !== 'custom'), text, 12, tab?.url ?? '')) {
    const content = destination(e);
    if (seen.has(content)) continue;
    seen.add(content);
    out.push({ content, description: escapeMarkup([e.name, secondLine(e)].filter(Boolean).join(' · ')) });
    if (out.length === 6) break;
  }
  return out;
}

export async function omniboxEntered(
  text: string,
  disposition: string,
  openPopupOn: (route: Omit<PopupRoute, 'at'>, incognito?: boolean) => void,
): Promise<void> {
  if (/^https?:\/\//i.test(text) && text !== UNLOCK_SUGGESTION) {
    if (disposition === 'currentTab') await browser.tabs.update({ url: text });
    else await browser.tabs.create({ url: text, active: disposition === 'newForegroundTab' });
    return;
  }
  openPopupOn({ view: 'search', url: '', query: text === UNLOCK_SUGGESTION ? '' : text });
}
