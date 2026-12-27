/**
 * Appearance axes. All but line spacing live in localStorage and never reach the
 * server: they describe the screen, not the account. A sign-out keeps them; a
 * different account clears them (`resetAppearance`). Line spacing syncs on
 * UserSettings, so it only paints here. The re-export order sets the storage-read order.
 */
export {
  THEME_MODES,
  getSystemTheme,
  hasSpaceModeOverride,
  getStoredThemeMode as spaceThemeMode,
  peekThemeMode,
  applyStoredTheme,
} from './theme/mode';
export type { Theme, ThemeMode } from './theme/mode';

export {
  ICON_WEIGHTS,
  NOTE_FONTS,
  cleanFontName,
  noteFontStack,
  CONTENT_WIDTHS,
  SPELLCHECK_OFF_NOTES_KEY,
  isNoteFullWidth,
  setNoteFullWidth,
  isNoteSpellcheckOff,
  setNoteSpellcheck,
  readCopyFormat,
  withCopyFormat,
  readPasteFormat,
  withPasteFormat,
  readLinkModifier,
  getFavicons,
  setFavicons,
} from './theme/deviceAxes';
export type { IconWeight, TextSize, NoteFont, CustomFonts, ContentWidth, CopyFormat, PasteFormat } from './theme/deviceAxes';

export {
  LINE_SPACINGS,
  isLineSpacing,
  applyLineSpacing,
  readLineSpacing,
  paragraphGapCss,
  lineHeightCss,
  NESTED_NUMBERS,
  isNestedNumbers,
  applyNestedNumbers,
  readNestedNumbers,
  CHECKED_TASK_STYLES,
  isCheckedTaskStyle,
  applyCheckedTaskStyle,
  readCheckedTaskStyle,
  checkedTaskInlineStyle,
} from './theme/syncedAxes';
export type { LineSpacing, NestedNumbers, CheckedTaskStyle } from './theme/syncedAxes';

export {
  themeDisplayName,
  themeSwatch,
  LIGHT_THEMES,
  DARK_THEMES,
  FREE_THEMES,
  isColorTheme,
  customChoice,
  customIdOf,
  isFreeTheme,
  hasSpaceThemeOverride,
  getStoredColorTheme,
  hasAnyCustomThemeSlot,
  spaceThemeInfo,
  paintedSlot,
  setThemeSpace,
  previewThemeSpace,
  previewColorTheme,
  clearSpaceTheme,
  clearCustomThemeId,
  previewCustomTheme,
  dropProThemes,
  reconcileCustomSlots,
} from './theme/palettes';
export type { ColorTheme, CustomChoice, ThemeChoice, CustomSnapshot } from './theme/palettes';

export {
  initTheme,
  resetAppearance,
  resetThemeAxes,
  resetStyleAxes,
  snapshotThemeSettings,
  applyThemeSettingsSnapshot,
} from './theme/snapshot';
export type { SpaceThemeSnapshot, ThemeSettingsSnapshot } from './theme/snapshot';

export {
  useNoteFullWidth,
  useNoteSpellcheckOff,
  useFavicons,
  useIconWeight,
  useThemeLogoIcon,
  useActiveCustomThemeIdentity,
  useActiveSeasonalEffect,
  useShellAppearance,
  useTheme,
} from './theme/hooks';
export type { ActiveSeasonalEffectKey } from './theme/hooks';
