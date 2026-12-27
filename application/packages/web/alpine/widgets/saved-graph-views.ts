import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h14v19l-7-5-7 5zM9 8h6m-3-3v6');
const slots = [[50, 44], [17, 18], [17, 65], [83, 65], [83, 18]] as const;
const edges = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [3, 4]] as const;

export function render(t: Translate, locale: string) {
  const nodes = [
    [t('alpineTour.board.trip'), 'M2 20 10 4l5 10 3-5 5 11zM7 10l3 2 3-2'],
    [t('looks:icons.train'), trainPath],
    [t('alpineTour.board.cabin'), 'M2 11 12 3l10 8M5 9v12h14V9m-9 12v-7h4v7'],
    [t('alpineExamples.ninja.lake'), 'M2 10l6-7 5 6 3-4 6 5M2 14q3-3 7 0t7 0 6 0M2 20q3-3 7 0t7 0 6 0'],
    [t('alpineExamples.ninja.picnic'), 'M2 10h20l-3 10H5zM6 10l4-7m8 7-4-7m-4 11v2m4-2v2'],
  ] as const;
  const filter = t('notes:graph.searchGraphPlaceholder'), name = t('notes:graph.viewNameLabel');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.saved-graph-views'), subtitle: t('notes:graph.pinPosition'),
    hint: nodes[0][0], action: t('notes:graph.saveCurrentView'), actionIcon: symbol,
    body: `<div class="ex-gviews" lang="${esc(locale)}" data-pin="${esc(t('notes:graph.pinPosition'))}"
      data-unpin="${esc(t('notes:graph.unpinPosition'))}" data-saved="${esc(t('notes:graph.viewSavedToast'))}"
      data-edited="${esc(t('notes:graph.viewEdited'))}">
      <div class="ex-chips" role="group" aria-label="${esc(t('notes:graph.savedViews'))}">
        ${[nodes[0][0], nodes[4][0]].map(label => `<button type="button">${esc(label)}</button>`).join('')}
      </div>
      <label class="ex-text"><input type="search" aria-label="${esc(filter)}" placeholder="${esc(filter)}"></label>
      <div class="ex-graph" role="group" aria-label="${esc(t('notes:graph.canvasAria'))}">
        <svg aria-hidden="true">${edges.map(() => '<line/>').join('')}</svg>
        ${nodes.map(([label, path]) => `<button type="button">${icon(path)}<span>${esc(label)}</span></button>`).join('')}
      </div>
      <div hidden>${esc(t('notes:graph.emptyGraphTitle'))}</div>
      <div class="ex-chips">
        <button type="button" data-lock>${esc(t('notes:graph.lockLayout'))}</button>
        <button type="button" data-shuffle>${icon(swapPath)}${esc(t('alpineTour.board.arrange'))}</button>
      </div>
      <label class="ex-text"><input maxlength="40" aria-label="${esc(name)}" placeholder="${esc(name)}"></label>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-gviews')!;
  const choices = box.querySelector<HTMLElement>('.ex-chips')!;
  const graph = box.querySelector<HTMLElement>('.ex-graph')!;
  const nodes = Array.from(graph.querySelectorAll('button'));
  const lines = graph.querySelectorAll('line');
  const filter = box.querySelector<HTMLInputElement>('input[type="search"]')!;
  const name = box.querySelector<HTMLInputElement>('input[maxlength]')!;
  const lock = box.querySelector<HTMLButtonElement>('[data-lock]')!;
  const shuffle = box.querySelector<HTMLButtonElement>('[data-shuffle]')!;
  const views = [
    { positions: [0, 1, 2, 3, 4], pins: [0], locked: false, query: '' },
    { positions: [1, 2, 3, 4, 0], pins: [3, 4], locked: true, query: '' },
  ];
  let current = 0;
  let view = views[0]!;

  function draw() {
    const query = view.query.trim().toLocaleLowerCase(box.lang);
    nodes.forEach((node, i) => {
      const [x, y] = slots[view.positions[i]!]!;
      node.style.left = x + '%';
      node.style.top = y + '%';
      node.hidden = !node.textContent.toLocaleLowerCase(box.lang).includes(query);
      const pinned = view.pins.includes(i);
      node.setAttribute('aria-pressed', String(pinned));
      node.title = (pinned ? box.dataset.unpin : box.dataset.pin)!;
      node.setAttribute('aria-label', node.title + ' · ' + node.textContent);
    });
    edges.forEach(([a, b], i) => {
      const line = lines[i]!;
      line.style.display = nodes[a]!.hidden || nodes[b]!.hidden ? 'none' : '';
      for (const [n, end] of [[a, 1], [b, 2]] as const) {
        const [x, y] = slots[view.positions[n]!]!;
        line.setAttribute('x' + end, x + '%');
        line.setAttribute('y' + end, y + '%');
      }
    });
    graph.hidden = nodes.every(node => node.hidden);
    graph.nextElementSibling!.toggleAttribute('hidden', !graph.hidden);
    lock.setAttribute('aria-pressed', String(view.locked));
    shuffle.disabled = view.locked || view.pins.length >= nodes.length - 1;
    status.textContent = choices.children[current]!.textContent + (view === views[current] ? '' : ' · ' + box.dataset.edited);
  }

  function select(index: number) {
    current = index;
    view = views[index]!;
    filter.value = view.query;
    name.value = '';
    action.disabled = true;
    choices.querySelectorAll('button').forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    draw();
  }

  choices.querySelectorAll('button').forEach((button, i) => { button.onclick = () => select(i); });
  nodes.forEach((node, i) => {
    node.onclick = () => {
      const pins = view.pins.includes(i) ? view.pins.filter(pin => pin !== i) : [...view.pins, i];
      view = { ...view, pins };
      draw();
    };
  });
  lock.onclick = () => {
    view = { ...view, locked: !view.locked };
    draw();
  };
  shuffle.onclick = () => {
    const free = view.positions.filter((_, i) => !view.pins.includes(i));
    free.push(free.shift()!);
    view = { ...view, positions: view.positions.map((slot, i) => view.pins.includes(i) ? slot : free.shift()!) };
    draw();
  };
  filter.oninput = () => {
    view = { ...view, query: filter.value };
    draw();
  };
  name.oninput = () => {
    action.disabled = !name.value.trim() || Array.from(choices.children).some(choice => choice.textContent === name.value.trim());
  };
  name.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) action.click();
  };
  action.onclick = () => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name.value.trim();
    const index = views.push(view) - 1;
    button.onclick = () => select(index);
    choices.append(button);
    select(index);
    status.textContent = box.dataset.saved!.replace('{{name}}', () => button.textContent);
    button.focus();
  };
  select(0);
}
