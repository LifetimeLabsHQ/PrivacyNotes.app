import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18v14H3zM9 5v14M15 5v14');

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  const names = [2, 3, 4].map(count =>
    t('editor:kanban.columnCount_other').replace('{{count}}', number.format(count))
    + (count === 4 ? ' · ' + t('billing:checkout.stepPro') : ''));
  const stops = [t('looks:icons.train'), t('alpineExamples.ninja.lake'), t('alpineExamples.ninja.picnic'), t('alpineTour.board.cabin')];
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.multi-column-notes'),
    subtitle: t('alpine.weekend'),
    hint: names[0]!,
    action: t('editor:table.equalColumnWidths'),
    actionIcon: icon('M3 5h18v14H3zM12 5v14'),
    body: `${switcher(t('editor:kanban.columns'), names)}
      <div class="ex-chips">
        <button type="button" aria-pressed="true">${esc(t('editor:columns.borders'))}</button>
        <button type="button" aria-pressed="false">${esc(t('editor:columns.borderTint'))}</button>
      </div>
      <div class="ex-columns" data-locale="${esc(locale)}" data-borders>
        ${stops.map((stop, i) => `<div${i > 1 ? ' hidden' : ''}><b>${esc(stop)}</b><br><small>${esc(time.format(Date.UTC(2026, 0, 1, 8 + i * 2)))}</small></div>`).join('')}
      </div>
      <label class="ex-column-width">${esc(t('editor:columns.resizeColumn'))} · ${number.format(1)} + ${number.format(2)}
        <input type="range" min="30" max="70" value="60">
      </label>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const grid = root.querySelector<HTMLElement>('.ex-columns')!;
  const slider = root.querySelector<HTMLInputElement>('input[type="range"]')!;
  const percent = new Intl.NumberFormat(grid.dataset.locale, { style: 'percent' });
  function update() {
    const first = slider.valueAsNumber;
    const second = 100 - first;
    grid.style.gridTemplateColumns = [first, second, ...Array(count - 2).fill(50)]
      .map(width => `minmax(0, ${width}fr)`).join(' ');
    const split = `${percent.format(first / 100)} / ${percent.format(second / 100)}`;
    slider.setAttribute('aria-valuetext', split);
    status.textContent = split;
  }
  let count = 2;
  const select = bindSwitcher(root, index => {
    count = index + 2;
    Array.from(grid.children).forEach((cell, i) => cell.toggleAttribute('hidden', i >= count));
    update();
  });
  root.querySelectorAll('.ex-chips button').forEach((button, i) => {
    button.addEventListener('click', () => {
      const enabled = grid.toggleAttribute(i === 0 ? 'data-borders' : 'data-tint');
      button.setAttribute('aria-pressed', String(enabled));
    });
  });
  slider.addEventListener('input', update);
  action.addEventListener('click', () => {
    slider.value = '50';
    update();
  });
  select(0);
}
