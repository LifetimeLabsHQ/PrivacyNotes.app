import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6v12M12 6v12M4 12h8M17 10l2-2v10m-2 0h4');
const defaults = [24, 19, 16];

export function render(t: Translate, locale: string) {
  const levels = [1, 2, 3].map(n => t('editor:heading.level').replace('{{level}}', n.toLocaleString(locale)));
  const scopes = [1, 2, 3].map(n => t('editor:heading.sizeScope').replace('{{level}}', n.toLocaleString(locale)));
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.heading-sizes'),
    subtitle: scopes[0]!,
    hint: `${levels[0]} · 24 px`,
    action: t('settings:appearance.custom.reset'),
    actionIcon: icon('M3 4v6h6M3 10a9 9 0 1 1 2 8'),
    body: `<div class="ex-headings" lang="${esc(locale)}" data-scopes="${esc(JSON.stringify(scopes))}">
      ${switcher(t('alpineFeatures.name.heading-sizes'), levels)}
      <div class="ex-typo-bar">
        <button type="button" class="ex-btn-sm" data-step="-2" aria-label="${esc(t('editor:font.decreaseSize'))}">-2</button>
        <input type="range" min="13" max="34" step="1" value="${defaults[0]}" aria-label="${esc(t('alpineFeatures.name.heading-sizes'))}">
        <button type="button" class="ex-btn-sm" data-step="2" aria-label="${esc(t('editor:font.increaseSize'))}">+2</button>
        <bdi class="ex-badge" dir="ltr">24 px</bdi>
      </div>
      <div class="ex-note ex-h-preview">
        <div class="ex-h" data-h="0">${esc(t('alpine.weekend'))}</div>
        <div class="ex-h" data-h="1">${esc(t('alpineExamples.ninja.name'))}</div>
        <div class="ex-h" data-h="2">${esc(t('alpineTour.board.trail'))}</div>
        <div class="ex-h" data-h="1">${esc(t('alpineExamples.kanban.title'))}</div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-headings')!;
  const slider = wrap.querySelector<HTMLInputElement>('input[type="range"]')!;
  const badge = wrap.querySelector<HTMLElement>('.ex-badge')!;
  const subtitle = root.querySelector<HTMLElement>('.ex-subtitle')!;
  const headings = Array.from(wrap.querySelectorAll<HTMLElement>('.ex-h'));
  const steps = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-step]'));
  const tabs = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const scopes = JSON.parse(wrap.dataset.scopes!) as string[];
  const fmt = new Intl.NumberFormat(wrap.lang);
  const sizes = [...defaults];
  let level = 0;

  function draw() {
    const px = sizes[level]!;
    slider.value = String(px);
    badge.textContent = `${fmt.format(px)} px`;
    subtitle.textContent = scopes[level]!;
    headings.forEach(el => {
      const h = Number(el.dataset.h);
      el.style.fontSize = `${sizes[h]}px`;
      el.toggleAttribute('data-selected', h === level);
    });
    steps[0]!.disabled = px <= 13;
    steps[1]!.disabled = px >= 34;
    status.textContent = `${tabs[level]!.textContent} · ${fmt.format(px)} px`;
  }

  function setSize(val: number) {
    sizes[level] = Math.max(13, Math.min(34, val));
    draw();
  }

  bindSwitcher(wrap, i => {
    level = i;
    draw();
  });
  slider.addEventListener('input', () => setSize(slider.valueAsNumber));
  steps.forEach(btn => btn.addEventListener('click', () => setSize(sizes[level]! + Number(btn.dataset.step))));
  action.addEventListener('click', () => {
    const def = defaults[level]!;
    setSize(sizes[level] === def ? Math.min(34, def + 6) : def);
  });
  draw();
}
