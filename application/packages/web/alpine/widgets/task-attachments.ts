import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, type Controls, type Translate } from '../widgetParts.ts';

const clipPath = 'M21 11.5 11.5 21a6 6 0 0 1-8.5-8.5L13 2.5a4 4 0 0 1 5.7 5.7L9 18a2 2 0 0 1-2.8-2.8L15 6.5';
export const symbol = icon(clipPath);

export function render(t: Translate, locale: string) {
  const imgAlt = t('alpine.lakeAlt');
  const noteTitle = t('alpineExamples.ninja.name');
  const noteSnippet = t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.task-attachments'),
    subtitle: t('shell:tagsRail.files'),
    hint: '3',
    action: t('common:actions.next'),
    actionIcon: symbol,
    body: `<div class="ex-tatt" lang="${esc(locale)}">
      <div class="ex-note">
        ${task(t('alpine.weekend'))}
        <div class="ex-chips" role="group" aria-label="${esc(t('shell:tagsRail.files'))}">
          <button type="button" data-att="0" aria-pressed="true">${esc(t('alpine.sampleLake'))}.webp</button>
          <button type="button" data-att="1" aria-pressed="false">Kandersteg.pdf</button>
          <button type="button" data-att="2" aria-pressed="false">${esc(noteTitle)}</button>
        </div>
      </div>
      <div class="ex-note ex-tatt-preview">
        <div data-pane="0"><img src="/onboarding/alpine-lake.webp" width="240" height="128" loading="lazy" alt="${esc(imgAlt)}"><small>${esc(imgAlt)}</small></div>
        <div data-pane="1" hidden><b>Kandersteg.pdf</b><p>${esc(t('alpineExamples.pdf.route'))}</p></div>
        <div data-pane="2" hidden><b>${esc(noteTitle)}</b><p>${esc(noteSnippet)}</p></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-tatt')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-att]'));
  const panes = Array.from(wrap.querySelectorAll<HTMLElement>('[data-pane]'));
  const fmt = new Intl.NumberFormat(wrap.lang);
  let active = 0;

  function draw() {
    chips.forEach((b, i) => b.setAttribute('aria-pressed', String(i === active)));
    panes.forEach((p, i) => { p.hidden = i !== active; });
    status.textContent = `${fmt.format(active + 1)} / ${fmt.format(chips.length)} · ${chips[active]!.textContent}`;
  }

  chips.forEach((b, i) => b.addEventListener('click', () => { active = i; draw(); }));
  action.addEventListener('click', () => {
    active = (active + 1) % chips.length;
    draw();
  });
  draw();
}
