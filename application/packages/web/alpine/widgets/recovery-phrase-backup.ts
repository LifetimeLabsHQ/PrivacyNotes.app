import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 12l3 3 5-6');
const words = ['alpine', 'meadow', 'river', 'pine', 'cedar', 'summit', 'lantern', 'trail', 'pebble', 'glacier', 'harbor', 'compass'];
const mask = '••••••';

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.recovery-phrase-backup'), subtitle: t('alpineExamples.recovery.sample'),
    body: `<div class="ex-layout ex-recovery" data-hide="${esc(t('alpineExamples.recovery.hide'))}"
      data-return="${esc(t('alpineExamples.recovery.return'))}" data-covered="${esc(t('alpineExamples.recovery.covered'))}">
      <div class="ex-note" dir="ltr" translate="no">${words.map((_, i) =>
        `<div><small>${number.format(i + 1)}</small> <b>${mask}</b></div>`).join('')}</div>
      <button type="button" class="ex-btn-sm">${esc(t('alpineExamples.recovery.show'))}</button>
    </div>`,
    hint: t('alpineFeatures.name.interactive-demo'), action: t('alpineExamples.recovery.background'), actionIcon: icon(swapPath),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-recovery')!;
  const cells = panel.querySelectorAll('b');
  const toggle = panel.querySelector('button')!;
  const label = action.querySelector('span')!;
  const show = toggle.textContent;
  const background = label.textContent;
  const hint = status.textContent;
  let revealed = false;
  let covered = false;
  function update() {
    const visible = revealed && !covered;
    cells.forEach((cell, i) => { cell.textContent = visible ? words[i]! : mask; });
    toggle.disabled = covered;
    toggle.textContent = visible ? panel.dataset.hide! : show;
    label.textContent = covered ? panel.dataset.return! : background;
    status.textContent = covered ? panel.dataset.covered! : hint;
  }
  toggle.addEventListener('click', () => {
    revealed = !revealed;
    update();
  });
  action.addEventListener('click', () => {
    covered = !covered;
    update();
  });
}
