import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 3h7v10H3zM14 3h7v6h-7zM3 17h7v4H3zM14 13h7v8h-7z');

export function render(t: Translate, locale: string) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' });
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', timeZone: 'UTC' });
  const full = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' });
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 9, 12 + i));
    return `<time datetime="${esc(date.toISOString().slice(0, 10))}" aria-label="${esc(full.format(date))}">${esc(weekday.format(date))}<b>${esc(day.format(date))}</b></time>`;
  }).join('');
  const widgets = [
    {
      title: t('shell:tagsRail.calendar'), path: 'M4 5h16v16H4zM8 3v5m8-5v5M4 10h16',
      content: `<div class="ex-home-week">${week}</div>`,
    },
    {
      title: t('shell:tagsRail.tasks'), path: 'M3 4h18v16H3zM7 12l3 3 7-7',
      content: task(t('alpine.tickets'), true) + task(t('alpine.maps')),
    },
    {
      title: t('shell:tagsRail.pinned'), path: 'M7 3h10l-2 7 4 4v1H5v-1l4-4zM12 15v6',
      content: `<div>${esc(t('alpine.weekend'))} <span>${esc(t('alpine.swissTag'))}</span></div>`,
    },
  ];
  const rows = widgets.map(({ title, path, content }) => {
    const move = (key: string, arrow: string) =>
      `<button type="button" aria-label="${esc(t('shell:dashboard.' + key))} · ${esc(title)}">${icon(arrow)}</button>`;
    return `<div role="group" aria-label="${esc(title)}">
      <div class="ex-home-tools">${icon(path)}<b>${esc(title)}</b>
        ${move('moveEarlier', 'M5 15l7-7 7 7')}${move('moveLater', 'M5 9l7 7 7-7')}
      </div>${content}</div>`;
  });
  return frame(t, {
    symbol, title: t('shell:tagsRail.dashboard'), subtitle: t('shell:tagsRail.dashboardTooltip'),
    body: `<div class="ex-home" data-locale="${esc(locale)}">${rows.join('')}</div>`,
    hint: t('settings:ninjaGuide.actions.keys.move'), action: t('alpineTour.board.arrange'),
    actionIcon: icon('M8 20V4L4 8M16 4v16l4-4'),
  });
}

export function mount({ root, action, status }: Controls) {
  const home = root.querySelector<HTMLElement>('.ex-home')!;
  const number = new Intl.NumberFormat(home.dataset.locale);
  function update(moved?: Element) {
    Array.from(home.children).forEach((row, index) => {
      const buttons = row.querySelectorAll('button');
      buttons[0]!.disabled = !row.previousElementSibling;
      buttons[1]!.disabled = !row.nextElementSibling;
      if (row === moved) {
        status.textContent = `${row.getAttribute('aria-label')} · ${number.format(index + 1)} / ${number.format(home.childElementCount)}`;
      }
    });
  }
  for (const row of home.children) {
    const buttons = row.querySelectorAll('button');
    buttons.forEach((button, i) => button.addEventListener('click', () => {
      if (i === 0) row.after(row.previousElementSibling!);
      else row.before(row.nextElementSibling!);
      update(row);
      if (button.disabled) buttons[1 - i]!.focus({ preventScroll: true });
    }));
  }
  action.addEventListener('click', () => {
    home.prepend(home.lastElementChild!);
    update(home.firstElementChild!);
  });
  update();
}
