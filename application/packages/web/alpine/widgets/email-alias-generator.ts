import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { extractSiteTag } from '../../src/passwordGen.ts';
import { bindCopy, bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18v14H3zM3 6l9 7 9-7');

export function render(t: Translate, _locale: string) {
  const alias = t('auth:loginForm.usernameAlias');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.email-alias-generator'), subtitle: t('alpine.onDevice'),
    body: switcher(alias, [t('auth:loginForm.aliasPlus'), t('auth:loginForm.aliasCatchAll')]) +
      `<div class="ex-checkin" data-copied="${esc(t('security:twoFactor.copied'))}"
          data-error="${esc(t('common:ninja.lorem.copyFailed'))}">
        <div class="ex-text"><label><small>${esc(t('alpineExamples.alias.site'))}</small>
          <input dir="auto" value="shop" autocomplete="off" spellcheck="false" maxlength="120"></label></div>
        <div class="ex-text"><label><small>${esc(alias)}</small>
          <input dir="ltr" autocomplete="off" spellcheck="false" maxlength="254" autocapitalize="none"></label>
          <button type="button" class="ex-btn-sm">${esc(t('common:actions.copy'))}</button>
        </div>
      </div>`,
    hint: 'ana@example.com', action: t('alpineExamples.alias.another'),
    actionIcon: icon('M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-16-4M3 14a9 9 0 0 0 16 4'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-checkin')!;
  const site = panel.querySelector('input')!;
  const alias = panel.querySelector<HTMLInputElement>('[dir="ltr"]')!;
  const copy = panel.querySelector('button')!;
  let catchAll = false;
  let suffix = 'k4m9';
  let generated = false;
  function update() {
    const tag = extractSiteTag(site.value) || 'shop';
    const local = catchAll || generated ? `${tag}.${suffix}` : tag;
    alias.value = catchAll ? `${local}@ana.example` : `ana+${local}@example.com`;
    copy.disabled = false;
    status.textContent = generated ? local : catchAll ? '@ana.example' : 'ana@example.com';
  }
  bindSwitcher(root, index => {
    catchAll = index === 1;
    update();
  });
  site.addEventListener('input', update);
  alias.addEventListener('input', () => {
    copy.disabled = !alias.value.trim();
    status.textContent = '';
  });
  action.addEventListener('click', () => {
    suffix = ((parseInt(suffix, 36) + 7919) % 36 ** 4).toString(36).padStart(4, '0');
    generated = true;
    update();
  });
  bindCopy(copy, alias, panel, status);
  update();
}
