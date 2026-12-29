import { NodeSelection, type Selection } from '@tiptap/pm/state';
import i18n from '../i18n';
import { APEX_ORIGIN } from '../hosts';
import { isSameOriginPath } from '../sameOriginPath';
import { allowedImageSource } from '../markdownFolder/assetSource';
import { IMAGE_REF_ATTR, isBlobRef, refForObjectUrl, type CaptionAlign } from './store';
import { parseSharedMediaRef } from '../mediaRefs';
import { getActiveSharedMedia, type SharedMediaHost } from './sharedMediaBridge';
import { getUploadContext } from './upload';

// ------------------------------------------------------------------
// Pictures inside pasted HTML
// ------------------------------------------------------------------
//
// A paste or a drop of HTML runs `sanitizePastedHtml` first. A picture whose
// bytes are already on the device (`data:`, `blob:`) or, in the Apple apps,
// in the web archive Safari put on the pasteboard, becomes a pending picture:
// the tag points at `pn:pending/<id>` and its real source waits here. As soon
// as the slice is in the document, `appendTransaction` swaps each pending node
// for an upload placeholder at the same place, so no save ever sees one, and
// the plugin view fills each placeholder. Every other foreign picture is
// removed and counted, and the reader gets one notice per paste.
//
// `https:` pictures are never fetched: the page policy (`connect-src`) keeps
// the page on our own hosts, and that wall is the point.

export const PENDING_PREFIX = 'pn:pending/';

/** Pictures above this count in one paste are left out. */
const MAX_PICTURES_PER_PASTE = 30;

/** The Apple apps can read Safari's web archive from the pasteboard. */
const READS_WEB_ARCHIVE = __PN_BUILD_PLATFORM__ === 'darwin' || __PN_BUILD_PLATFORM__ === 'ios';

/** What one paste brought in: pictures still on their way, and pictures left out. */
type PasteReport = { open: number; leftOut: number; settled: boolean; shared?: SharedMediaHost | null };

export type PendingSource = {
  src: string;
  alt: string;
  /** Every address in the tag's `srcset`: Safari's archive holds the one it loaded. */
  srcset: string[];
  viaArchive: boolean;
  report: PasteReport;
};

export const pendingSources = new Map<string, PendingSource>();
/** The report of the last HTML the editor sanitized, until a handler settles it. */
let lastReport: PasteReport | null = null;

/**
 * Whether a right click inside this selection keeps the browser's own menu:
 * a selected picture does, so "Copy image" and "Save image" stay where the
 * platform puts them. One click selects a picture whole, so without this the
 * next right click lands inside a selection and gets the text menu (#488).
 */
export function isPictureSelection(sel: Selection): boolean {
  return sel instanceof NodeSelection && sel.node.type.name === 'image';
}

/** The `<img>` our Copy image writes beside the PNG. `data-pn-src` is what a
 *  paste in this app recognises (`htmlBeatsFiles`) and the sanitizer keeps, so
 *  the paste reuses the stored picture. `src` is the PNG itself as a `data:`
 *  URL: Word and other office apps paste the HTML before the PNG, and an
 *  object URL only this page can read pasted there as a blank box (#719). */
export function pictureClipboardHtml(
  ref: string,
  src: string,
  alt: string,
  caption?: string,
  linkHref?: string,
  linkTitle?: string,
  captionAlign?: CaptionAlign,
): string {
  const img = document.createElement('img');
  img.setAttribute('src', src);
  img.setAttribute(IMAGE_REF_ATTR, ref);
  if (alt) img.setAttribute('alt', alt);
  if (caption) img.setAttribute('data-caption', caption);
  if (caption && (captionAlign === 'center' || captionAlign === 'right')) {
    img.setAttribute('data-caption-align', captionAlign);
  }
  if (linkHref) img.setAttribute('data-link-href', linkHref);
  if (linkHref && linkTitle) img.setAttribute('data-link-title', linkTitle);
  return img.outerHTML;
}

/** The picture as PNG, the one picture type every clipboard accepts. */
async function pictureAsPng(url: string): Promise<Blob> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d')!.drawImage(img, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png encode failed'))), 'image/png');
  });
}

