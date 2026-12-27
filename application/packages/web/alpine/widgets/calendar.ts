import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M8 3v4m8-4v4M3 10h18m-13 5h2');

export function render(t: Translate, locale: string) {
  const start = new Date(2026, 9, 12, 8, 10);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const short = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const date = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'short', day: 'numeric' });
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(start);
    day.setDate(start.getDate() + i);
    const name = short.format(day);
    return `<button type="button" aria-label="${esc(date.format(day))}" aria-pressed="${i === 1}" tabindex="${i === 1 ? 0 : -1}">
      <span data-short="${esc(name.length > 4 ? weekday.format(day) : name)}">${esc(weekday.format(day))}</span>
      <b>${esc(day.getDate().toLocaleString(locale))}</b></button>`;
  });
  const pick = t('shell:calendar.count.pickDay');
  return frame(t, {
    symbol, title: t('alpine.weekend'), subtitle: start.toLocaleDateString(locale, { month: 'long', year: 'numeric' }),
    hint: pick, action: t('shell:calendar.nextDay'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-week ex-choices" role="group" aria-label="${esc(pick)}">${days.join('')}</div>
      <div class="ex-booking" data-previous="${esc(t('shell:calendar.previousDay'))}">
        ${icon('M9 5v.1M15 5v.1M9 12v.1M15 12v.1M9 19v.1M15 19v.1')}
        ${icon(trainPath)}<b>${esc(t('alpine.tickets'))}</b>
        <bdi>${esc(start.toLocaleTimeString(locale, { timeStyle: 'short' }))}</bdi>
      </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const booking = root.querySelector<HTMLElement>('.ex-booking')!;
  const week = root.querySelector<HTMLElement>('.ex-week')!;
  const days = Array.from(week.querySelectorAll('button'));
  const label = action.querySelector('span')!;
  const next = label.textContent;
  let current = 1;
  const select = bindSwitcher(root, index => {
    days[current]!.tabIndex = -1;
    current = index;
    days[current]!.tabIndex = 0;
    status.textContent = days[current]!.ariaLabel;
    const last = current === days.length - 1;
    action.toggleAttribute('data-back', last);
    label.textContent = last ? booking.dataset.previous! : next;
  });
  action.onclick = () => select(current + (current === days.length - 1 ? -1 : 1));
  week.onkeydown = event => {
    const step = week.matches(':dir(rtl)') ? -1 : 1;
    const index = { ArrowRight: current + step, ArrowLeft: current - step, Home: 0, End: days.length - 1 }[event.key];
    if (index === undefined || !days[index]) return;
    event.preventDefault();
    select(index);
    days[index].focus();
  };

  let target: HTMLButtonElement | undefined;
  booking.onpointerdown = event => {
    if (event.isPrimary && event.button === 0) booking.setPointerCapture(event.pointerId);
  };
  function dropDay(event: PointerEvent) {
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    return days.find(day => day.contains(hit));
  }
  booking.onpointermove = event => {
    if (!booking.hasPointerCapture(event.pointerId)) return;
    target?.removeAttribute('data-drop');
    target = dropDay(event);
    target?.setAttribute('data-drop', '');
  };
  booking.onpointerup = event => {
    if (!booking.hasPointerCapture(event.pointerId)) return;
    const day = dropDay(event);
    if (day) select(days.indexOf(day));
  };
  booking.onlostpointercapture = () => {
    target?.removeAttribute('data-drop');
    target = undefined;
  };
}
