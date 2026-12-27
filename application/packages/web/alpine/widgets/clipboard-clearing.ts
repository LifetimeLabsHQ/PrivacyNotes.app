import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M9 5H5v16h14V5h-4M9 3h6v4H9zM8 12h8m-8 4h5');
const durations = [15, 30, 60];
const seconds = (locale: string) => new Intl.NumberFormat(locale, { style: 'unit', unit: 'second', unitDisplay: 'narrow' });

export function render(t: Translate, locale: string) {
  const units = seconds(locale);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.clipboard-clearing'), subtitle: t('alpineExamples.clipboard.sample'),
    body: switcher(t('extension:vault.clearClipboard'), durations.map(value => units.format(value))) +
      `<div class="ex-note ex-layout ex-clipboard" data-locale="${esc(locale)}" data-normal="${esc(t('alpine.weekend'))}"
        data-kept="${esc(t('alpineExamples.clipboard.kept'))}" data-cleared="${esc(t('alpineExamples.clipboard.cleared'))}">
        <div class="ex-chips"><bdi aria-live="polite">${esc(t('notes:noteRow.empty'))}</bdi>
          <span class="ex-badge" role="timer" hidden></span></div>
        <div class="ex-bar" aria-hidden="true" hidden><span></span></div>
        <div class="ex-chips">
          <button type="button">${esc(t('alpineExamples.clipboard.secret'))}</button>
          <button type="button">${esc(t('alpineExamples.clipboard.normal'))}</button>
        </div>
      </div>`,
    hint: t('extension:vault.clearClipboard'), action: t('notes:footer.lockApp'),
    actionIcon: icon('M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-clipboard')!;
  const value = panel.querySelector('bdi')!;
  const badge = panel.querySelector<HTMLElement>('.ex-badge')!;
  const bar = panel.querySelector<HTMLElement>('.ex-bar')!;
  const fill = bar.querySelector('span')!;
  const units = seconds(panel.dataset.locale!);
  const empty = value.textContent;
  const hint = status.textContent;
  let duration = durations[0]!;
  let deadline = 0;
  let animation: Animation | undefined;
  let tick: AbortSignal | undefined;

  function stop() {
    tick?.removeEventListener('abort', countdown);
    if (animation) {
      animation.onfinish = null;
      animation.cancel();
      animation = undefined;
    }
    deadline = 0;
    badge.hidden = bar.hidden = true;
  }
  function clear() {
    stop();
    value.textContent = empty;
    status.textContent = panel.dataset.cleared!;
  }
  function countdown() {
    const left = deadline - performance.now();
    if (left <= 0) return clear();
    const remaining = Math.ceil(left / 1000);
    badge.textContent = units.format(remaining);
    tick = AbortSignal.timeout(Math.ceil(left - (remaining - 1) * 1000));
    tick.addEventListener('abort', countdown, { once: true });
  }
  function copySecret() {
    stop();
    value.textContent = 'Alp!49kT#7mQ';
    status.textContent = hint;
    badge.hidden = false;
    deadline = performance.now() + duration * 1000;
    countdown();
    if (typeof fill.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    bar.hidden = false;
    animation = fill.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: duration * 1000 });
    animation.onfinish = clear;
  }
  bindSwitcher(root, i => {
    duration = durations[i]!;
    if (deadline) copySecret();
  });
  const buttons = panel.querySelectorAll('button');
  buttons[0]!.addEventListener('click', copySecret);
  buttons[1]!.addEventListener('click', () => {
    stop();
    value.textContent = panel.dataset.normal!;
    status.textContent = panel.dataset.kept!;
  });
  action.addEventListener('click', () => {
    if (deadline) clear();
    else if (value.textContent === empty) copySecret();
    else status.textContent = panel.dataset.kept!;
  });
  return stop;
}
