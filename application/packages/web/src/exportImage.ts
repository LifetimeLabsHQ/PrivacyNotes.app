/**
 * Single-note raster export (`.png` / `.jpg`) from the standalone HTML document
 * of `export.ts`. Imported dynamically by `exportSingleImage` so
 * `@zumer/snapdom` stays off the boot path and the regular export chunk; only
 * its public API is used, so the dependency updates cleanly.
 */
import { snapdom } from '@zumer/snapdom';
import { detectPlatform } from './devices';

export type NoteImageExportFormat = 'png' | 'jpg';

/** Same A4 layout box width `printNote` uses so image export matches PDF/HTML 1:1. */
const EXPORT_WIDTH_PX = 794;
const EXPORT_MIN_HEIGHT_PX = 1123;
const TARGET_DPR = 2;
const MIN_DPR = 0.5;
const JPG_QUALITY = 0.92;
const IMAGE_READY_TIMEOUT_MS = 5_000;

/** Conservative raster budgets so very tall notes never exhaust GPU/WebView memory
 *  (especially on iOS/Android hardware with tighter canvas limits). */
const MOBILE_MAX_PIXELS = 16_000_000;
const MOBILE_MAX_DIM = 14_000;
const DESKTOP_MAX_PIXELS = 36_000_000;
const DESKTOP_MAX_DIM = 16_000;

export interface ImageDprBudget {
  targetDpr?: number;
  maxPixels?: number;
  maxDimension?: number;
}

/**
 * Compute a safe rasterization DPR for a note of `cssWidth x cssHeight`.
 * Normal notes stay at crisp 2x; very tall notes scale down smoothly so
 * `width * height * dpr^2 <= maxPixels` and `max(width, height) * dpr <= maxDimension`.
 */
export function computeImageExportDpr(
  cssWidth: number,
  cssHeight: number,
  budget: ImageDprBudget = {},
): number {
  const target = budget.targetDpr ?? TARGET_DPR;
  const maxPixels = budget.maxPixels ?? DESKTOP_MAX_PIXELS;
  const maxDimension = budget.maxDimension ?? DESKTOP_MAX_DIM;
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  const byArea = Math.sqrt(maxPixels / (w * h));
  const byDim = maxDimension / Math.max(w, h);
  const clamped = Math.min(target, byArea, byDim);
  const rounded = Math.floor(clamped * 100) / 100;
  return Math.max(MIN_DPR, rounded);
}

function isMobileWebViewOrBrowser(): boolean {
  const platform = detectPlatform();
  if (platform === 'ios' || platform === 'android') return true;
  if (typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) {
    return true;
  }
  return false;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

async function waitForDocumentReady(doc: Document): Promise<void> {
  const ready = async () => {
    if (doc.fonts?.ready) {
      await doc.fonts.ready.catch(() => {});
    }
    const imgs = Array.from(doc.images);
    await Promise.all(
      imgs.map((img) => {
        if (!img.hasAttribute('src')) return Promise.resolve();
        if (img.complete && img.naturalWidth > 0) {
          return typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        });
      }),
    );
  };
  await Promise.race([
    ready(),
    new Promise<void>((resolve) => setTimeout(resolve, IMAGE_READY_TIMEOUT_MS)),
  ]);
  await nextFrame();
  await nextFrame();
}

