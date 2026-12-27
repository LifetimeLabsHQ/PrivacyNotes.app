// Keyboard of the Vault view: hold-to-peek and the single-key shortcuts share one editable-target test.
import { StructuredPaneActive } from '../useSaveHotkey';
import { useContext, useEffect, useRef, useState } from 'react';
import { APP_KEYS, KEY_OS, matchesKey } from '../shortcutMatch';
import { singleKeysOn } from '../singleKeys';
import { hasOpenOverlay } from '../useEscapeToClose';
import { isImeComposing } from '../imeComposing';

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return ((tag === 'INPUT' || tag === 'TEXTAREA') && !(el as HTMLInputElement).readOnly) || tag === 'SELECT' || el.isContentEditable;
}

/** Holding Option (macOS) or Ctrl shows masked secrets; release, blur, a tab
 *  switch or any other key hides them again, so a shortcut such as Ctrl+C ends the peek. */
export function useHoldPeek(active: boolean): boolean {
  const enabled = useContext(StructuredPaneActive) && active;
  const [peeking, setPeeking] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setPeeking(false);
      return;
    }
    const peekKey = KEY_OS === 'mac' ? 'Alt' : 'Control';
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e) || hasOpenOverlay() || isEditableTarget(e.target)) {
        setPeeking(false);
        return;
      }
      if (e.key === peekKey) {
        const otherMod = e.metaKey || e.shiftKey || (KEY_OS === 'mac' ? e.ctrlKey : e.altKey);
        if (!otherMod) setPeeking(true);
      } else {
        setPeeking(false);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === peekKey) setPeeking(false);
    };
    const clear = () => setPeeking(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [enabled]);

  return enabled && peeking;
}

/** Key cap label for the hold-to-peek modifier on this OS. */
export const PEEK_KEY_CAP = KEY_OS === 'mac' ? '⌥' : 'Ctrl';

export function useVaultViewShortcuts(active: boolean, actions: {
  copyUser?: () => void;
  copySecret?: () => void;
  copyCode?: () => void;
  copyUrl?: () => void;
  openUrl?: () => void;
  toggleReveal?: () => void;
  largeView?: () => void;
  edit?: () => void;
}) {
  const enabled = useContext(StructuredPaneActive) && active;
  const ref = useRef(actions);
  ref.current = actions;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e) || !singleKeysOn() || hasOpenOverlay() || isEditableTarget(e.target)) return;
      const a = ref.current;
      let fn: (() => void) | undefined;
      if (matchesKey(e, APP_KEYS.vaultCopyUser)) fn = a.copyUser;
      else if (matchesKey(e, APP_KEYS.vaultCopySecret)) fn = a.copySecret;
      else if (matchesKey(e, APP_KEYS.vaultCopyCode)) fn = a.copyCode;
      else if (matchesKey(e, APP_KEYS.vaultCopyUrl)) fn = a.copyUrl;
      else if (matchesKey(e, APP_KEYS.vaultOpenUrl)) fn = a.openUrl;
      else if (matchesKey(e, APP_KEYS.vaultReveal)) fn = a.toggleReveal;
      else if (matchesKey(e, APP_KEYS.vaultLargeView)) fn = a.largeView;
      else if (matchesKey(e, APP_KEYS.vaultEdit)) fn = a.edit;
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
