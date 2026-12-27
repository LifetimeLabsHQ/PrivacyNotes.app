import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const SYNC_PATH = 'M3 11a9 9 0 0 1 16-5l2 2m0-5v5h-5M21 13a9 9 0 0 1-16 5l-2-2m0 5v-5h5';
export const symbol = icon('M12 4v12m-4-4 4 4 4-4M5 19h14');

const NOTES: readonly [string, string][] = [
  ['alpine.weekend', 'alpine.swissTag'],
  ['alpine.sampleLake', 'heroCard.today'],
  ['notes:templates.starter.meetingName', 'shell:spaces.work'],
];

export function render(t: Translate, locale: string) {
  const syncNow = t('settings:syncPanel.syncNow');
  const synced = t('settings:syncStatus.synced');
  const more = t('auth:loginForm.signInMore');
  const archive = t('shell:contextMenu.archive');
  const del = t('common:actions.delete');
  const rows = NOTES.map(([titleKey, subKey], i) => `<div data-row="${i}" data-swiped="false" style="padding:8px 2px;display:grid;gap:8px">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      <div style="min-width:0;flex:1">
        <b data-title style="display:block;font-size:.94em">${esc(t(titleKey))}</b>
        <small style="color:var(--ink-3);font-size:.82em">${esc(t(subKey))}</small>
      </div>
      <span class="ex-badge" data-flag hidden></span>
      <button type="button" class="ex-btn-sm" data-swipe aria-expanded="false" aria-label="${esc(t('shell:selectionToolbar.more'))}">${icon('M15 6l-6 6 6 6')}</button>
    </div>
    <div data-tray hidden style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px">
      <button type="button" class="ex-btn-sm" data-act="more">${esc(more)}</button>
      <button type="button" class="ex-btn-sm" data-act="archive" style="background:var(--tint-wash);color:var(--tint-ink);border-color:var(--tint)">${esc(archive)}</button>
      <button type="button" class="ex-btn-sm" data-act="delete" style="color:var(--ink);border-color:var(--rule)">${esc(del)}</button>
    </div>
  </div>`).join('');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.touch-gestures-and-pull-to-sync'),
    subtitle: syncNow,
    hint: t('settings:syncStatus.syncedTooltip'),
    action: syncNow,
    actionIcon: icon(SYNC_PATH),
    body: `<div class="ex-layout" data-touch lang="${esc(locale)}"
      data-synced="${esc(synced)}" data-archived="${esc(t('notes:noteRow.archived'))}"
      data-archive="${esc(archive)}" data-restore="${esc(t('shell:contextMenu.restore'))}"
      data-delete="${esc(del)}" data-more="${esc(t('shell:selectionToolbar.more'))}">
      <div class="ex-note" style="display:grid;gap:8px;padding:10px 12px">
        <button type="button" class="ex-btn-sm" data-pull style="width:100%;justify-content:space-between;background:var(--sheet)">
          <span style="display:inline-flex;align-items:center;gap:6px">${symbol}<span>${esc(syncNow)}</span></span>
          <span class="ex-badge" data-sync-badge data-tone="ok">${esc(synced)}</span>
        </button>
        <div class="ex-rows">${rows}</div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('[data-touch]')!;
  const pullBtn = wrap.querySelector<HTMLButtonElement>('[data-pull]')!;
  const syncBadge = wrap.querySelector<HTMLElement>('[data-sync-badge]')!;
  const rows = Array.from(wrap.querySelectorAll<HTMLElement>('[data-row]'));
  const num = new Intl.NumberFormat(wrap.lang);
  let syncs = 0;

  function triggerSync() {
    syncs += 1;
    const count = num.format(syncs);
    const bdi = document.createElement('bdi');
    bdi.dir = 'ltr';
    bdi.textContent = count;
    syncBadge.replaceChildren(`${wrap.dataset.synced!} · `, bdi);
    status.textContent = `${wrap.dataset.synced!} · ${count}`;
  }

  function setSwiped(target: HTMLElement | null) {
    for (const row of rows) {
      const open = row === target;
      row.dataset.swiped = String(open);
      row.querySelector<HTMLElement>('[data-tray]')!.hidden = !open;
      row.querySelector<HTMLButtonElement>('[data-swipe]')!.setAttribute('aria-expanded', String(open));
    }
  }

  for (const row of rows) {
    const titleEl = row.querySelector<HTMLElement>('[data-title]')!;
    const flag = row.querySelector<HTMLElement>('[data-flag]')!;
    const swipeBtn = row.querySelector<HTMLButtonElement>('[data-swipe]')!;
    const archBtn = row.querySelector<HTMLButtonElement>('[data-act="archive"]')!;
    const delBtn = row.querySelector<HTMLButtonElement>('[data-act="delete"]')!;
    let state: 'active' | 'archived' | 'deleted' = 'active';

    function drawRow() {
      const archived = state === 'archived';
      const deleted = state === 'deleted';
      titleEl.style.textDecoration = deleted ? 'line-through' : '';
      titleEl.style.color = deleted ? 'var(--ink-3)' : 'var(--ink)';
      flag.hidden = state === 'active';
      flag.dataset.tone = deleted ? 'warn' : '';
      flag.textContent = archived ? wrap.dataset.archived! : wrap.dataset.delete!;
      archBtn.textContent = archived ? wrap.dataset.restore! : wrap.dataset.archive!;
      delBtn.textContent = deleted ? wrap.dataset.restore! : wrap.dataset.delete!;
    }

    swipeBtn.addEventListener('click', () => setSwiped(row.dataset.swiped === 'true' ? null : row));
    row.querySelector<HTMLButtonElement>('[data-act="more"]')!.addEventListener('click', () => {
      status.textContent = `${titleEl.textContent} · ${wrap.dataset.more!}`;
    });
    archBtn.addEventListener('click', () => {
      state = state === 'archived' ? 'active' : 'archived';
      drawRow();
      status.textContent = `${titleEl.textContent} · ${state === 'archived' ? wrap.dataset.archived! : wrap.dataset.restore!}`;
    });
    delBtn.addEventListener('click', () => {
      state = state === 'deleted' ? 'active' : 'deleted';
      drawRow();
      status.textContent = `${titleEl.textContent} · ${state === 'deleted' ? wrap.dataset.delete! : wrap.dataset.restore!}`;
    });
  }

  pullBtn.addEventListener('click', triggerSync);
  action.addEventListener('click', triggerSync);
}
