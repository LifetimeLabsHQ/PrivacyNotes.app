import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const checkPath = 'M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM8 12l3 3 5-6';
const syncPath = 'M3 11a9 9 0 0 1 16-5l2 2m0-5v5h-5M21 13a9 9 0 0 1-16 5l-2-2m0 5v-5h5';
export const symbol = icon(checkPath);

export function render(t: Translate, locale: string) {
  const fmt = new Intl.NumberFormat(locale);
  const rows = [
    { key: 'notes', label: t('shell:tagsRail.notes'), local: 141, server: 142 },
    { key: 'folders', label: t('common:quickSwitcher.folders'), local: 12, server: 12 },
    { key: 'files', label: t('shell:tagsRail.files'), local: 28, server: 28 },
  ];
  const synced = t('settings:syncStatus.synced');
  const missing = t('settings:sync.verifyMissing_one').replace('{{count}}', fmt.format(1));
  const verified = t('settings:syncPanel.verified_other')
    .replace('{{ago}}', t('landing:cli.justNow'))
    .replace('{{count}}', fmt.format(182));
  const rowStyle = 'display:grid;grid-template-columns:minmax(0,1fr) repeat(2,auto) auto;align-items:center;gap:6px 10px;padding:8px 0';
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.sync-verification'),
    subtitle: t('settings:syncPanel.sealed'),
    hint: t('settings:syncStatus.syncedVerifyTooltip'),
    action: t('settings:sync.verifyAction'),
    actionIcon: icon(syncPath),
    body: `<div class="ex-layout" data-widget-box="verify" data-locale="${esc(locale)}"
      data-compare="${esc(t('settings:sync.verifyAction'))}"
      data-repair="${esc(t('settings:sync.verifyRepairAction'))}"
      data-missing="${esc(missing)}"
      data-diverged="${esc(t('settings:sync.verifyDiverged'))}"
      data-queued="${esc(t('settings:sync.verifyRepairQueued'))}"
      data-verified="${esc(verified)}"
      data-synced="${esc(synced)}">
      <div class="ex-note" style="padding:8px 12px">
        <div style="${rowStyle};font-size:.82em;font-weight:650;color:var(--ink-3);padding-top:2px">
          <span>${esc(t('settings:syncPanel.whereTitle'))}</span>
          <span>${esc(t('settings:devices.thisDevice'))}</span>
          <span>${esc(t('common:customForm.presets.server'))}</span>
          <span></span>
        </div>
        <div class="ex-rows">
          ${rows.map(r => {
            const diff = r.local !== r.server;
            return `<div data-row="${r.key}" data-local="${r.local}" data-server="${r.server}" style="${rowStyle}">
              <strong style="min-width:0">${esc(r.label)}</strong>
              <bdi dir="ltr" data-local-num style="font-variant-numeric:tabular-nums;color:${diff ? 'var(--tint-ink)' : 'var(--ink-2)'}">${fmt.format(r.local)}</bdi>
              <bdi dir="ltr" style="font-variant-numeric:tabular-nums;color:var(--ink-2)">${fmt.format(r.server)}</bdi>
              <span class="ex-badge" data-tone="${diff ? 'warn' : 'ok'}">${diff ? `<bdi dir="ltr">-1</bdi>` : esc(synced)}</span>
            </div>`;
          }).join('')}
        </div>
      </div>
      <div class="ex-note" data-summary hidden style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;font-size:.9em;color:var(--ink-2)"></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('[data-widget-box="verify"]')!;
  const noteRow = box.querySelector<HTMLElement>('[data-row="notes"]')!;
  const localNum = noteRow.querySelector<HTMLElement>('[data-local-num]')!;
  const noteBadge = noteRow.querySelector<HTMLElement>('.ex-badge')!;
  const summary = box.querySelector<HTMLElement>('[data-summary]')!;
  const label = action.querySelector('span')!;
  const fmt = new Intl.NumberFormat(box.dataset.locale);
  let stage: 0 | 1 | 2 = 0;

  function renderStage() {
    if (stage === 1) {
      localNum.textContent = fmt.format(141);
      localNum.style.color = 'var(--tint-ink)';
      noteBadge.dataset.tone = 'warn';
      noteBadge.innerHTML = '<bdi dir="ltr">-1</bdi>';
      summary.hidden = false;
      summary.textContent = `${box.dataset.diverged} ${box.dataset.missing}`;
      status.textContent = box.dataset.missing!;
      label.textContent = box.dataset.repair!;
    } else if (stage === 2) {
      localNum.textContent = fmt.format(142);
      localNum.style.color = 'var(--ink-2)';
      noteBadge.dataset.tone = 'ok';
      noteBadge.textContent = box.dataset.synced!;
      summary.hidden = false;
      summary.textContent = box.dataset.verified!;
      status.textContent = box.dataset.queued!;
      label.textContent = box.dataset.compare!;
    }
  }

  action.addEventListener('click', () => {
    stage = stage === 0 ? 1 : stage === 1 ? 2 : 1;
    renderStage();
  });
}
