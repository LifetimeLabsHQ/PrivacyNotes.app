import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const expand = 'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6';
export const symbol = icon(expand);

export function render(t: Translate, locale: string) {
  const title = t('alpine.weekend');
  const zen = t('common:palette.commands.zen');
  return frame(t, {
    symbol, title, subtitle: zen, hint: t('notes:zen.enterHover'), action: zen, actionIcon: symbol,
    body: `<div class="ex-zen ex-note" lang="${esc(locale)}" data-exit="${esc(t('notes:zen.exitHover'))}">
      <div aria-hidden="true"><b class="ex-badge">${esc(title)}</b>
        <div>${esc(t('alpineTour.board.cabin'))}</div><div>${esc(t('alpineTour.board.trail'))}</div>
      </div>
      <div aria-hidden="true"><div class="ex-chips">
        ${icon('M6 4h8a4 4 0 0 1 0 8H6zm0 8h9a4 4 0 0 1 0 8H6z')}
        ${icon('M10 4h10M4 20h10M15 4 9 20')}
        ${icon('M4 6h16M4 12h11M4 18h14')}
      </div></div>
      <textarea aria-label="${esc(title)}" dir="auto">${esc(t('alpine.sampleTrip'))}</textarea>
      <small>${esc(t('stats:writing.words'))} <span></span></small>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-zen')!;
  const editor = box.querySelector('textarea')!;
  const count = box.querySelector('small span')!;
  const words = new Intl.Segmenter(box.lang, { granularity: 'word' });
  const number = new Intl.NumberFormat(box.lang);
  function update() {
    let total = 0;
    for (const word of words.segment(editor.value)) if (word.isWordLike) total++;
    count.textContent = number.format(total);
  }
  editor.oninput = update;
  update();

  const label = action.querySelector('span')!;
  const enter = label.textContent, hint = status.textContent;
  function toggle() {
    const active = box.classList.toggle('is-zen');
    label.textContent = active ? box.dataset.exit! : enter;
    status.textContent = active ? 'Esc' : hint;
    action.querySelector('path')!.setAttribute('d', active ? 'M4 10h6V4M14 4v6h6M20 14h-6v6M10 20v-6H4' : expand);
    editor.focus({ preventScroll: true });
  }
  action.onclick = toggle;
  root.onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing || !box.classList.contains('is-zen')) return;
    event.preventDefault();
    event.stopPropagation();
    toggle();
  };
}
