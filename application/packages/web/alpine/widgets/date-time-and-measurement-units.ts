import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M12 13v3l3 1');

const dates = ['14/10/2026', '10/14/2026', '2026-10-14'];
const times = ['14:30', '2:30 PM'];
const trails = ['8.4 km · ↑ 420 m', '5.22 mi · ↑ 1,378 ft'];

export function render(t: Translate, locale: string) {
  const group = (label: string, options: string[]) =>
    `<div class="ex-layout-row"><span>${esc(label)}</span>${switcher(label, options)}</div>`;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.date-time-and-measurement-units'), subtitle: t('notes:newMenu.journal'),
    hint: `${dates[0]} · ${times[0]} · ${trails[0]}`, action: t('settings:language.unitsImperial'), actionIcon: icon(swapPath),
    body: `<div class="ex-formats ex-layout" lang="${esc(locale)}">
      ${group(t('settings:language.dateFormat'), [t('settings:language.dayFirst'), t('settings:language.monthFirst'), t('settings:language.yearFirst')])}
      ${group(t('settings:language.clock'), [t('settings:language.hour24'), t('settings:language.hour12')])}
      ${group(t('settings:language.units'), [t('settings:language.unitsMetric'), t('settings:language.unitsImperial')])}
      <div class="ex-note ex-layout">
        <div><b>${esc(t('alpineExamples.ninja.name'))}</b> <bdi dir="ltr">${dates[0]}</bdi></div>
        <div>${icon(trainPath)} ${esc(t('looks:icons.train'))} <bdi dir="ltr">${times[0]}</bdi></div>
        <div>${icon('M2 20 9 5l4 8 3-6 6 13ZM7 10l2 2 2-2')} ${esc(t('alpineTour.board.trail'))} <bdi dir="ltr">${trails[0]}</bdi></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const groups = root.querySelectorAll<HTMLElement>('.ex-formats .ex-layout-row');
  const fields = root.querySelectorAll('.ex-formats bdi');
  const units = groups[2]!.querySelectorAll('button');
  const label = action.querySelector('span')!;
  let preset = 1;
  const selectors = [dates, times, trails].map((values, i) =>
    bindSwitcher(groups[i]!, index => {
      fields[i]!.textContent = values[index]!;
      if (i === 2) preset = 1 - index;
      label.textContent = units[preset]!.textContent;
      status.textContent = Array.from(fields, field => field.textContent).join(' · ');
    }));
  action.onclick = () => {
    const target = preset;
    selectors.forEach(select => select(target));
  };
}
