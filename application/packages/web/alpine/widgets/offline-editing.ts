import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const wifiOff = 'M2 8.8a15 15 0 0 1 20 0M5 12.6a10 10 0 0 1 14 0M8.5 16.4a5 5 0 0 1 7 0M12 20h.1M3 3l18 18';
const wifiOn = 'M2 8.8a15 15 0 0 1 20 0M5 12.6a10 10 0 0 1 14 0M8.5 16.4a5 5 0 0 1 7 0M12 20h.1';
export const symbol = icon(wifiOff);

export function render(t: Translate, locale: string) {
  const offline = t('settings:syncStatus.offline');
  const synced = t('settings:syncStatus.synced');
  const syncNow = t('settings:syncPanel.syncNow');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.offline-editing'),
    subtitle: t('settings:syncPanel.offlineFact'),
    hint: offline,
    action: syncNow,
    actionIcon: icon(wifiOn),
    body: `<div class="ex-offline" lang="${esc(locale)}"
      data-offline="${esc(offline)}" data-synced="${esc(synced)}" data-sync="${esc(syncNow)}"
      data-waiting-one="${esc(t('settings:syncPanel.waitingNotes_one'))}"
      data-waiting-other="${esc(t('settings:syncPanel.waitingNotes_other'))}">
      <div class="ex-ro-head">
        <b>${esc(t('alpine.weekend'))}</b>
        <span class="ex-badge" data-tone="warn" aria-live="polite">${esc(offline)}</span>
      </div>
      <div class="ex-note">
        <label class="ex-text"><textarea rows="3" dir="auto" spellcheck="false" aria-label="${esc(t('alpine.sampleText'))}">${esc(t('alpine.sampleTrip'))}</textarea></label>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-offline')!;
  const badge = wrap.querySelector<HTMLElement>('.ex-badge')!;
  const field = wrap.querySelector('textarea')!;
  const actionLabel = action.querySelector('span')!;
  const actionPath = action.querySelector('path')!;
  const fmt = new Intl.NumberFormat(wrap.lang);
  let isOffline = true;
  let edits = 0;

  function update() {
    if (isOffline) {
      badge.dataset.tone = 'warn';
      const label = edits > 0
        ? (edits === 1 ? wrap.dataset.waitingOne! : wrap.dataset.waitingOther!).replace('{{count}}', fmt.format(edits))
        : wrap.dataset.offline!;
      badge.textContent = label;
      status.textContent = label;
      actionLabel.textContent = wrap.dataset.sync!;
      actionPath.setAttribute('d', wifiOn);
    } else {
      edits = 0;
      badge.dataset.tone = 'ok';
      badge.textContent = wrap.dataset.synced!;
      status.textContent = wrap.dataset.synced!;
      actionLabel.textContent = wrap.dataset.offline!;
      actionPath.setAttribute('d', wifiOff);
    }
  }

  field.addEventListener('input', () => {
    if (isOffline) {
      edits++;
      update();
    }
  });
  action.addEventListener('click', () => {
    isOffline = !isOffline;
    update();
  });
  update();
}
