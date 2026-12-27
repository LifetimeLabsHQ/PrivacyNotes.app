import { countDays, dayAfterCount } from '../../src/dayCount.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M7 15h10m-3-3 3 3-3 3');

export function render(t: Translate, locale: string) {
  const chip = new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'narrow', signDisplay: 'always' });
  const date = (label: string, value: string) => `<label class="ex-text">${esc(label)}
    <input type="date" min="1000-01-01" max="9999-12-31" value="${value}" required></label>`;
  const days = esc(t('stats:wellness.report.columnDays'));
  return frame(t, {
    symbol, title: t('alpineTour.board.trip'), subtitle: t('alpineFeatures.name.day-counter'),
    hint: t('shell:calendar.count.pickDay'), action: t('shell:calendar.count.swap'), actionIcon: icon(swapPath),
    body: `<div class="ex-days" lang="${esc(locale)}">
      <div class="ex-split">${date(t('shell:calendar.count.from'), '2026-10-12')}${date(t('shell:calendar.count.to'), '2026-11-02')}</div>
      <div class="ex-chips">
        <label class="ex-text">${days}<input type="number" min="0" step="1" inputmode="numeric" required></label>
        ${[7, 30].map(n => `<button type="button" value="${n}"><bdi>${esc(chip.format(n))}</bdi></button>`).join('')}
      </div>
      <label class="ex-task"><input type="checkbox">${esc(t('shell:calendar.count.both'))}</label>
      <div class="ex-note ex-chips" aria-live="polite">
        <b></b><span></span><span>${esc(t('alpineExamples.days.workdays'))} <bdi></bdi></span>
      </div>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-days')!;
  const dates = panel.querySelectorAll<HTMLInputElement>('input[type="date"]');
  const from = dates[0]!;
  const to = dates[1]!;
  const days = panel.querySelector<HTMLInputElement>('input[type="number"]')!;
  const both = panel.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const chips = panel.querySelectorAll<HTMLButtonElement>('button');
  const total = panel.querySelector('.ex-note b')!;
  const weeks = panel.querySelector('.ex-note span')!;
  const work = panel.querySelector('.ex-note bdi')!;
  const pick = status.textContent;
  const date = new Intl.DateTimeFormat(panel.lang, { dateStyle: 'medium', timeZone: 'UTC' });
  const number = new Intl.NumberFormat(panel.lang);
  const day = new Intl.NumberFormat(panel.lang, { style: 'unit', unit: 'day', unitDisplay: 'long' });
  const week = new Intl.NumberFormat(panel.lang, { style: 'unit', unit: 'week', unitDisplay: 'long' });

  function update(typing = false) {
    const valid = from.validity.valid && to.validity.valid;
    action.disabled = !valid;
    days.disabled = !valid;
    days.min = both.checked ? '1' : '0';
    const dir = to.value < from.value ? -1 : 1;
    const limit = dir === 1 ? to.max : to.min;
    const max = valid ? countDays(from.value, limit, both.checked).days : 0;
    days.max = String(max);
    if (typing && valid && days.validity.valid) {
      to.value = dayAfterCount(from.value, days.valueAsNumber, both.checked, dir);
    }
    const count = valid ? countDays(from.value, to.value, both.checked) : null;
    if (!typing) days.value = count ? String(count.days) : '';
    chips.forEach(button => { button.disabled = !count || count.days + Number(button.value) > max; });
    work.parentElement!.hidden = !count;
    total.textContent = count ? day.format(count.days) : '';
    weeks.textContent = count ? `${week.format(count.weeks)} + ${day.format(count.rest)}` : '';
    work.textContent = count ? number.format(count.workdays) : '';
    status.textContent = count ? `${date.format(from.valueAsNumber)} · ${date.format(to.valueAsNumber)}` : pick;
  }

  panel.addEventListener('input', event => update(event.target === days));
  days.addEventListener('blur', () => update());
  chips.forEach(button => button.addEventListener('click', () => {
    days.value = String(countDays(from.value, to.value, both.checked).days + Number(button.value));
    update(true);
  }));
  action.addEventListener('click', () => {
    [from.value, to.value] = [to.value, from.value];
    update();
  });
  update();
}
