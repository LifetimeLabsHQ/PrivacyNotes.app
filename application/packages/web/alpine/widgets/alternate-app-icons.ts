import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4M6 16l5-9 3 6 2-3 3 6z');

function tile(color: string, art: string) {
  return `<svg width="32" height="32" viewBox="0 0 48 48" aria-hidden="true" fill="white"><rect width="48" height="48" rx="11" fill="${color}"/>${art}</svg>`;
}

export function render(t: Translate, locale: string) {
  const choices = [
    ['Alpine', tile('#2562c7', '<circle cx="34" cy="13" r="4" fill="#ffdc84"/><path d="M4 34 20 9l9 15 4-6 11 16z"/><path fill="#97dcfa" d="m11 34 9-14 4 6 3-2 6 10zM14 37h20l-10 4z"/>')],
    [t('looks:icons.calculator'), tile('#253142', '<rect x="9" y="7" width="30" height="10" rx="3" fill="#c6e4de"/><path stroke="white" stroke-width="3" d="M9 25h10m-5-5v10m-5 6h10m9-11h10"/><circle cx="33" cy="36" r="6" fill="#ffa536"/><path stroke="#253142" stroke-width="2" d="M30 34h6m-6 4h6"/>')],
    [t('settings:system.appIcon.weatherName'), tile('#328cdb', '<circle cx="18" cy="18" r="10" fill="#ffda60"/><path d="M13 38a7 7 0 1 1 2-14 11 11 0 0 1 21 2 6 6 0 0 1 0 12z"/>')],
    [t('settings:system.appIcon.tintedDesc'), tile('#202124', '<path fill="none" stroke="white" stroke-width="3" d="M13 10h22v28H13zM18 18h12m-12 6h12m-12 6h7"/>')],
    [t('landing:canvas.moodNoteTitle'), tile('#eab67f', '<path fill="#a55233" d="M9 10h27v30H9z"/><path fill="#fff3d6" d="M12 7h27v30H12z"/><path stroke="#a55233" stroke-width="2" d="M17 15h17m-17 6h17m-17 6h11"/>')],
  ] as const;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.alternate-app-icons'), subtitle: t('alpineExamples.appIcons.name'),
    body: `<div class="ex-aicons ex-layout" lang="${esc(locale)}">
      <div class="ex-note"><span>${choices[0][1]}</span><b translate="no">PrivacyNotes</b></div>
      <div class="ex-chips" role="group" aria-label="${esc(t('settings:system.appIconTitle'))}">
        ${choices.map(([name, svg], i) => `<button type="button" aria-pressed="${i === 0}">${svg}${esc(name)}</button>`).join('')}
      </div></div>`,
    hint: choices[0][0], action: t('common:actions.next'), actionIcon: icon(swapPath),
  });
}

export function mount({ root, status, action }: Controls) {
  const preview = root.querySelector('.ex-aicons .ex-note span')!;
  const buttons = root.querySelectorAll<HTMLButtonElement>('.ex-aicons button');
  let index = 0;
  function select(i: number) {
    index = i;
    buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(j === i)));
    preview.replaceChildren(buttons[i]!.querySelector('svg')!.cloneNode(true));
    status.textContent = buttons[i]!.textContent;
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => select(i)));
  action.addEventListener('click', () => select((index + 1) % buttons.length));
}
