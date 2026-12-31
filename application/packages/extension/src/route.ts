/**
 * A view the popup should open on, left by a context-menu item, the address
 * bar or a shortcut: Add login, the generator, the search with a query, or
 * New note with text to start from. Session storage only, read once.
 */
import { browser } from 'wxt/browser';

export const ROUTE_KEY = 'popupRoute';

export interface PopupRoute {
  view: 'addLogin' | 'editLogin' | 'viewItem' | 'generator' | 'search' | 'note' | 'saveTabs' | 'clip' | 'clipPicked';
  /** The page the menu was opened on: a popup that falls back to a window
   *  has no active tab of its own. */
  url: string;
  /** The address alone cannot distinguish two tabs on the same page. */
  tabId?: number;
  /** The words to search for with `search`; the text to start from with `note`;
   *  `'selected'` with `saveTabs` to pre-filter to highlighted tabs. */
  query?: string;
  /** Target vault item id when opening `viewItem` or `editLogin`. */
  itemId?: string;
  at: number;
}

/** The route left in the last few seconds, cleared as it is read. */
export async function takeRoute(): Promise<PopupRoute | null> {
  const got = (await browser.storage.session.get(ROUTE_KEY))[ROUTE_KEY] as PopupRoute | undefined;
  if (!got) return null;
  await browser.storage.session.remove(ROUTE_KEY);
  return Date.now() - got.at < 15_000 ? got : null;
}
