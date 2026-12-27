import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM12 4v16');

export function render(t: Translate) {
  const left = { title: t('alpine.weekend'), body: t('alpine.sampleTrip') };
  const right = { title: t('alpineExamples.ninja.name'), body: t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '') };
  const pane = (title: string, body: string) => `<div class="ex-note ex-sbs-pane">
    <b>${esc(title)}</b>
    <label class="ex-text"><textarea rows="3" dir="auto" spellcheck="false" aria-label="${esc(title)}">${esc(body)}</textarea></label>
  </div>`;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.side-by-side-editing'),
    subtitle: t('notes:editor.splitView'),
    hint: `${left.title} · ${right.title}`,
    action: t('notes:editor.swapSides'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-split ex-sbs">${pane(left.title, left.body)}${pane(right.title, right.body)}</div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const split = root.querySelector<HTMLElement>('.ex-sbs')!;

  function update() {
    const titles = Array.from(split.querySelectorAll('b'), b => b.textContent);
    status.textContent = titles.join(' · ');
  }

  action.addEventListener('click', () => {
    split.append(split.firstElementChild!);
    update();
  });
  update();
}
