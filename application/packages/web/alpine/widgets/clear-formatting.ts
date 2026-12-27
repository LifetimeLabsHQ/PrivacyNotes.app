import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h14M11 5 7 19M4 19h6M14 13l6 6m0-6-6 6');

export function render(t: Translate, locale: string) {
  const styles = [
    ['strong', t('editor:toolbar.bold')],
    ['em', t('editor:toolbar.italic')],
    ['mark', t('editor:toolbar.highlight')],
    ['span', t('editor:toolbar.textColor')],
    ['s', t('editor:toolbar.strikethrough')],
  ] as const;
  const parts = Array.from(new Intl.Segmenter(locale, { granularity: 'word' }).segment(t('alpineExamples.voice.text')));
  const words = parts.filter(part => part.isWordLike);
  const targets = styles.map((_, i) => words[Math.floor((i + 1) * words.length / styles.length) - 1]);
  const paragraph = parts.map(part => {
    const word = esc(part.segment);
    const style = styles[targets.indexOf(part)];
    if (!style) return word;
    const [tag, name] = style;
    return `<button type="button" aria-pressed="true" aria-label="${word} · ${esc(name)}"><${tag}>${word}</${tag}></button>`;
  }).join('');
  return frame(t, {
    symbol,
    title: t('editor:bodyMenu.clearFormatting'),
    subtitle: t('alpineExamples.clear.choose'),
    hint: t('notes:selection.countOf').replace('{{total}}', String(styles.length)).replace('{{selected}}', String(styles.length)),
    action: t('editor:bodyMenu.clearFormatting'),
    actionIcon: symbol,
    body: `<p class="ex-note ex-format" data-locale="${esc(locale)}"
      data-selection="${esc(t('notes:selection.countOf'))}" data-undo="${esc(t('notes:editor.undo'))}"
      data-cleared="${esc(t('alpineExamples.clear.cleared'))}" data-restored="${esc(t('alpineExamples.clear.restored'))}">${paragraph}</p>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const note = root.querySelector<HTMLElement>('.ex-format')!;
  const buttons = Array.from(note.querySelectorAll('button'));
  const label = action.querySelector('span')!;
  const clear = label.textContent!;
  const path = action.querySelector('path')!;
  const originalPath = path.getAttribute('d')!;
  const number = new Intl.NumberFormat(note.dataset.locale);
  const selected = () => buttons.filter(button => button.getAttribute('aria-pressed') === 'true');
  const original = Array.from(note.childNodes);
  let cleared = false;

  function selection() {
    const count = selected().length;
    action.disabled = count === 0;
    if (action.disabled) action.setAttribute('aria-disabled', 'true');
    else action.removeAttribute('aria-disabled');
    status.textContent = note.dataset.selection!.replace('{{total}}', number.format(buttons.length))
      .replace('{{selected}}', number.format(count));
  }
  for (const button of buttons) {
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
      selection();
    });
  }
  action.addEventListener('click', () => {
    const chosen = selected();
    cleared = !cleared;
    if (cleared) {
      for (const button of chosen) button.replaceWith(button.textContent!);
    } else {
      note.replaceChildren(...original);
    }
    for (const button of buttons) button.disabled = cleared;
    label.textContent = cleared ? note.dataset.undo! : clear;
    path.setAttribute('d', cleared ? 'M3 4v6h6M3 10a9 9 0 1 1 2 8' : originalPath);
    status.textContent = (cleared ? note.dataset.cleared! : note.dataset.restored!)
      .replace('{{count}}', number.format(chosen.length));
  });
  selection();
}
