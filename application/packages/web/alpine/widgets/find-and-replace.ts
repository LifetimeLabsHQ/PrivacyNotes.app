import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M16 9a6 6 0 1 1-12 0 6 6 0 1 1 12 0M14 13l6 6M3 20h10l-3-3');

export function render(t: Translate, locale: string) {
  const find = t('common:palette.commands.find');
  const replace = t('editor:find.replaceLabel');
  const matchCase = esc(t('editor:find.caseSensitive'));
  return frame(t, {
    title: t('alpine.weekend'), subtitle: t('common:palette.commands.findReplace'), symbol,
    body: `<div class="ex-replace" lang="${esc(locale)}" data-undo="${esc(t('notes:editor.undo'))}"
        data-empty="${esc(t('common:state.noResults'))}" data-replaced="${esc(t('editor:find.replacedCount_other'))}">
      <label class="ex-text">${esc(find)}<input type="search" dir="auto" autocomplete="off" maxlength="80"
        value="${esc(t('alpineExamples.ninja.lake').toLocaleLowerCase(locale))}"></label>
      <label class="ex-text">${esc(replace)}<input type="text" dir="auto" autocomplete="off" maxlength="80"
        value="${esc(t('alpineTour.board.cabin').toLocaleLowerCase(locale))}"></label>
      <div class="ex-chips">
        <button type="button" aria-pressed="false" aria-label="${matchCase}" title="${matchCase}">Aa</button>
        <button type="button" data-prev aria-label="${esc(t('editor:find.previous'))}">${icon('M6 15l6-6 6 6')}</button>
        <span class="ex-badge" aria-live="polite" dir="ltr"></span>
        <button type="button" data-next aria-label="${esc(t('editor:find.next'))}">${icon('M6 9l6 6 6-6')}</button>
        <button type="button" data-one title="${esc(t('editor:find.replaceTitle'))}">${esc(t('editor:find.replace'))}</button>
      </div>
      <div class="ex-note" dir="auto">${esc(t('alpineExamples.find.note'))}</div>
    </div>`,
    hint: t('editor:find.replaceTitle'), action: t('alpineExamples.find.all'), actionIcon: icon(swapPath),
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-replace')!;
  const find = box.querySelector('input[type=search]') as HTMLInputElement;
  const replacement = box.querySelector('input[type=text]') as HTMLInputElement;
  const toggle = box.querySelector('button')!;
  const prev = box.querySelector<HTMLButtonElement>('[data-prev]')!;
  const next = box.querySelector<HTMLButtonElement>('[data-next]')!;
  const one = box.querySelector<HTMLButtonElement>('[data-one]')!;
  const note = box.querySelector<HTMLElement>('.ex-note')!;
  const count = box.querySelector('.ex-badge')!;
  const label = action.querySelector('span')!;
  const all = label.textContent, hint = status.textContent;
  const number = new Intl.NumberFormat(box.lang);
  let text = note.textContent!;
  let matches: number[] = [];
  let pattern: RegExp;
  let active = 0;
  let undo: { text: string; offset: number } | undefined;

  function select(index: number) {
    active = matches.length ? (index + matches.length) % matches.length : 0;
    note.querySelector('[data-active]')?.removeAttribute('data-active');
    note.children[active]?.setAttribute('data-active', '');
    count.textContent = `${number.format(matches.length ? active + 1 : 0)} / ${number.format(matches.length)}`;
  }

  function update(offset = 0) {
    const query = find.value;
    const flags = toggle.getAttribute('aria-pressed') === 'true' ? 'gu' : 'giu';
    const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    pattern = new RegExp(literal, flags);
    matches = query ? Array.from(text.matchAll(pattern), m => m.index) : [];
    note.replaceChildren();
    let start = 0;
    for (const index of matches) {
      const mark = document.createElement('mark');
      mark.textContent = text.slice(index, index + query.length);
      note.append(text.slice(start, index), mark);
      start = index + query.length;
    }
    note.append(text.slice(start));
    select(Math.max(0, matches.findIndex(index => index >= offset)));
    prev.disabled = next.disabled = matches.length < 2;
    one.disabled = !matches.length;
    const resultLength = text.length + matches.length * (replacement.value.length - query.length);
    action.disabled = !undo && (!matches.length || resultLength > 10000);
    label.textContent = undo ? box.dataset.undo! : all;
    action.querySelector('path')!.setAttribute('d', undo ? 'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 0 12' : swapPath);
    status.textContent = matches.length || !query ? hint : box.dataset.empty!;
  }

  function restart() {
    undo = undefined;
    update();
  }
  find.addEventListener('input', restart);
  replacement.addEventListener('input', () => {
    undo = undefined;
    update(matches[active]);
  });
  toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-pressed', String(toggle.getAttribute('aria-pressed') !== 'true'));
    restart();
  });
  prev.addEventListener('click', () => select(active - 1));
  next.addEventListener('click', () => select(active + 1));
  find.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      select(active + (event.shiftKey ? -1 : 1));
    }
  });
  one.addEventListener('click', () => {
    const index = matches[active]!;
    undo = undefined;
    text = text.slice(0, index) + replacement.value + text.slice(index + find.value.length);
    update(index + replacement.value.length);
  });
  action.addEventListener('click', () => {
    if (undo) {
      const { text: original, offset } = undo;
      text = original;
      undo = undefined;
      update(offset);
      return;
    }
    undo = { text, offset: matches[active]! };
    const total = matches.length;
    text = text.replace(pattern, () => replacement.value);
    update();
    status.textContent = box.dataset.replaced!.replace('{{count}}', number.format(total));
  });
  update();
}
