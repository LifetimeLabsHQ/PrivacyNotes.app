import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 19h18M6 16V5m12 11V5M2 14l7-5 5 3 8-8');
const changes = [7, 21, 28, 35];
const series = [
  [5,4,5,6,4,5,5, 6,6,5,7,5,6,6, 5,6,5,6,7,6,6, 7,8,6,7,7,8,7, 8,7,8,9,7,8,8, 7,6,7,8,7,6,7,8],
  [7,6,7,8,7,6,8, 7,8,7,7,6,8,8, 7,7,8,6,7,6,7, 6,7,6,6,7,6,7, 7,8,8,7,8,7,8, 8,9,8,7,8,9,8,7],
];

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.medication-timeline');
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const day = (i: number) => date.format(new Date(2026, 8, 1 + i));
  const low = t('alpineExamples.medtime.dose');
  const high = t('meds.dose1');
  const evening = t('trackers:medication.groups.evening');
  const doses = [low, high, high + ' · ' + evening, low + ' · ' + evening];
  return frame(t, {
    symbol, title, subtitle: t('meds.med1') + ' · ' + t('alpineExamples.prompt.sample'),
    hint: t('stats:wellness.report.doseChanges'), action: t('alpineExamples.medtime.log'),
    actionIcon: icon(swapPath),
    body: switcher(title, [t('trackers:labels.energy'), t('trackers:labels.sleep')]) + `
      <div class="ex-medtime ex-stock" lang="${esc(locale)}" data-hours="${esc(t('trackers:units.hoursSuffix'))}" data-undo="${esc(t('notes:editor.undo'))}">
        <svg viewBox="0 0 336 110" width="100%" role="group" aria-label="${esc(t('stats:wellness.report.doseChanges'))}">
          <path d="M0 35H336M0 65H336M0 95H336" stroke="var(--rule)"/>
          <polyline fill="none" stroke="var(--tint)" stroke-width="2.5" stroke-linejoin="round"/>
          ${changes.map((i, j) => `<g transform="translate(${i * 8} 0)" role="button" tabindex="0"
            aria-label="${esc(day(i) + ' · ' + doses[j])}" ${j === 3 ? 'display="none"' : ''}>
            <rect x="-18" width="36" height="110" fill="transparent"/>
            <path d="M0 14v90" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3"/>
            <path d="M-9 3H9L0 16Z" fill="currentColor"/>
          </g>`).join('')}
        </svg>
        <small class="ex-stepper" dir="ltr"><span>${esc(day(0))}</span><span>${esc(day(42))}</span></small>
        <div class="ex-note ex-stepper">${['before', 'after'].map(key =>
          `<div><small>${esc(t('alpineExamples.medtime.' + key))}</small><br><bdi></bdi></div>`).join('')}</div>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const chart = root.querySelector<HTMLElement>('.ex-medtime')!;
  const number = new Intl.NumberFormat(chart.lang, { maximumFractionDigits: 1 });
  const markers = chart.querySelectorAll('g');
  const label = action.querySelector('span')!;
  const log = label.textContent;
  let tracker = 0, selected = 1, added = false;
  function update() {
    const values = series[tracker]!;
    const day = changes[selected]!;
    markers.forEach((marker, i) => marker.setAttribute('aria-pressed', String(i === selected)));
    status.textContent = markers[selected]!.getAttribute('aria-label');
    chart.querySelector('polyline')!.setAttribute('points', values.map((v, i) => `${i * 8},${155 - 15 * v}`).join(' '));
    chart.querySelectorAll('bdi').forEach((el, i) => {
      const start = i ? day + 1 : day - 7;
      const avg = values.slice(start, start + 7).reduce((a, b) => a + b) / 7;
      el.textContent = number.format(avg) + (tracker ? chart.dataset.hours : '/' + number.format(10));
    });
  }
  markers.forEach((marker, i) => {
    marker.onclick = () => { selected = i; update(); };
    marker.onkeydown = event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      selected = i;
      update();
    };
  });
  bindSwitcher(root, i => { tracker = i; update(); });
  action.onclick = () => {
    added = !added;
    markers[3]!.setAttribute('display', added ? 'inline' : 'none');
    label.textContent = added ? chart.dataset.undo! : log;
    selected = added ? 3 : 2;
    update();
  };
  update();
}
