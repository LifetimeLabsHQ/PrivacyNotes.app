import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0');
const photoPlace = 'Kandersteg';

export function render(t: Translate, locale: string) {
  const date = new Date(2026, 6, 18).toLocaleDateString(locale, { dateStyle: 'medium' });
  return frame(t, {
    symbol, title: t('alpineFeatures.name.location-tagging'), subtitle: `${t('notes:newMenu.journal')} · ${date}`,
    hint: `46.498° N, 7.674° E · ${photoPlace}`, action: t('alpineExamples.locTag.usePhoto'), actionIcon: symbol,
    body: `<div class="ex-loctag">
      <div class="ex-note">
        <b>${esc(t('alpine.weekend'))}</b>
        <div class="ex-chips" aria-live="polite">
          <button type="button" hidden aria-label="${esc(t('notes:location.remove'))}">${symbol}<bdi></bdi> ×</button>
        </div>
        <p>${esc(t('alpine.trip'))}</p>
        <img src="/onboarding/alpine-lake.webp" loading="lazy" alt="${esc(t('alpine.lakeAlt'))}">
      </div>
      <label class="ex-text">${symbol}<input dir="auto" maxlength="80" autocomplete="off" placeholder="${esc(t('notes:location.add'))}" aria-label="${esc(t('notes:location.title'))}"></label>
      <div class="ex-chips">${['Bern', 'Interlaken'].map(place => `<button type="button" aria-pressed="false">${place}</button>`).join('')}</div>
      <small>${esc(t('alpineExamples.locTag.tiles'))}</small>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-loctag')!;
  const input = box.querySelector('input')!;
  const pill = box.querySelector('button')!;
  const label = pill.querySelector('bdi')!;
  const places = box.querySelectorAll<HTMLButtonElement>('[aria-pressed]');
  status.dir = 'ltr';

  function select(place: string) {
    label.textContent = place;
    pill.hidden = !place;
    places.forEach(button => button.setAttribute('aria-pressed', String(button.textContent === place)));
    action.setAttribute('aria-pressed', String(place === photoPlace));
  }
  function pick(place: string) {
    input.value = '';
    select(label.textContent === place ? '' : place);
  }
  input.oninput = () => select(input.value.trim());
  places.forEach(button => { button.onclick = () => pick(button.textContent!); });
  action.onclick = () => pick(photoPlace);
  pill.onclick = () => {
    pick('');
    input.focus();
  };
  select('');
}
