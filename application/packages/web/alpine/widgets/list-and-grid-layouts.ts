import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z');

export function render(t: Translate, locale: string) {
  const listLabel = t('settings:appearance.viewList');
  const gridLabel = t('settings:appearance.viewGrid');
  const sorts = [
    ['date', t('shell:listPrefs.dateModified')],
    ['title', t('shell:listPrefs.title')],
    ['size', t('shell:listPrefs.size')],
  ] as const;
  const items = [
    { title: t('alpine.weekend'), preview: t('alpine.sampleTrip'), tag: t('alpine.swissTag'), date: 3, size: 42 },
    { title: t('alpineExamples.ninja.name'), preview: t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''), tag: t('alpine.swissTag'), date: 4, size: 18 },
    { title: t('alpineExamples.kanban.title'), preview: `${t('alpine.tickets')} · ${t('alpine.boots')}`, tag: t('heroApp.notes.tag2'), date: 1, size: 65 },
    { title: t('alpineTour.board.cabin'), preview: t('alpineExamples.burn.note'), tag: t('heroApp.notes.tag2'), date: 2, size: 29 },
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.list-and-grid-layouts'),
    subtitle: t('shell:listPrefs.listPreferences'),
    hint: listLabel,
    action: gridLabel,
    actionIcon: icon(swapPath),
    body: `<div class="ex-lg" lang="${esc(locale)}" data-list="${esc(listLabel)}" data-grid="${esc(gridLabel)}">
      ${switcher(t('shell:listPrefs.layout'), [listLabel, gridLabel])}
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:listPrefs.sortBy'))}">
        ${sorts.map(([k, label], i) => `<button type="button" data-sort="${k}" aria-pressed="${i === 0}">${esc(label)}</button>`).join('')}
        <button type="button" data-opt="tags" aria-pressed="true">${esc(t('shell:listPrefs.chipTags'))}</button>
        <button type="button" data-opt="preview" aria-pressed="true">${esc(t('shell:listPrefs.chipLongPreview'))}</button>
      </div>
      <div class="ex-lg-cards" data-view="list">
        ${items.map(it => `<div class="ex-note ex-lg-card" data-title="${esc(it.title)}" data-date="${it.date}" data-size="${it.size}">
          <b>${esc(it.title)}</b>
          <p data-preview>${esc(it.preview)}</p>
          <span class="ex-badge" data-tags>${esc(it.tag)}</span>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-lg')!;
  const cards = wrap.querySelector<HTMLElement>('.ex-lg-cards')!;
  const sortBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-sort]'));
  const optBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-opt]'));
  const actionLabel = action.querySelector('span')!;
  const collator = new Intl.Collator(wrap.lang, { sensitivity: 'base' });
  let view = 0;
  let sort = 'date';

  function draw() {
    const isGrid = view === 1;
    cards.dataset.view = isGrid ? 'grid' : 'list';
    const els = Array.from(cards.children) as HTMLElement[];
    els.sort((a, b) => {
      if (sort === 'title') return collator.compare(a.dataset.title!, b.dataset.title!);
      if (sort === 'size') return Number(b.dataset.size) - Number(a.dataset.size);
      return Number(b.dataset.date) - Number(a.dataset.date);
    });
    cards.replaceChildren(...els);
    const showTags = optBtns[0]!.getAttribute('aria-pressed') === 'true';
    const showPreview = optBtns[1]!.getAttribute('aria-pressed') === 'true';
    cards.querySelectorAll<HTMLElement>('[data-tags]').forEach(el => { el.hidden = !showTags; });
    cards.querySelectorAll<HTMLElement>('[data-preview]').forEach(el => { el.hidden = !showPreview; });
    const sortLabel = sortBtns.find(b => b.dataset.sort === sort)!.textContent!;
    status.textContent = `${isGrid ? wrap.dataset.grid : wrap.dataset.list} · ${sortLabel}`;
    actionLabel.textContent = isGrid ? wrap.dataset.list! : wrap.dataset.grid!;
  }

  const select = bindSwitcher(wrap, i => {
    view = i;
    draw();
  });
  sortBtns.forEach(btn => btn.addEventListener('click', () => {
    sort = btn.dataset.sort!;
    sortBtns.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    draw();
  }));
  optBtns.forEach(btn => btn.addEventListener('click', () => {
    btn.setAttribute('aria-pressed', String(btn.getAttribute('aria-pressed') !== 'true'));
    draw();
  }));
  action.addEventListener('click', () => select(1 - view));
  draw();
}
