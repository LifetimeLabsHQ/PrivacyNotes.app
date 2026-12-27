import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindCopy, bindSwitcher, frame, icon, personPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon(personPath);

const countries = [
  ['CH', ['Nina', 'Luca', 'Mara'], ['Keller', 'Frey', 'Vogel'], 'Wolkenweg', 'Bern'],
  ['DE', ['Felix', 'Lea', 'Jonas'], ['Winter', 'Bauer', 'Klein'], 'Mondgasse', 'Leipzig'],
  ['JP', ['Hana', 'Ren', 'Yui'], ['Ito', 'Sato', 'Mori'], 'Hoshimachi', 'Kyoto'],
  ['US', ['Eli', 'June', 'Sam'], ['Reed', 'Lane', 'Brooks'], 'Cloudberry Way', 'Portland'],
] as const;

export function render(t: Translate, locale: string) {
  const regions = new Intl.DisplayNames(locale, { type: 'region' });
  const fields = ['shell:vaultItem.fieldName', 'auth:loginForm.modeUsername', 'auth:loginForm.usernameAlias',
    'shell:contacts.groupAddress', 'common:identityForm.birthDate'];
  const copy = esc(t('common:actions.copy'));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.generated-personas'), subtitle: t('common:personaForm.madeUp'),
    hint: t('alpine.onDevice'), action: t('alpineExamples.persona.generate'),
    actionIcon: icon('M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-16-4M3 14a9 9 0 0 0 16 4'),
    body: `<div class="ex-persona ex-checkin" data-locale="${esc(locale)}"
      data-copied="${esc(t('security:twoFactor.copied'))}" data-error="${esc(t('common:ninja.lorem.copyFailed'))}">
      <div class="ex-list-row">
        <svg width="76" height="76" viewBox="0 0 80 80" aria-hidden="true">
          <circle cx="40" cy="40" r="40" fill="currentColor" opacity=".15"/>
          <g fill="currentColor">
            <path d="M10 66a33 33 0 0 1 60 0 40 40 0 0 1-60 0"/>
            <circle cx="40" cy="34" r="19" fill="#ffc89e"/>
            <path d="M19 36a21 23 0 1 1 42 0L47 24Q37 33 19 36" fill="#302d45"/>
            <path d="M33 36v2m14-2v2m-11 6q4 4 8 0" stroke="#302d45" stroke-width="2.5" stroke-linecap="round" fill="none"/>
          </g>
          <g fill="currentColor"><path d="M12 52 32 20l9 15-11 17zm24 0 15-25 17 25z"/><circle cx="63" cy="20" r="5"/></g>
        </svg>
        <label class="ex-layout-row"><span>${esc(t('shell:contacts.country'))}</span>
          <select class="ex-btn-sm">${countries.map(([code]) => `<option value="${code}">${esc(regions.of(code)!)}</option>`).join('')}</select>
        </label>
      </div>
      ${switcher(t('common:personaForm.pictureCollection'), [t('common:personaForm.classic'), t('common:personaForm.studio')])}
      ${fields.map(key => `<div class="ex-text"><label><small>${esc(t(key))}</small><input readonly dir="auto"></label>
        <button type="button" class="ex-btn-sm" aria-label="${copy} ${esc(t(key))}">${copy}</button></div>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-persona')!;
  const country = panel.querySelector('select')!;
  const portrait = panel.querySelector('svg')!;
  const inputs = panel.querySelectorAll('input');
  const date = new Intl.DateTimeFormat(panel.dataset.locale, { dateStyle: 'medium' });
  let seed = 0;
  function generate() {
    const [code, first, last, street, city] = countries[country.selectedIndex]!;
    const given = first[seed % first.length]!;
    const family = last[(seed + Math.floor(seed / first.length)) % last.length]!;
    const n = seed * 37 + country.selectedIndex * 17 + 12;
    const username = `${given}.${family}${n}`.toLowerCase();
    const address = code === 'US' || code === 'JP' ? `${n} ${street}` : `${street} ${n}`;
    const values = [`${given} ${family}`, username, `${username}@example.net`, `${address}, ${city}`,
      date.format(new Date(1980 + n % 23, n % 12, n % 28 + 1))];
    inputs.forEach((input, i) => { input.value = values[i]!; });
    portrait.style.color = `hsl(${(n * 17) % 360} 53% 44%)`;
    status.textContent = values[0]!;
  }
  bindSwitcher(panel, index => {
    portrait.querySelectorAll('g').forEach((group, i) => group.setAttribute('display', i === index ? 'inline' : 'none'));
  })(0);
  country.addEventListener('change', generate);
  action.addEventListener('click', () => { seed++; generate(); });
  inputs.forEach(input => {
    bindCopy(input.closest('.ex-text')!.querySelector('button')!, input, panel, status);
  });
  generate();
}
