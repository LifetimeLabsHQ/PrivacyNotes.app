import type { ReactNode } from 'react';

export type SettingsCategory = {
  id: string;
  label: string;
  /** The pane's headline, when it says more than the short label. */
  title?: string;
  icon: ReactNode;
  /** Optional status dot on the icon with this hover tooltip (e.g. "Update available" on About). */
  badgeTip?: string;
  /**
   * Turns the row into an external link instead of a pane: it opens in a new
   * tab (the system browser on desktop, via App.tsx's opener interceptor),
   * never becomes the active selection. Use `siteHref()` so the URL is absolute off the web.
   * `render` is ignored when this is set.
   */
  href?: string;
  /**
   * Renders the pane body. Required unless `href` is set. `navigate` opens
   * a sibling category from inside a pane, on one of its inner tabs when
   * `tab` is given, which is how a pane can carry a link to another pane
   * without knowing the shell. `initialTab` is the inner tab a search result
   * or a `navigate` points at; the pane opens on it.
   */
  render?: (tools: { navigate: (id: string, tab?: string, settingId?: string) => void; initialTab?: string }) => ReactNode;
};

export type SettingsShellProps = {
  categories: SettingsCategory[];
  /**
   * Deep-link target. Opens this category's detail instead of the overview.
   */
  initialCategory?: string;
  /**
   * A row inside `initialCategory` to land on, the way a search result does:
   * the pane opens on the row's tab and the row flashes. The quick switcher
   * opens a setting this way. `flash: false` opens the tab without the
   * flash, for a door that lands on a whole tab rather than one row.
   */
  initialSetting?: { id: string; tab?: string; flash?: boolean };
  bind?: import('./userSettings').BindSetting;
  overview?: { usedBytes: number; maxBytes?: number; isPro: boolean; localOnly: boolean };
  footer?: ReactNode;
  /** Escape dismisses a standalone pane opened from a contextual shortcut. */
  solo?: boolean;
  onClose: () => void;
};
