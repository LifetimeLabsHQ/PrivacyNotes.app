import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, trainPath, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M2 9h6v6H2zM16 3h6v6h-6zm0 12h6v6h-6zM8 12h2q2 0 2-2V8q0-2 2-2h2m-6 6q2 0 2 2v2q0 2 2 2h2');

export function render(t: Translate) {
  const nodes = [
    [t('alpineTour.board.trip'), 'M2 20 10 4l5 10 3-5 5 11zM7 10l3 2 3-2'],
    [t('looks:icons.train'), trainPath],
    [t('alpineTour.board.cabin'), 'm3 10 9-7 9 7v11H3zM10 21v-7h4v7'],
    [t('alpineTour.board.trail'), 'M12 22Q4 14 4 10a8 8 0 1 1 16 0q0 4-8 12zm3-12a3 3 0 1 1-6 0 3 3 0 1 1 6 0'],
  ] as const;
  return frame(t, {
    title: t('alpine.weekend'), subtitle: t('alpineTour.name.canvas'),
    hint: t('alpineTour.board.move'), action: t('alpineTour.board.arrange'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-map">
      <svg aria-hidden="true"><path/><path/><path/></svg>
      ${nodes.map(([name, path]) => `<button type="button" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight">${icon(path)}${esc(name)}</button>`).join('')}
    </div>`,
  });
}

export function mount({ root, action }: Controls) {
  const board = root.querySelector<HTMLElement>('.ex-map')!;
  const cards = Array.from(board.querySelectorAll('button'));
  const lines = board.querySelectorAll(':scope > svg > path');
  let side = false;
  let positions: { x: number; y: number }[];

  // Each coordinate is a fraction of the space the card can travel, so resizing preserves edits.
  function draw() {
    const w = board.clientWidth, h = board.clientHeight;
    if (!w || !h) return;
    const [center, ...ends] = cards.map((card, i) => {
      const { x, y } = positions[i]!;
      const left = x * (w - card.offsetWidth), top = y * (h - card.offsetHeight);
      card.style.left = left + 'px';
      card.style.top = top + 'px';
      return { x: left + card.offsetWidth / 2, y: top + card.offsetHeight / 2 };
    });
    const { x, y } = center!;
    ends.forEach((end, i) => {
      const mid = (x + end.x) / 2;
      lines[i]!.setAttribute('d', `M${x} ${y} C${mid} ${y} ${mid} ${end.y} ${end.x} ${end.y}`);
    });
  }
  function arrange() {
    const layout = side ? [[.15, .5], [.85, .06], [.85, .5], [.85, .94]] : [[.5, .5], [.12, .08], [.88, .08], [.5, .94]];
    const rtl = board.matches(':dir(rtl)');
    positions = layout.map(([x, y]) => ({ x: rtl ? 1 - x! : x!, y: y! }));
    draw();
  }
  cards.forEach((card, i) => {
    function move(left: number, top: number) {
      const x = left / (board.clientWidth - card.offsetWidth);
      const y = top / (board.clientHeight - card.offsetHeight);
      positions[i] = { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
      draw();
    }
    let dx: number, dy: number;
    card.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      const rect = card.getBoundingClientRect();
      dx = event.clientX - rect.left;
      dy = event.clientY - rect.top;
      card.setPointerCapture(event.pointerId);
    };
    card.onpointermove = event => {
      if (!card.hasPointerCapture(event.pointerId)) return;
      const rect = board.getBoundingClientRect();
      move(event.clientX - rect.left - dx, event.clientY - rect.top - dy);
    };
    card.onkeydown = event => {
      if (!event.key.startsWith('Arrow')) return;
      event.preventDefault();
      move(card.offsetLeft + (event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0),
        card.offsetTop + (event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0));
    };
  });
  action.onclick = () => { side = !side; arrange(); };
  arrange();
  const observer = new ResizeObserver(draw);
  observer.observe(board);
  cards.forEach(card => observer.observe(card));
  return () => observer.disconnect();
}
