/**
 * Single-note and bulk Word (`.docx`) export built from the same standalone
 * HTML document used by HTML, PNG/JPG, and Print/PDF export (`export/noteHtml.ts`).
 *
 * Lazy-only module: imported dynamically solely from `export/noteHtmlExport.ts`
 * so `docx` and `docx/html` stay completely off the boot path and off the base
 * export chunk. Uses only `docx`'s public API with zero patches so the
 * dependency can be updated cleanly.
 */
import {
  AlignmentType,
  Document as DocxDocument,
  Footer,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
} from 'docx';
import { htmlToContent, type HtmlImage } from 'docx/html';
import type { PageNumbersSetting } from './pageNumbers';
import { mix } from './themeCode';
import { textDirection } from './textDirection';
import { base64ToBytes } from '@notes/shared';
import { sniffImageFormat } from './imageMetadata';
import { escapeHtml } from './escapeHtml';

export const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A4 page dimensions in twips (1 mm = 56.6929 twips; 210 mm x 297 mm). */
const A4_WIDTH_TWIPS = 11_906;
const A4_HEIGHT_TWIPS = 16_838;
/** 0.75 in page margins, matching the printable HTML layout proportions. */
const PAGE_MARGIN_TWIPS = 1_080;
/** Max raster/drawing width inside A4 margins (~6.77 in at 96 dpi). */
const MAX_IMAGE_WIDTH_PX = 600;
/** Max pixel dimension for rasterized WebP/SVG fallbacks (~2.6x A4 width). */
const MAX_RASTER_DIM_PX = 1_600;
const PHOTO_JPEG_QUALITY = 0.9;
/** Timeout for decoding an in-memory data-URI image on canvas. */
const CANVAS_DECODE_TIMEOUT_MS = 4_000;

/**
 * Extra CSS passed after the note's own stylesheet in `htmlToContent`:
 * - Restore `vertical-align: sub/super` so `docx/html` emits real Word
 *   subscript/superscript (`<w:vertAlign>`); `noteHtmlCss.ts` resets them to
 *   `baseline` with `top`/`bottom` offsets for screen line-height stability.
 * - Strip interactive fold carets that have no click behavior in Word.
 */
const DOCX_STYLESHEET_OVERRIDE = `
  sub { vertical-align: sub; }
  sup { vertical-align: super; }
  .pn-callout-caret { display: none !important; }
  .content blockquote[dir="rtl"] { border-left: none; border-right: 2.5px solid rgba(30, 64, 175, 0.45); }
  html[dir="rtl"] .content .vault-fields th { border-right: none; border-left: 1px solid #d4d4d4; text-align: right; }
`;

export interface DocxExportOptions {
  title?: string;
  pageBg?: string;
  pageNumbers?: PageNumbersSetting;
}

