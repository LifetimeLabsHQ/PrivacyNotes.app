import { applyAppZoom, DEFAULT_APP_ZOOM } from '../appZoom';
import { paintCodeWrap, setCodeWrap } from '../codeWrap';
import { resetSeasonalEffect } from '../seasonalThemes';
import type { SpaceId } from '../spaces';
import {
  emitThemeChange,
  OVERRIDE_SPACES,
  reloadActiveThemeSpace,
  setActiveThemeSpace,
  setPreviewedThemeSpace,
  THEME_SPACE_KEY,
} from './store';
import {
  clearPeekTheme,
  getSpaceModeOverride,
  getStoredTheme,
  getStoredThemeMode,
  paintTheme,
  watchSystemTheme,
} from './mode';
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
  getStoredContentWidth,
  getStoredNoteFont,
  getStoredTextSize,
  getTextSizeSnapshot,
  getThemeIconsEnabledSnapshot,
  ICON_WEIGHTS,
  NOTE_FONTS,
  reloadCustomFonts,
  reloadIconWeight,
  TEXT_SIZES,
} from './deviceAxes';
import type { ContentWidth, CopyFormat, CustomFonts, IconWeight, NoteFont, PasteFormat, TextSize } from './deviceAxes';
import {
  applyColorTheme,
  applyThemeMode,
  clearSpaceThemeKeys,
  DARK_THEMES,
  getSpaceOverride,
  getStoredColorTheme,
  initColorTheme,
  isFreeTheme,
  LIGHT_THEMES,
  syncActiveSlots,
} from './palettes';
import type { ColorTheme, ThemeChoice } from './palettes';

/** One-shot bootstrap: call from main.tsx before React renders. */
export function initTheme(): Theme {
  reloadActiveThemeSpace();
  const theme = getStoredTheme();
  paintTheme(theme);
  watchSystemTheme();
  initColorTheme();
  applyTextSize(getStoredTextSize());
  reloadCustomFonts();
  applyNoteFont(getStoredNoteFont());
  applyContentWidth(getStoredContentWidth());
  reloadIconWeight();
  paintCodeWrap();
  return theme;
}

// ------------------------------------------------------------------
// Cross-axis reset
// ------------------------------------------------------------------

/**
 * Put every axis back to its default and repaint.
 *
 * Called from one place only: the account-switch wipe in auth.tsx, when
 * a DIFFERENT account signs in on this install. A plain sign-out leaves
 * the axes alone on purpose, because they describe the screen in front
 * of you and somebody signing back into their own account wants their
 * own setup back. A new owner is the other case - the axes otherwise
 * carried the previous person's taste into a fresh account on a shared
 * machine, and a Pro palette with it, since nothing checks the stored
 * theme against the new account's tier at sign-in.
 *
 * It repaints instead of only dropping the keys, because an account
 * switch never reloads the page: a cleared key alone would leave <html>
 * wearing the old palette until the next boot.
 *
 * Best effort. It runs inside the wipe that gates authentication, so a
 * storage that refuses to write must not take the sign-in down with it.
 */
export function resetAppearance(): void {
  try {
    setActiveThemeSpace('all');
    setPreviewedThemeSpace(null);
    localStorage.removeItem(THEME_SPACE_KEY);
    applyThemeDefaults();
    applyStyleDefaults();
    applySpellcheck(true);
    applyCopyFormat('markdown');
    applyPasteFormat('formatted');
    applyLinkModifier(false);
    applyOpenReadOnly(false);
    setCodeWrap(true);
  } catch { /* ignore */ }
  emitThemeChange();
}

/** The device axes that Settings > Design shows. */
function applyThemeDefaults(): void {
  for (const space of OVERRIDE_SPACES) clearSpaceThemeKeys(space);
  applyThemeMode('auto', 'all');
  applyThemeIconsEnabled(true);
  applyIconWeight('regular');
  applyColorTheme('light', 'default', 'all');
  applyColorTheme('dark', 'default', 'all');
  resetSeasonalEffect();
}

