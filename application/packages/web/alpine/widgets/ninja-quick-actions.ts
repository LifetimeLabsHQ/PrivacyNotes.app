import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5l7 7-7 7M13 19h8');
const url = 'https://example.org/kandersteg-trail';

function command(text: string) {
  if (/^https?:\/\//i.test(text) && URL.canParse(text)) return 0;
  if (/^#\S/.test(text)) return 2;
  if (/^@\S/.test(text)) return 3;
  const short = /^([a-z]{3,9}) +(\d{1,2})$/i.exec(text);
  if (!short && !/^\d{4}-\d\d-\d\d$/.test(text)) return -1;
  const date = new Date(short ? text + ' 2026 UTC' : text);
  if (!Number.isFinite(date.getTime())) return -1;
  if (!short) return date.toISOString().startsWith(text) ? 1 : -1;
  const month = date.toLocaleString('en', { month: 'long', timeZone: 'UTC' }).toLowerCase();
  return month.startsWith(short[1]!.toLowerCase()) && date.getUTCDate() === Number(short[2]) ? 1 : -1;
}

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.ninja-quick-actions');
  const examples = [url, '2026-10-16', '#' + t('shell:spaces.work'), '@' + t('shell:spaces.personal')];
  const primary = [
    [t('shell:bookmarks.saveAsBookmark'), t('alpineExamples.ninja.clip')],
    [t('alpineExamples.ninja.jump')], [t('shell:markdown.openFolder')], [t('settings:ninjaGuide.modes.spacesTitle')],
  ];
  const buttons = (labels: string[]) => labels.map(label => `<button type="button">${esc(label)}</button>`).join('');
  return frame(t, {
    symbol, title: t('common:quickSwitcher.jumpTo'), subtitle: title,
    hint: t('ninja.chipTab'), action: t('shell:selectionToolbar.more'), actionIcon: icon('M5 12h.1M12 12h.1M19 12h.1'),
    body: `<div class="ex-nact ex-capture" lang="${esc(locale)}">
      <label class="ex-text">${symbol}<input dir="auto" value="${url}" aria-label="${esc(title)}"
        autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="512"></label>
      <div class="ex-chips">${examples.map((value, i) => `<button type="button" dir="auto" value="${esc(value)}">${esc(i ? value : 'example.org')}</button>`).join('')}</div>
      <div class="ex-note ex-lines" aria-live="polite">
        ${primary.map(labels => `<div class="ex-chips" hidden>${buttons(labels)}</div>`).join('')}
        <span hidden>${esc(t('common:state.noResults'))}</span>
        <div class="ex-chips" hidden>${buttons([t('editor:link.menuCopy'), t('shell:contextMenu.openSideBySide'), t('shell:contextMenu.pin')])}</div>
        <bdi hidden></bdi>
      </div>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-nact')!;
  const input = box.querySelector('input')!;
  const examples = box.querySelectorAll<HTMLButtonElement>('button[value]');
  const card = box.querySelector<HTMLElement>('.ex-note')!;
  const groups = Array.from(card.querySelectorAll<HTMLElement>('.ex-chips'));
  const more = groups.pop()!;
  const result = card.querySelector('bdi')!;
  const hint = status.textContent;

  function expand(open: boolean) {
    more.hidden = !open;
    action.setAttribute('aria-expanded', String(open));
  }

  function update() {
    const index = command(input.value.trim());
    examples.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    groups.forEach((group, i) => { group.hidden = i !== index; });
    card.querySelector('span')!.hidden = index !== -1;
    action.disabled = index === -1;
    card.querySelectorAll('button').forEach(button => button.removeAttribute('aria-pressed'));
    result.hidden = true;
    status.textContent = hint;
    expand(false);
  }

  examples.forEach(button => {
    button.onclick = () => {
      input.value = button.value;
      update();
      input.focus();
      input.select();
    };
  });
  card.querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      result.textContent = input.value.trim();
      result.hidden = false;
      status.textContent = button.textContent;
      card.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    };
  });
  input.oninput = update;
  input.onkeydown = event => {
    if (event.isComposing || action.disabled) return;
    if (event.key === 'Tab' && !event.shiftKey && more.hidden) {
      event.preventDefault();
      expand(true);
      more.querySelector('button')!.focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      card.querySelector<HTMLButtonElement>('.ex-chips:not([hidden]) button')!.click();
    }
  };
  action.onclick = () => expand(!!more.hidden);
  update();
}
