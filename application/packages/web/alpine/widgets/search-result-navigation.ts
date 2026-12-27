import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M16 9a6 6 0 1 1-12 0 6 6 0 1 1 12 0M14 13l6 6M3 20h8m-3-3 3 3-3 3');

export function render(t: Translate, locale: string) {
  const word = t('alpineExamples.ninja.lake');
  const notes = [
    [t('alpineExamples.ninja.picnic'), t('alpine.sampleTrip')],
    [t('alpineTour.board.cabin'), t('alpineExamples.memories.fog')],
    [t('alpineExamples.rollup.trip'), t('alpineExamples.memories.rain')],
  ] as const;
  return frame(t, {
    symbol, title: t('alpineHelp.results'), subtitle: t('alpineFeatures.name.search-result-navigation'),
    hint: t('alpineHelp.results'), action: t('editor:noteLink.open'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-srnav" lang="${esc(locale)}" data-empty="${esc(t('common:state.noResults'))}"
        data-position="${esc(t('alpineExamples.navigation.match'))}" data-back="${esc(t('notes:editor.backToList'))}">
      <label class="ex-text">${esc(t('common:actions.search'))}<input type="search" dir="auto" maxlength="80" autocomplete="off" value="${esc(word)}"></label>
      <div data-results>${notes.map(([title, line]) => `<button class="ex-match" type="button">
        <b>${esc(word)} · ${esc(title)}</b><span>${esc(word)} · ${esc(line)}</span><bdi>#${esc(word)}</bdi>
      </button>`).join('')}</div>
      <div data-preview hidden>
        <div class="ex-note" tabindex="-1"></div>
        <div class="ex-chips">
          <button type="button" aria-label="${esc(t('editor:find.previous'))}">${icon('M6 15l6-6 6 6')}</button>
          <span class="ex-badge" aria-live="polite"></span>
          <button type="button" aria-label="${esc(t('editor:find.next'))}">${icon('M6 9l6 6 6-6')}</button>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-srnav')!;
  const input = box.querySelector('input')!;
  const results = box.querySelector<HTMLElement>('[data-results]')!;
  const rows = Array.from(results.querySelectorAll('button'));
  const preview = box.querySelector<HTMLElement>('[data-preview]')!;
  const note = preview.querySelector<HTMLElement>('.ex-note')!;
  const prev = preview.querySelector('button')!;
  const next = preview.querySelector<HTMLButtonElement>('button:last-child')!;
  const label = action.querySelector('span')!;
  const openLabel = label.textContent, hint = status.textContent;
  const number = new Intl.NumberFormat(box.lang);
  let selected: HTMLButtonElement | undefined;
  let active = 0;

  function jump(index: number) {
    const marks = note.querySelectorAll('mark');
    active = (index + marks.length) % marks.length;
    marks.forEach((mark, i) => mark.toggleAttribute('data-active', i === active));
    const target = marks[active]!;
    note.scrollTop = target.offsetTop - (note.clientHeight - target.offsetHeight) / 2;
    preview.querySelector('.ex-badge')!.textContent = box.dataset.position!
      .replace('{{index}}', number.format(active + 1)).replace('{{count}}', number.format(marks.length));
    prev.disabled = next.disabled = marks.length < 2;
  }

  function show(row?: HTMLButtonElement) {
    selected = row;
    results.hidden = !!row;
    preview.hidden = !row;
    label.textContent = row ? box.dataset.back! : openLabel;
    action.querySelector('path')!.setAttribute('transform', row ? 'rotate(180 12 12)' : '');
    if (!row) return;
    note.replaceChildren(...Array.from(row.children, field => field.cloneNode(true)));
    status.textContent = row.querySelector('b')!.textContent;
    note.focus({ preventScroll: true });
    const passage = note.querySelector<HTMLElement>('span mark');
    jump(passage ? Array.from(note.querySelectorAll('mark')).indexOf(passage) : 0);
  }

  function search() {
    show();
    const query = input.value.trim();
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    for (const row of rows) {
      for (const field of row.children) {
        const text = field.textContent!;
        field.replaceChildren();
        let start = 0;
        if (query) for (const match of text.matchAll(pattern)) {
          const mark = document.createElement('mark');
          mark.textContent = match[0];
          field.append(text.slice(start, match.index), mark);
          start = match.index + match[0].length;
        }
        field.append(text.slice(start));
      }
      row.hidden = !row.querySelector('mark');
    }
    action.disabled = rows.every(row => row.hidden);
    status.textContent = query && action.disabled ? box.dataset.empty! : hint;
  }

  rows.forEach(row => { row.onclick = () => show(row); });
  input.oninput = search;
  prev.onclick = () => jump(active - 1);
  next.onclick = () => jump(active + 1);
  action.onclick = () => {
    if (!selected) return show(rows.find(row => !row.hidden));
    const row = selected;
    search();
    row.focus({ preventScroll: true });
  };
  search();
}
