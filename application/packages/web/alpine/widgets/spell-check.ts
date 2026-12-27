import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 17 8 6l4 11M5.5 13h5M14 14l2 2 4-5');

export function render(t: Translate) {
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  return frame(t, {
    symbol,
    title: t('settings:appearance.spellCheckTitle'),
    subtitle: t('shell:noteOptionsMenu.spellCheck'),
    hint: on,
    action: off,
    actionIcon: icon('M4 17 8 6l4 11M5.5 13h5'),
    body: `<div class="ex-spell" data-on="${esc(on)}" data-off="${esc(off)}">
      <div class="ex-note ex-spell-note" data-check="true" dir="ltr">
        We packed the <button type="button" class="ex-typo-word" data-bad="reciept" data-good="receipt">reciept</button>
        and left early for the <button type="button" class="ex-typo-word" data-bad="mountian" data-good="mountain">mountian</button>
        lake trail.
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-spell')!;
  const note = wrap.querySelector<HTMLElement>('.ex-spell-note')!;
  const words = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-typo-word'));
  const actionLabel = action.querySelector('span')!;
  let enabled = true;

  function update() {
    note.dataset.check = String(enabled);
    const remaining = words.filter(w => w.textContent === w.dataset.bad).length;
    status.textContent = enabled ? `${wrap.dataset.on} · ${remaining}` : wrap.dataset.off!;
    actionLabel.textContent = enabled ? wrap.dataset.off! : wrap.dataset.on!;
  }

  words.forEach(w => w.addEventListener('click', () => {
    if (!enabled) return;
    const isBad = w.textContent === w.dataset.bad;
    w.textContent = isBad ? w.dataset.good! : w.dataset.bad!;
    w.toggleAttribute('data-fixed', isBad);
    update();
  }));
  action.addEventListener('click', () => {
    enabled = !enabled;
    update();
  });
  update();
}
