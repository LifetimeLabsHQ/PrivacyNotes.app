import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM9 4v16M15 4v16M5 8h2m4 4h2m4-4h2');

export function render(t: Translate, _locale: string) {
  const cards = [t('alpineExamples.kanban.snacks'), t('looks:icons.camera'), t('alpineExamples.kanban.tickets')];
  const columns = [t('editor:kanban.todo'), t('alpineExamples.kanban.doing'), t('editor:kanban.done')];
  return frame(t, {
    symbol, title: t('alpineFeatures.name.kanban-task-sync'), subtitle: t('alpineExamples.kanban.title'),
    body: `<b>${esc(t('shell:tagsRail.tasks'))}</b>
      ${cards.map((card, i) => task(card, i === 2)).join('')}
      <div class="ex-sync-board" data-moved="${esc(t('alpineExamples.kanban.moved'))}"
        data-on="${esc(t('settings:appearance.spellCheckOn'))}" data-off="${esc(t('settings:appearance.spellCheckOff'))}">
        ${columns.map((name, i) => `<div class="ex-note" role="group" aria-label="${esc(name)}">
          <b>${esc(name)}</b><button type="button" class="ex-btn-sm">${esc(cards[i]!)}</button>
        </div>`).join('')}
      </div>`,
    hint: t('alpineExamples.tip.kanban'), action: t('alpineExamples.kanban.sync'), actionIcon: icon(swapPath),
  });
}

export function mount({ root, status, action }: Controls) {
  const board = root.querySelector<HTMLElement>('.ex-sync-board')!;
  const columns = Array.from(board.children);
  const done = columns.at(-1)!;
  const boxes = root.querySelectorAll('input');
  const label = action.querySelector('span')!;
  const sync = label.textContent;
  const hint = status.textContent;
  let enabled = true;
  const align = Array.from(board.querySelectorAll('button'), (card, i) => {
    const box = boxes[i]!;
    let previous = columns[i] === done ? columns[0]! : columns[i]!;
    function move(to: Element) {
      if (to === card.parentElement) return;
      if (to !== done) previous = to;
      to.append(card);
      status.textContent = board.dataset.moved!.replace(/\{\{(card|column)\}\}/g,
        (_, key) => key === 'card' ? card.textContent : to.getAttribute('aria-label')!);
    }
    function followTask() {
      if (box.checked) move(done);
      else if (card.parentElement === done) move(previous);
    }
    box.addEventListener('change', () => {
      if (enabled) followTask();
    });
    card.addEventListener('click', () => {
      move(card.parentElement!.nextElementSibling ?? columns[0]!);
      if (enabled) box.checked = card.parentElement === done;
      card.focus({ preventScroll: true });
    });
    return followTask;
  });
  function update() {
    action.setAttribute('aria-pressed', String(enabled));
    label.textContent = `${sync} · ${enabled ? board.dataset.on : board.dataset.off}`;
    status.textContent = hint;
  }
  action.addEventListener('click', () => {
    enabled = !enabled;
    if (enabled) align.forEach(followTask => followTask());
    update();
  });
  update();
}
