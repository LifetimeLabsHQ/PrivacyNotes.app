import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M10 21a2 2 0 0 0 4 0');

const rows = [
  { key: 'settings:calendar.alertTimed', preset: 0 },
  { key: 'settings:calendar.alertAllDay', preset: 1 },
  { key: 'shell:calendar.birthdays', preset: 2 },
  { key: 'shell:calendar.kinds.vault', preset: 2 },
] as const;

export function render(t: Translate, locale: string) {
  const weekdayLong = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  const weekdayNarrow = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const num = new Intl.NumberFormat(locale);
  const monday = weekdayLong.format(new Date(2026, 9, 12));
  const sunday = weekdayLong.format(new Date(2026, 9, 11));
  const narrows = Array.from({ length: 7 }, (_, i) => weekdayNarrow.format(new Date(2026, 9, 11 + i)));
  const leads = [
    new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay: 'narrow' }).format(15),
    new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'narrow' }).format(1),
    new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'narrow' }).format(1),
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.calendar-default-alerts'),
    subtitle: t('settings:calendar.groupDefaults'),
    hint: t('settings:calendar.alertsHelp'),
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-narrows="${esc(JSON.stringify(narrows))}" data-week="${esc(num.format(42))}"
      data-week-label="${esc(t('settings:calendar.weekNumbers'))}" style="grid-template-columns:minmax(0,1fr)">
      <div class="ex-layout" style="gap:6px">
        <span style="font-size:.84em;font-weight:600;color:var(--ink-3)">${esc(t('settings:calendar.weekStart'))}</span>
        <div class="ex-choices" role="group" aria-label="${esc(t('settings:calendar.weekStart'))}" style="margin-bottom:0">
          <button type="button" aria-pressed="true">${esc(monday)}</button>
          <button type="button" aria-pressed="false">${esc(sunday)}</button>
        </div>
        <label class="ex-task"><input type="checkbox" checked data-wn-toggle><span>${esc(t('settings:calendar.weekNumbers'))}</span></label>
      </div>
      <div class="ex-note" style="display:flex;align-items:center;gap:6px;padding:8px 10px">
        <span class="ex-badge" data-wn-badge><bdi dir="ltr">W${esc(num.format(42))}</bdi></span>
        <div data-strip style="flex:1;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));text-align:center;font-size:.84em;font-weight:620;color:var(--ink-2)"></div>
      </div>
      <div class="ex-note ex-rows" style="padding-block:4px">
        ${rows.map((row, r) => `<div data-alert-row="${r}" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;padding-block:7px">
          <b style="font-size:.9em">${esc(t(row.key))}</b>
          <div class="ex-chips" role="group" aria-label="${esc(t(row.key))}">
            ${leads.map((lead, i) => `<button type="button" data-lead="${i}" aria-pressed="${i === row.preset}" style="min-height:30px;padding:2px 9px"><bdi dir="ltr">${esc(lead)}</bdi></button>`).join('')}
          </div>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const narrows = JSON.parse(wrap.dataset.narrows!) as string[];
  const startBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const wnToggle = wrap.querySelector<HTMLInputElement>('[data-wn-toggle]')!;
  const wnBadge = wrap.querySelector<HTMLElement>('[data-wn-badge]')!;
  const strip = wrap.querySelector<HTMLElement>('[data-strip]')!;
  const alertRows = Array.from(wrap.querySelectorAll<HTMLElement>('[data-alert-row]'));
  const picks = rows.map(r => r.preset as number);
  let weekStart = 0;

  function draw(changedRow = -1) {
    const order = weekStart === 0 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];
    strip.replaceChildren(...order.map(idx => {
      const span = document.createElement('span');
      span.textContent = narrows[idx]!;
      return span;
    }));
    wnBadge.hidden = !wnToggle.checked;
    alertRows.forEach((row, r) => {
      row.querySelectorAll<HTMLButtonElement>('[data-lead]').forEach((btn, i) => {
        btn.setAttribute('aria-pressed', String(picks[r] === i));
      });
    });
    if (changedRow >= 0) {
      const row = alertRows[changedRow]!;
      const lead = row.querySelectorAll('button')[picks[changedRow]!]!.textContent;
      status.textContent = `${row.querySelector('b')!.textContent} · ${lead}`;
    } else {
      const wn = wnToggle.checked ? ` · W${wrap.dataset.week}` : '';
      status.textContent = `${startBtns[weekStart]!.textContent}${wn}`;
    }
  }

  const select = bindSwitcher(wrap, index => { weekStart = index; draw(); });
  wnToggle.addEventListener('change', () => draw());
  alertRows.forEach((row, r) => {
    row.querySelectorAll<HTMLButtonElement>('[data-lead]').forEach((btn, i) => {
      btn.addEventListener('click', () => { picks[r] = i; draw(r); });
    });
  });
  action.addEventListener('click', () => select(1 - weekStart));
  draw();
}
