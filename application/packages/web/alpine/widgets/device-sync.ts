import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M10 17H3V4h16v4M2 20h9M14 10h8v11h-8zM18 18h.1');

export function render(t: Translate, locale: string) {
  const free = t('landing:pricing.freeSync');
  const unlimited = t('billing:checkout.benefitDevices');
  const plans = [t('shell:filesList.free') + ' · ' + free, t('billing:checkout.stepPro') + ' · ' + unlimited];
  const ago = new Intl.RelativeTimeFormat(locale, { style: 'narrow' }).format(-2, 'minute');
  const activity = t('settings:devices.lastActive').replace('{{time}}', ago);
  const row = (name: string, detail: string, current = false) => `<div${name === 'iPad' ? ' hidden' : ''}>
    <label class="ex-text"><input dir="auto" value="${name}" aria-label="${esc(t('settings:devices.renameField'))} · ${name}">
      ${icon('M4 20l4-1L21 6l-3-3L5 16zM15 6l3 3')}</label>
    <span class="ex-badge">${esc(detail)}</span>
    ${current ? '' : `<button type="button" class="ex-btn-sm">${esc(t('common:actions.remove'))}</button>`}
  </div>`;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.device-sync'), subtitle: t('settings:devices.heading'),
    body: `${switcher(t('settings:tabs.plan'), plans)}
      <div class="ex-dsync ex-rows" data-limit="${esc(t('security:deviceLimit.title'))}"
        data-unlimited="${esc(unlimited)}" data-connect="${esc(t('shell:apps.stepConnect'))}">
        ${row('MacBook Air', t('settings:devices.thisDevice'), true)}
        ${row('iPhone', activity)}
        ${row('iPad', t('settings:syncStatus.synced'))}
      </div>`,
    hint: free, action: t('shell:apps.stepConnect') + ' iPad', actionIcon: icon('M12 5v14M5 12h14'),
  });
}

export function mount({ root, status, action }: Controls) {
  const list = root.querySelector<HTMLElement>('.ex-dsync')!;
  const rows = Array.from(list.querySelectorAll<HTMLElement>('div'));
  const tablet = rows[2]!;
  const nextDevice = () => tablet.hidden ? tablet : rows.find(row => row.hidden);
  const label = action.querySelector('span')!;
  const free = status.textContent;
  let pro = false;

  function update() {
    const next = nextDevice();
    action.hidden = !next;
    if (next) label.textContent = list.dataset.connect + ' ' + next.querySelector('input')!.value;
    status.textContent = pro ? list.dataset.unlimited! : free;
  }

  bindSwitcher(root, index => {
    pro = index === 1;
    if (!pro && rows.every(row => !row.hidden)) tablet.hidden = true;
    update();
  });
  for (const row of rows) {
    const input = row.querySelector('input')!;
    input.addEventListener('blur', () => { input.value = input.value.trim() || input.defaultValue; });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) input.blur();
    });
    row.querySelector('button')?.addEventListener('click', () => {
      row.hidden = true;
      update();
      action.focus();
    });
  }
  action.addEventListener('click', () => {
    const next = nextDevice();
    if (!next) return;
    if (!pro && rows.filter(row => !row.hidden).length >= 2) {
      status.textContent = list.dataset.limit! + ' · ' + free;
      return;
    }
    next.hidden = false;
    update();
    next.querySelector('input')!.focus();
  });
}
