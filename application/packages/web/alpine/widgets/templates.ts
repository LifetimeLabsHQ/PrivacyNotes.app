import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M8 3h12v14h-3M4 7h12v14H4zM7 11h6M7 15h4');

export function render(t: Translate, locale: string) {
  const title = t('notes:templates.title');
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(2026, 9, 14));
  const examples = [
    [t('notes:templates.starter.meetingName'), t('alpineExamples.templates.topic'), t('alpine.weekend'), t('alpineExamples.templates.attendees')],
    [t('alpineExamples.templates.daily'), t('trackers:labels.focus'), t('alpine.maps'), t('shell:tagsRail.notes')],
    [t('alpineExamples.templates.trip'), t('alpineExamples.templates.destination'), t('alpineTour.board.trail'), t('notes:templates.starter.packingName')],
  ] as const;
  const caret = esc(t('notes:templates.tokenPreview.cursor'));
  return frame(t, {
    symbol, title, subtitle: t('notes:templates.fillTitle'), hint: '{{date}}',
    action: t('notes:templates.insertTemplate'), actionIcon: icon('M4 12h16M12 4v16'),
    body: `${switcher(title, examples.map(([name]) => name))}
      ${examples.map(([name, prompt, sample, section], i) => `<div class="ex-template" ${i ? 'hidden' : ''}>
        <label class="ex-layout-row"><span>${esc(prompt)}</span><span class="ex-text"><input dir="auto" value="${esc(sample)}" autocomplete="off"></span></label>
        <div class="ex-note ex-layout">
          <div><small>${esc(name)} · <time datetime="2026-10-14">${esc(date)}</time></small>
            <div><b dir="auto">${esc(sample)}</b></div></div>
          <div>${esc(section)} <strong hidden role="img" aria-label="${caret}" title="${caret}">|</strong></div>
        </div>
      </div>`).join('')}`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panels = Array.from(root.querySelectorAll<HTMLElement>('.ex-template'));
  let current = panels[0]!;

  function preview(inserted: boolean) {
    const input = current.querySelector('input')!;
    const caret = current.querySelector('strong')!;
    current.querySelector('b')!.textContent = input.value;
    caret.hidden = !inserted;
    current.querySelector('.ex-note')!.classList.toggle('ex-stamped', inserted);
    if (inserted) {
      status.dir = 'auto';
      status.textContent = caret.title;
      return;
    }
    const rtl = root.closest('[dir]')?.getAttribute('dir') === 'rtl';
    const token = document.createElement('bdi');
    token.dir = 'ltr';
    token.textContent = '{{date}}';
    const date = document.createElement('bdi');
    date.dir = rtl ? 'rtl' : 'ltr';
    date.textContent = current.querySelector('time')!.textContent ?? '';
    status.dir = rtl ? 'rtl' : 'ltr';
    status.replaceChildren(token, rtl ? ' ← ' : ' → ', date);
  }

  bindSwitcher(root, index => {
    panels.forEach((panel, i) => { panel.hidden = i !== index; });
    current = panels[index]!;
    preview(false);
  })(0);
  panels.forEach(panel => {
    const input = panel.querySelector('input')!;
    input.oninput = () => preview(false);
    input.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) preview(true);
    };
  });
  action.onclick = () => preview(true);
}
