import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M9 9h11v12H9zM5 15H3V3h11v2M12 15l2 2 3-4');

export function render(t: Translate, locale: string) {
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const count = new Intl.NumberFormat(locale);
  const pairs = [
    [t('heroCard.tripTitle'), t('notes:templates.starter.packingName'), percent.format(.94)],
    [t('alpine.weekend'), t('alpineExamples.rollup.trip'), percent.format(.88)],
    [t('heroApp.bookmarks.bm5'), t('alpine.source'), t('alpineExamples.duplicates.url')],
  ] as const;
  const review = t('alpineExamples.duplicates.review');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.duplicate-finder'), subtitle: t('settings:plugins.smart.duplicates'),
    hint: review.replace('{{count}}', count.format(pairs.length)),
    action: t('alpineExamples.duplicates.resolve'), actionIcon: icon('M4 12l5 5L20 6'),
    body: `<div class="ex-layout ex-duplicates" lang="${esc(locale)}" data-review="${esc(review)}"
      data-one="${esc(t('alpineExamples.duplicates.one'))}" data-clean="${esc(t('alpineExamples.duplicates.clean'))}"
      data-reset="${esc(t('alpine.reset'))}">
      ${pairs.map(([first, second, badge], i) => `<div class="ex-note ex-layout-row" role="group" aria-label="${esc(first)}">
        <div><span class="ex-badge">${esc(badge)}</span> <b>${esc(first)}</b><br>${esc(second)}</div>
        ${i === 2 ? '<small dir="ltr">github.com/<wbr>LifetimeLabsHQ/<wbr>PrivacyNotes.app</small>' : ''}
        <div class="ex-chips">
          <button type="button">${esc(t('alpineExamples.duplicates.keep'))}</button>
          <button type="button" data-trash>${esc(t('alpineExamples.duplicates.trash'))}</button>
        </div>
      </div>`).join('')}
      <div class="ex-empty" hidden>${esc(t('settings:plugins.smart.noDuplicates'))}</div>
      <small>${esc(t('shell:noteOptionsMenu.trash'))} · <bdi>${count.format(0)}</bdi></small>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-duplicates')!;
  const count = new Intl.NumberFormat(panel.lang);
  const pending = Array.from(panel.querySelectorAll<HTMLElement>('.ex-note'));
  let trashed = 0;

  function resolve(card: HTMLElement, trash: boolean) {
    const moveFocus = card.contains(card.ownerDocument.activeElement);
    const index = pending.indexOf(card);
    pending.splice(index, 1);
    card.remove();
    if (trash) panel.querySelector('bdi')!.textContent = count.format(++trashed);
    const left = pending.length;
    status.textContent = left > 1 ? panel.dataset.review!.replace('{{count}}', count.format(left))
      : left ? panel.dataset.one! : panel.dataset.clean!;
    if (!left) {
      panel.querySelector<HTMLElement>('.ex-empty')!.hidden = false;
      action.querySelector('span')!.textContent = panel.dataset.reset!;
    }
    if (moveFocus) ((pending[index] ?? pending[0])?.querySelector('button') ?? action).focus();
  }

  for (const card of pending) {
    card.querySelector('button')!.addEventListener('click', () => resolve(card, false));
    card.querySelector('[data-trash]')!.addEventListener('click', () => resolve(card, true));
  }
  action.addEventListener('click', () => {
    if (pending.length) resolve(pending[0]!, true);
    else root.querySelector<HTMLButtonElement>('.ex-reset')!.click();
  });
}
