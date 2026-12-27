import { createContext, type ComponentType, type ReactNode, type RefObject } from 'react';
import type { IconProps } from './icons';
import { foldForMatch, textTermsMatcher, type TextMatch } from './textMatch';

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
  /** Running it keeps Ninja open: a switch of space changes what its rows hold. */
  stay?: boolean;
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

// An exact name wins even after repeated picks of a longer one. A description
// is a fallback, so it cannot displace a match in the label.
export function commandScore(m: { rank: TextMatch['rank']; exactPhrase?: boolean } | null, exact: boolean): number {
  if (!m) return 0;
  if (exact) return 5;
  if (m.exactPhrase === false) return m.rank >= 2 ? 3 : 2;
  return m.rank === 3 ? 4 : m.rank === 2 ? 3 : 1;
}

export function rankEntries(entries: PaletteEntry[], query: string, learned?: (id: string) => number) {
  const q = foldForMatch(query.trim());
  const match = q ? textTermsMatcher(query) : null;
  return entries.flatMap((entry) => {
    const m = match?.(entry.label) ?? null;
    const alias = entry.match && match ? match(entry.match) : null;
    if (match && !m && !alias) {
      if (q.length < 3 || entry.group !== 'features' || !entry.detail || !match(entry.label + ' ' + entry.detail)) return [];
    }
    const score = Math.max(
      commandScore(m, !!m && foldForMatch(entry.label) === q),
      commandScore(alias, !!alias && foldForMatch(entry.match!) === q),
    );
    // A partial theme name like "Spellbook" should not outrank a spell check command.
    const partialTheme = match && entry.group === 'themes' && score < 5 && !q.includes(' ');
    // Keep Delete and Empty Trash out of the lead on broad prefixes like ">e".
    const partialDelete = (entry.id === 'cmd:emptyTrash' || entry.id === 'cmd:moveToTrash') && score < 5;
    return [{ entry, m, score: partialDelete ? 0 : partialTheme ? 1 : score, weight: match ? learned?.(entry.id) ?? 0 : 0 }];
  }).sort((a, b) => b.score - a.score || b.weight - a.weight || GROUP_ORDER.indexOf(a.entry.group) - GROUP_ORDER.indexOf(b.entry.group));
}

export function matchEntries(entries: PaletteEntry[], query: string, learned?: (id: string) => number): PaletteEntry[] {
  return rankEntries(entries, query, learned).map(({ entry }) => entry);
}
