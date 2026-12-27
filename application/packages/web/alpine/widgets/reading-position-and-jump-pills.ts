import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 4v16m-4-4 4 4 4-4m-8-8 4-4 4 4');
const downPath = 'M6 9l6 6 6-6';
const upPath = 'M6 15l6-6 6 6';

export function render(t: Translate, locale: string) {
  const formatted = t('settings:appearance.editorFormatted');
  const markdown = t('settings:appearance.editorMarkdown');
  const top = t('editor:formatBar.positionTop');
  const goEnd = t('notes:footer.goToEnd');
  const goTop = t('notes:footer.goToTop');
  const sections = [
    { label: top, heading: t('alpine.weekend'), body: t('alpine.trip'), md: `# ${t('alpine.weekend')}\n${t('alpine.trip')}` },
    { label: t('editor:align.center'), heading: t('alpineTour.board.trail'), body: t('alpine.sampleTrip'), md: `## ${t('alpineTour.board.trail')}\n- [x] ${t('alpine.tickets')}\n- [ ] ${t('alpine.boots')}` },
    { label: t('editor:doodle.end'), heading: t('alpineTour.board.cabin'), body: t('alpineTour.vault.address'), md: `## ${t('alpineTour.board.cabin')}\n> ${t('alpineTour.vault.address')}` },
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.reading-position-and-jump-pills'),
    subtitle: t('settings:appearance.reopenLastOpenTitle'),
    hint: `${formatted} · ${top}`,
    action: goEnd,
    actionIcon: icon(downPath),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-fmt="${esc(formatted)}" data-md="${esc(markdown)}"
      data-go-end="${esc(goEnd)}" data-go-top="${esc(goTop)}">
      ${switcher(formatted, [formatted, markdown])}
      <div class="ex-chips" role="group" aria-label="${esc(t('common:palette.groups.goTo'))}">
        ${sections.map((s, i) => `<button type="button" data-jump="${i}" aria-pressed="${i === 0}">${esc(s.label)}</button>`).join('')}
      </div>
      <div class="ex-bar" aria-hidden="true"><span data-progress style="width:20%"></span></div>
      <div class="ex-note" data-scroll style="max-height:9.5rem;overflow-y:auto;display:grid;gap:10px;min-width:0">
        ${sections.map((s, i) => `<section data-sec="${i}" style="padding:8px 10px;border-radius:8px;border-inline-start:3px solid transparent;display:grid;gap:4px">
          <div data-fmt>
            <b style="display:block;color:var(--ink)">${esc(s.heading)}</b>
            <p style="margin:3px 0 0;color:var(--ink-2);font-size:.9em">${esc(s.body)}</p>
          </div>
          <pre data-md hidden style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:500 .84em/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ink-2)"><bdi dir="ltr">${esc(s.md)}</bdi></pre>
        </section>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const scroller = wrap.querySelector<HTMLElement>('[data-scroll]')!;
  const sections = Array.from(scroller.querySelectorAll<HTMLElement>('[data-sec]'));
  const pills = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-jump]'));
  const progress = wrap.querySelector<HTMLElement>('[data-progress]')!;
  const actionLabel = action.querySelector('span')!;
  const actionPath = action.querySelector('path')!;
  const modes = [wrap.dataset.fmt!, wrap.dataset.md!];
  const pcts = ['20%', '58%', '100%'];
  let mode = 0;
  let active = 0;

  function sync(scrollTo: boolean) {
    pills.forEach((pill, i) => pill.setAttribute('aria-pressed', String(i === active)));
    sections.forEach((sec, i) => {
      const on = i === active;
      sec.style.borderInlineStartColor = on ? 'var(--tint)' : 'transparent';
      sec.style.background = on ? 'var(--tint-wash)' : 'transparent';
      sec.querySelector<HTMLElement>('[data-fmt]')!.hidden = mode !== 0;
      sec.querySelector<HTMLElement>('[data-md]')!.hidden = mode !== 1;
    });
    if (scrollTo) scroller.scrollTop = sections[active]!.offsetTop - scroller.offsetTop;
    progress.style.width = pcts[active]!;
    const atEnd = active === sections.length - 1;
    actionLabel.textContent = atEnd ? wrap.dataset.goTop! : wrap.dataset.goEnd!;
    actionPath.setAttribute('d', atEnd ? upPath : downPath);
    status.textContent = `${modes[mode]} · ${pills[active]!.textContent}`;
  }

  bindSwitcher(wrap, i => { mode = i; sync(true); });
  pills.forEach((pill, i) => pill.addEventListener('click', () => { active = i; sync(true); }));
  scroller.addEventListener('scroll', () => {
    const pos = scroller.scrollTop + 24;
    let nearest = 0;
    sections.forEach((sec, i) => { if (sec.offsetTop - scroller.offsetTop <= pos) nearest = i; });
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) nearest = sections.length - 1;
    if (nearest !== active) { active = nearest; sync(false); }
  });
  action.addEventListener('click', () => {
    active = active === sections.length - 1 ? 0 : sections.length - 1;
    sync(true);
  });
  sync(false);
}
