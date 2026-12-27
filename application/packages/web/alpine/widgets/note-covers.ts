import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M9 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3');

export function render(t: Translate) {
  const covers = [
    { id: 'lake', label: t('alpine.sampleLake'), src: '/onboarding/alpine-lake.webp', alt: t('alpine.lakeAlt') },
    { id: 'japan', label: t('alpineExamples.smart.title'), src: '/onboarding/japan.webp', alt: t('alpineExamples.smart.image') },
    { id: 'none', label: t('shell:noteOptionsMenu.noDate'), src: '', alt: '' },
  ];
  const views = [
    t('shell:listPrefs.chipCover'),
    t('settings:appearance.viewList'),
    t('settings:appearance.viewGrid'),
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.note-covers'),
    subtitle: t('shell:listPrefs.chipCover'),
    hint: `${covers[0]!.label} · ${views[0]}`,
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-cover">
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:listPrefs.chipCover'))}">
        ${covers.map((c, i) => `<button type="button" data-cover="${i}" data-src="${esc(c.src)}" data-alt="${esc(c.alt)}" aria-pressed="${i === 0}">${esc(c.label)}</button>`).join('')}
      </div>
      ${switcher(t('shell:listPrefs.layout'), views)}
      <div class="ex-note ex-cover-card" data-view="0">
        <img src="${covers[0]!.src}" alt="${esc(covers[0]!.alt)}" width="320" height="120" loading="lazy">
        <div class="ex-cover-body">
          <b>${esc(t('alpine.weekend'))}</b>
          <p>${esc(t('alpine.sampleTrip'))}</p>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-cover')!;
  const card = wrap.querySelector<HTMLElement>('.ex-cover-card')!;
  const img = card.querySelector('img')!;
  const coverBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-cover]'));
  const viewBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  let cIdx = 0;
  let vIdx = 0;

  function draw() {
    const cBtn = coverBtns[cIdx]!;
    coverBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === cIdx)));
    card.dataset.view = String(vIdx);
    const src = cBtn.dataset.src!;
    if (src) {
      img.hidden = false;
      img.src = src;
      img.alt = cBtn.dataset.alt!;
    } else {
      img.hidden = true;
    }
    status.textContent = `${cBtn.textContent} · ${viewBtns[vIdx]!.textContent}`;
  }

  coverBtns.forEach((b, i) => b.addEventListener('click', () => { cIdx = i; draw(); }));
  bindSwitcher(wrap, i => { vIdx = i; draw(); });
  action.addEventListener('click', () => {
    cIdx = (cIdx + 1) % coverBtns.length;
    draw();
  });
  draw();
}