/**
 * Puts a shown picture on the clipboard: a PNG for other apps and the HTML of
 * `pictureClipboardHtml` for this one. The PNG goes in as a promise, so the
 * write starts inside the click while the picture is still being encoded.
 * Resolves false when the platform has no picture clipboard or refuses it.
 */
export async function copyPictureToClipboard(
  ref: string,
  url: string,
  alt: string,
  caption?: string,
  linkHref?: string,
  linkTitle?: string,
  captionAlign?: CaptionAlign,
): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
  const png = pictureAsPng(url);
  const html = png.then((blob) => new Promise<Blob>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Blob([pictureClipboardHtml(ref, String(reader.result), alt, caption, linkHref, linkTitle, captionAlign)], { type: 'text/html' }));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  }));
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, 'text/html': html })]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Elements that still put something on the page with no text of their own.
 * An ancestor holding one of these is NOT empty once an image leaves it -
 * `<br>` above all, which is how a deliberately blank line arrives.
 */
const CONTENT_TAGS = 'br,hr,img,svg,video,audio,iframe,input,table';

/** True when nothing visible is left in `el` after an image was removed from it. */
function isEmptyAfterStrip(el: Element): boolean {
  return el.textContent.trim() === '' && el.querySelector(CONTENT_TAGS) === null;
}

/** Remove a picture and every wrapper it leaves empty (#204). */
function removeWithEmptyWrappers(img: Element, body: HTMLElement): void {
  let parent = img.parentElement;
  img.remove();
  while (parent && parent !== body && isEmptyAfterStrip(parent)) {
    const next: HTMLElement | null = parent.parentElement;
    parent.remove();
    parent = next;
  }
}

/** Wrappers a picture may be lifted out of. A table cell, a list item or a
 *  quote is structure: lifting through one would move the picture out of it. */
const DISPOSABLE_WRAPPERS = new Set(['P', 'A', 'SPAN', 'DIV', 'FIGURE', 'PICTURE', 'CENTER', 'FONT', 'B', 'I', 'U', 'EM', 'STRONG']);

/** Lift a picture out of wrappers that hold nothing else, so taking it out of
 *  the document later leaves no empty paragraph behind (#204). */
function hoistOutOfEmptyWrappers(img: Element, body: HTMLElement): void {
  let parent = img.parentElement;
  while (parent && parent !== body && DISPOSABLE_WRAPPERS.has(parent.tagName) && parent.textContent.trim() === '' && parent.querySelectorAll(CONTENT_TAGS).length === 1) {
    parent.replaceWith(img);
    parent = img.parentElement;
  }
}

/** A 1 by 1 tag is a tracking pixel, not a picture anybody saw. */
function isTrackingPixel(img: Element): boolean {
  return img.getAttribute('width') === '1' || img.getAttribute('height') === '1'
    || img.getAttribute('width') === '0' || img.getAttribute('height') === '0';
}

function srcsetUrls(img: Element, base: string): string[] {
  const set = img.getAttribute('srcset');
  if (!set) return [];
  return set.split(',').flatMap((part) => {
    const url = part.trim().split(/\s+/)[0];
    if (!url) return [];
    try { return [new URL(url, base).href]; } catch { return []; }
  });
}

type SanitizeOptions = {
  /** This editor may store pictures in the encrypted store. False in a
   *  Markdown folder note, where every foreign picture is removed. */
  store?: boolean;
  sharedMedia?: SharedMediaHost | boolean;
  /** Keep the report of this call for the paste handlers. */
  report?: boolean;
  /** Take `https:` pictures from Safari's web archive. Defaults to the build. */
  archive?: boolean;
  /** Our own object URL to its ref. Tests pass a fake. */
  lookup?: (url: string) => string | null;
};

