import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 4h16v13H9l-5 4zM8 9h8M8 13h5');
const up = 'M6 15l6-6 6 6';
const down = 'M6 9l6 6 6-6';

export function render(t: Translate, locale: string) {
  const colors = [t('editor:color.names.blue'), t('editor:color.names.green'), t('alpineExamples.badges.amber'), t('editor:color.names.red')];
  const types = [t('editor:callout.types.note'), t('editor:callout.types.tip'), t('editor:callout.types.warning')];
  return frame(t, {
    symbol, title: t('alpineTour.board.trail'), subtitle: t('alpineFeatures.name.badges-and-callouts'),
    hint: types[0]!, action: t('editor:callout.collapse'), actionIcon: icon(up),
    body: `<div class="ex-note ex-annotations" lang="${esc(locale)}" data-expand="${esc(t('editor:callout.expand'))}"
      data-visible="${esc(t('shell:spaces.trackersVisible'))}" data-hidden="${esc(t('editor:formatBar.hidden'))}">
      <div><p><input class="ex-badge" dir="auto" maxlength="24" autocomplete="off" aria-label="${esc(t('editor:badge.text'))}"
        value="${esc(t('editor:callout.types.todo'))}"> ${esc(t('alpine.maps'))}</p>
        ${switcher(t('looks:color'), colors)}</div>
      <div>${switcher(t('editor:callout.label'), types)}
        <div class="ex-callout">
          <button type="button" class="ex-btn-sm" aria-expanded="true">${icon(down)}<span>${esc(types[0]!)}</span></button>
          <div><div>${esc(t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''))}</div></div>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-annotations')!;
  const badge = box.querySelector('input')!;
  const callout = box.querySelector<HTMLElement>('.ex-callout')!;
  const header = callout.querySelector('button')!;
  const body = callout.querySelector('div')!;
  const label = action.querySelector('span')!;
  const collapse = label.textContent;
  const tones = ['blue', 'ok', 'amber', 'warn'];
  function update() {
    status.textContent = header.textContent + ' · ' + (body.inert ? box.dataset.hidden : box.dataset.visible);
  }
  const typeButtons = callout.parentElement!.querySelectorAll('.ex-choices button');
  const color = bindSwitcher(box.firstElementChild as HTMLElement, i => {
    badge.dataset.tone = tones[i]!;
  });
  const type = bindSwitcher(callout.parentElement!, i => {
    callout.dataset.tone = tones[i]!;
    header.querySelector('span')!.textContent = typeButtons[i]!.textContent;
    update();
  });
  header.onclick = action.onclick = () => {
    body.inert = !body.inert;
    header.setAttribute('aria-expanded', String(!body.inert));
    label.textContent = body.inert ? box.dataset.expand! : collapse;
    action.querySelector('path')!.setAttribute('d', body.inert ? down : up);
    header.querySelector('path')!.setAttribute('d', body.inert ? up : down);
    update();
  };
  color(0);
  type(0);
}
