import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 15l3 3 5-5');

export function render(t: Translate, locale: string) {
  const week = t('stats:overview.thisWeek');
  const narrow = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const full = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(2026, 9, 12 + i);
    return `<span data-day="${esc(full.format(day))}">${esc(narrow.format(day))}</span>`;
  });
  const questions = [t('trackers:habits.q.outside'), t('trackers:habits.q.read'), t('trackers:habits.q.stretch')];
  return frame(t, {
    symbol, title: t('alpineFeatures.name.habit-tracking'), subtitle: week,
    hint: week, action: t('trackers:config.addHabit'), actionIcon: icon('M4 12h16M12 4v16'),
    body: `<div class="ex-habits" data-locale="${esc(locale)}" data-streak="${esc(t('stats:writing.currentStreak'))}">
      <div class="ex-days" aria-hidden="true">${days.join('')}</div>
      <div class="ex-rows">${questions.map(q => `<div><bdi>${esc(q)}</bdi></div>`).join('')}</div>
      <label class="ex-text"><input type="text" dir="auto" maxlength="80" autocomplete="off"
        aria-label="${esc(t('trackers:config.habitQuestions'))}" placeholder="${esc(t('trackers:config.ownHabitPlaceholder'))}"></label>
      <div class="ex-bar" aria-hidden="true"><span></span></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const grid = root.querySelector<HTMLElement>('.ex-habits')!;
  const rows = grid.querySelector<HTMLElement>('.ex-rows')!;
  const input = grid.querySelector('input')!;
  const bar = grid.querySelector<HTMLElement>('.ex-bar span')!;
  const headers = grid.querySelectorAll<HTMLElement>('[data-day]');
  const { locale, streak } = grid.dataset;
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const week = status.textContent;

  function update() {
    let checked = 0;
    for (const row of rows.children) {
      let run = 0;
      for (const button of row.querySelectorAll('button')) {
        if (button.getAttribute('aria-pressed') === 'true') {
          checked++;
          run++;
        } else run = 0;
      }
      row.querySelector('.ex-badge')!.textContent = `${streak} ${run.toLocaleString(locale)}`;
    }
    const ratio = checked / (rows.childElementCount * 7);
    bar.style.width = `${ratio * 100}%`;
    status.textContent = `${week} · ${percent.format(ratio)}`;
  }
  function populate(row: Element, seed: string) {
    const question = row.textContent;
    const badge = document.createElement('span');
    badge.className = 'ex-badge';
    const days = document.createElement('div');
    days.className = 'ex-days';
    headers.forEach((header, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ex-btn-sm';
      button.setAttribute('aria-label', `${question} · ${header.dataset.day}`);
      function set(yes: boolean) {
        button.setAttribute('aria-pressed', String(yes));
        button.textContent = yes ? '✓' : '−';
      }
      set(seed[i] === '1');
      button.onclick = () => {
        set(button.getAttribute('aria-pressed') !== 'true');
        update();
      };
      days.append(button);
    });
    row.append(badge, days);
  }
  Array.from(rows.children).forEach((row, i) => populate(row, ['1101111', '1011011', '0111101'][i]!));
  update();

  rows.onkeydown = event => {
    const buttons = Array.from(rows.querySelectorAll('button'));
    const i = buttons.indexOf(event.target as HTMLButtonElement);
    const step = rows.matches(':dir(rtl)') ? -1 : 1;
    const target = { ArrowRight: i + step, ArrowLeft: i - step, ArrowDown: i + 7, ArrowUp: i - 7 }[event.key];
    if (target === undefined || !buttons[target]) return;
    event.preventDefault();
    buttons[target].focus();
  };
  function add() {
    const question = input.value.trim();
    if (!question || rows.childElementCount >= 5) return;
    const row = document.createElement('div');
    const label = document.createElement('bdi');
    label.textContent = question;
    row.append(label);
    populate(row, '');
    rows.append(row);
    input.value = '';
    action.disabled = true;
    if (rows.childElementCount === 5) input.closest('label')!.hidden = action.hidden = true;
    update();
    row.querySelector('button')!.focus();
  }
  action.disabled = true;
  action.onclick = add;
  input.oninput = () => { action.disabled = !input.value.trim(); };
  input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) add(); };
}
