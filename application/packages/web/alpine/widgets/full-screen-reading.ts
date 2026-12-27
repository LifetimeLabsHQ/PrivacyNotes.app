import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5');

export function render(t: Translate, locale: string) {
  const presets = [85, 100, 120, 140];
  return frame(t, {
    symbol,
    title: t('common:palette.commands.fullScreen'),
    subtitle: t('alpineFeatures.name.full-screen-reading'),
    hint: '100%',
    action: t('common:palette.commands.zoomIn'),
    actionIcon: icon('M12 5v14M5 12h14'),
    body: `<div class="ex-fs" lang="${esc(locale)}" data-reset="${esc(t('common:palette.commands.zoomReset'))}" data-in="${esc(t('common:palette.commands.zoomIn'))}">
      <div class="ex-chips" role="group" aria-label="${esc(t('common:palette.commands.fullScreen'))}">
        ${presets.map(pct => `<button type="button" data-pct="${pct}" aria-pressed="${pct === 100}" dir="ltr">${pct}%</button>`).join('')}
      </div>
      <div class="ex-note ex-fs-stage">
        <article>
          <b>${esc(t('alpine.weekend'))}</b>
          <p>${esc(t('alpine.sampleTrip'))}</p>
          <p>${esc(t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''))}</p>
        </article>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-fs')!;
  const article = wrap.querySelector<HTMLElement>('article')!;
  const buttons = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-pct]'));
  const actionLabel = action.querySelector('span')!;
  const pctFmt = new Intl.NumberFormat(wrap.lang, { style: 'percent' });
  let pct = 100;

  function apply(next: number) {
    pct = next;
    article.style.fontSize = `${(pct / 100).toFixed(2)}em`;
    buttons.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.pct) === pct)));
    status.textContent = pctFmt.format(pct / 100);
    actionLabel.textContent = pct >= 140 ? wrap.dataset.reset! : wrap.dataset.in!;
  }

  buttons.forEach(b => b.addEventListener('click', () => apply(Number(b.dataset.pct))));
  action.addEventListener('click', () => {
    const idx = buttons.findIndex(b => Number(b.dataset.pct) === pct);
    const next = idx >= buttons.length - 1 ? 100 : Number(buttons[idx + 1]!.dataset.pct);
    apply(next);
  });
  apply(100);
}
