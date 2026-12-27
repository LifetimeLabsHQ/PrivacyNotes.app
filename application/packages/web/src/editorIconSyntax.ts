/**
 * The stored form of an icon in a note's text: `:icon[<id>]` for a look icon
 * and `:logo[<slug>]` for a logo, whose id inside the app is `logo:<slug>`.
 * Shared by editorIcon.tsx, notesViewUtils.ts and markdownRender.ts.
 */

import { isValidCustomIconDataUrl } from './customIcons';

// A note can be read without the writer's settings. Copy just the small raster
// into a Markdown-safe alphabet, with neither table separators nor emphasis.
export function embeddedIconId(url: string): string {
  const [mime, bytes] = url.split(';base64,');
  return 'image.' + mime!.slice(11) + '.' + bytes!.replaceAll('+', '-').replaceAll('/', '.').replace(/=+$/, '');
}

export function embeddedIconUrl(id?: string | null): string | null {
  if (!id?.startsWith('image.')) return null;
  const match = /^image\.(png|webp|jpeg)\.([a-zA-Z0-9.-]{2,6827})$/.exec(id);
  if (!match) return null;
  const bytes = match[2]!.replaceAll('-', '+').replaceAll('.', '/');
  const url = 'data:image/' + match[1] + ';base64,' + bytes.padEnd(Math.ceil(bytes.length / 4) * 4, '=');
  return isValidCustomIconDataUrl(url) ? url : null;
}

export function isInlineIconId(id: string): boolean {
  return /^(?:logo:)?[a-z0-9][a-z0-9-]*$/.test(id) || !!embeddedIconUrl(id);
}

export const INLINE_ICON_RE = /:(icon|logo)\[([a-z0-9][a-z0-9-]*|image\.(?:png|webp|jpeg)\.[a-zA-Z0-9.-]{2,6827})\]/g;

/** The app's id for a stored `:icon[...]` or `:logo[...]`. */
export const inlineIconId = (kind: string, name: string) => (kind === 'logo' ? `logo:${name}` : name);

export const inlineIconMarkdown = (id: string) =>
  id.startsWith('logo:') ? `:logo[${id.slice('logo:'.length)}]` : `:icon[${id}]`;

/** The first grapheme of a text node when it is an emoji (standard pictograph,
 *  flag sequence or keycap), else null. Used to recognize and replace a
 *  leading emoji on a Kanban board or column title. */
const EMOJI_GRAPHEME = /^(?:\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3)/u;
const graphemeSegmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;

export function leadingEmojiText(text: string): string | null {
  if (!text) return null;
  const first = graphemeSegmenter ? graphemeSegmenter.segment(text)[Symbol.iterator]().next().value?.segment : [...text][0];
  if (!first || !EMOJI_GRAPHEME.test(first)) return null;
  const after = text.slice(first.length);
  return after === '' || /^\s/.test(after) ? first : null;
}
