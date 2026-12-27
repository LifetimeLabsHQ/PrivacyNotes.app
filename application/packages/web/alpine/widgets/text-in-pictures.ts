import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 8V4h5m8 0h5v4M3 16v4h5m8 0h5v-4M8 10V8h8v2m-4-2v8m-2 0h4');

export function render(t: Translate, locale: string) {
  const height = new Intl.NumberFormat(locale, { style: 'unit', unit: 'meter' }).format(1578);
  const lines = [
    t('alpineExamples.ninja.name') + ' · ' + height,
    t('alpineExamples.ocr.trail'),
    t('alpineExamples.ocr.gondola'),
  ];
  return frame(t, {
    title: t('settings:plugins.ocr.title'), subtitle: t('settings:syncStatus.offline'), symbol,
    body: `<div class="ex-split" lang="${esc(locale)}">
      <div class="ex-ocr ex-chips">
        <svg viewBox="0 0 240 180" preserveAspectRatio="none" aria-hidden="true">
          <path fill="var(--tint)" opacity=".22" d="M0 114 48 30l42 60 69-80 81 94v76H0Z"/>
          <path fill="var(--sheet)" d="m123 52 36-42 38 44-28-13-11 9-14-10Z"/>
          <path fill="var(--tint)" opacity=".35" d="M0 126q96 44 240-22v76H0Z"/>
          <path stroke="var(--kraft-ink)" stroke-width="9" d="M120 12v160"/>
        </svg>
        ${lines.map(line => `<button type="button" aria-pressed="false">${esc(line)}</button>`).join('')}
      </div>
      <label class="ex-note"><b>${esc(t('notes:newMenu.note'))}</b>
        <span class="ex-text"><textarea rows="4" dir="auto"></textarea></span>
      </label>
    </div>`,
    hint: t('alpineExamples.ocr.hint'), action: t('media:pdfEdit.insertIntoNote'),
    actionIcon: icon('M12 5v14M5 12h14'),
  });
}

export function mount({ root, status, action }: Controls) {
  const buttons = root.querySelectorAll<HTMLButtonElement>('.ex-ocr button');
  const note = root.querySelector('textarea')!;
  const hint = status.textContent;
  const number = new Intl.NumberFormat(root.querySelector<HTMLElement>('.ex-split')!.lang);
  function update() {
    const lines = note.value.split('\n');
    let count = 0;
    buttons.forEach(button => {
      const present = lines.includes(button.textContent);
      button.setAttribute('aria-pressed', String(present));
      if (present) count++;
    });
    status.textContent = count ? `${number.format(count)} / ${number.format(buttons.length)}` : hint;
    action.disabled = count === buttons.length;
  }
  buttons.forEach(button => button.addEventListener('click', () => {
    const lines = note.value ? note.value.split('\n') : [];
    const index = lines.indexOf(button.textContent);
    if (index < 0) lines.push(button.textContent);
    else lines.splice(index, 1);
    note.value = lines.join('\n');
    update();
  }));
  note.addEventListener('input', update);
  action.addEventListener('click', () => {
    const lines = note.value ? note.value.split('\n') : [];
    buttons.forEach(button => {
      if (!lines.includes(button.textContent)) lines.push(button.textContent);
    });
    note.value = lines.join('\n');
    update();
    note.focus();
  });
}
