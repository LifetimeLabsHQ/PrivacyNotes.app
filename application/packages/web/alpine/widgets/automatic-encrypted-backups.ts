import { buildBackupPayload, encodeBackup } from '../../../shared/src/backup.ts';
import { sha256Hex } from '../../../shared/src/digest.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 6h7l2 3h9v12H3zM9 14h6v4H9zM10 14v-1a2 2 0 0 1 4 0v1');

export function render(t: Translate, locale: string) {
  const auto = (key: string) => t('importExport:auto.' + key);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.automatic-encrypted-backups'), subtitle: auto('calloutOffBody'),
    hint: auto('statusNever'), action: t('alpineExamples.backup.run'), actionIcon: icon('M5 20h14M12 3v12m-5-5 5 5 5-5'),
    body: `<div class="ex-aback ex-layout" lang="${esc(locale)}" data-checked="${esc(auto('logChecked'))}"
        data-running="${esc(auto('running'))}" data-error="${esc(auto('toastFailed'))}" data-mismatch="${esc(auto('cause.mismatch'))}"
        data-title="${esc(t('alpineTour.board.trip'))}" data-body="${esc(t('alpineTour.board.trail'))}">
      ${switcher(auto('periodLabel'), ['daily', 'weekly', 'monthly'].map(period => t('quickAdd:words.' + period).split(',')[0]!.trim().replace(/^./u, c => c.toLocaleUpperCase(locale))))}
      <label class="ex-list-row"><input type="checkbox" checked>${esc(t('alpineExamples.backup.verify'))}</label>
      <div class="ex-note"><b>${esc(t('shell:markdown.localFolder'))}</b>
        <div class="ex-rows"><small>${esc(auto('statusNever'))}</small></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-aback')!;
  const verify = box.querySelector('input')!;
  const list = box.querySelector<HTMLElement>('.ex-rows')!;
  const periods = box.querySelectorAll<HTMLButtonElement>('.ex-choices button');
  const key = crypto.getRandomValues(new Uint8Array(32));
  let period = 0;
  let last = Date.now();
  function schedule() {
    const next = new Date(last + [1, 7, 30][period]! * 86_400_000);
    status.textContent = `${periods[period]!.textContent} → ${next.toLocaleDateString(box.lang, { month: 'short', day: 'numeric' })}`;
  }
  bindSwitcher(box, index => { period = index; schedule(); });
  schedule();
  action.onclick = async () => {
    action.disabled = true;
    status.textContent = box.dataset.running!;
    try {
      const at = new Date().toISOString();
      const bytes = encodeBackup(buildBackupPayload([{
        id: 'demo', title: box.dataset.title!, body: box.dataset.body!, tags: [], createdAt: at, updatedAt: at,
      }], [], at), key);
      const file = new File([new Uint8Array(bytes)], at.replaceAll(':', '-') + '.pnbackup');
      const row = document.createElement('div');
      row.innerHTML = `<code dir="ltr">${esc(file.name)}</code> <small>${formatBytes(file.size)}</small>`;
      if (verify.checked) {
        const hash = await sha256Hex(bytes);
        if (await sha256Hex(await file.arrayBuffer()) !== hash) {
          status.textContent = box.dataset.mismatch!;
          return;
        }
        row.insertAdjacentHTML('beforeend', ` <span class="ex-badge" data-tone="ok" title="${hash}">SHA-256 · ${esc(box.dataset.checked!)}</span>`);
      }
      list.querySelector(':scope > small')?.remove();
      list.prepend(row);
      list.scrollTop = 0;
      last = Date.parse(at);
      schedule();
    } catch {
      status.textContent = box.dataset.error!;
    } finally {
      action.disabled = false;
    }
  };
}
