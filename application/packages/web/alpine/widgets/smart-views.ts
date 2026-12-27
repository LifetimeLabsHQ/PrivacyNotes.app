import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h14v18l-7-5-7 5zM9 9l2 2 4-4');

export function render(t: Translate, locale: string) {
  const views = t('notes:smartViews.title'), travel = t('shell:folders.seedTravel');
  const open = t('shell:dashboard.w.tasks.name'), all = t('shell:tagsRail.allItems');
  const chip = (id: string, label: string) =>
    `<button type="button" data-ex-filter="${id}">${esc(label)}</button>`;
  return frame(t, {
    title: views, subtitle: t('notes:search.filters'), symbol,
    body: `<div class="ex-views" lang="${esc(locale)}">
      ${switcher(views, [`${travel} · ${open}`, `${travel} · ${all}`])}
      <div class="ex-chips" role="group" aria-label="${esc(t('notes:search.filters'))}">
        ${chip('open', open)}${chip('all', all)}
        ${chip('travel', travel)}${chip('work', t('shell:spaces.work'))}
        ${chip('tasks', t('shell:tagsRail.tasks'))}
      </div>
      <div class="ex-note ex-rows">
        <div data-tag="travel">${task(t('alpine.tickets'))}</div>
        <div data-tag="travel">${task(t('alpine.boots'))}</div>
        <div data-tag="travel">${task(t('alpine.maps'), true)}</div>
        <div data-tag="travel">${esc(t('alpine.weekend'))}</div>
        <div data-tag="work">${task(t('mdEditor.sampleTask2'))}</div>
        <div data-tag="work">${task(t('notes:canvas.preset.brainstormDraft'))}</div>
        <div data-tag="work">${esc(t('notes:templates.starter.meetingName'))}</div>
        <div class="ex-empty" hidden>${esc(t('shell:tasksList.noOpenTasks'))}</div>
      </div>
    </div>`,
    hint: t('shell:tagsRail.allItems'), action: t('shell:tagsRail.showAllItems'), actionIcon: icon('M3 6h18M6 12h12M9 18h6'),
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-views')!;
  const chips = box.querySelectorAll<HTMLButtonElement>('[data-ex-filter]');
  const views = box.querySelectorAll<HTMLButtonElement>('.ex-choices button');
  const rows = box.querySelectorAll<HTMLElement>('[data-tag]');
  const number = new Intl.NumberFormat(box.lang);
  const label = action.querySelector('span')!, showAll = label.textContent;
  let tag = 'travel', open = true, tasks = true;

  function update() {
    const active = [tag, open ? 'open' : 'all', tasks ? 'tasks' : ''];
    chips.forEach(chip => chip.setAttribute('aria-pressed', String(active.includes(chip.dataset.exFilter!))));
    views.forEach((view, i) => view.setAttribute('aria-pressed', String(tag === 'travel' && open === (i === 0) && tasks === open)));
    let count = 0;
    for (const row of rows) {
      const input = row.querySelector('input');
      row.hidden = row.dataset.tag !== tag || (tasks && !input) || (open && !!input?.checked);
      if (!row.hidden) count++;
    }
    box.querySelector<HTMLElement>('.ex-empty')!.hidden = count > 0;
    status.textContent = `${box.querySelector(`[data-ex-filter="${tag}"]`)!.textContent} · ${number.format(count)}`;
    label.textContent = open ? showAll : chips[0]!.textContent;
  }

  bindSwitcher(box, index => {
    tag = 'travel';
    open = tasks = index === 0;
    update();
  });
  chips.forEach(chip => chip.addEventListener('click', () => {
    switch (chip.dataset.exFilter) {
      case 'open': open = tasks = true; break;
      case 'all': open = false; break;
      case 'tasks': tasks = !tasks; if (!tasks) open = false; break;
      default: tag = chip.dataset.exFilter!;
    }
    update();
  }));
  action.addEventListener('click', () => {
    open = tasks = !open;
    update();
  });
  box.querySelectorAll('input').forEach(input => input.addEventListener('change', () => {
    const moveFocus = open && input === document.activeElement;
    update();
    if (moveFocus) (box.querySelector<HTMLInputElement>('[data-tag]:not([hidden]) input') ?? action).focus();
  }));
  update();
}
