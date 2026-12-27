import { PALETTE } from '../../src/editorColors.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l4 2');

export function render(t: Translate, locale: string) {
  const date = new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' });
  const year = new Intl.DateTimeFormat(locale, { year: 'numeric' });
  const number = new Intl.NumberFormat(locale);
  const memories = [
    [['keys', 9], ['boxes', 5]],
    [['apples', 8], ['rain', 6], ['recipe', 9]],
    [['ferry', 7], ['fog', 5]],
  ] as const;
  const dates = memories.map((entries, i) => {
    const title = date.format(new Date(2026, 9, 13 + i));
    const cards = entries.map(([key, mood], j) => {
      const color = mood >= 8 ? PALETTE.blue : mood >= 6 ? PALETTE.green : PALETTE.yellow;
      return `<div class="ex-note ex-layout-row">
        <div class="ex-chips"><b class="ex-badge">${esc(year.format(new Date(2025 - j, 9, 13 + i)))}</b>
          <small><span aria-hidden="true" style="color:${color}">●</span> ${esc(t('trackers:labels.mood'))} <bdi>${number.format(mood)}/${number.format(10)}</bdi></small>
        </div>
        <div>${esc(t('alpineExamples.memories.' + key))}</div>
      </div>`;
    });
    return `<div class="ex-layout" data-date="${esc(title)}"${i === 1 ? '' : ' hidden'}>${cards.join('')}</div>`;
  });
  const today = date.format(new Date(2026, 9, 14));
  return frame(t, {
    symbol, title: t('shell:dashboard.w.onThisDay.name'), subtitle: t('shell:dashboard.w.onThisDay.help'),
    hint: today, action: t('shell:backfillPopover.today'), actionIcon: icon('M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M10 15h4'),
    body: `<div class="ex-layout">
      <div class="ex-memory-date">
        <button type="button" class="ex-btn-sm" aria-label="${esc(t('shell:calendar.previousDay'))}">${icon('M15 6l-6 6 6 6')}</button>
        <b>${esc(today)}</b>
        <button type="button" class="ex-btn-sm" aria-label="${esc(t('shell:calendar.nextDay'))}">${icon('M9 6l6 6-6 6')}</button>
      </div>${dates.join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const bar = root.querySelector<HTMLElement>('.ex-memory-date')!;
  const groups = root.querySelectorAll<HTMLElement>('[data-date]');
  let current = 1;
  function show(index: number) {
    current = (index + groups.length) % groups.length;
    groups.forEach((group, i) => { group.hidden = i !== current; });
    bar.querySelector('b')!.textContent = status.textContent = groups[current]!.dataset.date!;
  }
  bar.querySelectorAll('button').forEach((button, i) => {
    button.onclick = () => show(current + (i ? 1 : -1));
  });
  action.onclick = () => show(current === 1 ? 2 : 1);
}
