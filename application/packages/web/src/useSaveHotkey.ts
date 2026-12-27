import { createContext, useContext, useEffect, useRef, type RefObject } from 'react';
import { isImeComposing } from './imeComposing';
import { APP_KEYS, keyText, matchesKey } from './shortcutMatch';
import { useIsTouchDevice } from './useIsMobile';
import { hasOpenOverlay } from './useEscapeToClose';

export const StructuredPaneActive = createContext(true);

/**
 * Mod+Enter saves the open edit form, from inside its fields too, under one
 * key (`vaultSave`, so a person's own binding carries over). `inWindow`: the
 * form is itself a window, so an open window does not stop the key. Returns
 * the key's text for the Save button, empty on touch.
 */
export function useSaveHotkey(
  active: boolean,
  onSave: () => void,
  inWindow = false,
  form?: RefObject<HTMLElement | null>,
): string {
  const focused = useContext(StructuredPaneActive);
  const save = useRef(onSave);
  save.current = onSave;
  const isTouch = useIsTouchDevice();
  useEffect(() => {
    if (!active || (!focused && !inWindow)) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e) || (!inWindow && hasOpenOverlay())) return;
      if (!matchesKey(e, APP_KEYS.vaultSave)) return;
      const owner = e.target instanceof Element ? e.target.closest('[data-structured-form]') : null;
      if (form && owner && owner !== form.current) return;
      e.preventDefault();
      save.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, focused, inWindow, form]);
  return isTouch ? '' : keyText('vaultSave');
}
