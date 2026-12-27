import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M8 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 18h10a3 3 0 0 0 0-6H6a3 3 0 0 1 0-6h10');

const route = [
  [48, 81, 1180], [57, 68, 1195], [83, 62, 1230], [91, 48, 1270], [74, 39, 1285],
  [109, 30, 1360], [123, 37, 1370], [113, 52, 1395], [129, 60, 1420], [121, 73, 1440],
  [148, 70, 1500], [165, 56, 1480], [159, 46, 1500], [181, 39, 1560], [173, 26, 1605],
  [199, 17, 1680], [218, 28, 1650], [227, 49, 1610], [247, 53, 1625], [265, 39, 1670],
  [258, 25, 1700], [290, 16, 1760], [316, 24, 1710], [324, 39, 1690], [313, 51, 1650],
  [285, 55, 1620], [275, 72, 1610], [303, 82, 1585], [329, 72, 1600], [352, 81, 1578],
] as const;
const distance = [0];
route.forEach(([x, y], i) => {
  if (!i) return;
  const [px, py] = route[i - 1]!;
  distance.push(distance[i - 1]! + Math.round(Math.hypot(x - px, y - py)));
});
const total = distance.at(-1)!;
const stops = [0, 15, route.length - 1].map(i => ({ x: route[i]![0] / 4, y: route[i]![1], d: distance[i]! }));
const height = (meters: number) => (1820 - meters) / 7;
const km = (locale: string) => new Intl.NumberFormat(locale, { style: 'unit', unit: 'kilometer', maximumFractionDigits: 2 });

export function render(t: Translate, locale: string) {
  const names = [t('looks:icons.train'), t('alpineTour.board.cabin'), t('alpineExamples.ninja.lake')];
  const track = route.map(([x, y]) => [x, y]).join(' ');
  const profile = route.map(([, , h], i) => [distance[i], height(h).toFixed(1)]).join(' ');
  const elevation = esc(t('notes:location.elevationProfile'));
  return frame(t, {
    symbol, title: t('alpineExamples.ninja.name'), subtitle: t('alpineTour.board.trail') + ' · ' + km(locale).format(total / 100),
    hint: names[1]!, action: t('common:actions.next'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-trail" data-locale="${esc(locale)}">
      <svg viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true">
        <polyline points="${track}"/><polyline points="${track}" pathLength="${total}"/>
      </svg>
      ${stops.map(({ x, y }, i) => `<button type="button" style="left:${x}%;top:${y}%"><span>${esc(names[i]!)}</span></button>`).join('')}
      <i></i>
    </div>
    <div class="ex-altitude">${elevation}<bdi></bdi></div>
    <div class="ex-profile" dir="ltr">
      <svg viewBox="0 0 ${total} 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="0,100 ${profile} ${total},100"/><polyline points="${profile}"/>
        <line y2="100" vector-effect="non-scaling-stroke" stroke-dasharray="3 3"/>
      </svg>
      <i></i><input type="range" min="0" max="${total}" value="${stops[1]!.d}" aria-label="${elevation}">
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const trail = root.querySelector<HTMLElement>('.ex-trail')!;
  const slider = root.querySelector<HTMLInputElement>('.ex-profile input')!;
  const buttons = trail.querySelectorAll('button');
  const marker = trail.querySelector('i')!;
  const traveled = trail.querySelector('polyline:last-child')!;
  const cursor = root.querySelector('.ex-profile i')!;
  const guide = root.querySelector('.ex-profile line')!;
  const readout = root.querySelector('.ex-altitude bdi')!;
  const lengths = km(trail.dataset.locale!);
  const meters = new Intl.NumberFormat(trail.dataset.locale, { style: 'unit', unit: 'meter', maximumFractionDigits: 0 });
  function scrub(d: number) {
    slider.value = String(d);
    const i = Math.max(1, distance.findIndex(value => value >= d));
    const prev = distance[i - 1]!;
    const fraction = (d - prev) / (distance[i]! - prev);
    const at = (axis: 0 | 1 | 2) => route[i - 1]![axis] * (1 - fraction) + route[i]![axis] * fraction;
    marker.setAttribute('style', `left:${at(0) / 4}%;top:${at(1)}%`);
    traveled.setAttribute('stroke-dasharray', d + ' ' + total);
    guide.setAttribute('transform', `translate(${d})`);
    cursor.setAttribute('style', `left:${100 * d / total}%;top:${height(at(2))}%`);
    const value = lengths.format(d / 100) + ' · ' + meters.format(at(2));
    readout.textContent = value;
    slider.setAttribute('aria-valuetext', value);
    const stop = stops.findIndex(point => point.d >= d);
    const exact = stops[stop]!.d === d;
    buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(exact && stop === j)));
    const section = (exact ? '' : buttons[stop - 1]!.textContent + ' – ') + buttons[stop]!.textContent;
    if (status.textContent !== section) status.textContent = section;
  }
  buttons.forEach((button, i) => { button.onclick = () => scrub(stops[i]!.d); });
  slider.oninput = () => scrub(slider.valueAsNumber);
  action.onclick = () => scrub(stops.find(point => point.d > slider.valueAsNumber)?.d ?? 0);
  scrub(slider.valueAsNumber);
}
