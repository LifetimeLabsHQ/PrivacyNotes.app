import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M12 9V3m3 11 5 4m-11-4-5 4M10 3h4M2 17l3 3m14 0 3-3');

export function render(t: Translate, locale: string) {
  const names = [t('alpineExamples.rollup.trip'), t('alpineTour.board.trail'), t('notes:templates.starter.packingName'),
    t('alpineTour.board.cabin'), t('alpineExamples.kanban.tickets'), t('alpineExamples.ninja.picnic'),
    t('alpineExamples.ninja.name'), t('alpineExamples.kanban.snacks')];
  const neighbors = names.map(() => [] as number[]);
  for (const [a, b] of [[0, 1], [0, 2], [0, 3], [0, 4], [1, 5], [1, 6], [2, 7]] as const) {
    neighbors[a]!.push(b);
    neighbors[b]!.push(a);
  }
  const number = new Intl.NumberFormat(locale);
  const steps = [t('notes:canvas.unitSteps_one'), t('notes:canvas.unitSteps_other')]
    .map((label, i) => label.replace('{{count}}', number.format(i + 1)));
  const hubs = neighbors.slice(0, 3).map((links, i) =>
    names[i] + ' · ' + t('notes:graph.statsLinks_other').replace('{{count}}', number.format(links.length)));

  function neighborhood(center: number) {
    const direct = neighbors[center]!;
    const nodes = direct.map((id, i) => ({ id, angle: i * 2 * Math.PI / direct.length, parent: -1 }));
    direct.forEach((id, parent) => {
      const children = neighbors[id]!.filter(other => other !== center);
      children.forEach((child, i) => nodes.push({
        id: child, angle: nodes[parent]!.angle + (i - (children.length - 1) / 2) * .58, parent,
      }));
    });
    const points = nodes.map(({ angle, parent }) => {
      const radius = parent < 0 ? 43 : 84;
      return [Math.round(radius * Math.sin(angle)), Math.round(-radius * Math.cos(angle))];
    });
    return `<div class="ex-gexpl-map"${center ? ' hidden' : ''}>
      <svg viewBox="-100 -100 200 200" aria-hidden="true">
        ${nodes.map(({ parent }, i) => {
          const [x, y] = points[i]!;
          const [px, py] = points[parent] ?? [0, 0];
          return `<line x1="${px}" y1="${py}" x2="${x}" y2="${y}" stroke="currentColor"${parent < 0 ? '' : ' data-second stroke-dasharray="4 3"'}/>`;
        }).join('')}
        <circle r="10" fill="currentColor"/>
        ${points.map(([x, y], i) => `<g transform="translate(${x} ${y})"${i < direct.length ? '' : ' data-second'}>
          <circle r="12" stroke="currentColor" fill="var(--sheet)"/><text text-anchor="middle" y="5" fill="currentColor">${number.format(i + 1)}</text></g>`).join('')}
      </svg>
      <div><b>${esc(names[center]!)}</b>${nodes.map(({ id, parent }, i) =>
        `<div${parent < 0 ? '' : ' data-second'}><span class="ex-badge">${number.format(i + 1)}</span> ${esc(names[id]!)}</div>`).join('')}</div>
    </div>`;
  }

  return frame(t, {
    symbol, title: t('notes:graph.inboxHubs'), subtitle: t('alpineFeatures.name.explore-your-graph'),
    hint: hubs[0]!, action: steps[1]!, actionIcon: icon(swapPath),
    body: `<div class="ex-gexpl">
      <div class="ex-chips">${hubs.map((hub, i) => `<button type="button" aria-pressed="${!i}">${esc(hub)}</button>`).join('')}</div>
      ${hubs.map((_, i) => neighborhood(i)).join('')}
      <small>${esc(t('notes:graph.depthLabel'))}</small>${switcher(t('notes:graph.depthLabel'), steps)}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-gexpl')!;
  const hubs = box.querySelectorAll('.ex-chips button');
  const maps = box.querySelectorAll<HTMLElement>('.ex-gexpl-map');
  const steps = box.querySelectorAll('.ex-choices button');
  let hub = 0, depth = 0;
  function update() {
    hubs.forEach((button, i) => button.setAttribute('aria-pressed', String(i === hub)));
    maps.forEach((map, i) => { map.hidden = i !== hub; });
    box.querySelectorAll<HTMLElement | SVGElement>('[data-second]').forEach(item => {
      item.style.display = depth ? '' : 'none';
    });
    status.textContent = hubs[hub]!.textContent + ' · ' + steps[depth]!.textContent;
    action.querySelector('span')!.textContent = steps[1 - depth]!.textContent;
  }
  hubs.forEach((button, i) => button.addEventListener('click', () => { hub = i; update(); }));
  const select = bindSwitcher(box, i => { depth = i; update(); });
  action.onclick = () => select(1 - depth);
  update();
}
