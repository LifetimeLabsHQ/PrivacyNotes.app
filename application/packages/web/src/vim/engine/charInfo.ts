import type { EditorView } from '@codemirror/view';
import { visible } from './lineNotes';
import { digraphOf } from './literalKey';
import { vimStateEffect, vimStateField } from './state';
import { charAt } from './unicode';

/** What `ga` says of a character and the ones that combine with it: their numbers, and the digraph that types each. */
function describeCharacter(char: string): string {
  if (char === '') return 'NUL';
  return Array.from(char, (one) => {
    const code = one.codePointAt(0)!;
    const pair = digraphOf(one);
    const small = code < 0x80;
    const gap = small ? '  ' : ' ';
    const hex = code.toString(16).padStart(small ? 2 : code < 0x10000 ? 4 : 8, '0');
    const octal = `${pair ? 'Oct' : 'Octal'} ${code.toString(8).padStart(3, '0')}`;
    return [`<${visible(one)}>${gap}${code}`, `Hex ${hex}`, `${octal}${pair ? `, Digr ${pair}` : ''}`].join(`,${gap}`);
  }).join(' ');
}

/** `ga` and `g8`. */
export function sayCharacter(view: EditorView, key: string): void {
  const { doc } = view.state;
  const { visual } = view.state.field(vimStateField);
  const head = visual?.head ?? view.state.selection.main.head;
  const { from, text } = doc.lineAt(head);
  const char = charAt(text, head - from);
  const said = key === '8' ? describeBytes(char) : describeCharacter(char);
  view.dispatch({ effects: vimStateEffect.of({ message: { text: said, isError: false, timestamp: Date.now() } }) });
}

/** What `g8` says: the bytes of a character in UTF-8, with a `+` before one that combines with it. */
function describeBytes(char: string): string {
  if (char === '') return 'NUL';
  const bytes = (one: string) => Array.from(new TextEncoder().encode(one), (b) => b.toString(16).padStart(2, '0')).join(' ');
  return Array.from(char, bytes).join(' + ');
}
