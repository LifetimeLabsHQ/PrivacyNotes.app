import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v6H3zM3 14h7v6H3zM14 14h7v6h-7z');

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  const habit = (count: number) => `<div>${number.format(count)} / ${number.format(7)}</div>
    <div class="ex-bar"><span style="width:${count / 7 * 100}%"></span></div>`;
  const note = t('alpineExamples.pinnedNote');
  const tracker = t('alpineExamples.habitTracker');
  const cards = [
    [note, t('alpine.weekend'), esc(t('alpineTour.board.cabin'))],
    [tracker, t('trackers:habits.short.read'), habit(5)],
    [t('alpineExamples.upcomingTasks'), '', task(t('alpine.tickets'))],
    [t('alpineExamples.tagFeed'), t('alpine.swissTag'), esc(t('alpineTour.board.trail'))],
    [note, t('alpineTour.board.trail'), esc(t('alpineExamples.ninja.name'))],
    [tracker, t('trackers:habits.short.stretch'), habit(3)],
  ] as const;
  const chips = cards.map(([type, name], i) =>
    `<button type="button" aria-pressed="${i < 4}"><span aria-hidden="true">${i < 4 ? '−' : '+'}</span>${esc(name || type)}</button>`);
  const tiles = cards.map(([type, name, body], i) => {
    const title = esc(name || type);
    const move = (key: string, path: string) =>
      `<button type="button" aria-label="${esc(t('shell:dashboard.' + key))} · ${title}">${icon(path)}</button>`;
    return `<div class="ex-note" role="group" aria-label="${title}"${i < 4 ? '' : ' hidden'}>
      <b>${esc(type)}</b><div>${esc(name)}</div>${body}
      <div class="ex-home-tools">
        <button type="button" aria-label="${esc(t('shell:dashboard.resize').replace('{{name}}', name || type))}" aria-pressed="false">${number.format(1)}×</button>
        ${move('moveEarlier', 'M5 15l7-7 7 7')}${move('moveLater', 'M5 9l7 7 7-7')}
      </div></div>`;
  });
  return frame(t, {
    symbol, title: t('alpineFeatures.name.configurable-home-widgets'), subtitle: t('shell:dashboard.allWidgets'),
    body: `<div class="ex-chips" role="group" aria-label="${esc(t('shell:dashboard.onHomeLabel'))}">${chips.join('')}</div>
      <div class="ex-hconf" lang="${esc(locale)}" data-add="${esc(t('shell:dashboard.added'))}" data-remove="${esc(t('shell:dashboard.removed'))}">${tiles.join('')}</div>`,
    hint: t('shell:dashboard.onHomeLabel'), action: t('alpineTour.board.arrange'),
    actionIcon: icon('M8 20V4L4 8M16 4v16l4-4'),
  });
}

export function mount({ root, action, status }: Controls) {
  const grid = root.querySelector<HTMLElement>('.ex-hconf')!;
  const number = new Intl.NumberFormat(grid.lang);
  const chips = root.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const cards = Array.from(grid.querySelectorAll<HTMLElement>('.ex-note'));
  const visible = () => Array.from(grid.querySelectorAll<HTMLElement>('.ex-note:not([hidden])'));

  function update(changed?: HTMLElement, message?: string) {
    const items = visible();
    action.disabled = items.length < 2;
    items.forEach((card, i) => {
      const [, earlier, later] = card.querySelectorAll('button');
      earlier!.disabled = i === 0;
      later!.disabled = i === items.length - 1;
    });
    if (changed) {
      const position = number.format(items.indexOf(changed) + 1) + ' / ' + number.format(items.length);
      status.textContent = `${changed.getAttribute('aria-label')} · ${message ?? position}`;
    }
  }

  cards.forEach((card, i) => {
    const chip = chips[i]!;
    chip.addEventListener('click', () => {
      card.hidden = !card.hidden;
      chip.setAttribute('aria-pressed', String(!card.hidden));
      chip.querySelector('span')!.textContent = card.hidden ? '+' : '−';
      update(card, card.hidden ? grid.dataset.remove : grid.dataset.add);
    });
    const [size, earlier, later] = card.querySelectorAll('button');
    size!.addEventListener('click', () => {
      const wide = card.classList.toggle('ex-hconf-wide');
      size!.setAttribute('aria-pressed', String(wide));
      size!.textContent = number.format(wide ? 2 : 1) + '×';
      update(card, size!.textContent);
    });
    for (const [button, delta] of [[earlier!, -1], [later!, 1]] as const) {
      button.addEventListener('click', () => {
        const items = visible();
        const neighbor = items[items.indexOf(card) + delta]!;
        if (delta < 0) neighbor.before(card);
        else neighbor.after(card);
        update(card);
        (button.disabled ? delta < 0 ? later! : earlier! : button).focus({ preventScroll: true });
      });
    }
  });
  action.addEventListener('click', () => {
    const last = visible().at(-1)!;
    grid.prepend(last);
    update(last);
  });
  update();
}
