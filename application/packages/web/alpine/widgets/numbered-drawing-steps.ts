import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M11 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M21 17a4 4 0 1 1-8 0 4 4 0 1 1 8 0M15 7h3v3M9 17H6v-3');
const spots = [[14, 36], [55, 12], [42, 60], [85, 39], [14, 77], [71, 80], [87, 12], [43, 85]] as const;

export function render(t: Translate, locale: string) {
  const hint = t('alpineExamples.diagram.hint');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.numbered-drawing-steps'), subtitle: hint,
    hint: t('editor:callout.types.steps'), action: t('alpineExamples.diagram.add'), actionIcon: icon('M12 4v16M4 12h16'),
    body: `<div class="ex-diagram" lang="${esc(locale)}" role="group" aria-label="${esc(hint)}"
      data-remove="${esc(t('shell:standalone.removeStep'))}" data-reset="${esc(t('settings:appearance.custom.reset'))}"
      data-added="${esc(t('alpineExamples.diagram.added'))}" data-removed="${esc(t('alpineExamples.diagram.removed'))}">
      <svg viewBox="0 0 400 240" aria-hidden="true" fill="var(--paper)" stroke="var(--rule-2)" stroke-width="2">
        <rect x="2" y="2" width="396" height="236" rx="13" fill="var(--sheet)"/>
        <path d="M3 54h111v183H15q-12 0-12-12zM114 54h283"/>
        <rect x="12" y="69" width="91" height="34" rx="7" fill="var(--tint-wash)" stroke="var(--tint)"/>
        <g stroke-linecap="round" fill="none">
          <path stroke="var(--ink-2)" stroke-width="3" d="M21 21h19M21 28h19M21 35h19M133 20v16m-8-8h16M167 21h14l-7 14m-7 0h14M373 27h.1m6 0h.1m6 0h.1"/>
          <path stroke-width="7" d="M23 86h65M23 122h54M23 153h66M23 185h48M151 120h196M151 144h157M151 168h213M151 192h135"/>
          <path stroke="var(--ink-2)" stroke-width="11" d="M151 88h116"/>
          <path stroke="var(--tint)" stroke-width="4" d="M245 34h34M265 21l-7 7-5-4"/>
        </g>
      </svg>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const board = root.querySelector<HTMLElement>('.ex-diagram')!;
  const countLabel = status.textContent;
  const addLabel = action.querySelector('span')!;
  const add = addLabel.textContent;
  const number = new Intl.NumberFormat(board.lang);
  const pins: HTMLButtonElement[] = [];

  function update(message?: string) {
    pins.forEach((pin, i) => {
      pin.textContent = number.format(i + 1);
      pin.setAttribute('aria-label', `${board.dataset.remove} ${pin.textContent}`);
    });
    const count = `${countLabel} ${number.format(pins.length)} / ${number.format(spots.length)}`;
    status.textContent = message ? `${message} · ${count}` : count;
    addLabel.textContent = pins.length === spots.length ? board.dataset.reset! : add;
  }
  function place(x: number, y: number) {
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.style.left = x + '%';
    pin.style.top = y + '%';
    pin.onclick = event => {
      event.stopPropagation();
      const index = pins.indexOf(pin);
      pins.splice(index, 1);
      pin.remove();
      update(board.dataset.removed);
      (pins[index] ?? pins.at(-1) ?? action).focus({ preventScroll: true });
    };
    board.append(pin);
    pins.push(pin);
  }
  function start(message?: string) {
    pins.splice(0).forEach(pin => pin.remove());
    for (const [x, y] of spots.slice(0, 3)) place(x, y);
    update(message);
  }
  board.onclick = event => {
    if (pins.length === spots.length) return;
    const rect = board.getBoundingClientRect();
    const percent = (offset: number, size: number) => 100 * Math.max(16, Math.min(size - 16, offset)) / size;
    place(percent(event.clientX - rect.left, rect.width), percent(event.clientY - rect.top, rect.height));
    update(board.dataset.added);
  };
  action.onclick = () => {
    if (pins.length === spots.length) {
      start(board.dataset.reset);
      return;
    }
    const free = spots.find(([x, y]) => pins.every(pin =>
      Math.abs(parseFloat(pin.style.left) - x) > 12 || Math.abs(parseFloat(pin.style.top) - y) > 20));
    const [x, y] = free ?? spots[pins.length]!;
    place(x, y);
    update(board.dataset.added);
  };
  start();
}
