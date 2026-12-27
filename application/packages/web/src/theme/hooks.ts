import { useSyncExternalStore } from 'react';
import { seasonalEffectForChoice } from '../seasonalThemes';
import type { SpaceView } from '../spaces';
import { emitThemeChange, getThemeRevisionSnapshot, getThemeSpaceSnapshot, subscribeTheme } from './store';
import { getPaintedMode, getThemeModeSnapshot, getThemeSnapshot } from './mode';
import type { Theme, ThemeMode } from './mode';
import {
  applyContentWidth,
  applyCopyFormat,
  applyCustomFont,
  applyFavicons,
  applyIconWeight,
  applyInvisibles,
  applyLinkModifier,
  applyNoteFont,
  applyOpenReadOnly,
  applyPasteFormat,
  applySpellcheck,
  applyTextSize,
  applyThemeIconsEnabled,
  CONTENT_WIDTHS,
  getContentWidthSnapshot,
  getCopyFormatSnapshot,
  getCustomFontsSnapshot,
  getFaviconsSnapshot,
  getIconWeightSnapshot,
  getInvisiblesSnapshot,
  getLinkModifierSnapshot,
  getNoteFontSnapshot,
  getOpenReadOnlySnapshot,
  getPasteFormatSnapshot,
  getSpellcheckSnapshot,
  getTextSizeSnapshot,
  getThemeIconsEnabledSnapshot,
  isNoteFullWidth,
  isNoteSpellcheckOff,
} from './deviceAxes';
import type { IconWeight, NoteFont } from './deviceAxes';
import {
  applyThemeMode,
  getActiveColorTheme,
  getDarkColorThemeSnapshot,
  getLightColorThemeSnapshot,
  pickTheme,
  previewColorTheme,
  setColorTheme,
  slotSnapshot,
  toggle,
} from './palettes';
import type { ThemeChoice } from './palettes';

// ------------------------------------------------------------------
// React hooks (shared via useSyncExternalStore)
// ------------------------------------------------------------------

export function useNoteFullWidth(noteId?: string): boolean {
  return useSyncExternalStore(subscribeTheme, () => !!noteId && isNoteFullWidth(noteId));
}

/** `isNoteSpellcheckOff`, redrawn when a switch changes. */
export function useNoteSpellcheckOff(noteId: string): boolean {
  return useSyncExternalStore(subscribeTheme, () => isNoteSpellcheckOff(noteId));
}

function getActiveLogoIconSnapshot(): string | null {
  if (!getThemeIconsEnabledSnapshot()) return null;
  return slotSnapshot(getPaintedMode())?.icon ?? null;
}

/**
 * Compact `${id}\0${name}` identity of the active custom/community/team theme
 * when theme icons are enabled and no user-uploaded icon overrides it, or null
 * on built-in palettes. Keeps the full built-in theme logo table off the boot
 * path (lazy-loaded in `themeLogoResolver.ts` only when needed).
 */
function getActiveThemeIdentitySnapshot(): string | null {
  if (!getThemeIconsEnabledSnapshot()) return null;
  const snap = slotSnapshot(getPaintedMode());
  if (!snap || snap.icon) return null;
  let name = '';
  if (snap.code.startsWith('pn1:')) {
    const end = snap.code.indexOf(':', 4);
    if (end > 4) name = snap.code.slice(4, end);
  }
  return `${snap.id}\0${name}`;
}

/** Website icons only depend on their visibility preference, not the palette. */
export function useFavicons(): boolean {
  return useSyncExternalStore(subscribeTheme, getFaviconsSnapshot);
}

/** Device-local Phosphor stroke weight for UI icons. */
export function useIconWeight(): IconWeight {
  return useSyncExternalStore(subscribeTheme, getIconWeightSnapshot);
}

/** Custom sidebar app icon uploaded for the currently active custom theme, or null. */
export function useThemeLogoIcon(): string | null {
  return useSyncExternalStore(subscribeTheme, getActiveLogoIconSnapshot);
}

export type ActiveSeasonalEffectKey = 'snow:light' | 'snow:dark' | 'fireworks:dark';

function getActiveSeasonalEffectSnapshot(): ActiveSeasonalEffectKey | null {
  const mode = getPaintedMode();
  const effect = seasonalEffectForChoice(getActiveColorTheme(mode));
  if (!effect) return null;
  if (effect === 'snow') return mode === 'dark' ? 'snow:dark' : 'snow:light';
  return 'fireworks:dark';
}

/** Compact identity of the active custom theme for bespoke sidebar logo lookup, or null. */
export function useActiveCustomThemeIdentity(): string | null {
  return useSyncExternalStore(subscribeTheme, getActiveThemeIdentitySnapshot);
}

/** Active seasonal ambient effect keyed by mode (`snow:light`, `snow:dark`, `fireworks:dark`), or null. */
export function useActiveSeasonalEffect(): ActiveSeasonalEffectKey | null {
  return useSyncExternalStore(subscribeTheme, getActiveSeasonalEffectSnapshot);
}

