import { TOUCH_ACTIVE_PILL, TOUCH_ROW } from '../../touchTarget';
import { useTranslation } from 'react-i18next';
import { FrameCorners } from '../../icons';
import { HoverLabel } from '../../HoverLabel';
import type { ContentWidth } from '../../theme';

/**
 * The one box every editor header button wears: a 32px square, 18px glyph,
 * so the rows read as one instrument. Color means state (accent on, amber
 * burn, red destructive); grouping is `HeaderDivider`'s hairline, never a fill.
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
 * The same 32px square in zen's clothes: zen strips the page to the note, so
 * the few controls left must look like controls and match the Exit Zen
 * button (borderless among bordered reads as a stray glyph). `ZEN_BTN_ON` is
 * the pressed state for toggles that have one.
 */
const ZEN_BTN_BOX =
  'shrink-0 inline-flex h-8 w-8 items-center justify-center rounded-md border transition';
export const ZEN_BTN_REST = `${ZEN_BTN_BOX} border-divider bg-surface-2 text-pn-soft hover:text-accent hover:border-accent/50`;
export const ZEN_BTN_ON = `${ZEN_BTN_BOX} border-accent/50 bg-accent/10 text-accent-strong`;

/**
 * Cycles the editor's reading column (default, wide, full) via the
 * `data-content-width` attribute that `.pn-content-col` reads. Its only home
 * in the editor is zen, which removes the settings sheet.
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
