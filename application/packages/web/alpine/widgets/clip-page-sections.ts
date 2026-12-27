import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M8 5H4v14h4M16 5h4v14h-4M8 9h8M8 13h5');

export function render(t: Translate, locale: string) {
  const sections = t('shell:spaces.sectionsHeading');
  const parts = [
    [t('alpineExamples.ninja.name'), t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '')],
    [t('heroApp.canvas.b3'), t('alpineExamples.markdown.boots'), t('alpineExamples.kanban.snacks')],
    [t('alpineTour.board.trail'), '6.4 km · 2 h · ↑ 320 m'],
    [t('shell:contacts.groupRelated'), t('alpineExamples.pdf.route')],
  ] as const;
  return frame(t, {
    symbol, title: t('shell:extensionConnect.clips'), subtitle: t('alpineFeatures.name.clip-page-sections'),
    hint: sections, action: t('notes:selection.selectAll'), actionIcon: icon('M4 12h16M12 4v16'),
    body: `<div class="ex-split ex-clip" lang="${esc(locale)}" data-remove="${esc(t('common:actions.remove'))}">
      <div class="ex-chips" role="group" aria-label="${esc(sections)}">
        ${parts.map(([title, ...lines], i) => `<button type="button" aria-pressed="${i === 0 || i === 2}">
          <span><b>${esc(title)}</b>${lines.map(line => `<br><span>${esc(line)}</span>`).join('')}</span>
          <span class="ex-badge" aria-hidden="true"></span>
        </button>`).join('')}
      </div>
      <div class="ex-note"><b>${esc(t('shell:markdown.title'))}</b><pre dir="auto"></pre></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const clip = root.querySelector<HTMLElement>('.ex-clip')!;
  const buttons = clip.querySelectorAll('button');
  const preview = clip.querySelector('pre')!;
  const label = action.querySelector('span')!;
  const selectAll = label.textContent, sections = status.textContent;
  const related = buttons[3]!.querySelector('b')!.textContent;
  const number = new Intl.NumberFormat(clip.lang);
  function update() {
    const blocks: string[] = [];
    buttons.forEach((button, i) => {
      const badge = button.querySelector<HTMLElement>('.ex-badge')!;
      badge.hidden = button.getAttribute('aria-pressed') !== 'true';
      if (badge.hidden) return;
      const content = button.firstElementChild!;
      const lines = Array.from(content.querySelectorAll('span'));
      const body = lines.map(node => (i === 1 ? '- ' : '') + node.textContent).join('\n');
      blocks.push(`${i ? '##' : '#'} ${content.querySelector('b')!.textContent}\n\n${body}`);
      badge.textContent = number.format(blocks.length);
    });
    const markdown = blocks.join('\n\n');
    preview.textContent = markdown;
    status.textContent = `${sections} ${number.format(blocks.length)}/${number.format(buttons.length)} · ${formatBytes(new TextEncoder().encode(markdown).length)}`;
    const all = blocks.length === buttons.length;
    label.textContent = all ? `${clip.dataset.remove} · ${related}` : selectAll;
    action.querySelector('path')!.setAttribute('d', all ? 'M4 12h16' : 'M4 12h16M12 4v16');
  }
  buttons.forEach(button => button.onclick = () => {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
    update();
  });
  action.onclick = () => {
    const all = !clip.querySelector('[aria-pressed="false"]');
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(!all || i < 3)));
    update();
  };
  update();
}
