import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M10 21a2 2 0 0 0 4 0');

export function render(t: Translate, locale: string) {
  const items = [
    { kind: 'event', badge: t('notes:newMenu.event'), title: t('alpine.weekend'), time: '08:10', on: true },
    { kind: 'task', badge: t('notes:newMenu.task'), title: t('alpine.tickets'), time: '14:00', on: true },
    { kind: 'vault', badge: t('importExport:shell.tabVault'), title: t('common:customForm.presets.passport'), time: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(new Date(2026, 10, 2)), on: true },
  ];
  const allLabel = t('notes:vaultFilter.all');
  const activeLabel = t('settings:appearance.spellCheckOn');
  const offLabel = t('settings:appearance.spellCheckOff');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.local-reminders'),
    subtitle: t('shell:taskReminder.dateTime'),
    hint: `3`,
    action: t('common:actions.next'),
    actionIcon: symbol,
    body: `<div class="ex-lrem" lang="${esc(locale)}" data-on="${esc(activeLabel)}" data-off="${esc(offLabel)}">
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:taskReminder.filterLabel'))}">
        <button type="button" data-ex-filter="all" aria-pressed="true">${esc(allLabel)}</button>
        ${items.map(it => `<button type="button" data-ex-filter="${it.kind}" aria-pressed="false">${esc(it.badge)}</button>`).join('')}
      </div>
      <div class="ex-note ex-rows">
        ${items.map((it, i) => `<div class="ex-lrem-row" data-kind="${it.kind}" data-idx="${i}">
          <div><b>${esc(it.title)}</b><small>${esc(it.badge)} · <bdi dir="ltr">${esc(it.time)}</bdi></small></div>
          <button type="button" class="ex-btn-sm" data-bell aria-pressed="true">${esc(activeLabel)}</button>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-lrem')!;
  const filters = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-ex-filter]'));
  const rows = Array.from(wrap.querySelectorAll<HTMLElement>('.ex-lrem-row'));
  const fmt = new Intl.NumberFormat(wrap.lang);
  let activeFilter = 'all';

  function draw() {
    let onCount = 0;
    for (const row of rows) {
      const bell = row.querySelector<HTMLButtonElement>('[data-bell]')!;
      const isOn = bell.getAttribute('aria-pressed') === 'true';
      if (isOn) onCount++;
      bell.textContent = isOn ? wrap.dataset.on! : wrap.dataset.off!;
      row.hidden = activeFilter !== 'all' && row.dataset.kind !== activeFilter;
    }
    status.textContent = `${fmt.format(onCount)} / ${fmt.format(rows.length)} ${wrap.dataset.on}`;
  }

  filters.forEach(btn => btn.addEventListener('click', () => {
    activeFilter = btn.dataset.exFilter!;
    filters.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    draw();
  }));
  rows.forEach(row => {
    const bell = row.querySelector<HTMLButtonElement>('[data-bell]')!;
    bell.addEventListener('click', () => {
      bell.setAttribute('aria-pressed', String(bell.getAttribute('aria-pressed') !== 'true'));
      draw();
    });
  });
  action.addEventListener('click', () => {
    const nextOn = rows.find(r => r.querySelector('[data-bell]')!.getAttribute('aria-pressed') === 'true');
    if (nextOn) {
      nextOn.querySelector('[data-bell]')!.setAttribute('aria-pressed', 'false');
    } else {
      rows.forEach(r => r.querySelector('[data-bell]')!.setAttribute('aria-pressed', 'true'));
    }
    draw();
  });
  draw();
}
