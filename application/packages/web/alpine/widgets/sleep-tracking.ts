import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z');

export function render(t: Translate, locale: string) {
  const short = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const full = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  const nights = Array.from({ length: 5 }, (_, i) => {
    const day = new Date(2026, 9, 12 + i);
    return `<button type="button" data-day="${esc(full.format(day))}">${esc(short.format(day))}<br><bdi dir="ltr"></bdi><br><small></small></button>`;
  });
  const quality = t('stats:wellness.trackers.sleepQuality');
  const duration = t('trackers:custom.typeLabels.duration');
  const ratings = ['terrible', 'poor', 'okay', 'good', 'great'].map((key, i) => {
    const score = (i + 1).toLocaleString(locale);
    return `<button type="button" aria-label="${score} · ${esc(t('trackers:sleep.quality.' + key))}">${score}</button>`;
  });
  return frame(t, {
    symbol, title: t('extras.sleepTracking'), subtitle: t('stats:overview.thisWeek'),
    hint: t('shell:calendar.count.pickDay'), action: t('shell:calendar.nextDay'), actionIcon: icon('M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M12 15h4'),
    body: `<div class="ex-sleep" data-locale="${esc(locale)}" data-missing="${esc(t('shell:vaultItem.notRecorded'))}">
      <div class="ex-choices" role="group" aria-label="${esc(t('shell:calendar.count.pickDay'))}">${nights.join('')}</div>
      <div>${esc(t('trackers:sleep.prompt'))}</div>
      <div class="ex-chips" role="group" aria-label="${esc(quality)}">${ratings.join('')}</div>
      <label>${esc(duration)} · <b></b><input type="range" min="0" max="14" step="1" aria-label="${esc(duration)}"></label>
      <div class="ex-note">${esc(t('stats:wellness.report.columnAverage'))}
        <div class="ex-split"><div>${esc(quality)} <bdi dir="ltr"></bdi></div><div>${esc(duration)} <bdi></bdi> <span class="ex-badge" dir="ltr"></span></div></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const grid = root.querySelector<HTMLElement>('.ex-sleep')!;
  const { locale, missing } = grid.dataset;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const hours = new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'narrow', maximumFractionDigits: 1 });
  const nights = grid.querySelectorAll<HTMLButtonElement>('[data-day]');
  const ratings = grid.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const slider = grid.querySelector('input')!;
  const averages = grid.querySelectorAll('.ex-note bdi');
  const scores = [4, 3, 5, 2, 4];
  const durations = [7.5, 6, 0, 5.5, 8];
  let current = 2;

  function update() {
    nights.forEach((button, i) => {
      const score = `${number.format(scores[i]!)}/${number.format(5)}`;
      const time = durations[i] ? hours.format(durations[i]!) : missing!;
      button.querySelector('bdi')!.textContent = score;
      button.querySelector('small')!.textContent = durations[i] ? time : '−';
      button.setAttribute('aria-label', `${button.dataset.day} · ${score} · ${time}`);
    });
    ratings.forEach((button, i) => button.setAttribute('aria-pressed', String(scores[current] === i + 1)));
    const duration = durations[current]!;
    const value = duration ? hours.format(duration) : missing!;
    // Tick zero clears the entry. Ticks 1 through 14 cover 4 to 10.5 hours.
    slider.valueAsNumber = duration ? duration * 2 - 7 : 0;
    slider.setAttribute('aria-valuetext', value);
    grid.querySelector('label b')!.textContent = value;
    const recorded = durations.filter(Boolean);
    averages[0]!.textContent = `${number.format(scores.reduce((a, b) => a + b) / scores.length)}/${number.format(5)}`;
    averages[1]!.textContent = recorded.length ? hours.format(recorded.reduce((a, b) => a + b) / recorded.length) : missing!;
    grid.querySelector('.ex-badge')!.textContent = `${number.format(recorded.length)} / ${number.format(nights.length)}`;
    status.textContent = nights[current]!.getAttribute('aria-label');
  }
  const select = bindSwitcher(grid, index => { current = index; update(); });
  ratings.forEach((button, i) => {
    button.onclick = () => { scores[current] = i + 1; update(); };
  });
  slider.oninput = () => {
    durations[current] = slider.valueAsNumber ? (slider.valueAsNumber + 7) / 2 : 0;
    update();
  };
  action.onclick = () => select((current + 1) % nights.length);
  select(current);
}
