import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2');

export function render(t: Translate, locale: string) {
  const title = t('alpineTour.board.trip');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.linked-canvas-cards'), subtitle: t('alpine.weekend'),
    hint: t('alpineTour.board.move'), action: t('alpineExamples.duplicateBranch'),
    actionIcon: icon('M9 9h12v12H9zM15 6V3H3v12h3'),
    body: `<div class="ex-map ex-ccards" lang="${esc(locale)}">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g/><path/></svg>
      <button type="button" aria-expanded="false" title="${esc(t('editor:noteLink.open'))}">${symbol}${esc(title)}</button>
      <button type="button">${esc(t('alpineTour.board.cabin'))}</button>
      <button type="button">${esc(t('alpineTour.board.trail'))}</button>
    </div>
    <div class="ex-note" hidden><b>${esc(title)}</b><div>${esc(t('alpine.trip'))}</div>${esc(t('alpine.sampleTrip'))}</div>`,
  });
}

export function mount({ root, action }: Controls) {
  const board = root.querySelector<HTMLElement>('.ex-ccards')!;
  const links = board.querySelector('g')!;
  const guide = board.querySelector('svg > path')!;
  const preview = root.querySelector<HTMLElement>('.ex-note')!;
  const cards = Array.from(board.querySelectorAll('button'));
  const positions = new Map<HTMLButtonElement, { x: number; y: number }>();
  const rtl = board.matches(':dir(rtl)');
  let selected = cards[0]!;

  function draw() {
    let edge = 0;
    let parent = '';
    for (const [card, { x, y }] of positions) {
      card.style.left = x + '%';
      card.style.top = y + '%';
      card.setAttribute('aria-pressed', String(card === selected));
      if (card.hasAttribute('aria-expanded')) {
        parent = `M${x} ${y}`;
      } else {
        const path = links.children[edge++] ?? links.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
        path.setAttribute('d', `${parent}L${x} ${y}`);
      }
    }
  }
  function arrange() {
    // Fit the original and its copy into separate rows on the same board.
    const branches = cards.filter(card => card.hasAttribute('aria-expanded')).length;
    const children = cards.length / branches - 1;
    cards.forEach((card, i) => {
      const index = i % (children + 1);
      const branch = Math.floor(i / (children + 1));
      const x = index ? 76 : 24;
      const y = (branch + (index ? (index - .5) / children : .5)) * 100 / branches;
      positions.set(card, { x: rtl ? 100 - x : x, y });
    });
    draw();
  }
  function bind(card: HTMLButtonElement) {
    let dx = 0, dy = 0, dragged = false;
    function move(x: number, y: number) {
      const { clientWidth: w, clientHeight: h } = board;
      if (!w || !h) return;
      const mx = card.offsetWidth * 50 / w, my = card.offsetHeight * 50 / h;
      x = Math.max(mx, Math.min(100 - mx, x));
      y = Math.max(my, Math.min(100 - my, y));
      let lines = '';
      for (const [other, pos] of positions) {
        if (other === card) continue;
        if (Math.abs(x - pos.x) * w < 600) { x = pos.x; lines += `M${x} 0V100`; }
        if (Math.abs(y - pos.y) * h < 600) { y = pos.y; lines += `M0 ${y}H100`; }
      }
      guide.setAttribute('d', lines);
      selected = card;
      positions.set(card, { x, y });
      draw();
    }
    card.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      const rect = card.getBoundingClientRect();
      dx = event.clientX - rect.left - rect.width / 2;
      dy = event.clientY - rect.top - rect.height / 2;
      dragged = false;
      card.setPointerCapture(event.pointerId);
    };
    card.onpointermove = event => {
      if (!card.hasPointerCapture(event.pointerId)) return;
      const rect = board.getBoundingClientRect();
      const x = event.clientX - rect.left - dx, y = event.clientY - rect.top - dy;
      const pos = positions.get(card)!;
      if (!dragged && Math.hypot(x - pos.x * rect.width / 100, y - pos.y * rect.height / 100) < 4) return;
      dragged = true;
      move(x * 100 / rect.width, y * 100 / rect.height);
    };
    const clear = () => guide.removeAttribute('d');
    card.onlostpointercapture = card.onpointerup = card.onpointercancel = card.onkeyup = card.onblur = clear;
    card.onkeydown = event => {
      if (!event.key.startsWith('Arrow')) return;
      event.preventDefault();
      const { x, y } = positions.get(card)!;
      move(x + (event.key === 'ArrowRight' ? 4 : event.key === 'ArrowLeft' ? -4 : 0),
        y + (event.key === 'ArrowDown' ? 4 : event.key === 'ArrowUp' ? -4 : 0));
    };
    card.onclick = event => {
      if (dragged && event.detail) return;
      selected = card;
      preview.hidden = card.getAttribute('aria-expanded') !== 'false';
      for (const item of cards) {
        if (item.hasAttribute('aria-expanded')) item.setAttribute('aria-expanded', String(item === card && !preview.hidden));
      }
      draw();
    };
  }
  cards.forEach(bind);
  arrange();
  action.onclick = () => {
    if (action.disabled) return;
    const branch = selected === cards[0] ? cards.slice() : [selected];
    for (const original of branch) {
      const clone = original.cloneNode(true) as HTMLButtonElement;
      if (clone.hasAttribute('aria-expanded')) clone.setAttribute('aria-expanded', 'false');
      if (original === selected) selected = clone;
      cards.push(clone);
      board.append(clone);
      bind(clone);
    }
    arrange();
    action.disabled = true;
    action.setAttribute('aria-disabled', 'true');
  };
}
