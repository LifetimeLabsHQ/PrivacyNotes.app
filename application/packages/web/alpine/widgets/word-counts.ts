import { countPlainWords, countPlainChars, countPlainLines } from '../../src/wordCountUtils.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16M4 10h11M4 15h7M4 20h7M16 14v7m4-7v7m-6-5h8m-8 3h8');

const samples = [
  'We caught the first train to the lake. The mist lifted just as we reached the shore.\nTomorrow we’ll take the longer trail home.',
  'ภาษาไทยไม่ต้องเว้นวรรคระหว่างคำ แต่ยังนับคำได้ถูกต้อง',
  'Café résumé 👋🏽👨‍👩‍👧‍👦 🏔️',
];

export function render(t: Translate, locale: string) {
  const language = new Intl.DisplayNames(locale, { type: 'language' });
  const names = [language.of('en')!, language.of('th')!, t('looks:emoji')];
  const title = t('alpineFeatures.name.word-counts');
  const words = esc(t('stats:writing.words'));
  const chars = esc(t('auth:loginForm.charactersLabel'));
  return frame(t, {
    symbol, title: t('alpine.weekend'), subtitle: title,
    hint: names[0]!, action: t('common:actions.next'), actionIcon: icon(swapPath),
    body: `${switcher(title, names)}
      <div class="ex-text"><textarea rows="4" dir="auto" lang="en" aria-label="${esc(title)}">${esc(samples[0]!)}</textarea></div>
      <div class="ex-note ex-chips" lang="${esc(locale)}" aria-live="polite">
        <span>${words} <b></b></span><span>${chars} <b></b></span>
        <span>${esc(t('alpineExamples.words.lines'))} <b></b></span>
        <span>${esc(t('extension:clip.selection'))} · ${words} <b></b> · ${chars} <b></b></span>
      </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const field = root.querySelector('textarea')!;
  const strip = root.querySelector<HTMLElement>('.ex-note')!;
  const format = new Intl.NumberFormat(strip.lang).format;
  const stats = strip.querySelectorAll('b');
  const buttons = root.querySelectorAll('.ex-choices button');
  let current = 0;

  function selection() {
    const text = field.value.slice(field.selectionStart, field.selectionEnd);
    stats[3]!.textContent = format(countPlainWords(text));
    stats[4]!.textContent = format(countPlainChars(text));
  }
  function update() {
    stats[0]!.textContent = format(countPlainWords(field.value));
    stats[1]!.textContent = format(countPlainChars(field.value));
    stats[2]!.textContent = format(countPlainLines(field.value));
    selection();
  }
  const select = bindSwitcher(root, index => {
    current = index;
    field.lang = index === 1 ? 'th' : 'en';
    field.value = samples[index]!;
    field.setSelectionRange(0, 0);
    status.textContent = buttons[index]!.textContent;
    update();
  });
  field.addEventListener('input', update);
  field.addEventListener('select', selection);
  field.addEventListener('selectionchange', selection);
  action.addEventListener('click', () => select((current + 1) % samples.length));
  update();
}