/** Parse a CSS custom property (`--pn-col-bw: 1px`) from an inline style string. */
function readInlineVar(style: string, name: string, fallback = ''): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}\\s*:\\s*([^;]+)`).exec(style);
  return match?.[1]?.trim() || fallback;
}

/** Parse column percentages from a CSS `grid-template-columns` value. */
function parseGridColumnPercents(gridCols: string, count: number): number[] {
  if (count <= 0) return [];
  const frs = [...gridCols.matchAll(/(\d+(?:\.\d+)?)fr/g)].map((m) => Number(m[1]));
  if (frs.length === count) {
    const sum = frs.reduce((a, b) => a + b, 0);
    if (sum > 0) return frs.map((v) => Math.round((v / sum) * 1000) / 10);
  }
  const equal = Math.round((100 / count) * 10) / 10;
  return Array.from({ length: count }, () => equal);
}

/** Convert `.pn-columns` CSS grids into Word-compatible side-by-side tables. */
function convertColumnsToTables(doc: Document): void {
  const containers = Array.from(doc.querySelectorAll('.pn-columns'));
  for (const container of containers) {
    const cols = Array.from(container.children).filter((el) =>
      el.classList.contains('pn-columns-col'),
    );
    if (cols.length === 0) continue;

    const style = container.getAttribute('style') ?? '';
    const borderMode = container.getAttribute('data-border-style') ?? '';
    const bw = readInlineVar(style, '--pn-col-bw', '1px');
    const bs = readInlineVar(style, '--pn-col-bs', 'solid');
    const bc = readInlineVar(style, '--pn-col-bc', '#cccccc');
    const bg = readInlineVar(style, '--pn-col-bg', 'transparent');
    const gridCols = /grid-template-columns\s*:\s*([^;]+)/.exec(style)?.[1] ?? '';
    const widths = parseGridColumnPercents(gridCols, cols.length);
    const borderSpec = `${bw} ${bs} ${bc}`;

    const table = doc.createElement('table');
    table.className = 'pn-docx-layout';
    const tableStyles = [
      'width:100%',
      borderMode === 'boxes' ? 'border-collapse:separate;border-spacing:8px 0' : 'border-collapse:collapse',
      'margin:10px 0',
      borderMode === 'frame' ? `border:${borderSpec}` : 'border:none',
      borderMode === 'frame' && bg !== 'transparent' ? `background:${bg}` : '',
    ].filter(Boolean);
    table.setAttribute('style', tableStyles.join(';'));

    const rtl = container.closest('[dir]')?.getAttribute('dir') === 'rtl';
    const startBorder = rtl ? 'border-right' : 'border-left';
    const endBorder = rtl ? 'border-left' : 'border-right';
    const firstPad = rtl ? 'padding:2px 0 2px 10px' : 'padding:2px 10px 2px 0';
    const lastPad = rtl ? 'padding:2px 10px 2px 0' : 'padding:2px 0 2px 10px';
    const tr = doc.createElement('tr');
    cols.forEach((col, i) => {
      const td = doc.createElement('td');
      const cellStyles = [
        `width:${widths[i] ?? Math.round(100 / cols.length)}%`,
        'vertical-align:top',
      ];
      if (borderMode === 'boxes') {
        cellStyles.push(`border:${borderSpec}`, 'padding:8px 10px');
        if (bg !== 'transparent') cellStyles.push(`background:${bg}`);
      } else if (borderMode === 'frame') {
        cellStyles.push(
          'border-top:none',
          'border-bottom:none',
          `${endBorder}:none`,
          i > 0 ? `${startBorder}:${borderSpec}` : `${startBorder}:none`,
          'padding:8px 10px',
        );
        if (bg !== 'transparent') cellStyles.push(`background:${bg}`);
      } else if (borderMode === 'divider') {
        cellStyles.push(
          'border-top:none',
          'border-bottom:none',
          `${endBorder}:none`,
          i > 0 ? `${startBorder}:${borderSpec}` : `${startBorder}:none`,
          i === 0 ? firstPad : i === cols.length - 1 ? lastPad : 'padding:2px 10px',
        );
      } else {
        cellStyles.push(
          'border:none',
          i === 0 ? firstPad : i === cols.length - 1 ? lastPad : 'padding:2px 10px',
        );
      }
      td.setAttribute('style', cellStyles.join(';'));
      while (col.firstChild) td.appendChild(col.firstChild);
      tr.appendChild(td);
    });
    table.appendChild(tr);
    container.replaceWith(table);
  }
}

/** Convert `.pn-kanban-body` CSS grids into side-by-side lane tables (2x2 rows for matrices). */
function convertKanbanToTables(doc: Document): void {
  const boards = Array.from(doc.querySelectorAll('.pn-kanban-body'));
  for (const board of boards) {
    const lanes = Array.from(board.children).filter((el) =>
      el.classList.contains('pn-callout-column'),
    );
    if (lanes.length === 0) continue;

    const isMatrix = board.classList.contains('pn-matrix-body');
    const colsPerRow = isMatrix ? Math.min(2, lanes.length) : lanes.length;
    const table = doc.createElement('table');
    table.className = 'pn-docx-layout';
    table.setAttribute(
      'style',
      `width:100%;border-collapse:separate;border-spacing:6px ${isMatrix ? '6px' : '0'};border:none;margin:6px 0`,
    );

    const colWidth = Math.round((100 / colsPerRow) * 10) / 10;
    for (let start = 0; start < lanes.length; start += colsPerRow) {
      const tr = doc.createElement('tr');
      for (const lane of lanes.slice(start, start + colsPerRow)) {
        const laneStyle = lane.getAttribute('style') ?? '';
        const border = /(?:^|;)\s*border\s*:\s*([^;]+)/.exec(laneStyle)?.[1]?.trim() || '1px solid #d4d4d4';
        const borderTop = /(?:^|;)\s*border-top\s*:\s*([^;]+)/.exec(laneStyle)?.[1]?.trim();
        const background = /(?:^|;)\s*background\s*:\s*([^;]+)/.exec(laneStyle)?.[1]?.trim();

        const td = doc.createElement('td');
        const dir = lane.getAttribute('dir');
        if (dir) td.setAttribute('dir', dir);
        const cellStyles = [
          `width:${colWidth}%`,
          'vertical-align:top',
          'padding:6px 8px',
          `border:${border}`,
          borderTop ? `border-top:${borderTop}` : '',
          background ? `background:${background}` : '',
        ].filter(Boolean);
        td.setAttribute('style', cellStyles.join(';'));
        while (lane.firstChild) td.appendChild(lane.firstChild);
        tr.appendChild(td);
      }
      table.appendChild(tr);
    }
    board.replaceWith(table);
  }
}

/** Convert Contact and Tracker `<dl>` grids into clean 2-column tables. */
function convertKeyValueListsToTables(doc: Document): void {
  const lists = Array.from(doc.querySelectorAll('dl.contact-rows, dl.tracker-list'));
  for (const dl of lists) {
    const rows = Array.from(dl.querySelectorAll(':scope > .contact-row, :scope > .tracker-row'));
    if (rows.length === 0) continue;

    const table = doc.createElement('table');
    table.className = 'pn-docx-layout';
    table.setAttribute('style', 'width:100%;border-collapse:collapse;border:none;margin:4px 0 8px');

    const rtl = dl.closest('[dir]')?.getAttribute('dir') === 'rtl';
    for (const row of rows) {
      const dt = row.querySelector('dt');
      const dd = row.querySelector('dd');
      if (!dt && !dd) continue;
      const tr = doc.createElement('tr');
      const th = doc.createElement('td');
      th.setAttribute(
        'style',
        `width:28%;vertical-align:top;padding:${rtl ? '4px 0 4px 10px' : '4px 10px 4px 0'};border:none;border-bottom:1px solid #eceae6;color:#6b6660;font-weight:600`,
      );
      const dtDir = dt?.getAttribute('dir');
      if (dtDir) th.setAttribute('dir', dtDir);
      if (dt) {
        while (dt.firstChild) th.appendChild(dt.firstChild);
      }
      const td = doc.createElement('td');
      td.setAttribute(
        'style',
        'width:72%;vertical-align:top;padding:4px 0;border:none;border-bottom:1px solid #eceae6;color:#0a0a0a',
      );
      const ddDir = dd?.getAttribute('dir');
      if (ddDir) td.setAttribute('dir', ddDir);
      if (dd) {
        while (dd.firstChild) td.appendChild(dd.firstChild);
      }
      tr.appendChild(th);
      tr.appendChild(td);
      table.appendChild(tr);
    }
    dl.replaceWith(table);
  }
}

