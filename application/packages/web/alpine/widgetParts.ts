import { escapeHtml as esc } from '../src/escapeHtml.ts';

export type Translate = (key: string) => string;

export type Controls = {
  root: HTMLElement;
  status: HTMLElement;
  action: HTMLButtonElement;
};

export const personPath = 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M5 20a7 6 0 0 1 14 0';
export const trainPath = 'M5 14V6q0-3 7-3t7 3v8q0 4-7 4t-7-4M5 10h14M8 14h.1m7.9 0h.1M9 18l-4 4m10-4 4 4';
export const swapPath = 'M4 8h16l-4-4M20 16H4l4 4';

export function icon(path: string) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}

export function switcher(label: string, names: string[]) {
  return `<div class="ex-choices" role="group" aria-label="${esc(label)}">${names.map((name, i) =>
    `<button type="button" aria-pressed="${i === 0}">${esc(name)}</button>`).join('')}</div>`;
}

export function bindSwitcher(root: HTMLElement, change: (index: number) => void) {
  const buttons = root.querySelectorAll<HTMLButtonElement>('.ex-choices button');
  function select(index: number) {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    change(index);
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => select(i)));
  return select;
}

export function bindCopy(button: HTMLButtonElement, input: HTMLInputElement, panel: HTMLElement, status: HTMLElement) {
  button.addEventListener('click', async () => {
    const value = input.value;
    try {
      await navigator.clipboard.writeText(value);
      if (input.value === value) status.textContent = panel.dataset.copied!;
    } catch {
      if (!input.isConnected || input.value !== value) return;
      input.focus();
      input.select();
      status.textContent = panel.dataset.error!;
    }
  });
}

export function appendMatches(target: Element, text: string, ranges: '' | ReturnType<typeof window.pnSearch.highlightRanges>) {
  let offset = 0;
  for (const [start, end] of ranges ? ranges(text) : []) {
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    target.append(text.slice(offset, start), mark);
    offset = end;
  }
  target.append(text.slice(offset));
  return offset > 0;
}

export function task(label: string, done = false) {
  return `<label class="ex-task"><input type="checkbox"${done ? ' checked' : ''}><span>${esc(label)}</span></label>`;
}

export function frame(t: Translate, options: {
  title: string; subtitle: string; symbol?: string; body: string;
  hint: string; action: string; actionIcon: string;
}) {
  const { title, subtitle, symbol, body, hint, action, actionIcon } = options;
  const reset = esc(t('settings:appearance.custom.reset'));
  return `<div class="ex-head">
    ${symbol ? `<span class="ex-symbol">${symbol}</span>` : `<img src="/onboarding/alpine-lake.webp" loading="lazy" width="54" height="48" alt="${esc(t('alpine.lakeAlt'))}">`}
    <div><b class="ex-title">${esc(title)}</b><span class="ex-subtitle">${esc(subtitle)}</span></div>
    <button type="button" class="ex-reset" aria-label="${reset}">${icon('M3 4v6h6M3 10a9 9 0 1 1 2 8')}<span>${reset}</span></button>
  </div>
  <div class="ex-body">${body}</div>
  <div class="ex-foot"><span role="status" dir="auto">${esc(hint)}</span>
    <button type="button" class="ex-action">${actionIcon}<span>${esc(action)}</span></button>
  </div>`;
}
