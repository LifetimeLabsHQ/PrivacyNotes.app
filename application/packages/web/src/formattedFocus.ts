import { useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/react';

type Focusable = Pick<Editor, 'view' | 'isDestroyed'>;

/**
 * `:Formatted` focuses the Formatted editor once ready, without scrolling,
 * only while the focus is on the page or in it and went nowhere else since
 * the call, and while `still()` holds. Checked in the frame the focus is
 * given, as TipTap's focus waits a frame. `done` says whether it was given.
 */
export function focusFormattedEditor(editor: Focusable, done?: (given: boolean) => void, still: () => boolean = () => true): void {
  let moved = false;
  const onFocus = (e: FocusEvent) => {
    const dom = editor.isDestroyed ? null : editor.view?.dom;
    if (!(dom && e.target instanceof Node && dom.contains(e.target))) moved = true;
  };
  document.addEventListener('focusin', onFocus);
  requestAnimationFrame(() => {
    document.removeEventListener('focusin', onFocus);
    if (editor.isDestroyed) return;
    const active = document.activeElement;
    const given = !moved && still() && (!active || active === document.body || editor.view.dom.contains(active));
    if (given) editor.view.focus();
    done?.(given);
  });
}

/**
 * A `:Formatted` request for the rich editor of one item (a note or a file),
 * kept while that editor mounts again (a picture resolved after the switch,
 * so its URL is in the editor's key), until the user puts the focus
 * elsewhere, the item changes or `cancel` is called.
 */
export function useFormattedFocus(item: string) {
  const wanted = useRef<string | null>(null);
  useEffect(() => { wanted.current = null; }, [item]);
  useEffect(() => {
    const moved = (e: FocusEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.ProseMirror'))) wanted.current = null;
    };
    document.addEventListener('focusin', moved);
    return () => document.removeEventListener('focusin', moved);
  }, []);
  return {
    request: () => { wanted.current = item; },
    cancel: () => { wanted.current = null; },
    ready: (editor: Focusable) => {
      if (wanted.current !== item) return;
      const still = () => wanted.current === item;
      focusFormattedEditor(editor, (given) => { if (!given && still()) wanted.current = null; }, still);
    },
  };
}
