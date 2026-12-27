import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h14v18H5zM8 9l2 2 5-5M9 16h6');

export function render(t: Translate, locale: string) {
  const inbox = t('shell:standalone.inbox');
  const trip = t('alpineExamples.rollup.trip');
  const add = esc(t('shell:standalone.add'));
  const step = t('shell:standalone.newStep');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.standalone-tasks'), subtitle: t('shell:standalone.detail'),
    hint: t('editor:callout.types.steps'), action: step, actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-stasks" lang="${esc(locale)}">
      <form class="ex-text">
        <input dir="auto" autocomplete="off" maxlength="120" aria-label="${add}" placeholder="${add} · ${esc(inbox)}">
        <button class="ex-btn-sm" type="submit">${esc(t('common:actions.add'))}</button>
      </form>
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:tagsRail.tasks'))}">
        <button type="button">${esc(t('heroApp.canvas.step3'))}</button>
        <button type="button">${esc(t('alpine.tickets'))}</button>
      </div>
      <div class="ex-note">
        <b>${esc(t('editor:kanban.moveTo'))}</b>
        ${switcher(t('editor:kanban.moveTo'), [inbox, trip])}
        <div class="ex-rows">${task(t('alpine.boots'), true)}${task(t('alpineTour.live.jacket'))}</div>
        <label class="ex-text"><input dir="auto" autocomplete="off" maxlength="120" aria-label="${esc(step)}" placeholder="${esc(step)}"></label>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-stasks')!;
  const form = box.querySelector('form')!;
  const title = form.querySelector('input')!;
  const chips = box.querySelector<HTMLElement>('.ex-chips')!;
  const lists = box.querySelectorAll('.ex-choices button');
  const rows = box.querySelector<HTMLElement>('.ex-rows')!;
  const step = box.querySelector<HTMLInputElement>('.ex-note .ex-text input')!;
  const number = new Intl.NumberFormat(box.lang);
  const names = Array.from(lists, button => button.textContent);
  const steps = status.textContent;
  const items = Array.from(chips.querySelectorAll('button'), (button, index) => ({
    button, index, checks: index ? [] : Array.from(rows.children), draft: '',
  }));
  let current = items[0]!;

  function update() {
    for (const [i, button] of lists.entries()) {
      button.textContent = `${names[i]} · ${number.format(items.filter(item => item.index === i).length)}`;
    }
    status.textContent = `${names[current.index]} · ${steps} ${number.format(rows.querySelectorAll(':checked').length)} / ${number.format(current.checks.length)}`;
    action.disabled = !step.value.trim();
  }

  function select(item: typeof current) {
    current.draft = step.value;
    current = item;
    for (const other of items) other.button.setAttribute('aria-pressed', String(item === other));
    rows.replaceChildren(...item.checks);
    step.value = item.draft;
    move(item.index);
  }

  for (const item of items) item.button.addEventListener('click', () => select(item));
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!title.value.trim()) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.dir = 'auto';
    button.textContent = title.value.trim();
    const item = { button, index: 0, checks: [], draft: '' };
    items.push(item);
    chips.prepend(button);
    button.addEventListener('click', () => select(item));
    title.value = '';
    select(item);
    step.focus();
  });
  const move = bindSwitcher(box, index => {
    current.index = index;
    update();
  });
  rows.addEventListener('change', update);
  step.addEventListener('input', update);
  step.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) action.click();
  });
  action.addEventListener('click', () => {
    rows.insertAdjacentHTML('beforeend', task(step.value.trim()));
    current.checks.push(rows.lastElementChild!);
    step.value = '';
    step.focus();
    update();
  });
  select(current);
}
