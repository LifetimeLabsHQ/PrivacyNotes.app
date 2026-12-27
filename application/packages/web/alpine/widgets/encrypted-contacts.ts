import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, personPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon(personPath);

export function render(t: Translate, locale: string) {
  const people = [
    ['Kon', 'Kitsune', '+1 202 555 0113', 'kon@example.com', t('alpineExamples.rollup.trip')],
    ['Elena', 'Vance', '+1 202 555 0146', 'elena@example.com', t('alpineTour.board.trail')],
    ['Ana', 'Silva', '+1 202 555 0182', 'ana@example.com', t('alpineTour.board.cabin')],
  ] as const;
  const fields = ['firstName', 'lastName', 'groupPhone', 'groupEmail'];
  const related = t('shell:contacts.groupRelated');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.encrypted-contacts'), subtitle: t('importExport:sourceLabel.vcard'),
    hint: people[0][4], action: `${t('importExport:preview.previewLabel')} .vcf`, actionIcon: icon('M3 3h18v18H3zM7 8h10M7 12h10M7 16h6'),
    body: `<div class="ex-contacts" lang="${esc(locale)}" data-unnamed="${esc(t('shell:contacts.unnamed'))}">
      <b>${esc(related)}</b>
      ${switcher(related, people.map(([first, last]) => first + ' ' + last))}
      ${people.map(([first, last, phone, email, note], i) => `<div class="ex-note"${i ? ' hidden' : ''}>
        <b class="ex-badge" aria-hidden="true">${first[0]}${last[0]}</b> <span>${esc(note)}</span>
        ${[first, last, phone, email].map((value, j) => `<label class="ex-text">${esc(t('shell:contacts.' + fields[j]))}
          <input dir="auto" autocomplete="off" type="${['text', 'text', 'tel', 'email'][j]}" value="${esc(value)}"></label>`).join('')}
      </div>`).join('')}
      <pre dir="ltr" hidden></pre>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-contacts')!;
  const cards = panel.querySelectorAll<HTMLElement>('.ex-note');
  const chips = panel.querySelectorAll<HTMLButtonElement>('.ex-choices button');
  const preview = panel.querySelector('pre')!;
  function show(index: number) {
    cards.forEach((card, i) => card.hidden = i !== index);
    const card = cards[index]!;
    const [first, last, phone, email] = Array.from(card.querySelectorAll('input'), input => input.value.trim()) as [string, string, string, string];
    const name = [first, last].filter(Boolean).join(' ') || panel.dataset.unnamed!;
    chips[index]!.textContent = name;
    card.querySelector('b')!.textContent = (Array.from(first)[0] ?? '') + (Array.from(last)[0] ?? '');
    status.textContent = name + ' · ' + card.querySelector('span')!.textContent;
    const escape = (value: string) => value.replace(/[\\;,]/g, '\\$&');
    preview.textContent = [
      'BEGIN:VCARD', 'VERSION:3.0', 'FN:' + escape(name), `N:${escape(last)};${escape(first)};;;`,
      phone && 'TEL:' + escape(phone), email && 'EMAIL:' + escape(email), 'END:VCARD',
    ].filter(Boolean).join('\r\n') + '\r\n';
  }
  cards.forEach((card, i) => card.oninput = () => show(i));
  bindSwitcher(panel, show)(0);
  action.setAttribute('aria-expanded', 'false');
  action.onclick = () => {
    preview.hidden = !preview.hidden;
    action.setAttribute('aria-expanded', String(!preview.hidden));
  };
}