/** Detect a block's natural text direction while ignoring inline code spans. */
function blockTextDirection(el: Element): 'rtl' | 'ltr' | null {
  if (el.matches('pre.pn-copybox')) return textDirection(el.textContent ?? '');
  let text = '';
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      text += node.nodeValue ?? '';
      return;
    }
    if (node.nodeType === 1) {
      const tag = (node as Element).tagName;
      if (tag === 'CODE' || tag === 'PRE') return;
      for (const child of Array.from(node.childNodes)) walk(child);
    }
  };
  walk(el);
  return textDirection(text);
}

/**
 * Resolve `dir="auto"` and untagged text blocks to explicit `dir="rtl"` /
 * `dir="ltr"` from their own text so `docx/html` emits `<w:bidi/>` per block
 * even inside an RTL document or mixed-direction blockquote/callout.
 */
function resolveExplicitRtl(doc: Document): void {
  const targets = Array.from(
    doc.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, figcaption, summary, pre.pn-copybox, .note-folder, .contact-role'),
  );
  for (const el of targets) {
    const current = el.getAttribute('dir');
    if (current === 'rtl' || current === 'ltr') continue;
    // Keep list items aligned with a directed parent list so markers and
    // checkboxes stay in one column in Word exports too.
    if (el.tagName === 'LI' && el.closest('ul[dir="rtl"], ol[dir="rtl"], ul[dir="ltr"], ol[dir="ltr"]')) continue;
    const detected = blockTextDirection(el);
    if (detected === 'rtl') {
      el.setAttribute('dir', 'rtl');
    } else if (detected === 'ltr') {
      const ancestorDir = el.parentElement?.closest('[dir="rtl"], [dir="ltr"]')?.getAttribute('dir');
      if (ancestorDir === 'rtl') {
        el.setAttribute('dir', 'ltr');
      } else if (current === 'auto') {
        el.removeAttribute('dir');
      }
    } else if (current === 'auto') {
      el.removeAttribute('dir');
    }
  }
}

