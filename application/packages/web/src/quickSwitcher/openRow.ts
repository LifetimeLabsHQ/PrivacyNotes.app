import type { Dispatch, SetStateAction } from 'react';
import type { HelpArticle } from '../helpSearch';
import type { CommonT, QuickSwitcherProps, Row, ShellT } from './types';
import { PREFIX_OF } from './types';
import { CALCULATE_PREFIX, CREATE_PREFIX, HELP_PREFIX } from '../switcherQuery';
import { activeLocale } from '../i18n';
import { generateLorem } from '../loremIpsum';
import { helpPath } from '../localeRoutes';
import { openExternal } from '../openExternal';
import { webSearchUrl } from '../webSearch';
import { siteHref } from '../siteLinks';
import { notePick, noteRecentCommand } from '../ninjaFeatures';

export type OpenRowContext = {
  isolated?: boolean;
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
  textTools: QuickSwitcherProps['textTools'];
  enterSubmenu: (label: string, index: number) => void;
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
    isolated = false,
    rows, query, q, isTouch, keyboardUp, forceNewTab, canOpenInTab, t, tShell,
    linkAt, hideKeyboard, setQuery, setActive, setCreatingFilter, setHelpPreviewStack,
    quickAdd, onGoToDay, onCountDays, textTools, enterSubmenu, onOpen, onEditLink, onOpenFile, onOpenMarkdown,
    filters, listSearch, onOpenSetting, onClose,
  } = ctx;
  const row = rows[i];
  if (!row || (row.kind === 'calculation' && !textTools)) return;
  if (row.kind === 'action' && row.item.submenu) {
    enterSubmenu(row.label, i);
    return;
  }
  if (row.kind === 'formula') {
    setQuery(CALCULATE_PREFIX + row.expression);
    setActive(0);
    return;
  }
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
  // A switch of space leaves Ninja open on an empty field: its rows are the new space's.
  if (row.kind === 'command' && row.entry.stay) {
    if (!isolated) {
      noteRecentCommand(row.entry.id);
      notePick(`>${row.entry.id}`);
    }
    row.entry.run();
    setQuery('');
    setActive(0);
    return;
  }
  // The query and calendar prefill are the retry draft until filing succeeds.
  if (row.kind === 'create' || row.kind === 'appendNew') {
    const started = row.kind === 'create'
      ? quickAdd!.onCreate(row.parsed, row.type)
      : quickAdd!.onAppendNew(row.title, row.lines);
    if (started === false) return;
    if (!isolated && row.kind === 'create' && row.learn) notePick(`+${row.type}`);
    onClose();
    return;
  }
  if (row.kind === 'newFilter' && row.scope === 'folders') {
    if (filters?.onCreateFolder && filters.onCreateFolder(row.name) !== false) onClose();
    return;
  }
  if (row.kind === 'lorem' && row.action === 'create') {
    if (textTools?.onCreate && textTools.onCreate(generateLorem(row.spec), t('ninja.features.lorem.label')) !== false) onClose();
    return;
  }
  const link = linkAt(i);
  onClose();
  if (row.kind === 'action') row.item.onSelect();
  else if (row.kind === 'day') onGoToDay!(row.day);
  else if (row.kind === 'count') onCountDays!(row.from, row.to);
  else if (row.kind === 'calculation') {
    if (row.action === 'copy') textTools!.onCopy(row.result, tShell('vaultItem.copied'));
    else textTools!.onInsert(row.result);
  }
  else if (row.kind === 'lorem') {
    const text = generateLorem(row.spec);
    const amount = row.spec.unit === 'words'
      ? t('editor:wordCount.words', { count: row.spec.count, formatted: String(row.spec.count) })
      : t(`ninja.lorem.${row.spec.unit}`, { count: row.spec.count });
    if (row.action === 'copy') textTools!.onCopy(text, t('ninja.lorem.copied', { amount }));
    else textTools!.onInsert(text);
  }
  else if (row.kind === 'append') quickAdd!.onAppend(row.n, row.lines, row.asTasks);
  else if (row.kind === 'make') quickAdd!.makers[row.maker.id]?.(row.text);
  else if (row.kind === 'text' && row.blobId && !((inTab || forceNewTab) && canOpenInTab)) {
    onOpenFile({ noteId: row.n.id, uuid: row.blobId });
  }
  else if (link && (row.kind === 'item' || (row.kind === 'text' && !row.blobId)) && !(inTab || forceNewTab)) {
    if (edit && onEditLink) onEditLink(row.n);
    else openExternal(link, { browser: true });
  }
  else if (row.kind === 'text') onOpen(row.n, (inTab || forceNewTab) && canOpenInTab);
  else if (row.kind === 'item') onOpen(row.n, (inTab || forceNewTab) && canOpenInTab);
  else if (row.kind === 'file') onOpenFile(row.f);
  else if (row.kind === 'markdown') onOpenMarkdown?.(row.e);
  else if (row.kind === 'command') {
    if (!isolated) {
      noteRecentCommand(row.entry.id);
      notePick(`>${row.entry.id}`);
    }
    row.entry.run();
  }
  else if (row.kind === 'tag') filters!.onTag(row.tag);
  else if (row.kind === 'untagged') filters!.untagged!.onPick();
  else if (row.kind === 'folder') filters!.onFolder(row.id);
  else if (row.kind === 'newFilter') filters?.onCreateTag?.(row.name);
  else if (row.kind === 'search') listSearch!.run(q, row.everything);
  else if (row.kind === 'webSearch') openExternal(webSearchUrl(row.query), { browser: true });
  else if (row.kind === 'helpHit') openExternal(siteHref(`${helpPath(activeLocale())}/${row.hit.id}`));
  else if (row.kind === 'helpExternal') {
    const base = helpPath(activeLocale());
    openExternal(siteHref(row.query ? `${base}?q=${encodeURIComponent(row.query)}` : base));
  }
  // The help center is a site, not a pane, as it is in the settings rail.
  else if (row.hit.entry.section === 'help') openExternal(siteHref(helpPath(activeLocale())));
  else onOpenSetting?.(row.hit.entry);
}
