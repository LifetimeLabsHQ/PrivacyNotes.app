import { BODY_PX, FONT_FAMILIES } from '../editorColors';
import { credentialKey } from '../demo';
import { readFlag, readStringList } from '../localStore';
import { notifyFontUse } from '../noteFont';
import { emitThemeChange } from './store';

// ------------------------------------------------------------------
// Icon weight axis
// ------------------------------------------------------------------

const ICON_WEIGHT_KEY = 'privacynotes.iconWeight';

/**
 * Phosphor stroke weight for UI icons across the app. Device-local like Mode
 * and App size: a small phone screen and a desktop monitor often want
 * different weights, and the choice belongs to the screen rather than the
 * account. Active/toggled states keep their own explicit `fill` weight.
 */
export const ICON_WEIGHTS = ['thin', 'light', 'regular', 'bold'] as const;
export type IconWeight = (typeof ICON_WEIGHTS)[number];

function isIconWeight(v: unknown): v is IconWeight {
  return typeof v === 'string' && (ICON_WEIGHTS as readonly string[]).includes(v);
}

function getStoredIconWeight(): IconWeight {
  try {
    const stored = localStorage.getItem(ICON_WEIGHT_KEY);
    return isIconWeight(stored) ? stored : 'regular';
  } catch {
    return 'regular';
  }
}

let activeIconWeight: IconWeight = getStoredIconWeight();

export function reloadIconWeight(): void {
  activeIconWeight = getStoredIconWeight();
}

export function applyIconWeight(weight: IconWeight): void {
  activeIconWeight = weight;
  try {
    localStorage.setItem(ICON_WEIGHT_KEY, weight);
  } catch { /* ignore */ }
}

export function getIconWeightSnapshot(): IconWeight { return activeIconWeight; }

// ------------------------------------------------------------------
// Text size axis
// ------------------------------------------------------------------

const TEXT_SIZE_KEY = 'privacynotes.textSize';

// Keep the legacy ratios exact until the reader chooses a numeric size.
const legacySteps = { xs: 0.75, sm: 0.875, md: 1, lg: 1.125, xl: 1.25 };
export const TEXT_SIZE_MIN = 12;
export const TEXT_SIZE_MAX = 32;
export type TextSize = keyof typeof legacySteps | number;

export function textSizePixels(size: TextSize): number {
  return typeof size === 'number' ? size : BODY_PX * legacySteps[size];
}

export function isTextSize(v: unknown): v is TextSize {
  return typeof v === 'number'
    ? v >= TEXT_SIZE_MIN && v <= TEXT_SIZE_MAX
    : typeof v === 'string' && Object.hasOwn(legacySteps, v);
}

export function getStoredTextSize(): TextSize {
  const stored = localStorage.getItem(TEXT_SIZE_KEY);
  const value = stored && /^\d+(?:\.\d+)?$/.test(stored) ? Number(stored) : stored;
  return isTextSize(value) ? value : 'md';
}

/** Currently applied size (mirrors <html>, for the React snapshot). */
let activeTextSize: TextSize = 'md';

/** Apply a text size to <html> and persist it. */
export function applyTextSize(size: TextSize): void {
  activeTextSize = size;
  const root = document.documentElement;
  root.dataset.textSize = String(size);
  if (typeof size === 'number') {
    root.style.setProperty('--pn-text-step', String(size / BODY_PX));
    root.style.setProperty('--pn-phone-text-base', BODY_PX + 'px');
  } else {
    root.style.removeProperty('--pn-text-step');
    root.style.removeProperty('--pn-phone-text-base');
  }
  localStorage.setItem(TEXT_SIZE_KEY, String(size));
}

export function getTextSizeSnapshot(): TextSize { return activeTextSize; }

// ------------------------------------------------------------------
// Note font axis
// ------------------------------------------------------------------

const NOTE_FONT_KEY = 'privacynotes.noteFont';

/**
 * The typeface every note renders in. Drives `data-note-font` on <html>, which
 * index.css reads; nothing is written into a note, and a font picked in the
 * toolbar still wins. Device-local, like the text size beside it.
 * Spec: index.css (Note font), values from FONT_FAMILIES in editorColors.ts
 */
export const NOTE_FONTS = ['sans', 'serif', 'mono'] as const;
export type NoteFont = (typeof NOTE_FONTS)[number];