/** The Themes tab's "Reset to defaults". */
export function resetThemeAxes(): void {
  try { applyThemeDefaults(); } catch { /* ignore */ }
  emitThemeChange();
}

/** Every device axis outside the theme pair, for the sign-out wipe. The app
 *  size emits on its own store, which this function's callers do not reach. */
function applyStyleDefaults(): void {
  applyTextSize('md');
  for (const font of NOTE_FONTS) applyCustomFont(font, '');
  applyNoteFont('sans');
  applyContentWidth('default');
  applyFavicons(true);
  applyInvisibles(false);
  applyAppZoom(DEFAULT_APP_ZOOM);
}

/** The Editor pane's "Reset to defaults", for the axes this device owns.
 *  Website icons and the app size live on other panes and reset there; the
 *  synced rows go back through the settings blob. */
export function resetStyleAxes(): void {
  try {
    applyTextSize('md');
    for (const font of NOTE_FONTS) applyCustomFont(font, '');
    applyNoteFont('sans');
    applyContentWidth('default');
    applyInvisibles(false);
  } catch { /* ignore */ }
  emitThemeChange();
}

export interface SpaceThemeSnapshot {
  mode?: ThemeMode;
  light?: ThemeChoice;
  dark?: ThemeChoice;
}

export interface ThemeSettingsSnapshot {
  themeMode: ThemeMode;
  colorThemeLight: ThemeChoice;
  colorThemeDark: ThemeChoice;
  spaceThemes?: Partial<Record<SpaceId, SpaceThemeSnapshot>>;
  iconWeight: IconWeight;
  themeIconsEnabled: boolean;
  textSize: TextSize;
  noteFont: NoteFont;
  customFonts: CustomFonts;
  contentWidth: ContentWidth;
  spellcheck: boolean;
  copyFormat: CopyFormat;
  pasteFormat: PasteFormat;
  linkModifier: boolean;
  openReadOnly: boolean;
  favicons: boolean;
  invisibles: boolean;
}

const CUSTOM_CHOICE_RE = /^custom:[a-z0-9]{1,24}$/;
function validThemeChoice(mode: Theme, v: unknown, allowPro: boolean): ThemeChoice | null {
  if (typeof v !== 'string') return null;
  if (CUSTOM_CHOICE_RE.test(v)) {
    const choice = v as ThemeChoice;
    return allowPro || isFreeTheme(choice) ? choice : null;
  }
  const list: readonly string[] = mode === 'light' ? LIGHT_THEMES : DARK_THEMES;
  if (!list.includes(v)) return null;
  const choice = v as ColorTheme;
  return allowPro || isFreeTheme(choice) ? choice : null;
}

/** Capture every device-local appearance and editor axis owned by this module. */
export function snapshotThemeSettings(): ThemeSettingsSnapshot {
  const spaceThemes: Partial<Record<SpaceId, SpaceThemeSnapshot>> = {};
  for (const space of OVERRIDE_SPACES) {
    const mode = getSpaceModeOverride(space);
    const light = getSpaceOverride(space, 'light');
    const dark = getSpaceOverride(space, 'dark');
    if (mode !== null || light !== null || dark !== null) {
      spaceThemes[space] = {
        ...(mode !== null ? { mode } : {}),
        ...(light !== null ? { light } : {}),
        ...(dark !== null ? { dark } : {}),
      };
    }
  }
  return {
    themeMode: getStoredThemeMode('all'),
    colorThemeLight: getStoredColorTheme('light', 'all'),
    colorThemeDark: getStoredColorTheme('dark', 'all'),
    ...(Object.keys(spaceThemes).length > 0 ? { spaceThemes } : {}),
    iconWeight: getIconWeightSnapshot(),
    themeIconsEnabled: getThemeIconsEnabledSnapshot(),
    textSize: getTextSizeSnapshot(),
    noteFont: getNoteFontSnapshot(),
    customFonts: { ...getCustomFontsSnapshot() },
    contentWidth: getContentWidthSnapshot(),
    spellcheck: getSpellcheckSnapshot(),
    copyFormat: getCopyFormatSnapshot(),
    pasteFormat: getPasteFormatSnapshot(),
    linkModifier: getLinkModifierSnapshot(),
    openReadOnly: getOpenReadOnlySnapshot(),
    favicons: getFaviconsSnapshot(),
    invisibles: getInvisiblesSnapshot(),
  };
}

