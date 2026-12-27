import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 6l2 2 4-5M12 6h9M3 14l2 2 4-5M12 14h9M12 20h9');

export function render(t: Translate, locale: string) {
  const group = t('alpineExamples.cleanup.group');
  const completed = t('editor:completedTasks.title');
  const row = (label: string, checked = false) => `<div class="ex-list-row">${task(label, checked)}
    <button type="button" class="ex-btn-sm">${icon(swapPath)}</button></div>`;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.checklist-cleanup'), subtitle: t('alpineExamples.kanban.title'),
    hint: completed, action: group, actionIcon: symbol,
    body: `<div class="ex-cleanup" data-locale="${esc(locale)}" data-move="${esc(t('editor:kanban.moveTo'))}">
      <div class="ex-chips">
        <button type="button">${esc(group)}</button>
        <button type="button">${esc(t('shell:noteOptionsMenu.uncheckAllTasks'))}</button>
        <button type="button">${esc(t('alpineExamples.cleanup.clear'))}</button>
      </div>
      <section><b>${esc(t('alpineTour.board.trip'))}</b>
        ${row(t('heroApp.canvas.step1'), true)}${row(t('alpine.tickets'))}${row(t('heroApp.canvas.step2'))}
      </section>
      <section><b>${esc(t('heroApp.canvas.b3'))}</b>
        ${row(t('alpine.boots'), true)}${row(t('alpineTour.live.jacket'))}
      </section>
      <details hidden open><summary>${esc(completed)}</summary></details>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const list = root.querySelector<HTMLElement>('.ex-cleanup')!;
  const sections = list.querySelectorAll('section');
  const done = list.querySelector('details')!;
  const chips = list.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const group = chips[0]!, reuse = chips[1]!, clear = chips[2]!;
  const number = new Intl.NumberFormat(list.dataset.locale);
  const completed = status.textContent;
  let grouped = false;

  function refresh() {
    const total = items.length;
    const count = items.filter(item => item.check.checked).length;
    if (!count) grouped = false;
    done.hidden = !grouped;
    group.disabled = grouped || !count;
    reuse.disabled = clear.disabled = action.disabled = !count;
    action.querySelector('span')!.textContent = (grouped ? reuse : group).textContent;
    status.textContent = `${number.format(count)} / ${number.format(total)} · ${completed}`;
  }

  let items = Array.from(list.querySelectorAll<HTMLElement>('.ex-list-row'), row => {
    const check = row.querySelector('input')!;
    const move = row.querySelector('button')!;
    let home = sections[0]!.contains(row) ? 0 : 1;
    function place() {
      const target = grouped && check.checked ? done : sections[home]!;
      if (row.parentElement !== target) target.append(row);
      move.hidden = target === done;
      const destination = sections[1 - home]!.querySelector('b')!.textContent;
      move.title = `${list.dataset.move} · ${destination}`;
      move.setAttribute('aria-label', `${move.title} · ${row.querySelector('label')!.textContent}`);
    }
    move.onclick = () => {
      home = 1 - home;
      place();
      move.focus();
    };
    check.onchange = () => {
      if (grouped && check.checked) done.open = true;
      place();
      refresh();
      check.focus();
    };
    place();
    return { row, check, place };
  });

  group.onclick = () => {
    grouped = done.open = true;
    items.forEach(item => item.place());
    refresh();
    done.querySelector('summary')!.focus();
  };
  reuse.onclick = () => {
    for (const item of items) {
      item.check.checked = false;
      item.place();
    }
    refresh();
    items[0]?.check.focus();
  };
  clear.onclick = () => {
    for (const item of items) if (item.check.checked) item.row.remove();
    items = items.filter(item => !item.check.checked);
    refresh();
    (items[0]?.check ?? root.querySelector<HTMLButtonElement>('.ex-reset')!).focus();
  };
  action.onclick = () => (grouped ? reuse : group).click();
  refresh();
}