/**
 * Rewrite CSS logical inline properties to physical left/right before
 * `docx/html` parses them: docx/html maps logical properties to physical left
 * regardless of `dir="rtl"`.
 */
function resolveLogicalStylesForDocx(doc: Document): void {
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[style]'))) {
    const raw = el.getAttribute('style') ?? '';
    if (!/(?:border|padding|margin)-(?:inline|block)/i.test(raw)) continue;
    const rtl = el.closest('[dir]')?.getAttribute('dir') === 'rtl';
    const startSide = rtl ? 'right' : 'left';
    const endSide = rtl ? 'left' : 'right';
    const nextParts: string[] = [];
    for (const decl of raw.split(';')) {
      const trimmed = decl.trim();
      if (!trimmed) continue;
      const colon = trimmed.indexOf(':');
      if (colon < 0) continue;
      const prop = trimmed.slice(0, colon).trim().toLowerCase();
      const val = trimmed.slice(colon + 1).trim();
      if (prop === 'border-inline-start') nextParts.push(`border-${startSide}:${val}`);
      else if (prop === 'border-inline-end') nextParts.push(`border-${endSide}:${val}`);
      else if (prop === 'padding-inline-start') nextParts.push(`padding-${startSide}:${val}`);
      else if (prop === 'padding-inline-end') nextParts.push(`padding-${endSide}:${val}`);
      else if (prop === 'margin-inline-start') nextParts.push(`margin-${startSide}:${val}`);
      else if (prop === 'margin-inline-end') nextParts.push(`margin-${endSide}:${val}`);
      else if (prop === 'padding-inline') {
        const [a, b = a] = val.split(/\s+/);
        nextParts.push(`padding-${startSide}:${a}`, `padding-${endSide}:${b}`);
      } else if (prop === 'padding-block') {
        const [a, b = a] = val.split(/\s+/);
        nextParts.push(`padding-top:${a}`, `padding-bottom:${b}`);
      } else {
        nextParts.push(trimmed);
      }
    }
    el.setAttribute('style', nextParts.join(';'));
  }
}

/** Walk up inline styles to resolve `currentColor` on an inline `<svg>`. */
function resolveSvgColor(svg: Element): string {
  let cur: Element | null = svg;
  while (cur) {
    const style = cur.getAttribute('style') ?? '';
    const match = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style);
    if (match?.[1] && !/currentColor/i.test(match[1])) {
      return match[1].trim();
    }
    cur = cur.parentElement;
  }
  return '#4a4a4a';
}

