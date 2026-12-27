import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M2 5h20v14H2zM6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8');

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.vim-keys');
  const lines = ['# ' + t('alpine.weekend'), '- ' + t('alpine.tickets'), '- ' + t('alpine.boots'), '- ' + t('alpine.maps')];
  return frame(t, {
    symbol, title, subtitle: t('shell:markdown.modeSource'), hint: 'h j k l · w · i',
    action: t('common:actions.delete') + ' (dd)', actionIcon: icon('M4 12h16'),
    body: `<div class="ex-vim ex-layout" lang="${esc(locale)}" data-undo="${esc(t('notes:editor.undo'))} (u)">
      <div class="ex-note">
        <div class="ex-lines-view" role="group" tabindex="0" aria-label="${esc(title)}">
          ${lines.map((line, i) => `<div class="ex-line-row"><span class="ex-gutter">${(i + 1).toLocaleString(locale)}</span><span dir="auto">${esc(line)}</span></div>`).join('')}
        </div>
        <div class="ex-vim-bar" dir="ltr" aria-live="polite"><b></b><span data-position="${esc(t('alpineExamples.vim.position'))}"></span></div>
      </div>
      <div class="ex-chips" dir="ltr" role="group" aria-label="${esc(title)}">
        ${['j ↓', 'k ↑', 'w', 'dd', 'u', 'i / Esc'].map(key => `<button type="button" value="${key.split(' ')[0]}">${key}</button>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-vim')!;
  const buffer = panel.querySelector<HTMLElement>('.ex-lines-view')!;
  const mode = panel.querySelector('.ex-vim-bar b')!;
  const position = panel.querySelector<HTMLElement>('[data-position]')!;
  const label = action.querySelector('span')!;
  const deleteLabel = label.textContent;
  const hint = status.textContent;
  const format = new Intl.NumberFormat(panel.lang).format;
  const rows = Array.from(buffer.querySelectorAll<HTMLElement>('.ex-line-row'));
  let lines = rows.map(row => row.lastElementChild!.textContent);
  const history: { row: number; col: number; lines: string[]; deleted: boolean }[] = [];
  const input = document.createElement('input');
  input.dir = 'auto';
  input.spellcheck = false;
  input.setAttribute('aria-label', buffer.getAttribute('aria-label')!);
  let row = 0;
  let col = 0;
  let pending = false;
  let inserting = false;
  let start = 0;

  function update() {
    mode.textContent = inserting ? '-- INSERT --' : '-- NORMAL --';
    position.textContent = position.dataset.position!.replace('{{line}}', format(row + 1)).replace('{{column}}', format(col + 1));
    status.textContent = inserting ? 'Esc' : pending ? 'd…' : hint;
    const undo = !inserting && history.at(-1)?.deleted;
    label.textContent = undo ? panel.dataset.undo! : deleteLabel;
    action.querySelector('path')!.setAttribute('d', undo ? 'M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6' : 'M4 12h16');
  }

  function draw() {
    rows.forEach((element, i) => {
      element.hidden = i >= lines.length;
      const text = element.lastElementChild!;
      text.textContent = lines[i] ?? '';
      if (i !== row) return;
      if (inserting) {
        input.value = lines[row]!;
        text.replaceChildren(input);
        input.focus({ preventScroll: true });
        input.setSelectionRange(start, start);
      } else {
        const chars = Array.from(lines[row]!);
        const cursor = document.createElement('mark');
        cursor.textContent = chars[col] || '\u00a0';
        text.replaceChildren(chars.slice(0, col).join(''), cursor, chars.slice(col + 1).join(''));
      }
    });
    update();
  }

  function normal() {
    if (!inserting) return;
    const line = lines[row]!;
    if (input.value !== line) history.push({ row, col: Array.from(line.slice(0, start)).length, lines: [...lines], deleted: false });
    lines[row] = input.value;
    col = Math.max(0, Array.from(input.value.slice(0, input.selectionStart!)).length - 1);
    inserting = false;
  }

  function command(key: string) {
    normal();
    pending = false;
    const line = lines[row]!;
    if (key === 'j') row = Math.min(row + 1, lines.length - 1);
    if (key === 'k') row = Math.max(row - 1, 0);
    if (key === 'h') col--;
    if (key === 'l') col++;
    if (key === 'w') {
      const chars = Array.from(line);
      const kind = (char: string) => /\s/u.test(char) ? 0 : /[\p{L}\p{M}\p{N}_]/u.test(char) ? 1 : 2;
      const first = kind(chars[col] ?? ' ');
      while (col < chars.length && kind(chars[col]!) === first) col++;
      while (col < chars.length && !kind(chars[col]!)) col++;
      if (col >= chars.length && row + 1 < lines.length) {
        row++;
        col = lines[row]!.search(/\S/);
      }
    }
    if (key === 'dd' && (lines.length > 1 || line)) {
      history.push({ row, col, lines: [...lines], deleted: true });
      if (lines.length > 1) lines.splice(row, 1);
      else lines[0] = '';
      row = Math.min(row, lines.length - 1);
      col = 0;
    }
    if (key === 'u') {
      const last = history.pop();
      if (last) {
        row = last.row;
        col = last.col;
        lines = last.lines;
      }
    }
    col = Math.max(0, Math.min(col, Array.from(lines[row]!).length - 1));
    if (key === 'i') {
      inserting = true;
      start = Array.from(line).slice(0, col).join('').length;
    }
    draw();
  }

  input.oninput = input.onselect = input.onkeyup = input.onclick = () => {
    if (!inserting) return;
    col = Array.from(input.value.slice(0, input.selectionStart!)).length;
    update();
  };
  buffer.onblur = () => {
    if (pending) {
      pending = false;
      update();
    }
  };
  buffer.onkeydown = event => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    if (inserting && key !== 'Escape' && key !== 'Enter') return;
    if (key === 'd' && !pending) {
      pending = true;
      update();
    } else {
      const next = pending && key === 'd' ? 'dd' : key;
      pending = false;
      if (!['h', 'j', 'k', 'l', 'w', 'dd', 'u', 'i', 'Escape', 'Enter'].includes(next)) return update();
      command(next);
      if (!inserting) buffer.focus({ preventScroll: true });
    }
    event.preventDefault();
    event.stopPropagation();
  };
  panel.querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      command(inserting && button.value === 'i' ? 'Escape' : button.value);
      if (!inserting) buffer.focus({ preventScroll: true });
    };
  });
  action.onclick = () => command(!inserting && history.at(-1)?.deleted ? 'u' : 'dd');
  draw();
}
