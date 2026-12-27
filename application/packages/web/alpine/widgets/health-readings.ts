import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M2 12h5l3-9 4 18 3-9h5');

const readings = [
  { name: 'bloodPressure', unit: 'mmHg', step: 1, series: [[121, 116, 124, 119, 122, 118], [78, 74, 81, 75, 79, 76]] },
  { name: 'heartRate', unit: 'bpm', step: 1, series: [[65, 61, 63, 60, 64, 62]] },
  { name: 'weight', unit: 'kg', step: 0.1, series: [[71, 70.7, 70.9, 70.5, 70.6, 70.4]] },
];

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.health-readings');
  const names = readings.map(r => t('trackers:labels.' + r.name));
  const pair = [t('trackers:config.pairFirstPlaceholder'), t('trackers:config.pairSecondPlaceholder')];
  const stats = [t('trackers:scaleEnds.low'), t('stats:wellness.report.columnAverage'), t('trackers:scaleEnds.high')];
  return frame(t, {
    symbol, title, subtitle: t('heroCard.today'), hint: names[0]!,
    action: t('common:actions.next'), actionIcon: icon(swapPath),
    body: switcher(title, names) + readings.map(({ series, unit }, i) => `
      <div class="ex-stock ex-reading" data-locale="${esc(locale)}" data-unit="${esc(t('trackers:units.' + unit))}" ${i ? 'hidden' : ''}>
        <svg width="100%" viewBox="0 0 300 88" aria-hidden="true">
          ${series.map((values, j) => `<g fill="var(--${j ? 'kraft-ink' : 'tint'})">
            <polyline fill="none" stroke="var(--${j ? 'kraft-ink' : 'tint'})" stroke-width="2" stroke-linejoin="round"/>
            ${values.map((_, k) => `<circle cx="${10 + k * 56}" r="${k === 5 ? 5 : 3}"/>`).join('')}
          </g>`).join('')}
        </svg>
        <div class="ex-stepper">${stats.map(label => `<div><small>${esc(label)}</small><br><b dir="ltr"></b></div>`).join('')}</div>
        <div class="ex-note ex-rows">${series.map((_, j) => `
          <div class="ex-stepper" role="group" aria-label="${esc(series.length > 1 ? pair[j]! : names[i]!)}">
            <button type="button" class="ex-btn-sm">−</button>
            <div><small>${esc(series.length > 1 ? pair[j]! : names[i]!)}</small><br><bdi></bdi></div>
            <button type="button" class="ex-btn-sm">+</button>
          </div>`).join('')}</div>
      </div>`).join(''),
  });
}

export function mount({ root, status, action }: Controls) {
  const panels = root.querySelectorAll<HTMLElement>('.ex-reading');
  const number = new Intl.NumberFormat(panels[0]!.dataset.locale, { maximumFractionDigits: 2 });
  let current = 0;
  const select = bindSwitcher(root, i => {
    current = i;
    panels.forEach((panel, j) => { panel.hidden = j !== i; });
    const panel = panels[i]!;
    status.textContent = Array.from(panel.querySelectorAll('bdi'), el => el.textContent).join('/') + ' ' + panel.dataset.unit;
  });
  panels.forEach((panel, i) => {
    const { series, step } = readings[i]!;
    const samples = series.map(values => [...values]);
    const stats = panel.querySelectorAll('b');
    const lines = panel.querySelectorAll('g');
    const range = step * 10;
    const floor = Math.min(...series.flat()) - range;
    const ceiling = Math.max(...series.flat()) + range;
    panel.querySelectorAll<HTMLElement>('[role="group"]').forEach((row, j) => {
      const values = samples[j]!;
      const initial = values[5]!;
      const minus = row.querySelector('button')!;
      const plus = row.querySelectorAll('button')[1]!;
      const line = lines[j]!;
      const dots = line.querySelectorAll('circle');
      function update(delta: number) {
        const value = Number((values[5]! + delta).toFixed(1));
        values[5] = value;
        minus.disabled = value <= initial - range;
        plus.disabled = value >= initial + range;
        row.querySelector('bdi')!.textContent = number.format(value);
        const points = values.map((v, k) => {
          const y = 81 - (v - floor) * 74 / (ceiling - floor);
          dots[k]!.setAttribute('cy', String(y));
          return [10 + k * 56, y];
        });
        line.querySelector('polyline')!.setAttribute('points', points.join(' '));
        const summaries = samples.map(s => [Math.min(...s), s.reduce((a, b) => a + b) / s.length, Math.max(...s)]);
        stats.forEach((el, k) => { el.textContent = summaries.map(s => number.format(s[k]!)).join('/'); });
        if (delta) select(i);
      }
      minus.onclick = () => update(-step);
      plus.onclick = () => update(step);
      update(0);
    });
  });
  action.onclick = () => select((current + 1) % readings.length);
  select(0);
}
