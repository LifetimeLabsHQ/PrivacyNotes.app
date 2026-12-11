
/** Settings' device-local storage prefix, also its key in the docked-panel order. */
export const SETTINGS_DOCK_PREFIX = 'privacynotes.settings';
/** Graph's device-local storage prefix, also its key in the docked-panel order. */
export const GRAPH_DOCK_PREFIX = 'privacynotes.graph';

// Docked panels share one layer (z-40, under the app's windows and menus at
// z-50). The panel opened or clicked last sits one step above the others,
// so a panel drawn later does not cover it. Keyed by storage prefix: one window of each kind is open at a time. Its own
// tiny module, so the footer's gear can raise Settings without pulling
// `DockableWindow` onto the boot path.
export const DOCK_FRONT_Z = 41;
let dockFront: string | null = null;
const dockFrontListeners = new Set<() => void>();

export function subscribeDockFront(listener: () => void): () => void {
  dockFrontListeners.add(listener);
  return () => dockFrontListeners.delete(listener);
}

/** True when the docked panel with this storage prefix is in front. */
export function isDockFront(storagePrefix: string): boolean {
  return dockFront === storagePrefix;
}

// The panels docked right now, so a footer toggle can tell "covered by
// another docked panel" (raise it) from "in plain view" (close it).
const dockedNow = new Set<string>();

/** Records whether the panel with this storage prefix is docked right now. */
export function setDocked(storagePrefix: string, docked: boolean): void {
  if (docked) dockedNow.add(storagePrefix);
  else dockedNow.delete(storagePrefix);
}

/** True when this panel is docked and another docked panel sits in front of it. */
export function isDockedBehind(storagePrefix: string): boolean {
  return dockedNow.has(storagePrefix) && dockFront !== null && dockFront !== storagePrefix && dockedNow.has(dockFront);
}

/** Brings the docked panel with this storage prefix in front of the others. */
export function raiseDockedWindow(storagePrefix: string): void {
  if (dockFront === storagePrefix) return;
  dockFront = storagePrefix;
  for (const listener of dockFrontListeners) listener();
}
