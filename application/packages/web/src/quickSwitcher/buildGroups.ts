import type { LocalNote } from '../db';
import type { PaletteEntry } from '../commandPalette';
import type { CommonT, Group, QuickSwitcherProps, Row, ShellT } from './types';
import { COMMAND_PREFIX, GROUP_ORDER, matchEntries } from '../commandPalette';
import { FOLDER_PREFIX, TAG_PREFIX } from '../switcherQuery';
import { foldForMatch } from '../textMatch';
import { rowScore } from './commandRows';
import { webSearchQuery } from '../webSearch';

export function buildGroups(args: {
  commandMode: boolean;
  helpMode: boolean;
  helpRows: Row[];
  scope: 'tags' | 'folders' | null;
  creatingFilter: boolean;
  q: string;
  items: Row[];
  tagRows: Row[];
  folderRows: Row[];
  newFilterRows: Row[];
  commandRows: Row[];
  themeRows: Row[];
  themesAsked: boolean;
  recentRows: Row[];
  topRows: Row[];
  entries: PaletteEntry[];
  settings: Row[];
  t: CommonT;
  tShell: ShellT;
  createRows: Row[];
  exampleRows: Row[];
  syntaxRows: Row[];
  creating: boolean;
  actionsFor: { n: LocalNote; submenu?: string } | null;
  actionRows: Row[];
  titleOf: QuickSwitcherProps['titleOf'];
  dayRows: Row[];
  countRows: Row[];
  loremRows: Row[];
  appendRows: Row[];
  textRows: Row[];
  otherRows: Row[];
  /** The space the Create rows file into, named in their header. */
  landing: { name: string; named: boolean } | undefined;
  makeRows: Row[];
  webAddress: string | null;
  append: { text: string; target: string } | null;
  createText: string;
}): Group[] {
  const {
    commandMode, helpMode, helpRows, scope, creatingFilter, q, items, tagRows, folderRows, newFilterRows,
    commandRows, themeRows, themesAsked, recentRows, topRows, entries, settings, t, tShell, createRows,
    exampleRows, syntaxRows, creating, actionsFor, actionRows, titleOf, dayRows, countRows, loremRows,
    appendRows, textRows, otherRows, landing, makeRows, webAddress, append, createText,
  } = args;
  if (helpMode) {
    return helpRows.length ? [{ header: t('notes:settings.helpLabel'), rows: helpRows }] : [];
  }
  if (commandMode && q) {
    // Keep the ranking across groups. A weak hit must not jump the queue
    // just because it belongs to the same group as the first result.
    const named = new Set(commandRows.flatMap((r) => r.kind === 'command' ? [foldForMatch(r.entry.label)] : []));
    const rows = [...commandRows, ...actionRows, ...settings.filter((r) => r.kind === 'setting' && !named.has(foldForMatch(r.hit.label)))];
    rows.sort((a, b) => rowScore(b) - rowScore(a));
    return rows.length ? [{ rows }] : [];
  }
  if (commandMode) {
    const recent = new Set(recentRows.map((r) => (r.kind === 'command' ? r.entry.id : '')));
    return [
      { header: t('quickSwitcher.recent'), rows: recentRows },
      ...GROUP_ORDER.map((g) => ({
        header: t(`palette.groups.${g}`),
        rows: commandRows.filter((r) => r.kind === 'command' && r.entry.group === g && !recent.has(r.entry.id)),
      })),
    ].filter((g) => g.rows.length);
  }
  const top = new Set(topRows);
  const tagGroup: Group = { header: t('shell:tagsRail.tags'), rows: tagRows.filter((r) => !top.has(r)), only: { prefix: TAG_PREFIX, label: t('quickSwitcher.showOnlyTags') } };
  const folderGroup: Group = { header: t('quickSwitcher.folders'), rows: folderRows.filter((r) => !top.has(r)), only: { prefix: FOLDER_PREFIX, label: t('quickSwitcher.showOnlyFolders') } };
  if (scope) {
    const found = { ...(scope === 'tags' ? tagGroup : folderGroup), only: undefined };
    const make = { header: tShell('quickAdd.group'), rows: newFilterRows };
    return (creatingFilter ? [make, found] : [found, make]).filter((g) => g.rows.length);
  }
  if (actionsFor) return [{ header: [actionsFor.submenu, titleOf(actionsFor.n)].filter(Boolean).join(' · '), rows: actionRows }];
  // A web address gets a group of its own above Create, which says what
  // the two rows are for; each row says what it keeps.
  // A login saves a site's address too, so it joins them, after the two
  // a link is mostly typed for: Enter still makes the bookmark.
  const linkRows = webAddress
    ? [
        ...makeRows.filter((r) => r.kind === 'make' && r.maker.takes === 'url'),
        ...makeRows.filter((r) => r.kind === 'make' && r.maker.id === 'login'),
      ]
    : [];
  // The way to ">>" where it is needed: typed text in the quick add, with
  // no ">>" yet, ends with a row that types it.
  const hint: Row[] = creating && q && !append && !webAddress ? [{ kind: 'appendHint', text: createText }] : [];
  // These rows open empty forms, so keep only matching forms once the user types.
  const doors: Row[] = creating && !append && !webAddress
    ? matchEntries(entries.filter((e) => e.inCreate), q).map((entry): Row => ({ kind: 'command', entry, m: null }))
    : [];
  const made = [...makeRows.filter((r) => !linkRows.includes(r)), ...doors, ...hint];
  const correction = textRows[0]?.kind === 'text' && textRows[0].correction;
  const header = landing ? `${tShell('quickAdd.group')} · ${landing.name}` : tShell('quickAdd.group');
  // Words that name a space file only the rows that read them: the New menu's
  // kinds take the text as a name and stay in the open space, under a rule of their own.
  const create: Group[] = landing?.named ? [{ header, rows: createRows }, { rows: made }] : [{ header, rows: [...createRows, ...made] }];
  // Asked for by the word ("theme"), the themes come right after the best match.
  const themeGroup: Group = { header: t('palette.groups.themes'), rows: themeRows.filter((r) => !top.has(r)), only: { prefix: COMMAND_PREFIX, label: t('ninja.allThemes') } };
  // A Features row and its settings section share a name: the row shows once.
  const commandNames = new Set([...topRows, ...commandRows, ...themeRows].flatMap((r) => (r.kind === 'command' ? [foldForMatch(r.entry.label)] : [])));
  const settingRows = settings.filter((r) => !top.has(r) && !(r.kind === 'setting' && commandNames.has(foldForMatch(r.hit.label))));
  return [
    {
      header: t('ninja.topHit'), rows: topRows,
      only: topRows[0]?.kind === 'folder' ? folderGroup.only : topRows[0]?.kind === 'tag' ? tagGroup.only : undefined,
    },
    ...(themesAsked ? [themeGroup] : []),
    { header: t('ninja.features.lorem.label'), rows: loremRows },
    // A date alone: the day first, before any title that holds the word.
    { header: t('quickSwitcher.goToDay'), rows: dayRows },
    { header: tShell('calendar.count.tool'), rows: countRows },
    // With ">>", with or without the "+": the items the text can go into.
    { header: tShell('quickAdd.addTo'), rows: appendRows },
    // Under an empty quick add: Create, then what it reads, then the recent items.
    ...(creating
      ? [{ header: tShell('quickAdd.linkGroup'), rows: linkRows }, ...create, { header: tShell('quickAdd.examplesGroup'), rows: exampleRows }, { header: tShell('quickAdd.syntax.group'), rows: syntaxRows }]
      : []),
    { header: q ? (creating || dayRows.length || countRows.length || loremRows.length ? tShell('quickAdd.items') : undefined) : t('quickSwitcher.recent'), rows: items },
    { header: correction ? t('notes:search.closeMatches', { words: correction }) : t('quickSwitcher.inText'), rows: textRows },
    { header: t('quickSwitcher.otherSpaces'), rows: otherRows },
    tagGroup,
    folderGroup,
    { header: t('palette.label'), rows: commandRows.filter((r) => !top.has(r)), only: { prefix: COMMAND_PREFIX, label: t('quickSwitcher.showOnlyCommands') } },
    { header: t('shell:contextMenu.settings'), rows: settingRows },
    // Found by a name, the themes follow the settings ("dark" finds Mode first).
    ...(themesAsked ? [] : [themeGroup]),
    // Explicit under the hits: Enter on a hit still opens the hit.
    ...(creating ? [] : create),
    // Quiet door into offline Help search under everything personal.
    { header: t('notes:settings.helpLabel'), rows: !creating && !append && q ? [{ kind: 'helpSwitch' as const, query: q }] : [] },
    // The typed words in the browser's search, last, as Alfred offers it.
    { header: undefined, rows: !creating && !append && webSearchQuery(q) ? [{ kind: 'webSearch' as const, query: webSearchQuery(q) }] : [] },
  ].filter((g) => g.rows.length);
}

// "Search everything" is always offered in jump mode; in Help mode the
// fallback link to the Help center (with ?q= prefilled) stays pinned here.
export function buildPinnedRows(
  helpMode: boolean,
  q: string,
  searchRow: boolean,
  listSearch: QuickSwitcherProps['listSearch'],
): Row[] {
  return helpMode
    ? [{ kind: 'helpExternal', query: q }]
    : searchRow
      ? [{ kind: 'search', everything: true }, ...(listSearch!.scoped ? [{ kind: 'search', everything: false } as Row] : [])]
      : [];
}
