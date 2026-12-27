import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { occurrencesOf, shiftDay } from '../../src/schedule.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 11V9a4 4 0 0 1 4-4h13m-3-3 3 3-3 3M21 13v2a4 4 0 0 1-4 4H4m3 3-3-3 3-3M12 9v3l2 1');

export function render(t: Translate, locale: string) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  const nth = (order: string, day: number) => t('shell:repeat.onNth')
    .replace('{{nth}}', t('shell:repeat.nth.' + order))
    .replace('{{weekday}}', weekday.format(new Date(2024, 0, day)));
  const edit = t('shell:repeat.changeTitle');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.repeating-events'), subtitle: t('shell:taskReminder.everyMonth'),
    hint: edit, action: t('common:actions.next'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `${switcher(t('shell:repeat.label'), [t('shell:repeat.onLastDay'), nth('last', 26), nth('1', 1)])}
      <div class="ex-repev ex-chips" data-locale="${esc(locale)}">
        ${'<button type="button"><time></time><bdi class="ex-badge"></bdi></button>'.repeat(4)}
      </div>
      <p>${esc(edit)} <bdi dir="ltr"></bdi></p>
      <div class="ex-chips" role="group" aria-label="${esc(edit)}">
        ${['thisOccurrence', 'thisAndFollowing', 'allOccurrences'].map(key =>
          `<button type="button">${esc(t('shell:repeat.' + key))}</button>`).join('')}
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const list = root.querySelector<HTMLElement>('.ex-repev')!;
  const locale = list.dataset.locale;
  const dates = list.querySelectorAll('button');
  const date = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const times = [9, 10].map(hour => new Date(2024, 0, 1, hour, hour === 9 ? 0 : 30)
    .toLocaleTimeString(locale, { timeStyle: 'short' }));
  const now = new Date();
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
  const shifted = Array<boolean>(dates.length).fill(false);
  let selected = 1;

  function refresh() {
    dates.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === selected));
      const badge = button.querySelector('bdi')!;
      badge.textContent = times[shifted[i] ? 1 : 0]!;
      badge.dataset.tone = shifted[i] ? 'ok' : '';
    });
    const current = dates[selected]!;
    status.textContent = `${current.querySelector('time')!.textContent} · ${current.querySelector('bdi')!.textContent}`;
    root.querySelector('p bdi')!.textContent = shifted[selected] ? `${times[1]} → ${times[0]}` : `${times[0]} → ${times[1]}`;
  }
  const select = bindSwitcher(root, rule => {
    // The weekday of the series start anchors a monthly weekday rule.
    const days = occurrencesOf(['2024-01-31', '2024-01-26', '2024-01-01'][rule]!, {
      every: 'month', interval: 1, monthly: rule === 0 ? 'day' : 'weekday', nth: rule === 2 ? 1 : -1,
    }, today, shiftDay(today, 130));
    dates.forEach((button, i) => {
      const time = button.querySelector('time')!;
      time.dateTime = days[i]!;
      time.textContent = date.format(new Date(time.dateTime + 'T12:00'));
    });
    refresh();
  });
  dates.forEach((button, i) => { button.onclick = () => { selected = i; refresh(); }; });
  root.querySelectorAll<HTMLButtonElement>('.ex-chips[role="group"] button').forEach((button, scope) => {
    button.onclick = () => {
      shifted.fill(!shifted[selected], scope === 2 ? 0 : selected, scope === 0 ? selected + 1 : dates.length);
      refresh();
    };
  });
  action.onclick = () => { selected = (selected + 1) % dates.length; refresh(); };
  select(0);
}
