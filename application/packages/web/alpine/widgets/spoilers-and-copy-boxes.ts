import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0');

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  let index = 0;
  const note = esc(t('alpineExamples.spoilers.note')).replace(/&lt;mark&gt;(.+?)&lt;\/mark&gt;/g, (_, text) =>
    `<button class="ex-spoiler" type="button" aria-pressed="false" aria-label="${esc(t('editor:toolbar.spoiler'))} ${number.format(++index)}"><span aria-hidden="true">${text}</span></button>`);
  const box = (label: string, value: string) =>
    `<div class="ex-text" role="group" aria-label="${esc(label)}">
      <label><small>${esc(label)}</small><input dir="ltr" autocomplete="off" spellcheck="false" value="${esc(value)}"></label>
      <button type="button" class="ex-btn-sm" aria-live="polite">${esc(t('common:actions.copy'))}</button>
    </div>`;
  return frame(t, {
    symbol, title: t('alpineTour.board.cabin'), subtitle: t('alpineFeatures.name.spoilers-and-copy-boxes'),
    body: `<div class="ex-checkin" data-locale="${esc(locale)}" data-hide="${esc(t('alpineExamples.spoilers.hide'))}"
        data-copied="${esc(t('auth:createPhrase.copied'))}" data-error="${esc(t('common:ninja.lorem.copyFailed'))}">
      <p>${note}</p>
      ${box(t('common:wifiForm.ssid'), 'Chalet-Guest')}
      ${box(t('collab:fields.wifiPassword'), 'Pine!Lake49')}
    </div>`,
    hint: t('alpineExamples.spoilers.revealed'), action: t('alpineExamples.spoilers.reveal'), actionIcon: symbol,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-checkin')!;
  const spoilers = Array.from(panel.querySelectorAll<HTMLButtonElement>('.ex-spoiler'));
  const label = action.querySelector('span')!;
  const reveal = label.textContent;
  const hint = status.textContent;
  const number = new Intl.NumberFormat(panel.dataset.locale);
  function update() {
    const count = spoilers.filter(button => button.getAttribute('aria-pressed') === 'true').length;
    label.textContent = count === spoilers.length ? panel.dataset.hide! : reveal;
    status.textContent = `${number.format(count)} / ${number.format(spoilers.length)} ${hint}`;
  }
  function toggle(button: HTMLButtonElement, visible: boolean) {
    button.setAttribute('aria-pressed', String(visible));
    button.querySelector('span')!.setAttribute('aria-hidden', String(!visible));
    button.setAttribute('aria-label', visible ? `${button.dataset.name} · ${button.textContent}` : button.dataset.name!);
  }
  for (const button of spoilers) {
    button.dataset.name = button.getAttribute('aria-label')!;
    button.addEventListener('click', () => {
      toggle(button, button.getAttribute('aria-pressed') !== 'true');
      update();
    });
  }
  action.addEventListener('click', () => {
    const visible = spoilers.some(button => button.getAttribute('aria-pressed') !== 'true');
    spoilers.forEach(button => toggle(button, visible));
    update();
  });
  update();

  const cleanups = Array.from(panel.querySelectorAll('.ex-text'), box => {
    const input = box.querySelector('input')!;
    const button = box.querySelector('button')!;
    const copy = button.textContent;
    let revision = 0;
    function clear() {
      revision++;
      button.textContent = copy;
      button.disabled = !input.value;
    }
    input.addEventListener('input', clear);
    button.addEventListener('blur', clear);
    button.addEventListener('click', async () => {
      clear();
      const current = revision;
      try {
        await navigator.clipboard.writeText(input.value);
        if (current !== revision) return;
        button.textContent = panel.dataset.copied!;
      } catch {
        if (current !== revision) return;
        input.focus();
        input.select();
        button.textContent = panel.dataset.error!;
      }
    });
    return clear;
  });
  return () => cleanups.forEach(clear => clear());
}