/**
 * Sort the `<img>` tags of pasted HTML. Ours stay. With `store` on, our own
 * object URL becomes its stored ref (#317), and a picture whose bytes the app
 * can reach without the network becomes a pending picture. Everything else is
 * removed, along with any wrapper it leaves behind empty.
 *
 * Removing the tag alone is not enough, and that is GitHub #204: an image
 * that was the only thing in its block leaves `<p></p>` behind, ProseMirror
 * reads that as an empty paragraph, and ParagraphWithMarkdown then writes it
 * to the note as `&nbsp;`. Web content wraps images in links
 * (`<p><a><img></a></p>`), so the walk goes up through every ancestor the
 * removal empties. Elements carrying `<br>` are left alone, so a blank line
 * the user actually copied is never eaten.
 *
 * Pastes with no image to sort return the original string untouched, which
 * keeps every other paste byte-identical.
 *
 * Spec: GitHub #67, #204, #239.
 */
export function sanitizePastedHtml(html: string, opts: SanitizeOptions = {}): string {
  if (opts.report) {
    // A source still here was never claimed by a placeholder: its paste went
    // another way (an attachment, a refused fit). Drop it, `data:` text and
    // all, so nothing stale can be matched later.
    pendingSources.clear();
    lastReport = null;
  }
  if (!/<img|srcset|<a\b/i.test(html)) return html;
  const shared = opts.sharedMedia === true ? getActiveSharedMedia() : opts.sharedMedia || undefined;
  const permitted = (src: string, attachment = false) => {
    const ref = parseSharedMediaRef(src);
    if (shared !== undefined) return !!ref && (!attachment || ref.kind === 'sfile') && !!shared?.hasBlob(ref.blobId);
    return !src.startsWith('pn:s');
  };
  // A tauri: URL has an opaque origin. Resolve root paths against the web
  // equivalent for both path and icon checks, keeping the actual src relative.
  const native = typeof location !== 'undefined' && (location.protocol === 'tauri:' || location.origin === 'tauri://localhost');
  const lookup = opts.lookup ?? refForObjectUrl;
  const archive = opts.archive ?? READS_WEB_ARCHIVE;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const report: PasteReport = { open: 0, leftOut: 0, settled: false, shared };
  let changed = false;

  for (const link of doc.querySelectorAll('a[href],a[data-attachment]')) {
    const href = link.getAttribute('href') ?? '';
    if (!isBlobRef(href) && !link.hasAttribute('data-attachment')) continue;
    if (!permitted(href, true)) {
      removeWithEmptyWrappers(link, doc.body);
      changed = true;
    } else if (link.hasAttribute('src')) {
      link.removeAttribute('src');
      changed = true;
    }
  }
  for (const source of doc.querySelectorAll('source[srcset]')) {
    source.removeAttribute('srcset');
    changed = true;
  }
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    // Either carrier counts as ours: markdown-it hands us the ref in `src`,
    // while the clipboard carries it in the data attribute renderHTML wrote
    // (its `src` is the placeholder GIF). Fix: GitHub #239
    const ref = img.getAttribute(IMAGE_REF_ATTR) ?? img.getAttribute('src') ?? '';
    // Safari's local archive needs the candidates before the attributes go.
    const candidates = archive && /^https?:\/\//i.test(ref) ? srcsetUrls(img, ref) : [];
    if (img.hasAttribute('srcset')) {
      img.removeAttribute('srcset');
      changed = true;
    }
    if (isBlobRef(ref)) {
      if (permitted(ref)) continue;
      removeWithEmptyWrappers(img, doc.body);
      changed = true;
      continue;
    }
    if (isSameOriginPath(ref, native ? APEX_ORIGIN : undefined) && allowedImageSource(native ? APEX_ORIGIN + ref : ref)) continue;

    if (opts.store) {
      const own = lookup(ref);
      if (own && !permitted(own)) {
        removeWithEmptyWrappers(img, doc.body);
        changed = true;
        continue;
      }
      if (own) {
        img.setAttribute(IMAGE_REF_ATTR, own);
        changed = true;
        continue;
      }
      const local = ref.startsWith('data:') || ref.startsWith('blob:');
      const viaArchive = !local && archive && /^https?:\/\//i.test(ref);
      if ((local || viaArchive) && !isTrackingPixel(img) && report.open < MAX_PICTURES_PER_PASTE) {
        // Unguessable, so a `pn:pending/` written into a body by hand claims nothing.
        const id = crypto.randomUUID();
        pendingSources.set(id, {
          src: ref,
          alt: img.getAttribute('alt') ?? '',
          srcset: candidates,
          viaArchive,
          report,
        });
        report.open += 1;
        img.setAttribute('src', `${PENDING_PREFIX}${id}`);
        hoistOutOfEmptyWrappers(img, doc.body);
        changed = true;
        continue;
      }
    }

    if (!isTrackingPixel(img)) report.leftOut += 1;
    removeWithEmptyWrappers(img, doc.body);
    changed = true;
  }

  if (opts.report && (report.open > 0 || report.leftOut > 0)) lastReport = report;
  return changed ? doc.body.innerHTML : html;
}

