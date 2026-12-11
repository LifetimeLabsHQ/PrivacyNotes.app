import { Extension, InputRule } from '@tiptap/core';
import { TYPED_SYMBOLS, typedSymbolBlocked } from './typedSymbols';

/**
 * Input rules for typed symbols, one per pair in typedSymbols.ts. TipTap
 * already skips code and undoes a rule on Backspace; the handler also skips
 * an open backtick (no code mark yet), a link and a web address. `enabled`
 * is read at each keystroke, so the setting applies to an open editor.
 */
export const TypedSymbols = Extension.create<{ enabled: () => boolean }>({
  name: 'typedSymbols',
  addOptions() {
    return { enabled: () => false };
  },
  addInputRules() {
    return TYPED_SYMBOLS.map(([pair, symbol]) => new InputRule({
      // No character of a pair is special in a pattern.
      find: new RegExp(`${pair}$`),
      handler: ({ state, range }) => {
        if (!this.options.enabled()) return null;
        const $from = state.doc.resolve(range.from);
        const link = state.schema.marks['link'];
        if (link && (state.doc.rangeHasMark(range.from, range.to, link) || link.isInSet($from.marks()))) return null;
        if (typedSymbolBlocked(state.doc.textBetween($from.start(), range.from, undefined, '\ufffc'))) return null;
        state.tr.insertText(symbol, range.from, range.to);
      },
    }));
  },
});
