import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const dropPath = 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M12 12v6m-3-3 3-3 3 3';
export const symbol = icon(dropPath);

function stripTags(text: string) {
  let out = '';
  let inside = false;
  for (const ch of text) {
    if (ch === '<') inside = true;
    else if (ch === '>') inside = false;
    else if (!inside) out += ch;
  }
  return out;
}

export function render(t: Translate, locale: string) {
  const items = [
    {
      file: 'notes.md',
      kind: t('shell:tagsRail.markdown'),
      heading: t('notes:importStore.title'),
      desc: stripTags(t('notes:importStore.bodySingle')).replace('{{filename}}', 'notes.md'),
      primary: t('notes:importStore.confirm'),
      secondary: t('notes:importStore.backupCancel'),
    },
    {
      file: 'vault.pnbackupz',
      kind: t('notes:settings.backupLabel'),
      heading: t('notes:importStore.backupTitle'),
      desc: stripTags(t('notes:importStore.backupBody')).replace('{{filename}}', 'vault.pnbackupz'),
      primary: t('notes:importStore.backupConfirm'),
      secondary: t('notes:importStore.backupCancel'),
    },
    {
      file: 'archive.zip',
      kind: t('shell:fileTypes.archive'),
      heading: t('importExport:shell.importTitle'),
      desc: t('importExport:footer.importNote'),
      primary: t('notes:importStore.cancel'),
      secondary: t('shell:importPrompt.notes'),
    },
    {
      file: 'receipt.pdf',
      kind: t('shell:fileTypes.pdf'),
      heading: t('shell:markdown.saveToNotes'),
      desc: t('importExport:footer.importNote'),
      primary: t('shell:markdown.saveToNotes'),
      secondary: t('notes:importStore.backupCancel'),
    },
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.smart-file-import-prompts'),
    subtitle: t('notes:importStore.title'),
    hint: items[0]!.primary,
    action: items[0]!.primary,
    actionIcon: icon('M5 12l4 4L19 6'),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-widget-box="smart-drop"
      data-saved="${esc(t('shell:shareInbox.saved'))}">
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:filesList.filterFiles'))}">
        ${items.map((item, i) => `<button type="button" data-kind="${i}" aria-pressed="${i === 0}"
          data-file="${esc(item.file)}" data-label="${esc(item.kind)}"
          data-heading="${esc(item.heading)}" data-desc="${esc(item.desc)}"
          data-primary="${esc(item.primary)}" data-secondary="${esc(item.secondary)}">
          <bdi dir="ltr">${esc(item.file)}</bdi>
        </button>`).join('')}
      </div>
      <div class="ex-note" style="display:grid;gap:8px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
          <strong data-heading style="color:var(--ink)">${esc(items[0]!.heading)}</strong>
          <span class="ex-badge" data-kind-badge>${esc(items[0]!.kind)}</span>
        </div>
        <p data-desc style="margin:0;font-size:.9em;color:var(--ink-2)">${esc(items[0]!.desc)}</p>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
          <button type="button" class="ex-btn-sm" data-choice="primary" style="border-color:var(--tint);background:var(--tint-wash);color:var(--tint-ink)">${esc(items[0]!.primary)}</button>
          <button type="button" class="ex-btn-sm" data-choice="secondary">${esc(items[0]!.secondary)}</button>
          <span class="ex-badge" data-tone="ok" data-result hidden></span>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('[data-widget-box="smart-drop"]')!;
  const chips = Array.from(box.querySelectorAll<HTMLButtonElement>('[data-kind]'));
  const heading = box.querySelector<HTMLElement>('[data-heading]')!;
  const badge = box.querySelector<HTMLElement>('[data-kind-badge]')!;
  const desc = box.querySelector<HTMLElement>('[data-desc]')!;
  const primary = box.querySelector<HTMLButtonElement>('[data-choice="primary"]')!;
  const secondary = box.querySelector<HTMLButtonElement>('[data-choice="secondary"]')!;
  const result = box.querySelector<HTMLElement>('[data-result]')!;
  const actionLabel = action.querySelector('span')!;
  let active = 0;
  let applied = false;

  function show(index: number) {
    active = index;
    applied = false;
    const chip = chips[index]!;
    chips.forEach((c, i) => c.setAttribute('aria-pressed', String(i === index)));
    heading.textContent = chip.dataset.heading!;
    badge.textContent = chip.dataset.label!;
    desc.textContent = chip.dataset.desc!;
    primary.textContent = chip.dataset.primary!;
    secondary.textContent = chip.dataset.secondary!;
    result.hidden = true;
    actionLabel.textContent = chip.dataset.primary!;
    status.textContent = `${chip.dataset.file} - ${chip.dataset.primary}`;
  }

  function apply(choice: string) {
    applied = true;
    const file = chips[active]!.dataset.file!;
    result.textContent = box.dataset.saved!;
    result.hidden = false;
    status.textContent = `${choice} (${file})`;
  }

  chips.forEach((chip, i) => chip.addEventListener('click', () => show(i)));
  primary.addEventListener('click', () => apply(primary.textContent!));
  secondary.addEventListener('click', () => apply(secondary.textContent!));
  action.addEventListener('click', () => {
    if (!applied) apply(primary.textContent!);
    else show((active + 1) % chips.length);
  });
}