/** Estimate display width/height in CSS pixels for an inline `<svg>`. */
function measureSvgBox(svg: Element): { width: number; height: number } {
  const viewBox = svg.getAttribute('viewBox');
  let vbW = 0;
  let vbH = 0;
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2]! > 0 && parts[3]! > 0) {
      vbW = parts[2]!;
      vbH = parts[3]!;
    }
  }
  const widthAttr = svg.getAttribute('width') ?? '';
  const heightAttr = svg.getAttribute('height') ?? '';
  const style = svg.getAttribute('style') ?? '';

  // Full-width figures (doodles, ABC notation) scale to the Word text column.
  if (/width\s*:\s*100%/i.test(style) || svg.closest('figure.doodle, .pn-abc')) {
    const w = Math.min(MAX_IMAGE_WIDTH_PX, vbW > 0 ? vbW : MAX_IMAGE_WIDTH_PX);
    const h = vbW > 0 && vbH > 0 ? Math.max(16, Math.round((w * vbH) / vbW)) : 160;
    return { width: w, height: h };
  }

  const parsePx = (raw: string): number | null => {
    const m = /^(\d+(?:\.\d+)?)(px|em|rem)?$/i.exec(raw.trim());
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val) || val <= 0) return null;
    const unit = (m[2] ?? 'px').toLowerCase();
    return Math.max(8, Math.round(unit === 'em' || unit === 'rem' ? val * 14 : val));
  };

  const w = parsePx(widthAttr) ?? (vbW > 0 ? Math.min(MAX_IMAGE_WIDTH_PX, Math.round(vbW)) : 15);
  const h = parsePx(heightAttr) ?? (vbW > 0 && vbH > 0 ? Math.max(8, Math.round((w * vbH) / vbW)) : w);
  return { width: w, height: h };
}

/** True when every pixel on the canvas is opaque, so JPEG avoids multi-MB PNG bloat. */
function isOpaqueCanvas(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  try {
    const data = ctx.getImageData(0, 0, w, h).data;
    // Sample every 16th pixel (~6% of pixels, <1 ms) to detect transparency.
    for (let i = 3; i < data.length; i += 64) {
      if (data[i]! < 250) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Decode a data-URI image (WebP/AVIF/SVG) onto an offscreen canvas and return
 * Word-compatible bytes (JPEG for opaque raster photos, PNG for SVGs and
 * transparent images).
 */
async function rasterizeDataUri(
  dataUri: string,
  targetWidth?: number,
  targetHeight?: number,
  dpr = 2,
  preferJpegIfOpaque = false,
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof createImageBitmap !== 'function'
  ) {
    return null;
  }
  // Only decode self-contained data URIs; never issue network requests.
  if (!dataUri.startsWith('data:')) return null;
  const canvas = document.createElement('canvas');
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return null;

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    let settled = false;
    const finish = (res: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => finish(null), CANVAS_DECODE_TIMEOUT_MS);
    el.onload = () => finish(el);
    el.onerror = () => finish(null);
    el.src = dataUri;
  });
  if (!img) return null;

  const cssW = Math.max(1, Math.round(targetWidth || img.naturalWidth || 16));
  const cssH = Math.max(1, Math.round(targetHeight || img.naturalHeight || 16));
  const scale = Math.min(
    dpr,
    MAX_RASTER_DIM_PX / Math.max(cssW, cssH),
  );
  const canvasW = Math.max(1, Math.round(cssW * scale));
  const canvasH = Math.max(1, Math.round(cssH * scale));

  canvas.width = canvasW;
  canvas.height = canvasH;
  ctx.drawImage(img, 0, 0, canvasW, canvasH);

  const useJpeg = preferJpegIfOpaque && isOpaqueCanvas(ctx, canvasW, canvasH);
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(
        (b) => resolve(b),
        useJpeg ? 'image/jpeg' : 'image/png',
        useJpeg ? PHOTO_JPEG_QUALITY : undefined,
      );
    } catch {
      resolve(null);
    }
  });
  if (!blob || blob.size === 0) return null;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: cssW, height: cssH };
}

/**
 * Convert WebP/AVIF data-URI images to JPEG/PNG and build real PNG fallbacks
 * for inline `<svg>` elements (doodles, ABC notation, icons) so Word, Google
 * Docs, Apple Pages, and LibreOffice all render them cleanly.
 */
