import { bindingCaps, visibleBindings, type CommandId, type KeyOs } from '../../src/commandKeys.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M2 5h20v14H2zM6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8');
const search = icon('M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6');

export function render(t: Translate, locale: string) {
  const rows: [CommandId, string][] = [
    ['quickSwitcher', 'settings:ninjaGuide.actions.keys.open'],
    ['newNote', 'notes:header.newNote'],
    ['toggleSidebar', 'common:hotkeys.actions.toggleSidebar'],
    ['commandMode', 'common:palette.label'],
    ['focusSearch', 'common:hotkeys.actions.focusSearch'],
    ['listDown', 'editor:formatBar.moveDown'],
    ['listUp', 'editor:formatBar.moveUp'],
    ['calendarToday', 'notes:footerStats.today'],
    ['help', 'common:hotkeys.heading'],
  ];
  function caps(id: CommandId, os: KeyOs) {
    const keys = bindingCaps(visibleBindings(id, os, false)[0]!, os);
    return keys.map(key => `<kbd>${esc(key.replace('⌘', 'Cmd').replace('⌥', 'Opt').replace('⇧', 'Shift'))}</kbd>`).join(' ');
  }
  const title = t('common:palette.commands.help');
  const label = esc(t('common:actions.search'));
  return frame(t, {
    symbol, title, subtitle: t('about.singleKeysTitle'), hint: 'J · K · / · T · ?',
    action: t('common:hotkeys.actions.focusSearch'), actionIcon: search,
    body: `<div class="ex-hotkeys" lang="${esc(locale)}">
      ${switcher(title, ['macOS', 'Windows / Linux'])}
      <label class="ex-text">${search}<input type="search" aria-label="${label}" placeholder="${label}"></label>
      <div class="ex-chips">${rows.map(([id, name]) =>
        `<button type="button" aria-pressed="false"><span>${esc(t(name))}</span><span dir="ltr">${caps(id, 'mac')}</span><span dir="ltr" hidden>${caps(id, 'pc')}</span></button>`
      ).join('')}</div>
      <span hidden>${esc(t('common:state.noResults'))}</span>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const input = root.querySelector('input')!;
  const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('.ex-hotkeys .ex-chips button'));
  const empty = root.querySelector<HTMLElement>('.ex-hotkeys > span')!;
  const hint = status.textContent;
  let platform = 0;
  const keys = (row: HTMLElement) => row.children[platform + 1]!.textContent!;
  function filter() {
    const query = input.value.trim().toLowerCase();
    for (const row of rows) {
      row.hidden = ![row.firstElementChild!.textContent!, keys(row)].some(text => text.toLowerCase().includes(query));
      row.setAttribute('aria-pressed', 'false');
    }
    empty.hidden = rows.some(row => !row.hidden);
    status.textContent = hint;
  }
  bindSwitcher(root, index => {
    platform = index;
    for (const row of rows) {
      row.children[1]!.toggleAttribute('hidden', index !== 0);
      row.children[2]!.toggleAttribute('hidden', index !== 1);
    }
    filter();
  });
  input.oninput = filter;
  function run(row: HTMLButtonElement) {
    if (row.hidden) {
      input.value = '';
      filter();
    }
    for (const button of rows) button.setAttribute('aria-pressed', String(button === row));
    status.textContent = keys(row) + ' · ' + row.firstElementChild!.textContent;
    if (keys(row) === '/') input.focus();
  }
  for (const row of rows) row.onclick = () => run(row);
  action.onclick = () => run(rows.find(row => keys(row) === '/')!);
  root.onkeydown = event => {
    if (event.target === input || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const row = rows.find(button => keys(button) === event.key.toUpperCase());
    if (!row) return;
    event.preventDefault();
    run(row);
  };
}