// The capture library runs in the parent, outside the document's policy.
// Keep self-contained pictures and SVG paint servers.
function localCaptureResources(doc: Document): void {
  const local = /^\s*(?:data|blob):/i;
  // Freeze the browser's local choice before removing alternative sources.
  for (const img of doc.querySelectorAll('img')) {
    if (local.test(img.currentSrc)) img.setAttribute('src', img.currentSrc);
  }
  for (const el of doc.querySelectorAll('[src], [srcset], [poster], [background], image, use, feImage')) {
    el.removeAttribute('srcset');
    for (const attr of ['src', 'poster', 'background', 'href', 'xlink:href']) {
      const value = el.getAttribute(attr);
      if (value !== null && !local.test(value) && !(attr.endsWith('href') && value.startsWith('#'))) {
        el.removeAttribute(attr);
      }
    }
  }
  const clean = (css: string) => css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
    (token, double, single, bare) => {
      const url = double ?? single ?? bare;
      return local.test(url) || url.startsWith('#') ? token : 'none';
    });
  for (const style of doc.querySelectorAll('style')) {
    const css = style.textContent ?? '';
    const safe = clean(css);
    if (safe !== css) style.textContent = safe;
  }
  for (const el of doc.querySelectorAll('[style], svg, svg *')) {
    for (const attr of Array.from(el.attributes)) {
      if ((attr.name === 'style' || el.namespaceURI === 'http://www.w3.org/2000/svg') && /url\(/i.test(attr.value)) {
        attr.value = clean(attr.value);
      }
    }
  }
}

/**
 * Render a self-contained note HTML document (from `buildNoteHtmlDocument`)
 * into a `.png` or `.jpg` Blob using a hidden offscreen iframe that keeps the
 * document's strict CSP intact.
 */
export async function renderHtmlToImageBlob(
  html: string,
  format: NoteImageExportFormat,
  backgroundColor = '#ffffff',
): Promise<Blob> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.style.position = 'fixed';
  iframe.style.left = '0';
  iframe.style.top = '0';
  iframe.style.width = `${EXPORT_WIDTH_PX}px`;
  iframe.style.height = `${EXPORT_MIN_HEIGHT_PX}px`;
  iframe.style.border = '0';
  iframe.style.opacity = '0.01';
  iframe.style.pointerEvents = 'none';
  iframe.style.zIndex = '-1';
  document.body.appendChild(iframe);

  try {
    const iframeDoc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (!iframeDoc) throw new Error('Could not prepare image export frame.');

    iframeDoc.open();
    iframeDoc.write(html);
    iframeDoc.close();
    localCaptureResources(iframeDoc);

    // Static PNG/JPG exports render in screen media and cannot scroll
    // horizontally: the @media print code-wrap rule in export.ts
    // (.content pre:not(.pn-copybox)) is repeated here so long code lines wrap
    // instead of clipping. Change the two together.
    const wrapStyle = iframeDoc.createElement('style');
    wrapStyle.textContent =
      '.content pre:not(.pn-copybox){white-space:pre-wrap;overflow-wrap:break-word;overflow-x:visible}' +
      '.content pre:not(.pn-copybox) code{white-space:pre-wrap;overflow-wrap:break-word}';
    (iframeDoc.head ?? iframeDoc.documentElement).appendChild(wrapStyle);

    await waitForDocumentReady(iframeDoc);

    const cssWidth = Math.max(iframeDoc.documentElement.scrollWidth, iframeDoc.body.scrollWidth, EXPORT_WIDTH_PX);
    const cssHeight = Math.max(iframeDoc.documentElement.scrollHeight, iframeDoc.body.scrollHeight, 1);
    iframe.style.height = `${cssHeight}px`;
    await nextFrame();

    const mobile = isMobileWebViewOrBrowser();
    const dpr = computeImageExportDpr(cssWidth, cssHeight, {
      targetDpr: TARGET_DPR,
      maxPixels: mobile ? MOBILE_MAX_PIXELS : DESKTOP_MAX_PIXELS,
      maxDimension: mobile ? MOBILE_MAX_DIM : DESKTOP_MAX_DIM,
    });

    const capture = await snapdom(iframeDoc.body, {
      dpr,
      embedFonts: false,
      backgroundColor,
    });

    const blob = await capture.toBlob(
      format === 'jpg'
        ? { format: 'jpg', quality: JPG_QUALITY, backgroundColor }
        : { format: 'png', backgroundColor },
    );

    if (!blob || blob.size === 0) {
      throw new Error('Rendered image was empty.');
    }
    return blob;
  } finally {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  }
}
