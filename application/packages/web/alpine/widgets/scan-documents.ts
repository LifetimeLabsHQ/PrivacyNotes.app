import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 8V4h5m8 0h5v4M3 16v4h5m8 0h5v-4M2 12h20');

export function render(t: Translate, locale: string) {
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'CHF' });
  const lines = [
    [t('alpineExamples.markdown.tickets'), 36],
    [t('looks:icons.coffee'), 4],
    [t('alpineExamples.kanban.snacks'), 8],
  ] as const;
  const row = (name: string, price: number) =>
    `<tr><th scope="row">${esc(name)}</th><td><bdi>${esc(money.format(price))}</bdi></td></tr>`;
  return frame(t, {
    title: t('looks:icons.receipt'), subtitle: t('alpineFeatures.name.scan-documents'), symbol,
    body: `<div class="ex-scan" lang="${esc(locale)}">
      <div class="ex-note">
        <b>${icon(trainPath)} ${esc(t('alpineExamples.pdf.title'))}</b>
        <div>${esc(t('alpineExamples.pdf.route'))}</div>
        <table class="ex-costs">
          <tbody>${lines.map(([name, price]) => row(name, price)).join('')}</tbody>
          <tfoot>${row(t('alpineExamples.scan.total'), lines.reduce((sum, [, price]) => sum + price, 0))}</tfoot>
        </table>
      </div>
      <div class="ex-chips">${['straighten', 'lighting'].map(key =>
        `<button type="button" aria-pressed="false">${esc(t('alpineExamples.scan.' + key))}</button>`).join('')}</div>
    </div>`,
    hint: t('settings:appearance.custom.logoOriginal'), action: t('alpineExamples.scan.enhance'),
    actionIcon: icon('M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z'),
  });
}

export function mount({ root, action, status }: Controls) {
  const paper = root.querySelector<HTMLElement>('.ex-scan .ex-note')!;
  const chips = Array.from(root.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const label = action.querySelector('span')!;
  const original = status.textContent, enhance = label.textContent;
  let both = false;
  function update() {
    const active = chips.filter(chip => chip.getAttribute('aria-pressed') === 'true');
    both = active.length === chips.length;
    paper.style.transform = active.includes(chips[0]!) ? 'rotate(0)' : 'rotate(-4deg)';
    paper.style.filter = active.includes(chips[1]!) ? 'contrast(1.18)' : 'brightness(.92) contrast(.78) sepia(.18)';
    status.textContent = active.map(chip => chip.textContent).join(' · ') || original;
    label.textContent = both ? original : enhance;
  }
  chips.forEach(chip => chip.addEventListener('click', () => {
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    update();
  }));
  action.addEventListener('click', () => {
    chips.forEach(chip => chip.setAttribute('aria-pressed', String(!both)));
    update();
  });
  update();
}
