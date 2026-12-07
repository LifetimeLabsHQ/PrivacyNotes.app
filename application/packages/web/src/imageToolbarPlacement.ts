import type { RectBox } from './TableControls';

export type ImageToolbarAlign = 'left' | 'center' | 'right';

export interface ImageToolbarPlacement {
  visible: boolean;
  position: 'absolute' | 'fixed';
  placement: 'below' | 'above' | 'pinned';
  top: number;
  left: number;
  maxWidth: number;
}

const GAP = 6;
const EDGE_PAD = 8;
const PIN_MARGIN = 10;
const VISIBILITY_SLOP = 4;

/**
 * Resolve the effective physical horizontal alignment of an image frame.
 * Persisted `textAlign` values are physical (`left` / `center` / `right`),
 * while an unset alignment follows the block's text direction (left in LTR,
 * right in RTL).
 */
export function effectiveImageAlign(textAlign: string | null | undefined, rtl: boolean): ImageToolbarAlign {
  if (textAlign === 'center') return 'center';
  if (textAlign === 'right') return 'right';
  if (textAlign === 'left') return 'left';
  return rtl ? 'right' : 'left';
}

/**
 * Compute where the floating image toolbar sits relative to the editor root
 * (when `position === 'absolute'`) or viewport (when `position === 'fixed'`).
 *
 * Placement order:
 * 1. Hidden once the image (and its caption) scroll completely out of `viewBox`.
 * 2. Docked below `anchorBottom` (below the caption if one is visible, else
 *    below the photo frame) with a small gap so the bar never covers the photo.
 * 3. Flipped above `frameRect.top` when there is no room below (e.g. near the
 *    bottom of the viewport or the last block in a note).
 * 4. Pinned near the bottom of `viewBox` (`position: 'fixed'`) for tall
 *    portrait images where neither below nor above fits on screen.
 *
 * Horizontally, the bar aligns to the image's active side (`left`, `center`,
 * or `right`) and clamps strictly inside `viewBox` so right-aligned images,
 * narrow columns, split panes, and phones never clip the toolbar.
 */
export function computeImageToolbarPlacement(args: {
  frameRect: RectBox & { width: number; height: number };
  anchorBottom: number;
  wrapperRect: { top: number; left: number; width: number };
  viewBox: RectBox;
  barSize: { width: number; height: number };
  align: ImageToolbarAlign;
}): ImageToolbarPlacement {
  const { frameRect, anchorBottom, wrapperRect, viewBox, barSize, align } = args;
  const availWidth = Math.max(0, Math.floor(viewBox.right - viewBox.left - EDGE_PAD * 2));
  const maxWidth = availWidth > 0 ? availWidth : Math.max(0, Math.floor(viewBox.right - viewBox.left));

  if (
    frameRect.width <= 0 ||
    frameRect.height <= 0 ||
    anchorBottom <= viewBox.top + VISIBILITY_SLOP ||
    frameRect.top >= viewBox.bottom - VISIBILITY_SLOP
  ) {
    return { visible: false, position: 'absolute', placement: 'below', top: 0, left: 0, maxWidth };
  }

  const rawClientLeft =
    align === 'right'
      ? frameRect.right - barSize.width
      : align === 'center'
        ? frameRect.left + (frameRect.width - barSize.width) / 2
        : frameRect.left;

  const boxWidth = Math.max(0, viewBox.right - viewBox.left);
  const pad = boxWidth >= barSize.width + EDGE_PAD * 2
    ? EDGE_PAD
    : Math.max(0, (boxWidth - barSize.width) / 2);
  const minClientLeft = viewBox.left + pad;
  const maxClientLeft = Math.max(minClientLeft, viewBox.right - pad - barSize.width);
  const clientLeft = Math.max(minClientLeft, Math.min(rawClientLeft, maxClientLeft));

  const belowTop = anchorBottom + GAP;
  if (belowTop + barSize.height <= viewBox.bottom - VISIBILITY_SLOP && belowTop >= viewBox.top + VISIBILITY_SLOP) {
    return {
      visible: true,
      position: 'absolute',
      placement: 'below',
      top: belowTop - wrapperRect.top,
      left: clientLeft - wrapperRect.left,
      maxWidth,
    };
  }

  const aboveTop = frameRect.top - GAP - barSize.height;
  if (aboveTop >= viewBox.top + VISIBILITY_SLOP && frameRect.top <= viewBox.bottom - VISIBILITY_SLOP) {
    return {
      visible: true,
      position: 'absolute',
      placement: 'above',
      top: aboveTop - wrapperRect.top,
      left: clientLeft - wrapperRect.left,
      maxWidth,
    };
  }

  const preferredPin = viewBox.bottom - barSize.height - PIN_MARGIN;
  const minPin = Math.max(viewBox.top + VISIBILITY_SLOP, frameRect.top + VISIBILITY_SLOP);
  const maxPin = Math.max(minPin, Math.min(viewBox.bottom - barSize.height - VISIBILITY_SLOP, anchorBottom - barSize.height));
  const pinnedTop = Math.max(minPin, Math.min(preferredPin, maxPin));

  return {
    visible: true,
    position: 'fixed',
    placement: 'pinned',
    top: pinnedTop,
    left: clientLeft,
    maxWidth,
  };
}
