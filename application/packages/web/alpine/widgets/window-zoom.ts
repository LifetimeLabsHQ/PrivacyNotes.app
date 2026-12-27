import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M11 17a6 6 0 1 1 0-12 6 6 0 0 1 0 12Zm5-1 5 5M11 8v6M8 11h6');

export function render(t: Translate, locale: string) {
  return frame(t, {
    symbol,
    title: t('settings:appearance.appZoomTitle'),
    subtitle: t('settings:appearance.appZoomDesc'),
    hint: '100%',
    action: t('common:palette.commands.zoomIn'),
    actionIcon: icon('M12 5v14M5 12h14'),
    body: `<div class="ex-zoom" lang="${esc(locale)}" data-reset="${esc(t('common:palette.commands.zoomReset'))}" data-in="${esc(t('common:palette.commands.zoomIn'))}">
      <div class="ex-typo-bar">
        <button type="button" class="ex-btn-sm" data-delta="-10" aria-label="${esc(t('common:palette.commands.zoomOut'))}" dir="ltr">-10%</button>
        <input type="range" min="80" max="130" step="10" value="100" aria-label="${esc(t('settings:appearance.appZoomTitle'))}">
        <button type="button" class="ex-btn-sm" data-delta="10" aria-label="${esc(t('common:palette.commands.zoomIn'))}" dir="ltr">+10%</button>
        <bdi class="ex-badge" dir="ltr">100%</bdi>
      </div>
      <div class="ex-note ex-zoom-app">
        <div class="ex-zoom-chrome">
          <span>${esc(t('shell:tagsRail.notes'))}</span>
          <span>${esc(t('shell:tagsRail.tasks'))}</span>
          <span>${esc(t('shell:tagsRail.calendar'))}</span>
        </div>
        <div class="ex-zoom-doc">
          <b>${esc(t('alpine.weekend'))}</b>
          <p>${esc(t('alpine.sampleTrip'))}</p>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-zoom')!;
  const slider = wrap.querySelector<HTMLInputElement>('input[type="range"]')!;
  const chrome = wrap.querySelector<HTMLElement>('.ex-zoom-chrome')!;
  const badge = wrap.querySelector<HTMLElement>('.ex-badge')!;
  const steps = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-delta]'));
  const actionLabel = action.querySelector('span')!;
  const pctFmt = new Intl.NumberFormat(wrap.lang, { style: 'percent' });

  function apply(raw: number) {
    const pct = Math.max(80, Math.min(130, Math.round(raw / 10) * 10));
    slider.value = String(pct);
    chrome.style.fontSize = `${(pct / 100).toFixed(2)}em`;
    const label = pctFmt.format(pct / 100);
    badge.textContent = label;
    status.textContent = label;
    steps[0]!.disabled = pct <= 80;
    steps[1]!.disabled = pct >= 130;
    actionLabel.textContent = pct >= 130 ? wrap.dataset.reset! : wrap.dataset.in!;
  }

  slider.addEventListener('input', () => apply(slider.valueAsNumber));
  steps.forEach(btn => btn.addEventListener('click', () => apply(slider.valueAsNumber + Number(btn.dataset.delta))));
  action.addEventListener('click', () => apply(slider.valueAsNumber >= 130 ? 100 : slider.valueAsNumber + 10));
  apply(100);
}
