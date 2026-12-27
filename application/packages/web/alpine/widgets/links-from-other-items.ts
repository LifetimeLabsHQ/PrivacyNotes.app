import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-5z');

export function render(t: Translate, locale: string) {
  const notes = [
    [t('alpineExamples.rollup.trip'), t('alpine.tickets'), 'https://rail.example/schedule'],
    [t('alpineTour.board.trail'), t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''), 'https://maps.example/north-shore'],
    [t('alpineTour.board.cabin'), t('alpineExamples.memories.recipe'), 'https://recipes.example/carrot-soup'],
  ] as const;
  const save = t('shell:bookmarks.saveAsBookmark');
  const saved = t('shell:checkIn.saved');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.links-from-other-items'), subtitle: t('shell:tagsRail.bookmarks'),
    hint: saved, action: save, actionIcon: symbol,
    body: `<div class="ex-murls ex-layout" lang="${esc(locale)}">
      ${notes.map(([title, snippet, url]) => `<div class="ex-note ex-layout-row" role="group" aria-label="${esc(title)}">
        <b dir="ltr">${url}</b>
        <div class="ex-chips">
          <button type="button" data-source aria-expanded="false">${esc(t('shell:tasksList.openSourceNote'))} · ${esc(title)}</button>
          <button type="button" data-save>${esc(save)}</button>
          <span class="ex-badge" hidden>${esc(saved)}</span>
        </div>
        <div data-preview hidden><b>${esc(title)}</b><br>${esc(snippet)} <mark dir="ltr">${url}</mark></div>
      </div>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-murls')!;
  const rows = panel.querySelectorAll<HTMLElement>('.ex-note');
  const count = new Intl.NumberFormat(panel.lang);
  const saved = status.textContent;
  let total = 0;
  function update() {
    status.textContent = `${saved} · ${count.format(total)} / ${count.format(rows.length)}`;
    if (total === rows.length) {
      action.disabled = true;
      action.setAttribute('aria-disabled', 'true');
      action.querySelector('span')!.textContent = saved;
    }
  }
  rows.forEach(row => {
    const source = row.querySelector<HTMLButtonElement>('[data-source]')!;
    const save = row.querySelector<HTMLButtonElement>('[data-save]')!;
    source.onclick = () => {
      const preview = row.querySelector<HTMLElement>('[data-preview]')!;
      preview.hidden = !preview.hidden;
      source.setAttribute('aria-expanded', String(!preview.hidden));
    };
    save.onclick = () => {
      if (save === root.ownerDocument.activeElement) source.focus();
      save.remove();
      row.querySelector<HTMLElement>('.ex-badge')!.hidden = false;
      total++;
      update();
    };
  });
  action.onclick = () => panel.querySelector<HTMLButtonElement>('[data-save]')?.click();
  update();
}
