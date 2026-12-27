import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 4v4q0 4 7 6v7M19 4v4q0 4-7 6m-4 3 4 4 4-4');

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.automatic-conflict-merging');
  const different = t('alpineExamples.merge.different');
  const same = t('alpineExamples.merge.same');
  const train = (time: string) => t('alpineTour.history.train').replace('{{time}}', time);
  const meet = (place: string) => t('alpineTour.history.meet').replace('{{place}}', place);
  const bakery = meet(t('alpineTour.history.bakery'));
  const station = meet(t('alpineTour.history.station'));
  const boots = t('alpine.boots');
  const jacket = t('alpineTour.live.jacket');
  const lines = (items: string[], edits: number[]) => items.map((item, i) =>
    edits.includes(i) ? `<ins>${esc(item)}</ins>` : `<span>${esc(item)}</span>`).join('');
  const choice = (label: string, place: string) =>
    `<button type="button" class="ex-note"><b>${esc(label)}</b>${lines([train('8:10'), place, boots], [1])}</button>`;
  return frame(t, {
    symbol, title, subtitle: t('alpineTour.history.title'), hint: t('settings:syncStatus.offline'),
    action: t('alpineExamples.merge.sync'), actionIcon: symbol,
    body: `${switcher(title, [different, same])}
      <div class="ex-merge" lang="${esc(locale)}" data-undo="${esc(t('notes:editor.undo'))}"
        data-conflict="${esc(t('settings:conflict.title'))}" data-synced="${esc(t('settings:syncStatus.synced'))}">
        <div class="ex-split">
          <div class="ex-note"><b>${esc(t('looks:icons.laptop'))}</b>${lines([train('8:30'), bakery, boots], [0])}</div>
          <div class="ex-note"><b>${esc(t('shell:contacts.groupPhone'))}</b>${lines([train('8:10'), bakery, jacket], [2])}</div>
        </div>
        <div class="ex-split" hidden>
          ${choice(t('alpineExamples.merge.laptop'), bakery)}
          ${choice(t('alpineExamples.merge.phone'), station)}
        </div>
        <div class="ex-note" tabindex="-1" hidden><b>${esc(t('alpineTour.history.title'))}</b>
          ${lines([train('8:30'), bakery, jacket], [0, 2])}
        </div>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-merge')!;
  const [versions, choices] = panel.querySelectorAll<HTMLElement>('.ex-split');
  const result = panel.querySelector<HTMLElement>(':scope > .ex-note')!;
  const merged = Array.from(result.children).slice(1);
  const label = action.querySelector('span')!;
  const sync = label.textContent;
  const offline = status.textContent;
  const different = root.querySelector('.ex-choices button')!.textContent;
  let overlap = false;

  const select = bindSwitcher(root, index => {
    overlap = index === 1;
    versions!.hidden = overlap;
    choices!.hidden = !overlap;
    result.hidden = true;
    status.textContent = overlap ? panel.dataset.conflict! : offline;
    label.textContent = overlap ? different : sync;
  });

  function finish(lines: Element[]) {
    result.replaceChildren(result.firstElementChild!, ...lines.map(line => line.cloneNode(true)));
    versions!.hidden = choices!.hidden = true;
    result.hidden = false;
    status.textContent = panel.dataset.synced!;
    label.textContent = panel.dataset.undo!;
  }

  for (const button of choices!.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      finish(Array.from(button.children).slice(1));
      result.focus({ preventScroll: true });
    });
  }
  action.addEventListener('click', () => {
    if (!result.hidden) select(overlap ? 1 : 0);
    else if (overlap) select(0);
    else finish(merged);
  });
}
