import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 19 9 5l5 14M5.8 14h6.4M16 12h6m-3-3v6');

export function render(t: Translate, locale: string) {
  const smaller = t('editor:font.decreaseSize');
  const larger = t('editor:font.increaseSize');
  const presets = [
    [13, t('settings:appearance.textSizeSmall')],
    [15.5, t('settings:appearance.textSizeDefault')],
    [20, t('settings:appearance.textSizeLarge')],
    [26, t('settings:appearance.textSizeLargest')],
  ] as const;
  return frame(t, {
    symbol,
    title: t('settings:appearance.textSizeTitle'),
    subtitle: t('settings:appearance.textSizeDesc'),
    hint: '15.5 px',
    action: larger,
    actionIcon: icon('M12 5v14M5 12h14'),
    body: `<div class="ex-typo" data-locale="${esc(locale)}">
      <div class="ex-typo-bar">
        <button type="button" class="ex-btn-sm" data-step="-0.5" aria-label="${esc(smaller)}">-0.5</button>
        <input type="range" min="12" max="32" step="0.5" value="15.5" aria-label="${esc(t('settings:appearance.textSizeTitle'))}">
        <button type="button" class="ex-btn-sm" data-step="0.5" aria-label="${esc(larger)}">+0.5</button>
        <bdi class="ex-badge" dir="ltr">15.5 px</bdi>
      </div>
      <div class="ex-chips" role="group" aria-label="${esc(t('settings:appearance.textSizeTitle'))}">
        ${presets.map(([px, name]) => `<button type="button" data-px="${px}" aria-pressed="${px === 15.5}">${esc(name)}</button>`).join('')}
      </div>
      <div class="ex-note ex-typo-sample" contenteditable="true" dir="auto" spellcheck="false" aria-label="${esc(t('alpine.sampleText'))}">${esc(t('alpine.sampleTrip'))}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-typo')!;
  const slider = wrap.querySelector<HTMLInputElement>('input[type="range"]')!;
  const sample = wrap.querySelector<HTMLElement>('.ex-typo-sample')!;
  const badge = wrap.querySelector<HTMLElement>('.ex-badge')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const steps = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-step]'));
  const fmt = new Intl.NumberFormat(wrap.dataset.locale, { maximumFractionDigits: 1 });

  function apply(raw: number) {
    const px = Math.max(12, Math.min(32, Math.round(raw * 2) / 2));
    slider.value = String(px);
    sample.style.fontSize = `${px}px`;
    const text = `${fmt.format(px)} px`;
    badge.textContent = text;
    status.textContent = text;
    chips.forEach(chip => chip.setAttribute('aria-pressed', String(Number(chip.dataset.px) === px)));
    steps[0]!.disabled = px <= 12;
    steps[1]!.disabled = px >= 32;
  }

  slider.addEventListener('input', () => apply(slider.valueAsNumber));
  steps.forEach(btn => btn.addEventListener('click', () => apply(slider.valueAsNumber + Number(btn.dataset.step))));
  chips.forEach(chip => chip.addEventListener('click', () => apply(Number(chip.dataset.px))));
  action.addEventListener('click', () => apply(slider.valueAsNumber >= 32 ? 15.5 : slider.valueAsNumber + 1.5));
  apply(15.5);
}
