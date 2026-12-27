import type { ReactNode } from 'react';
import { rankEntries, type PaletteEntry } from '../commandPalette';
import type { SpaceView } from '../spaces';
import type { QuickSwitcherProps, Row, ShellT } from './types';
import { buildItemRows, switcherSearch } from './searchRows';

type Spaces = NonNullable<QuickSwitcherProps['spaces']>;

/** How many title hits of the other spaces show under the open space's rows. */
const OTHER_SPACES_LIMIT = 5;

/** The `id` of a space's row: one per space, so a pick is remembered whichever way it was made. */
const entryId = (space: SpaceView) => `space:${space}`;

/** Every space as its tab draws it: the live ones, then All. */
export function spaceTabs(spaces: Spaces, tShell: ShellT): { id: SpaceView; name: string; hint: string; glyph: ReactNode }[] {
  return [
    ...spaces.live.map((s) => ({ ...s, hint: tShell('spaces.switchToSpace', { space: s.name }) })),
    { id: 'all', name: tShell('spaces.all'), hint: tShell('spaces.switchToAll'), glyph: spaces.allGlyph },
  ];
}

/**
 * The "Switch to" rows of ">" and of a plain query, read on each render: a
 * switch leaves Ninja open, so a list read once would offer the open space.
 * `stay` keeps the box above another app open too.
 */
export function buildSwitchEntries(spaces: Spaces | undefined, tShell: ShellT, stay: boolean): PaletteEntry[] {
  if (!spaces) return [];
  return spaceTabs(spaces, tShell)
    .filter((s) => s.id !== spaces.open)
    .map((s): PaletteEntry => ({ id: entryId(s.id), group: 'goTo', label: s.hint, glyph: s.glyph, stay, run: () => spaces.onSwitch(s.id) }));
}

/** "@": every space by its name, the open one checked. Enter switches and Ninja stays. */
export function buildSpaceRows(spaces: Spaces, text: string, tShell: ShellT): Row[] {
  const entries = spaceTabs(spaces, tShell).map((s): PaletteEntry => ({
    id: entryId(s.id),
    group: 'goTo',
    label: s.id === 'all' ? tShell('spaces.allSpaces') : s.name,
    glyph: s.glyph,
    checked: s.id === spaces.open,
    stay: true,
    run: () => spaces.onSwitch(s.id),
  }));
  return rankEntries(entries, text).map(({ entry, m }): Row => ({ kind: 'command', entry, m }));
}

/**
 * The title hits outside the open space, each with its space: a search in the
 * wrong space still names the item, and opening it switches.
 */
export function buildOtherSpaceRows(args: {
  spaces: Spaces | undefined;
  browse: boolean;
  q: string;
  titleOf: QuickSwitcherProps['titleOf'];
}): Row[] {
  const { spaces, browse, q, titleOf } = args;
  if (!spaces?.others.length || !browse || !q) return [];
  const byId = new Map(spaces.live.map((s) => [s.id, s]));
  return buildItemRows({
    commandMode: false, helpMode: false, scope: null, actionsFor: null, q, itemText: q,
    search: switcherSearch(spaces.others), recentIds: [], titleOf, files: [], markdown: undefined,
  }).slice(0, OTHER_SPACES_LIMIT).flatMap((row): Row[] => {
    const from = row.kind === 'item' ? byId.get(spaces.spaceOf(row.n)) : undefined;
    return row.kind === 'item' && from ? [{ ...row, from: { name: from.name, glyph: from.glyph } }] : [];
  });
}

/**
 * The space the Create rows file into, while Ninja names spaces. `named` when
 * the words say it ("@Recipes", "/Folder"): only the rows the parser reads follow them.
 */
export function landingSpace(spaces: Spaces | undefined, createRows: Row[]): { name: string; named: boolean } | undefined {
  const first = spaces?.tabs ? createRows.find((r) => r.kind === 'create') : undefined;
  if (!spaces || first?.kind !== 'create') return undefined;
  const id = spaces.landsIn(first.parsed);
  const name = spaces.live.find((s) => s.id === id)?.name;
  return name ? { name, named: !!(first.parsed.space || first.parsed.folderId) } : undefined;
}
