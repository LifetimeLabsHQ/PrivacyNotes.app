import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18l-7 8v6l-4-2v-4z');

export function render(t: Translate, locale: string) {
  const filters = [
    ['table', t('editor:toolbar.table')],
    ['code', t('editor:toolbar.codeBlock')],
    ['audio', t('sweep.catVoice')],
    ['location', t('notes:location.title')],
  ] as const;
  const notes = [
    { title: t('alpine.weekend'), tags: ['table', 'location'] },
    { title: t('alpineExamples.voice.title'), tags: ['audio', 'location'] },
    { title: t('alpineExamples.cli.commits'), tags: ['code'] },
    { title: t('alpineExamples.ninja.name'), tags: ['location'] },
    { title: t('alpineExamples.kanban.title'), tags: ['table', 'code'] },
  ];
  const labelOf = Object.fromEntries(filters);
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.filter-by-note-contents'),
    subtitle: t('notes:search.filters'),
    hint: `5 / 5`,
    action: t('common:actions.clearSearch'),
    actionIcon: icon('M6 6l12 12M18 6 6 18'),
    body: `<div class="ex-has" lang="${esc(locale)}">
      <div class="ex-chips" role="group" aria-label="${esc(t('notes:search.filters'))}">
        ${filters.map(([k, label], i) => `<button type="button" data-has="${k}" aria-pressed="${i === 3}">${esc(label)}</button>`).join('')}
      </div>
      <div class="ex-note ex-rows">
        ${notes.map(n => `<div class="ex-has-row" data-tags="${n.tags.join(' ')}">
          <b>${esc(n.title)}</b>
          <div class="ex-chips">${n.tags.map(k => `<span class="ex-badge">${esc(labelOf[k]!)}</span>`).join('')}</div>
        </div>`).join('')}
        <div class="ex-empty" hidden>${esc(t('common:state.noResults'))}</div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-has')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-has]'));
  const rows = Array.from(wrap.querySelectorAll<HTMLElement>('.ex-has-row'));
  const empty = wrap.querySelector<HTMLElement>('.ex-empty')!;
  const fmt = new Intl.NumberFormat(wrap.lang);

  function draw() {
    const active = chips.filter(c => c.getAttribute('aria-pressed') === 'true').map(c => c.dataset.has!);
    let count = 0;
    rows.forEach(row => {
      const tags = row.dataset.tags!.split(' ');
      const show = active.every(k => tags.includes(k));
      row.hidden = !show;
      if (show) count++;
    });
    empty.hidden = count > 0;
    action.disabled = active.length === 0;
    status.textContent = `${fmt.format(count)} / ${fmt.format(rows.length)}`;
  }

  chips.forEach(c => c.addEventListener('click', () => {
    c.setAttribute('aria-pressed', String(c.getAttribute('aria-pressed') !== 'true'));
    draw();
  }));
  action.addEventListener('click', () => {
    chips.forEach(c => c.setAttribute('aria-pressed', 'false'));
    draw();
  });
  draw();
}
