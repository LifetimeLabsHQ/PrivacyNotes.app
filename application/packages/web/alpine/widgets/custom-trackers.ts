import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 3v17h17M9 16v-5m5 5V5m5 11V8');

const trackers = [
  { type: 'duration', name: 'trackers:habits.short.read', history: [30, 60, 45, 90, 75], step: 15, max: 240 },
  { type: 'scale10', name: 'trackers:labels.focus', history: [6, 8, 5, 9, 7], step: 1, max: 10 },
  { type: 'yesno', name: 'trackers:habits.short.stretch', history: [1, 0, 1, 1, 0], step: 1, max: 1 },
  { type: 'number', name: 'media:pdfEdit.tabPages', history: [12, 24, 16, 32, 20], step: 1, max: 100 },
];

export function render(t: Translate, locale: string) {
  const title = t('trackers:config.customTrackers');
  const today = t('heroCard.today');
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const names = trackers.map(item => t(item.name));
  const placeholder = esc(t('trackers:config.trackerNamePlaceholder'));
  return frame(t, {
    symbol, title, subtitle: today, hint: names[0]!,
    action: t('common:actions.next'), actionIcon: icon(swapPath),
    body: `<div class="ex-custom-track" data-locale="${esc(locale)}" data-names="${esc(JSON.stringify(names))}"
        data-average="${esc(t('stats:wellness.report.columnAverage'))}" data-total="${esc(t('alpineExamples.scan.total'))}">
      ${switcher(title, trackers.map(item => t('trackers:custom.typeLabels.' + item.type)))}
      <label class="ex-text">${icon('M4 16 16 4l4 4L8 20H4zM13 7l4 4')}<input maxlength="30" aria-label="${placeholder}" placeholder="${placeholder}"></label>
      <div class="ex-stock">
        <div class="ex-stepper" role="group" aria-label="${esc(today)}">
          <button type="button" class="ex-btn-sm">−</button>
          <div><small>${esc(today)}</small><br><bdi></bdi></div>
          <button type="button" class="ex-btn-sm">+</button>
        </div>
        <div class="ex-chips" role="group" aria-label="${esc(today)}" hidden>
          <b>${esc(today)}</b>${['no', 'yes'].map(key => `<button type="button">${esc(t('trackers:custom.' + key))}</button>`).join('')}
        </div>
        <div class="ex-note">${Array.from({ length: 5 }, (_, i) => `
          <small>${esc(i === 4 ? today : weekday.format(new Date(2026, 9, 12 + i)))}</small>
          <div class="ex-bar"><span></span></div><bdi></bdi>`).join('')}
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-custom-track')!;
  const { locale, average, total } = panel.dataset;
  const names: string[] = JSON.parse(panel.dataset.names!);
  const samples = trackers.map(item => [...item.history]);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const hours = new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'narrow' });
  const minutes = new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay: 'narrow' });
  const input = panel.querySelector('input')!;
  const stepper = panel.querySelector<HTMLElement>('.ex-stepper')!;
  const minus = stepper.querySelector('button')!;
  const plus = stepper.querySelectorAll('button')[1]!;
  const chips = panel.querySelector<HTMLElement>('.ex-chips')!;
  const answers = chips.querySelectorAll('button');
  const bars = panel.querySelectorAll<HTMLElement>('.ex-bar span');
  const labels = panel.querySelectorAll('.ex-note bdi');
  let current = 0;

  function update(delta = 0) {
    const { type, step, max } = trackers[current]!;
    const values = samples[current]!;
    const today = values[4]! + delta * step;
    values[4] = today;
    const binary = type === 'yesno';
    function format(value: number) {
      if (binary) return answers[value]!.textContent!;
      if (type !== 'duration') return number.format(value);
      if (value < 60) return minutes.format(value);
      const h = hours.format(Math.floor(value / 60));
      return value % 60 ? h + ' ' + minutes.format(value % 60) : h;
    }
    stepper.hidden = binary;
    chips.hidden = !binary;
    minus.disabled = today === 0;
    plus.disabled = today === max;
    stepper.querySelector('bdi')!.textContent = format(today);
    answers.forEach((button, i) => button.setAttribute('aria-pressed', String(today === i)));
    const peak = type === 'scale10' ? max : Math.max(...values);
    values.forEach((value, i) => {
      bars[i]!.style.width = value / peak * 100 + '%';
      labels[i]!.textContent = format(value);
    });
    const sum = values.reduce((a, b) => a + b);
    const summary = binary ? answers[1]!.textContent + ' · ' + number.format(sum) + '/' + number.format(values.length)
      : type === 'scale10' ? average + ' · ' + format(sum / values.length) : total + ' · ' + format(sum);
    status.textContent = (input.value.trim() || input.placeholder) + ' · ' + summary;
  }

  const select = bindSwitcher(panel, i => {
    current = i;
    input.value = names[i]!;
    update();
  });
  input.oninput = () => { names[current] = input.value; update(); };
  minus.onclick = () => update(-1);
  plus.onclick = () => update(1);
  answers.forEach((button, i) => { button.onclick = () => { samples[current]![4] = i; update(); }; });
  action.onclick = () => select((current + 1) % trackers.length);
  select(0);
}
