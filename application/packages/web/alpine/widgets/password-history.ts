import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { defaultPwGen, generatePassword } from '../../src/passwordGen.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l4 2');

export function render(t: Translate, locale: string) {
  const dates = new Intl.RelativeTimeFormat(locale);
  const row = (label: string) => `<div class="ex-chips" role="group" aria-label="${esc(label)}">
    <span>${esc(label)}</span><code dir="ltr" translate="no">••••••••••••</code>
    <button type="button" aria-expanded="false">${esc(t('notes:editor.show'))}</button>
    <button type="button">${esc(t('common:actions.copy'))}</button>
  </div>`;
  return frame(t, {
    symbol, title: t('alpineExamples.pwhist.cloudDrive'), subtitle: t('alpineTour.vault.sample'),
    body: `<div class="ex-pwhist" data-hide="${esc(t('notes:editor.hide'))}" data-now="${esc(t('landing:cli.justNow'))}"
      data-changed="${esc(t('shell:vaultItem.passwordChanged'))}" data-error="${esc(t('shell:cli.localStatusError'))}"
      data-copied="${esc(t('auth:createPhrase.copied'))}" data-failed="${esc(t('common:ninja.lorem.copyFailed'))}">
      ${row(t('auth:loginForm.passwordLabel'))}
      <b>${esc(t('alpineFeatures.name.password-history'))}</b>
      ${row(dates.format(-2, 'month'))}${row(dates.format(-6, 'month'))}
    </div>`,
    hint: t('alpine.onDevice'), action: t('alpineExamples.pwhist.rotate'),
    actionIcon: icon('M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-16-4M3 14a9 9 0 0 0 16 4'),
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-pwhist')!;
  const rows = panel.querySelectorAll<HTMLElement>('.ex-chips');
  const current = rows[0]!;
  const template = current.cloneNode(true) as HTMLElement;
  const mask = current.querySelector('code')!.textContent;
  const show = current.querySelector('button')!.textContent;
  let revision = 0;

  function bind(row: HTMLElement, password: string) {
    const output = row.querySelector('code')!;
    const toggle = row.querySelector('button')!;
    const copy = row.querySelector<HTMLButtonElement>('button:last-child')!;
    function reveal(visible: boolean) {
      output.textContent = visible ? password : mask;
      toggle.textContent = visible ? panel.dataset.hide! : show;
      toggle.setAttribute('aria-expanded', String(visible));
    }
    toggle.addEventListener('click', () => {
      revision++;
      reveal(toggle.getAttribute('aria-expanded') !== 'true');
    });
    copy.addEventListener('click', async () => {
      const request = ++revision;
      try {
        await navigator.clipboard.writeText(password);
        if (request === revision) status.textContent = panel.dataset.copied!;
      } catch {
        if (request !== revision) return;
        reveal(true);
        window.getSelection()?.selectAllChildren(output);
        status.textContent = panel.dataset.failed!;
      }
    });
    return (next: string) => {
      const previous = password;
      password = next;
      reveal(false);
      return previous;
    };
  }

  const generate = () => generatePassword(defaultPwGen());
  try {
    const rotate = bind(current, generate());
    rows.forEach((row, index) => { if (index) bind(row, generate()); });
    action.addEventListener('click', () => {
      revision++;
      try {
        const row = template.cloneNode(true) as HTMLElement;
        row.querySelector('span')!.textContent = panel.dataset.now!;
        row.setAttribute('aria-label', panel.dataset.now!);
        bind(row, rotate(generate()));
        panel.querySelector('b')!.after(row);
        status.textContent = panel.dataset.changed!;
      } catch {
        status.textContent = panel.dataset.error!;
      }
    });
  } catch {
    status.textContent = panel.dataset.error!;
    root.querySelectorAll<HTMLButtonElement>('.ex-pwhist button, .ex-action').forEach(button => { button.disabled = true; });
  }
  return () => { revision++; };
}
