import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M11 3H4v18h7M9 12h12m-5-5 5 5-5 5');

export function render(t: Translate, locale: string) {
  return frame(t, {
    symbol, title: t('alpineFeatures.name.remote-sign-out'), subtitle: t('settings:devices.heading'),
    body: `<div class="ex-rsign ex-split" lang="${esc(locale)}">
      <div class="ex-note"><b>${esc(t('alpineExamples.remote.laptop'))}</b>
        <span class="ex-badge" data-tone="ok">${esc(t('settings:syncStatus.synced'))}</span>
      </div>
      <div class="ex-note" data-offline="${esc(t('alpineExamples.remote.offline'))}"
        data-cleared="${esc(t('alpineExamples.remote.cleared'))}">
        <b>${esc(t('alpineExamples.remote.phone'))}</b>
        <span class="ex-badge" data-pending="${esc(t('alpineExamples.remote.pending'))}"
          data-out="${esc(t('alpineExamples.pin.signedOut'))}">${esc(t('settings:syncStatus.offline'))}</span>
        <button type="button" class="ex-btn-sm">${esc(t('alpineExamples.remote.remove'))}</button>
      </div>
    </div>`,
    hint: t('settings:revoke.bodyOther'), action: t('alpineExamples.remote.simulate'),
    actionIcon: icon('M3 11a9 9 0 0 1 16-5l2 2m0-5v5h-5M21 13a9 9 0 0 1-16 5l-2-2m0 5v-5h5'),
  });
}

export function mount({ root, status, action }: Controls) {
  const phone = root.querySelector<HTMLElement>('.ex-rsign [data-offline]')!;
  const badge = phone.querySelector<HTMLElement>('.ex-badge')!;
  const remove = phone.querySelector('button')!;
  action.hidden = true;
  remove.addEventListener('click', () => {
    remove.hidden = true;
    badge.textContent = badge.dataset.pending!;
    badge.dataset.tone = 'warn';
    status.textContent = phone.dataset.offline!;
    action.hidden = false;
    action.focus();
  });
  action.addEventListener('click', () => {
    if (action.hidden) return;
    badge.textContent = badge.dataset.out!;
    badge.dataset.tone = 'ok';
    status.textContent = phone.dataset.cleared!;
    action.hidden = true;
    root.querySelector<HTMLButtonElement>('.ex-reset')!.focus();
  });
}
