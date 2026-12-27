import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M14 13a6 6 0 1 0-3-3l-8 8v3h4v-3h3v-2zM17 7h.01');

export function render(t: Translate, locale: string) {
  const modes = [t('auth:ladder.selfTag'), t('alpineExamples.custody.managed')];
  const row = (label: string, self: string, managed: string) => `<div class="ex-split">
    <dt>${esc(t(label))}</dt><dd><span>${esc(t(self))}</span><span hidden>${esc(t(managed))}</span></dd>
  </div>`;
  return frame(t, {
    symbol, title: t('security:accountTabs.keyCustody'), subtitle: t('auth:chooseMode.compareOptions'),
    hint: modes[0]!, action: modes[1]!, actionIcon: icon(swapPath),
    body: `<div class="ex-custody" lang="${esc(locale)}">
      ${switcher(t('security:accountTabs.keyCustody'), modes)}
      <dl class="ex-rows">
        ${row('security:custody.rowKey', 'alpineExamples.custody.device', 'alpineExamples.custody.backup')}
        ${row('alpineExamples.custody.lost', 'security:lockScreen.signInWithPhrase', 'alpineExamples.custody.provider')}
        ${row('alpineExamples.custody.access', 'alpineExamples.custody.private', 'alpineExamples.custody.held')}
      </dl>
      <div class="ex-chips"><button type="button" aria-pressed="false">${esc(t('alpineExamples.custody.simulate'))}</button></div>
      <div aria-live="polite"><div class="ex-note" hidden>
        <span>${esc(t('security:custody.rowDeviceSelf'))}</span>
        <span hidden>${esc(t('security:custody.rowDeviceCustodialSafeGeneric'))}</span>
        ${esc(t('security:custody.mfaStillApplies'))}
      </div></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const modes = root.querySelectorAll('.ex-choices button');
  const toggle = root.querySelector<HTMLButtonElement>('.ex-chips button')!;
  const outcome = root.querySelector<HTMLElement>('.ex-note')!;
  const pairs = root.querySelectorAll('dd, .ex-note');
  const label = action.querySelector('span')!;
  let mode = 0;
  const select = bindSwitcher(root, index => {
    mode = index;
    pairs.forEach(pair => pair.querySelectorAll('span').forEach((span, i) => { span.hidden = i !== mode; }));
    label.textContent = modes[1 - mode]!.textContent;
    status.textContent = modes[mode]!.textContent;
  });
  toggle.addEventListener('click', () => {
    outcome.hidden = !outcome.hidden;
    toggle.setAttribute('aria-pressed', String(!outcome.hidden));
  });
  action.addEventListener('click', () => select(1 - mode));
}
