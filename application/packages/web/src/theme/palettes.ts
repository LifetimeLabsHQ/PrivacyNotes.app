import { isDemoMode } from '../demo';
import { isValidCustomIconDataUrl } from '../customIcons';
import { FREE_SEASONAL_THEME_IDS } from '../seasonalThemes';
import type { SpaceId, SpaceView } from '../spaces';
import {
  effectiveThemeSpace,
  emitThemeChange,
  getActiveThemeSpace,
  getPreviewedThemeSpace,
  OVERRIDE_SPACES,
  reloadActiveThemeSpace,
  setActiveThemeSpace,
  setPreviewedThemeSpace,
  THEME_SPACE_KEY,
  THEME_SPACES,
} from './store';
import {
  applyThemeModeForSpace,
  clearPeekTheme,
  getPeekTheme,
  getSpaceModeOverride,
  getStoredTheme,
  paintNativeBars,
  paintTheme,
  suppressThemeTransitions,
  themeModeKey,
} from './mode';
import type { Theme, ThemeMode } from './mode';

// ------------------------------------------------------------------
// Color theme axis
// ------------------------------------------------------------------

/**
 * Two slots per scope, light and dark, so Auto switches between the user's own
 * pair. `all` is the base pair (All, Spaces off, fallback for a space without its
 * own theme); `personal` and `work` store optional device-local overrides. The
 * legacy single-palette key is read to seed the base slot of its mode, never written.
 */
const LEGACY_COLOR_THEME_KEY = 'privacynotes.colorTheme';

function colorThemeKey(space: SpaceView, mode: Theme): string {
  return space === 'all'
    ? `privacynotes.colorTheme.${mode}`
    : `privacynotes.colorTheme.${space}.${mode}`;
}

function customThemeKey(space: SpaceView, mode: Theme): string {
  return space === 'all'
    ? `privacynotes.customTheme.${mode}`
    : `privacynotes.customTheme.${space}.${mode}`;
}

/**
 * Available color themes, grouped by mode. 'default' is the built-in palette
 * and needs no class on <html>; named themes add `theme-<name>`, which
 * activates the CSS custom property overrides in index.css.
 */
const COLOR_THEMES = [
  'default',
  'warm-cream',
  'slate',
  'sage',
  'soft-dark',
  'navy-depths',
  'oled',
] as const;
export type ColorTheme = (typeof COLOR_THEMES)[number];

/** Display names for the picker UI. */
const NAMED_THEMES: Record<Exclude<ColorTheme, 'default'>, string> = {
  'warm-cream': 'Cream',
  'slate': 'Slate',
  'sage': 'Sage',
  'soft-dark': 'Soft',
  'navy-depths': 'Navy',
  'oled': 'OLED',
};

export function themeDisplayName(ct: ColorTheme, mode: Theme): string {
  if (ct === 'default') return mode === 'dark' ? 'Alps Night' : 'Alps Day';
  return NAMED_THEMES[ct];
}

/** Swatch colors per theme - 3 vertical stripes: sidebar tone, accent,
    text. Stripe one is the sidebar (`--pn-surface-0`), never the list or
    the editor tone: it is the widest spread the palettes have, so it is
    what makes one chip read as a different theme from the next.
    The Design pane's cards and Ninja's theme rows draw it. */
const SWATCH: Record<ColorTheme, [string, string, string]> = {
  'default': ['#F1F6FE', '#2858D9', '#101B2D'],
  'warm-cream': ['#E1D8C4', '#1840B1', '#2D2416'],
  'slate': ['#DDE1E8', '#4338CA', '#121524'],
  'soft-dark': ['#1C1F26', '#89B7E6', '#CDD3DE'],
  'navy-depths': ['#0D1321', '#83A4F8', '#D4DAE7'],
  'sage': ['#E1E7DE', '#2B6A4D', '#17201A'],
  'oled': ['#000000', '#4A90D9', '#E8E8E8'],
};

/** The default slot stands for whichever palette the painted mode uses, so
    unlike a named theme it has one set of stripes per mode. The table above
    holds the light one. */
const SWATCH_DEFAULT_DARK: [string, string, string] = ['#171514', '#96B7FF', '#E4E0D9'];

export function themeSwatch(ct: ColorTheme, dark: boolean): [string, string, string] {
  return ct === 'default' && dark ? SWATCH_DEFAULT_DARK : SWATCH[ct];
}

