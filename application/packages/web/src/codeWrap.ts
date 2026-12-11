/**
 * Long lines in a code block fold to the width; default ON, for phones. One device-local
 * value, since a fence stores only a language and a synced one would flip between devices.
 * Read lazily: the editor must not load theme.ts, which reads storage on import.
 */
import { createListeners } from './listeners';

const CODE_WRAP_KEY = 'privacynotes.codeWrap';

let active: boolean | null = null;
const { subscribe, notify } = createListeners();

export function getCodeWrap(): boolean {
  if (active === null) {
    try { active = localStorage.getItem(CODE_WRAP_KEY) !== '0'; } catch { active = true; }
  }
  return active;
}

/** `pn-wrap-code` on <html>: the one class every code block's CSS follows. */
export function paintCodeWrap(): void {
  document.documentElement.classList.toggle('pn-wrap-code', getCodeWrap());
}

export function setCodeWrap(on: boolean): void {
  active = on;
  paintCodeWrap();
  try { localStorage.setItem(CODE_WRAP_KEY, on ? '1' : '0'); } catch { /* the class still flipped */ }
  notify();
}

/** Every mounted code block repaints its toggle through this. */
export const subscribeCodeWrap = subscribe;
