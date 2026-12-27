import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 5 3 3 5-5');

const day = (offset: number) => new Date(2026, 9, 12 + offset, 12);

export function render(t: Translate, locale: string) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const fixed = [0, 3].map(i => weekday.format(day(i))).join(' · ');
  const time = t('trackers:medication.timeTaken');
  const step = new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute' }).format(15);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.medication-schedules'), subtitle: t('meds.med1'),
    hint: t('alpineExamples.schedule.next'), action: t('alpineExamples.schedule.late'), actionIcon: icon('M4 12l5 5L20 6'),
    body: `${switcher(t('trackers:medication.repeat'), [
      t('alpineExamples.schedule.fixed') + ' · ' + fixed,
      t('trackers:medication.afterLastDose') + ' · ' + t('alpineExamples.repeat.three'),
    ])}
    <div class="ex-dates" data-locale="${esc(locale)}" data-undo="${esc(t('notes:editor.undo'))}"
      data-scheduled-label="${esc(t('shell:standalone.scheduled'))}" data-taken-label="${esc(t('trackers:medication.taken'))}">
      ${'<span></span>'.repeat(14)}
    </div>
    <div class="ex-note ex-stock">
      <div class="ex-stepper" role="group" aria-label="${esc(time)}">
        <button type="button" class="ex-btn-sm"><span dir="ltr">−${esc(step)}</span></button>
        <span aria-live="polite"><small></small><br><bdi dir="ltr">08:15</bdi></span>
        <button type="button" class="ex-btn-sm"><span dir="ltr">+${esc(step)}</span></button>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const dates = root.querySelector<HTMLElement>('.ex-dates')!;
  const { locale, undo, takenLabel: taken, scheduledLabel: due } = dates.dataset;
  const date = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const number = new Intl.DateTimeFormat(locale, { day: 'numeric' });
  const relative = new Intl.RelativeTimeFormat(locale);
  const cells = dates.querySelectorAll('span');
  const recorded = root.querySelector('small')!;
  const time = root.querySelector('bdi')!;
  const [minus, plus] = root.querySelectorAll<HTMLButtonElement>('.ex-stepper button');
  const label = action.querySelector('span')!;
  const late = label.textContent;
  const next = status.textContent;
  let interval = false, logged = 0, minutes = 8 * 60 + 15;

  function update() {
    const upcoming = interval ? logged + 3 : 3;
    cells.forEach((cell, i) => {
      const scheduled = i > logged && (interval ? (i - logged) % 3 === 0 : i % 7 === 0 || i % 7 === 3);
      cell.textContent = (i === logged ? '✓' : weekday.format(day(i))) + '\n' + number.format(day(i));
      cell.toggleAttribute('data-due', scheduled);
      cell.toggleAttribute('data-taken', i === logged);
      cell.title = [date.format(day(i)), i === logged ? taken : scheduled ? due : ''].filter(Boolean).join(' · ');
      cell.setAttribute('role', 'img');
      cell.setAttribute('aria-label', cell.title);
    });
    recorded.textContent = `${taken} · ${date.format(day(logged))}`;
    label.textContent = logged ? undo! : late;
    status.textContent = `${next} ${relative.format(upcoming - logged, 'day')} · ${date.format(day(upcoming))}`;
  }
  function adjust(delta: number) {
    minutes += delta;
    time.textContent = [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
    minus!.disabled = minutes === 0;
    plus!.disabled = minutes === 24 * 60 - 15;
  }
  minus!.onclick = () => adjust(-15);
  plus!.onclick = () => adjust(15);
  action.onclick = () => { logged = 1 - logged; update(); };
  bindSwitcher(root, index => { interval = index === 1; update(); });
  update();
}
