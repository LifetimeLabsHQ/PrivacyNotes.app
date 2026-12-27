import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 3 2 21h20zM12 9v5m0 3v.2');

export function render(t: Translate, _locale: string) {
  const pairs = [
    ['a', 'rn', 'm', 'azon.example'],
    ['paypa', '1', 'l', '.example'],
  ] as const;
  const title = t('extension:fill.lookalikeTitle');
  return frame(t, {
    symbol, title, subtitle: t('extension:logins.fill'),
    hint: t('alpineExamples.lookalike.blocked'), action: t('common:actions.next'), actionIcon: icon(swapPath),
    body: switcher(title, pairs.map(([start, , safe, end]) => start + safe + end)) +
      pairs.map(([start, fake, safe, end], i) => {
        const host = start + fake + end;
        const prompt = (key: string) => esc(t(key).replace('{{host}}', `\u2066${host}\u2069`));
        return `<div class="ex-lookalike ex-layout"${i ? ' hidden' : ''}>
          <div class="ex-note ex-layout">
            <div class="ex-layout-row"><span>${esc(t('alpineExamples.lookalike.current'))}</span>
              <bdi dir="ltr">${start}<mark class="ex-badge" data-tone="warn">${fake}</mark>${end}</bdi></div>
            <div class="ex-layout-row"><span>${esc(t('alpineExamples.lookalike.saved'))}</span>
              <bdi dir="ltr">${start}<mark class="ex-badge" data-tone="ok">${safe}</mark>${end}</bdi></div>
          </div>
          <button type="button" class="ex-btn-sm" data-block aria-pressed="false">${esc(t('alpineExamples.lookalike.block'))}</button>
          <button type="button" class="ex-btn-sm" data-review="${prompt('extension:fill.trustSite')}"
            data-confirm="${prompt('extension:fill.trustConfirm')}" data-approved="${esc(t('alpineExamples.lookalike.approved'))}">
            ${prompt('extension:fill.trustSite')}</button>
        </div>`;
      }).join(''),
  });
}

export function mount({ root, status, action }: Controls) {
  const panels = root.querySelectorAll<HTMLElement>('.ex-lookalike');
  const blocked = status.textContent;
  let current = 0;
  const resets = Array.from(panels, panel => {
    const block = panel.querySelector<HTMLButtonElement>('[data-block]')!;
    const approve = panel.querySelector<HTMLButtonElement>('[data-review]')!;
    const { review, confirm, approved } = approve.dataset;
    let reviewed = false;
    function reset() {
      reviewed = false;
      block.setAttribute('aria-pressed', 'false');
      approve.disabled = false;
      approve.textContent = review!;
      status.textContent = blocked;
    }
    block.addEventListener('click', () => {
      reset();
      block.setAttribute('aria-pressed', 'true');
    });
    approve.addEventListener('click', event => {
      if (event.detail > 1) return;
      if (!reviewed) {
        reviewed = true;
        block.setAttribute('aria-pressed', 'false');
        approve.textContent = confirm!;
        status.textContent = confirm!;
        return;
      }
      status.textContent = approved!;
      approve.textContent = approved!;
      approve.disabled = true;
      block.focus();
    });
    return reset;
  });
  const select = bindSwitcher(root, index => {
    panels[current]!.hidden = true;
    current = index;
    resets[current]!();
    panels[current]!.hidden = false;
  });
  action.addEventListener('click', () => select((current + 1) % panels.length));
}
