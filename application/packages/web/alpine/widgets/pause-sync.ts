import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, type Controls, type Translate } from '../widgetParts.ts';

const pauseIcon = 'M8 5v14M16 5v14';
const syncIcon = 'M21 12a9 9 0 0 1-15 6.7L3 16m0-4a9 9 0 0 1 15-6.7L21 8';
export const symbol = icon(pauseIcon);

export function render(t: Translate, locale: string) {
  const pause = t('settings:syncPanel.pauseSync');
  const syncNow = t('settings:syncPanel.syncNow');
  const synced = t('settings:syncStatus.synced');
  const paused = t('settings:syncStatus.paused');
  return frame(t, {
    symbol,
    title: pause,
    subtitle: t('settings:syncPanel.pausedBody'),
    hint: synced,
    action: pause,
    actionIcon: icon(pauseIcon),
    body: `<div class="ex-psync" lang="${esc(locale)}"
      data-pause="${esc(pause)}" data-sync="${esc(syncNow)}"
      data-synced="${esc(synced)}" data-paused="${esc(paused)}"
      data-waiting-one="${esc(t('settings:syncPanel.waitingNotes_one'))}"
      data-waiting-other="${esc(t('settings:syncPanel.waitingNotes_other'))}">
      <div class="ex-ro-head">
        <b>${esc(t('alpine.weekend'))}</b>
        <span class="ex-badge" data-tone="ok" aria-live="polite">${esc(synced)}</span>
      </div>
      <div class="ex-note">
        ${task(t('alpine.tickets'), true)}
        ${task(t('alpine.boots'))}
        ${task(t('alpine.maps'))}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-psync')!;
  const badge = wrap.querySelector<HTMLElement>('.ex-badge')!;
  const checks = Array.from(wrap.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
  const actionLabel = action.querySelector('span')!;
  const actionPath = action.querySelector('path')!;
  const fmt = new Intl.NumberFormat(wrap.lang);
  let paused = false;
  let queued = 0;

  function update() {
    if (!paused) {
      queued = 0;
      badge.dataset.tone = 'ok';
      badge.textContent = wrap.dataset.synced!;
      status.textContent = wrap.dataset.synced!;
      actionLabel.textContent = wrap.dataset.pause!;
      actionPath.setAttribute('d', pauseIcon);
    } else {
      badge.dataset.tone = 'warn';
      const waiting = queued === 0
        ? wrap.dataset.paused!
        : (queued === 1 ? wrap.dataset.waitingOne! : wrap.dataset.waitingOther!).replace('{{count}}', fmt.format(queued));
      badge.textContent = waiting;
      status.textContent = waiting;
      actionLabel.textContent = wrap.dataset.sync!;
      actionPath.setAttribute('d', syncIcon);
    }
  }

  checks.forEach(box => box.addEventListener('change', () => {
    if (paused) {
      queued++;
      update();
    } else {
      status.textContent = wrap.dataset.synced!;
    }
  }));
  action.addEventListener('click', () => {
    paused = !paused;
    update();
  });
  update();
}
