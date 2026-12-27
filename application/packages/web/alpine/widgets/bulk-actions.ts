import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 6l2 2 4-5M12 6h9M3 16l2 2 4-5M12 16h9');
const star = icon('M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z');

export function render(t: Translate, locale: string) {
  const travel = t('shell:folders.seedTravel'), favorite = t('shell:tagsRail.markAsFavorite');
  const tag = `<bdi>#${esc(t('alpineExamples.bulk.urgent'))}</bdi>`;
  const select = t('notes:selection.selectAll'), clear = t('notes:selection.deselectAll');
  const row = (key: string, trip: boolean, checked = false) =>
    `<label class="ex-task"${trip ? ' data-travel' : ''}>
      <input type="checkbox"${checked ? ' checked' : ''}>
      <bdi>${esc(t(key))}</bdi>
      ${trip ? `<span class="ex-badge">${esc(travel)}</span>` : ''}
      <span data-star hidden role="img" aria-label="${esc(favorite)}">${star}</span>
      <span data-tag hidden class="ex-badge">${tag}</span>
      <span data-outside hidden class="ex-badge" data-tone="warn">${esc(t('editor:formatBar.hidden'))}</span>
    </label>`;
  return frame(t, {
    title: t('alpineFeatures.name.bulk-actions'), subtitle: t('shell:tagsRail.notes'), symbol,
    body: `<div class="ex-bulk" lang="${esc(locale)}" data-count="${esc(t('notes:selection.countOf'))}">
      ${switcher(t('notes:search.filters'), [t('shell:tagsRail.allItems'), travel])}
      <div class="ex-chips" data-tools>
        <button type="button" data-select>${esc(select)}</button>
        <button type="button" data-clear>${esc(clear)}</button>
        <button type="button" data-add>+ ${tag}</button>
        <button type="button" data-favorite>${star}${esc(favorite)}</button>
        <button type="button" data-trash>${esc(t('shell:pillars.trash'))}</button>
      </div>
      <b data-review hidden>${esc(t('editor:kanban.review'))} · <span></span></b>
      <div class="ex-note ex-rows">
        ${row('heroCard.tripTitle', true, true)}
        ${row('notes:templates.starter.meetingName', false, true)}
        ${row('alpine.sampleLake', true)}
        ${row('mdEditor.sampleTitle', false)}
        ${row('alpine.weekend', true)}
        <div class="ex-empty" hidden>${esc(t('notes:empty.noMatches'))}</div>
      </div>
      <div class="ex-chips" data-confirm hidden>
        <button type="button" data-cancel>${esc(t('common:actions.cancel'))}</button>
        <button type="button" data-move>${esc(t('notes:bulkTrash.confirm'))}</button>
      </div>
      <div class="ex-chips" data-restore hidden><button type="button" data-undo>${esc(t('notes:editor.undo'))}</button></div>
    </div>`,
    hint: t('shell:tagsRail.notes'), action: select, actionIcon: symbol,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-bulk')!;
  const button = (name: string) => box.querySelector<HTMLButtonElement>(`[data-${name}]`)!;
  const rows = Array.from(box.querySelectorAll('label'), label => ({
    label, input: label.querySelector('input')!, trashed: false,
  }));
  const select = button('select'), clear = button('clear'), trash = button('trash'), undo = button('undo');
  const review = box.querySelector<HTMLElement>('[data-review]')!;
  const reviewCount = review.querySelector('span')!;
  const number = new Intl.NumberFormat(box.lang);
  let travel = false, reviewing = false, anchor = -1;
  let lastBatch: typeof rows = [];
  const checked = () => rows.filter(row => row.input.checked);

  function update() {
    const selected = checked();
    const count = box.dataset.count!.replace('{{selected}}', number.format(selected.length))
      .replace('{{total}}', number.format(rows.filter(row => !row.trashed).length));
    status.textContent = reviewCount.textContent = count;
    review.hidden = box.querySelector<HTMLElement>('[data-confirm]')!.hidden = !reviewing;
    box.querySelector<HTMLElement>('[data-tools]')!.hidden = reviewing;
    box.querySelector<HTMLElement>('.ex-choices')!.hidden = reviewing;
    box.querySelector<HTMLElement>('[data-restore]')!.hidden = reviewing || !lastBatch.length;
    for (const { label, input, trashed } of rows) {
      const outside = travel && !label.hasAttribute('data-travel');
      label.hidden = trashed || (reviewing ? !input.checked : outside);
      input.disabled = reviewing;
      label.querySelector<HTMLElement>('[data-outside]')!.hidden = !reviewing || !input.checked || !outside;
    }
    const visible = rows.filter(row => !row.label.hidden);
    box.querySelector<HTMLElement>('.ex-empty')!.hidden = visible.length > 0;
    select.disabled = visible.every(row => row.input.checked);
    clear.disabled = trash.disabled = button('add').disabled = button('favorite').disabled = !selected.length;
    action.hidden = reviewing || (!visible.length && !selected.length);
    action.querySelector('span')!.textContent = (select.disabled ? clear : select).textContent;
  }

  bindSwitcher(box, index => {
    travel = index === 1;
    anchor = -1;
    update();
  });
  rows.forEach(({ input }, index) => input.addEventListener('click', event => {
    if (event.shiftKey && anchor >= 0) {
      for (const row of rows.slice(Math.min(anchor, index), Math.max(anchor, index) + 1)) {
        if (!row.label.hidden) row.input.checked = input.checked;
      }
    }
    anchor = index;
    update();
  }));
  for (const control of [select, clear]) {
    control.addEventListener('click', () => {
      for (const { label, input } of rows) {
        if (control === clear || !label.hidden) input.checked = control === select;
      }
      anchor = -1;
      update();
    });
  }
  action.addEventListener('click', () => (select.disabled ? clear : select).click());
  function apply(control: HTMLButtonElement, badge: string) {
    for (const { label } of checked()) label.querySelector<HTMLElement>(badge)!.hidden = false;
    status.textContent = `${control.textContent} · ${reviewCount.textContent}`;
  }
  button('add').addEventListener('click', () => apply(button('add'), '[data-tag]'));
  button('favorite').addEventListener('click', () => apply(button('favorite'), '[data-star]'));

  function setReview(open: boolean) {
    reviewing = open;
    update();
    (open ? button('cancel') : trash.disabled ? undo : trash).focus();
  }
  trash.addEventListener('click', () => setReview(true));
  button('cancel').addEventListener('click', () => setReview(false));
  button('move').addEventListener('click', () => {
    lastBatch = checked();
    for (const row of lastBatch) {
      row.trashed = true;
      row.input.checked = false;
    }
    anchor = -1;
    setReview(false);
  });
  undo.addEventListener('click', () => {
    for (const row of lastBatch) {
      row.trashed = false;
      row.input.checked = true;
    }
    lastBatch = [];
    anchor = -1;
    update();
    clear.focus();
  });
  update();
}