/** Themes available for a given mode (for the picker grid). */
export const LIGHT_THEMES: ColorTheme[] = ['default', 'warm-cream', 'slate', 'sage'];
export const DARK_THEMES: ColorTheme[] = ['default', 'soft-dark', 'navy-depths', 'oled'];

/** Themes available on the free tier (everything else requires Pro). */
export const FREE_THEMES: ReadonlySet<ColorTheme> = new Set(['default']);

/** Type guard. */
export function isColorTheme(v: unknown): v is ColorTheme {
  return typeof v === 'string' && (COLOR_THEMES as readonly string[]).includes(v);
}

/** The mode a named palette belongs to. `default` belongs to both. */
function modeOf(ct: ColorTheme): Theme | null {
  if (ct === 'default') return null;
  return (LIGHT_THEMES as readonly string[]).includes(ct) ? 'light' : 'dark';
}

// ------------------------------------------------------------------
// Custom themes in a slot
// ------------------------------------------------------------------

/**
 * A slot holds a built-in palette, or a custom theme by its id. The device keeps
 * a snapshot of its colors, so first paint needs no settings blob. Fixed classes
 * and one generated <style> keep theme ids out of CSS; the stylesheet does not grow
 * with the list.
 */
export type CustomChoice = `custom:${string}`;
export type ThemeChoice = ColorTheme | CustomChoice;

export interface CustomSnapshot {
  id: string;
  /** The canonical theme code, so a synced edit can be told from no change. */
  code: string;
  mode: Theme;
  /** `#RRGGBB` per token, without the `--pn-` prefix. */
  colors: Record<string, string>;
  /** Set when the theme keeps the logo in its original colors. */
  logo?: 'original';
  /** Optional user-uploaded custom sidebar app icon (validated raster data URL). */
  icon?: string;
}

export const customChoice = (id: string): CustomChoice => `custom:${id}`;
export function customIdOf(choice: string): string | null {
  return choice.startsWith('custom:') ? choice.slice('custom:'.length) : null;
}
/** Whether a free account may keep this choice. */
export function isFreeTheme(choice: ThemeChoice): boolean {
  if (FREE_THEMES.has(choice as ColorTheme)) return true;
  const id = customIdOf(choice);
  return id !== null && FREE_SEASONAL_THEME_IDS.has(id);
}

// The tokens a custom theme sets; TOKEN_KEYS in themeCode.ts, and
// a test keeps the two lists equal.
const CUSTOM_TOKENS = [
  'surface-0', 'surface-1', 'surface-2', 'track', 'divider',
  'text', 'text-soft', 'text-muted',
  'accent', 'accent-hover', 'accent-fill', 'accent-fill-hover',
  'danger', 'warning', 'success',
] as const;

