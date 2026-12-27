import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6h2v4H4m0 5h2l-2 3h2M10 6h10M10 12h10M10 18h7');

export function render(t: Translate, locale: string) {
  const linesLabel = t('settings:appearance.lineNumbersTitle');
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  const sample = `${t('alpine.weekend')}\n${t('alpine.tickets')}  \n${t('alpine.boots')}\n${t('alpine.maps')}`;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.line-numbers-and-invisible-characters'),
    subtitle: t('settings:appearance.lineNumbersDesc'),
    hint: `${linesLabel} · ${on}`,
    action: off,
    actionIcon: icon('M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0'),
    body: `<div class="ex-lines" lang="${esc(locale)}" data-on="${esc(on)}" data-off="${esc(off)}" data-title="${esc(linesLabel)}">
      <div class="ex-chips" role="group" aria-label="${esc(t('alpineFeatures.name.line-numbers-and-invisible-characters'))}">
        <button type="button" data-opt="num" aria-pressed="true">${esc(linesLabel)}</button>
        <button type="button" data-opt="inv" aria-pressed="true">¶ · ↵</button>
      </div>
      <div class="ex-note ex-lines-view" data-num="true" data-inv="true"></div>
      <label class="ex-text"><textarea rows="3" dir="auto" spellcheck="false" aria-label="${esc(t('alpine.sampleText'))}">${esc(sample)}</textarea></label>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-lines')!;
  const view = wrap.querySelector<HTMLElement>('.ex-lines-view')!;
  const field = wrap.querySelector('textarea')!;
  const buttons = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-opt]'));
  const actionLabel = action.querySelector('span')!;
  const fmt = new Intl.NumberFormat(wrap.lang);

  function renderLines() {
    const showNum = buttons[0]!.getAttribute('aria-pressed') === 'true';
    const showInv = buttons[1]!.getAttribute('aria-pressed') === 'true';
    view.dataset.num = String(showNum);
    const lines = field.value.split('\n');
    view.replaceChildren(...lines.map((line, i) => {
      const row = document.createElement('div');
      row.className = 'ex-line-row';
      if (showNum) {
        const gutter = document.createElement('span');
        gutter.className = 'ex-gutter';
        gutter.dir = 'ltr';
        gutter.textContent = fmt.format(i + 1);
        row.append(gutter);
      }
      const code = document.createElement('span');
      code.className = 'ex-line-txt';
      code.dir = 'auto';
      if (showInv) {
        const parts = line.split(/( +)/);
        for (const p of parts) {
          if (!p) continue;
          if (/^ +$/.test(p)) {
            const mark = document.createElement('i');
            mark.className = 'ex-inv';
            mark.textContent = '·'.repeat(p.length);
            code.append(mark, document.createElement('wbr'));
          } else {
            code.append(p);
          }
        }
        const eol = document.createElement('i');
        eol.className = 'ex-inv';
        eol.textContent = i < lines.length - 1 ? '↵' : '¶';
        code.append(eol);
      } else {
        code.textContent = line || ' ';
      }
      row.append(code);
      return row;
    }));
    const anyOn = showNum || showInv;
    status.textContent = `${wrap.dataset.title} · ${fmt.format(lines.length)}`;
    actionLabel.textContent = anyOn ? wrap.dataset.off! : wrap.dataset.on!;
  }

  buttons.forEach(btn => btn.addEventListener('click', () => {
    btn.setAttribute('aria-pressed', String(btn.getAttribute('aria-pressed') !== 'true'));
    renderLines();
  }));
  field.addEventListener('input', renderLines);
  action.addEventListener('click', () => {
    const anyOn = buttons.some(b => b.getAttribute('aria-pressed') === 'true');
    buttons.forEach(b => b.setAttribute('aria-pressed', String(!anyOn)));
    renderLines();
  });
  renderLines();
}
