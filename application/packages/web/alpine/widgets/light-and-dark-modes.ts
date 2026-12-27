import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z');

export function render(t: Translate) {
  const light = t('settings:appearance.light');
  const dark = t('settings:appearance.dark');
  const auto = t('settings:appearance.modeAuto');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.light-and-dark-modes'),
    subtitle: t('settings:appearance.modeTitle'),
    hint: light,
    action: dark,
    actionIcon: icon(swapPath),
    body: `<div class="ex-modes" data-light="${esc(light)}" data-dark="${esc(dark)}" data-auto="${esc(auto)}">
      ${switcher(t('settings:appearance.modeTitle'), [light, dark, auto])}
      <div class="ex-mode-card" data-mode="light">
        <div class="ex-mode-side">
          <b>${esc(t('shell:tagsRail.notes'))}</b>
          <span>${esc(t('alpine.weekend'))}</span>
          <span>${esc(t('alpineExamples.ninja.name'))}</span>
        </div>
        <div class="ex-mode-main">
          <b>${esc(t('alpine.weekend'))}</b>
          <p>${esc(t('alpine.sampleTrip'))}</p>
          <span class="ex-mode-link">${esc(t('alpineTour.board.trail'))}</span>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-modes')!;
  const card = wrap.querySelector<HTMLElement>('.ex-mode-card')!;
  const actionLabel = action.querySelector('span')!;
  const labels = [wrap.dataset.light!, wrap.dataset.dark!, wrap.dataset.auto!];
  const modes = ['light', 'dark', 'auto'] as const;
  let current = 0;

  const select = bindSwitcher(wrap, i => {
    current = i;
    card.dataset.mode = modes[i]!;
    status.textContent = labels[i]!;
    actionLabel.textContent = labels[(i + 1) % labels.length]!;
  });
  action.addEventListener('click', () => select((current + 1) % modes.length));
}
