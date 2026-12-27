/**
 * The pictures of a clip: download, store, and put the result into the note
 * text. A clip never keeps a remote picture that loads when the note opens:
 * each token becomes a stored picture (`pn:img/<uuid>`) or a text link.
 */
import type { Clip } from './index';
import { isSafeMarkdown } from './safety';
import { IMAGE_TOKEN_SCHEME, replacePictureTokens, destination, escapeAlt, type ClipImage } from './markdown';

/** At most this many pictures are downloaded per clip. */
export const CLIP_MAX_PICTURES = 20;
/** At most this many bytes of pictures, as downloaded, per clip. */
export const CLIP_MAX_PICTURE_BYTES = 10_000_000;

/** Why a picture was not stored. `storage`: the account's storage is full.
 *  `limit`: past the per-clip count or byte limit. `failed`: the download,
 *  the type, the size or the processing refused it. `skipped`: the person
 *  clips without pictures, so the picture leaves no trace in the note. */
export type PictureFailure = 'storage' | 'limit' | 'failed' | 'skipped';

export type PictureOutcome = { uuid: string } | { failure: PictureFailure };

export interface PictureDeps {
  /** Download one picture. Throws on any refusal. */
  download: (src: string) => Promise<{ bytes: Uint8Array; contentType: string }>;
  /** Process and store one picture. Returns its uuid, or why it was not stored. */
  store: (bytes: Uint8Array, contentType: string, src: string) => Promise<{ uuid: string } | { failure: 'storage' | 'failed' }>;
  /** Called after each picture, with how many are done and how many there are. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Download and store `images` in page order, one at a time, inside the per
 * clip limits. After a storage refusal no further picture is downloaded:
 * the account is full for all of them.
 */
export async function savePictures(images: ClipImage[], deps: PictureDeps): Promise<PictureOutcome[]> {
  const outcomes: PictureOutcome[] = [];
  let bytes = 0;
  let full = false;
  const total = Math.min(images.length, CLIP_MAX_PICTURES);
  for (let i = 0; i < images.length; i++) {
    if (i >= CLIP_MAX_PICTURES || bytes >= CLIP_MAX_PICTURE_BYTES) {
      outcomes.push({ failure: 'limit' });
      continue;
    }
    if (full) {
      outcomes.push({ failure: 'storage' });
      continue;
    }
    const image = images[i]!;
    let outcome: PictureOutcome;
    try {
      const got = await deps.download(image.src);
      bytes += got.bytes.length;
      if (bytes > CLIP_MAX_PICTURE_BYTES) outcome = { failure: 'limit' };
      else outcome = await deps.store(got.bytes, got.contentType, image.src);
    } catch {
      outcome = { failure: 'failed' };
    }
    if ('failure' in outcome && outcome.failure === 'storage') full = true;
    outcomes.push(outcome);
    deps.onProgress?.(Math.min(i + 1, total), total);
  }
  return outcomes;
}

/** The clipboard cannot resolve the app's private picture tokens. */
export function clipboardPictures(clip: Clip): string {
  return replacePictureTokens(clip.markdown, (_whole, alt: string, index: string, title: string | undefined) => {
    const src = clip.images[Number(index)]?.src;
    return src ? `![${alt}](${destination(src.replace(/\\/g, '%5C'))}${title ?? ''})` : alt;
  });
}

/** Keep failed picture links readable by receivers that skip null slots. */
export function linkFailedClipPictures(clip: Clip, pictureIds: readonly (string | null)[]): string {
  const links = clip.images.flatMap((image, i) => {
    if (pictureIds[i] !== null) return [];
    const url = new URL(image.src);
    const href = destination(url.href.replace(/\\/g, '%5C'));
    const link = `- [${escapeAlt(image.caption || image.alt || url.hostname)}](${href})`;
    // The receiving app reserves this prefix even in the path of an ordinary URL.
    return link.includes('pn:img/') || !isSafeMarkdown(link, 'tokens') ? [] : [link];
  });
  if (!links.length) return clip.markdown;
  const markdown = replacePictureTokens(clip.markdown, (token, _alt: string, index: string) =>
    pictureIds[Number(index)] === null ? '' : token);
  // Appending the links also works for pictures nested inside page links.
  return `${removeEmptyLinks(markdown).trimEnd()}\n\n${links.join('\n')}`;
}

/** Removing a picture also shifts every later token, including repeated and captioned ones. */
export function filterClipPictures(clip: Clip, keep: (image: ClipImage) => boolean): Clip {
  const images: ClipImage[] = [];
  const positions = clip.images.map((image) => {
    if (!keep(image)) return -1;
    images.push(image);
    return images.length - 1;
  });
  if (images.length === clip.images.length) return clip;
  const markdown = replacePictureTokens(clip.markdown, (_whole, alt: string, index: string, title: string | undefined) => {
    const next = positions[Number(index)];
    return next === undefined || next < 0 ? '' : `![${alt}](${IMAGE_TOKEN_SCHEME}${next}${title ?? ''})`;
  });
  return { ...clip, images, markdown: removeEmptyLinks(markdown) };
}

/**
 * Replace each picture token in `markdown` by its outcome: a stored picture,
 * nothing for a skipped one, or a text link `[<label>: alt](address)` for one
 * that was not stored. A token with no outcome is treated as not stored, so
 * no token ever survives.
 */
export function placePictures(markdown: string, images: ClipImage[], outcomes: PictureOutcome[], label: string): string {
  const placed = placeEach(markdown, images, outcomes, label);
  return outcomes.some((o) => 'failure' in o && o.failure === 'skipped') ? removeEmptyLinks(placed) : placed;
}

function removeEmptyLinks(placed: string): string {
  // A skipped picture that sat inside a link leaves that link empty. Page
  // text never holds an unescaped `[]`, so this matches only those.
  return placed.replace(/(^|[^\\!])\[\]\((?:\\.|[^()\\])*\)/g, '$1');
}

function placeEach(markdown: string, images: ClipImage[], outcomes: PictureOutcome[], label: string): string {
  return replacePictureTokens(markdown, (_whole, alt: string, index: string, rawTitle: string | undefined) => {
    const i = Number(index);
    const outcome = outcomes[i];
    if (outcome && 'uuid' in outcome) return `![${alt}](pn:img/${outcome.uuid}${rawTitle ?? ''})`;
    if (outcome?.failure === 'skipped') return '';
    const image = images[i];
    const plainAlt = image?.alt || image?.caption || '';
    const text = escapeAlt(plainAlt ? `${label}: ${plainAlt}` : label);
    if (!image) return `\\[${text}\\]`;
    return `[${text}](${image.src.replace(/[()]/g, (c) => `\\${c}`)})`;
  });
}

/** How many pictures were stored, and how many each failure left as links.
 *  Skipped pictures count as neither. */
export function countFailures(outcomes: PictureOutcome[]): { saved: number; storage: number; other: number } {
  let saved = 0;
  let storage = 0;
  let other = 0;
  for (const o of outcomes) {
    if ('uuid' in o) saved++;
    else if (o.failure === 'skipped') continue;
    else if (o.failure === 'storage') storage++;
    else other++;
  }
  return { saved, storage, other };
}
