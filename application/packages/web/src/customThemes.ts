/**
 * Custom color themes in the encrypted settings blob as `customThemes`: one register per id,
 * the canonical code (themeCode.ts) or null once deleted. A theme is one value, so a merge never
 * mixes two versions' colors. `parseThemeCode` refuses non-codes, so a later version's entry is never painted.
 */
import {
  mergeRegisterMaps,
  newRegisterId,
  REGISTER_ID,
  registerMapsEqual,
  stampAfter,
  validateRegisterMap,
  type RegisterMap,
} from './registers';

export type CustomThemes = RegisterMap;

/** The size of one register value: the longest code themeCode.ts reads. */
const CODE_MAX = 512;
const isCustomThemeId = (id: string) => REGISTER_ID.test(id);

/** Sanitize a raw map from a settings blob. */
export function validateCustomThemes(raw: unknown, now = Date.now()): CustomThemes {
  return validateRegisterMap(raw, isCustomThemeId, CODE_MAX, now);
}

export function mergeCustomThemes(local: CustomThemes, remote: CustomThemes, now = Date.now()): CustomThemes {
  return mergeRegisterMaps(local, remote, now);
}

export const customThemesEqual = registerMapsEqual;

/** A fresh theme id: twelve lower-case letters and digits. */
export function newCustomThemeId(): string {
  return newRegisterId();
}

/** The most themes of your own a person keeps, so the list stays tidy and
 *  the settings blob stays small. Deleted themes do not count. */
export const CUSTOM_THEME_MAX = 50;

/** Whether a save under this id fits: an edit always does, a new theme only
 *  while there is room. */
export function canSaveCustomTheme(themes: CustomThemes, id: string): boolean {
  if (typeof themes[id]?.v === 'string') return true;
  return liveCustomThemes(themes).length < CUSTOM_THEME_MAX;
}

/** Save a theme's code under its id. A new theme past the limit is not kept. */
export function saveCustomTheme(themes: CustomThemes, id: string, code: string): CustomThemes {
  if (!isCustomThemeId(id) || code.length > CODE_MAX || !canSaveCustomTheme(themes, id)) return themes;
  const prev = themes[id];
  if (prev?.v === code) return themes;
  return { ...themes, [id]: { v: code, at: stampAfter(prev?.at) } };
}

/** Delete a theme. The null travels, so no other device brings it back until
 *  registers.ts drops the null at the end of the tombstone window. */
export function deleteCustomTheme(themes: CustomThemes, id: string): CustomThemes {
  const prev = themes[id];
  if (!prev || prev.v === null) return themes;
  return { ...themes, [id]: { v: null, at: stampAfter(prev.at) } };
}

/** The themes that are not deleted, as id and code. */
export function liveCustomThemes(themes: CustomThemes): { id: string; code: string }[] {
  return Object.entries(themes)
    .filter((e): e is [string, { v: string; at: string }] => typeof e[1].v === 'string')
    .map(([id, reg]) => ({ id, code: reg.v }));
}
