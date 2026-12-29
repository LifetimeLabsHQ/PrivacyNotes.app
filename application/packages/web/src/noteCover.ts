/**
 * The cover of a note: the first picture, marked `cover=<y>` (0 top to 100
 * bottom) in its suffix, e.g. `{width=100 cover=40}`. `width=100` lets an
 * older client hide the suffix. List rows read this half: no editor code.
 */
import { FILE_REF_PREFIX, IMAGE_REF_PREFIX, isSharedMediaRef } from './mediaRefs';
import { allowedImageSource } from './markdownFolder/assetSource';
import { isSameOriginPath } from './sameOriginPath';

/** A new cover shows its middle. */
export const COVER_Y_DEFAULT = 50;

/** A stored position, or null for a value that is none: a picture is a cover
 *  exactly when this is a number. */
export function clampCoverY(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.min(100, Math.max(0, Math.round(raw)));
}

/** The `cover=<y>` of a picture's suffix block (the text between the braces). */
export function coverYOfSuffix(block: string): number | null {
  const m = /(?:^|\s)cover=(\d{1,3})\b/.exec(block);
  return m ? clampCoverY(Number(m[1])) : null;
}

export type NoteCover = { src: string; y: number };

/** Whether two bodies show the same cover in a list: the same picture at the
 *  same place, or none in both. */
export function sameCover(a: string, b: string): boolean {
  const x = coverOfBody(a);
  const y = coverOfBody(b);
  return x === null || y === null ? x === y : x.src === y.src && x.y === y.y;
}

/** How much of a body can hold its first picture: a reference, an alt text and a caption. */
const HEAD_CHARS = 2000;

// The first thing in the body: a picture, linked or not, and its suffix.
const COVER_LINE = /^\s*\[?!\[(?:\\.|[^\]\\])*\]\(([^)\s]+)(?:\s+"(?:\\.|[^"\\])*")?\)(?:\]\((?:\\.|[^)\\])*\))?(?:\{([^}]*)\})?[ \t]*(?:\n|$)/;

/**
 * The cover a list row draws, or null. Only a picture the app holds itself:
 * a stored one or one that ships with the app. A list never asks another
 * address for a picture, whatever the note's text spells.
 */
export function coverOfBody(body: string): NoteCover | null {
  const head = body.length > HEAD_CHARS ? body.slice(0, HEAD_CHARS) : body;
  if (!head.includes('cover=')) return null;
  const m = COVER_LINE.exec(head);
  if (!m) return null;
  const y = coverYOfSuffix(m[2] ?? '');
  if (y === null) return null;
  const src = m[1]!.replace(/\\([!-/:-@[-`{-~])/g, '$1');
  if (!src.startsWith(IMAGE_REF_PREFIX) && !src.startsWith(FILE_REF_PREFIX) && !isSharedMediaRef(src) && (!isSameOriginPath(src) || !allowedImageSource(src))) return null;
  return { src, y };
}
