import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h10l4 4v14H5zM14 3v5h5M10 11l-2 3 2 3m4-6 2 3-2 3');
const fields = [
  ['theme', 'common:ninja.themes.word', 'dark', 'light', 'settings:appearance.dark', 'settings:appearance.light'],
  ['toolbar', 'notes:settings.formatBarLabel', 'top', 'bottom', 'editor:formatBar.positionTop', 'editor:formatBar.positionBottom'],
  ['font', 'editor:toolbar.font', 'sans', 'mono', 'editor:font.families.sans', 'editor:font.families.mono'],
] as const;

export function render(t: Translate, locale: string) {
  const reset = (key: string) => t('importExport:settingsReset.' + key);
  return frame(t, {
    symbol, title: t('importExport:settingsBackup.label'), subtitle: t('importExport:settingsBackup.includes'),
    hint: t('importExport:export.settingsBackupTitle'), action: t('alpineExamples.backup.restore'),
    actionIcon: icon('M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v6l4 2'),
    body: `<div class="ex-sback ex-layout" lang="${esc(locale)}" data-restored="${esc(t('importExport:settingsBackup.restoredToast'))}"
        data-device="${esc(reset('resetDeviceToast'))}" data-all="${esc(reset('resetAllToast'))}">
      ${fields.map(([, label, , , a, b]) => `<div class="ex-list-row"><b>${esc(t(label))}</b>${switcher(t(label), [t(a), t(b)])}</div>`).join('')}
      <pre class="ex-note" dir="ltr" translate="no"></pre>
      <div>${switcher(reset('scopeLabel'), [t('settings:devices.thisDevice'), reset('scopeAll')])}</div>
      <button type="button" class="btn btn-small">${esc(t('alpineExamples.backup.reset'))}</button>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-sback')!;
  const preview = box.querySelector('pre')!;
  const hint = status.textContent;
  const values: Record<string, string> = Object.fromEntries(fields.map(([key, , first]) => [key, first]));
  const rows = box.querySelectorAll<HTMLElement>('.ex-list-row');
  function update() {
    preview.textContent = JSON.stringify(values, null, 2);
    status.textContent = hint;
  }
  const select = fields.map(([key, , first, second], i) => bindSwitcher(rows[i]!, index => {
    values[key] = index ? second : first;
    update();
  }));
  update();
  let saved = preview.textContent;
  let all = false;
  bindSwitcher(preview.nextElementSibling as HTMLElement, index => { all = index === 1; });
  box.querySelector<HTMLButtonElement>('.btn')!.onclick = () => {
    if (values.theme !== 'light' || values.font !== 'sans' || (all && values.toolbar !== 'top')) {
      saved = preview.textContent;
    }
    select[0]!(1);
    if (all) select[1]!(0);
    select[2]!(0);
    status.textContent = all ? box.dataset.all! : box.dataset.device!;
  };
  action.onclick = () => {
    const snapshot = JSON.parse(saved);
    fields.forEach(([key, , first], i) => select[i]!(snapshot[key] === first ? 0 : 1));
    status.textContent = box.dataset.restored!;
  };
}
