import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M10 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0M12 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0M10 7l6 2M8 9l1 7m3 1 5-5');
const links = [[0, 1], [0, 3], [0, 4], [0, 6], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]] as const;

export function render(t: Translate) {
  const notes = [
    [50, 46, t('alpineTour.board.trip'), 'M2 20 10 4l5 10 3-5 5 11zM7 10l3 2 3-2'],
    [29, 17, t('looks:icons.train'), trainPath],
    [15, 48, t('alpineExamples.kanban.tickets'), 'M2 5h20v4a3 3 0 0 0 0 6v4H2v-4a3 3 0 0 0 0-6zM15 5v3m0 3v2m0 3v3'],
    [32, 79, t('alpineTour.board.cabin'), 'M2 11 12 3l10 8M5 9v12h14V9m-9 12v-7h4v7'],
    [70, 74, t('alpineTour.board.trail'), 'M12 22Q4 14 4 10a8 8 0 1 1 16 0q0 4-8 12zm3-12a3 3 0 1 1-6 0 3 3 0 1 1 6 0'],
    [85, 43, t('alpineExamples.ninja.lake'), 'M2 10l6-7 5 6 3-4 6 5M2 14q3-3 7 0t7 0 6 0M2 20q3-3 7 0t7 0 6 0'],
    [65, 19, t('alpineExamples.ninja.picnic'), 'M2 10h20l-3 10H5zM6 10l4-7m8 7-4-7m-4 11v2m4-2v2'],
  ] as const;
  const near = t('notes:graph.focus1Hop'), far = t('notes:graph.focus2Hop');
  return frame(t, {
    symbol, title: t('alpine.weekend'), subtitle: t('alpineFeatures.name.graph-view'),
    hint: notes[0][2] + ' · ' + near, action: far, actionIcon: icon(swapPath),
    body: `<div class="ex-graph" role="group" aria-label="${esc(t('notes:graph.canvasAria'))}"
      data-near="${esc(near)}" data-far="${esc(far)}" data-connections="${esc(t('notes:connections.title'))}">
      <svg aria-hidden="true">${links.map(([a, b]) =>
        `<line x1="${notes[a][0]}%" y1="${notes[a][1]}%" x2="${notes[b][0]}%" y2="${notes[b][1]}%"/>`).join('')}</svg>
      ${notes.map(([x, y, label, path], i) =>
        `<button type="button" style="left:${x}%;top:${y}%" aria-pressed="${i === 0}">${icon(path)}<span>${esc(label)}</span></button>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const graph = root.querySelector<HTMLElement>('.ex-graph')!;
  const nodes = graph.querySelectorAll('button');
  const edges = graph.querySelectorAll('line');
  const { near, far, connections } = graph.dataset;
  const adjacent = Array.from(nodes, () => new Set<number>());
  for (const [a, b] of links) {
    adjacent[a]!.add(b);
    adjacent[b]!.add(a);
  }
  let focus = 0, expanded = false;

  function draw() {
    const neighbors = adjacent[focus]!;
    const farther = new Set<number>();
    links.forEach(([a, b], i) => {
      const direct = a === focus || b === focus;
      const second = expanded && !direct && neighbors.has(a) !== neighbors.has(b);
      edges[i]!.toggleAttribute('data-direct', direct);
      edges[i]!.toggleAttribute('data-second', second);
      if (second) farther.add(neighbors.has(a) ? b : a);
    });
    nodes.forEach((node, i) => {
      node.setAttribute('aria-pressed', String(i === focus));
      node.toggleAttribute('data-direct', neighbors.has(i));
      node.toggleAttribute('data-second', farther.has(i));
    });
    status.textContent = nodes[focus]!.textContent + ' · ' + (expanded ? far : near);
    action.querySelector('span')!.textContent = expanded ? near! : far!;
  }
  nodes.forEach((node, i) => {
    const names = Array.from(adjacent[i]!, other => nodes[other]!.textContent);
    node.setAttribute('aria-description', [connections, ...names].join(' · '));
    node.onclick = () => { focus = i; draw(); };
  });
  action.onclick = () => { expanded = !expanded; draw(); };
  draw();
}
