import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M8 2h8v5H8zM12 7v4m-8 5v-5h16v5M1 16h6v6H1zM20 15l4 4-4 4-4-4z');

export function render(t: Translate, _locale: string) {
  const presets = [t('notes:newMenu.flowchart'), t('alpineExamples.checklistFlow')];
  const yes = t('trackers:custom.yes'), no = t('trackers:custom.no');
  const flow = `graph LR
  A[${t('notes:newMenu.note')}] --> B{${t('looks:icons.link')}?}
  B -->|${yes}| C[${t('notes:footer.graph')}]
  B -->|${no}| D[${t('shell:contextMenu.archive')}]`;
  const checklist = `graph LR
  A(${t('notes:newMenu.task')}) --> B{${t('common:actions.done')}?}
  B -->|${yes}| C(${t('common:actions.next')})
  B -->|${no}| D[${t('common:actions.edit')}]`;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.mermaid-diagrams'), subtitle: presets[0]!,
    hint: t('importExport:preview.previewLabel'), action: presets[1]!, actionIcon: icon(swapPath),
    body: `${switcher(t('alpineProduct.examples'), presets)}
      <div class="ex-split ex-flow">
        <label class="ex-text"><textarea dir="ltr" rows="4" maxlength="800" spellcheck="false" wrap="off"
          aria-label="${esc(t('shell:clipper.sourceLabel'))}" data-other="${esc(checklist)}">${esc(flow)}</textarea></label>
        <div dir="ltr"><svg width="100%" role="img" aria-label="${esc(t('editor:codeBlock.diagramAlt'))}"
          font-size="15" font-weight="600" text-anchor="middle" fill="var(--ink)"></svg></div>
      </div>`,
  });
}

type Card = { label: string; shape: string; x: number; y: number; incoming: number };
const node = /^(\w+)(?:\[([^\]]+)\]|\{([^}]+)\}|\(([^)]+)\))?$/;

function layout(source: string) {
  const lines = source.trim().split(/\n+/).map(line => line.trim());
  if (!/^(graph|flowchart)\s+LR$/.test(lines.shift()!) || !lines.length || lines.length > 12) return;
  const cards = new Map<string, Card>();
  const edges: { from: Card; to: Card; label: string }[] = [];
  function read(value: string) {
    const match = node.exec(value);
    if (!match) return;
    const [, id, box, diamond, round] = match;
    const card = cards.get(id!) ?? { label: id!, shape: '', x: 0, y: 0, incoming: 0 };
    if (box || diamond || round) {
      card.label = (box || diamond || round)!;
      card.shape = diamond ? 'diamond' : round ? 'round' : '';
    }
    cards.set(id!, card);
    return card;
  }
  for (const line of lines) {
    const parts = /^(.+?)\s*-->\s*(?:\|([^|]+)\|\s*)?(.+)$/.exec(line);
    if (!parts) return;
    const from = read(parts[1]!), to = read(parts[3]!);
    if (!from || !to) return;
    to.incoming++;
    edges.push({ from, to, label: parts[2] ?? '' });
  }

  // Wait for every predecessor so merged branches share a column regardless of source order.
  const remaining = new Set(cards.values());
  const columns: Card[][] = [];
  while (remaining.size) {
    const column = [...remaining].filter(card => !card.incoming);
    if (!column.length) return;
    columns.push(column);
    for (const card of column) {
      remaining.delete(card);
      for (const edge of edges) if (edge.from === card) edge.to.incoming--;
    }
  }
  const height = Math.max(...columns.map(column => column.length)) * 72;
  columns.forEach((column, i) => column.forEach((card, j) => {
    card.x = 48 + i * 148;
    card.y = height / 2 + (j - (column.length - 1) / 2) * 72;
  }));
  return { cards, edges, height, width: columns.length * 148 - 52 };
}

export function mount({ root, status, action }: Controls) {
  const input = root.querySelector('textarea')!;
  const svg = root.querySelector<SVGSVGElement>('.ex-flow svg')!;
  const names = Array.from(root.querySelectorAll('.ex-choices button'), button => button.textContent!);
  const sources = [input.defaultValue, input.dataset.other!];
  const preview = status.textContent;
  function add(tag: string, attrs: Record<string, string | number>) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
    svg.append(element);
    return element;
  }
  function label(value: string, x: number, y: number, width: number) {
    const text = add('text', { x, y });
    text.textContent = value;
    if (value.length * 9 > width) {
      text.setAttribute('textLength', String(width));
      text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
  }
  function draw() {
    const graph = layout(input.value);
    svg.replaceChildren();
    svg.parentElement!.hidden = !graph;
    status.textContent = graph ? preview : input.getAttribute('aria-label');
    if (!graph) return;
    svg.setAttribute('viewBox', `0 0 ${graph.width} ${graph.height}`);
    // Fit both sample diagrams on a phone. Longer custom flows can scroll.
    svg.style.minWidth = sources.includes(input.value) ? '' : Math.round(graph.width * .72) + 'px';
    for (const { from, to, label: name } of graph.edges) {
      const x = from.x + 46, end = to.x - 46, mid = (x + end) / 2;
      add('path', { d: `M${x} ${from.y} C${mid} ${from.y} ${mid} ${to.y} ${end} ${to.y}`,
        stroke: 'var(--tint)', 'stroke-width': 2, fill: 'none' });
      add('path', { d: `M${end} ${to.y}l-8 -4v8Z`, fill: 'var(--tint)' });
      if (name) label(name, mid, (from.y + to.y) / 2 + (to.y > from.y ? 23 : -13), 50);
    }
    for (const { x, y, shape, label: name } of graph.cards.values()) {
      const diamond = shape === 'diamond';
      const card = diamond ? add('path', { d: `M${x - 46} ${y}l46 -33 46 33-46 33Z` })
        : add('rect', { x: x - 46, y: y - 21, width: 92, height: 42, rx: shape ? 21 : 7 });
      card.setAttribute('stroke', diamond ? 'var(--tint)' : 'var(--rule-2)');
      card.setAttribute('fill', diamond ? 'var(--tint-wash)' : 'var(--paper)');
      label(name, x, y + 5, diamond ? 62 : 80);
    }
  }
  let current = 0;
  const select = bindSwitcher(root, index => {
    current = index;
    input.value = sources[index]!;
    root.querySelector('.ex-subtitle')!.textContent = names[index]!;
    action.querySelector('span')!.textContent = names[1 - index]!;
    draw();
  });
  input.oninput = draw;
  action.onclick = () => select(1 - current);
  draw();
}
