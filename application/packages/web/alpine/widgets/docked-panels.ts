import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM14 4v16');

export function render(t: Translate) {
  const positions = [
    t('editor:align.left'),
    t('editor:align.right'),
    t('settings:appearance.contentWidthFull'),
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.docked-panels'),
    subtitle: t('notes:footer.graph'),
    hint: positions[1]!,
    action: positions[0]!,
    actionIcon: icon(swapPath),
    body: `<div class="ex-dock">
      ${switcher(t('alpineFeatures.name.docked-panels'), positions)}
      <div class="ex-dock-stage" data-dock="right">
        <div class="ex-note ex-dock-main">
          <b>${esc(t('alpine.weekend'))}</b>
          <p>${esc(t('alpine.sampleTrip'))}</p>
        </div>
        <div class="ex-note ex-dock-panel">
          <span class="ex-badge">${esc(t('notes:footer.graph'))}</span>
          <div>${esc(t('alpineExamples.ninja.name'))}</div>
          <div>${esc(t('alpineTour.board.cabin'))}</div>
          <div>${esc(t('alpineTour.board.trail'))}</div>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-dock')!;
  const stage = wrap.querySelector<HTMLElement>('.ex-dock-stage')!;
  const tabs = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const actionLabel = action.querySelector('span')!;
  const modes = ['left', 'right', 'full'] as const;
  let current = 1;

  const select = bindSwitcher(wrap, i => {
    current = i;
    stage.dataset.dock = modes[i]!;
    status.textContent = tabs[i]!.textContent!;
    actionLabel.textContent = tabs[(i + 1) % modes.length]!.textContent!;
  });
  select(1);
  action.addEventListener('click', () => select((current + 1) % modes.length));
}
