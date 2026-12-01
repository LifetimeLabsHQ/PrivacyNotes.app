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
