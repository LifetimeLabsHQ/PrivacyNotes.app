import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

const updatePath = 'M12 3v12m-5-5 5 5 5-5M4 19h16';
export const symbol = icon(updatePath);

export function render(t: Translate, locale: string) {
  const fmt = new Intl.NumberFormat(locale, { style: 'percent' });
  const initialVersion = t('landing:about.windowVersion').replace('{{version}}', '1.0.0');
  const nextVersion = t('landing:about.windowVersion').replace('{{version}}', '1.0.1');
  const downloading = t('landing:about.updateDownloading').replace('{{version}}', '1.0.1');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.app-updates-and-release-floor'),
    subtitle: t('landing:downloads.autoUpdates'),
    hint: initialVersion,
    action: t('landing:about.checkForUpdates'),
    actionIcon: symbol,
    body: `<div class="ex-layout" lang="${esc(locale)}" data-widget-box="updater"
      data-check="${esc(t('landing:about.checkForUpdates'))}"
      data-download="${esc(t('common:updateToast.download'))}"
      data-restart="${esc(t('common:updateToast.restart'))}"
      data-available="${esc(t('common:updateToast.available'))}"
      data-required="${esc(t('common:updateToast.required'))}"
      data-downloading="${esc(downloading)}"
      data-restarting="${esc(t('landing:about.updateRestarting'))}"
      data-uptodate="${esc(t('landing:about.updateUpToDate'))}"
      data-synced="${esc(t('settings:syncStatus.synced'))}"
      data-floor="${esc(t('settings:syncPanel.rhythmFloor'))}"
      data-floor-tip="${esc(t('settings:syncStatus.updateRequiredTooltip'))}"
      data-v0="${esc(initialVersion)}"
      data-v1="${esc(nextVersion)}"
      data-p0="${esc(fmt.format(0))}"
      data-p100="${esc(fmt.format(1))}">
      ${switcher(t('landing:about.versionHeading'), [t('common:updateToast.available'), t('common:updateToast.required')])}
      <div class="ex-note" style="display:grid;gap:10px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <strong data-ver><bdi dir="ltr">v1.0.0</bdi></strong>
            <span class="ex-badge" data-state-badge>${esc(t('landing:about.versionHeading'))}</span>
          </div>
          <bdi dir="ltr" data-pct style="font-size:.86em;font-weight:650;color:var(--ink-3);font-variant-numeric:tabular-nums">${esc(fmt.format(0))}</bdi>
        </div>
        <div class="ex-bar" aria-hidden="true"><span data-fill style="width:0%;transition:width .25s ease"></span></div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;font-size:.86em;color:var(--ink-2)">
          <span data-floor-text>${esc(t('settings:syncStatus.synced'))}</span>
          <span class="ex-badge" data-tone="ok" data-sync-badge>${esc(t('settings:syncStatus.synced'))}</span>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('[data-widget-box="updater"]')!;
  const ver = box.querySelector<HTMLElement>('[data-ver]')!;
  const stateBadge = box.querySelector<HTMLElement>('[data-state-badge]')!;
  const pct = box.querySelector<HTMLElement>('[data-pct]')!;
  const fill = box.querySelector<HTMLElement>('[data-fill]')!;
  const floorText = box.querySelector<HTMLElement>('[data-floor-text]')!;
  const syncBadge = box.querySelector<HTMLElement>('[data-sync-badge]')!;
  const actionLabel = action.querySelector('span')!;
  let mode: 0 | 1 = 0;
  let step: 0 | 1 | 2 | 3 = 0;

  function draw() {
    const floorLocked = mode === 1 && step < 3;
    ver.innerHTML = step === 3 ? '<bdi dir="ltr">v1.0.1</bdi>' : mode === 1 ? '<bdi dir="ltr">v0.9.0</bdi>' : '<bdi dir="ltr">v1.0.0</bdi>';
    fill.style.width = step >= 2 ? '100%' : '0%';
    pct.textContent = step >= 2 ? box.dataset.p100! : box.dataset.p0!;
    syncBadge.dataset.tone = floorLocked ? 'warn' : 'ok';
    syncBadge.textContent = floorLocked ? box.dataset.floor! : box.dataset.synced!;
    floorText.textContent = floorLocked ? box.dataset.floorTip! : box.dataset.synced!;
    if (step === 0) {
      stateBadge.dataset.tone = floorLocked ? 'warn' : '';
      stateBadge.textContent = floorLocked ? box.dataset.required! : box.dataset.available!;
      actionLabel.textContent = box.dataset.check!;
      status.textContent = floorLocked ? box.dataset.floor! : box.dataset.v0!;
    } else if (step === 1) {
      stateBadge.dataset.tone = floorLocked ? 'warn' : '';
      stateBadge.textContent = floorLocked ? box.dataset.required! : box.dataset.available!;
      actionLabel.textContent = box.dataset.download!;
      status.textContent = `${stateBadge.textContent} (v1.0.1)`;
    } else if (step === 2) {
      stateBadge.dataset.tone = 'ok';
      stateBadge.textContent = box.dataset.restart!;
      actionLabel.textContent = box.dataset.restart!;
      status.textContent = `${box.dataset.downloading} ${box.dataset.p100}`;
    } else {
      stateBadge.dataset.tone = 'ok';
      stateBadge.textContent = box.dataset.uptodate!;
      actionLabel.textContent = box.dataset.check!;
      status.textContent = `${box.dataset.v1} - ${box.dataset.uptodate}`;
    }
  }

  bindSwitcher(root, index => {
    mode = index === 1 ? 1 : 0;
    step = 0;
    draw();
  });
  action.addEventListener('click', () => {
    step = step === 3 ? 1 : ((step + 1) as 1 | 2 | 3);
    draw();
  });
}
