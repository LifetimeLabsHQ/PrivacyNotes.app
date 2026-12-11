import type { SpaceId, SpaceView } from '../spaces';
import { effectiveThemeSpace, emitThemeChange } from './store';

// ------------------------------------------------------------------
// Light / dark axis
// ------------------------------------------------------------------

const STORAGE_KEY = 'privacynotes.theme';

export function themeModeKey(space: SpaceView): string {
  return space === 'all' ? STORAGE_KEY : `${STORAGE_KEY}.${space}`;
}

/** The appearance actually painted on <html>. */
export type Theme = 'light' | 'dark';

/** What the user chose. 'auto' defers to the OS. */
export type ThemeMode = Theme | 'auto';

/** Picker order, Auto first (matches the View segmented right below it). */
export const THEME_MODES: readonly ThemeMode[] = ['auto', 'light', 'dark'];

/**
 * The OS preference right now. Deliberately asks for `light` rather than
 * `dark`: a browser that cannot answer (no matchMedia, no preference)
 * then lands on dark, which is what this app has always fallen back to.
 */
export function getSystemTheme(): Theme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** Read an explicit mode override stored for a space, or null if it follows All. */
export function getSpaceModeOverride(space: SpaceId): ThemeMode | null {
  const stored = localStorage.getItem(themeModeKey(space));
  if (stored === 'light' || stored === 'dark' || stored === 'auto') return stored;
  return null;
}

/** Whether a space stores its own mode override on this device. */
export function hasSpaceModeOverride(space: SpaceView): boolean {
  return space !== 'all' && getSpaceModeOverride(space) !== null;
}

/** Read the stored mode for a space (defaulting to the currently painted space).
 *  Spaces fall back to All when unset; anything unrecognised (including a
 *  fresh install) means follow the system. */
export function getStoredThemeMode(space: SpaceView = effectiveThemeSpace()): ThemeMode {
  if (space !== 'all') {
    const override = getSpaceModeOverride(space);
    if (override !== null) return override;
  }
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark' || stored === 'auto') return stored;
  return 'auto';
}

/** Effective mode ('auto' | 'light' | 'dark') for one space, for Settings > Design space cards. */
export function spaceThemeMode(space: SpaceView): ThemeMode {
  return getStoredThemeMode(space);
}

/** The stored mode resolved to something paintable. */
export function getStoredTheme(space: SpaceView = effectiveThemeSpace()): Theme {
  const mode = getStoredThemeMode(space);
  return mode === 'auto' ? getSystemTheme() : mode;
}

/**
 * Browser and OS chrome color: the Android Chrome address bar, the iOS
 * Safari / installed-PWA status bar, the Android task switcher card.
 * Values mirror the two metas in index.html.
 */
const THEME_COLOR: Record<Theme, string> = { light: '#F5F5F5', dark: '#171514' };

/**
 * Keep `theme-color` in step with the painted theme.
 *
 * index.html ships two metas gated on `prefers-color-scheme`, which is
 * the right answer before JS boots and while the mode is 'auto', but
 * wrong the moment someone pins Light on a dark OS - the app went light
 * and the address bar stayed charcoal. Once we are running we own the
 * value, so the media-gated pair is dropped and replaced by a single
 * meta we rewrite on every paint.
 *
 * Deliberately not palette-aware: Cream and Slate sit close enough to
 * the default surfaces that a per-theme table would be churn for a strip
 * of browser chrome.
 */
function paintThemeColorMeta(theme: Theme): void {
  const head = document.head;
  if (!head) return;
  head.querySelectorAll('meta[name="theme-color"][media]').forEach((m) => m.remove());
  let meta = head.querySelector<HTMLMetaElement>('meta[name="theme-color"]:not([media])');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    head.appendChild(meta);
  }
  meta.content = THEME_COLOR[theme];
}

declare global {
  interface Window {
    /** Installed by MainActivity.kt in the Android app; absent everywhere else. */
    __pnBars?: { set: (color: string, dark: boolean) => void };
  }
}

/**
 * Android system-bar strips (#205).
 *
 * The Android app consumes the window insets to fix the soft keyboard, so
 * the webview does not draw under the status and navigation bars - the
 * activity paints those strips itself. It has no way to know what we
 * painted, and guessing from the system uiMode got it wrong twice over:
 * the light/dark MODE can be pinned against the OS, and the color theme
 * on top of it (Cream, Slate, Navy) lands nowhere near either default. A
 * Cream app on a dark phone showed black bars.
 *
 * So push, on every theme change of either axis. `--pn-surface-0` is the
 * app shell's own background (NotesView's `h-dvh` column), which is what
 * sits against both strips, and its default light/dark values are the two
 * colors the activity used to hardcode - this generalizes them rather
 * than replacing them.
 *
 * Unlike the `theme-color` meta above, this one IS palette-aware: a strip
 * physically touching the app's own chrome shows a seam that a browser
 * address bar never does.
 *
 * The Windows app paints its title bar from the same value, below, and
 * every desktop app takes light or dark from it for the own storage prompt
 * (own-storage.md, PR 4, rule 12). Inert on the web (no bridge, no call).
 */
