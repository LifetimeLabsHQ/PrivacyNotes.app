import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M9 5H5v14h14v-4M9 12l4 4L22 5');

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.link-cleanup');
  const hub = t('alpineTour.board.trip');
  const create = t('notes:createNote.confirm');
  const link = t('alpineExamples.linkCleanup.link');
  const missing = t('alpineExamples.linkCleanup.missing');
  const isolated = t('alpineExamples.linkCleanup.isolated');
  const fmt = new Intl.NumberFormat(locale);
  function row(name: string, refs: number) {
    const detail = refs ? t('notes:connections.linkedFrom') : t('alpineFeatures.name.note-links');
    const label = refs ? create : link;
    return `<div class="ex-chips">
      <div><b>${esc(refs ? `[[${name}]]` : name)}</b><br><small>${esc(detail)} · ${fmt.format(refs)}</small></div>
      <button type="button" aria-label="${esc(label)} · ${esc(name)}">${esc(label)}</button>
      <span class="ex-badge" data-tone="ok" hidden>${esc(refs ? t('notes:noteRow.created') : `→ [[${hub}]]`)}</span>
    </div>`;
  }
  return frame(t, {
    symbol, title, subtitle: hub, hint: missing, action: create, actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-lclean" lang="${esc(locale)}">
      ${switcher(title, [missing, isolated])}
      <div class="ex-note ex-rows">${row(t('heroApp.canvas.b3'), 3)}${row(t('alpineTour.board.cabin'), 2)}</div>
      <div class="ex-note ex-rows" hidden>${row(t('alpineTour.board.trail'), 0)}${row(t('alpineExamples.kanban.tickets'), 0)}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-lclean')!;
  const fmt = new Intl.NumberFormat(box.lang);
  const tabs = box.querySelectorAll('button[aria-pressed]');
  const names = Array.from(tabs, tab => tab.textContent);
  const panels = box.querySelectorAll<HTMLElement>('.ex-rows');
  const select = bindSwitcher(box, active => {
    panels.forEach((panel, i) => {
      panel.hidden = active !== i;
      const pending = panel.querySelectorAll<HTMLButtonElement>('button:not([hidden])');
      const tab = tabs[i]!;
      tab.textContent = `${names[i]} · ${fmt.format(pending.length)}`;
      if (panel.hidden) return;
      status.textContent = tab.textContent;
      action.querySelector('span')!.textContent = panel.querySelector('button')!.textContent;
      action.disabled = !pending.length;
      action.onclick = () => pending[0]?.click();
    });
  });
  panels.forEach((panel, i) => {
    panel.querySelectorAll('button').forEach(button => {
      button.onclick = () => {
        button.hidden = true;
        button.parentElement!.querySelector<HTMLElement>('.ex-badge')!.hidden = false;
        if (i === 1) button.parentElement!.querySelector('small')!.hidden = true;
        select(i);
      };
    });
  });
  select(0);
}
