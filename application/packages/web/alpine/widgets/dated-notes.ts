import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v16H4zM8 3v5m8-5v5M4 10h16M8 14h4v4H8z');

export function render(t: Translate, locale: string) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 9, 12 + i));
    return {
      day: new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(d),
      narrow: new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }).format(d),
      num: new Intl.NumberFormat(locale).format(12 + i),
      full: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d),
    };
  });
  const repeats = [
    t('shell:noteOptionsMenu.noDate'),
    t('shell:taskReminder.everyWeek'),
    t('shell:taskReminder.everyMonth'),
  ];
  const remove = t('shell:noteOptionsMenu.removeFromCalendar');
  const setDate = t('shell:taskReminder.set');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.dated-notes'),
    subtitle: t('shell:noteOptionsMenu.schedule'),
    hint: `${days[2]!.full} · ${repeats[1]}`,
    action: remove,
    actionIcon: icon(swapPath),
    body: `<div class="ex-dnote" data-remove="${esc(remove)}" data-set="${esc(setDate)}" data-none="${esc(repeats[0]!)}">
      <div class="ex-note ex-dnote-card">
        <div class="ex-ro-head"><b>${esc(t('alpine.weekend'))}</b><span class="ex-badge" data-when></span></div>
        <p>${esc(t('alpine.sampleTrip'))}</p>
      </div>
      <div class="ex-dnote-strip" role="group" aria-label="${esc(t('shell:taskReminder.pickDateTime'))}">
        ${days.map((d, i) => `<button type="button" data-day="${i}" data-full="${esc(d.full)}" aria-pressed="${i === 2}">
          <small data-short="${esc(d.day)}">${esc(d.narrow)}</small><b>${esc(d.num)}</b></button>`).join('')}
      </div>
      ${switcher(t('shell:noteOptionsMenu.schedule'), repeats)}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-dnote')!;
  const badge = wrap.querySelector<HTMLElement>('[data-when]')!;
  const dayBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-day]'));
  const repeatBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const actionLabel = action.querySelector('span')!;
  let activeDay = 2;
  let repeatIdx = 1;

  function draw() {
    dayBtns.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === activeDay)));
    if (activeDay < 0) {
      badge.textContent = wrap.dataset.none!;
      status.textContent = wrap.dataset.none!;
      actionLabel.textContent = wrap.dataset.set!;
      return;
    }
    const dayLabel = dayBtns[activeDay]!.dataset.full!;
    const repLabel = repeatBtns[repeatIdx]!.textContent!;
    const summary = repeatIdx > 0 ? `${dayLabel} · ${repLabel}` : dayLabel;
    badge.textContent = summary;
    status.textContent = summary;
    actionLabel.textContent = wrap.dataset.remove!;
  }

  dayBtns.forEach((btn, i) => btn.addEventListener('click', () => {
    activeDay = i;
    draw();
  }));
  const selectRepeat = bindSwitcher(wrap, i => {
    repeatIdx = i;
    if (activeDay < 0) activeDay = 2;
    draw();
  });
  selectRepeat(1);
  action.addEventListener('click', () => {
    activeDay = activeDay < 0 ? 2 : -1;
    draw();
  });
}
