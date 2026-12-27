import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M13 2 4 14h7l-1 8 10-13h-8z');

export function render(t: Translate, locale: string) {
  const title = t('shell:dashboard.w.quickCapture.name');
  const modes = [
    [t('notes:newMenu.task'), t('shell:dashboard.quickCapture.placeholderTask'), t('alpineExamples.markdown.tickets')],
    [t('notes:newMenu.note'), t('shell:dashboard.quickCapture.placeholderNote'), t('alpineExamples.review.book')],
    [t('notes:newMenu.journal'), t('shell:dashboard.quickCapture.placeholderJournal'), t('alpineExamples.review.park')],
    [t('shell:dashboard.quickCapture.voiceNoteTitle'), t('alpineExamples.voice.label'), t('alpineExamples.voice.text')],
  ] as const;
  return frame(t, {
    symbol, title, subtitle: t('shell:tagsRail.dashboard'),
    hint: t('shell:checkIn.saved'), action: t('common:actions.save'), actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-qcap" lang="${esc(locale)}">
      ${switcher(t('shell:dashboard.quickCapture.destination'), modes.map(([name]) => name))}
      <label class="ex-text"><input dir="auto" autocomplete="off" maxlength="240"></label>
      <button type="button" class="ex-btn-sm"></button>
      ${modes.map(([name, placeholder, sample], i) =>
        `<div class="ex-note" data-placeholder="${esc(placeholder)}" data-sample="${esc(sample)}" hidden>
          <b>${esc(name)}</b>${i === 2 ? ' · ' + esc(t('notes:footerStats.today')) : ''}
          ${i === 3 ? `<div>${esc(t('alpineExamples.voice.sample'))}</div>` : ''}
          <div class="ex-rows"></div>
        </div>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-qcap')!;
  const input = box.querySelector('input')!;
  const prompt = box.querySelector<HTMLButtonElement>(':scope > button')!;
  const cards = box.querySelectorAll<HTMLElement>('.ex-note');
  const clock = new Intl.DateTimeFormat(box.lang, { hour: 'numeric', minute: '2-digit' });
  const number = new Intl.NumberFormat(box.lang);
  const saved = status.textContent;
  let count = 0;
  let mode = 0;

  function update() {
    action.disabled = !input.value.trim();
    status.textContent = `${saved} · ${number.format(count)}`;
  }

  const select = bindSwitcher(box, index => {
    mode = index;
    cards.forEach((card, i) => { card.hidden = i !== index; });
    input.placeholder = cards[index]!.dataset.placeholder!;
    input.setAttribute('aria-label', input.placeholder);
    prompt.textContent = cards[index]!.dataset.sample!;
  });

  function capture() {
    const text = input.value.trim();
    if (!text) return;
    const row = document.createElement('div');
    const content = document.createElement('bdi');
    content.textContent = text;
    const stamp = document.createElement('time');
    stamp.textContent = clock.format(new Date());
    row.append(content, stamp);
    cards[mode]!.querySelector('.ex-rows')!.append(row);
    count++;
    input.value = '';
    update();
    input.focus();
  }

  prompt.addEventListener('click', () => {
    input.value = prompt.textContent;
    update();
    input.focus();
  });
  input.addEventListener('input', update);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      capture();
    }
  });
  action.addEventListener('click', capture);
  select(0);
  update();
}
