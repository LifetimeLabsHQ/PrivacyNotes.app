import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 3h16v18H4zM8 8h8M8 12h4M8 16h3M16 14v4m-2-2h4');

export function render(t: Translate, _locale: string) {
  const items = [
    ['softwareLicense', 'licensedTo', 'demo@example.com', 'auth:loginForm.licenseKeyField', 'DEMO-0000-TEST', 'license'],
    ['apiCredential', 'apiKey', 'demo_key_000', 'common:customForm.fields.secret', 'demo_secret_000', 'api'],
    ['server', 'hostname', 'demo.example.com', 'auth:loginForm.passwordLabel', 'demo_server_000', 'demo'],
    ['bankAccount', 'bank', 'demo.example.com', 'common:customForm.fields.accountNumber', '0000 0000 0000', 'bank'],
  ] as const;
  const eye = `<button type="button" hidden aria-expanded="false" data-show="${esc(t('notes:editor.show'))}" data-hide="${esc(t('notes:editor.hide'))}">
    <span>${icon('M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0')}</span>
    <span hidden>${icon('M3 3l18 18M10 5q7-2 12 7l-2 3M5 6l-3 6q6 10 15 6m-8-8q-1 5 5 5')}</span>
  </button>`;
  const field = (label: string, type: string, value: string) =>
    `<div><span>${esc(t(label))}</span><input aria-label="${esc(t(label))}" type="${type}" value="${esc(value)}" autocomplete="off" dir="ltr">${type === 'password' ? eye : ''}</div>`;
  const name = esc(t('auth:loginForm.fieldNamePlaceholder'));
  const value = esc(t('auth:loginForm.fieldValuePlaceholder'));
  const title = t('alpineFeatures.name.custom-vault-items');
  return frame(t, {
    symbol, title, subtitle: t('alpineTour.vault.sample'),
    body: `<div class="ex-cvault">${switcher(title, items.map(([key]) => t('common:customForm.presets.' + key)))}
      ${items.map(([, label, plain, secretLabel, secret, host], index) =>
        `<div class="ex-vault"${index ? ' hidden' : ''}>
          ${field('common:customForm.fields.' + label, 'text', plain)}
          ${field(secretLabel, 'password', secret)}
          ${field('shell:vaultItem.fieldExpires', 'date', '2030-06-30')}
          ${field('shell:vaultItem.fieldUrl', 'url', 'https://' + host + '.example.com')}
        </div>`).join('')}
      <template><div class="ex-cvault-field">
        <input aria-label="${name}" placeholder="${name}" autocomplete="off">
        <select aria-label="${esc(t('auth:loginForm.fieldTypeLabel'))}">
          <option value="text">${esc(t('auth:loginForm.fieldTypeText'))}</option>
          <option value="password">${esc(t('alpineExamples.cvault.concealed'))}</option>
        </select>
        <input aria-label="${value}" placeholder="${value}" autocomplete="off">${eye}
      </div></template></div>`,
    hint: t('alpineTour.vault.reveal'), action: t('alpineExamples.cvault.add'), actionIcon: icon('M5 12h14M12 5v14'),
  });
}

export function mount({ root, action }: Controls) {
  const panels = root.querySelectorAll<HTMLElement>('.ex-cvault .ex-vault');
  const template = root.querySelector('template')!;
  let current = panels[0]!;
  function bind(row: HTMLElement) {
    const input = row.querySelector<HTMLInputElement>('input:last-of-type')!;
    const button = row.querySelector('button')!;
    const select = row.querySelector('select');
    function display(show: boolean) {
      button.hidden = select?.value === 'text';
      input.type = button.hidden || show ? 'text' : 'password';
      button.setAttribute('aria-label', show ? button.dataset.hide! : button.dataset.show!);
      button.setAttribute('aria-expanded', String(show));
      button.querySelectorAll('span').forEach((part, i) => { part.hidden = i !== Number(show); });
    }
    button.addEventListener('click', () => display(input.type === 'password'));
    select?.addEventListener('change', () => display(false));
    display(false);
  }
  panels.forEach(panel => bind(panel.querySelector('button')!.parentElement!));
  bindSwitcher(root, index => {
    current.querySelectorAll<HTMLButtonElement>('[aria-expanded="true"]').forEach(button => button.click());
    current.hidden = true;
    current = panels[index]!;
    current.hidden = false;
  });
  action.addEventListener('click', () => {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    current.append(row);
    bind(row);
    row.querySelector('input')!.focus();
  });
}
