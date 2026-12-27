import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 11V9a4 4 0 0 1 4-4h13m-3-3 3 3-3 3M21 13v2a4 4 0 0 1-4 4H4m3 3-3-3 3-3M8 12l3 3 5-6');

export function render(t: Translate, locale: string) {
  const completed = t('editor:completedTasks.title');
  const next = t('alpineExamples.repeat.next');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.recurring-tasks'), subtitle: t('alpineExamples.kanban.title'),
    hint: next, action: t('alpineExamples.repeat.complete'), actionIcon: icon('M4 12l5 5L20 6'),
    body: `${switcher(t('shell:repeat.label'), [
      t('alpineExamples.repeat.three'), t('meds.schedWeekly'), t('shell:taskReminder.afterCompletion'),
    ])}
    <div class="ex-cycle" data-locale="${esc(locale)}" data-next="${esc(next)}" data-completed="${esc(completed)}">
      ${task(t('heroApp.canvas.step3'))}
      <div class="ex-steps">${task(t('alpine.boots'), true)}${task(t('alpineTour.live.jacket'))}</div>
      <div class="ex-dates" aria-hidden="true">${'<span></span>'.repeat(14)}</div>
      <div class="ex-chips"><span class="ex-badge"></span>
        <button class="ex-btn-sm" type="button">${esc(t('alpineExamples.repeat.late'))}</button></div>
      <small hidden>${esc(t('shell:taskReminder.afterDoneHint'))}</small>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const cycle = root.querySelector<HTMLElement>('.ex-cycle')!;
  const { locale, next, completed } = cycle.dataset;
  const cells = cycle.querySelectorAll<HTMLElement>('.ex-dates span');
  const checks = cycle.querySelectorAll('input');
  const badge = cycle.querySelector<HTMLElement>('.ex-badge')!;
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const number = new Intl.DateTimeFormat(locale, { day: 'numeric' });
  const day = (offset: number) => new Date(2026, 9, 12 + offset, 12);
  let mode = 0, due = 0, start = 0, count = 0;

  function refresh() {
    while (due >= start + cells.length) start += 5;
    cells.forEach((item, i) => {
      const value = day(start + i);
      item.textContent = weekday.format(value) + '\n' + number.format(value);
      item.toggleAttribute('data-due', start + i === due);
    });
    status.textContent = `${completed} ${count.toLocaleString(locale)} · ${next} ${date.format(day(due))}`;
  }
  function complete(late: number) {
    const finished = due + late;
    count++;
    badge.textContent = `${completed} · ${date.format(day(finished))}`;
    due = (mode === 2 ? finished : due) + (mode === 1 ? 7 : 3);
    checks.forEach(check => { check.checked = false; });
    refresh();
  }
  badge.textContent = `${next} · ${date.format(day(due))}`;
  bindSwitcher(root, index => {
    mode = index;
    cycle.querySelector('small')!.hidden = mode !== 2;
  });
  checks[0]!.onchange = () => complete(0);
  action.onclick = () => complete(0);
  cycle.querySelector('button')!.onclick = () => complete(1);
  refresh();
}
