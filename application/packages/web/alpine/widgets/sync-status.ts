import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const sync = 'M3 11a9 9 0 0 1 16-5l2 2m0-5v5h-5M21 13a9 9 0 0 1-16 5l-2-2m0 5v-5h5';
export const symbol = icon(sync);

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.sync-status');
  const pending = t('alpineExamples.sync.pending');
  const synced = t('settings:syncStatus.synced');
  const waiting = t('alpineExamples.sync.waiting').replace('{{count}}', new Intl.NumberFormat(locale).format(1));
  const filters = [t('shell:filesList.filterAll'), pending, t('stats:wellness.trackers.stopped'), synced];
  return frame(t, {
    symbol, title, subtitle: t('settings:syncPanel.activity'),
    hint: waiting, action: t('settings:syncPanel.syncNow'), actionIcon: symbol,
    body: `<div class="ex-queue" lang="${esc(locale)}" data-edit="${esc(t('alpineExamples.sync.queueEdit'))}">
      <div class="ex-chips" role="group" aria-label="${esc(title)}">
        ${filters.map((label, i) => `<button type="button" aria-pressed="${i === 0}">${esc(label)}</button>`).join('')}
      </div>
      <div class="ex-rows">
        <div data-state="pending"><bdi>${esc(t('alpine.weekend'))}</bdi><span class="ex-badge">${esc(pending)}</span></div>
        <div data-state="stopped">
          <bdi>trail-video.mp4</bdi>
          <button type="button" class="ex-badge" data-tone="warn" aria-expanded="false">${esc(t('settings:syncStatus.wifiHold'))}</button>
          <small hidden>${esc(t('settings:syncStatus.wifiHoldTooltip'))}</small>
        </div>
        ${[t('alpine.sampleLake'), 'lake.jpg'].map(name => `<div data-state="synced"><bdi>${esc(name)}</bdi><span class="ex-badge" data-tone="ok">${esc(synced)}</span></div>`).join('')}
      </div>
      <div class="ex-empty" hidden>${esc(t('settings:syncPanel.passNothing'))}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-queue')!;
  const chips = box.querySelectorAll('.ex-chips button');
  const rows = Array.from(box.querySelectorAll<HTMLElement>('[data-state]'));
  const note = rows[0]!;
  const badge = note.querySelector('span')!;
  const reason = box.querySelector('button.ex-badge')!;
  const detail = box.querySelector('small')!;
  const empty = box.querySelector<HTMLElement>('.ex-empty')!;
  const label = action.querySelector('span')!;
  const syncNow = label.textContent;
  const waiting = status.textContent;
  let filter = 0;

  function show(index: number) {
    filter = index;
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(i === index)));
    const state = ['all', 'pending', 'stopped', 'synced'][index];
    for (const row of rows) row.hidden = index !== 0 && row.dataset.state !== state;
    empty.hidden = rows.some(row => !row.hidden);
  }

  chips.forEach((chip, i) => chip.addEventListener('click', () => show(i)));
  reason.addEventListener('click', () => {
    detail.hidden = !detail.hidden;
    reason.setAttribute('aria-expanded', String(!detail.hidden));
  });
  action.addEventListener('click', () => {
    const synced = note.dataset.state === 'pending';
    note.dataset.state = synced ? 'synced' : 'pending';
    badge.textContent = chips[synced ? 3 : 1]!.textContent;
    badge.dataset.tone = synced ? 'ok' : '';
    status.textContent = synced ? badge.textContent : waiting;
    label.textContent = synced ? box.dataset.edit! : syncNow;
    action.querySelector('path')!.setAttribute('d', synced ? 'M4 20l4-1L21 6l-3-3L5 16zM15 6l3 3' : sync);
    show(filter);
  });
}
