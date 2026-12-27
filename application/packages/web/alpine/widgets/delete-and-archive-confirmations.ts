import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 11v5m4-5v5');

export function render(t: Translate, locale: string) {
  const askTrash = t('settings:appearance.confirmTrashTitle');
  const askArchive = t('settings:appearance.confirmArchiveTitle');
  const noteTitle = t('alpine.weekend');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.delete-and-archive-confirmations'),
    subtitle: t('settings:appearance.confirmTrashDesc'), hint: noteTitle,
    action: t('common:actions.delete'), actionIcon: symbol,
    body: `<div class="ex-layout" lang="${esc(locale)}" data-note="${esc(noteTitle)}"
      data-ask-trash="${esc(askTrash)}" data-ask-archive="${esc(askArchive)}"
      data-desc-trash="${esc(t('settings:appearance.confirmTrashDesc'))}"
      data-desc-archive="${esc(t('settings:appearance.confirmArchiveDesc'))}"
      data-archived="${esc(t('notes:noteRow.archived'))}" data-trashed="${esc(t('notes:footerStats.trashed_one'))}"
      data-canceled="${esc(t('common:actions.cancel'))}" data-restored="${esc(t('shell:contextMenu.restore'))}">
      <div class="ex-note" style="display:grid;gap:2px;padding-block:6px">
        <label class="ex-task"><input type="checkbox" data-kind="trash" checked>${esc(askTrash)}</label>
        <label class="ex-task"><input type="checkbox" data-kind="archive" checked>${esc(askArchive)}</label>
      </div>
      <div class="ex-note" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0">
          <b>${esc(noteTitle)}</b>
          <span class="ex-badge" data-kind="badge" hidden></span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          <button type="button" class="ex-btn-sm" data-act="archive">${esc(t('shell:contextMenu.archive'))}</button>
          <button type="button" class="ex-btn-sm" data-act="trash">${esc(t('common:actions.delete'))}</button>
          <button type="button" class="ex-btn-sm" data-act="restore" hidden>${esc(t('shell:contextMenu.restore'))}</button>
        </div>
      </div>
      <div class="ex-note" data-kind="prompt" hidden aria-live="polite"
        style="display:grid;gap:10px;border-color:var(--tint);background:var(--tint-wash)">
        <div style="display:grid;gap:2px">
          <b data-kind="prompt-title" style="color:var(--ink)"></b>
          <span data-kind="prompt-desc" style="font-size:.88em;color:var(--ink-2)"></span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          <button type="button" class="ex-btn-sm" data-reply="confirm">${esc(t('common:actions.confirm'))}</button>
          <button type="button" class="ex-btn-sm" data-reply="cancel">${esc(t('common:actions.cancel'))}</button>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const askTrash = panel.querySelector<HTMLInputElement>('[data-kind="trash"]')!;
  const askArchive = panel.querySelector<HTMLInputElement>('[data-kind="archive"]')!;
  const badge = panel.querySelector<HTMLElement>('[data-kind="badge"]')!;
  const btnArchive = panel.querySelector<HTMLButtonElement>('[data-act="archive"]')!;
  const btnTrash = panel.querySelector<HTMLButtonElement>('[data-act="trash"]')!;
  const btnRestore = panel.querySelector<HTMLButtonElement>('[data-act="restore"]')!;
  const prompt = panel.querySelector<HTMLElement>('[data-kind="prompt"]')!;
  const promptTitle = panel.querySelector<HTMLElement>('[data-kind="prompt-title"]')!;
  const promptDesc = panel.querySelector<HTMLElement>('[data-kind="prompt-desc"]')!;
  let pending: 'archive' | 'trash' | null = null;

  function setMoved(kind: 'archive' | 'trash' | null, msg?: string) {
    pending = null;
    prompt.hidden = true;
    const moved = kind !== null;
    badge.hidden = !moved;
    btnArchive.hidden = moved;
    btnTrash.hidden = moved;
    btnRestore.hidden = !moved;
    if (moved) {
      badge.textContent = kind === 'trash' ? panel.dataset.trashed! : panel.dataset.archived!;
      badge.dataset.tone = kind === 'trash' ? 'warn' : 'ok';
      status.textContent = badge.textContent;
    } else if (msg) {
      status.textContent = msg;
    }
  }

  function trigger(kind: 'archive' | 'trash') {
    if (!btnRestore.hidden) setMoved(null);
    if (!(kind === 'trash' ? askTrash.checked : askArchive.checked)) return setMoved(kind);
    pending = kind;
    promptTitle.textContent = kind === 'trash' ? panel.dataset.askTrash! : panel.dataset.askArchive!;
    promptDesc.textContent = kind === 'trash' ? panel.dataset.descTrash! : panel.dataset.descArchive!;
    prompt.hidden = false;
    status.textContent = promptTitle.textContent;
  }

  btnArchive.addEventListener('click', () => trigger('archive'));
  btnTrash.addEventListener('click', () => trigger('trash'));
  btnRestore.addEventListener('click', () => setMoved(null, panel.dataset.restored!));
  panel.querySelector('[data-reply="confirm"]')!.addEventListener('click', () => { if (pending) setMoved(pending); });
  panel.querySelector('[data-reply="cancel"]')!.addEventListener('click', () => {
    pending = null; prompt.hidden = true; status.textContent = panel.dataset.canceled!;
  });
  [askTrash, askArchive].forEach(box => box.addEventListener('change', () => {
    pending = null; prompt.hidden = true; status.textContent = panel.dataset.note!;
  }));
  action.addEventListener('click', () => trigger('trash'));
}
