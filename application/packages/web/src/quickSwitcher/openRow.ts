import type { Dispatch, SetStateAction } from 'react';
import type { HelpArticle } from '../helpSearch';
import type { CommonT, QuickSwitcherProps, Row, ShellT } from './types';
import { PREFIX_OF } from './types';
import { CREATE_PREFIX, HELP_PREFIX } from '../switcherQuery';
import { activeLocale } from '../i18n';
import { generateLorem } from '../loremIpsum';
import { helpPath } from '../localeRoutes';
import { openExternal } from '../openExternal';
import { webSearchUrl } from '../webSearch';
import { siteHref } from '../siteLinks';
import { notePick, noteRecentCommand } from '../ninjaFeatures';

export type OpenRowContext = {
  rows: Row[];
  query: string;
  q: string;
  isTouch: boolean;
  keyboardUp: boolean;
  forceNewTab: boolean;
  canOpenInTab: boolean;
  t: CommonT;
  tShell: ShellT;
  linkAt: (i: number) => string | null;
  hideKeyboard: () => void;
  setQuery: Dispatch<SetStateAction<string>>;
  setActive: Dispatch<SetStateAction<number>>;
  setCreatingFilter: Dispatch<SetStateAction<boolean>>;
  setHelpPreviewStack: Dispatch<SetStateAction<HelpArticle[]>>;
  quickAdd: QuickSwitcherProps['quickAdd'];
  onGoToDay: QuickSwitcherProps['onGoToDay'];
  onCountDays: QuickSwitcherProps['onCountDays'];
  lorem: QuickSwitcherProps['lorem'];
  onOpen: QuickSwitcherProps['onOpen'];
  onEditLink: QuickSwitcherProps['onEditLink'];
  onOpenFile: QuickSwitcherProps['onOpenFile'];
  onOpenMarkdown: QuickSwitcherProps['onOpenMarkdown'];
  filters: QuickSwitcherProps['filters'];
  listSearch: QuickSwitcherProps['listSearch'];
  onOpenSetting: QuickSwitcherProps['onOpenSetting'];
  onClose: QuickSwitcherProps['onClose'];
};

/** Open a row. A bookmark row opens its link unless `edit` asks for the
 *  bookmark itself, as a tab does. */
export function openSwitcherRow(i: number, inTab: boolean, edit: boolean, ctx: OpenRowContext): void {
  const {
    rows, query, q, isTouch, keyboardUp, forceNewTab, canOpenInTab, t, tShell,
    linkAt, hideKeyboard, setQuery, setActive, setCreatingFilter, setHelpPreviewStack,
    quickAdd, onGoToDay, onCountDays, lorem, onOpen, onEditLink, onOpenFile, onOpenMarkdown,
    filters, listSearch, onOpenSetting, onClose,
  } = ctx;
  const row = rows[i];
  if (!row) return;
  // A syntax row types its example and keeps the quick add open.
  if (row.kind === 'example') {
    setQuery(`${CREATE_PREFIX}${row.text}`);
    setActive(0);
    return;
  }
  // A line that says why nothing can be added: it keeps the switcher open.
  if (row.kind === 'appendNone' || row.kind === 'appendBlocked') return;
  if (row.kind === 'appendHint') {
    setQuery(`${query.trimEnd()} >> `);
    setActive(0);
    return;
  }
  if (row.kind === 'syntax') {
    const insert = tShell(`quickAdd.syntax.${row.id}.insert`);
    setQuery(`${CREATE_PREFIX}${/[#/@]$/.test(insert) ? insert : `${insert} `}`);
    setActive(0);
    return;
  }
  if (row.kind === 'syntaxApps') {
    setQuery(`${CREATE_PREFIX}${tShell('quickAdd.appsHint.sample')}`);
    setActive(0);
    return;
  }
  if (row.kind === 'helpSwitch') {
    setQuery(`${HELP_PREFIX}${row.query}`);
    setActive(0);
    return;
  }
  if (row.kind === 'helpHit' && !edit) {
    if (isTouch || keyboardUp) hideKeyboard();
    setHelpPreviewStack([row.hit]);
    return;
  }
  const typed = row.kind === 'command' ? PREFIX_OF[row.entry.id] : undefined;
  if (typed) {
    setQuery(typed.prefix);
    setCreatingFilter(typed.creating);
    setActive(0);
    return;
  }
  // The box keeps the screen: it hands over before the close, which then
  // neither hides the box nor brings the main window forward (ninjaHost.ts).
  if (row.kind === 'make' && row.maker.id === 'writeNote') {
    quickAdd!.makers.writeNote?.(row.text);
    onClose();
    return;
  }
  const link = linkAt(i);
  onClose();
  if (row.kind === 'action') row.item.onSelect();
  else if (row.kind === 'day') onGoToDay!(row.day);
  else if (row.kind === 'count') onCountDays!(row.from, row.to);
  else if (row.kind === 'lorem') {
    const text = generateLorem(row.spec);
    const amount = row.spec.unit === 'words'
      ? t('editor:wordCount.words', { count: row.spec.count, formatted: String(row.spec.count) })
      : t(`ninja.lorem.${row.spec.unit}`, { count: row.spec.count });
    if (row.action === 'copy') lorem!.onCopy(text, amount);
    else if (row.action === 'insert') lorem!.onInsert(text);
    else lorem!.onCreate(text);
  }
  else if (row.kind === 'append') quickAdd!.onAppend(row.n, row.lines, row.asTasks);
  else if (row.kind === 'appendNew') quickAdd!.onAppendNew(row.title, row.lines);
  else if (row.kind === 'make') quickAdd!.makers[row.maker.id]?.(row.text);
  else if (row.kind === 'text') onOpen(row.n, (inTab || forceNewTab) && canOpenInTab);
  else if (link && row.kind === 'item' && !(inTab || forceNewTab)) {
    if (edit && onEditLink) onEditLink(row.n);
    else openExternal(link, { browser: true });
  } else if (row.kind === 'item') onOpen(row.n, (inTab || forceNewTab) && canOpenInTab);
  else if (row.kind === 'file') onOpenFile(row.f);
  else if (row.kind === 'markdown') onOpenMarkdown(row.e);
  else if (row.kind === 'command') {
    noteRecentCommand(row.entry.id);
    notePick(`>${row.entry.id}`);
    row.entry.run();
  }
  else if (row.kind === 'tag') filters!.onTag(row.tag);
  else if (row.kind === 'untagged') filters!.untagged!.onPick();
  else if (row.kind === 'folder') filters!.onFolder(row.id);
  else if (row.kind === 'newFilter') (row.scope === 'tags' ? filters!.onCreateTag : filters!.onCreateFolder)(row.name);
  else if (row.kind === 'search') listSearch!.run(q, row.everything);
  else if (row.kind === 'create') {
    if (row.learn) notePick(`+${row.type}`);
    quickAdd!.onCreate(row.parsed, row.type);
  }
  else if (row.kind === 'webSearch') openExternal(webSearchUrl(row.query), { browser: true });
  else if (row.kind === 'helpHit') openExternal(siteHref(`${helpPath(activeLocale())}/${row.hit.id}`));
  else if (row.kind === 'helpExternal') {
    const base = helpPath(activeLocale());
    openExternal(siteHref(row.query ? `${base}?q=${encodeURIComponent(row.query)}` : base));
  }
  // The help center is a site, not a pane, as it is in the settings rail.
  else if (row.hit.entry.section === 'help') openExternal(siteHref(helpPath(activeLocale())));
  else onOpenSetting(row.hit.entry);
}