export function paintNativeBars(): void {
  const bars = window.__pnBars;
  const desktop = ['windows', 'linux', 'darwin'].includes(__PN_BUILD_PLATFORM__);
  if (!bars && !desktop) return;
  const root = document.documentElement;
  const surface = cssChannels(root, '--pn-surface-0');
  if (!surface) return;
  const dark = root.classList.contains('dark');
  if (bars) {
    // Android wants #RRGGBB.
    bars.set(`#${surface.map((n) => n.toString(16).padStart(2, '0')).join('')}`, dark);
    return;
  }
  // The Windows title bar (#525): the shell color and the text color on
  // Windows 11, and dark or light everywhere. Under Auto the window theme is
  // handed back to the system, because pinning it also pins the web view's
  // `prefers-color-scheme`, and Auto would then never see the system again.
  const text = cssChannels(root, '--pn-text');
  if (!text) return;
  void (async () => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('set_title_bar_colors', {
        caption: surface,
        text,
        dark: getStoredThemeMode() === 'auto' ? null : dark,
      });
    } catch {
      /* An older build with no such command keeps the system title bar. */
    }
  })();
}

/** A palette value as its three RGB channels. Palette values are stored as
 *  space-separated channels so Tailwind can wrap them in rgb() with an alpha. */
function cssChannels(root: HTMLElement, name: string): [number, number, number] | null {
  const channels = getComputedStyle(root).getPropertyValue(name).trim().split(/\s+/).map(Number);
  if (channels.length !== 3 || channels.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return channels as [number, number, number];
}

let themeTransitionFrame = 0;
/** Theme colors must settle before control hover transitions resume. */
export function suppressThemeTransitions(): void {
  const root = document.documentElement;
  root.classList.add('pn-theme-switching');
  cancelAnimationFrame(themeTransitionFrame);
  themeTransitionFrame = requestAnimationFrame(() => {
    themeTransitionFrame = requestAnimationFrame(() => root.classList.remove('pn-theme-switching'));
  });
}

/** Tracks whether paintTheme() has mirrored mode onto <html> at least once. */
let hasPaintedTheme = false;

/** Paint a resolved theme without animating every mounted item.
 */
export function paintTheme(theme: Theme): void {
  hasPaintedTheme = true;
  const root = document.documentElement;
  if (root.classList.contains('dark') !== (theme === 'dark')) suppressThemeTransitions();
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  // Clear the pre-CSS background set by public/theme-boot.js now that index.css owns html.
  root.style.removeProperty('background-color');
  paintThemeColorMeta(theme);
  paintNativeBars();
}

/**
 * A mode painted for a moment without being stored. Settings uses it when a
 * pick of the other mode must not change the stored mode: under Auto, and
 * for a free account's preview of a Pro theme. The pick shows at once and
 * the stored mode stays. A real mode choice, or peekThemeMode(null) when
 * Settings closes, ends it.
 */
let peekTheme: Theme | null = null;

export function getPeekTheme(): Theme | null {
  return peekTheme;
}

export function clearPeekTheme(): void {
  peekTheme = null;
}

export function peekThemeMode(next: Theme | null): void {
  if (next === peekTheme) return;
  peekTheme = next;
  paintTheme(next ?? getStoredTheme());
  emitThemeChange();
}

/** Persist a mode for an explicit space and paint whatever the effective space now resolves to. */
export function applyThemeModeForSpace(mode: ThemeMode, space: SpaceView): Theme {
  peekTheme = null;
  localStorage.setItem(themeModeKey(space), mode);
  const resolved = getStoredTheme();
  paintTheme(resolved);
  return resolved;
}

/** Repaint from the stored preference. Views call this on entry and exit
 *  so a stale paint from a previous view never survives a transition.
 *  (This used to release the marketing page's forced-light pin; the pin
 *  was retired when the landing shipped its washi dark palette.) */
export function applyStoredTheme(): Theme {
  const resolved = getStoredTheme();
  paintTheme(resolved);
  return resolved;
}

/**
 * Repaint when the OS flips, but only while the mode is 'auto'.
 * Registered once from initTheme() and never torn down - it has to
 * outlive every view.
 *
 * The color theme needs nothing here. <html> carries the light slot and
 * the dark slot at once, and each palette's CSS block is scoped to its own
 * mode (`:root:not(.dark).theme-warm-cream`, `:root.dark.theme-oled`), so
 * the flip alone moves the screen from one to the other.
 */
export function watchSystemTheme(): void {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  const mql = window.matchMedia('(prefers-color-scheme: light)');
  mql.addEventListener('change', () => {
    if (getStoredThemeMode() !== 'auto' || peekTheme) return;
    paintTheme(getSystemTheme());
    emitThemeChange();
  });
}

/** Snapshot functions for useSyncExternalStore. */
export function getThemeSnapshot(): Theme { return peekTheme ?? getStoredTheme(); }
export function getThemeModeSnapshot(): ThemeMode { return getStoredThemeMode(); }

/** The mode currently painted on <html> (falls back to stored mode before first paint). */
export function getPaintedMode(): Theme {
  if (hasPaintedTheme && typeof document !== 'undefined' && document.documentElement) {
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  }
  return getThemeSnapshot();
}
