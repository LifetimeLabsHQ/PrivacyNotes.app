import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 6l2 2 4-5M3 16l2 2 4-5M12 6h9M12 16h9');

export function render(t: Translate, locale: string) {
  const trip = esc(t('alpineExamples.rollup.trip'));
  const tasks = esc(t('shell:tagsRail.tasks'));
  const checks = task(t('alpine.boots')) + task(t('alpine.maps'), true);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.tasks-across-notes'), subtitle: t('alpineExamples.rollup.hint'),
    body: `<div class="ex-split" data-locale="${esc(locale)}">
      <div role="group" aria-label="${tasks}">
        <b>${tasks}</b>${task(t('alpine.tickets'))}
        <div data-show="${esc(t('alpineExamples.rollup.show'))}">
          <span class="ex-badge">${icon('M5 3h10l4 4v14H5zM14 3v5h5')}${trip}</span>${checks}
        </div>
      </div>
      <div class="ex-note" role="group" aria-label="${trip}">
        <b>${trip}</b><div>${esc(t('alpineTour.live.meet'))}</div>${checks}
      </div>
    </div>`,
    hint: t('shell:tagsRail.tasks'), action: t('alpineExamples.rollup.hide'),
    actionIcon: icon('M3 6h18M6 12h12M9 18h6'),
  });
}

export function mount({ root, status, action }: Controls) {
  const split = root.querySelector<HTMLElement>('.ex-split')!;
  const group = split.querySelector<HTMLElement>('[data-show]')!;
  const note = split.querySelectorAll<HTMLInputElement>('.ex-note input');
  const list = split.firstElementChild!.querySelectorAll('input');
  const label = action.querySelector('span')!;
  const hide = label.textContent;
  const tasks = status.textContent;
  const number = new Intl.NumberFormat(split.dataset.locale);
  function update() {
    const visible = Array.from(list).filter(box => !group.hidden || !group.contains(box));
    status.textContent = `${tasks} · ${number.format(visible.filter(box => box.checked).length)} / ${number.format(visible.length)}`;
  }
  group.querySelectorAll('input').forEach((box, i) => {
    const source = note[i]!;
    box.addEventListener('change', () => { source.checked = box.checked; });
    source.addEventListener('change', () => { box.checked = source.checked; });
  });
  split.addEventListener('change', update);
  action.addEventListener('click', () => {
    group.hidden = !group.hidden;
    label.textContent = group.hidden ? group.dataset.show! : hide;
    update();
  });
  update();
}
