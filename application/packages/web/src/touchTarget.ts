/**
 * Finger-size targets for the shell. Pattern 10 asks for 44 x 44 on every
 * interactive element; these give it on a touch screen and change nothing
 * under a mouse. A MINIMUM size, not a size: it never fights a control's own
 * fixed `h-8`, and it wins over the rail's unlayered 30px rule, because a
 * minimum always beats a width. Real size, not an invisible hit area:
 * overlapping hit areas are what make a neighbour fire.
 *
 * `(hover: none)` is the app's test for "the pointer is a finger"
 * (`useIsTouchDevice`), so a tablet gets these at every width.
 * Spec: docs/internal/design/ui-patterns.md section 219
 */
/** A square control: an icon button in the sidebar, a header, a footer. */
export const TOUCH_TARGET = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11';
/** A row or a wide control, which only needs the height. */
export const TOUCH_ROW = '[@media(hover:none)]:min-h-11';
/** A button of the format strip: 44 high, 40 wide, so a 390px phone still
 *  shows seven of them where 44 wide would show four. */
export const TOUCH_STRIP = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-10';
/** A wrapped chip in a multi-row chip cloud (Settings trackers, habits,
 *  pattern tokens): 34px tall keeps rows sleek and avoids vertical hit overlap. */
export const TOUCH_CHIP = '[@media(hover:none)]:min-h-[34px]';
/** An option inside a padded segmented track (`p-1`): 36px inner button makes
 *  the track 44px tall overall instead of a 52px brick. */
export const TOUCH_SEG = '[@media(hover:none)]:min-h-9';
/** Transparent vertical tap expansion around a compact inline text link or
 *  disclosure so it reaches ~44px without inflating surrounding row spacing. */
export const TOUCH_HIT_Y =
  "relative [@media(hover:none)]:before:content-[''] [@media(hover:none)]:before:absolute [@media(hover:none)]:before:-inset-y-2.5 [@media(hover:none)]:before:-inset-x-2";
/** Active accent wash for a 44px-tall touch bar button (`TOUCH_ROW` /
 *  `TOUCH_STRIP`): keeps the full 44px tap box while painting a sleek 32px
 *  centered pill inside so active fills never slam flush into bar hairlines. */
export const TOUCH_ACTIVE_PILL =
  "relative isolate [@media(hover:none)]:bg-transparent [@media(hover:none)]:before:content-[''] [@media(hover:none)]:before:pointer-events-none [@media(hover:none)]:before:absolute [@media(hover:none)]:before:inset-y-1.5 [@media(hover:none)]:before:inset-x-0.5 [@media(hover:none)]:before:-z-10 [@media(hover:none)]:before:rounded-md [@media(hover:none)]:before:bg-accent/15";
/** Active accent wash for a 44x44 square touch button (`IconButton`): keeps
 *  the 44x44 tap box while painting a centered 32x32 pill inside. */
export const TOUCH_ACTIVE_SQ =
  "relative isolate [@media(hover:none)]:bg-transparent [@media(hover:none)]:before:content-[''] [@media(hover:none)]:before:pointer-events-none [@media(hover:none)]:before:absolute [@media(hover:none)]:before:inset-1.5 [@media(hover:none)]:before:-z-10 [@media(hover:none)]:before:rounded-md [@media(hover:none)]:before:bg-accent/15";
