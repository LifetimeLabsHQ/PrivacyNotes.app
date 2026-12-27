import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { defaultPwGen, generatePassword, passwordBits, passwordCharClass, strengthOf } from '../../src/passwordGen.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18v14H3zM7 10v4m-2-2h4m3-2v4m-2-2h4m3-2v4m-2-2h4');

export function render(t: Translate, locale: string) {
  const label = (key: string) => t('auth:loginForm.' + key);
  const defaults = defaultPwGen();
  const toggle = (key: 'numbers' | 'symbols', text: string) =>
    `<label><input type="checkbox" data-group="${key}"${defaults[key] ? ' checked' : ''}>${esc(text)}</label>`;
  return frame(t, {
    symbol, title: t('common:ninja.features.generator.label'), subtitle: t('alpine.onDevice'),
    body: `<div class="ex-generator" data-locale="${esc(locale)}" data-error="${esc(t('shell:cli.localStatusError'))}"
        data-strong="${esc(label('strengthStrong'))}" data-very-strong="${esc(label('strengthVeryStrong'))}">
      <div class="ex-password" dir="ltr" translate="no" role="group" aria-label="${esc(label('passwordLabel'))}"></div>
      <label>${esc(label('lengthLabel'))}<bdi></bdi>
        <input type="range" min="12" max="32" value="${defaults.length}" aria-label="${esc(label('lengthLabel'))}">
      </label>
      <div>${toggle('numbers', label('digitsLabel'))}${toggle('symbols', label('symbolsLabel'))}</div>
    </div>`,
    hint: label('healthHeading'), action: label('regenerate'),
    actionIcon: icon('M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-16-4M3 14a9 9 0 0 0 16 4'),
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-generator')!;
  const output = panel.querySelector<HTMLElement>('.ex-password')!;
  const length = panel.querySelector<HTMLInputElement>('[type=range]')!;
  const number = new Intl.NumberFormat(panel.dataset.locale);
  const heading = status.textContent;
  const options = defaultPwGen();

  function regenerate() {
    options.length = length.valueAsNumber;
    panel.querySelector('bdi')!.textContent = number.format(options.length);
    options.numbers = panel.querySelector<HTMLInputElement>('[data-group=numbers]')!.checked;
    options.symbols = panel.querySelector<HTMLInputElement>('[data-group=symbols]')!.checked;
    let password: string;
    try {
      password = generatePassword(options);
    } catch {
      output.textContent = '';
      panel.hidden = action.hidden = true;
      status.textContent = panel.dataset.error!;
      return;
    }
    output.replaceChildren(...Array.from(password, char => {
      const span = document.createElement('span');
      span.dataset.kind = passwordCharClass(char);
      span.textContent = char;
      return span;
    }));
    const tier = strengthOf(passwordBits(options));
    status.textContent = `${heading} · ${panel.dataset[tier]}`;
  }
  panel.addEventListener('input', regenerate);
  action.addEventListener('click', regenerate);
  regenerate();
}
