import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M6 3h9l4 4v14H6zM15 3v4h4M9 13h6M9 17h4');

export function render(t: Translate, locale: string) {
  const dateStr = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(2026, 9, 14));
  const opts = [
    ['date', t('notes:templates.token.date'), dateStr],
    ['folder', t('shell:browseToggle.folders'), t('shell:folders.seedTravel')],
    ['tags', t('shell:tagsRail.tags'), `${t('alpine.swissTag')}  ${t('heroApp.notes.tag2')}`],
  ] as const;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.export-details'),
    subtitle: t('settings:appearance.copyFormatMarkdown'),
    hint: '3 / 3',
    action: t('notes:editor.hide'),
    actionIcon: icon('M3 3l18 18M10 5q7-2 12 7l-2 3'),
    body: `<div class="ex-expdet" lang="${esc(locale)}" data-show="${esc(t('notes:editor.show'))}" data-hide="${esc(t('notes:editor.hide'))}">
      <div class="ex-chips" role="group" aria-label="${esc(t('alpineFeatures.name.export-details'))}">
        ${opts.map(([key, label]) => `<button type="button" data-meta="${key}" aria-pressed="true">${esc(label)}</button>`).join('')}
      </div>
      <div class="ex-note ex-exp-doc">
        <b>${esc(t('alpine.weekend'))}</b>
        <div class="ex-exp-meta">
          ${opts.map(([key, , val]) => `<span class="ex-badge" data-for="${key}">${esc(val)}</span>`).join('')}
        </div>
        <p>${esc(t('alpine.sampleTrip'))}</p>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-expdet')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-meta]'));
  const badges = Array.from(wrap.querySelectorAll<HTMLElement>('[data-for]'));
  const metaRow = wrap.querySelector<HTMLElement>('.ex-exp-meta')!;
  const actionLabel = action.querySelector('span')!;
  const fmt = new Intl.NumberFormat(wrap.lang);

  function update() {
    let shown = 0;
    chips.forEach((chip, i) => {
      const on = chip.getAttribute('aria-pressed') === 'true';
      badges[i]!.hidden = !on;
      if (on) shown++;
    });
    metaRow.hidden = shown === 0;
    status.textContent = `${fmt.format(shown)} / ${fmt.format(chips.length)}`;
    actionLabel.textContent = shown > 0 ? wrap.dataset.hide! : wrap.dataset.show!;
  }

  chips.forEach(chip => chip.addEventListener('click', () => {
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    update();
  }));
  action.addEventListener('click', () => {
    const anyOn = chips.some(c => c.getAttribute('aria-pressed') === 'true');
    chips.forEach(c => c.setAttribute('aria-pressed', String(!anyOn)));
    update();
  });
  update();
}
