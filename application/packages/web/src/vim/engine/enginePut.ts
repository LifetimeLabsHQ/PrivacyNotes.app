import { executePut } from './put';
import { typeInsertion } from './engineMacro';
import type { EngineHost } from './engineHost';

/**
 * A put in normal mode: `p` and `P`, after `g` with the caret behind the text, after `[` or `]` with
 * the indent of the caret's line, after `z` without spaces behind a block's short lines.
 */
export function putByKey(host: EngineHost, first: '' | 'g' | 'z' | '[' | ']', key: string, count: number, hasCount: boolean): true {
  const { view, registers, callbacks } = host;
  const { register } = host.vim().pending;
  const opts = { before: key === 'P' || first === '[', afterEnd: first === 'g', adjustIndent: first === '[' || first === ']', count };
  host.resetPending();
  // That one is typed, and `.` repeats the insertion this makes.
  if (register === '.' && registers.get('.')) {
    typeInsertion(host, opts.before ? 'i' : 'a', count, opts.afterEnd);
    return true;
  }
  const put = () => executePut(view, host.vim(), registers, register, { ...opts, unpadded: first === 'z' });
  if ((register === '+' || register === '*') && callbacks?.onAsyncPut) host.askClipboard((goOn) => callbacks.onAsyncPut!({ view, regName: register, goOn }), put);
  else if (!put()) host.setLastCommandOk(false);
  host.recordEdit({ keys: [...(first ? [first] : []), key], count: hasCount ? count : null, register });
  return true;
}
