import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M8 3h12v14M4 7h12v14H4zM7 12h6l-2-2M13 16H7l2 2');

export function render(t: Translate, locale: string) {
  const lake = t('alpineExamples.ninja.lake');
  const notes = [
    `${lake} · ${t('alpine.weekend')}`,
    `${lake} · ${t('alpineTour.board.trail')}`,
    `${lake} · ${t('alpineTour.board.cabin')}`,
  ];
  const word = esc(t('searchIntel:replace.wholeWord'));
  const regex = esc(t('searchIntel:replace.regex'));
  return frame(t, {
    symbol, title: t('notes:search.replaceAcross'), subtitle: t('alpine.weekend'),
    body: `<div class="ex-replace" lang="${esc(locale)}" data-undo="${esc(t('notes:editor.undo'))}"
        data-matches="${esc(t('searchIntel:replace.matches'))}" data-notes="${esc(t('searchIntel:replace.notes'))}"
        data-changed="${esc(t('searchIntel:replace.replaced'))}" data-invalid="${esc(t('searchIntel:replace.errorInvalid'))}"
        data-unsafe="${esc(t('searchIntel:replace.errorUnsafe'))}">
      <label class="ex-text">${esc(t('common:palette.commands.find'))}<input type="search" dir="auto" autocomplete="off"
        maxlength="80" value="${esc(lake.toLocaleLowerCase(locale))}"></label>
      <label class="ex-text">${esc(t('editor:find.replaceLabel'))}<input type="text" dir="auto" autocomplete="off"
        maxlength="80" value="${esc(t('alpineTour.board.cabin').toLocaleLowerCase(locale))}"></label>
      <div class="ex-chips">
        <button type="button" aria-pressed="false" aria-label="${word}" title="${word}" dir="ltr">\\b</button>
        <button type="button" aria-pressed="false" aria-label="${regex}" title="${regex}" dir="ltr">.*</button>
      </div>
      <div class="ex-rows ex-note">${notes.map(note => `<label class="ex-task"><input type="checkbox" checked>
        <bdi>${esc(note)}</bdi></label>`).join('')}</div>
    </div>`,
    hint: t('notes:search.replaceAcross'), action: t('alpineExamples.find.selected'), actionIcon: icon(swapPath),
  });
}

function compileFind(find: string, wholeWord: boolean, regex: boolean) {
  if (!find) return { ok: false as const, error: 'empty' };
  let source = regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) source = `(?:^|(?<=[^\\p{L}\\p{N}_]))(?:${source})(?:$|(?=[^\\p{L}\\p{N}_]))`;
  if (regex && /(\([^)]*[+*][^)]*\)[+*]|\[[^\]]+\][+*]{2})/.test(find)) {
    return { ok: false as const, error: 'unsafe' };
  }
  try {
    return { ok: true as const, re: new RegExp(source, 'giu') };
  } catch {
    return { ok: false as const, error: 'invalid' };
  }
}

function findMatches(text: string, re: RegExp, replacement: string, regex: boolean) {
  const out: { start: number; end: number; text: string; replacement: string }[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (!m[0].length) { re.lastIndex++; continue; }
    const rep = regex ? m[0].replace(new RegExp(re.source, 'iu'), replacement) : replacement;
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0], replacement: rep });
    if (out.length >= 200) break;
  }
  return out;
}

function applyMatches(text: string, changes: { start: number; end: number; replacement: string }[]) {
  let out = '';
  let pos = 0;
  for (const c of changes) {
    out += text.slice(pos, c.start) + c.replacement;
    pos = c.end;
  }
  return out + text.slice(pos);
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-replace')!;
  const find = box.querySelector('input')!;
  const replace = box.querySelector<HTMLInputElement>('input[type=text]')!;
  const chips = box.querySelectorAll('button');
  const rows = Array.from(box.querySelectorAll('.ex-task'), row => {
    const view = row.querySelector('bdi')!;
    return { view, check: row.querySelector('input')!, original: view.textContent!, result: '' };
  });
  const label = action.querySelector('span')!;
  const apply = label.textContent;
  const number = new Intl.NumberFormat(box.lang).format;
  const pressed = (i: number) => chips[i]!.getAttribute('aria-pressed') === 'true';
  let applied = false;

  function refresh() {
    const regex = pressed(1);
    const pattern = compileFind(find.value, pressed(0), regex);
    let notes = 0, matches = 0;
    for (const row of rows) {
      const { view, check, original } = row;
      const changes = pattern.ok ? findMatches(original, pattern.re, replace.value, regex)
        .filter(m => m.text !== m.replacement) : [];
      row.result = check.checked ? applyMatches(original, changes) : original;
      view.replaceChildren();
      let offset = 0;
      for (const m of changes) {
        const mark = document.createElement('mark');
        mark.textContent = m.text;
        view.append(original.slice(offset, m.start), mark);
        offset = m.end;
      }
      view.append(original.slice(offset));
      if (row.result === original) continue;
      notes++;
      matches += changes.length;
      if (applied) {
        view.textContent = row.result;
      } else {
        const after = document.createElement('bdi');
        after.textContent = row.result;
        view.append(' → ', after);
      }
    }
    action.disabled = !matches;
    label.textContent = applied ? box.dataset.undo! : apply;
    action.querySelector('path')!.setAttribute('d', applied ? 'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 0 12' : swapPath);
    const count = applied ? box.dataset.changed! : box.dataset.notes!;
    status.textContent = !pattern.ok && find.value
      ? pattern.error === 'unsafe' ? box.dataset.unsafe! : box.dataset.invalid!
      : count.replace('{{n}}', number(notes)) + ' · ' + box.dataset.matches!.replace('{{n}}', number(matches));
  }

  box.addEventListener('input', refresh);
  chips.forEach((chip, i) => chip.addEventListener('click', () => {
    chip.setAttribute('aria-pressed', String(!pressed(i)));
    refresh();
  }));
  action.addEventListener('click', () => {
    applied = !applied;
    box.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach(el => el.disabled = applied);
    refresh();
  });
  refresh();
}
