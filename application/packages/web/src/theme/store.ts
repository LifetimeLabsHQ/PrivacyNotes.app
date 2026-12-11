import { isSpaceId, SPACE_SLOTS } from '../spaces';
import type { SpaceId, SpaceView } from '../spaces';

// ------------------------------------------------------------------
// Space scope (device-local per-space mode and palette overrides)
// ------------------------------------------------------------------

export const THEME_SPACE_KEY = 'privacynotes.theme.space';
export const THEME_SPACES: readonly SpaceView[] = ['all', ...SPACE_SLOTS];
export const OVERRIDE_SPACES: readonly SpaceId[] = SPACE_SLOTS;

function readStoredThemeSpace(): SpaceView {
  try {
    const v = localStorage.getItem(THEME_SPACE_KEY);
    return isSpaceId(v) ? v : 'all';
  } catch {
    return 'all';
  }
}

/** The active space driving the painted theme, and an optional Settings preview
 *  space while browsing space theme cards. */
let activeThemeSpace: SpaceView = readStoredThemeSpace();
let previewedThemeSpace: SpaceView | null = null;

export function getActiveThemeSpace(): SpaceView {
  return activeThemeSpace;
}

export function setActiveThemeSpace(space: SpaceView): void {
  activeThemeSpace = space;
}

export function reloadActiveThemeSpace(): void {
  activeThemeSpace = readStoredThemeSpace();
}

export function getPreviewedThemeSpace(): SpaceView | null {
  return previewedThemeSpace;
}

export function setPreviewedThemeSpace(space: SpaceView | null): void {
  previewedThemeSpace = space;
}

export function effectiveThemeSpace(): SpaceView {
  return previewedThemeSpace ?? activeThemeSpace;
}

// ------------------------------------------------------------------
// Shared reactive store (useSyncExternalStore)
// ------------------------------------------------------------------

/**
 * Subscribers notified whenever either axis changes. This is the
 * single source of truth - every useTheme() call shares it, so the
 * AppearanceSheet and the bottom-bar toggle can never desync.
 */
const themeListeners = new Set<() => void>();
let themeRevision = 0;

export function subscribeTheme(cb: () => void) {
  themeListeners.add(cb);
  return () => { themeListeners.delete(cb); };
}

export function emitThemeChange() {
  themeRevision += 1;
  themeListeners.forEach((cb) => cb());
}

export function getThemeSpaceSnapshot(): SpaceView { return activeThemeSpace; }
export function getThemeRevisionSnapshot(): number { return themeRevision; }
