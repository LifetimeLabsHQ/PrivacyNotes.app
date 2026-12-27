import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { defaultPwGen, generatePassword } from '../../src/passwordGen.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 2l9 4v6q0 6-9 10-9-4-9-10V6zM9 9a3 3 0 1 1 4 3q-1 .5-1 2M12 17h.1');

export function render(t: Translate, _locale: string) {
  const label = (key: string) => t('alpineExamples.questions.' + key);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.security-questions'), subtitle: t('alpineTour.vault.sample'),
    body: switcher(t('auth:loginForm.fieldTypeQuestion'), ['pet', 'street', 'school'].map(label)) +
      `<div class="ex-note ex-answer" data-hide="${esc(t('notes:editor.hide'))}" data-generated="${esc(label('generated'))}"
          data-copied="${esc(t('auth:createPhrase.copied'))}" data-failed="${esc(t('common:ninja.lorem.copyFailed'))}"
          data-error="${esc(t('shell:cli.localStatusError'))}">
        <code dir="ltr" translate="no">••••••••••••</code>
        <div class="ex-chips">
          <button type="button" aria-expanded="false">${esc(t('notes:editor.show'))}</button>
          <button type="button">${esc(t('common:actions.copy'))}</button>
        </div>
      </div>`,
    hint: t('alpine.onDevice'), action: label('generate'),
    actionIcon: icon('M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-16-4M3 14a9 9 0 0 0 16 4'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-answer')!;
  const output = panel.querySelector('code')!;
  const toggle = panel.querySelector('button')!;
  const copy = panel.querySelector<HTMLButtonElement>('button:last-child')!;
  const mask = output.textContent;
  const show = toggle.textContent;
  const hint = status.textContent;
  const answers: string[] = [];
  let current = 0;
  let visible = false;
  let revision = 0;

  function display() {
    output.textContent = visible ? answers[current]! : mask;
    toggle.textContent = visible ? panel.dataset.hide! : show;
    toggle.setAttribute('aria-expanded', String(visible));
  }
  function load(fresh: boolean) {
    revision++;
    visible = false;
    try {
      if (fresh || !answers[current]) answers[current] = generatePassword(defaultPwGen());
      toggle.disabled = copy.disabled = false;
      status.textContent = fresh ? panel.dataset.generated! : hint;
    } catch {
      toggle.disabled = copy.disabled = true;
      status.textContent = panel.dataset.error!;
    }
    display();
  }
  bindSwitcher(root, index => {
    current = index;
    load(false);
  });
  toggle.addEventListener('click', () => {
    visible = !visible;
    display();
  });
  copy.addEventListener('click', async () => {
    const request = ++revision;
    try {
      await navigator.clipboard.writeText(answers[current]!);
      if (request === revision) status.textContent = panel.dataset.copied!;
    } catch {
      if (request !== revision) return;
      status.textContent = panel.dataset.failed!;
      if (visible) window.getSelection()?.selectAllChildren(output);
    }
  });
  action.addEventListener('click', () => load(true));
  load(false);
  return () => { revision++; };
}
