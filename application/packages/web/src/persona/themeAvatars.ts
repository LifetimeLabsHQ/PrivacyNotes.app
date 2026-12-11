/**
 * Persona `icons` avatar catalog: derived directly from `themeLogoResolver.ts`
 * so adding a shipped community or team theme exposes its bespoke artwork here
 * automatically, matching Settings > System > App icon with zero manual upkeep.
 *
 * Excludes Note Boy (not in `LAZY_THEME_LOGO_IDS`) and the three app-branded
 * note/padlock marks (`highcontrst1`, `highcontrst0`, `simpledark00`) so
 * exported persona pictures carry standalone artwork only.
 *
 * Saved `icons` personas store their pinned `icon` ID alongside `n` so adding
 * new themes never shifts existing saved avatars (spec section 7.2).
 */
import { isLazyThemeLogoId, LAZY_THEME_LOGO_IDS, type LazyThemeLogoId } from '../themeLogoResolver';

const BRANDED_THEME_ICON_IDS = new Set<LazyThemeLogoId>([
  'highcontrst1',
  'highcontrst0',
  'simpledark00',
]);

export const PERSONA_THEME_ICON_IDS: readonly LazyThemeLogoId[] = LAZY_THEME_LOGO_IDS.filter(
  (id) => !BRANDED_THEME_ICON_IDS.has(id),
);

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
/** Smallest stride >= 37 coprime with the catalog length so consecutive rolls
 *  scatter across Core, Pop, Craft, and Studio and cover every icon bijectively. */
const SCATTER_STRIDE = (() => {
  let s = 37;
  while (gcd(s, PERSONA_THEME_ICON_IDS.length) !== 1) s++;
  return s;
})();

/** Deterministic scatter over every non-branded shipped theme icon. */
export function personaThemeIconId(n: number): LazyThemeLogoId {
  const idx = ((Math.imul(n >>> 0, SCATTER_STRIDE) + 13) >>> 0) % PERSONA_THEME_ICON_IDS.length;
  return PERSONA_THEME_ICON_IDS[idx]!;
}

/** Resolve an `icons` persona's theme mark: honor its pinned `icon` ID when
 *  valid so future themes never redraw saved personas; fall back to `n`. */
export function resolvePersonaThemeIconId(n: number, icon?: string): LazyThemeLogoId {
  if (icon && isLazyThemeLogoId(icon)) return icon;
  return personaThemeIconId(n);
}
