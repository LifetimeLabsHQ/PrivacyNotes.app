import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h7a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H4zM20 5h-7a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h8z');

export function render(t: Translate) {
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  const edit = t('common:actions.edit');
  const notes = [
    { title: t('alpine.weekend'), body: t('alpine.sampleTrip') },
    { title: t('alpineExamples.ninja.name'), body: t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '') },
  ];
  return frame(t, {
    symbol,
    title: t('settings:appearance.openReadOnlyTitle'),
    subtitle: t('settings:appearance.openReadOnlyDesc'),
    hint: on,
    action: edit,
    actionIcon: icon('M4 15 16 3a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-6 1z'),
    body: `<div class="ex-open-ro" data-on="${esc(on)}" data-off="${esc(off)}" data-edit="${esc(edit)}" data-read="${esc(t('alpineFeatures.name.open-in-reading-mode'))}">
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:tagsRail.notes'))}">
        ${notes.map((n, i) => `<button type="button" data-body="${esc(n.body)}" aria-pressed="${i === 0}">${esc(n.title)}</button>`).join('')}
      </div>
      <div class="ex-note">
        <div class="ex-ro-head">
          <b class="ex-open-title">${esc(notes[0]!.title)}</b>
          <span class="ex-badge" aria-live="polite">${esc(on)}</span>
        </div>
        <label class="ex-text"><textarea rows="3" dir="auto" readonly spellcheck="false" aria-label="${esc(t('alpine.sampleText'))}">${esc(notes[0]!.body)}</textarea></label>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-open-ro')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const title = wrap.querySelector<HTMLElement>('.ex-open-title')!;
  const badge = wrap.querySelector<HTMLElement>('.ex-badge')!;
  const field = wrap.querySelector('textarea')!;
  const actionLabel = action.querySelector('span')!;
  let reading = true;

  function update() {
    field.readOnly = reading;
    badge.textContent = reading ? wrap.dataset.on! : wrap.dataset.off!;
    badge.dataset.tone = reading ? 'warn' : 'ok';
    actionLabel.textContent = reading ? wrap.dataset.edit! : wrap.dataset.read!;
    status.textContent = `${title.textContent} · ${reading ? wrap.dataset.read : wrap.dataset.edit}`;
  }

  chips.forEach(chip => chip.addEventListener('click', () => {
    chips.forEach(other => other.setAttribute('aria-pressed', String(other === chip)));
    title.textContent = chip.textContent!;
    field.value = chip.dataset.body!;
    reading = true;
    update();
  }));
  action.addEventListener('click', () => {
    reading = !reading;
    update();
    if (!reading) field.focus();
  });
  update();
}
