import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6h16M4 18h16M12 9v6M9 12h6');

export function render(t: Translate, locale: string) {
  const addLine = t('editor:addLine.add');
  const remove = t('common:actions.remove');
  const del = t('common:actions.delete');
  const divider = t('editor:toolbar.divider');
  const callout = t('editor:callout.types.tip');
  const codeBlock = t('editor:toolbar.codeBlock');
  const base = `${callout} · ${codeBlock}`;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.block-gap-helper'),
    subtitle: addLine,
    hint: base,
    action: `+ ${addLine}`,
    actionIcon: icon('M12 5v14M5 12h14'),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-add="${esc(`+ ${addLine}`)}" data-remove="${esc(remove)}"
      data-divider="${esc(divider)}" data-line="${esc(t('notes:drawing.tools.line'))}" data-base="${esc(base)}">
      <div class="ex-note" style="display:grid;gap:6px;min-width:0">
        <div style="border-inline-start:3px solid var(--tint);background:var(--tint-wash);padding:8px 10px;border-radius:6px">
          <b style="display:block;font-size:.86em;color:var(--tint-ink)">${esc(callout)}</b>
          <p style="margin:3px 0 0;color:var(--ink-2);font-size:.9em">${esc(t('alpine.sampleTrip'))}</p>
        </div>
        <button type="button" data-gap-btn
          style="width:100%;min-height:30px;padding:3px 8px;border:1px dashed var(--rule);border-radius:6px;background:transparent;color:var(--tint-ink);font-size:.84em;font-weight:600">
          + ${esc(addLine)}
        </button>
        <div data-gap-line hidden style="display:flex;align-items:center;gap:6px">
          <div class="ex-text" style="flex:1;min-width:0;margin:0">
            <input type="text" dir="auto" value="${esc(t('alpine.maps'))}" aria-label="${esc(addLine)}" spellcheck="false">
          </div>
          <button type="button" class="ex-btn-sm" data-gap-remove>${esc(remove)}</button>
        </div>
        <div style="background:var(--sheet);border:1px solid var(--rule);border-radius:8px;padding:8px 10px;display:grid;gap:4px">
          <span class="ex-badge" style="justify-self:start">${esc(codeBlock)}</span>
          <code style="font:.84em/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ink);overflow-wrap:anywhere"><bdi dir="ltr">privacynotes save trip.md --tag alps</bdi></code>
        </div>
        <div data-div-wrap style="display:flex;align-items:center;gap:8px">
          <button type="button" data-div-btn aria-pressed="false" aria-label="${esc(divider)}"
            style="flex:1;min-width:0;min-height:32px;padding:0 6px;border:1px solid transparent;border-radius:6px;background:transparent;display:flex;align-items:center">
            <span data-div-rule style="display:block;width:100%;height:1px;background:var(--rule)"></span>
          </button>
          <button type="button" class="ex-btn-sm" data-div-del hidden>${esc(del)}</button>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const gapBtn = wrap.querySelector<HTMLButtonElement>('[data-gap-btn]')!;
  const gapLine = wrap.querySelector<HTMLElement>('[data-gap-line]')!;
  const gapInput = gapLine.querySelector('input')!;
  const gapRemove = wrap.querySelector<HTMLButtonElement>('[data-gap-remove]')!;
  const divWrap = wrap.querySelector<HTMLElement>('[data-div-wrap]')!;
  const divBtn = wrap.querySelector<HTMLButtonElement>('[data-div-btn]')!;
  const divRule = wrap.querySelector<HTMLElement>('[data-div-rule]')!;
  const divDel = wrap.querySelector<HTMLButtonElement>('[data-div-del]')!;
  const actionLabel = action.querySelector('span')!;
  let hasLine = false;
  let divSelected = false;
  let divRemoved = false;

  function update(msg?: string) {
    gapBtn.hidden = hasLine;
    gapLine.hidden = !hasLine;
    actionLabel.textContent = hasLine ? wrap.dataset.remove! : wrap.dataset.add!;
    divWrap.hidden = divRemoved;
    divBtn.setAttribute('aria-pressed', String(divSelected));
    divBtn.style.background = divSelected ? 'var(--tint-wash)' : 'transparent';
    divBtn.style.borderColor = divSelected ? 'var(--tint)' : 'transparent';
    divRule.style.height = divSelected ? '2px' : '1px';
    divRule.style.background = divSelected ? 'var(--tint)' : 'var(--rule)';
    divDel.hidden = !divSelected;
    status.textContent = msg ?? (hasLine ? `+ ${wrap.dataset.line} · ${gapInput.value.trim() || wrap.dataset.line}` : wrap.dataset.base!);
  }

  function toggleLine(focus: boolean) {
    hasLine = !hasLine;
    update();
    if (hasLine && focus) gapInput.focus();
  }

  gapBtn.addEventListener('click', () => toggleLine(true));
  gapRemove.addEventListener('click', () => toggleLine(false));
  gapInput.addEventListener('input', () => update());
  divBtn.addEventListener('click', () => {
    divSelected = !divSelected;
    update(divSelected ? `${wrap.dataset.divider} · ${divDel.textContent}` : undefined);
  });
  divDel.addEventListener('click', () => {
    divRemoved = true;
    divSelected = false;
    update(`${wrap.dataset.divider} · ${divDel.textContent}`);
  });
  action.addEventListener('click', () => toggleLine(true));
  update();
}