async function prepareDocxAssets(doc: Document): Promise<Record<string, HtmlImage>> {
  const images: Record<string, HtmlImage> = {};
  let assetIndex = 0;

  // Word reads the bytes regardless of the label. Only pass through known
  // raster formats. A failed conversion must not fall back to the original.
  const imgs = Array.from(doc.querySelectorAll('img[src]'));
  await Promise.all(
    imgs.map(async (img) => {
      const src = (img.getAttribute('src') ?? '').trim().replace(/^data:/i, 'data:');
      if (!src.startsWith('data:')) return;
      const comma = src.indexOf(',');
      if (comma >= 0 && /;base64$/i.test(src.slice(0, comma))) {
        try {
          const bytes = base64ToBytes(src.slice(comma + 1));
          if (['png', 'jpeg', 'gif', 'bmp'].includes(sniffImageFormat(bytes))) {
            const key = 'pn-docx-img://' + ++assetIndex;
            images[key] = bytes;
            img.setAttribute('src', key);
            return;
          }
        } catch {
          // The browser may still decode an escaped data URI.
        }
      }
      const isSvgData = /^data:image\/svg\+xml/i.test(src);
      const raster = await rasterizeDataUri(src, undefined, undefined, isSvgData ? 2 : 1, !isSvgData).catch(() => null);
      if (!raster) {
        img.remove();
        return;
      }
      const key = `pn-docx-img://${++assetIndex}`;
      images[key] = raster.bytes;
      img.setAttribute('src', key);
      if (!img.getAttribute('width')) {
        img.setAttribute('width', String(Math.min(MAX_IMAGE_WIDTH_PX, raster.width)));
      }
    }),
  );

  // 2. Replace inline <svg> (icons, doodles, ABC notation) with deduplicated vector+PNG pairs.
  const svgs = Array.from(doc.querySelectorAll('svg')).filter((svg) => Boolean(svg.parentNode));
  const encoder = new TextEncoder();
  const serializer = typeof XMLSerializer !== 'undefined' ? new XMLSerializer() : null;
  const svgCache = new Map<string, Promise<string | null>>();

  await Promise.all(
    svgs.map(async (svg) => {
      const color = resolveSvgColor(svg);
      const { width, height } = measureSvgBox(svg);
      const clone = svg.cloneNode(true) as Element;
      if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(width));
      clone.setAttribute('height', String(height));
      let svgMarkup = serializer ? serializer.serializeToString(clone) : clone.outerHTML;
      svgMarkup = svgMarkup.replace(/currentColor/gi, () => escapeHtml(color).replaceAll("'", '&apos;'));

      let pending = svgCache.get(svgMarkup);
      if (!pending) {
        pending = (async () => {
          const svgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
          const raster = await rasterizeDataUri(svgDataUri, width, height, 2, false);
          if (!raster) return null;
          const key = `pn-docx-svg://${++assetIndex}`;
          images[key] = { data: encoder.encode(svgMarkup), fallback: raster.bytes };
          return key;
        })();
        svgCache.set(svgMarkup, pending);
      }

      const key = await pending;
      if (!key) {
        // Headless DOM without rasterizer: keep inline <svg> with resolved currentColor.
        if (/currentColor/i.test(svg.getAttribute('fill') ?? '')) svg.setAttribute('fill', color);
        if (/currentColor/i.test(svg.getAttribute('stroke') ?? '')) svg.setAttribute('stroke', color);
        return;
      }

      const replacement = doc.createElement('img');
      replacement.setAttribute('src', key);
      replacement.setAttribute('width', String(width));
      replacement.setAttribute('height', String(height));
      replacement.setAttribute('alt', svg.getAttribute('aria-label') ?? '');
      svg.replaceWith(replacement);
    }),
  );

  return images;
}

