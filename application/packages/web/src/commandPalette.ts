import { createContext, type ComponentType, type ReactNode, type RefObject } from 'react';
import type { IconProps } from './icons';
import { textMatcher } from './textMatch';

/**
 * Command mode: ">" in the quick switcher lists the commands by name in the
 * reader's language; Enter runs one. Every command reachable from a key is
 * here, so a browser, which keeps some keys, still reaches them.
 */

export type PaletteGroup = 'features' | 'new' | 'goTo' | 'commands' | 'themes';

export type PaletteEntry = {
  id: string;
  group: PaletteGroup;
  label: string;
  /** The key that runs it on this device, if any: "⇧⌘M", "Ctrl+Shift+M". */
  keys?: string;
  /** The row's icon in the switcher; a group icon stands in when absent. */
  icon?: ComponentType<IconProps>;
  /** A ready-made glyph instead, as the New menu draws it (sized by the switcher). */
  glyph?: ReactNode;
  /** A line under the label: what a feature does, or a theme's mode. */
  detail?: string;
  /** The text the query matches, when it is not the label alone. */
  match?: string;
  /** Behind Pro: the row wears the Pro mark and still opens its target. */
  pro?: boolean;
  /** Set now, as a check mark says: the theme on screen. */
  checked?: boolean;
  /** Also a Create row of the quick add ("+"). */
  inCreate?: boolean;
  run: () => void;
};

export type CommandPaletteContextValue = {
  /** The one field that offers command mode: the app's list search. */
  searchInputRef: RefObject<HTMLInputElement | null>;
  /** Opens the quick switcher in command mode, optionally prefilled with a query. */
  openCommands: (seed?: string) => void;
  /** Opens the quick switcher; the list header's button below lg calls it. */
  openSwitcher: () => void;
};

export const CommandPaletteContext = createContext<CommandPaletteContextValue | null>(null);

/** The prefix that turns the quick switcher (and the list search) into command mode. */
export const COMMAND_PREFIX = '>';

export const GROUP_ORDER: PaletteGroup[] = ['features', 'commands', 'new', 'goTo', 'themes'];

/**
 * The order the command-mode groups show in: the group of the best match
 * first, so ">Trash" leads with Go to: Trash rather than Empty Trash.
 * `found` is a `matchEntries` result, which an
 * empty query sorts by GROUP_ORDER; a group with no match keeps its place.
 */
export function groupOrderFor(found: PaletteEntry[]): PaletteGroup[] {
  const seen = [...new Set(found.map((e) => e.group))];
  return [...seen, ...GROUP_ORDER.filter((g) => !seen.includes(g))];
}

/**
 * The entries that match the query, best match first, then in list order.
 * `learned` weighs an entry by how much it was picked (readPicks in
 * ninjaFeatures.ts): among equal matches the one picked more leads, so "New
 * note" rises above "New medication" for a reader who makes notes.
 */
export function matchEntries(entries: PaletteEntry[], query: string, learned?: (id: string) => number): PaletteEntry[] {
  const q = query.trim();
  const byGroup = (a: PaletteEntry, b: PaletteEntry) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group);
  if (!q) return [...entries].sort(byGroup);
  const match = textMatcher(q);
  return entries
    .map((entry, i) => ({ entry, i, m: match(entry.match ?? entry.label), w: learned?.(entry.id) ?? 0 }))
    .filter((x) => x.m)
    .sort((a, b) => b.m!.rank - a.m!.rank || b.w - a.w || byGroup(a.entry, b.entry) || a.i - b.i)
    .map((x) => x.entry);
}
