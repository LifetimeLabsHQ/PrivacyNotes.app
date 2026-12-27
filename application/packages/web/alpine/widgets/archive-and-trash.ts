import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6h16v4H4zM6 10v9h12v-9M10 14h4');

export function render(t: Translate, locale: string) {
  const active = t('shell:tagsRail.notes');
  const archive = t('shell:tagsRail.archive');
  const trash = t('shell:noteOptionsMenu.trash');
  const restore = t('shell:contextMenu.restore');
  const autoDelete = t('notes:trash.autoDelete');
  const items = [
    { title: t('alpine.weekend'), state: 'active' },
    { title: t('alpineExamples.kanban.title'), state: 'active' },
    { title: t('alpineExamples.ninja.name'), state: 'archive' },
    { title: t('alpineTour.board.cabin'), state: 'trash' },
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.archive-and-trash'),
    subtitle: autoDelete,
    hint: `${active} · 2`,
    action: restore,
    actionIcon: icon('M3 4v6h6M3 10a9 9 0 1 1 2 8'),
    body: `<div class="ex-arch" lang="${esc(locale)}" data-archive="${esc(archive)}" data-trash="${esc(trash)}" data-restore="${esc(restore)}">
      ${switcher(t('alpineFeatures.name.archive-and-trash'), [active, archive, trash])}
      <div class="ex-note ex-rows ex-arch-list">
        ${items.map(it => `<div class="ex-arch-row" data-state="${it.state}">
          <b>${esc(it.title)}</b>
          <div class="ex-arch-btns">
            <button type="button" class="ex-btn-sm" data-to="archive">${esc(archive)}</button>
            <button type="button" class="ex-btn-sm" data-to="trash">${esc(trash)}</button>
            <button type="button" class="ex-btn-sm" data-to="active">${esc(restore)}</button>
          </div>
        </div>`).join('')}
      </div>
      <label class="ex-task"><input type="checkbox" checked><span>${esc(autoDelete)}</span></label>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-arch')!;
  const rows = Array.from(wrap.querySelectorAll<HTMLElement>('.ex-arch-row'));
  const tabs = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const retention = wrap.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const fmt = new Intl.NumberFormat(wrap.lang);
  const buckets = ['active', 'archive', 'trash'] as const;
  let tab = 0;

  function draw() {
    const cur = buckets[tab]!;
    let count = 0;
    rows.forEach(row => {
      const match = row.dataset.state === cur;
      row.hidden = !match;
      if (match) count++;
      const [bArch, bTrash, bRest] = row.querySelectorAll<HTMLButtonElement>('button');
      bArch!.hidden = cur !== 'active';
      bTrash!.hidden = cur === 'trash';
      bRest!.hidden = cur === 'active';
    });
    const archivedOrTrashed = rows.filter(r => r.dataset.state !== 'active').length;
    action.disabled = archivedOrTrashed === 0;
    status.textContent = `${tabs[tab]!.textContent} · ${fmt.format(count)}${retention.checked ? '' : ' · ∞'}`;
  }

  const select = bindSwitcher(wrap, i => {
    tab = i;
    draw();
  });
  wrap.querySelector('.ex-arch-list')!.addEventListener('click', event => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-to]');
    if (!btn) return;
    btn.closest<HTMLElement>('.ex-arch-row')!.dataset.state = btn.dataset.to!;
    draw();
  });
  retention.addEventListener('change', draw);
  action.addEventListener('click', () => {
    const target = rows.find(r => r.dataset.state !== 'active');
    if (target) {
      target.dataset.state = 'active';
      select(0);
    }
  });
  draw();
}