function setInvisibles(next: boolean): void {
  applyInvisibles(next);
  emitThemeChange();
}

/** The shell reads writing preferences; CSS paints mode and palette changes.
 */
export function useShellAppearance() {
  const spellcheck = useSyncExternalStore(subscribeTheme, getSpellcheckSnapshot);
  const invisibles = useSyncExternalStore(subscribeTheme, getInvisiblesSnapshot);
  return { spellcheck, invisibles, setColorTheme, pickTheme, setInvisibles, toggle };
}

function themeSetter<T>(apply: (next: T) => void) {
  return (next: T) => {
    apply(next);
    emitThemeChange();
  };
}

const setTheme = themeSetter<Theme>(applyThemeMode);
const setTextSize = themeSetter(applyTextSize);
const setContentWidth = themeSetter(applyContentWidth);
const setSpellcheck = themeSetter(applySpellcheck);
const setFavicons = themeSetter(applyFavicons);
const setThemeIconsEnabled = themeSetter(applyThemeIconsEnabled);
const setIconWeight = themeSetter(applyIconWeight);
const setCopyFormat = themeSetter(applyCopyFormat);
const setPasteFormat = themeSetter(applyPasteFormat);
const setLinkModifier = themeSetter(applyLinkModifier);
const setOpenReadOnly = themeSetter(applyOpenReadOnly);
const setNoteFont = themeSetter(applyNoteFont);

function setThemeMode(next: ThemeMode, space?: SpaceView): void {
  applyThemeMode(next, space);
  emitThemeChange();
}

function cycleContentWidth(): void {
  const i = CONTENT_WIDTHS.indexOf(getContentWidthSnapshot());
  setContentWidth(CONTENT_WIDTHS[(i + 1) % CONTENT_WIDTHS.length] ?? 'default');
}

function setCustomFont(font: NoteFont, name: string): void {
  applyCustomFont(font, name);
  emitThemeChange();
}

function previewColor(mode: Theme, next: ThemeChoice): void {
  previewColorTheme(mode, next);
  emitThemeChange();
}

/**
 * React hook for both axes and their controls. All instances share state via
 * useSyncExternalStore, so a change from any component updates every consumer.
 */
export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot);
  const themeMode = useSyncExternalStore(subscribeTheme, getThemeModeSnapshot);
  const lightTheme = useSyncExternalStore(subscribeTheme, getLightColorThemeSnapshot);
  const darkTheme = useSyncExternalStore(subscribeTheme, getDarkColorThemeSnapshot);
  const themeSpace = useSyncExternalStore(subscribeTheme, getThemeSpaceSnapshot);
  const revision = useSyncExternalStore(subscribeTheme, getThemeRevisionSnapshot);
  /** The palette on screen now: the slot of the painted mode. */
  const colorTheme = theme === 'dark' ? darkTheme : lightTheme;
  const textSize = useSyncExternalStore(subscribeTheme, getTextSizeSnapshot);
  const contentWidth = useSyncExternalStore(subscribeTheme, getContentWidthSnapshot);
  const spellcheck = useSyncExternalStore(subscribeTheme, getSpellcheckSnapshot);
  const invisibles = useSyncExternalStore(subscribeTheme, getInvisiblesSnapshot);
  const favicons = useSyncExternalStore(subscribeTheme, getFaviconsSnapshot);
  const themeIconsEnabled = useSyncExternalStore(subscribeTheme, getThemeIconsEnabledSnapshot);
  const iconWeight = useSyncExternalStore(subscribeTheme, getIconWeightSnapshot);
  const copyFormat = useSyncExternalStore(subscribeTheme, getCopyFormatSnapshot);
  const pasteFormat = useSyncExternalStore(subscribeTheme, getPasteFormatSnapshot);
  const linkModifier = useSyncExternalStore(subscribeTheme, getLinkModifierSnapshot);
  const openReadOnly = useSyncExternalStore(subscribeTheme, getOpenReadOnlySnapshot);
  const noteFont = useSyncExternalStore(subscribeTheme, getNoteFontSnapshot);
  const customFonts = useSyncExternalStore(subscribeTheme, getCustomFontsSnapshot);

  return { theme, themeMode, toggle, setTheme, setThemeMode, colorTheme, lightTheme, darkTheme, themeSpace, revision, setColorTheme, pickTheme, previewColor, textSize, setTextSize, contentWidth, setContentWidth, cycleContentWidth, spellcheck, setSpellcheck, invisibles, setInvisibles, favicons, setFavicons, themeIconsEnabled, setThemeIconsEnabled, iconWeight, setIconWeight, copyFormat, setCopyFormat, pasteFormat, setPasteFormat, linkModifier, setLinkModifier, openReadOnly, setOpenReadOnly, noteFont, setNoteFont, customFonts, setCustomFont };
}
