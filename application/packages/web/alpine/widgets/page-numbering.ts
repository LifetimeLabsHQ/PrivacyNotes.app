import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M6 3h9l4 4v14H6zM15 3v4h4M10 17h4');

export function render(t: Translate, locale: string) {
  const positions = [
    ['start', t('settings:appearance.pageNumbersLeft')],
    ['center', t('settings:appearance.pageNumbersCenter')],
    ['end', t('settings:appearance.pageNumbersRight')],
  ] as const;
  const styles = [
    ['of', t('settings:appearance.pageNumbersStyleOf')],
    ['num', t('settings:appearance.pageNumbersStyleNumber')],
  ] as const;
  return frame(t, {
    symbol,
    title: t('settings:appearance.pageNumbersTitle'),
    subtitle: t('settings:appearance.pageNumbersPrint'),
    hint: `${positions[1][1]} · ${styles[0][1]}`,
    action: styles[1][1],
    actionIcon: icon(swapPath),
    body: `<div class="ex-pages" lang="${esc(locale)}">
      <div class="ex-chips" role="group" data-pos aria-label="${esc(t('settings:appearance.pageNumbersTitle'))}">
        ${positions.map(([val, label], i) => `<button type="button" data-val="${val}" aria-pressed="${i === 1}">${esc(label)}</button>`).join('')}
      </div>
      <div class="ex-chips" role="group" data-style aria-label="${esc(t('settings:appearance.pageNumbersStyle'))}">
        ${styles.map(([val, label], i) => `<button type="button" data-val="${val}" aria-pressed="${i === 0}">${esc(label)}</button>`).join('')}
      </div>
      <div class="ex-split ex-sheets" data-align="center">
        <div class="ex-note ex-sheet"><b>${esc(t('alpine.weekend'))}</b><p>${esc(t('alpine.sampleTrip'))}</p><footer dir="ltr"></footer></div>
        <div class="ex-note ex-sheet"><b>${esc(t('alpineExamples.kanban.title'))}</b><p>${esc(t('alpine.boots'))} · ${esc(t('alpine.maps'))}</p><footer dir="ltr"></footer></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-pages')!;
  const sheets = wrap.querySelector<HTMLElement>('.ex-sheets')!;
  const footers = Array.from(sheets.querySelectorAll('footer'));
  const posButtons = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-pos] button'));
  const styleButtons = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-style] button'));
  const actionLabel = action.querySelector('span')!;
  const fmt = new Intl.NumberFormat(wrap.lang);

  function update() {
    const pos = posButtons.find(b => b.getAttribute('aria-pressed') === 'true')!;
    const st = styleButtons.find(b => b.getAttribute('aria-pressed') === 'true')!;
    const isOf = st.dataset.val === 'of';
    sheets.dataset.align = pos.dataset.val!;
    footers.forEach((f, i) => {
      f.textContent = isOf ? `${fmt.format(i + 1)} / ${fmt.format(footers.length)}` : fmt.format(i + 1);
    });
    status.textContent = `${pos.textContent} · ${st.textContent}`;
    actionLabel.textContent = isOf ? styleButtons[1]!.textContent! : styleButtons[0]!.textContent!;
  }

  for (const group of [posButtons, styleButtons]) {
    group.forEach(btn => btn.addEventListener('click', () => {
      group.forEach(other => other.setAttribute('aria-pressed', String(other === btn)));
      update();
    }));
  }
  action.addEventListener('click', () => {
    const isOf = styleButtons[0]!.getAttribute('aria-pressed') === 'true';
    styleButtons[isOf ? 1 : 0]!.click();
  });
  update();
}
