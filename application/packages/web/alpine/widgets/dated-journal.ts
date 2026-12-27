import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h8m-8 3h5');

export function render(t: Translate, locale: string) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const short = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const date = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'short', day: 'numeric' });
  const pick = t('shell:calendar.count.pickDay');
  const days = ['fog', '', 'apples', '', '', 'rain', 'ferry'].map((key, i) => {
    const day = new Date(2026, 9, 12 + i);
    const name = short.format(day);
    return `<button type="button" data-date="${esc(date.format(day))}" data-entry="${key ? esc(t('alpineExamples.memories.' + key)) : ''}" aria-pressed="${i === 6}">
      <span data-short="${esc(name.length > 4 ? weekday.format(day) : name)}">${esc(weekday.format(day))}</span>
      <b>${day.getDate().toLocaleString(locale)}</b></button>`;
  });
  return frame(t, {
    symbol, title: t('alpineFeatures.name.dated-journal'),
    subtitle: new Date(2026, 9, 12).toLocaleDateString(locale, { month: 'long', year: 'numeric' }),
    hint: pick, action: t('alpineExamples.moveToAnotherDate'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-djournal" data-cancel="${esc(t('common:actions.cancel'))}" data-filled="${esc(t('importExport:counts.journal_one'))}" data-empty="${esc(t('stats:wellness.medCalendar.noEntry'))}">
      <div class="ex-week ex-choices" role="group" aria-label="${esc(pick)}">${days.join('')}</div>
      <label class="ex-note ex-layout-row"><b></b><span class="ex-text"><textarea dir="auto" rows="3" placeholder="${esc(t('notes:journal.newEntry'))}"></textarea></span></label>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-djournal')!;
  const days = Array.from(box.querySelectorAll('button'));
  const field = box.querySelector('textarea')!;
  const label = action.querySelector('span')!;
  const move = label.textContent;
  const pick = status.textContent;
  let current = days[6]!;
  let moving = false;

  function update() {
    for (const day of days) {
      const filled = !!day.dataset.entry!.trim();
      day.toggleAttribute('data-filled', filled);
      day.setAttribute('aria-label', `${day.dataset.date}, ${filled ? box.dataset.filled : box.dataset.empty}`);
      day.setAttribute('aria-pressed', String(day === current));
      day.disabled = moving && filled;
    }
    field.readOnly = moving;
    action.disabled = !current.hasAttribute('data-filled') || days.every(day => day.hasAttribute('data-filled'));
    label.textContent = moving ? box.dataset.cancel! : move;
    status.textContent = moving ? pick : current.dataset.date!;
  }
  function open(day: HTMLButtonElement) {
    if (moving) {
      day.dataset.entry = current.dataset.entry!;
      current.dataset.entry = '';
      moving = false;
    }
    current = day;
    box.querySelector('label b')!.textContent = day.dataset.date!;
    field.value = day.dataset.entry!;
    update();
  }
  days.forEach(day => day.onclick = () => open(day));
  field.oninput = () => {
    current.dataset.entry = field.value;
    update();
  };
  action.onclick = () => {
    moving = !moving;
    update();
    if (moving) days.find(day => !day.disabled)!.focus();
  };
  open(current);
}