export function getStoredNoteFont(): NoteFont {
  try {
    const stored = localStorage.getItem(NOTE_FONT_KEY);
    return (NOTE_FONTS as readonly string[]).includes(stored ?? '') ? (stored as NoteFont) : 'sans';
  } catch {
    return 'sans';
  }
}

let activeNoteFont: NoteFont = 'sans';

/** Paint a note font on <html> and persist it. */
export function applyNoteFont(font: NoteFont): void {
  activeNoteFont = font;
  document.documentElement.dataset.noteFont = font;
  localStorage.setItem(NOTE_FONT_KEY, font);
  paintCustomFont();
}

export function getNoteFontSnapshot(): NoteFont { return activeNoteFont; }

const CUSTOM_FONTS_KEY = 'privacynotes.noteFontCustom';

/**
 * A font installed on this device, named by the reader, per note font. It goes
 * first in the stack with the built-in stack behind it, so a missing font or a
 * typo falls back. Device-local (fonts differ per computer); code keeps its own.
 * Spec: index.css (Note font)
 */
export type CustomFonts = Partial<Record<NoteFont, string>>;

/** The longest name kept. Real family names stay far below it. */
const CUSTOM_FONT_MAX = 100;

/** A name as the stack can quote it: no quote, backslash or control
 *  character, so it can never close the string it sits in, and no < or >,
 *  so it can never open or close a tag where the stack is written out. */
export function cleanFontName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/["\\<>\u0000-\u001f\u007f]/g, '').trim().slice(0, CUSTOM_FONT_MAX);
}

function getStoredCustomFonts(): CustomFonts {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CUSTOM_FONTS_KEY) ?? '{}');
    const out: CustomFonts = {};
    if (raw && typeof raw === 'object') {
      for (const font of NOTE_FONTS) {
        const v = (raw as Record<string, unknown>)[font];
        const name = typeof v === 'string' ? cleanFontName(v) : '';
        if (name) out[font] = name;
      }
    }
    return out;
  } catch {
    return {};
  }
}

let activeCustomFonts: CustomFonts = {};

export function reloadCustomFonts(): void {
  activeCustomFonts = getStoredCustomFonts();
}

/** The full font-family value for a note font: the reader's font, if any,
 *  in front of the built-in stack. */
export function noteFontStack(font: NoteFont, custom: CustomFonts = activeCustomFonts): string {
  const stack = FONT_FAMILIES.find((f) => f.name.toLowerCase() === font)?.value ?? 'sans-serif';
  const name = custom[font];
  return name ? `"${name}", ${stack}` : stack;
}

/**
 * Paint the custom font of the chosen note font, or clear it. Each note font's
 * own name also goes on <html> (`--pn-font-<font>` with `data-note-font-<font>`),
 * so a toolbar pick draws in the same font as the setting. The note keeps the
 * built-in stack, so another device still draws its own.
 */
function paintCustomFont(): void {
  const root = document.documentElement;
  for (const font of NOTE_FONTS) {
    const attr = `noteFont${font[0]!.toUpperCase()}${font.slice(1)}`;
    if (activeCustomFonts[font]) {
      root.style.setProperty(`--pn-font-${font}`, noteFontStack(font));
      root.dataset[attr] = '';
      notifyFontUse(activeCustomFonts[font]);
    } else {
      root.style.removeProperty(`--pn-font-${font}`);
      delete root.dataset[attr];
    }
  }
  if (activeCustomFonts[activeNoteFont]) {
    root.style.setProperty('--pn-note-font-custom', noteFontStack(activeNoteFont));
    root.dataset.noteFontCustom = '';
  } else {
    root.style.removeProperty('--pn-note-font-custom');
    delete root.dataset.noteFontCustom;
  }
}

/** Set (or, with an empty name, clear) one note font's custom font. */
export function applyCustomFont(font: NoteFont, name: string): void {
  const clean = cleanFontName(name);
  const next = { ...activeCustomFonts };
  if (clean) next[font] = clean;
  else delete next[font];
  activeCustomFonts = next;
  try {
    if (Object.keys(next).length) localStorage.setItem(CUSTOM_FONTS_KEY, JSON.stringify(next));
    else localStorage.removeItem(CUSTOM_FONTS_KEY);
  } catch { /* ignore */ }
  paintCustomFont();
}

