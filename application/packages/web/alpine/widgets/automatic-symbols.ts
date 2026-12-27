import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { convertTypedSymbol, TYPED_SYMBOLS, undoTypedSymbol, type TypedSymbolChange } from '../../src/typedSymbols.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon(swapPath);

export function render(t: Translate, _locale: string) {
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  const note = `${t('looks:icons.train')} -> ${t('alpineExamples.ninja.lake')} (>= 12°C, <= 10 min)`;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.automatic-symbols'), subtitle: t('settings:appearance.typedSymbolsDesc'),
    body: `<label class="ex-text"><textarea rows="3" dir="auto" spellcheck="false" aria-label="${esc(t('notes:newMenu.note'))}"
      data-on="${esc(on)}" data-off="${esc(off)}" data-undo="${esc(t('notes:editor.undo'))}">${esc(note)}</textarea></label>
      <div class="ex-chips" dir="ltr" translate="no">${TYPED_SYMBOLS.map(([pair, sign]) =>
        `<button type="button"><code>${esc(pair)}</code> · <b>${sign}</b></button>`).join('')}</div>`,
    hint: t('settings:appearance.toolbarTabTyping'), action: on,
    actionIcon: icon('M8 6h8a6 6 0 0 1 0 12H8a6 6 0 0 1 0-12ZM16 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4'),
  });
}

export function mount({ root, status, action }: Controls) {
  const field = root.querySelector('textarea')!;
  const title = root.querySelector('.ex-title')!.textContent;
  const label = action.querySelector('span')!;
  let enabled = true;
  let last: TypedSymbolChange | null = null;
  action.setAttribute('aria-label', title);
  action.setAttribute('aria-pressed', 'true');
  function state() {
    status.textContent = `${title} · ${label.textContent}`;
  }
  action.addEventListener('click', () => {
    enabled = !enabled;
    last = null;
    action.setAttribute('aria-pressed', String(enabled));
    label.textContent = enabled ? field.dataset.on! : field.dataset.off!;
    state();
  });

  function convert() {
    last = null;
    const result = enabled && convertTypedSymbol(field.value, field.selectionEnd);
    if (!result) return state();
    last = result.change;
    field.value = result.value;
    field.setSelectionRange(result.caret, result.caret);
    status.textContent = `${last.pair} → ${result.value[last.at]} · ${field.dataset.undo} ⌫`;
  }
  field.addEventListener('input', event => {
    if (event instanceof InputEvent && !event.isComposing && event.inputType === 'insertText' && event.data?.length === 1) {
      convert();
    } else {
      last = null;
      state();
    }
  });
  function undo(event: Event) {
    if (!last || field.selectionStart !== field.selectionEnd) return;
    const result = undoTypedSymbol(field.value, field.selectionEnd, last);
    if (!result) return;
    event.preventDefault();
    field.value = result.value;
    field.setSelectionRange(result.caret, result.caret);
    status.textContent = `${field.dataset.undo} · ${last.pair}`;
    last = null;
  }
  field.addEventListener('keydown', event => {
    if (event.key === 'Backspace' && !event.isComposing && !event.altKey && !event.metaKey && !event.ctrlKey) undo(event);
  });
  field.addEventListener('beforeinput', event => {
    if (event.inputType === 'deleteContentBackward' && event.cancelable && !event.isComposing) undo(event);
  });
  root.querySelectorAll('.ex-chips button').forEach((button, index) => {
    button.addEventListener('click', () => {
      const [pair] = TYPED_SYMBOLS[index]!;
      field.focus();
      field.value += (/\S$/.test(field.value) ? ' ' : '') + pair;
      convert();
      field.scrollTop = field.scrollHeight;
    });
  });
}
