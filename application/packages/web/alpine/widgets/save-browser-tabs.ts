import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM3 9h18M10 4v5M15 9v8l-3-2-3 2V9');

export function render(t: Translate, locale: string) {
  const tabs = [
    ['sbb.ch', 'shell:tagsRail.pinned'],
    ['oeschinensee.ch', 'shell:contextMenu.duplicate'],
    ['schweizmobil.ch'], ['meteoswiss.admin.ch'], ['kandersteg.ch'],
  ] as const;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.save-browser-tabs'), subtitle: t('extension:saveTabs.pinnedUnchecked'),
    hint: t('extension:saveTabs.closeTabsHelp'), action: t('extension:saveTabs.title'),
    actionIcon: icon('M6 3h12v18l-6-4-6 4z'),
    body: `<div class="ex-btabs" lang="${esc(locale)}" data-saved="${esc(t('extension:vault.bookmarked'))}"
      data-skipped="${esc(t('trackers:medication.skipped'))}" data-closed="${esc(t('alpineExamples.browserTabs.closed'))}">
      <div class="ex-note ex-rows">${tabs.map(([host, badge], i) =>
        `<label class="ex-task"><input type="checkbox"${i === 0 ? ' data-pinned' : ' checked'}${i === 1 ? ' data-duplicate' : ''}>
          <bdi>${host}</bdi>${badge ? `<small class="ex-badge">${esc(t(badge))}</small>` : ''}
          <small>${esc(t('shell:contacts.open'))}</small></label>`).join('')}</div>
      <label class="ex-task"><input type="checkbox" data-skip checked>${esc(t('alpineExamples.browserTabs.skip'))}</label>
      <label class="ex-task"><input type="checkbox" data-close checked>${esc(t('alpineExamples.browserTabs.close'))}</label>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-btabs')!;
  const tabs = Array.from(wrap.querySelectorAll<HTMLInputElement>('.ex-rows input'));
  const skip = wrap.querySelector<HTMLInputElement>('[data-skip]')!;
  const close = wrap.querySelector<HTMLInputElement>('[data-close]')!;
  const number = new Intl.NumberFormat(wrap.lang);
  function update() {
    action.disabled = !tabs.some(tab => tab.checked);
    if (action.disabled) action.setAttribute('aria-disabled', 'true');
    else action.removeAttribute('aria-disabled');
  }
  wrap.onchange = update;
  action.onclick = () => {
    let count = 0;
    for (const tab of tabs) {
      tab.disabled = true;
      if (!tab.checked) continue;
      const result = tab.parentElement!.querySelector('small:last-child')!;
      const skipped = skip.checked && tab.hasAttribute('data-duplicate');
      const closed = !skipped && close.checked && !tab.hasAttribute('data-pinned');
      result.textContent = `${skipped ? wrap.dataset.skipped : wrap.dataset.saved} · ${closed ? wrap.dataset.closed : result.textContent}`;
      if (!skipped) count++;
    }
    status.textContent = `${wrap.dataset.saved} · ${number.format(count)}`;
    skip.disabled = close.disabled = action.disabled = true;
    action.setAttribute('aria-disabled', 'true');
  };
}
