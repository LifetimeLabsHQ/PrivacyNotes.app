import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 8h9M4 13h12M4 19h16M17 5l2-1v6m-2 0h4');
const plus = 'M5 12h14M12 5v14';

export function render(t: Translate, locale: string) {
  const heading = t('editor:footnote.ariaSection');
  const number = new Intl.NumberFormat(locale);
  const entries = [
    [t('alpine.sampleTrip'), t('alpineTour.live.meet')],
    [t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''), t('alpineExamples.ninja.name')],
    [t('alpineExamples.burn.note'), t('alpineTour.board.cabin')],
  ] as const;
  return frame(t, {
    symbol, title: t('alpine.weekend'), subtitle: heading,
    hint: heading + ' · ' + number.format(2), action: t('alpineExamples.footnotes.add'), actionIcon: icon(plus),
    body: `<div class="ex-note ex-refs" lang="${esc(locale)}" data-remove="${esc(t('editor:footnote.remove'))}">
      <p>${entries.map(([text], i) => {
        const n = number.format(i + 1);
        return `<span${i === 2 ? ' hidden' : ''}>${esc(text)}<sup><button type="button" aria-label="${esc(t('editor:footnote.ariaRef').replace('{{n}}', n))}">[${n}]</button></sup></span>`;
      }).join(' ')}</p>
      <b>${esc(heading)}</b>
      <ol class="ex-rows">${entries.map(([, note], i) =>
        `<li tabindex="-1"${i === 2 ? ' hidden' : ''}>${esc(note)} <button type="button" aria-label="${esc(t('editor:footnote.back'))} ${number.format(i + 1)}">↩</button></li>`).join('')}</ol>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-refs')!;
  const refs = box.querySelectorAll<HTMLButtonElement>('sup button');
  const notes = box.querySelectorAll('li');
  const label = action.querySelector('span')!;
  const add = label.textContent, initial = status.textContent;
  function select(index: number) {
    notes.forEach((note, i) => note.toggleAttribute('data-active', i === index));
  }
  refs.forEach((ref, i) => {
    const note = notes[i]!;
    ref.onclick = () => {
      select(i);
      note.focus();
    };
    note.querySelector('button')!.onclick = () => {
      select(-1);
      ref.focus();
    };
  });
  const extra = box.querySelector<HTMLElement>('p > span:last-child')!;
  action.onclick = () => {
    const adding = extra.hidden;
    extra.hidden = notes[2]!.hidden = !adding;
    label.textContent = adding ? box.dataset.remove! : add;
    action.querySelector('path')!.setAttribute('d', adding ? 'M5 12h14' : plus);
    select(adding ? 2 : -1);
    status.textContent = adding ? box.querySelector('b')!.textContent + ' · ' + new Intl.NumberFormat(box.lang).format(3) : initial;
  };
}
