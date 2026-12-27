import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { normalizeUrl } from '../../src/linkBody.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M6 3h12v18l-6-4-6 4z');

function bookmark(url: string, tag: string, color: string, path: string) {
  return `<div data-url="${esc(url)}">
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill="${color}"/><path fill="white" d="${path}"/>
    </svg>
    <bdi dir="ltr">${esc(url.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</bdi>
    ${tag ? `<span class="ex-badge">${esc(tag)}</span>` : ''}
  </div>`;
}

export function render(t: Translate, locale: string) {
  const travel = t('heroApp.notes.tag1');
  const food = t('heroApp.notes.tag2');
  const sample = 'https://alps.example/';
  const title = t('shell:tagsRail.bookmarks');
  return frame(t, {
    symbol, title, subtitle: t('shell:bookmarks.emptyTitle'),
    hint: title, action: t('shell:bookmarks.emptyAdd'), actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-bmarks" lang="${esc(locale)}" data-invalid="${esc(t('shell:bookmarks.urlInvalid'))}" data-duplicate="${esc(t('shell:bookmarks.duplicateHint'))}">
      ${switcher(t('shell:tagsRail.tags'), [t('shell:tagsRail.allItems'), travel, food])}
      <div class="ex-rows">
        ${bookmark(sample, travel, '#236cc4', 'M2 18 10 5l4 7 3-4 5 10Z')}
        ${bookmark('https://bistro.example/', food, '#b94327', 'M4 10h16a8 8 0 0 1-16 0M8 5h2v3H8zm6 0h2v3h-2z')}
        ${bookmark('https://rail.example/', travel, '#117564', 'M6 5h12v11H6zM8 7v5h8V7ZM5 20l3-3h3l-3 3zm11 0-3-3h3l3 3Z')}
      </div>
      <label class="ex-task"><input type="checkbox" role="switch" checked>${esc(t('settings:appearance.faviconsTitle'))}</label>
      <label class="ex-text">${icon('M9 15l6-6M7 12l-2 2a4 4 0 0 0 6 6l3-3M17 12l2-2a4 4 0 0 0-6-6l-3 3')}
        <input type="url" dir="ltr" autocomplete="off" maxlength="1024" value="${sample}" aria-label="${esc(t('shell:bookmarks.urlLabel'))}" placeholder="${esc(t('shell:bookmarks.quickAddPlaceholder'))}">
      </label>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-bmarks')!;
  const rows = box.querySelector<HTMLElement>('.ex-rows')!;
  const icons = box.querySelector<HTMLInputElement>('[role="switch"]')!;
  const input = box.querySelector<HTMLInputElement>('input[type="url"]')!;
  const filters = box.querySelectorAll('button');
  const title = status.textContent;
  const number = new Intl.NumberFormat(box.lang);
  let filter = 0;

  function update() {
    let count = 0;
    for (const row of rows.querySelectorAll<HTMLElement>('[data-url]')) {
      row.hidden = filter !== 0 && row.querySelector('span')?.textContent !== filters[filter]!.textContent;
      row.querySelector('svg')!.toggleAttribute('hidden', !icons.checked);
      row.removeAttribute('data-duplicate');
      if (!row.hidden) count++;
    }
    status.textContent = `${title} · ${number.format(count)} / ${number.format(rows.childElementCount)}`;
    input.removeAttribute('aria-invalid');
  }

  const select = bindSwitcher(box, index => {
    filter = index;
    update();
  });
  icons.addEventListener('change', update);
  input.addEventListener('input', update);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) action.click();
  });
  action.addEventListener('click', () => {
    const url = normalizeUrl(input.value);
    if (!url) {
      input.setAttribute('aria-invalid', 'true');
      status.textContent = box.dataset.invalid!;
      input.focus();
      return;
    }
    const match = Array.from(rows.querySelectorAll<HTMLElement>('[data-url]')).find(row => row.dataset.url === url);
    if (match) {
      if (match.hidden) select(0);
      match.setAttribute('data-duplicate', '');
      status.textContent = box.dataset.duplicate!;
      input.select();
      return;
    }
    rows.insertAdjacentHTML('afterbegin', bookmark(url, filter ? filters[filter]!.textContent! : '', '#6252ac', 'M7 4h10v16l-5-4-5 4Z'));
    input.value = '';
    update();
  });
  update();
}
