import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M6 3h12v18H6zM11 18h2M9 10h6M12 7v6');

const packs = [
  { name: 'settings:plugins.voice.title', mb: 39, enabled: true, free: true },
  { name: 'settings:onDeviceAi.title', mb: 23, enabled: true },
  { name: 'settings:plugins.ocr.title', mb: 18, enabled: false },
  { name: 'alpineExamples.plugins.translation', mb: 42, enabled: true },
];
const total = packs.reduce((sum, pack) => sum + pack.mb, 0);

function size(mb: number) {
  return formatBytes(mb * 1_000_000).replace('.0 MB', ' MB');
}

export function render(t: Translate, locale: string) {
  const storage = t('settings:plugins.storage');
  const remove = t('alpineExamples.plugins.remove');
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  return frame(t, {
    symbol, title: t('settings:overview.apps'), subtitle: t('alpineFeatures.name.per-device-plugin-controls'),
    hint: storage.replace('{{size}}', size(total)),
    action: t('alpineExamples.plugins.unused'), actionIcon: icon('M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7'),
    body: `<div class="ex-layout ex-plugins" lang="${esc(locale)}" data-storage="${esc(storage)}"
      data-on="${esc(on)}" data-off="${esc(off)}" data-remove="${esc(remove)}" data-download="${esc(t('common:updateToast.download'))}">
      <div class="ex-bar" aria-hidden="true"><span style="width:100%"></span></div>
      <div class="ex-rows">${packs.map(pack => {
        const name = esc(t(pack.name));
        return `<div role="group" aria-label="${name}">
          <div><b>${name}</b><br><small>${esc(t(pack.free ? 'shell:filesList.free' : 'billing:checkout.stepPro'))} · <bdi>${size(pack.mb)}</bdi></small></div>
          <div class="ex-chips">
            <button type="button" aria-label="${name}" aria-pressed="${pack.enabled}">${esc(pack.enabled ? on : off)}</button>
            <button type="button" class="ex-btn-sm">${esc(remove)}</button>
          </div>
        </div>`;
      }).join('')}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-plugins')!;
  const bar = panel.querySelector<HTMLElement>('.ex-bar span')!;
  const rows = Array.from(panel.querySelectorAll('.ex-chips'), (row, i) => ({
    toggle: row.querySelector('button')!,
    files: row.querySelector<HTMLButtonElement>('.ex-btn-sm')!,
    ...packs[i]!, downloaded: true,
  }));

  function update() {
    let used = 0;
    for (const row of rows) {
      if (row.downloaded) used += row.mb;
      row.toggle.disabled = !row.downloaded;
      row.toggle.setAttribute('aria-pressed', String(row.enabled));
      row.toggle.textContent = row.enabled ? panel.dataset.on! : panel.dataset.off!;
      row.files.textContent = row.downloaded ? panel.dataset.remove! : panel.dataset.download!;
    }
    bar.style.width = `${100 * used / total}%`;
    status.textContent = panel.dataset.storage!.replace('{{size}}', size(used));
    action.disabled = !rows.some(row => row.downloaded && !row.enabled);
  }

  for (const row of rows) {
    row.toggle.addEventListener('click', () => {
      row.enabled = !row.enabled;
      update();
    });
    row.files.addEventListener('click', () => {
      row.downloaded = !row.downloaded;
      row.enabled = row.downloaded;
      update();
    });
  }
  action.addEventListener('click', () => {
    for (const row of rows) if (!row.enabled) row.downloaded = false;
    update();
  });
}
