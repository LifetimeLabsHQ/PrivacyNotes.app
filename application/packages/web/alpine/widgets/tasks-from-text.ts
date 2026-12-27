import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18M3 10h12M3 17l3 3 5-6M14 18h7');

export function render(t: Translate, locale: string) {
  const lines = [t('alpine.tickets'), t('alpine.boots'), t('alpineTour.live.jacket'), t('alpineTour.live.water')];
  const plain = t('settings:appearance.copyFormatPlain');
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(2026, 9, 12, 12));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.tasks-from-text'), subtitle: t('alpineExamples.kanban.title'),
    hint: plain, action: t('alpineExamples.convert.tasks'), actionIcon: icon(swapPath),
    body: `<div class="ex-convert ex-note" data-back="${esc(t('alpineExamples.convert.back'))}"
      data-completed="${esc(t('editor:completedTasks.title'))}" data-locale="${esc(locale)}">
      <div class="ex-text"><textarea rows="4" dir="auto" aria-label="${esc(plain)}">${esc(lines.join('\n'))}</textarea></div>
      <div class="ex-rows" hidden></div>
      <template><div class="ex-list-row">${task('')}
        <time class="ex-badge" data-tone="ok" datetime="2026-10-12" hidden>${esc(stamp)}</time>
        <button type="button" class="ex-badge" title="${esc(t('shell:taskPriority.edit'))}"
          data-high="${esc(t('shell:taskPriority.level.1'))}">${esc(t('alpineExamples.convert.normal'))}</button>
      </div></template>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-convert')!;
  const editor = box.querySelector<HTMLElement>('.ex-text')!;
  const input = box.querySelector('textarea')!;
  const list = box.querySelector<HTMLElement>('.ex-rows')!;
  const template = box.querySelector('template')!;
  const label = action.querySelector('span')!;
  const convert = label.textContent;
  const plain = status.textContent;
  const number = new Intl.NumberFormat(box.dataset.locale);

  function progress() {
    const checked = list.querySelectorAll('input:checked').length;
    status.textContent = `${number.format(checked)} / ${number.format(list.childElementCount)} · ${box.dataset.completed}`;
  }

  input.oninput = () => { action.disabled = !input.value.trim(); };
  action.onclick = () => {
    if (editor.hidden) {
      list.hidden = true;
      editor.hidden = false;
      label.textContent = convert;
      status.textContent = plain;
      input.focus();
      return;
    }

    list.replaceChildren();
    for (const line of input.value.split('\n')) {
      if (!line.trim()) continue;
      const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
      const text = row.querySelector('span')!;
      text.dir = 'auto';
      text.textContent = line.trim();
      const check = row.querySelector('input')!;
      const stamp = row.querySelector('time')!;
      check.onchange = () => {
        stamp.hidden = !check.checked;
        progress();
      };
      const badge = row.querySelector('button')!;
      const normal = badge.textContent;
      function updatePriority(high: boolean) {
        badge.dataset.tone = high ? 'warn' : '';
        badge.textContent = high ? badge.dataset.high! : normal;
        badge.setAttribute('aria-label', `${badge.textContent} · ${badge.title} · ${text.textContent}`);
      }
      updatePriority(false);
      badge.onclick = () => updatePriority(badge.dataset.tone !== 'warn');
      list.append(row);
    }
    editor.hidden = true;
    list.hidden = false;
    label.textContent = box.dataset.back!;
    progress();
    list.querySelector('input')?.focus();
  };
}
