import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 7V4h16v3M12 4v16M8 20h8');

const colors = {
  blue: 'light-dark(#1458ad, #91c7ff)',
  purple: 'light-dark(#7829a6, #daaeff)',
  green: 'light-dark(#086646, #74e5b9)',
};

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.text-formatting');
  function tool(key: string, label: string, glyph: string) {
    return `<button type="button" value="${key}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="false">${glyph}</button>`;
  }
  return frame(t, {
    symbol, title, subtitle: t('alpine.tryTyping'), hint: t('editor:insertGroup.format'),
    action: t('common:actions.next'), actionIcon: icon(swapPath),
    body: `<div class="ex-tfmt ex-layout" lang="${esc(locale)}">
      <div class="ex-chips" role="group" aria-label="${esc(title)}">
        ${tool('bold', t('editor:toolbar.bold'), '<strong>B</strong>')}
        ${tool('italic', t('editor:toolbar.italic'), '<i>I</i>')}
        ${tool('highlight', t('editor:toolbar.highlight'), '<mark>A</mark>')}
        ${tool('superscript', t('editor:toolbar.superscript'), 'x²')}
        ${tool('subscript', t('editor:toolbar.subscript'), 'x₂')}
        ${tool('quote', t('editor:toolbar.quote'), '“ ”')}
        ${tool('left', t('editor:align.left'), icon('M4 5h16M4 12h10M4 19h16'))}
        ${tool('center', t('editor:align.center'), icon('M4 5h16M7 12h10M4 19h16'))}
        ${tool('right', t('editor:align.right'), icon('M4 5h16M10 12h10M4 19h16'))}
      </div>
      <div class="ex-chips" role="group" aria-label="${esc(t('editor:toolbar.textColor'))}">
        <span>${esc(t('editor:toolbar.textColor'))}</span>
        ${Object.entries(colors).map(([key, color]) => tool(key, t('editor:color.names.' + key), `<span style="color:${color}">●</span>`)).join('')}
      </div>
      <div class="ex-note"><span contenteditable="plaintext-only" role="textbox" aria-label="${esc(title)}">${esc(t('alpineExamples.voice.text'))}</span>
        <div dir="ltr">H<span>2</span>O · E = mc<span>2</span></div>
      </div>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-tfmt')!;
  const note = box.querySelector<HTMLElement>('.ex-note')!;
  const text = note.querySelector('span')!;
  const digits = note.querySelectorAll<HTMLElement>('div span');
  const buttons = Array.from(box.querySelectorAll('button'));
  const align = ['left', 'center', 'right'];
  const palette = Object.keys(colors);
  const presets = [['bold', 'blue', 'center', 'superscript'], ['italic', 'quote', 'green', 'left', 'subscript'], ['highlight', 'purple', 'right']];
  const hint = status.textContent;
  let active = new Set<string>();
  let next = 0;

  function paint() {
    const has = (key: string) => active.has(key);
    for (const button of buttons) button.setAttribute('aria-pressed', String(has(button.value)));
    note.style.textAlign = align.find(has) ?? '';
    note.style.borderInlineStart = has('quote') ? '4px solid var(--tint)' : '';
    note.style.color = Object.entries(colors).find(([key]) => has(key))?.[1] ?? '';
    text.style.fontWeight = has('bold') ? '750' : '';
    text.style.fontStyle = has('italic') ? 'italic' : '';
    text.style.backgroundColor = has('highlight') ? 'light-dark(#ffe68c, #615023)' : '';
    digits[0]!.style.verticalAlign = has('subscript') ? 'sub' : '';
    digits[1]!.style.verticalAlign = has('superscript') ? 'super' : '';
    status.textContent = buttons.filter(button => has(button.value)).map(button => button.title).join(' · ') || hint;
  }
  for (const button of buttons) {
    button.onclick = () => {
      const key = button.value;
      if (!active.delete(key)) {
        for (const group of [align, palette]) {
          if (group.includes(key)) for (const other of group) active.delete(other);
        }
        active.add(key);
      }
      paint();
    };
  }
  action.onclick = () => {
    active = new Set(presets[next]);
    next = (next + 1) % presets.length;
    paint();
  };
}
