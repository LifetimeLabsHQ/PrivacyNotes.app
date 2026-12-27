import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, personPath, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M14 14a6 6 0 1 0-4-4l-8 8v4h4v-3h3v-2zM16 7h.1');

export function render(t: Translate) {
  const owner = t('heroApp.contacts.name');
  const items = [
    {
      kind: t('shell:vaultItem.badgeLogin'), title: t('alpineTour.vault.railway'),
      path: trainPath,
      label: t('shell:fileTypes.email'), value: 'ana@example.com',
      field: t('auth:loginForm.passwordLabel'), secret: t('heroApp.vault.password'), mask: '••••••••••••',
    },
    {
      kind: t('shell:vaultItem.badgeCard'), title: t('heroApp.vault.card'),
      path: 'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM2 10h20M6 15h4',
      label: t('common:cardForm.cardholderName'), value: owner,
      field: t('shell:vaultItem.fieldNumber'), secret: '0000 0000 0000 0842', mask: '•••• •••• •••• 0842',
    },
    {
      kind: t('shell:vaultItem.badgeIdentity'), title: t('common:identityForm.sectionPersonal'),
      path: personPath,
      label: t('shell:vaultItem.fieldName'), value: owner,
      field: t('shell:contacts.groupAddress'), secret: t('alpineTour.vault.address'), mask: '••••••••••••',
    },
  ];
  const subtitle = t('alpineTour.vault.sample');
  const show = icon('M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0');
  const hide = icon('M3 3l18 18M10 5q7-2 12 7l-2 3M5 6l-3 6q6 10 15 6m-8-8q-1 5 5 5');
  return frame(t, {
    title: items[0]!.title, symbol: icon(items[0]!.path), subtitle,
    body: switcher(subtitle, items.map(item => item.kind)) + items.map((item, i) =>
      `<div class="ex-vault" data-title="${esc(item.title)}" data-path="${item.path}"${i ? ' hidden' : ''}>
        <div><span>${esc(item.label)}</span><bdi>${esc(item.value)}</bdi></div>
        <div><span>${esc(item.field)}</span><bdi aria-live="polite" data-value="${esc(item.secret)}">${item.mask}</bdi>
          <button type="button" aria-expanded="false">
            <span>${show}${esc(t('notes:editor.show'))}</span><span hidden>${hide}${esc(t('notes:editor.hide'))}</span>
          </button>
        </div>
      </div>`).join(''),
    hint: t('alpineTour.vault.reveal'), action: t('alpineTour.vault.next'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
  });
}

export function mount({ root, action }: Controls) {
  const items = root.querySelectorAll<HTMLElement>('.ex-vault');
  let current = 0;
  const conceal = Array.from(items, item => {
    const value = item.querySelector<HTMLElement>('[data-value]')!;
    const mask = value.textContent;
    const button = item.querySelector('button')!;
    function reveal(visible: boolean) {
      value.textContent = visible ? value.dataset.value! : mask;
      button.setAttribute('aria-expanded', String(visible));
      button.querySelectorAll('span').forEach((label, i) => { label.hidden = i !== Number(visible); });
    }
    button.addEventListener('click', () => reveal(button.getAttribute('aria-expanded') !== 'true'));
    return () => reveal(false);
  });
  const title = root.querySelector('.ex-title')!;
  title.setAttribute('aria-live', 'polite');
  const select = bindSwitcher(root, index => {
    conceal[current]!();
    items[current]!.hidden = true;
    current = index;
    const item = items[index]!;
    item.hidden = false;
    title.textContent = item.dataset.title!;
    root.querySelector('.ex-symbol path')!.setAttribute('d', item.dataset.path!);
  });
  action.addEventListener('click', () => select((current + 1) % items.length));
}
