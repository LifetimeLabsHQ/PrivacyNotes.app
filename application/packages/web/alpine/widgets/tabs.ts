import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const pinPath = 'M7 3h10l-2 7 4 4v1H5v-1l4-4zM12 15v6';
export const symbol = icon('M3 6h6l2 2h10v11H3zM3 10h18');

export function render(t: Translate, locale: string) {
  const initial = [
    { title: t('alpine.weekend'), body: t('alpine.sampleTrip'), pinned: true },
    { title: t('alpineExamples.ninja.name'), body: t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''), pinned: false },
    { title: t('alpineExamples.kanban.title'), body: `${t('alpine.tickets')} · ${t('alpine.boots')}`, pinned: false },
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.tabs'),
    subtitle: t('shell:tagsRail.pinned'),
    hint: `3`,
    action: t('notes:newMenu.note'),
    actionIcon: icon('M12 5v14M5 12h14'),
    body: `<div class="ex-tabs" lang="${esc(locale)}"
      data-initial="${esc(JSON.stringify(initial))}"
      data-new="${esc(t('notes:newMenu.note'))}"
      data-pin="${esc(t('shell:tagsRail.pinned'))}">
      <div class="ex-tabbar" role="tablist" aria-label="${esc(t('alpineFeatures.name.tabs'))}"></div>
      <div class="ex-note ex-tab-panel">
        <div class="ex-ro-head">
          <b class="ex-tab-title"></b>
          <div class="ex-pf-btns">
            <button type="button" data-pin-btn aria-label="${esc(t('shell:tagsRail.pinned'))}">${icon(pinPath)}</button>
            <button type="button" data-close-btn aria-label="${esc(t('common:actions.close'))}">${icon('M6 6l12 12M18 6 6 18')}</button>
          </div>
        </div>
        <p class="ex-tab-body"></p>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-tabs')!;
  const bar = wrap.querySelector<HTMLElement>('.ex-tabbar')!;
  const titleEl = wrap.querySelector<HTMLElement>('.ex-tab-title')!;
  const bodyEl = wrap.querySelector<HTMLElement>('.ex-tab-body')!;
  const pinBtn = wrap.querySelector<HTMLButtonElement>('[data-pin-btn]')!;
  const closeBtn = wrap.querySelector<HTMLButtonElement>('[data-close-btn]')!;
  const fmt = new Intl.NumberFormat(wrap.lang);
  const tabs: { title: string; body: string; pinned: boolean }[] = JSON.parse(wrap.dataset.initial!);
  let active = 0;
  let seq = 1;

  function draw() {
    tabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    if (active >= tabs.length) active = tabs.length - 1;
    bar.replaceChildren(...tabs.map((tab, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.setAttribute('aria-selected', String(i === active));
      btn.textContent = (tab.pinned ? '• ' : '') + tab.title;
      btn.addEventListener('click', () => { active = i; draw(); });
      return btn;
    }));
    const cur = tabs[active]!;
    titleEl.textContent = cur.title;
    bodyEl.textContent = cur.body;
    pinBtn.setAttribute('aria-pressed', String(cur.pinned));
    closeBtn.disabled = cur.pinned || tabs.length <= 1;
    action.disabled = tabs.length >= 6;
    const pinnedCount = tabs.filter(t => t.pinned).length;
    status.textContent = `${fmt.format(tabs.length)} · ${wrap.dataset.pin} ${fmt.format(pinnedCount)}`;
  }

  pinBtn.addEventListener('click', () => {
    const cur = tabs[active]!;
    cur.pinned = !cur.pinned;
    const ref = cur;
    tabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    active = tabs.indexOf(ref);
    draw();
  });
  closeBtn.addEventListener('click', () => {
    if (tabs[active]!.pinned || tabs.length <= 1) return;
    tabs.splice(active, 1);
    active = Math.max(0, active - 1);
    draw();
  });
  action.addEventListener('click', () => {
    if (tabs.length >= 6) return;
    tabs.push({ title: `${wrap.dataset.new} ${fmt.format(seq++)}`, body: '', pinned: false });
    active = tabs.length - 1;
    draw();
  });
  draw();
}
