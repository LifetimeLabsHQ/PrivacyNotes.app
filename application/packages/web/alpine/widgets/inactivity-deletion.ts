import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h14M5 21h14M7 3v4l5 5-5 5v4M17 3v4l-5 5 5 5v4');

export function render(t: Translate, locale: string) {
  const days = new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long' });
  const selector = (label: string, values: number[], initial: number) => `<label>${esc(t(label))}
    <select>${values.map(n => `<option value="${n}"${n === initial ? ' selected' : ''}>${esc(days.format(n))}</option>`).join('')}</select>
  </label>`;
  return frame(t, {
    symbol, title: t('settings:dms.tab'), subtitle: t('alpineExamples.idle.demo'),
    hint: t('alpineExamples.idle.safe'), action: t('alpineExamples.idle.checkIn'), actionIcon: icon('M4 12l5 5L20 6'),
    body: `<div class="ex-idle" lang="${esc(locale)}">
      <div class="ex-split">
        ${selector('alpineExamples.idle.wait', [90, 180, 365], 90)}
        ${selector('alpineExamples.idle.grace', [7, 14, 30], 14)}
      </div>
      <div class="ex-bar" aria-hidden="true"><span></span></div>
      <div class="ex-dates" aria-live="polite">
        <div>${esc(t('shell:tagsRail.sortLastActive'))}<bdi></bdi></div>
        <div><span>${esc(t('editor:callout.types.warning'))}</span><bdi></bdi></div>
        <div>${esc(t('settings:dms.deletesOnLabel'))}<bdi></bdi></div>
      </div>
      <div class="ex-chips">
        <button type="button" class="ex-btn-sm" data-step="${esc(t('alpineExamples.idle.step'))}"></button>
        <span class="ex-badge" aria-live="polite"></span>
      </div>
      <small>${esc(t('settings:dms.factDevicesStay'))}</small>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-idle')!;
  const [wait, grace] = panel.querySelectorAll('select');
  const dates = panel.querySelectorAll('bdi');
  const bar = panel.querySelector<HTMLElement>('.ex-bar span')!;
  const step = panel.querySelector('button')!;
  const elapsed = panel.querySelector<HTMLElement>('.ex-badge')!;
  const safe = status.textContent;
  const warning = panel.querySelector('.ex-dates span')!.textContent;
  const date = new Intl.DateTimeFormat(panel.lang, { dateStyle: 'medium', timeZone: 'UTC' });
  const days = new Intl.NumberFormat(panel.lang, { style: 'unit', unit: 'day', unitDisplay: 'long' });
  const amount = new Intl.NumberFormat(panel.lang, { signDisplay: 'always' });
  let idle = 0;

  function update() {
    const limit = Number(wait!.value);
    const end = limit + Number(grace!.value);
    [0, limit, end].forEach((offset, i) => {
      dates[i]!.textContent = date.format(Date.UTC(2026, 9, 14 + offset));
    });
    bar.style.width = `${100 * idle / end}%`;
    elapsed.textContent = days.format(idle);
    elapsed.dataset.tone = idle === limit ? 'warn' : 'ok';
    status.textContent = idle === limit ? warning : safe;
    step.disabled = idle === limit;
    step.textContent = step.disabled ? warning : step.dataset.step!.replace('{{days}}', amount.format(Math.min(30, limit - idle)));
  }

  function checkIn() {
    idle = 0;
    update();
  }

  step.addEventListener('click', () => {
    idle = Math.min(idle + 30, Number(wait!.value));
    update();
  });
  panel.addEventListener('change', checkIn);
  action.addEventListener('click', checkIn);
  update();
}
