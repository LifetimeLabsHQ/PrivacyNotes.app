import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const lockIcon = 'M5 11h14v9H5zM8 11V7a4 4 0 0 1 8 0v4';
const unlockIcon = 'M5 11h14v9H5zM8 11V7a4 4 0 0 1 7.4-2';
export const symbol = icon(lockIcon);

export function render(t: Translate) {
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.read-only-items'),
    subtitle: t('shell:noteOptionsMenu.readOnlyDescription'),
    hint: on,
    action: t('common:actions.edit'),
    actionIcon: icon(unlockIcon),
    body: `<div class="ex-readonly" data-on="${esc(on)}" data-off="${esc(off)}" data-edit="${esc(t('common:actions.edit'))}" data-lock="${esc(t('alpineFeatures.name.read-only-items'))}">
      <div class="ex-ro-head">
        <b>${esc(t('alpine.weekend'))}</b>
        <span class="ex-badge" aria-live="polite">${esc(on)}</span>
      </div>
      <div class="ex-note">
        <label class="ex-text"><textarea rows="3" dir="auto" readonly spellcheck="false" aria-label="${esc(t('alpine.sampleText'))}">${esc(t('alpine.sampleTrip'))}</textarea></label>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-readonly')!;
  const field = wrap.querySelector('textarea')!;
  const badge = wrap.querySelector<HTMLElement>('.ex-badge')!;
  const actionLabel = action.querySelector('span')!;
  const actionPath = action.querySelector('path')!;
  let locked = true;

  function update() {
    field.readOnly = locked;
    wrap.toggleAttribute('data-locked', locked);
    badge.textContent = locked ? wrap.dataset.on! : wrap.dataset.off!;
    badge.dataset.tone = locked ? 'warn' : 'ok';
    status.textContent = locked ? wrap.dataset.lock! : wrap.dataset.edit!;
    actionLabel.textContent = locked ? wrap.dataset.edit! : wrap.dataset.lock!;
    actionPath.setAttribute('d', locked ? unlockIcon : lockIcon);
  }

  action.addEventListener('click', () => {
    locked = !locked;
    update();
    if (!locked) field.focus();
  });
  update();
}
