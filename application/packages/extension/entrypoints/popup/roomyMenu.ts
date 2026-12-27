/**
 * The app's `useContextMenu`, for a popup only as high as its screen (600 px
 * at most): a menu that needs more room grows the popup first, waits for the
 * browser to resize the window, then opens. Closing the menu gives it back.
 */
import { useEffect, useRef } from 'react';
import { useContextMenu, type ContextMenuItem } from '@web/ContextMenu';

// Spec: packages/extension/entrypoints/popup/style.css (the popup's max-height)
const MAX_HEIGHT = 600;
// The menu's rows as `ContextMenu` draws them (text-compact, py-1.5), a
// little high, so the estimate never comes up short.
const ROW = 34;
const HEADER = 30;
const SEPARATOR = 10;
const FRAME = 12;
const MARGIN = 8;
// The browser resizes the popup a moment later; the menu opens anyway after this.
const WAIT_MS = 150;

function menuHeight(items: ContextMenuItem[]): number {
  return items.reduce((h, it) => h + ('type' in it && it.type === 'separator' ? SEPARATOR : 'type' in it && it.type === 'header' ? HEADER : ROW), FRAME);
}

export function useRoomyMenu() {
  const menu = useContextMenu();
  const shown = !!menu.state;
  const generation = useRef(0);

  useEffect(() => {
    if (!shown) document.body.style.removeProperty('min-height');
  }, [shown]);

  const open = (
    e: Parameters<typeof menu.open>[0],
    items: ContextMenuItem[],
    keyboard?: boolean,
    clear?: Parameters<typeof menu.open>[3],
    alignEnd?: boolean,
    maxHeight?: number,
    minWidth?: number,
    maxWidth?: number,
    altItems?: ContextMenuItem[],
  ) => {
    const request = ++generation.current;
    const h = Math.max(menuHeight(items), altItems ? menuHeight(altItems) : 0);
    const need = Math.min(MAX_HEIGHT, Math.ceil(e.clientY + h + MARGIN));
    if (need <= window.innerHeight) return menu.open(e, items, keyboard, clear, alignEnd, maxHeight, minWidth, maxWidth);
    document.body.style.minHeight = `${need}px`;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      window.removeEventListener('resize', go);
      if (request === generation.current) menu.open(e, items, keyboard, clear, alignEnd, maxHeight, minWidth, maxWidth);
    };
    window.addEventListener('resize', go);
    window.setTimeout(go, WAIT_MS);
  };

  const close = () => {
    generation.current++;
    document.body.style.removeProperty('min-height');
    menu.close();
  };
  return { ...menu, open, close };
}