export function getCustomFontsSnapshot(): CustomFonts { return activeCustomFonts; }

// ------------------------------------------------------------------
// Content width axis
// ------------------------------------------------------------------

const CONTENT_WIDTH_KEY = 'privacynotes.contentWidth';

/**
 * Reading column width: `--pn-content-max` in index.css (`.pn-content-col`).
 * Steps multiply the 56rem default, so collapsing the list never reflows text.
 * Painted on <html> so zen, markdown, trash and read-only modes obey it; device-local.
 */
export const CONTENT_WIDTHS = ['default', 'wide', 'full'] as const;
export type ContentWidth = (typeof CONTENT_WIDTHS)[number];

/** Type guard. */
function isContentWidth(v: unknown): v is ContentWidth {
  return typeof v === 'string' && (CONTENT_WIDTHS as readonly string[]).includes(v);
}

/** Read the stored width. Anything unrecognised means the default. */
export function getStoredContentWidth(): ContentWidth {
  const stored = localStorage.getItem(CONTENT_WIDTH_KEY);
  return isContentWidth(stored) ? stored : 'default';
}

/** Currently applied width (mirrors <html>, for the React snapshot). */
let activeContentWidth: ContentWidth = 'default';

/** Apply a content width to <html> and persist it. */
export function applyContentWidth(width: ContentWidth): void {
  activeContentWidth = width;
  document.documentElement.dataset.contentWidth = width;
  localStorage.setItem(CONTENT_WIDTH_KEY, width);
}

const FULL_WIDTH_NOTES_KEY = 'privacynotes.fullWidthNotes';

export function isNoteFullWidth(noteId: string): boolean {
  return readStringList(credentialKey(FULL_WIDTH_NOTES_KEY)).includes(noteId);
}

export function setNoteFullWidth(noteId: string, full: boolean): void {
  setNoteFlag(FULL_WIDTH_NOTES_KEY, noteId, full);
}

export function getContentWidthSnapshot(): ContentWidth { return activeContentWidth; }

// ------------------------------------------------------------------
// Spell check axis
// ------------------------------------------------------------------

const SPELLCHECK_KEY = 'privacynotes.spellcheck';

/**
 * Whether the engine spell-checks the writing surfaces (default on). The engine
 * picks the dictionary; on Windows the WebView ignores the document language,
 * so this is the off switch. Device-local: the dictionary belongs to the machine.
 */
