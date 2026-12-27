import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const cut = 'M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 8l13 13M8 16 21 3';
export const symbol = icon(cut);

export function render(t: Translate, locale: string) {
  const paragraphs = [
    t('alpine.sampleTrip'),
    t('alpineExamples.burn.note'),
    t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''),
  ];
  const part = (n: number) => esc(t('alpineExamples.split.part').replace('{{number}}', n.toLocaleString(locale)));
  const split = t('notes:split.action');
  return frame(t, {
    symbol, title: t('alpine.weekend'), subtitle: t('alpineFeatures.name.split-a-long-note'),
    hint: t('editor:vim.settings.ref.move'), action: split, actionIcon: symbol,
    body: `<div class="ex-draft" lang="${esc(locale)}" data-undo="${esc(t('notes:editor.undo'))}">
      <div class="ex-note">${paragraphs.map((text, i) => `${i ? `<button type="button" aria-pressed="${i === 1}"
        aria-label="${esc(split)} · ${esc(text)}">${symbol}</button>` : ''}<div>${esc(text)}</div>`).join('')}</div>
      <div class="ex-split" hidden>
        <div class="ex-note"><b>${part(1)}</b><div class="ex-chips"><button type="button">[[${part(2)}]]</button></div></div>
        <div class="ex-note" tabindex="-1"><b>${part(2)}</b></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-draft')!;
  const draft = box.querySelector<HTMLElement>('.ex-note')!;
  const points = draft.querySelectorAll('button');
  const paragraphs = draft.querySelectorAll('div');
  const cards = box.querySelector<HTMLElement>('.ex-split')!;
  const link = cards.querySelector<HTMLElement>('.ex-chips')!;
  const second = cards.querySelector<HTMLElement>('[tabindex]')!;
  const label = action.querySelector('span')!;
  const split = label.textContent, hint = status.textContent;
  let at = 1;
  points.forEach((point, i) => {
    point.onclick = () => {
      at = i + 1;
      points.forEach(button => button.setAttribute('aria-pressed', String(button === point)));
    };
  });
  link.querySelector('button')!.onclick = () => second.focus();
  action.onclick = () => {
    const divide = cards.hidden;
    paragraphs.forEach((paragraph, i) => {
      if (!divide) draft.insertBefore(paragraph, points[i] ?? null);
      else if (i < at) link.before(paragraph);
      else second.append(paragraph);
    });
    draft.hidden = divide;
    cards.hidden = !divide;
    status.textContent = divide ? link.textContent : hint;
    label.textContent = divide ? box.dataset.undo! : split;
    action.querySelector('path')!.setAttribute('d', divide ? 'M4 10l5-5M4 10l5 5M4 10h10a6 6 0 0 1 6 6v3' : cut);
  };
}
