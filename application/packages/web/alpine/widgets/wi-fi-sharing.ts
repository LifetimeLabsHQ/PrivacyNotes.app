import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M2 8q10-9 20 0M5 12q7-7 14 0M8.5 16q3.5-4 7 0M12 20h.1');

export function render(t: Translate, _locale: string) {
  return frame(t, {
    symbol, title: t('alpineFeatures.name.wi-fi-sharing'), subtitle: t('alpineTour.vault.sample'),
    body: `<div class="ex-wifi ex-split" data-hide="${esc(t('security:phraseView.hideQr'))}"
        data-preview="${esc(t('alpineExamples.wifi.preview'))}" data-empty="${esc(t('common:wifiForm.ssidPlaceholder'))}">
      <div>
        <label><small>${esc(t('common:wifiForm.ssid'))}</small>
          <span class="ex-text"><input value="Alpine-Cabin" dir="auto" maxlength="32" autocomplete="off" spellcheck="false"></span>
        </label>
        ${switcher(t('common:wifiForm.security'), ['WPA/WPA2', t('shell:contacts.open')])}
        <div data-password><small>${esc(t('collab:fields.wifiPassword'))}</small> <bdi>•••••••••••</bdi></div>
        <small data-open hidden>${esc(t('common:wifiForm.openHint'))}</small>
      </div>
      <div class="ex-note">
        <span>${icon('M12 2l9 4v6q0 6-9 10-9-4-9-10V6zM12 10v4')}</span>
        <svg hidden width="116" height="116" viewBox="-4 -4 29 29" shape-rendering="crispEdges" aria-hidden="true">
          <rect x="-4" y="-4" width="29" height="29" fill="white"/><path fill="black"/>
        </svg>
        <code dir="ltr" translate="no"></code>
      </div>
    </div>`,
    hint: t('alpineTour.vault.reveal'), action: t('security:phraseView.showQr'),
    actionIcon: icon('M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4M14 20h1M21 14h.1'),
  });
}

// Illustrative matrix only. Keep the three finder patterns and their separators clear of data.
function matrix(payload: string) {
  let seed = 2166136261;
  for (let i = 0; i < payload.length; i++) seed = Math.imul(seed ^ payload.charCodeAt(i), 16777619);
  let path = '';
  for (let y = 0; y < 21; y++) {
    for (let x = 0; x < 21; x++) {
      const distance = Math.max(Math.abs((x < 8 ? 3 : 17) - x), Math.abs((y < 8 ? 3 : 17) - y));
      const finder = distance <= 4 && (x < 8 || y < 8);
      seed = Math.imul(seed, 1664525) + 1013904223 | 0;
      if (finder ? distance === 3 || distance <= 1 : seed < 0) path += `M${x} ${y}h1v1h-1z`;
    }
  }
  return path;
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-wifi')!;
  const input = panel.querySelector('input')!;
  const shield = panel.querySelector<HTMLElement>('.ex-note span')!;
  const qr = panel.querySelector<SVGSVGElement>('.ex-note > svg')!;
  const payload = panel.querySelector('code')!;
  const label = action.querySelector('span')!;
  const show = label.textContent;
  const hint = status.textContent;
  let open = false;
  let visible = false;

  function update() {
    const valid = !!input.value.trim();
    const reveal = valid && visible;
    action.disabled = !valid;
    action.setAttribute('aria-expanded', String(reveal));
    label.textContent = reveal ? panel.dataset.hide! : show;
    status.textContent = !valid ? panel.dataset.empty! : reveal ? panel.dataset.preview! : hint;
    shield.hidden = reveal;
    qr.toggleAttribute('hidden', !reveal);
    // Match wifiBody's escaping without pulling the Vault dependency chain into static rendering.
    const ssid = input.value.replace(/([\\;,":])/g, '\\$1');
    const value = open ? `WIFI:T:nopass;S:${ssid};;` : `WIFI:T:WPA;S:${ssid};P:Pine!Lake49;;`;
    payload.textContent = reveal ? value : '';
    qr.querySelector('path')!.setAttribute('d', reveal ? matrix(value) : '');
  }
  bindSwitcher(panel, index => {
    open = index === 1;
    visible = open;
    panel.querySelector<HTMLElement>('[data-password]')!.hidden = open;
    panel.querySelector<HTMLElement>('[data-open]')!.hidden = !open;
    update();
  });
  input.addEventListener('input', update);
  action.addEventListener('click', () => {
    visible = !visible;
    update();
  });
  update();
}
