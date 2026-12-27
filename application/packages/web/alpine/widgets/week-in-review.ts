import { PALETTE } from '../../src/editorColors.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 20h18M5 16v-5m5 5V4m5 12V8m5 8v-3');

export function render(t: Translate, locale: string) {
  const week = [
    { key: 'chapter', mood: 7, sleep: 7, energy: 6, water: 6 },
    { key: 'library', mood: 8, sleep: 8, energy: 8, water: 7 },
    { key: 'train', mood: 5, sleep: 5, energy: 4, water: 4 },
    null,
    { key: 'soup', mood: 7, sleep: 7, energy: 7, water: 6 },
    { key: 'park', mood: 9, sleep: 9, energy: 9, water: 8 },
    { key: 'book', mood: 8, sleep: 8, energy: 7, water: 7 },
  ];
  const logged = week.filter(day => day !== null);
  const average = logged.reduce((sum, day) => sum + day.mood, 0) / logged.length;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const score = (value: number) => number.format(value) + '/' + number.format(10);
  const date = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'short', day: 'numeric' });
  const narrow = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const short = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const range = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const days = week.map((entry, i) => {
    const day = new Date(2026, 9, 12 + i);
    const name = short.format(day);
    const mood = entry ? t('trackers:labels.mood') + ' ' + score(entry.mood) : t('stats:wellness.medCalendar.noEntry');
    const label = date.format(day) + ' · ' + mood;
    const color = !entry ? PALETTE.gray : entry.mood >= 8 ? PALETTE.blue : entry.mood >= 6 ? PALETTE.green : PALETTE.yellow;
    const button = `<button type="button" aria-label="${esc(label)}" aria-pressed="${i === 0}" tabindex="${i === 0 ? 0 : -1}">
      <span data-short="${esc(name.length > 4 ? narrow.format(day) : name)}">${esc(narrow.format(day))}</span>
      <b>${number.format(day.getDate())}</b>
      <svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" stroke="currentColor" fill="${entry ? color : 'none'}"/></svg>
    </button>`;
    const chips = entry ? [
      [t('trackers:labels.sleep'), number.format(entry.sleep) + t('trackers:units.hoursSuffix')],
      [t('trackers:labels.energy'), score(entry.energy)],
      [t('trackers:labels.water'), number.format(entry.water) + ' ' + t('trackers:units.water.glasses')],
    ] as const : [];
    const detail = `<div class="ex-note ex-layout" ${i ? 'hidden' : ''}>
      <div>${esc(entry ? t('alpineExamples.review.' + entry.key) : t('notes:empty.journal'))}</div>
      ${entry ? `<div class="ex-chips">${chips.map(([key, value]) => `<span class="ex-badge">${esc(key)} <bdi>${esc(value)}</bdi></span>`).join('')}</div>` : ''}
    </div>`;
    return { button, detail, label };
  });
  return frame(t, {
    symbol, title: t('notes:weekReview.title'), subtitle: range.formatRange(new Date(2026, 9, 12), new Date(2026, 9, 18)),
    hint: days[0]!.label, action: t('shell:calendar.nextDay'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-week ex-choices" role="group" aria-label="${esc(t('shell:calendar.count.pickDay'))}">${days.map(day => day.button).join('')}</div>
      ${days.map(day => day.detail).join('')}
      <div class="ex-review-summary">
        <div>${esc(t('alpineExamples.review.entries'))}<bdi>${number.format(logged.length)} / ${number.format(week.length)}</bdi></div>
        <div>${esc(t('stats:wellness.report.avgMood'))}<bdi>${score(average)}</bdi></div>
        <div>${esc(t('alpineExamples.review.habit'))}<bdi>${esc(t('trackers:habits.short.read'))}</bdi></div>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const strip = root.querySelector<HTMLElement>('.ex-week')!;
  const buttons = strip.querySelectorAll('button');
  const details = root.querySelectorAll<HTMLElement>('.ex-note');
  let current = 0;
  const select = bindSwitcher(root, index => {
    current = index;
    details.forEach((detail, i) => {
      detail.hidden = i !== index;
      buttons[i]!.tabIndex = i === index ? 0 : -1;
    });
    status.textContent = buttons[index]!.ariaLabel;
  });
  action.onclick = () => select((current + 1) % buttons.length);
  strip.onkeydown = event => {
    const step = strip.matches(':dir(rtl)') ? -1 : 1;
    const index = { ArrowRight: current + step, ArrowLeft: current - step, Home: 0, End: buttons.length - 1 }[event.key];
    if (index === undefined || !buttons[index]) return;
    event.preventDefault();
    select(index);
    buttons[index].focus();
  };
}