/** A snapshot from storage, or null unless every part of it is what one holds. */
function validSnapshot(raw: unknown, mode: Theme): CustomSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<CustomSnapshot>;
  if (typeof r.id !== 'string' || !/^[a-z0-9]{12}$/.test(r.id)) return null;
  if (typeof r.code !== 'string' || r.code.length > 512 || r.mode !== mode) return null;
  const colors = r.colors;
  if (!colors || typeof colors !== 'object') return null;
  const out: Record<string, string> = {};
  for (const key of CUSTOM_TOKENS) {
    const v = (colors as Record<string, unknown>)[key];
    if (typeof v !== 'string' || !/^#[0-9A-F]{6}$/.test(v)) return null;
    out[key] = v;
  }
  // Optional: a snapshot written before the label or the paper key has
  // neither; the label then keeps the accent and the paper the background.
  for (const key of ['label', 'paper']) {
    const v = (colors as Record<string, unknown>)[key];
    if (v === undefined) continue;
    if (typeof v !== 'string' || !/^#[0-9A-F]{6}$/.test(v)) return null;
    out[key] = v;
  }
  // Optional too: a theme that tints the logo, as every theme does unless it
  // says otherwise, has none.
  if (r.logo !== undefined && r.logo !== 'original') return null;
  if (r.icon !== undefined && !isValidCustomIconDataUrl(r.icon)) return null;
  return {
    id: r.id,
    code: r.code,
    mode,
    colors: out,
    ...(r.logo ? { logo: r.logo } : {}),
    ...(r.icon ? { icon: r.icon } : {}),
  };
}

function readSnapshot(space: SpaceView, mode: Theme): CustomSnapshot | null {
  try {
    return validSnapshot(JSON.parse(localStorage.getItem(customThemeKey(space, mode)) ?? 'null'), mode);
  } catch {
    return null;
  }
}

const storedSnapshots = Object.fromEntries(
  THEME_SPACES.map((space) => [
    space,
    { light: readSnapshot(space, 'light'), dark: readSnapshot(space, 'dark') },
  ]),
) as Record<SpaceView, Record<Theme, CustomSnapshot | null>>;
/** A theme shown without being saved: the builder and a pasted code. */
const previewSnapshots: Record<Theme, CustomSnapshot | null> = { light: null, dark: null };

/** Read an explicit override stored for a space, or null if it follows All. */
export function getSpaceOverride(space: SpaceId, mode: Theme): ThemeChoice | null {
  const stored = localStorage.getItem(colorThemeKey(space, mode));
  if (!stored) return null;
  if (customIdOf(stored) !== null) {
    const snap = storedSnapshots[space][mode];
    return snap && stored === customChoice(snap.id) ? (stored as CustomChoice) : null;
  }
  if (isColorTheme(stored) && (stored === 'default' || modeOf(stored) === mode)) return stored;
  return null;
}

/** Whether Personal or Work has its own mode or theme override on this device. */
export function hasSpaceThemeOverride(space: SpaceView): boolean {
  if (space === 'all') return false;
  return (
    getSpaceModeOverride(space) !== null ||
    getSpaceOverride(space, 'light') !== null ||
    getSpaceOverride(space, 'dark') !== null
  );
}

/** Read one slot for a space (defaulting to the currently painted space).
 *  Personal and Work fall back to All when unset; All falls back to the legacy
 *  single key when never written. A custom choice stands only while the device
 *  holds its snapshot. */
export function getStoredColorTheme(mode: Theme, space: SpaceView = effectiveThemeSpace()): ThemeChoice {
  if (typeof localStorage === 'undefined') return 'default';
  if (space !== 'all') {
    const override = getSpaceOverride(space, mode);
    if (override !== null) return override;
  }
  const stored = localStorage.getItem(colorThemeKey('all', mode));
  if (stored && customIdOf(stored) !== null) {
    const snap = storedSnapshots.all[mode];
    return snap && stored === customChoice(snap.id) ? (stored as CustomChoice) : 'default';
  }
  if (isColorTheme(stored) && (stored === 'default' || modeOf(stored) === mode)) return stored;
  let legacy = localStorage.getItem(LEGACY_COLOR_THEME_KEY);
  if (legacy === 'cool-white') legacy = 'slate'; // the stored name of 'slate' in older installs
  if (isColorTheme(legacy) && modeOf(legacy) === mode) return legacy;
  return 'default';
}

function getStoredSnapshot(mode: Theme, space: SpaceView = effectiveThemeSpace()): CustomSnapshot | null {
  if (space !== 'all' && getSpaceOverride(space, mode) !== null) {
    return storedSnapshots[space][mode];
  }
  return storedSnapshots.all[mode];
}

/** Whether any space slot (All, Personal, or Work) holds a custom theme, even
 *  one whose snapshot is not on this device yet (a restored settings backup). */
export function hasAnyCustomThemeSlot(): boolean {
  return THEME_SPACES.some((space) =>
    (['light', 'dark'] as const).some((mode) => customIdOf(localStorage.getItem(colorThemeKey(space, mode)) ?? '') !== null),
  );
}

/** Summary of one space's resolved palette for one mode, for Settings > Design space cards. */
export function spaceThemeInfo(space: SpaceView, mode: Theme): {
  choice: ThemeChoice;
  name: string;
  swatch: [string, string, string];
  inherited: boolean;
} {
  const choice = getStoredColorTheme(mode, space);
  const inherited = space !== 'all' && !hasSpaceThemeOverride(space);
  if (customIdOf(choice) !== null) {
    const snap = getStoredSnapshot(mode, space);
    const c = snap?.colors;
    return {
      choice,
      name: snap?.code.split(':')[1] ?? themeDisplayName('default', mode),
      swatch: [c?.['surface-0'] ?? themeSwatch('default', mode === 'dark')[0], c?.accent ?? themeSwatch('default', mode === 'dark')[1], c?.text ?? themeSwatch('default', mode === 'dark')[2]],
      inherited,
    };
  }
  const ct = choice as ColorTheme;
  return { choice, name: themeDisplayName(ct, mode), swatch: themeSwatch(ct, mode === 'dark'), inherited };
}

/** The palette shown in each slot (may differ from storage during a preview). */
const activeColorThemes: Record<Theme, ThemeChoice> = {
  light: getStoredColorTheme('light'),
  dark: getStoredColorTheme('dark'),
};

export function getActiveColorTheme(mode: Theme): ThemeChoice { return activeColorThemes[mode]; }
export function getLightColorThemeSnapshot(): ThemeChoice { return activeColorThemes.light; }
export function getDarkColorThemeSnapshot(): ThemeChoice { return activeColorThemes.dark; }

/** The snapshot a slot paints, if it shows a custom theme. */
export function slotSnapshot(mode: Theme): CustomSnapshot | null {
  const id = customIdOf(activeColorThemes[mode]);
  if (!id) return null;
  const snap = previewSnapshots[mode] ?? getStoredSnapshot(mode, effectiveThemeSpace());
  return snap && snap.id === id ? snap : null;
}

/** What a slot paints now, a preview included: the choice, and its snapshot
 *  when the choice is a custom theme. */
export function paintedSlot(mode: Theme): { choice: ThemeChoice; snapshot: CustomSnapshot | null } {
  return { choice: activeColorThemes[mode], snapshot: slotSnapshot(mode) };
}

export function syncActiveSlots(): void {
  const space = effectiveThemeSpace();
  for (const mode of ['light', 'dark'] as const) {
    const preview = previewSnapshots[mode];
    activeColorThemes[mode] = preview ? customChoice(preview.id) : getStoredColorTheme(mode, space);
  }
  paintColorThemes();
}

/** Keep the painted mode and theme aligned with the open space (or 'all' when Spaces is off). */
export function setThemeSpace(space: SpaceView): void {
  const changed = getActiveThemeSpace() !== space;
  setActiveThemeSpace(space);
  if (!isDemoMode()) {
    try {
      if (space === 'all') localStorage.removeItem(THEME_SPACE_KEY);
      else localStorage.setItem(THEME_SPACE_KEY, space);
    } catch { /* storage unavailable */ }
  }
  if (!changed) return;
  if (getPreviewedThemeSpace() === null) {
    clearPeekTheme();
    paintTheme(getStoredTheme());
    syncActiveSlots();
  }
  emitThemeChange();
}

/** Temporarily paint another space's mode and theme while editing its card in Settings > Design. */
export function previewThemeSpace(space: SpaceView | null): void {
  if (getPreviewedThemeSpace() === space) return;
  setPreviewedThemeSpace(space);
  clearPeekTheme();
  paintTheme(getStoredTheme());
  syncActiveSlots();
  emitThemeChange();
}

/** Which space a theme pick without an explicit target writes to: an active
 *  Settings preview card, else the open space if it already has its own theme,
 *  else All so single-theme users keep changing the whole app. */
function targetWriteSpace(explicit?: SpaceView): SpaceView {
  if (explicit) return explicit;
  const previewed = getPreviewedThemeSpace();
  if (previewed) return previewed;
  const active = getActiveThemeSpace();
  if (active !== 'all' && hasSpaceThemeOverride(active)) return active;
  return 'all';
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');

/** The one generated stylesheet: a mode-scoped rule per slot that shows a
 *  custom theme, built from validated hex and allowlisted token names. It is
 *  unlayered, so it outranks the palette blocks in index.css. */
function paintCustomRules(): void {
  const rules: string[] = [];
  for (const mode of ['light', 'dark'] as const) {
    const snap = slotSnapshot(mode);
    if (!snap) continue;
    const selector = mode === 'dark' ? ':root.dark.theme-custom-dark' : ':root:not(.dark).theme-custom-light';
    const decls = CUSTOM_TOKENS.map((k) => `--pn-${k}:${channels(snap.colors[k]!)}`);
    // The folder and tag ink, which also colors the Jump to hover. A snapshot
    // from before it existed has none and keeps the mode's value until the
    // slot is reconciled.
    const label = snap.colors.label;
    if (label) decls.push(`--pn-label:${channels(label)}`);
    // The writing area; without one it is the background.
    decls.push(`--pn-paper:${channels(snap.colors.paper ?? snap.colors['surface-2']!)}`);
    rules.push(`${selector}{${decls.join(';')}}`);
  }
  let el = document.getElementById('pn-custom-themes');
  if (rules.length === 0) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('style');
    el.id = 'pn-custom-themes';
    document.head.append(el);
  }
  el.textContent = rules.join('\n');
}

/** Put both slots on <html>. Each palette's CSS block is scoped to its own
 *  mode, so only the slot of the painted mode applies, and a mode flip needs
 *  no repaint here. */
function paintColorThemes(): void {
  const root = document.documentElement;
  suppressThemeTransitions();
  // Snapshot first: removing while iterating a live classList skips entries.
  const toRemove = [...root.classList].filter((c) => c.startsWith('theme-') || c.startsWith('logo-'));
  toRemove.forEach((c) => root.classList.remove(c));
  for (const mode of ['light', 'dark'] as const) {
    const ct = activeColorThemes[mode];
    if (customIdOf(ct) !== null) {
      const snap = slotSnapshot(mode);
      if (snap) root.classList.add(`theme-custom-${mode}`);
      // A theme that keeps the logo in its original colors, for its own mode
      // only (index.css, the logo tint block).
      if (snap?.logo) root.classList.add(`logo-${mode}-${snap.logo}`);
    } else if (ct !== 'default') {
      root.classList.add(`theme-${ct}`);
    }
  }
  paintCustomRules();
  paintNativeBars();
}

/** Show a palette in one slot without saving it: a free user's preview, or
 *  a page that shows the defaults while it is on screen. */
export function previewColorTheme(mode: Theme, ct: ThemeChoice): void {
  activeColorThemes[mode] = ct;
  if (customIdOf(ct) === null) previewSnapshots[mode] = null;
  paintColorThemes();
}

/** Persist a mode for a space (defaulting to the active write space) and paint
 *  whatever the effective space now resolves to. */
export function applyThemeMode(mode: ThemeMode, space: SpaceView = targetWriteSpace()): Theme {
  return applyThemeModeForSpace(mode, space);
}

/** Save a palette in one slot and paint it. A built-in palette drops the
 *  slot's custom snapshot, so a theme deleted later leaves nothing behind. */
export function applyColorTheme(mode: Theme, ct: ThemeChoice, space: SpaceView = targetWriteSpace()): void {
  previewSnapshots[mode] = null;
  localStorage.setItem(colorThemeKey(space, mode), ct);
  if (customIdOf(ct) === null && storedSnapshots[space][mode]) {
    storedSnapshots[space][mode] = null;
    localStorage.removeItem(customThemeKey(space, mode));
  }
  syncActiveSlots();
}

/** Save a custom theme in the slot of its mode and paint it. */
export function applyCustomTheme(snap: CustomSnapshot, space: SpaceView = targetWriteSpace()): void {
  storedSnapshots[space][snap.mode] = snap;
  localStorage.setItem(customThemeKey(space, snap.mode), JSON.stringify(snap));
  applyColorTheme(snap.mode, customChoice(snap.id), space);
}

/** Clear a space's overrides so it follows All again. */
export function clearSpaceThemeKeys(space: SpaceId): void {
  localStorage.removeItem(themeModeKey(space));
  for (const mode of ['light', 'dark'] as const) {
    storedSnapshots[space][mode] = null;
    localStorage.removeItem(colorThemeKey(space, mode));
    localStorage.removeItem(customThemeKey(space, mode));
  }
}

export function clearSpaceTheme(space: SpaceId): void {
  if (isDemoMode()) return;
  clearSpaceThemeKeys(space);
  clearPeekTheme();
  paintTheme(getStoredTheme());
  syncActiveSlots();
  emitThemeChange();
}

/** Clear a deleted custom theme from every space slot that pointed at it. */
export function clearCustomThemeId(mode: Theme, id: string): void {
  const target = customChoice(id);
  let changed = false;
  for (const space of THEME_SPACES) {
    const raw = localStorage.getItem(colorThemeKey(space, mode));
    if (raw !== target) continue;
    storedSnapshots[space][mode] = null;
    localStorage.removeItem(customThemeKey(space, mode));
    if (space === 'all') localStorage.setItem(colorThemeKey('all', mode), 'default');
    else localStorage.removeItem(colorThemeKey(space, mode));
    changed = true;
  }
  if (changed) {
    syncActiveSlots();
    emitThemeChange();
  }
}

/**
 * Show a custom theme in a slot without saving it, for the builder and a
 * pasted code. Null ends the preview and shows the saved slot again.
 */
export function previewCustomTheme(mode: Theme, snap: CustomSnapshot | null): void {
  previewSnapshots[mode] = snap ? validSnapshot(snap, mode) : null;
  const preview = previewSnapshots[mode];
  activeColorThemes[mode] = preview ? customChoice(preview.id) : getStoredColorTheme(mode);
  paintColorThemes();
  emitThemeChange();
}

/**
 * Put Default in every slot that holds a Pro theme, for an account the
 * server reports as free: Pro ends only by a refund or a chargeback. The
 * saved custom themes stay in the list, so a repurchase brings them back.
 */
export function dropProThemes(): void {
  let changed = false;
  for (const space of OVERRIDE_SPACES) {
    for (const mode of ['light', 'dark'] as const) {
      const override = getSpaceOverride(space, mode);
      if (!override || isFreeTheme(override)) continue;
      storedSnapshots[space][mode] = null;
      localStorage.removeItem(colorThemeKey(space, mode));
      localStorage.removeItem(customThemeKey(space, mode));
      changed = true;
    }
  }
  for (const mode of ['light', 'dark'] as const) {
    if (isFreeTheme(getStoredColorTheme(mode, 'all'))) continue;
    storedSnapshots.all[mode] = null;
    localStorage.setItem(colorThemeKey('all', mode), 'default');
    localStorage.removeItem(customThemeKey('all', mode));
    changed = true;
  }
  if (changed) {
    syncActiveSlots();
    emitThemeChange();
  }
}

/**
 * Keep the slots in step with the theme list after it loads or syncs: an edited
 * theme repaints, and a gone one leaves its slot for Default (or All for a space
 * override). Call it only once the list is the account's own. `persist` is false
 * in the demo, which shares this storage with a real install on the same origin.
 */
export function reconcileCustomSlots(
  snapshotFor: (id: string, mode: Theme) => CustomSnapshot | null,
  persist: boolean,
): void {
  let changed = false;
  for (const space of THEME_SPACES) {
    for (const mode of ['light', 'dark'] as const) {
      // The raw slot, not getStoredColorTheme: that hides a custom choice whose
      // snapshot this device does not hold yet, which is what this resolves.
      const id = customIdOf(localStorage.getItem(colorThemeKey(space, mode)) ?? '');
      if (!id) continue;
      const next = snapshotFor(id, mode);
      const prev = storedSnapshots[space][mode];
      // The colors as well as the code: a snapshot written by an older build
      // of this code repaints with the colors this build resolves.
      if (next && (next.code !== prev?.code || next.icon !== prev?.icon || JSON.stringify(next.colors) !== JSON.stringify(prev?.colors))) {
        storedSnapshots[space][mode] = next;
        if (persist) localStorage.setItem(customThemeKey(space, mode), JSON.stringify(next));
        changed = true;
      } else if (!next) {
        storedSnapshots[space][mode] = null;
        if (persist) {
          if (space === 'all') localStorage.setItem(colorThemeKey('all', mode), 'default');
          else localStorage.removeItem(colorThemeKey(space, mode));
          localStorage.removeItem(customThemeKey(space, mode));
        }
        changed = true;
      }
    }
  }
  if (changed) {
    syncActiveSlots();
    emitThemeChange();
  }
}

/** Bootstrap color theme - called from initTheme(). */
export function initColorTheme(): void {
  reloadActiveThemeSpace();
  syncActiveSlots();
}

export function setColorTheme(mode: Theme, next: ThemeChoice, space?: SpaceView): void {
  applyColorTheme(mode, next, space);
  emitThemeChange();
}

/**
 * Keep a theme and show it: its mode's slot takes it and the screen moves to
 * that mode (a pinned other mode switches; Auto pins when the system is in the
 * other mode), so a pick survives Settings closing. The mode on screen keeps Auto.
 */
export function pickTheme(mode: Theme, pick: ThemeChoice | CustomSnapshot, space?: SpaceView): void {
  const target = space ?? targetWriteSpace();
  if (typeof pick === 'string') applyColorTheme(mode, pick, target);
  else applyCustomTheme(pick, target);
  if (getStoredTheme(target) !== mode) applyThemeMode(mode, target);
  else if (getPeekTheme()) {
    clearPeekTheme();
    paintTheme(mode);
  }
  emitThemeChange();
}

export function toggle(): void {
  const target = targetWriteSpace();
  applyThemeMode(getStoredTheme(target) === 'dark' ? 'light' : 'dark', target);
  emitThemeChange();
}
