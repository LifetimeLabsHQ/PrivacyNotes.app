/**
 * A captured page into a clip, with the app's clip engine (packages/clipper):
 * Readability and Turndown, the same rules and limits as Save as note. Needs
 * a DOMParser: popup, Chrome's offscreen document, or Firefox's background page.
 */
import { checkedClipText, clipBytesLeft, clipFits, clipHtml, clipNoteBody, filterClipPictures, isSafeMarkdown, isShortText, linkFailedClipPictures, type Clip } from '@notes/clipper';
import { INBOX_TABS_LIMITS, parseClipImage } from '@notes/shared/extension';
import type { CapturedPage } from './capture';

export type ClipMode = 'note' | 'selection';

export type Built =
  | { kind: 'clip'; clip: Clip; short: boolean }
  /** No main text was found, or very little: the person decides. */
  | { kind: 'short'; page: Clip | null }
  /** Too long for one note: the bookmark stands in. */
  | { kind: 'tooLong' };

/** Text made safe inside HTML or XML: the page title here, the address bar's
 *  suggestions in the background. */
export function escapeMarkup(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
}

export function inboxPictures(clip: Clip): Clip {
  return filterClipPictures(clip, (image) => !!parseClipImage(image));
}

function sourceLine(clip: Clip, url: string): string {
  const room = ' '.repeat(32);
  return clipNoteBody({ ...clip, markdown: '' }, url, { sourceLabel: room, formatDate: () => room });
}

/** The popup and the background both check an edit against the captured
 *  slots before dropping oversized addresses or fetching any pictures. */
export function checkedClip(clip: Clip, url: string): { clip: Clip | null; left: number } | null {
  if (typeof clip?.markdown !== 'string' || !Array.isArray(clip.images)) return null;
  const text = checkedClipText(clip.markdown, clip.images);
  if (!text || text.images.some((im) => !parseClipImage(im) && !(im?.src?.length > INBOX_TABS_LIMITS.url))) return null;
  const sent = inboxPictures({ ...clip, ...text });
  const source = sourceLine(sent, url);
  const left = clipBytesLeft(sent.markdown, sent.images, source);
  return { left, clip: left >= 0 && isSafeMarkdown(source + sent.markdown, 'tokens') ? sent : null };
}

export function clipWithFailedPictureLinks(clip: Clip, pictureIds: readonly (string | null)[], url: string): Clip | null {
  if (!pictureIds.includes(null)) return null;
  const linked = { ...clip, markdown: linkFailedClipPictures(clip, pictureIds) };
  // Leave room for the reader's localized source label and date.
  const sourceRoom = ' '.repeat(128);
  const body = clipNoteBody(linked, url, { sourceLabel: sourceRoom, formatDate: () => sourceRoom });
  return clipFits(body, clip.images) && isSafeMarkdown(linked.markdown, 'tokens') ? linked : null;
}

/** The clip of a captured page. `anyway` takes the whole page when the main
 *  text is short, the app's Save anyway. */
export function buildClip(page: CapturedPage, mode: ClipMode, anyway = false): Built {
  let clip: Clip | null;
  if (mode === 'selection') {
    const base = page.baseUrl ? `<base href="${escapeMarkup(page.baseUrl)}">` : '';
    const html = `<!doctype html><html><head>${base}<title>${escapeMarkup(page.title)}</title></head><body>${page.selectionHtml}</body></html>`;
    clip = clipHtml(html, page.url, 'selection');
  } else {
    clip = clipHtml(page.html, page.url, 'main', undefined, page.article);
    if (anyway && (!clip || isShortText(clip.markdown))) clip = clipHtml(page.html, page.url, 'page', undefined, page.article) ?? clip;
    else if (!clip || isShortText(clip.markdown)) return { kind: 'short', page: clip };
  }
  if (!clip) return { kind: 'short', page: null };
  // Keep the original for the missing-picture count. Only pictures the
  // receiver can use contribute links to the saved note.
  const sent = inboxPictures(clip);
  if (clipBytesLeft(sent.markdown, sent.images, sourceLine(sent, page.url)) < 0) return { kind: 'tooLong' };
  return { kind: 'clip', clip, short: isShortText(clip.markdown) };
}

/** A page's address the extension may clip: the web, nothing of the browser's own. */
export function clippable(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    // The stores refuse every extension.
    return !/^(chrome\.google\.com|chromewebstore\.google\.com|addons\.mozilla\.org|microsoftedge\.microsoft\.com)$/.test(u.hostname);
  } catch {
    return false;
  }
}
