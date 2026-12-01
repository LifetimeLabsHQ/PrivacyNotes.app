import { browser, type Browser } from 'wxt/browser';
import { clippable } from './clipping';
import { addressKey } from './match';

/** The tab in front in the window the person used last. */
export function activeTab(): Promise<Browser.tabs.Tab | undefined> {
  return browser.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => tab);
}

/** One entry in the Save tabs checklist (#998). Identical URLs open twice in
 *  the same window collapse into one entry while keeping every non-pinned tab
 *  id so "Close saved tabs" closes every copy safely. */
interface WindowTabItem {
  /** Normalized dedupe key (`addressKey(url)`). */
  key: string;
  url: string;
  title: string;
  /** True when every open copy of this URL in the window is pinned. */
  pinned: boolean;
  /** Non-pinned browser tab ids to close if the user ticks "Close saved tabs". */
  closableTabIds: number[];
  /** Browser tab group title when the tab belongs to a named group. */
  groupTitle?: string;
}

export interface WindowTabsSnapshot {
  windowId: number | null;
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

/** Pure tab-list normalizer for Save tabs (#998): filters to clippable http(s)
 *  tabs, optionally narrows to highlighted tabs when 2+ are selected, and
 *  collapses duplicate URLs open in the same window. */
export function collapseWindowTabs(
  rawTabs: readonly RawWindowTab[],
  groupTitles: ReadonlyMap<number, string>,
  onlyHighlighted = false,
): Omit<WindowTabsSnapshot, 'windowId'> {
  const highlighted = onlyHighlighted ? rawTabs.filter((t) => t.highlighted === true) : [];
  const source = onlyHighlighted && highlighted.length > 1 ? highlighted : rawTabs;
  const byKey = new Map<string, WindowTabItem>();
  const tabs: WindowTabItem[] = [];
  let collapsedCount = 0;
  let hasGroups = false;

  for (const raw of source) {
    const url = raw.url;
    if (!url || !clippable(url)) continue;
    const key = addressKey(url) || url;
    const pinned = raw.pinned === true;
    const groupTitle =
      typeof raw.groupId === 'number' && raw.groupId >= 0
        ? groupTitles.get(raw.groupId)?.trim() || undefined
        : undefined;
    if (groupTitle) hasGroups = true;

    const existing = byKey.get(key);
    if (existing) {
      collapsedCount += 1;
      if (!pinned && typeof raw.id === 'number') existing.closableTabIds.push(raw.id);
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
  let rawTabs = await browser.tabs.query({ currentWindow: true });
  if (!rawTabs.some((t) => clippable(t.url))) {
    const fallback = await browser.tabs.query({ lastFocusedWindow: true });
    if (fallback.some((t) => clippable(t.url))) rawTabs = fallback;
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
  return { windowId, ...collapsed };
}

/** Close checked non-pinned tabs after their sealed batch is safely stored.
 *  Never closes pinned tabs; opens a fresh tab first if closing every tab in
 *  the window so the browser window stays alive. */
export async function closeSavedTabs(tabIds: readonly number[], windowId: number | null): Promise<void> {
  if (!tabIds.length) return;
  const want = new Set(tabIds);
  const current = windowId !== null
    ? await browser.tabs.query({ windowId }).catch(() => [])
    : await browser.tabs.query({ lastFocusedWindow: true }).catch(() => []);
  const toClose = current
    .filter((t) => typeof t.id === 'number' && want.has(t.id) && !t.pinned)
    .map((t) => t.id!);
  if (!toClose.length) return;
  if (current.length > 0 && toClose.length >= current.length) {
    await browser.tabs.create(windowId !== null ? { windowId, active: true } : { active: true }).catch(() => undefined);
  }
  await browser.tabs.remove(toClose).catch(() => undefined);
}
