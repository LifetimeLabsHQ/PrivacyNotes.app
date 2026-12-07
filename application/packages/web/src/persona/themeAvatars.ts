/**
 * Persona `icons` avatar catalog: deterministic mapping from a persona's
 * drawing number `n` to one of the 56 non-branded shipped community and team
 * theme SVG marks (`themeLogoResolver.ts`).
 *
 * Excludes Note Boy (app mascot) and the three app-branded note/padlock marks
 * (`highcontrst1`, `highcontrst0`, `simpledark00`) so exported persona pictures
 * carry standalone artwork only.
 *
 * Never reorder or resize `PERSONA_THEME_ICON_IDS` once shipped: saved `icons`
 * personas resolve their picture from `n` through this fixed table
 * (spec section 7.2).
 * Spec: docs/contrib/personas.md (section 7.1, 7.2)
 */
import type { LazyThemeLogoId } from '../themeLogoResolver';

export const PERSONA_THEME_ICON_IDS = [
  // Core (12)
  'darthvader00',
  'deathstar000',
  'jedi00000000',
  'whiterabbit0',
  'thegrid00000',
  'grandtheftno',
  'mastersword0',
  'shrine000000',
  'harrynoter00',
  'strangernote',
  'brassvault00',
  'ambercrt0000',
  // Pop (14)
  'dracula00000',
  'deloreandmc1',
  'hoth00000000',
  'hyrule000000',
  'kokiriforest',
  'breathofthen',
  'harrynoter01',
  'haveaviceday',
  'bikinibottom',
  'krustykrab00',
  'madteaparty0',
  'centralperk0',
  'koipond00000',
  'grimoire0000',
  // Craft (16)
  'jackolantern',
  'candycane000',
  'marmaladesan',
  'honeycomb000',
  'hazard000000',
  'voidamethyst',
  'terminal0000',
  'outrun000000',
  'sailcloth000',
  'risograph000',
  'zengarden000',
  'citypop00000',
  'graveyardfog',
  'cranberry000',
  'cybergridole',
  'rgbmadness00',
  // Studio (14 - excludes highcontrst1, highcontrst0, simpledark00)
  'carboncyan00',
  'eink00000000',
  'mono00000000',
  'midnightink0',
  'rosewater000',
  'frost0000000',
  'papermint000',
  'espresso0000',
  'lavender0000',
  'plum00000000',
  'apricot00000',
  'christmaslt0',
  'christmasdk0',
  'newyearseve0',
] as const satisfies readonly LazyThemeLogoId[];

/**
 * Bijective scatter over the 56 shipped icons: gcd(37, 56) === 1 so consecutive
 * numbers hop across Core, Pop, Craft, and Studio without clustering and every
 * 56 consecutive integers cover the full set.
 */
export function personaThemeIconId(n: number): LazyThemeLogoId {
  const idx = ((Math.imul(n >>> 0, 37) + 13) >>> 0) % PERSONA_THEME_ICON_IDS.length;
  return PERSONA_THEME_ICON_IDS[idx]!;
}
