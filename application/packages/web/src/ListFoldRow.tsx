import { useSyncExternalStore, type ReactNode } from 'react';
import { CaretDown } from './icons';
import { isDemoMode } from './demo';

/**
 * Whether a folded part of a list top is open, kept on this device like the
 * layout. The key `privacynotes.<name>` holds '1' while it is open; the demo
 * has its own key, because `?demo=1` runs on the same origin as a real install.
 */
export function deviceFold(name: string): { useOpen: () => boolean; set: (on: boolean) => void } {
  const key = () => (isDemoMode() ? `privacynotes.demo.${name}` : `privacynotes.${name}`);
  const listeners = new Set<() => void>();
  const read = (): boolean => {
    try {
      return localStorage.getItem(key()) === '1';
    } catch {
      return false;
    }
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => { listeners.delete(l); };
  };
  return {
    useOpen: () => useSyncExternalStore(subscribe, read, () => false),
    set: (on) => {
      try {
        if (on) localStorage.setItem(key(), '1');
        else localStorage.removeItem(key());
      } catch {
        // Storage refused (a private window): the row keeps its default.
      }
      listeners.forEach((l) => l());
    },
  };
}

/**
 * One line that folds what a list pane keeps above its items (the cards of
 * today, the storage gauge), drawn like a list group header. Folded, its end
 * holds what the hidden part would say; a click opens that part in place and
 * the row stays as its header.
 * Spec: docs/internal/design/ui-patterns.md section 220
 */
export function ListFoldRow({ label, open, onToggle, grid, as: Tag = 'li', children }: {
  label: string;
  open: boolean;
  onToggle: () => void;
  /** The row sits in a tile grid: it spans the columns and takes the grid's own gutter. */
  grid: boolean;
  as?: 'li' | 'div';
  /** The folded summary, at the row's end. */
  children?: ReactNode;
}) {
  return (
    <Tag className={grid ? 'col-span-full' : 'border-b border-divider/50'}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`w-full flex items-center gap-1.5 text-start text-small font-semibold text-pn-muted select-none cursor-pointer hover:text-pn ${grid ? 'py-1.5' : 'px-4 py-1.5'}`}
      >
        <CaretDown aria-hidden="true" className={`shrink-0 transition-transform ${open ? '' : '-rotate-90 rtl:rotate-90'}`} />
        <span className="shrink-0">{label}</span>
        {!open && children && (
          <span className="ms-auto flex min-w-0 items-center gap-1 overflow-hidden font-normal">{children}</span>
        )}
      </button>
    </Tag>
  );
}
