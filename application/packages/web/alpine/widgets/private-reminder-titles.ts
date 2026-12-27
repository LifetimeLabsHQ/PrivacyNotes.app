import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 10h14v10H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3');

export function render(t: Translate) {
  const generic = t('settings:calendar.groupReminders');
  const items = [
    { key: 'notes', label: t('settings:calendar.reminderTitleNotes'), title: t('alpine.tickets'), time: '08:10', shown: true },
    { key: 'meds', label: t('settings:calendar.reminderTitleMedications'), title: t('alpineExamples.reminders.morning'), time: '09:00', shown: false },
    { key: 'vault', label: t('settings:calendar.reminderTitleVault'), title: t('heroApp.vault.card'), time: '12:00', shown: false },
  ];
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  return frame(t, {
    symbol,
    title: t('settings:calendar.reminderTitles'),
    subtitle: t('settings:calendar.reminderTitlesFor'),
    hint: `${on} · 1 / 3`,
    action: t('notes:editor.hide'),
    actionIcon: icon('M3 3l18 18M10 5q7-2 12 7l-2 3M5 6l-3 6q6 10 15 6'),
    body: `<div class="ex-priv-rem" data-generic="${esc(generic)}" data-show="${esc(t('notes:editor.show'))}" data-hide="${esc(t('notes:editor.hide'))}" data-on="${esc(on)}" data-off="${esc(off)}">
      <div class="ex-chips" role="group" aria-label="${esc(t('settings:calendar.reminderTitlesFor'))}">
        ${items.map(it => `<button type="button" data-key="${it.key}" aria-pressed="${it.shown}">${esc(it.label)}</button>`).join('')}
      </div>
      <div class="ex-note ex-rows" aria-live="polite">
        ${items.map(it => `<div class="ex-notif" data-for="${it.key}" data-real="${esc(it.title)}">
          <span class="ex-badge">${esc(it.label)}</span>
          <b class="ex-notif-title"></b>
          <bdi dir="ltr">${it.time}</bdi>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-priv-rem')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const rows = Array.from(wrap.querySelectorAll<HTMLElement>('.ex-notif'));
  const actionLabel = action.querySelector('span')!;
  const { generic, show, hide, on, off } = wrap.dataset;

  function update() {
    let shown = 0;
    chips.forEach((chip, i) => {
      const visible = chip.getAttribute('aria-pressed') === 'true';
      if (visible) shown++;
      const row = rows[i]!;
      row.toggleAttribute('data-private', !visible);
      row.querySelector('.ex-notif-title')!.textContent = visible ? row.dataset.real! : generic!;
    });
    status.textContent = shown ? `${on} · ${shown} / ${chips.length}` : off!;
    actionLabel.textContent = shown ? hide! : show!;
  }

  chips.forEach(chip => chip.addEventListener('click', () => {
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    update();
  }));
  action.addEventListener('click', () => {
    const anyOn = chips.some(c => c.getAttribute('aria-pressed') === 'true');
    chips.forEach(c => c.setAttribute('aria-pressed', String(!anyOn)));
    update();
  });
  update();
}
