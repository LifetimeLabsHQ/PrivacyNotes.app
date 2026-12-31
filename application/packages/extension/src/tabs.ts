import { pageAlias } from './pageAlias';
import { browser, type Browser } from 'wxt/browser';
import { clippable } from './clipping';

/** Normalized dedupe key for Save open tabs: strips `www.`, trailing slashes,
 *  and plain in-page section anchors (`#top`), while keeping non-default ports
 *  and SPA hash routes (`#/inbox`, `#!/projects/1`) distinct so separate local
 *  apps or client-routed views are never collapsed or closed unsaved. */
export function tabDedupeKey(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return pageAlias(u);
  } catch {
    return '';
  }
}

/** How long a fill click is ignored after the window's page changed, so a
 *  click aimed at the old list never fills the new one. */
export const PAGE_SWAP_SETTLE_MS = 500;

/** The site the window now names when its tab moved from `shown` to `next`:
 *  the new host when the origin changed, null when it did not (the same
 *  page, a new path, or no address to read). */
export function siteMovedTo(shown: string, next: string | undefined): string | null {
  if (!next || next === shown) return null;
  try {
    const a = new URL(next);
    if (a.protocol !== 'http:' && a.protocol !== 'https:') return null;
    try {
      if (new URL(shown).origin === a.origin) return null;
    } catch {
      // Nothing shown before: any web page is a move.
    }
    return a.hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export async function currentWindowPrivate(): Promise<boolean | undefined> {
  if (!browser.windows?.getCurrent) return browser.extension?.inIncognitoContext ?? false;
  return (await browser.windows.getCurrent().catch(() => undefined))?.incognito;
}

/** The tab in front in the window the person used last. When the focused
 *  window is one of the extension's own popup windows (`popup.html?window=1`
 *  or Firefox's biometric window), fall back to the active tab of a normal
 *  browser window so Fill, Clip and menus still see the web page behind it. */
export async function activeTab(): Promise<Browser.tabs.Tab | undefined> {
  const incognito = await currentWindowPrivate();
  if (incognito === undefined) return undefined;
  const [tab] = (await browser.tabs.query({ active: true, lastFocusedWindow: true })).filter((t) => (t.incognito ?? false) === incognito);
  const own = browser.runtime?.getURL?.('/');
  if (!tab || (own && tab.url?.startsWith(own))) {
    const tabParam = new URLSearchParams(globalThis.location?.search ?? '').get('tab');
    const hintedId = tabParam && /^\d+$/.test(tabParam) ? Number(tabParam) : null;
    if (hintedId !== null) {
      const hinted = await browser.tabs.get(hintedId).catch(() => null);
      if (hinted && (hinted.incognito ?? false) === incognito && (!own || !hinted.url?.startsWith(own))) {
        return hinted;
      }
    }
    const normal = await browser.tabs.query({ active: true, windowType: 'normal' }).catch(() => []);
    const web = normal
      .filter((t) => t.incognito === incognito && (!own || !t.url?.startsWith(own)))
      .sort((a, b) => ((b as { lastAccessed?: number }).lastAccessed ?? 0) - ((a as { lastAccessed?: number }).lastAccessed ?? 0));
    if (web[0]) return web[0];
  }
  return tab;
}

/** One entry in the Save tabs checklist. Identical URLs open twice in
 *  the same window collapse into one entry while keeping every non-pinned tab
 *  id so "Close saved tabs" closes every copy safely. */
interface WindowTabItem {
  /** Normalized dedupe key (`tabDedupeKey(url)`). */
  key: string;
  url: string;
  title: string;
  /** True when every open copy of this URL in the window is pinned. */
  pinned: boolean;
  /** Non-pinned IDs at this exact address to close if the user ticks "Close saved tabs". */
  closableTabIds: number[];
  /** Browser tab group title when the tab belongs to a named group. */
  groupTitle?: string;
}

export interface WindowTabsSnapshot {
  windowId: number | null;
  incognito: boolean;
  tabs: WindowTabItem[];
  collapsedCount: number;
  hasGroups: boolean;
}

export interface RawWindowTab {
  id?: number;
  url?: string;
  title?: string;
  pinned?: boolean;
  highlighted?: boolean;
  groupId?: number;
  windowId?: number;
}

/** Pure tab-list normalizer for Save tabs: filters to clippable http(s)
 *  tabs, optionally narrows to highlighted tabs when 2+ are selected, and
 *  collapses duplicate URLs open in the same window. */
export function collapseWindowTabs(
  rawTabs: readonly RawWindowTab[],
  groupTitles: ReadonlyMap<number, string>,
  onlyHighlighted = false,
): Omit<WindowTabsSnapshot, 'windowId' | 'incognito'> {
  const highlighted = onlyHighlighted ? rawTabs.filter((t) => t.highlighted === true) : [];
  const source = onlyHighlighted && highlighted.length > 1 ? highlighted : rawTabs;
  const byKey = new Map<string, WindowTabItem>();
  const tabs: WindowTabItem[] = [];
  let collapsedCount = 0;
  let hasGroups = false;

  for (const raw of source) {
    const url = raw.url;
    if (!url || !clippable(url)) continue;
    const key = tabDedupeKey(url) || url;
    const pinned = raw.pinned === true;
    const groupTitle =
      typeof raw.groupId === 'number' && raw.groupId >= 0
        ? groupTitles.get(raw.groupId)?.trim() || undefined
        : undefined;
    if (groupTitle) hasGroups = true;

    const existing = byKey.get(key);
    if (existing) {
      collapsedCount += 1;
      if (url === existing.url && !pinned && typeof raw.id === 'number') existing.closableTabIds.push(raw.id);
      if (!pinned) existing.pinned = false;
      if (!existing.groupTitle && groupTitle) existing.groupTitle = groupTitle;
      continue;
    }

    const item: WindowTabItem = {
      key,
      url,
      title: (raw.title ?? '').trim(),
      pinned,
      closableTabIds: !pinned && typeof raw.id === 'number' ? [raw.id] : [],
      ...(groupTitle ? { groupTitle } : {}),
    };
    byKey.set(key, item);
    tabs.push(item);
  }

  return { tabs, collapsedCount, hasGroups };
}

/** Read all clippable web tabs (and named tab groups) in the popup's window
 *  (falling back to the last focused window when opened in a standalone popup).
 *  Uses existing http/https host access - no `tabs` permission prompt needed. */
export async function listWindowTabs(onlyHighlighted = false): Promise<WindowTabsSnapshot> {
  const incognito = await currentWindowPrivate();
  if (incognito === undefined) return { windowId: null, incognito: false, tabs: [], collapsedCount: 0, hasGroups: false };
  const inWindowMode = (tab: Browser.tabs.Tab) => tab.incognito === incognito;
  let rawTabs = (await browser.tabs.query({ currentWindow: true })).filter(inWindowMode);
  if (!rawTabs.some((t) => clippable(t.url))) {
    const fallback = (await browser.tabs.query({ lastFocusedWindow: true })).filter(inWindowMode);
    if (fallback.some((t) => clippable(t.url))) {
      rawTabs = fallback;
    } else {
      // Standalone popup windows (`?window=1`) are both currentWindow and
      // lastFocusedWindow; pick the most recently used normal browser window.
      const normal = (await browser.tabs.query({ windowType: 'normal' }).catch(() => [])).filter(inWindowMode);
      const web = normal
        .filter((t) => clippable(t.url) && typeof t.windowId === 'number')
        .sort((a, b) => ((b as { lastAccessed?: number }).lastAccessed ?? 0) - ((a as { lastAccessed?: number }).lastAccessed ?? 0));
      const targetWin = web[0]?.windowId;
      if (targetWin !== undefined) {
        rawTabs = normal.filter((t) => t.windowId === targetWin);
      }
    }
  }
  const windowId = rawTabs.find((t) => typeof t.windowId === 'number')?.windowId ?? null;
  const groupTitles = new Map<number, string>();
  try {
    const api = (browser as unknown as {
      tabGroups?: { query?: (q: { windowId?: number }) => Promise<Array<{ id: number; title?: string }>> };
    }).tabGroups;
    if (api?.query && windowId !== null) {
      const groups = await api.query({ windowId });
      for (const g of groups) {
        const clean = g.title?.trim();
        if (clean) groupTitles.set(g.id, clean);
      }
    }
  } catch {
    // Older browsers or profiles without tabGroups fall back cleanly to no groups.
  }
  const collapsed = collapseWindowTabs(rawTabs as RawWindowTab[], groupTitles, onlyHighlighted);
  return { windowId, incognito, ...collapsed };
}

/** Close checked non-pinned tabs after their sealed batch is safely stored.
 *  Never closes pinned tabs; opens a fresh tab first if closing every tab in
 *  the window so the browser window stays alive. */
export async function closeSavedTabs(saved: readonly WindowTabItem[], windowId: number | null): Promise<void> {
  const want = new Map<number, string>();
  for (const item of saved) for (const id of item.closableTabIds) want.set(id, item.url);
  if (!want.size || windowId === null) return;
  const read = () => browser.tabs.query({ windowId }).catch(() => []);
  const matching = (tabs: Browser.tabs.Tab[]) => tabs.flatMap((tab) => {
    if (tab.id == null || !tab.url || tab.pinned || tab.pendingUrl) return [];
    return want.get(tab.id) === tab.url ? [tab.id] : [];
  });
  const current = await read();
  let toClose = matching(current);
  if (!toClose.length) return;
  if (toClose.length === current.length) {
    const spare = await browser.tabs.create({ windowId, active: true }).catch(() => null);
    if (!spare) return;
    toClose = matching(await read());
  }
  if (toClose.length) await browser.tabs.remove(toClose).catch(() => undefined);
}