/** Tell the reader once, when every picture of a paste has settled. */
export function settleReport(report: PasteReport): void {
  if (report.settled || report.open > 0) return;
  report.settled = true;
  if (report.leftOut > 0) {
    const notify = report.shared === undefined ? getUploadContext()?.onNotice : report.shared?.onError;
    notify?.(i18n.t('media:image.picturesLeftOut'));
  }
}

/** The paste went another way (picture files): its HTML pictures are moot. */
export function dropLastReport(): void {
  const report = lastReport;
  lastReport = null;
  if (!report) return;
  report.settled = true;
  for (const [id, source] of pendingSources) if (source.report === report) pendingSources.delete(id);
}

/** The HTML path pastes: settle the report now if nothing is still coming. */
export function releaseLastReport(): void {
  const report = lastReport;
  lastReport = null;
  if (report) settleReport(report);
}

/**
 * Whether the HTML of a clipboard that also holds picture files should paste
 * instead of the files: it names a picture we already hold (#317), or it
 * carries text, which a picture of the selection would lose.
 */
export function htmlBeatsFiles(html: string): boolean {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const ours = (img: Element) => isBlobRef(img.getAttribute(IMAGE_REF_ATTR) ?? '') || refForObjectUrl(img.getAttribute('src') ?? '');
  if (Array.from(doc.querySelectorAll('img')).some(ours)) return true;
  return doc.body.textContent.trim() !== '';
}

export function imageFilesOf(items: DataTransferItemList | undefined): File[] {
  const files: File[] = [];
  for (const item of Array.from(items ?? [])) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

/** One picture of Safari's web archive, as the native command returns it. */
type ArchivePicture = { url: string; mime: string; data: string };

export async function readPasteboardPictures(): Promise<ArchivePicture[]> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<ArchivePicture[]>('pasteboard_pictures');
  } catch {
    return [];
  }
}

export function fileName(src: string, mime: string): string {
  const ext = mime.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') ?? 'png';
  try {
    const last = new URL(src, location.origin).pathname.split('/').pop() ?? '';
    if (/\.[a-z0-9]{2,5}$/i.test(last)) return decodeURIComponent(last);
  } catch { /* not a URL with a path */ }
  return `pasted-image.${ext}`;
}

/** The bytes of a picture this page can read by itself, or null: a `data:`
 *  or `blob:` one, or a path the app serves, named after its file. */
export async function fetchLocalPicture(src: string): Promise<File | null> {
  if (!allowedImageSource(src)) return null;
  try {
    const res = await fetch(src);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return new File([blob], fileName(src, blob.type), { type: blob.type });
  } catch {
    return null;
  }
}

export function archiveFile(picture: ArchivePicture): File | null {
  if (!picture.mime.startsWith('image/')) return null;
  try {
    const raw = atob(picture.data);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new File([bytes], fileName(picture.url, picture.mime), { type: picture.mime });
  } catch {
    return null;
  }
}

/** False for a picture under 2 by 2 pixels: a page that loads its pictures
 *  late puts a 1 by 1 GIF in `src`. Only a small file is decoded here, so a
 *  large one reaches the upload checks before any decoder. A format the
 *  browser cannot draw passes. */
export async function bigEnough(file: File): Promise<boolean> {
  if (file.size > 4096) return true;
  try {
    const bitmap = await createImageBitmap(file);
    const ok = bitmap.width >= 2 && bitmap.height >= 2;
    bitmap.close();
    return ok;
  } catch {
    return true;
  }
}
