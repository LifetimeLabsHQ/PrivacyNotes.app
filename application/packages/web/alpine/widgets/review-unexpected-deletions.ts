import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM12 8v5m0 3h.01');

export function render(t: Translate, locale: string) {
  const count = new Intl.NumberFormat(locale).format(18);
  const message = (text: string) => esc(text.replace('{{count}}', count));
  const review = t('alpineExamples.deletions.review');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.review-unexpected-deletions'), subtitle: t('settings:tabs.sync'),
    hint: t('settings:syncPanel.localOnlyNotes_other').replace('{{count}}', count),
    action: t('alpineExamples.deletions.keep'), actionIcon: icon('M5 12l5 5L20 7'),
    body: `<div class="ex-deletions ex-note" lang="${esc(locale)}"
      data-synced="${esc(t('settings:syncStatus.synced'))}"
      data-kept="${message(t('alpineExamples.deletions.kept'))}"
      data-deleted="${message(t('alpineExamples.deletions.deleted'))}">
      <span class="ex-badge" data-tone="warn">${esc(review)}</span>
      <b>${message(t('alpineExamples.deletions.warning'))}</b>
      <div class="ex-rows">
        ${['heroCard.tripTitle', 'alpine.sampleLake', 'alpine.weekend'].map(key =>
          `<div><bdi>${esc(t(key))}</bdi></div>`).join('')}
      </div>
      <button type="button" class="ex-btn-sm" data-allow>${esc(t('alpineExamples.deletions.allow'))}</button>
      <button type="button" class="ex-btn-sm" data-undo hidden>${esc(t('notes:editor.undo'))}</button>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-deletions')!;
  const allow = box.querySelector<HTMLButtonElement>('[data-allow]')!;
  const undo = box.querySelector<HTMLButtonElement>('[data-undo]')!;
  const badge = box.querySelector<HTMLElement>('.ex-badge')!;
  const review = badge.textContent, hint = status.textContent;

  function show(state: 'review' | 'kept' | 'deleted') {
    const pending = state === 'review';
    action.hidden = allow.hidden = box.querySelector('b')!.hidden = !pending;
    undo.hidden = pending;
    box.querySelector<HTMLElement>('.ex-rows')!.hidden = state === 'deleted';
    badge.dataset.tone = state === 'kept' ? 'ok' : pending ? 'warn' : '';
    badge.textContent = pending ? review : box.dataset.synced!;
    status.textContent = pending ? hint : box.dataset[state]!;
    (pending ? action : undo).focus();
  }

  action.addEventListener('click', () => show('kept'));
  allow.addEventListener('click', () => show('deleted'));
  undo.addEventListener('click', () => show('review'));
}
