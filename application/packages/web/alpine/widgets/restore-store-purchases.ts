import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

const bagPath = 'M6 8h12l1 12H5zM9 8V6a3 3 0 0 1 6 0v2';
export const symbol = icon(bagPath);

export function render(t: Translate, locale: string) {
  const pending = t('alpineExamples.sync.pending');
  const active = t('settings:storage.active');
  const stores = [t('landing:downloads.appStore'), 'Google Play'];
  const rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;padding:9px 0';
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.restore-store-purchases'),
    subtitle: t('settings:plan.restore.heading'),
    hint: t('settings:plan.restore.body'),
    action: t('settings:plan.restore.cta'),
    actionIcon: icon('M3 4v6h6M3 10a9 9 0 1 1 2 8'),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-widget-box="restore"
      data-pending="${esc(pending)}"
      data-active="${esc(active)}"
      data-restored="${esc(t('settings:plan.restore.restored'))}"
      data-thanks="${esc(t('settings:plan.proThanks'))}"
      data-apple="${esc(t('settings:storage.upgradeApple'))}"
      data-play="${esc(t('settings:storage.upgradePlay'))}"
      data-body="${esc(t('settings:plan.restore.body'))}">
      ${switcher(t('settings:plan.restore.heading'), stores)}
      <div class="ex-note" style="padding:4px 12px">
        <div class="ex-rows">
          <div style="${rowStyle}">
            <div style="min-width:0">
              <strong style="display:block;color:var(--ink)">${esc(t('billing:checkout.stepPro'))}</strong>
              <small style="color:var(--ink-3)">${esc(t('billing:upgrade.headlineLife'))}</small>
            </div>
            <span class="ex-badge" data-tone="warn" data-entitlement="pro">${esc(pending)}</span>
          </div>
          <div style="${rowStyle}">
            <div style="min-width:0">
              <strong style="display:block;color:var(--ink)">${esc(t('settings:storage.addonHeading'))}</strong>
              <small style="color:var(--ink-3)"><bdi dir="ltr">+10 GB</bdi> · ${esc(t('billing:checkout.benefitStorage'))}</small>
            </div>
            <span class="ex-badge" data-tone="warn" data-entitlement="storage">${esc(pending)}</span>
          </div>
        </div>
      </div>
      <small data-store-note style="color:var(--ink-3);font-size:.84em">${esc(t('settings:storage.upgradeApple'))}</small>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('[data-widget-box="restore"]')!;
  const badges = Array.from(box.querySelectorAll<HTMLElement>('[data-entitlement]'));
  const storeNote = box.querySelector<HTMLElement>('[data-store-note]')!;
  const restored = [false, false];
  let store = 0;

  function draw() {
    const ok = restored[store]!;
    for (const badge of badges) {
      badge.dataset.tone = ok ? 'ok' : 'warn';
      badge.textContent = ok ? box.dataset.active! : box.dataset.pending!;
    }
    storeNote.textContent = store === 0 ? box.dataset.apple! : box.dataset.play!;
    status.textContent = ok ? box.dataset.restored! : box.dataset.body!;
  }

  bindSwitcher(root, index => {
    store = index;
    draw();
  });
  action.addEventListener('click', () => {
    if (restored[store]) {
      status.textContent = box.dataset.thanks!;
      return;
    }
    restored[store] = true;
    draw();
  });
}