function getStoredSpellcheck(): boolean {
  try {
    return localStorage.getItem(SPELLCHECK_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Currently applied value (mirrors localStorage, for the React snapshot). */
let activeSpellcheck: boolean = getStoredSpellcheck();

/** Persist a spell-check choice. Nothing is painted on <html>: the writing
 *  surfaces read the value and emit their own attribute when it is off. */
export function applySpellcheck(on: boolean): void {
  activeSpellcheck = on;
  localStorage.setItem(SPELLCHECK_KEY, on ? '1' : '0');
}

export function getSpellcheckSnapshot(): boolean { return activeSpellcheck; }

/**
 * Spell check off for one note, device-local like the switch above. It only
 * takes spell check away (the menu row shows only while the device switch is
 * on). Note ids, this account's: cleared at sign-out (authStorage.ts).
 */
export const SPELLCHECK_OFF_NOTES_KEY = 'privacynotes.spellcheckOffNotes';

/** Whether spell check is off for this one note on this device. */
export function isNoteSpellcheckOff(noteId: string): boolean {
  return readStringList(credentialKey(SPELLCHECK_OFF_NOTES_KEY)).includes(noteId);
}

/** Turn spell check on (forget the note) or off for one note. */
export function setNoteSpellcheck(noteId: string, on: boolean): void {
  setNoteFlag(SPELLCHECK_OFF_NOTES_KEY, noteId, !on);
}

function setNoteFlag(name: string, noteId: string, enabled: boolean): void {
  const key = credentialKey(name);
  const ids = readStringList(key).filter((id) => id !== noteId);
  if (enabled) ids.push(noteId);
  try {
    if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
    else localStorage.removeItem(key);
  } catch {
    // Storage refused (a private window): the switch keeps its default.
  }
  emitThemeChange();
}

// ------------------------------------------------------------------
// Copied text axis
// ------------------------------------------------------------------

const COPY_FORMAT_KEY = 'privacynotes.copyFormat';

/** What the plain-text part of a copy from a note holds. */
export type CopyFormat = 'markdown' | 'plain';

/**
 * Default Markdown. Plain text drops every formatting character, for pasting
 * tasks into forms that print `- [ ]` as it is. Device-local: what a paste
 * target understands belongs to the device's apps.
 */
function getStoredCopyFormat(): CopyFormat {
  try {
    return localStorage.getItem(COPY_FORMAT_KEY) === 'plain' ? 'plain' : 'markdown';
  } catch {
    return 'markdown';
  }
}

let activeCopyFormat: CopyFormat = getStoredCopyFormat();

export function applyCopyFormat(format: CopyFormat): void {
  activeCopyFormat = format;
  localStorage.setItem(COPY_FORMAT_KEY, format);
}

export function getCopyFormatSnapshot(): CopyFormat { return activeCopyFormat; }

/** The format "Copy as ..." asks the serializer for, while it runs. */
let copyFormatOnce: CopyFormat | null = null;

/** For the copy serializer, which runs outside React. */
export function readCopyFormat(): CopyFormat {
  return copyFormatOnce ?? activeCopyFormat;
}

/**
 * Runs `run` with the copy serializer reading the given format, and leaves
 * the setting as it was.
 */
export function withCopyFormat(format: CopyFormat, run: () => void): void {
  copyFormatOnce = format;
  try {
    run();
  } finally {
    copyFormatOnce = null;
  }
}

// ------------------------------------------------------------------
// Pasted text axis
// ------------------------------------------------------------------

const PASTE_FORMAT_KEY = 'privacynotes.pasteFormat';

/** What a paste from another app keeps. */
export type PasteFormat = 'formatted' | 'plain';

/**
 * Default Formatted. Plain text makes every paste from another app take the
 * same path as a paste with Shift held, which phones have no key for.
 * Device-local, like the copied text.
 */
function getStoredPasteFormat(): PasteFormat {
  try {
    return localStorage.getItem(PASTE_FORMAT_KEY) === 'plain' ? 'plain' : 'formatted';
  } catch {
    return 'formatted';
  }
}

let activePasteFormat: PasteFormat = getStoredPasteFormat();

export function applyPasteFormat(format: PasteFormat): void {
  activePasteFormat = format;
  localStorage.setItem(PASTE_FORMAT_KEY, format);
}

export function getPasteFormatSnapshot(): PasteFormat { return activePasteFormat; }

/** The format "Paste with formatting" asks the paste handler for, while it runs. */
let pasteFormatOnce: PasteFormat | null = null;

/** For the editor's paste handler, which runs outside React. */
export function readPasteFormat(): PasteFormat {
  return pasteFormatOnce ?? activePasteFormat;
}

/**
 * Runs `run` with the paste handler reading the given format, and leaves
 * the setting as it was. Spec: GitHub #1223
 */
export function withPasteFormat(format: PasteFormat, run: () => void): void {
  pasteFormatOnce = format;
  try {
    run();
  } finally {
    pasteFormatOnce = null;
  }
}

// ------------------------------------------------------------------
// Link click axis
// ------------------------------------------------------------------

const LINK_MODIFIER_KEY = 'privacynotes.linkModifier';

/**
 * One device preference guards links in notes. A mouse needs Cmd/Ctrl,
 * a touch screen asks for an explicit Open. Off by default.
 */
function getStoredLinkModifier(): boolean {
  try {
    return localStorage.getItem(LINK_MODIFIER_KEY) === '1';
  } catch {
    return false;
  }
}

let activeLinkModifier: boolean = getStoredLinkModifier();

export function applyLinkModifier(on: boolean): void {
  activeLinkModifier = on;
  localStorage.setItem(LINK_MODIFIER_KEY, on ? '1' : '0');
}

export function getLinkModifierSnapshot(): boolean { return activeLinkModifier; }

/** For the link click handlers, which run outside React. */
export function readLinkModifier(): boolean {
  return activeLinkModifier;
}

// ------------------------------------------------------------------
// Open read-only axis
// ------------------------------------------------------------------

const OPEN_READ_ONLY_KEY = 'privacynotes.openReadOnly';

/**
 * Whether a note opens read-only on this device: no cursor, no keyboard, until
 * "Turn off" on the note, which lasts until the note is left. A view over the
 * note, never a write: the note's own Read-only flag stays apart and still wins.
 * Default off. Device-local, so a phone can read while the desktop edits.
 */
function getStoredOpenReadOnly(): boolean {
  try {
    return localStorage.getItem(OPEN_READ_ONLY_KEY) === '1';
  } catch {
    return false;
  }
}

let activeOpenReadOnly: boolean = getStoredOpenReadOnly();

export function applyOpenReadOnly(on: boolean): void {
  activeOpenReadOnly = on;
  localStorage.setItem(OPEN_READ_ONLY_KEY, on ? '1' : '0');
}

export function getOpenReadOnlySnapshot(): boolean { return activeOpenReadOnly; }

// ------------------------------------------------------------------
// Website icons axis
// ------------------------------------------------------------------

const FAVICONS_KEY = 'privacynotes.favicons';

/**
 * Whether links and vault logins show the site's own icon (default ON). The
 * only off switch for the icons' cost, a request per new domain to our proxy,
 * so it is device-local. Non-React callers read it through `getFavicons()`.
 */
function getStoredFavicons(): boolean {
  try {
    return localStorage.getItem(FAVICONS_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Currently applied value (mirrors localStorage, for the React snapshot). */
let activeFavicons: boolean = getStoredFavicons();

/** Read the current choice from anywhere, React or not. */
export function getFavicons(): boolean {
  return activeFavicons;
}

/** Persist a website-icons choice. Nothing is painted on <html>: each
 *  surface reads the value and renders its own placeholder when it is off. */
export function applyFavicons(on: boolean): void {
  activeFavicons = on;
  localStorage.setItem(FAVICONS_KEY, on ? '1' : '0');
}

export function getFaviconsSnapshot(): boolean { return activeFavicons; }

/** Update website icons outside the React hook (e.g. defaulting them off on a
 *  new local-only vault). Updates module state, localStorage and subscribers. */
export function setFavicons(on: boolean): void {
  try { applyFavicons(on); } catch { /* storage unavailable - module state stays updated */ }
  emitThemeChange();
}

// ------------------------------------------------------------------
// Invisible characters axis
// ------------------------------------------------------------------

const INVISIBLES_KEY = 'privacynotes.invisibles';

/**
 * Whether the editor paints pilcrows, space dots and line-break arrows (default
 * OFF, a proofreading aid). Device-local. Only ProseMirror decorations, so
 * nothing reaches stored markdown.
 */
function getStoredInvisibles(): boolean {
  return readFlag(INVISIBLES_KEY);
}

/** Currently applied value (mirrors localStorage, for the React snapshot). */
let activeInvisibles: boolean = getStoredInvisibles();

/** Persist an invisible-characters choice. Nothing is painted on <html>: the
 *  editor reads the value and drives the extension command from it. */
export function applyInvisibles(on: boolean): void {
  activeInvisibles = on;
  localStorage.setItem(INVISIBLES_KEY, on ? '1' : '0');
}

export function getInvisiblesSnapshot(): boolean { return activeInvisibles; }

// ------------------------------------------------------------------
// Theme icons toggle
// ------------------------------------------------------------------

/**
 * Whether custom theme icons (both built-in bespoke theme icons and user-
 * uploaded theme icons) replace the sidebar PrivacyNotes logo. On by default
 * for new and existing users; device-local like Mode and Themes.
 */
const THEME_ICONS_KEY = 'privacynotes.themeIcons';

function getStoredThemeIconsEnabled(): boolean {
  try {
    return localStorage.getItem(THEME_ICONS_KEY) !== '0';
  } catch {
    return true;
  }
}

let activeThemeIconsEnabled: boolean = getStoredThemeIconsEnabled();

export function applyThemeIconsEnabled(on: boolean): void {
  activeThemeIconsEnabled = on;
  try {
    if (on) localStorage.removeItem(THEME_ICONS_KEY);
    else localStorage.setItem(THEME_ICONS_KEY, '0');
  } catch { /* ignore */ }
}

export function getThemeIconsEnabledSnapshot(): boolean { return activeThemeIconsEnabled; }
