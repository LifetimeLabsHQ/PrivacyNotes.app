import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0');
const towns = [
  { name: 'Bern', x: 72, y: 40, contact: 'Lina', routes: [3.2, 5.4] },
  { name: 'Thun', x: 190, y: 86, contact: 'Noah', routes: [4.8, 7.3] },
  { name: 'Kandersteg', x: 290, y: 140, contact: 'Mia', routes: [6.5, 9.2] },
];
const points = [[-32, -13], [20, -15], [37, 10], [-12, 15], [-45, 9], [5, -2]];
const filters = [1, 2, 3, 0, 2, 2];

export function render(t: Translate, locale: string) {
  const title = t('common:ninja.features.placesMap.label');
  const km = new Intl.NumberFormat(locale, { style: 'unit', unit: 'kilometer', maximumFractionDigits: 1 });
  const labels = [t('notes:vaultFilter.all'), t('notes:newMenu.journal'), t('shell:tagsRail.files'), t('shell:tagsRail.contacts')];
  const types = [t('importExport:counts.journal_one'), t('alpineExamples.places.photo'), t('notes:newMenu.contact'),
    t('notes:newMenu.task'), t('alpineExamples.places.route'), t('alpineExamples.places.route')];
  const total = (town: typeof towns[number]) => town.routes.reduce((sum, value) => sum + value, 0);
  return frame(t, {
    symbol, title, subtitle: t('alpineTour.board.trip'),
    hint: km.format(towns.reduce((sum, town) => sum + total(town), 0)),
    action: t('common:actions.next'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-pmap" lang="${esc(locale)}">
      ${switcher(title, labels)}
      <div class="ex-pmap-map" dir="ltr">
        <svg viewBox="0 0 360 180" preserveAspectRatio="none" aria-hidden="true">
          <path fill="var(--tint-wash)" d="M-10 6L80 8 126 68 215 70 260 118 370 128V148L254 134 206 83 118 82 72 22-10 20Z"/>
          <path fill="none" stroke="var(--rule-2)" stroke-width="3" d="M0 62H92L159 110H227L308 169H360M100 0V66L22 180M236 0L174 91V180"/>
          ${towns.map(({ x, y }, i) => `<g transform="translate(${x} ${y})">
            <path fill="none" stroke="var(--sheet)" stroke-width="2" d="M-60-22H60M-60-13H60M-60-2H60M-60 10H60M-60 23H60M-45-30V30M-32-30V30M-12-30V30M5-30V30M20-30V30M37-30V30M50-30V30"/>
            <g data-town="${i}" fill="var(--tint)" stroke="var(--sheet)" display="none">
              <path fill="none" stroke="var(--tint)" stroke-width="1.4" d="M-45 9V-13H-12V-2H-32V10M5-2V23H50V-13H37V10H20"/>
              ${points.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="2.6"/>`).join('')}
            </g>
          </g>`).join('')}
        </svg>
        ${towns.map(({ name, x, y }) => `<button type="button" class="ex-pmap-pin" style="left:${x / 3.6}%;top:${y / 1.8}%">${name} <b></b></button>`).join('')}
        <button type="button" class="ex-btn-sm" hidden>${esc(t('media:viewer.zoomOut'))}</button>
      </div>
      ${towns.map(town => {
        const values = [town.name, town.name + '.jpg', town.contact, t('alpineExamples.ninja.picnic'), ...town.routes.map(d => km.format(d))];
        return `<div class="ex-rows" hidden data-summary="${esc(town.name + ' · ' + km.format(total(town)))}">
          ${values.map((value, i) => `<div><span>${esc(types[i]!)}</span><bdi>${esc(value)}</bdi></div>`).join('')}
        </div>`;
      }).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-pmap')!;
  const map = panel.querySelector('svg')!;
  const pins = panel.querySelectorAll<HTMLButtonElement>('.ex-pmap-map button.ex-pmap-pin');
  const back = panel.querySelector<HTMLButtonElement>('.ex-btn-sm')!;
  const lists = panel.querySelectorAll<HTMLElement>('.ex-rows');
  const groups = map.querySelectorAll('g[data-town]');
  const overview = map.getAttribute('viewBox')!;
  const hint = status.textContent;
  const number = new Intl.NumberFormat(panel.lang);
  let selected = -1;
  let filter = 0;

  function show(index: number) {
    selected = index;
    const town = towns[index];
    const visible = filters.map(type => !filter || type === filter);
    const count = number.format(visible.filter(Boolean).length);
    map.setAttribute('viewBox', town ? `${town.x - 60} ${town.y - 30} 120 60` : overview);
    back.hidden = !town;
    pins.forEach((pin, i) => {
      pin.hidden = !!town;
      pin.querySelector('b')!.textContent = count;
      const group = groups[i]!;
      group.setAttribute('display', i === index ? 'inline' : 'none');
      group.querySelector('path')!.setAttribute('display', visible[4] ? 'inline' : 'none');
      group.querySelectorAll('circle').forEach((circle, j) => circle.setAttribute('display', visible[j] ? 'inline' : 'none'));
      const list = lists[i]!;
      list.hidden = i !== index;
      list.querySelectorAll('div').forEach((row, j) => { row.hidden = !visible[j]; });
    });
    status.textContent = town ? lists[index]!.dataset.summary! : hint;
  }

  pins.forEach((pin, i) => { pin.onclick = () => { show(i); back.focus({ preventScroll: true }); }; });
  back.onclick = () => {
    const pin = pins[selected]!;
    show(-1);
    pin.focus({ preventScroll: true });
  };
  action.onclick = () => show(selected === towns.length - 1 ? -1 : selected + 1);
  bindSwitcher(panel, index => { filter = index; show(selected); })(0);
}
