import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const pinPath = 'M7 3h10l-2 7 4 4v1H5v-1l4-4zM12 15v6';
const starPath = 'm12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 21l1.1-6.5L2.6 9.8l6.5-.9z';
export const symbol = icon(pinPath);

export function render(t: Translate, locale: string) {
  const pinnedLabel = t('shell:tagsRail.pinned');
  const favLabel = t('shell:tagsRail.markAsFavorite');
  const allLabel = t('shell:tagsRail.allItems');
  const notes = [
    { title: t('alpine.weekend'), pin: true, fav: true },
    { title: t('alpineExamples.ninja.name'), pin: false, fav: true },
    { title: t('alpineExamples.kanban.title'), pin: false, fav: false },
    { title: t('alpineTour.board.cabin'), pin: false, fav: false },
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.pins-and-favorites'),
    subtitle: `${pinnedLabel} · ${favLabel}`,
    hint: `${pinnedLabel} · 1`,
    action: favLabel,
    actionIcon: icon(starPath),
    body: `<div class="ex-pinfav" lang="${esc(locale)}" data-pinned="${esc(pinnedLabel)}" data-fav="${esc(favLabel)}" data-all="${esc(allLabel)}">
      <div class="ex-chips" role="group" aria-label="${esc(t('alpineFeatures.name.pins-and-favorites'))}">
        <button type="button" data-view="all" aria-pressed="true">${esc(allLabel)}</button>
        <button type="button" data-view="pin" aria-pressed="false">${esc(pinnedLabel)}</button>
        <button type="button" data-view="fav" aria-pressed="false">${esc(favLabel)}</button>
      </div>
      <div class="ex-note ex-rows ex-pf-list">
        ${notes.map(n => `<div class="ex-pf-row" data-pin="${n.pin}" data-fav="${n.fav}">
          <b>${esc(n.title)}</b>
          <div class="ex-pf-btns">
            <button type="button" data-toggle="pin" aria-pressed="${n.pin}" aria-label="${esc(pinnedLabel)} · ${esc(n.title)}">${icon(pinPath)}</button>
            <button type="button" data-toggle="fav" aria-pressed="${n.fav}" aria-label="${esc(favLabel)} · ${esc(n.title)}">${icon(starPath)}</button>
          </div>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-pinfav')!;
  const list = wrap.querySelector<HTMLElement>('.ex-pf-list')!;
  const filters = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-view]'));
  const actionLabel = action.querySelector('span')!;
  const fmt = new Intl.NumberFormat(wrap.lang);
  let view = 'all';

  function draw() {
    const rows = Array.from(list.children) as HTMLElement[];
    rows.sort((a, b) => Number(b.dataset.pin === 'true') - Number(a.dataset.pin === 'true'));
    list.replaceChildren(...rows);
    let pinned = 0;
    let favs = 0;
    rows.forEach(row => {
      const isPin = row.dataset.pin === 'true';
      const isFav = row.dataset.fav === 'true';
      if (isPin) pinned++;
      if (isFav) favs++;
      row.hidden = (view === 'pin' && !isPin) || (view === 'fav' && !isFav);
    });
    filters.forEach(f => f.setAttribute('aria-pressed', String(f.dataset.view === view)));
    status.textContent = `${wrap.dataset.pinned} ${fmt.format(pinned)} · ${wrap.dataset.fav} ${fmt.format(favs)}`;
    actionLabel.textContent = view === 'fav' ? wrap.dataset.all! : wrap.dataset.fav!;
  }

  filters.forEach(f => f.addEventListener('click', () => {
    view = f.dataset.view!;
    draw();
  }));
  list.addEventListener('click', event => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-toggle]');
    if (!btn) return;
    const row = btn.closest<HTMLElement>('.ex-pf-row')!;
    const key = btn.dataset.toggle!;
    const next = row.dataset[key] !== 'true';
    row.dataset[key] = String(next);
    btn.setAttribute('aria-pressed', String(next));
    draw();
  });
  action.addEventListener('click', () => {
    view = view === 'fav' ? 'all' : 'fav';
    draw();
  });
  draw();
}
