import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M9 4H4v16h5M15 4h5v16h-5M14 8h-4v8h4');

export function render(t: Translate, locale: string) {
  const trail = t('alpineTour.board.trail');
  const title = t('alpineFeatures.name.note-links');
  const targets = [
    [trail, t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '')],
    [trail + '#' + t('heroApp.canvas.b3'), t('alpine.boots')],
    [t('alpineExamples.nlinks.cabin'), t('alpineExamples.burn.note')],
    [t('alpineExamples.markdown.tickets'), t('alpine.sampleTrip'), t('notes:noteRow.archived')],
    [t('alpineExamples.markdown.boots'), t('notes:noteRow.empty'), t('notes:graph.missingHint')],
  ] as const;
  return frame(t, {
    symbol, title, subtitle: t('alpine.weekend'), hint: t('alpine.tryTyping') + ' [[',
    action: t('editor:toolbar.addLink') + ' [[', actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-nlinks ex-layout" lang="${esc(locale)}">
      <div class="ex-note ex-chips"><label class="ex-text"><input aria-label="${esc(title)}" placeholder="[[${esc(trail)}]]" autocomplete="off"></label></div>
      <div class="ex-chips" role="group" aria-label="${esc(title)}" hidden>
        ${targets.map(([name, text, badge]) => `<button type="button" value="${esc(name)}" data-text="${esc(text)}">${esc(name)}${badge ? ` <span class="ex-badge">${esc(badge)}</span>` : ''}</button>`).join('')}
        <span hidden>${esc(t('common:state.noResults'))}</span>
      </div>
      <div class="ex-note" hidden><b></b> <span class="ex-badge"></span><div></div>
        <button type="button" class="ex-badge">${esc(t('alpineExamples.nlinks.create'))}</button>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-nlinks')!;
  const input = box.querySelector('input')!;
  const menu = box.querySelector<HTMLElement>('[role="group"]')!;
  const options = Array.from(menu.querySelectorAll('button'));
  const card = box.querySelector<HTMLElement>('.ex-note:last-child')!;
  const create = card.querySelector('button')!;
  const missing = options.at(-1)!;
  const hint = status.textContent;
  let start = -1;
  let end = 0;

  function search() {
    end = input.selectionStart ?? input.value.length;
    const prefix = input.value.slice(0, end);
    start = prefix.lastIndexOf('[[');
    const query = prefix.slice(start + 2).toLocaleLowerCase(box.lang);
    menu.hidden = start < 0 || query.includes(']');
    card.hidden = true;
    status.textContent = hint;
    for (const option of options) option.hidden = !option.value.toLocaleLowerCase(box.lang).includes(query);
    menu.querySelector<HTMLElement>(':scope > span')!.hidden = options.some(option => !option.hidden);
  }

  function preview(option: HTMLButtonElement) {
    menu.hidden = true;
    card.hidden = false;
    const badge = option.querySelector('span')?.textContent;
    const tag = card.querySelector('span')!;
    tag.hidden = !badge;
    tag.textContent = badge ?? '';
    card.querySelector('b')!.textContent = option.value;
    create.hidden = option !== missing || !badge;
    card.querySelector('div')!.textContent = create.hidden ? option.dataset.text! : '';
    status.textContent = [option.value, badge].filter(Boolean).join(' · ');
  }

  for (const option of options) {
    option.onclick = () => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = `[[${option.value}]]`;
      chip.onclick = () => preview(option);
      input.parentElement!.before(input.value.slice(0, start), chip);
      input.value = input.value.slice(end).replace(/^\]\]/, '');
      input.setSelectionRange(0, 0);
      menu.hidden = true;
      status.textContent = option.value;
      chip.focus();
    };
  }
  create.onclick = () => {
    missing.querySelector('span')!.remove();
    preview(missing);
    input.focus();
  };
  input.oninput = input.onclick = search;
  input.onkeydown = event => {
    if (menu.hidden || event.isComposing) return;
    const first = options.find(option => !option.hidden);
    if (event.key === 'Enter') first?.click();
    else if (event.key === 'ArrowDown') first?.focus();
    else if (event.key === 'Escape') menu.hidden = true;
    else return;
    event.preventDefault();
  };
  action.onclick = () => {
    input.focus();
    if (menu.hidden) input.setRangeText('[[', input.selectionStart!, input.selectionEnd!, 'end');
    search();
  };
}
