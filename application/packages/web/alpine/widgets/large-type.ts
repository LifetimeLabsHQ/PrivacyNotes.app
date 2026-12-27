import { graphemesOf } from '../../src/clipText.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { defaultPwGen, generatePassword, passwordCharClass } from '../../src/passwordGen.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 7V4h14v3M10 4v16m-4 0h8m0-7v-2h8v2m-4-2v9m-2 0h4');
const password = 'Alp!49kT#7mQ';
const phrase = 'pine-lake-mist-snow';

export function render(t: Translate, locale: string) {
  const sample = t('alpineTour.vault.sample');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.large-type'), subtitle: sample,
    body: switcher(sample, [t('auth:loginForm.passwordLabel'), t('common:sshKeyForm.passphrase')]) +
      `<div class="ex-large" data-locale="${esc(locale)}" data-error="${esc(t('shell:cli.localStatusError'))}">
        <div class="ex-text">
          <input dir="ltr" value="${password}" maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false"
            aria-label="${esc(t('auth:loginForm.fieldTypeText'))}">
          <button type="button" class="ex-btn-sm" aria-expanded="true" data-show="${esc(t('notes:editor.show'))}">${esc(t('notes:editor.hide'))}</button>
        </div>
        <div class="ex-password ex-tiles" dir="ltr" translate="no"></div>
        <div class="ex-chips">
          <span data-kind="plain">${esc(t('shell:vaultItem.largeTypeLower'))}</span>
          <span data-kind="upper">${esc(t('shell:vaultItem.largeTypeUpper'))}</span>
          <span data-kind="digit">${esc(t('auth:loginForm.digitsLabel'))}</span>
          <span data-kind="symbol">${esc(t('auth:loginForm.symbolsLabel'))}</span>
        </div>
      </div>`,
    hint: t('auth:loginForm.charactersLabel'), action: t('alpineExamples.large.shuffle'),
    actionIcon: icon('M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3q2 0 4-3m4-6q2-3 4-3h3m-3-3 3 3-3 3'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-large')!;
  const input = panel.querySelector('input')!;
  const toggle = panel.querySelector('button')!;
  const tiles = panel.querySelector('.ex-tiles')!;
  const number = new Intl.NumberFormat(panel.dataset.locale);
  const hide = toggle.textContent;
  const heading = status.textContent;
  let sample = password;

  function draw() {
    const masked = input.type === 'password';
    tiles.replaceChildren();
    let count = 0;
    let group: HTMLElement;
    for (const { segment } of graphemesOf(input.value)) {
      if (count % 4 === 0) {
        group = document.createElement('div');
        tiles.append(group);
      }
      const tile = document.createElement('span');
      const position = document.createElement('small');
      position.textContent = number.format(++count);
      if (!masked) tile.dataset.kind = passwordCharClass(segment);
      tile.textContent = masked ? '•' : segment === ' ' ? '␣' : segment;
      tile.append(position);
      group!.append(tile);
    }
    status.textContent = `${heading} · ${number.format(count)}`;
  }

  const select = bindSwitcher(root, index => {
    input.value = index === 0 ? sample : phrase;
    draw();
  });
  input.addEventListener('input', draw);
  toggle.addEventListener('click', () => {
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    toggle.textContent = visible ? hide : toggle.dataset.show!;
    toggle.setAttribute('aria-expanded', String(visible));
    draw();
  });
  action.addEventListener('click', () => {
    try {
      sample = generatePassword({ ...defaultPwGen(), length: 12 });
    } catch {
      status.textContent = panel.dataset.error!;
      return;
    }
    select(0);
  });
  draw();
}
