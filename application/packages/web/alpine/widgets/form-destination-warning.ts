import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM3 9h18M7 14h9m-3-3 3 3-3 3');

export function render(t: Translate, _locale: string) {
  const title = t('alpineFeatures.name.form-destination-warning');
  const allowed = t('alpineExamples.fdest.allowed');
  const scenarios = [
    ['bank.example', 'https://bank.example/login', 'looks:icons.vault', allowed],
    ['shop.example', 'https://auth-collect.invalid/post', 'editor:callout.types.warning', t('extension:fill.destinationTitle')],
    ['portal.example', 'http://portal.example/login', 'alpineExamples.fdest.http', t('extension:fill.insecureDestination')],
  ] as const;
  return frame(t, {
    symbol, title, subtitle: t('extension:fill.destinationTitle'),
    hint: allowed, action: t('common:actions.next'), actionIcon: icon(swapPath),
    body: switcher(title, [t('alpineExamples.fdest.same'), t('alpineExamples.fdest.cross'), 'HTTP']) +
      scenarios.map(([host, destination, badge, hint], i) => `
        <div class="ex-fdest ex-layout" data-hint="${esc(hint)}"${i ? ' hidden' : ''}>
          <div class="ex-note ex-layout">
            <bdi dir="ltr">https://${host}</bdi>
            <div class="ex-split">
              <label class="ex-layout-row"><span>${esc(t('auth:loginForm.modeUsername'))}</span>
                <span class="ex-text"><input readonly autocomplete="off" dir="ltr" value="${i ? '' : 'alex@example.com'}"></span></label>
              <label class="ex-layout-row"><span>${esc(t('auth:loginForm.passwordLabel'))}</span>
                <span class="ex-text"><input readonly autocomplete="off" value="${i ? '' : '••••••••'}"></span></label>
            </div>
          </div>
          <div class="ex-note ex-layout-row">
            <div><b class="ex-badge" data-tone="${i ? 'warn' : 'ok'}">${esc(t(badge))}</b></div>
            <span>${esc(t('alpineExamples.templates.destination'))}</span>
            <bdi dir="ltr">${destination}</bdi>
            ${i === 1 ? `<div class="ex-chips">
              <button type="button" data-block="${esc(t('alpineExamples.lookalike.blocked'))}">${esc(t('alpineExamples.lookalike.block'))}</button>
              <button type="button" data-review aria-expanded="false">${esc(t('editor:kanban.review'))}</button>
            </div>
            <div data-detail hidden>${esc(t('extension:fill.destinationBody').replace('{{username}}', 'alex@example.com'))}
              <bdi dir="ltr">auth-collect.invalid</bdi></div>` : ''}
          </div>
        </div>`).join(''),
  });
}

export function mount({ root, action, status }: Controls) {
  const panels = root.querySelectorAll<HTMLElement>('.ex-fdest');
  const block = root.querySelector<HTMLButtonElement>('[data-block]')!;
  const review = root.querySelector<HTMLButtonElement>('[data-review]')!;
  const detail = root.querySelector<HTMLElement>('[data-detail]')!;
  let current = 0;

  function showReview(open: boolean) {
    detail.hidden = !open;
    review.setAttribute('aria-expanded', String(open));
  }
  const select = bindSwitcher(root, index => {
    panels[current]!.hidden = true;
    current = index;
    panels[index]!.hidden = false;
    status.textContent = panels[index]!.dataset.hint!;
    block.disabled = review.disabled = false;
    showReview(false);
  });
  review.addEventListener('click', () => showReview(detail.hidden === true));
  block.addEventListener('click', () => {
    showReview(false);
    block.disabled = review.disabled = true;
    status.textContent = block.dataset.block!;
    action.focus();
  });
  action.addEventListener('click', () => select((current + 1) % panels.length));
}
