import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9a3 3 0 1 1 5 2.2Q12 12 12 14M12 17h.01');

export function render(t: Translate, locale: string) {
  const articles = [
    ['security:modal.tabPhraseShort', 'lost-phrase', t('faq:entries.lost-phrase.a.0').replaceAll('**', '')],
    ['settings:syncStatus.offline', 'offline', t('alpineFeatures.description.offline-editing')],
    ['settings:tabs.sync', 'pause-sync', t('faq:entries.pause-sync.a.0')],
    ['importExport:shell.tabImport', 'import-from-other-apps',
      ['shell:contextMenu.settings', 'settings:overview.backup', 'settings:overview.importData'].map(key => t(key)).join(' > ')],
  ] as const;
  const search = esc(t('common:quickSwitcher.searchHelp'));
  const chips = articles.map(([key]) =>
    `<button type="button" aria-pressed="false">? ${esc(t(key).toLocaleLowerCase(locale))}</button>`);
  const results = articles.map(([, id, answer]) =>
    `<div><button type="button" aria-expanded="false">${esc(t('faq:entries.' + id + '.q'))}</button>
      <div hidden>${esc(answer)}</div></div>`);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.help-inside-ninja'), subtitle: t('settings:ninjaGuide.modes.helpDesc'),
    body: `<div class="ex-nhelp" lang="${esc(locale)}" data-back="${esc(t('common:actions.back'))}">
      <label class="ex-text">? <input aria-label="${search}" placeholder="${search}" autocomplete="off" dir="auto"></label>
      <div class="ex-chips">${chips.join('')}</div>
      <div class="ex-nhelp-results">${results.join('')}</div>
      <span hidden>${esc(t('common:quickSwitcher.emptyHelp'))}</span>
      <small class="ex-badge">${esc(t('alpineExamples.offlineIndex'))}</small>
    </div>`,
    hint: t('common:quickSwitcher.searchHelp'), action: t('common:quickSwitcher.readHelp'),
    actionIcon: icon('M4 5q4-2 8 0 4-2 8 0v15q-4-2-8 0-4-2-8 0zM12 5v15'),
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-nhelp')!;
  const input = panel.querySelector('input')!;
  const chips = panel.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const rows = Array.from(panel.querySelectorAll<HTMLElement>('.ex-nhelp-results > div'));
  const empty = panel.querySelector('span')!;
  const label = action.querySelector('span')!;
  const read = label.textContent;
  const hint = status.textContent;
  const topics = Array.from(chips, chip => chip.textContent!.slice(2));
  let open = -1;

  function update(index = -1) {
    open = index;
    const query = input.value.trim().toLocaleLowerCase(panel.lang).replace(/^(?:\?\s*|help\s+)/, '');
    rows.forEach((row, i) => {
      const button = row.querySelector('button')!;
      const matches = `${topics[i]} ${button.textContent}`.toLocaleLowerCase(panel.lang).includes(query);
      row.hidden = open < 0 ? !matches : open !== i;
      button.setAttribute('aria-expanded', String(open === i));
      row.querySelector('div')!.hidden = open !== i;
      chips[i]!.setAttribute('aria-pressed', String(query === topics[i]));
    });
    action.disabled = rows.every(row => row.hidden);
    empty.hidden = !action.disabled;
    label.textContent = open < 0 ? read : panel.dataset.back!;
    status.textContent = action.disabled ? empty.textContent : open < 0 ? hint : chips[open]!.textContent;
  }

  chips.forEach((chip, i) => chip.addEventListener('click', () => {
    input.value = topics[i]!;
    update();
    input.focus();
  }));
  rows.forEach((row, i) => row.querySelector('button')!.addEventListener('click', () => update(open === i ? -1 : i)));
  input.addEventListener('input', () => update());
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) action.click();
    if (event.key === 'Escape') {
      if (open < 0) input.value = '';
      update();
    }
  });
  action.addEventListener('click', () => update(open < 0 ? rows.findIndex(row => !row.hidden) : -1));
}
