import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 2 4 6v6q0 6 8 10 8-4 8-10V6zM9 12l2 2 4-4');
const uploadPath = 'M12 16V4m-4 4 4-4 4 4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2';
const signOutPath = 'M10 4H5v16h5M15 8l4 4-4 4M9 12h10';
const rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 8px;padding-block:8px';

export function render(t: Translate, locale: string) {
  const fmt = new Intl.NumberFormat(locale);
  const pending = t('alpineExamples.sync.pending');
  const notBacked = t('settings:syncStatus.notBackedUp');
  const upload = t('shell:filesList.upload');
  const backup = t('importExport:encryptedBackupLabel');
  const signOut = t('settings:account.signOut');
  const initialHint = `${t('extension:vault.waitingForAppTitle_other').replace('{{count}}', fmt.format(2))} · ${t('settings:syncStatus.pendingBlobs_one').replace('{{count}}', fmt.format(1))}`;
  const items: [string, string, boolean][] = [
    [t('alpine.weekend'), pending, false],
    [t('alpine.sampleLake'), pending, false],
    ['trail-map.pdf', notBacked, true],
  ];
  return frame(t, {
    symbol, title: t('alpineFeatures.name.sign-out-safety-checks'), subtitle: signOut,
    hint: initialHint, action: t('settings:syncPanel.syncNow'), actionIcon: icon(uploadPath),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-synced="${esc(t('settings:syncStatus.synced'))}"
      data-ready="${esc(t('alpineExamples.health.done'))}" data-signout="${esc(signOut)}"
      data-out="${esc(t('alpineExamples.pin.signedOut'))}" data-done="${esc(t('common:actions.done'))}" data-backup="${esc(backup)}">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
        <span class="ex-badge" data-kind="state" data-tone="warn">${esc(notBacked)}</span>
        <bdi dir="ltr" data-kind="ratio" style="font-weight:700;color:var(--tint-ink);font-variant-numeric:tabular-nums">${esc(fmt.format(0))} / ${esc(fmt.format(3))}</bdi>
      </div>
      <div class="ex-bar" aria-hidden="true"><span style="width:0%"></span></div>
      <div class="ex-note ex-rows" style="padding-block:4px">
        ${items.map(([name, badge, isFile], i) => `<div style="${rowStyle}" data-item="${i}"${isFile ? ' data-file="1"' : ''}>
          <span style="min-width:0;font-weight:550">${isFile ? `<bdi dir="ltr">${esc(name)}</bdi>` : esc(name)}</span>
          <div style="display:flex;align-items:center;gap:6px">
            <span class="ex-badge" data-tone="warn">${esc(badge)}</span>
            <button type="button" class="ex-btn-sm">${esc(upload)}</button>
          </div>
        </div>`).join('')}
      </div>
      <div class="ex-chips"><button type="button" data-kind="backup" aria-pressed="false">${esc(backup)}</button></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const rows = Array.from(panel.querySelectorAll<HTMLElement>('[data-item]'));
  const stateBadge = panel.querySelector<HTMLElement>('[data-kind="state"]')!;
  const ratio = panel.querySelector<HTMLElement>('[data-kind="ratio"]')!;
  const bar = panel.querySelector<HTMLElement>('.ex-bar span')!;
  const backupBtn = panel.querySelector<HTMLButtonElement>('[data-kind="backup"]')!;
  const label = action.querySelector('span')!;
  const iconPath = action.querySelector('path')!;
  const fmt = new Intl.NumberFormat(panel.lang);
  const done = new Set<number>();

  function resolve(i: number, customMsg?: string) {
    if (done.has(i)) return;
    done.add(i);
    const badge = rows[i]!.querySelector<HTMLElement>('.ex-badge')!;
    badge.textContent = panel.dataset.synced!;
    badge.dataset.tone = 'ok';
    rows[i]!.querySelector<HTMLButtonElement>('button')!.hidden = true;
    const count = done.size;
    ratio.textContent = `${fmt.format(count)} / ${fmt.format(rows.length)}`;
    bar.style.width = `${Math.round((count / rows.length) * 100)}%`;
    const allReady = count === rows.length;
    if (allReady) {
      stateBadge.textContent = panel.dataset.ready!;
      stateBadge.dataset.tone = 'ok';
      label.textContent = panel.dataset.signout!;
      iconPath.setAttribute('d', signOutPath);
    }
    status.textContent = customMsg ?? (allReady ? panel.dataset.ready! : `${panel.dataset.synced!} · ${fmt.format(count)} / ${fmt.format(rows.length)}`);
  }

  rows.forEach((row, i) => row.querySelector('button')!.addEventListener('click', () => resolve(i)));
  backupBtn.addEventListener('click', () => {
    backupBtn.setAttribute('aria-pressed', 'true');
    const fileIndex = rows.findIndex(r => r.dataset.file === '1');
    const note = `${panel.dataset.backup!} · ${panel.dataset.done!}`;
    if (fileIndex !== -1 && !done.has(fileIndex)) resolve(fileIndex, note);
    else status.textContent = note;
  });
  action.addEventListener('click', () => {
    const next = rows.findIndex((_, i) => !done.has(i));
    if (next !== -1) return resolve(next);
    status.textContent = panel.dataset.out!;
    action.disabled = true;
    root.querySelector<HTMLButtonElement>('.ex-reset')!.focus();
  });
}
