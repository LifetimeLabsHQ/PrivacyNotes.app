import { TOUCH_ACTIVE_PILL, TOUCH_ROW } from '../../touchTarget';
import { useTranslation } from 'react-i18next';
import { FrameCorners } from '../../icons';
import { HoverLabel } from '../../HoverLabel';
import type { ContentWidth } from '../../theme';

/**
 * The button classes of the editor header and of zen, and the reading-width button zen keeps.
 */
/**
 * The one box every button in the editor header wears: a 32px square with
 * an 18px glyph. Row 1 (note actions), row 2 (the tag row's controls) and
 * the formatting toolbar all use this size, so the three rows read as one
 * instrument rather than three. Colour is left to mean state - accent for
 * on, amber for burn, red for destructive - and grouping is carried by the
 * hairline in `HeaderDivider`, never by a filled container.
 * Spec: docs/internal/design/ui-patterns.md (section 80)
 */
export const HEADER_BTN_BASE =
  `shrink-0 flex items-center justify-center h-8 rounded-md transition disabled:opacity-30 disabled:cursor-not-allowed ${TOUCH_ROW} [@media(hover:none)]:min-w-9 sm:[@media(hover:none)]:min-w-11`;
export const HEADER_BTN_REST =
  'text-pn-soft enabled:active:scale-95 enabled:[@media(hover:hover)]:hover:text-accent enabled:[@media(hover:hover)]:hover:bg-pn/10';
export const HEADER_BTN_ACTIVE =
  `text-accent-strong bg-accent/15 ${TOUCH_ACTIVE_PILL} sm:[@media(hover:none)]:before:inset-x-1.5`;
export const HEADER_BTN = `${HEADER_BTN_BASE} w-8 ${HEADER_BTN_REST}`;
/** Compact touch width for the phone "#" and formatting-bar toggles (32x44 on
 *  phones, 44x44 from sm up, 32x32 under a mouse) so the title keeps its room. */
export const HEADER_BTN_COMPACT_BASE =
  `shrink-0 flex items-center justify-center h-8 w-8 rounded-md transition disabled:opacity-30 disabled:cursor-not-allowed ${TOUCH_ROW} [@media(hover:none)]:min-w-8 sm:[@media(hover:none)]:min-w-11`;
/**
 * The same button, 24px wide instead of 32. For a PAIR that reads as one
 * control - previous and next - where two full squares plus the gap between
 * them cost more room than the pair is worth, and the title pays for it.
 * The 32px height keeps the touch target.
 */
export const HEADER_BTN_NARROW = `${HEADER_BTN_BASE} w-6 ${HEADER_BTN_REST}`;
/** Glyph size for every icon in the editor header. */
export const HEADER_ICON = 18;
/**
 * The same 32px square, in zen's clothes. Zen strips the page down to the
 * note, so the few controls left have to look like controls: borderless
 * among bordered reads as a stray glyph, and every one of them matches the
 * Exit Zen button beside it. `ZEN_BTN_ON` is the pressed state for the
 * toggles that have one.
 */
const ZEN_BTN_BOX =
  'shrink-0 inline-flex h-8 w-8 items-center justify-center rounded-md border transition';
export const ZEN_BTN_REST = `${ZEN_BTN_BOX} border-divider bg-surface-2 text-pn-soft hover:text-accent hover:border-accent/50`;
export const ZEN_BTN_ON = `${ZEN_BTN_BOX} border-accent/50 bg-accent/10 text-accent-strong`;

/**
 * Cycles the editor's reading column: default, wide, full. The cap itself
 * lives in one place (`.pn-content-col` in index.css); this only steps the
 * `data-content-width` attribute the CSS reads.
 * Spec: docs/internal/design-decisions.md (editor content column max-width)
 */
/**
 * The reading-width cycle, and zen is its only home in the editor: zen
 * strips the page down and takes the settings sheet away with it, so the one
 * taste that changes how the stripped page reads has to stay reachable.
 * Everywhere else Settings > Editor carries the same axis, at every
 * width, which the tag-row copy never did - it needed a pane past 56rem to
 * appear at all. It wears zen's bordered box, like its two neighbours.
 */
export function ContentWidthButton({
  contentWidth,
  onCycle,
}: {
  contentWidth: ContentWidth;
  onCycle: () => void;
}) {
  const { t } = useTranslation('notes');
  // The tip names what the click DOES, like the markdown toggle beside it,
  // so it reads as an action rather than a status readout.
  const nextLabel =
    contentWidth === 'default'
      ? t('editor.widthWide')
      : contentWidth === 'wide'
        ? t('editor.widthFull')
        : t('editor.widthDefault');
  const on = contentWidth !== 'default';
  return (
    <HoverLabel label={nextLabel} position="below-end">
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onCycle}
        aria-label={nextLabel}
        className={on ? ZEN_BTN_ON : ZEN_BTN_REST}
      >
        <FrameCorners size={HEADER_ICON} aria-hidden="true" />
      </button>
    </HoverLabel>
  );
}
