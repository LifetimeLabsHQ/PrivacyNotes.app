import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v14H4zM9 5v14M6 9h1M6 12h1M6 15h1');

export function render(t: Translate, locale: string) {
  const rows = [
    { key: 'notes', label: t('shell:tagsRail.notes'), count: 14, on: true },
    { key: 'tasks', label: t('shell:tagsRail.tasks'), count: 6, on: true },
    { key: 'journals', label: t('shell:tagsRail.journals'), count: 19, on: true },
    { key: 'vault', label: t('shell:tagsRail.vault'), count: 8, on: true },
    { key: 'bookmarks', label: t('shell:tagsRail.bookmarks'), count: 11, on: false },
  ];
  const fmt = new Intl.NumberFormat(locale);
  return frame(t, {
    symbol,
    title: t('shell:tagsRail.sidebarOptions'),
    subtitle: t('shell:tagsRail.showInSidebar'),
    hint: `4 / 5`,
    action: t('shell:tagsRail.showAllItems'),
    actionIcon: icon('M4 6h16M4 12h16M4 18h16'),
    body: `<div class="ex-sidebar-ctrl ex-split" lang="${esc(locale)}">
      <div class="ex-rows ex-sb-toggles">
        ${rows.map(r => `<div class="ex-sb-row" data-key="${r.key}" data-count="${fmt.format(r.count)}">
          <label class="ex-task"><input type="checkbox"${r.on ? ' checked' : ''}><span>${esc(r.label)}</span></label>
          <div class="ex-nest-btns">
            <button type="button" data-move="-1" aria-label="${esc(t('shell:dashboard.moveEarlier'))} · ${esc(r.label)}">${icon('M5 15l7-7 7 7')}</button>
            <button type="button" data-move="1" aria-label="${esc(t('shell:dashboard.moveLater'))} · ${esc(r.label)}">${icon('M5 9l7 7 7-7')}</button>
          </div>
        </div>`).join('')}
      </div>
      <div class="ex-note ex-sb-preview" aria-live="polite"></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-sidebar-ctrl')!;
  const list = wrap.querySelector<HTMLElement>('.ex-sb-toggles')!;
  const preview = wrap.querySelector<HTMLElement>('.ex-sb-preview')!;
  const fmt = new Intl.NumberFormat(wrap.lang);

  function draw() {
    const rows = Array.from(list.children) as HTMLElement[];
    preview.replaceChildren();
    let visible = 0;
    rows.forEach((row, i) => {
      const checked = row.querySelector<HTMLInputElement>('input')!.checked;
      const [up, down] = row.querySelectorAll<HTMLButtonElement>('button');
      up!.disabled = i === 0;
      down!.disabled = i === rows.length - 1;
      if (!checked) return;
      visible++;
      const item = document.createElement('div');
      item.className = 'ex-sb-item';
      const name = document.createElement('span');
      name.textContent = row.querySelector('label span')!.textContent!;
      const badge = document.createElement('bdi');
      badge.className = 'ex-badge';
      badge.textContent = row.dataset.count!;
      item.append(name, badge);
      preview.append(item);
    });
    status.textContent = `${fmt.format(visible)} / ${fmt.format(rows.length)}`;
  }

  list.addEventListener('change', draw);
  list.addEventListener('click', event => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-move]');
    if (!btn) return;
    const row = btn.closest<HTMLElement>('.ex-sb-row')!;
    if (btn.dataset.move === '-1' && row.previousElementSibling) row.after(row.previousElementSibling);
    if (btn.dataset.move === '1' && row.nextElementSibling) row.before(row.nextElementSibling);
    draw();
  });
  action.addEventListener('click', () => {
    const boxes = Array.from(list.querySelectorAll<HTMLInputElement>('input'));
    const allOn = boxes.every(b => b.checked);
    boxes.forEach((b, i) => { b.checked = allOn ? i < 3 : true; });
    draw();
  });
  draw();
}
