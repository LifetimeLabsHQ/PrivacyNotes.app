import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, personPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M2 4h20v16H2zM14 9h5m-5 5h4M10 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0M5 16q3-6 6 0');

export function render(t: Translate, locale: string) {
  const fields = [
    [t('shell:vaultItem.fieldName'), t('heroApp.contacts.name')],
    [t('shell:contacts.street'), '8 Example Lane'],
    [t('shell:contacts.city'), 'Kandersteg'],
    [t('shell:contacts.postal'), '3718'],
    [t('shell:contacts.groupPhone'), '+1 202 555 0182'],
    [t('shell:contacts.groupEmail'), 'ana@example.com'],
  ] as const;
  const shipping = t('alpineExamples.identity.shipping');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.identity-cards'), subtitle: t('alpineTour.vault.sample'),
    hint: t('shell:vaultItem.badgeIdentity'), action: t('alpineExamples.identity.copy'), actionIcon: icon(personPath),
    body: `<div class="ex-idcard" lang="${esc(locale)}" data-unnamed="${esc(t('shell:contacts.unnamed'))}">
      <div class="ex-note ex-split">
        ${fields.map(([label, value]) => `<label class="ex-text">${esc(label)}<input autocomplete="off" dir="auto" value="${esc(value)}"></label>`).join('')}
      </div>
      <button class="ex-btn-sm" type="button">${icon('M4 4h16v16H4zM8 9h8M8 14h5')}${esc(t('alpineExamples.identity.fill'))}</button>
      <div class="ex-note" role="group" aria-label="${esc(shipping)}">
        <b>${esc(shipping)}</b>
        ${[fields[0][0], fields[1][0], fields[2][0] + ' · ' + fields[3][0]].map(label =>
          `<label class="ex-text">${esc(label)}<input dir="auto" readonly></label>`).join('')}
      </div>
      <div class="ex-note" hidden>
        <span class="ex-badge">${icon('M4 12l5 5L20 6')}${esc(t('shell:tagsRail.contacts'))}</span>
        <strong dir="auto"></strong><div dir="auto"></div><div dir="auto"></div>
      </div>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-idcard')!;
  const inputs = panel.querySelectorAll<HTMLInputElement>('input:not([readonly])');
  const shipping = panel.querySelector<HTMLElement>('[role="group"]')!;
  const contact = panel.querySelector<HTMLElement>('[hidden]')!;
  const hint = status.textContent;
  panel.oninput = () => {
    contact.hidden = true;
    shipping.querySelectorAll('input').forEach(input => input.value = '');
    status.textContent = hint;
  };
  const read = (i: number) => inputs[i]!.value.trim();
  const place = () => [read(2), read(3)].filter(Boolean).join(' ');
  panel.querySelector('button')!.onclick = () => {
    const values = [read(0), read(1), place()];
    shipping.querySelectorAll('input').forEach((input, i) => input.value = values[i]!);
    status.textContent = [shipping.querySelector('b')!.textContent, ...values].filter(Boolean).join(' · ');
  };
  action.onclick = () => {
    const name = read(0) || panel.dataset.unnamed!;
    contact.querySelector('strong')!.textContent = name;
    contact.querySelector('div')!.textContent = [read(4), read(5)].filter(Boolean).join(' · ');
    contact.lastElementChild!.textContent = [read(1), place()].filter(Boolean).join(', ');
    contact.hidden = false;
    status.textContent = contact.querySelector('.ex-badge')!.textContent + ' · ' + name;
  };
}
