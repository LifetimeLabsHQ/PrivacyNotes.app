import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M8 3v4m8-4v4M3 10h18M8 15l3 3 5-5');

export function render(t: Translate, locale: string) {
  const overdue = t('searchIntel:filter.overdue');
  const levels = [1, 2, 3].map(n => t(`shell:taskPriority.level.${n}`));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.task-scheduling'), subtitle: t('heroCard.tripTitle'),
    hint: overdue, action: t('alpineExamples.taskScheduling.move'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `${switcher(t('shell:tagsRail.tasks'), [
      t('shell:filesList.filterAll'), overdue, t('alpineExamples.taskScheduling.high'),
    ])}
    <div class="ex-tsched ex-rows" data-locale="${esc(locale)}" data-today="${esc(t('heroCard.today'))}"
      data-levels="${esc(JSON.stringify(levels))}">
      ${['taskPassport', 'taskInsurance', 'taskHotel', 'taskChargers'].map(key => `
        <div>
          <div>${task(t('heroCard.' + key))}
            <small>${esc(t('shell:taskReminder.startDate'))} <bdi></bdi> · ${esc(t('shell:taskReminder.dueDate'))} <bdi></bdi></small>
            <span class="ex-badge" data-tone="warn">${esc(overdue)}</span>
          </div>
          <button type="button" class="ex-btn-sm" title="${esc(t('shell:taskPriority.edit'))}"></button>
        </div>`).join('')}
    </div><small hidden>${esc(t('shell:standalone.noMatches'))}</small>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const list = root.querySelector<HTMLElement>('.ex-tsched')!;
  const { locale, today, levels } = list.dataset;
  const priorities: string[] = JSON.parse(levels!);
  const overdue = status.textContent;
  const now = new Date();
  const format = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const date = (offset: number) => offset === 0 ? today! :
    format.format(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12));
  const rows = Array.from(list.children, (row, i) => ({
    row: row as HTMLElement, check: row.querySelector('input')!, chip: row.querySelector('button')!,
    dates: row.querySelectorAll('bdi'), badge: row.querySelector('span.ex-badge') as HTMLElement,
    due: [-2, -1, 1, 3][i]!, priority: [0, 1, 0, 2][i]!,
  }));
  let filter = 0;
  function update() {
    let count = 0;
    for (const item of rows) {
      const late = item.due < 0 && !item.check.checked;
      if (late) count++;
      item.row.hidden = filter === 1 ? !late : filter === 2 && item.priority !== 0;
      item.badge.hidden = !late;
      item.dates[0]!.textContent = date(item.due - 2);
      item.dates[1]!.textContent = date(item.due);
      item.chip.textContent = priorities[item.priority]!;
      item.chip.setAttribute('aria-label', `${item.chip.title} · ${item.check.labels![0]!.textContent} · ${item.chip.textContent}`);
    }
    list.nextElementSibling!.toggleAttribute('hidden', rows.some(item => !item.row.hidden));
    status.textContent = `${overdue} · ${count.toLocaleString(locale)}`;
    action.disabled = count === 0;
  }
  const select = bindSwitcher(root, index => { filter = index; update(); });
  for (const item of rows) {
    item.check.onchange = update;
    item.chip.onclick = () => {
      item.priority = (item.priority + 1) % priorities.length;
      update();
    };
  }
  action.onclick = () => {
    for (const item of rows) if (item.due < 0 && !item.check.checked) item.due = 0;
    select(0);
  };
  update();
}
