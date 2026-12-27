import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';
import { bindKeypad, keypad } from './app-lock.ts';

export const symbol = icon('M12 2l9 4v6q0 6-9 10-9-4-9-10V6zM12 7v6m0 3h.1');

export function render(t: Translate, locale: string) {
  const count = new Intl.NumberFormat(locale);
  const notes = (n: number) => `${count.format(n)} ${t('importExport:counts.note_other')}`;
  const locked = t('notes:graph.layoutLocked');
  return frame(t, {
    title: t('security:duressPin.heading'), symbol, subtitle: t('alpineExamples.pin.compare'),
    body: `<div class="ex-split">
      <div class="ex-note" data-normal="${esc(t('alpineExamples.pin.normal'))}"
        data-open="${esc(notes(3))} · ${esc(t('notes:editor.unlocked'))}"
        data-wiped="${esc(notes(0))} · ${esc(t('alpineExamples.pin.signedOut'))}">
        <b>${esc(t('settings:devices.thisDevice'))}</b>
        <div><span class="ex-badge">${esc(notes(3))} · ${esc(locked)}</span></div>
      </div>
      <div class="ex-note"><b>${esc(t('alpineExamples.pin.vault'))}</b>
        <div><span class="ex-badge">${esc(t('alpineExamples.pin.copies'))}</span></div>
      </div>
    </div>${keypad(t, t('security:biometricTab.fingerprintOnlyLockAction'))}`,
    hint: locked, action: t('alpineExamples.pin.duress'), actionIcon: icon('M5 12h14m-6-6 6 6-6 6'),
  });
}

export function mount({ root, status, action }: Controls) {
  const device = root.querySelector<HTMLElement>('[data-normal]')!;
  const local = device.querySelector<HTMLElement>('.ex-badge')!;
  const vault = root.querySelector<HTMLElement>('.ex-split > :last-child .ex-badge')!;
  const label = action.querySelector('span')!;
  const duress = label.textContent;
  let wiped = false;
  function attempt(pin: string) {
    if (pin !== '9999' && pin !== '1234') return false;
    wiped = pin === '9999';
    local.textContent = wiped ? device.dataset.wiped! : device.dataset.open!;
    local.dataset.tone = wiped ? 'warn' : 'ok';
    if (wiped) vault.dataset.tone = 'ok';
    else delete vault.dataset.tone;
    status.textContent = wiped ? vault.textContent : local.textContent;
    label.textContent = wiped ? device.dataset.normal! : duress;
    return true;
  }
  const clear = bindKeypad(root, attempt);
  action.addEventListener('click', () => {
    clear();
    attempt(wiped ? '1234' : '9999');
  });
  return clear;
}
