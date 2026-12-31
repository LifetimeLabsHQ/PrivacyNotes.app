import { createContext, useCallback, useContext, useLayoutEffect, useSyncExternalStore } from 'react';
import { isDemoMode } from './demo';

/**
 * The List / Grid / Auto layout choice, stored on this device only: a phone and
 * a desktop want different layouts, so a pick never goes to the synced settings
 * (their `viewMode` only seeds a device that has never picked). The demo has its
 * own key: `?demo=1` shares the origin of a real install.
 */
export type ViewMode = 'auto' | 'list' | 'grid';

/** The list stays mounted for swiping back. Menus portaled to the body must go with it. */
export const ListCoveredContext = createContext(false);

export function useDismissCoveredListMenu(onClose: () => void) {
  const covered = useContext(ListCoveredContext);
  useLayoutEffect(() => {
    if (covered) onClose();
  }, [covered, onClose]);
}

function storageKey(): string {
  return isDemoMode() ? 'privacynotes.demo.viewMode' : 'privacynotes.viewMode';
}

function readStored(): ViewMode | null {
  try {
    const v = localStorage.getItem(storageKey());
    return v === 'auto' || v === 'list' || v === 'grid' ? v : null;
  } catch {
    return null;
  }
}

let current: ViewMode | null = readStored();
const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function readDeviceViewMode(): ViewMode | null {
  return current;
}

export function setDeviceViewMode(next: ViewMode | null): void {
  if (current === next) return;
  current = next;
  try {
    if (next === null) localStorage.removeItem(storageKey());
    else localStorage.setItem(storageKey(), next);
  } catch {
    // Storage blocked - the pick still holds for this session.
  }
  for (const cb of listeners) cb();
}

/** This device's layout, falling back to the synced account value. */
export function useViewMode(synced: ViewMode): [ViewMode, (next: ViewMode) => void] {
  const local = useSyncExternalStore(subscribe, () => current, () => null);
  const set = useCallback((next: ViewMode) => setDeviceViewMode(next), []);
  return [local ?? synced, set];
}

/**
 * The device choice and its setter, provided once by NotesView so the list
 * preferences menu of every pane can show the Layout switch without each list
 * threading it through. Null outside NotesView, where the menu hides it.
 */
export const ViewModeContext = createContext<{ mode: ViewMode; set: (next: ViewMode) => void } | null>(null);