/** Apply pure structural normalization in-place on a parsed HTML document. */
function normalizeDomForDocx(doc: Document): void {
  for (const caret of Array.from(doc.querySelectorAll('.pn-callout-caret'))) {
    caret.remove();
  }
  // Word needs concrete run colors. Match inline-badge.css on white paper.
  for (const badge of doc.querySelectorAll<HTMLElement>('.pn-badge')) {
    const hex = normalizeHexColor(badge.style.getPropertyValue('--badge-color'));
    if (!hex) continue;
    badge.style.color = mix('#404040', '#' + hex, 0.45);
    badge.style.backgroundColor = mix('#ffffff', '#' + hex, 0.15);
  }
  convertColumnsToTables(doc);
  convertKanbanToTables(doc);
  convertKeyValueListsToTables(doc);
  resolveExplicitRtl(doc);
  resolveLogicalStylesForDocx(doc);
}

/**
 * Pure structural normalization of a `buildNoteHtmlDocument()` string for
 * `docx/html` conversion: strips interactive fold carets, converts CSS grids
 * (columns, Kanban, contacts, trackers) into Word layout tables, and makes RTL
 * block directions explicit.
 */
export function prepareHtmlForDocx(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  normalizeDomForDocx(doc);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function normalizeHexColor(hex?: string): string | undefined {
  if (!hex) return undefined;
  const trimmed = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    return trimmed
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
  }
  return undefined;
}

function buildPageNumberFooter(setting?: PageNumbersSetting): Footer | undefined {
  if (!setting || !setting.print || setting.placement === 'off') return undefined;
  const alignment =
    setting.placement === 'left'
      ? AlignmentType.LEFT
      : setting.placement === 'right'
        ? AlignmentType.RIGHT
        : AlignmentType.CENTER;
  const runStyle = { color: '6B6660', size: 18 };
  const children: TextRun[] =
    setting.format === 'of'
      ? [
          new TextRun({ ...runStyle, children: [PageNumber.CURRENT] }),
          new TextRun({ ...runStyle, text: ' / ' }),
          new TextRun({ ...runStyle, children: [PageNumber.TOTAL_PAGES] }),
        ]
      : [new TextRun({ ...runStyle, children: [PageNumber.CURRENT] })];
  return new Footer({
    children: [new Paragraph({ alignment, children })],
  });
}

async function buildDocxDocument(html: string, options: DocxExportOptions = {}): Promise<DocxDocument> {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  normalizeDomForDocx(parsed);
  const images = await prepareDocxAssets(parsed);
  const finalHtml = `<!doctype html>\n${parsed.documentElement.outerHTML}`;

  const content = htmlToContent(finalHtml, {
    stylesheet: DOCX_STYLESHEET_OVERRIDE,
    images,
    maxImageWidth: MAX_IMAGE_WIDTH_PX,
  });

  const bgHex = normalizeHexColor(options.pageBg);
  const isTinted = bgHex && bgHex !== 'FFFFFF';
  const footer = buildPageNumberFooter(options.pageNumbers);

  return new DocxDocument({
    title: options.title?.trim() || 'Untitled',
    creator: 'PrivacyNotes',
    ...(isTinted ? { background: { color: bgHex } } : {}),
    sections: [
      {
        properties: {
          page: {
            size: {
              width: A4_WIDTH_TWIPS,
              height: A4_HEIGHT_TWIPS,
            },
            margin: {
              top: PAGE_MARGIN_TWIPS,
              right: PAGE_MARGIN_TWIPS,
              bottom: PAGE_MARGIN_TWIPS,
              left: PAGE_MARGIN_TWIPS,
            },
          },
        },
        ...(footer ? { footers: { default: footer } } : {}),
        children: [...content],
      },
    ],
  });
}

/** Render a standalone note HTML document into a `.docx` Blob. */
export async function renderHtmlToDocxBlob(
  html: string,
  options: DocxExportOptions = {},
): Promise<Blob> {
  const doc = await buildDocxDocument(html, options);
  const buffer = await Packer.toArrayBuffer(doc);
  return new Blob([buffer], { type: DOCX_MIME });
}

/** Render a standalone note HTML document into raw `.docx` bytes (for zip archives). */
export async function renderHtmlToDocxBytes(
  html: string,
  options: DocxExportOptions = {},
): Promise<Uint8Array> {
  const doc = await buildDocxDocument(html, options);
  const buffer = await Packer.toArrayBuffer(doc);
  return new Uint8Array(buffer);
}
