import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM12 4v16M5 10l2 2-2 2M8 15h2M15 9h3M15 12h4M15 15h2');

export function render(t: Translate, locale: string) {
  const markdown = t('settings:appearance.editorMarkdown');
  const formatted = t('settings:appearance.editorFormatted');
  const sample = [
    `# ${t('alpine.weekend')}`,
    `**${t('alpineExamples.ninja.picnic')}** · *${t('alpineExamples.ninja.name')}* · \`08:10\``,
    `- [x] ${t('alpine.tickets')}`,
    `- [ ] ${t('alpine.boots')}`,
  ].join('\n');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.rich-text-and-markdown'), subtitle: t('alpineExamples.markdown.file'),
    body: `<div class="ex-split" lang="${esc(locale)}">
      <div class="ex-note"><b class="ex-badge">${esc(markdown)}</b>
        <div class="ex-text"><textarea rows="6" maxlength="4000" dir="auto" aria-label="${esc(markdown)}">${esc(sample)}</textarea></div>
      </div>
      <div class="ex-note"><b class="ex-badge">${esc(formatted)}</b><div dir="auto"></div></div>
    </div>`,
    hint: t('shell:markdown.chipPreview'), action: formatted, actionIcon: icon(swapPath),
  });
}

function inline(target: HTMLElement, text: string) {
  let start = 0;
  for (const match of text.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g)) {
    const part = document.createElement(match[1] ? 'code' : match[2] ? 'strong' : 'em');
    part.textContent = match[1] ?? match[2] ?? match[3]!;
    target.append(text.slice(start, match.index), part);
    start = match.index + match[0].length;
  }
  target.append(text.slice(start));
}

export function mount({ root, status, action }: Controls) {
  const panes = root.querySelector<HTMLElement>('.ex-split')!;
  const source = panes.querySelector('textarea')!;
  const editor = panes.firstElementChild as HTMLElement;
  const formatted = panes.lastElementChild as HTMLElement;
  const preview = formatted.querySelector('div')!;
  const label = action.querySelector('span')!;
  const modes = [status.textContent, label.textContent, source.getAttribute('aria-label')];
  let mode = 0;

  function renderPreview() {
    preview.replaceChildren();
    for (const line of source.value.matchAll(/^(.+)$/gm)) {
      const text = line[0];
      const task = /^- \[([ xX])\]\s*/.exec(text);
      const heading = /^(#{1,6})\s+/.exec(text);
      const block = document.createElement(task ? 'label' : heading ? 'h' + heading[1]!.length : 'div');
      if (task) {
        block.className = 'ex-task';
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = task[1] !== ' ';
        const offset = line.index + 3;
        check.addEventListener('change', () => {
          source.setRangeText(check.checked ? 'x' : ' ', offset, offset + 1, 'preserve');
        });
        const caption = document.createElement('span');
        inline(caption, text.slice(task[0].length));
        if (!caption.textContent) check.setAttribute('aria-label', text);
        block.append(check, caption);
      } else {
        inline(block, text.slice(heading?.[0].length ?? 0));
      }
      preview.append(block);
    }
  }

  source.addEventListener('input', renderPreview);
  action.addEventListener('click', () => {
    mode = (mode + 1) % modes.length;
    panes.classList.toggle('ex-split', mode === 0);
    editor.hidden = mode === 1;
    formatted.hidden = mode === 2;
    status.textContent = modes[mode]!;
    label.textContent = modes[(mode + 1) % modes.length]!;
  });
  renderPreview();
}
