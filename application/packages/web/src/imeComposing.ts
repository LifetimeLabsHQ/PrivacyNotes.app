import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * Whether a key belongs to the input method composing text, not the page:
 * Enter, Space, Tab, Escape, arrows and comma pick or cancel the conversion.
 * Safari sends the ending Enter after `compositionend` with keyCode 229.
 */
export function isImeComposing(event: KeyboardEvent | ReactKeyboardEvent): boolean {
  const key = 'nativeEvent' in event ? event.nativeEvent : event;
  return key.isComposing || key.keyCode === 229;
}
