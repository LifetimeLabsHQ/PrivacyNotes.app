import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

const timeouts = [1, 5, 15];
const lock = 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3';
export const symbol = icon(lock);

export function keypad(t: Translate, hint: string) {
  return `<div class="ex-pin" role="group" aria-label="${esc(t('security:biometricTab.fingerprintOnlyLockAction'))}">
    <small>${esc(hint)}</small>
    <div aria-live="polite"><bdi dir="ltr" aria-hidden="true">○ ○ ○ ○</bdi><span class="ex-badge" data-tone="warn" hidden>${esc(t('alpineExamples.pin.wrong'))}</span></div>
    <div class="ex-pin-keys" dir="ltr">
      ${Array.from('1234567890', digit => `<button class="ex-btn-sm" type="button" value="${digit}">${digit}</button>`).join('')}
      <button class="ex-btn-sm" type="button" value="Backspace" aria-label="${esc(t('alpineExamples.pin.backspace'))}">${icon('M9 5h13v14H9l-7-7zM12 9l6 6m0-6-6 6')}</button>
    </div>
  </div>`;
}

export function bindKeypad(root: HTMLElement, accept: (pin: string) => boolean) {
  const pad = root.querySelector<HTMLElement>('.ex-pin')!;
  const dots = pad.querySelector('bdi')!;
  const error = pad.querySelector<HTMLElement>('.ex-badge')!;
  let digits = '';
  function clear() {
    digits = '';
    dots.textContent = '○ ○ ○ ○';
    dots.hidden = false;
    error.hidden = true;
  }
  function input(key: string) {
    if (!error.hidden) clear();
    digits = key === 'Backspace' ? digits.slice(0, -1) : digits + key;
    dots.textContent = Array.from('1234', (_, i) => i < digits.length ? '●' : '○').join(' ');
    if (digits.length < 4) return;
    const pin = digits;
    clear();
    if (!accept(pin)) {
      dots.hidden = true;
      error.hidden = false;
    }
  }
  pad.querySelectorAll('button').forEach(button => button.addEventListener('click', () => input(button.value)));
  root.addEventListener('keydown', event => {
    if (pad.hidden || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (!/^(?:[0-9]|Backspace)$/.test(event.key)) return;
    event.preventDefault();
    if (!event.repeat || event.key === 'Backspace') input(event.key);
  });
  return clear;
}

export function render(t: Translate, locale: string) {
  const minutes = new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute' });
  const timeout = t('extension:vault.autoLock');
  return frame(t, {
    title: t('security:biometricTab.appLockHeading'), symbol, subtitle: timeout,
    body: `<div data-locked="${esc(t('notes:graph.layoutLocked'))}" data-unlock="${esc(t('security:lockScreen.unlock'))}">
      ${switcher(timeout, timeouts.map(value => minutes.format(value)))}
      <div class="ex-note"><b>${esc(t('alpine.weekend'))}</b><div>${esc(t('alpine.sampleTrip'))}</div></div>
    </div>${keypad(t, t('alpineExamples.pin.demo'))}`,
    hint: t('notes:editor.unlocked'), action: t('notes:editor.lockNow'), actionIcon: symbol,
  });
}

export function mount({ root, status, action }: Controls) {
  const note = root.querySelector<HTMLElement>('[data-locked]')!;
  const pad = root.querySelector<HTMLElement>('.ex-pin')!;
  const label = action.querySelector('span')!;
  const path = action.querySelector('path')!;
  const unlocked = status.textContent;
  const lockNow = label.textContent;
  let minutes = timeouts[0]!;
  function showLock(locked: boolean) {
    clear();
    const moveFocus = locked && note.contains(document.activeElement);
    note.hidden = locked;
    pad.hidden = !locked;
    if (moveFocus) pad.querySelector('button')!.focus({ preventScroll: true });
    status.textContent = locked ? note.dataset.locked! : `${unlocked} · ${minutes}m`;
    label.textContent = locked ? note.dataset.unlock! : lockNow;
    path.setAttribute('d', locked ? 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0M12 14v3' : lock);
  }
  const clear = bindKeypad(root, pin => {
    if (pin !== '1234') return false;
    showLock(false);
    action.focus({ preventScroll: true });
    return true;
  });
  bindSwitcher(root, index => {
    minutes = timeouts[index]!;
    showLock(false);
  });
  action.addEventListener('click', () => {
    showLock(pad.hasAttribute('hidden'));
    if (!pad.hidden) pad.querySelector('button')!.focus({ preventScroll: true });
  });
  showLock(false);
  return clear;
}
