import type { EngineHost } from './engineHost';
import { vimStateEffect } from './state';
import { failHere, tabKept } from './engineMotion';
import { MARK_NAMES, MARK_SET_TAKES, isBeyond, markAs, markPos } from './marks';

/** `m{key}` at `pos`, in normal or visual mode. A key vim refuses (`<Right>`, `!`) fails, which ends a running macro or mapping. */
export function setMarkKey(host: EngineHost, key: string, pos: number): void {
  if (!MARK_SET_TAKES.test(key)) host.setLastCommandOk(false);
  else host.view.dispatch({ effects: vimStateEffect.of(markAs(host.view.state.doc, host.vim(), key, pos)) });
}

/**
 * Where the mark `'{key}` or `` `{key} `` names, or null with the pending
 * keys cleared after an error (E78 for a key that names no mark, E20 for a
 * mark not set), which ends a running macro or mapping.
 */
export function markPosForKey(host: EngineHost, key: string): number | null {
  const { state } = host.view;
  const fail = (text: string) => {
    failHere(host, { message: { text, isError: true, timestamp: Date.now() }, ...tabKept(host) });
    return null;
  };
  const pos = MARK_NAMES.test(key) ? markPos(state.doc, state.selection.main.head, host.vim(), key) : null;
  if (pos === null) return fail(!MARK_NAMES.test(key) ? 'E78: Unknown mark' : isBeyond(state.doc, host.vim(), key) ? 'E19: Mark has invalid line number' : 'E20: Mark not set');
  return pos;
}