/** Validate and overwrite device-local appearance and editor axes from a
 *  settings backup snapshot. Pro themes are skipped unless `allowProThemes`. */
export function applyThemeSettingsSnapshot(raw: unknown, allowProThemes: boolean): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const o = raw as Record<string, unknown>;
  try {
    if (o.themeMode === 'auto' || o.themeMode === 'light' || o.themeMode === 'dark') {
      applyThemeMode(o.themeMode, 'all');
    }
    const light = validThemeChoice('light', o.colorThemeLight, allowProThemes);
    if (light) applyColorTheme('light', light, 'all');
    else if (typeof o.colorThemeLight === 'string' && !allowProThemes) applyColorTheme('light', 'default', 'all');
    const dark = validThemeChoice('dark', o.colorThemeDark, allowProThemes);
    if (dark) applyColorTheme('dark', dark, 'all');
    else if (typeof o.colorThemeDark === 'string' && !allowProThemes) applyColorTheme('dark', 'default', 'all');
    const st = o.spaceThemes && typeof o.spaceThemes === 'object' && !Array.isArray(o.spaceThemes)
      ? (o.spaceThemes as Record<string, unknown>)
      : {};
    for (const space of OVERRIDE_SPACES) {
      clearSpaceThemeKeys(space);
      const entry = st[space];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const e = entry as Record<string, unknown>;
      if (e.mode === 'auto' || e.mode === 'light' || e.mode === 'dark') applyThemeMode(e.mode, space);
      const sl = validThemeChoice('light', e.light, allowProThemes);
      if (sl) applyColorTheme('light', sl, space);
      const sd = validThemeChoice('dark', e.dark, allowProThemes);
      if (sd) applyColorTheme('dark', sd, space);
    }
    if (typeof o.iconWeight === 'string' && (ICON_WEIGHTS as readonly string[]).includes(o.iconWeight)) {
      applyIconWeight(o.iconWeight as IconWeight);
    }
    if (typeof o.themeIconsEnabled === 'boolean') applyThemeIconsEnabled(o.themeIconsEnabled);
    if (typeof o.textSize === 'string' && (TEXT_SIZES as readonly string[]).includes(o.textSize)) {
      applyTextSize(o.textSize as TextSize);
    }
    if (o.customFonts && typeof o.customFonts === 'object' && !Array.isArray(o.customFonts)) {
      const cf = o.customFonts as Record<string, unknown>;
      for (const font of NOTE_FONTS) {
        applyCustomFont(font, typeof cf[font] === 'string' ? cf[font] : '');
      }
    }
    if (typeof o.noteFont === 'string' && (NOTE_FONTS as readonly string[]).includes(o.noteFont)) {
      applyNoteFont(o.noteFont as NoteFont);
    }
    if (typeof o.contentWidth === 'string' && (CONTENT_WIDTHS as readonly string[]).includes(o.contentWidth)) {
      applyContentWidth(o.contentWidth as ContentWidth);
    }
    if (typeof o.spellcheck === 'boolean') applySpellcheck(o.spellcheck);
    if (o.copyFormat === 'markdown' || o.copyFormat === 'plain') applyCopyFormat(o.copyFormat);
    if (o.pasteFormat === 'formatted' || o.pasteFormat === 'plain') applyPasteFormat(o.pasteFormat);
    if (typeof o.linkModifier === 'boolean') applyLinkModifier(o.linkModifier);
    if (typeof o.openReadOnly === 'boolean') applyOpenReadOnly(o.openReadOnly);
    if (typeof o.favicons === 'boolean') applyFavicons(o.favicons);
    if (typeof o.invisibles === 'boolean') applyInvisibles(o.invisibles);
    clearPeekTheme();
    paintTheme(getStoredTheme());
    syncActiveSlots();
  } catch { /* ignore */ }
  emitThemeChange();
}
