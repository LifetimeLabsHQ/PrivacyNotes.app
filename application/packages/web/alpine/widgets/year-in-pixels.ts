import { PALETTE } from '../../src/editorColors.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { PIXEL_ROWS, yearPixelGrid, yearRange } from '../../src/yearPixels.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z');
const year = 2025;
const bands = [[1, PALETTE.red], [3, PALETTE.orange], [5, PALETTE.yellow], [7, PALETTE.green], [10, PALETTE.blue]] as const;

export function render(t: Translate, locale: string) {
  const month = new Intl.DateTimeFormat(locale, { month: 'narrow' });
  const title = t('common:ninja.features.yearInPixels.label');
  const labels = Array.from({ length: 12 }, (_, i) => `<span>${esc(month.format(new Date(year, i)))}</span>`);
  return frame(t, {
    symbol, title: title + ' · ' + new Date(year, 0).toLocaleDateString(locale, { year: 'numeric' }),
    subtitle: t('stats:wellness.pixels.hint'), hint: t('shell:calendar.count.pickDay'),
    action: t('shell:monthGrid.nextMonth'), actionIcon: icon('M12 4v16m-6-6 6 6 6-6'),
    body: `<div class="ex-pixels" data-locale="${esc(locale)}">
      <div aria-hidden="true">${labels.join('')}</div>
      <svg viewBox="0 0 ${PIXEL_ROWS * 10} 120" preserveAspectRatio="none" role="slider" tabindex="0"
        aria-label="${esc(title)}" aria-valuemin="1" aria-valuemax="365" aria-valuenow="1">
        ${bands.map(([score, color]) => `<path fill="${esc(color)}" data-mood="${esc(t('trackers:mood.anchor.' + score))}"/>`).join('')}
        <rect width="10" height="10" rx="2"/>
      </svg>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const grid = root.querySelector<HTMLElement>('.ex-pixels')!;
  const svg = grid.querySelector('svg')!;
  const cursor = svg.querySelector('rect')!;
  const paths = Array.from(svg.querySelectorAll('path'));
  const locale = grid.dataset.locale!;
  const date = new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', timeZone: 'UTC' });
  const number = new Intl.NumberFormat(locale);
  const rtl = grid.matches(':dir(rtl)');
  const drawing = paths.map(() => '');
  const days = yearPixelGrid({ ...yearRange(year), points: [] }, year).flatMap((row, m) =>
    row.flatMap((cell, d) => {
      if (!cell) return [];
      const x = (rtl ? PIXEL_ROWS - 1 - d : d) * 10, y = m * 10;
      const wave = Math.sin(m * 7 + d * .4) + Math.cos(d * 1.7 + m * .9) * .8 + Math.sin(m * 2) * .6;
      const band = Math.max(0, Math.min(4, Math.round(2.5 + wave)));
      drawing[band] += `M${x + 1} ${y + 1}h8v8h-8Z`;
      return [{ x, y, m, d, band, date: cell.date }];
    }));
  paths.forEach((path, i) => path.setAttribute('d', drawing[i]!));
  const months = grid.querySelectorAll('span');
  let current = -1;
  function select(index: number) {
    const day = days[index];
    if (!day || index === current) return;
    if (current >= 0) months[days[current]!.m]!.removeAttribute('data-selected');
    months[day.m]!.setAttribute('data-selected', '');
    current = index;
    cursor.setAttribute('x', String(day.x));
    cursor.setAttribute('y', String(day.y));
    const score = number.format(bands[day.band]![0]) + '/' + number.format(10);
    const value = `${date.format(Date.parse(day.date))} · ${paths[day.band]!.dataset.mood} ${score}`;
    status.textContent = value;
    svg.setAttribute('aria-valuenow', String(index + 1));
    svg.setAttribute('aria-valuetext', value);
  }
  function month(step: number) {
    const { m, d } = days[current]!;
    const target = (m + step + 12) % 12;
    select(days.findIndex((day, i) => day.m === target && (day.d === d || days[i + 1]?.m !== target)));
  }
  function pick(event: MouseEvent) {
    const rect = svg.getBoundingClientRect();
    const column = Math.floor((event.clientX - rect.left) / rect.width * PIXEL_ROWS);
    const row = Math.floor((event.clientY - rect.top) / rect.height * 12);
    select(days.findIndex(day => day.m === row && day.d === (rtl ? PIXEL_ROWS - 1 - column : column)));
  }
  svg.onclick = pick;
  svg.onpointermove = event => { if (event.buttons === 1) pick(event); };
  svg.onkeydown = event => {
    const step = rtl ? -1 : 1;
    const index = { ArrowLeft: current - step, ArrowRight: current + step, Home: 0, End: days.length - 1 }[event.key];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') month(event.key === 'ArrowDown' ? 1 : -1);
    else if (index !== undefined) select(index);
    else return;
    event.preventDefault();
  };
  action.onclick = () => month(1);
  select(days.findIndex(day => day.m === 5 && day.d === 14));
}
