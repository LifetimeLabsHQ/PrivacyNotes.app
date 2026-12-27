import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v15H4zM8 3v4m8-4v4M4 10h16M7 17l3-4 4 3 3-3');

const days = [
  { key: 'chapter', mood: 7, sleep: 8, walk: false },
  { key: 'library', mood: 8, sleep: 6, walk: true },
  { key: 'train', mood: 4, sleep: 5, walk: false },
  { key: 'soup', mood: 7, sleep: 6, walk: true },
  { key: 'park', mood: 9, sleep: 8, walk: true },
  { key: 'book', mood: 8, sleep: 7, walk: false },
];

export function render(t: Translate, locale: string) {
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const format = new Intl.NumberFormat(locale).format;
  const mood = t('trackers:labels.mood');
  const sleep = t('trackers:labels.sleep');
  const walk = t('alpineExamples.mood.walk');
  const hours = (n: number) => format(n) + t('trackers:units.hoursSuffix');
  const filters = [t('stats:range.all'), mood + ' ≥ ' + format(8), sleep + ' ≥ ' + hours(7), walk + ' · ' + t('trackers:custom.yes')];
  const entries = days.map((day, i) => {
    const stamp = date.format(new Date(2026, 9, 12 + i));
    const readings = [mood + ' ' + format(day.mood) + '/' + format(10), sleep + ' ' + hours(day.sleep),
      walk + ' ' + t(day.walk ? 'trackers:custom.yes' : 'trackers:custom.no')];
    return {
      row: `<div><bdi>${esc(stamp)}</bdi> ${esc(t('alpineExamples.review.' + day.key))}
        <div class="ex-chips">${readings.map(value => `<span class="ex-badge">${esc(value)}</span>`).join('')}</div></div>`,
      point: `<button type="button" aria-pressed="false" aria-label="${esc([stamp, ...readings].join(' · '))}">${esc(stamp)}</button>`,
    };
  });
  const lines = (['mood', 'sleep'] as const).map(key => {
    const points = days.map((day, i) => [25 + i * 50, 100 - day[key] * 10]);
    return `<g><polyline fill="none" stroke="currentColor" stroke-width="2" points="${points.join(' ')}"/>
      ${points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="currentColor"/>`).join('')}</g>`;
  });
  return frame(t, {
    symbol, title: t('alpineFeatures.name.tracker-history'), subtitle: t('notes:newMenu.journal'),
    hint: filters[0]!, action: t('landing:alpineTour.history.compare'), actionIcon: icon('M3 17l6-9 6 5 6-8M3 7l6 7 6-5 6 9'),
    body: `<div class="ex-thist ex-layout" lang="${esc(locale)}">
      <div class="ex-chips" role="group" aria-label="${esc(t('notes:search.filters'))}">
        ${filters.map((label, i) => `<button type="button" aria-pressed="${!i}">${esc(label)}</button>`).join('')}
      </div>
      <div class="ex-thist-chart" hidden>
        <b>${esc(mood)}</b> · <b>${esc(sleep)}</b>
        <div dir="ltr"><svg viewBox="0 0 300 70" aria-hidden="true">${lines.join('')}</svg>${entries.map(entry => entry.point).join('')}</div>
      </div>
      <div class="ex-rows">${entries.map(entry => entry.row).join('')}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-thist')!;
  const filters = panel.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const rows = panel.querySelectorAll<HTMLElement>('.ex-rows > div');
  const chart = panel.querySelector<HTMLElement>('.ex-thist-chart')!;
  const points = chart.querySelectorAll('button');
  const format = new Intl.NumberFormat(panel.lang).format;

  let current = 0;
  function select(index: number, selected = -1) {
    current = index;
    filters.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
    let count = 0;
    days.forEach((day, i) => {
      const visible = [true, day.mood >= 8, day.sleep >= 7, day.walk][index];
      if (visible) count++;
      rows[i]!.hidden = !visible;
      rows[i]!.toggleAttribute('data-selected', selected === i);
      points[i]!.setAttribute('aria-pressed', String(selected === i));
    });
    status.textContent = points[selected]?.ariaLabel ?? `${filters[index]!.textContent} · ${format(count)}/${format(days.length)}`;
  }
  filters.forEach((button, i) => { button.onclick = () => select(i); });
  points.forEach((button, i) => { button.onclick = () => select(rows[i]!.hidden ? 0 : current, i); });
  action.setAttribute('aria-pressed', 'false');
  action.onclick = () => {
    chart.hidden = !chart.hidden;
    action.setAttribute('aria-pressed', String(!chart.hidden));
    select(current);
  };
  select(0);
}
