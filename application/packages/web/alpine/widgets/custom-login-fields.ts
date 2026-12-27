import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM7 9h3m4 0h3M7 15h3m4 0h3');

export function render(t: Translate, locale: string) {
  const name = esc(t('auth:loginForm.fieldNamePlaceholder'));
  const value = esc(t('auth:loginForm.fieldValuePlaceholder'));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.custom-login-fields'), subtitle: t('alpineExamples.lookalike.saved'),
    hint: t('alpineTour.vault.reveal'), action: t('shell:contacts.addField'), actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-cfields" lang="${esc(locale)}" data-copy="${esc(t('shell:vaultItem.copyField'))}"
      data-copied="${esc(t('shell:vaultItem.copied'))}" data-failed="${esc(t('common:ninja.lorem.copyFailed'))}">
      <div class="ex-note">
        <bdi>app.example.com</bdi> · <bdi>ana@example.com</bdi>
        <div class="ex-chips"><bdi>sso.example.com</bdi>
          <button type="button" aria-pressed="true"><span>${esc(t('auth:loginForm.removeWebsite'))}</span><span hidden>${esc(t('shell:contacts.addWebsite'))} · sso.example.com</span></button>
        </div>
      </div>
      <b>${esc(t('auth:loginForm.customFieldsLabel'))}</b>
      <div class="ex-note">
        <strong>${esc(t('auth:loginForm.licenseKeyField'))}</strong> · <code aria-live="polite">••••-••••-••••</code>
        <div class="ex-chips">
          <button type="button" aria-expanded="false"><span>${esc(t('shell:vaultItem.reveal'))}</span><span hidden>${esc(t('notes:editor.hide'))}</span></button>
          <button type="button" data-license>${esc(t('common:customForm.copyLicenseKey'))}</button>
        </div>
      </div>
      <template><div class="ex-note">
        <div class="ex-split">
          <label class="ex-text">${name}<input dir="auto" autocomplete="off"></label>
          <label class="ex-text">${value}<input dir="auto" autocomplete="off"></label>
        </div>
        <div class="ex-chips"><button type="button" disabled>${esc(t('auth:loginForm.copyField'))}</button>
          <button type="button">${esc(t('auth:loginForm.removeField'))}</button></div>
      </div></template>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-cfields')!;
  const site = panel.querySelector('button')!;
  const extra = panel.querySelector<HTMLElement>('.ex-chips bdi')!;
  site.onclick = () => {
    extra.hidden = !extra.hidden;
    site.setAttribute('aria-pressed', String(!extra.hidden));
    site.querySelectorAll('span').forEach((span, i) => span.hidden = i !== Number(extra.hidden));
  };
  const license = 'DEMO-4827-ALPS';
  const code = panel.querySelector('code')!;
  const mask = code.textContent;
  const reveal = panel.querySelector<HTMLButtonElement>('[aria-expanded]')!;
  reveal.onclick = () => {
    const visible = reveal.getAttribute('aria-expanded') === 'false';
    reveal.setAttribute('aria-expanded', String(visible));
    reveal.querySelectorAll('span').forEach((span, i) => span.hidden = i !== Number(visible));
    code.textContent = visible ? license : mask;
  };
  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = label + ' · ' + panel.dataset.copied;
    } catch {
      status.textContent = panel.dataset.failed!;
    }
  }
  panel.querySelector<HTMLButtonElement>('[data-license]')!.onclick = () => copy(panel.querySelector('strong')!.textContent!, license);
  const template = panel.querySelector('template')!;
  action.onclick = () => {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const [name, value] = row.querySelectorAll('input');
    const button = row.querySelector('button')!;
    const fallback = button.textContent;
    row.oninput = () => {
      const label = name!.value.trim();
      button.disabled = !label || !value!.value;
      button.textContent = label ? panel.dataset.copy!.replace('{{label}}', () => label) : fallback;
    };
    button.onclick = () => copy(name!.value.trim(), value!.value);
    row.querySelector<HTMLButtonElement>('button:last-child')!.onclick = () => {
      row.remove();
      action.focus();
    };
    panel.append(row);
    name!.focus();
  };
}
