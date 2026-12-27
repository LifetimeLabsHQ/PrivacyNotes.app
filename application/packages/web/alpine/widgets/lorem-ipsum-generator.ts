import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { generateLorem, LOREM_LIMITS, parseLoremQuery, type LoremUnit } from '../../src/loremIpsum.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16M4 10h12M4 15h16M4 20h9');
const units: LoremUnit[] = ['words', 'sentences', 'paragraphs'];
const presets = ['/lorem 1 paragraph', '/lorem 2 sentences', '/lorem 35 words', '/lorem 3 paragraphs'];

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.lorem-ipsum-generator');
  const words = t('auth:loginForm.wordsLabel');
  return frame(t, {
    symbol, title, subtitle: t('alpineFeatures.name.slash-commands'),
    body: `<div class="ex-lorem" data-locale="${esc(locale)}" data-words="${esc(words)}"
        data-characters="${esc(t('auth:loginForm.charactersLabel'))}">
      <label class="ex-text"><input type="text" dir="ltr" spellcheck="false" autocomplete="off"
        aria-label="${esc(t('settings:ninjaGuide.liveCommand'))}" value="${presets[1]}"></label>
      ${switcher(title, [words, t('alpineExamples.lorem.sentences'), t('alpineExamples.lorem.paragraphs')])}
      <div class="ex-generator"><label>${esc(t('alpineHelp.sample.count'))}<bdi></bdi>
        <input type="range" min="1" value="2"></label></div>
      <div class="ex-note" dir="ltr" translate="no" tabindex="0"></div>
    </div>`,
    hint: words, action: t('common:actions.next'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-lorem')!;
  const command = panel.querySelector<HTMLInputElement>('[type=text]')!;
  const slider = panel.querySelector<HTMLInputElement>('[type=range]')!;
  const countLabel = panel.querySelector('bdi')!;
  const output = panel.querySelector<HTMLElement>('.ex-note')!;
  const number = new Intl.NumberFormat(panel.dataset.locale);
  let unit: LoremUnit;
  let commandCount: number | undefined;
  function update() {
    const count = slider.valueAsNumber;
    if (commandCount === undefined) command.value = `/lorem ${count} ${count === 1 ? unit.slice(0, -1) : unit}`;
    command.removeAttribute('aria-invalid');
    countLabel.textContent = number.format(count);
    const text = generateLorem({ unit, count });
    output.textContent = text;
    output.scrollTop = 0;
    status.textContent = `${panel.dataset.words} ${number.format(text.split(/\s+/).length)} · ${panel.dataset.characters} ${number.format(text.length)}`;
  }
  const select = bindSwitcher(panel, index => {
    unit = units[index]!;
    const count = commandCount ?? slider.valueAsNumber;
    slider.max = String(LOREM_LIMITS[unit]);
    slider.valueAsNumber = Math.min(count, LOREM_LIMITS[unit]);
    update();
  });
  function read() {
    const spec = parseLoremQuery(command.value.trim().replace(/^\//, ''));
    if (!spec) {
      command.setAttribute('aria-invalid', 'true');
      output.textContent = '';
      status.textContent = presets[1]!;
      return;
    }
    // Keep shorthand and the caret intact while the visitor edits the command.
    commandCount = spec.count;
    select(units.indexOf(spec.unit));
    commandCount = undefined;
  }
  command.addEventListener('input', read);
  slider.addEventListener('input', update);
  action.addEventListener('click', () => {
    command.value = presets[(presets.indexOf(command.value) + 1) % presets.length]!;
    read();
  });
  read();
}
