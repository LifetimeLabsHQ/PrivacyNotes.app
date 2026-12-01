/**
 * Fallback sheet paginator for browsers that do not implement CSS Paged
 * Media `@page` margin boxes (`@bottom-center`, etc.) - currently Firefox
 * (Gecko, Mozilla Bug 286443), Safari (WebKit, Bug 85062), Linux WebKitGTK,
 * and Chromium < 131.
 *
 * Chrome 131+, Edge, Brave, Arc, and Windows WebView2 support `@page` margin
 * boxes natively (`supportsPageMarginBoxes() === true`) and macOS/iOS native
 * apps draw page numbers in AppKit/UIKit (`print.rs`), so this module never
 * touches those paths.
 */

import { formatPageNumber, type PageNumbersSetting } from './pageNumbers';

type PrintPaperSize = 'a4' | 'letter';

type PaperSpec = {
  sizeCss: string;
  widthMm: number;
  heightMm: number;
  bodyWidthMm: number;
  bodyHeightMm: number;
  fallbackBodyHeightPx: number;
  maxImageHeightMm: number;
};

const PAPER_SPECS: Record<PrintPaperSize, PaperSpec> = {
  // A4 (210 x 297mm): 295mm leaves a 2mm buffer so floating-point rounding in
  // Safari or Firefox never spills a trailing blank sheet. 18mm top / 20mm
  // sides & bottom match Chrome's @page margins in pageNumbers.ts.
  a4: {
    sizeCss: 'A4',
    widthMm: 210,
    heightMm: 295,
    bodyWidthMm: 170,
    bodyHeightMm: 257,
    fallbackBodyHeightPx: 971, // 257mm at 96dpi, for non-layout test environments
    maxImageHeightMm: 245,
  },
  // US Letter (215.9 x 279.4mm): 277mm leaves a 2.4mm buffer with the same
  // 18mm top / 20mm sides & bottom margins.
  letter: {
    sizeCss: 'letter',
    widthMm: 215.9,
    heightMm: 277,
    bodyWidthMm: 175.9,
    bodyHeightMm: 239,
    fallbackBodyHeightPx: 903, // 239mm at 96dpi, for non-layout test environments
    maxImageHeightMm: 227,
  },
};

const MIN_HEADING_TAIL_PX = 52; // keep headings with at least ~3 lines of following text
const MAX_UNBROKEN_TOKEN_CHARS = 36;
const LONG_TOKEN_CHUNK_CHARS = 12;

// Regions whose OS default paper size is US Letter rather than ISO A4.
const LETTER_REGIONS = new Set([
  'US', 'CA', 'MX', 'PH', 'PR', 'BZ', 'CR', 'DO', 'GT', 'HN', 'NI', 'PA', 'SV', 'CO', 'VE', 'CL',
]);

// IANA time zones in Letter-paper countries. Checking timeZone first avoids
// misclassifying A4 users (Brazil, Europe, Asia, etc.) whose browser UI is en-US.
const LETTER_TIMEZONES = new Set([
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Phoenix', 'America/Anchorage', 'America/Detroit', 'America/Boise',
  'America/Juneau', 'America/Sitka', 'America/Metlakatla', 'America/Yakutat',
  'America/Nome', 'America/Adak', 'Pacific/Honolulu',
  'America/Toronto', 'America/Vancouver', 'America/Edmonton', 'America/Winnipeg',
  'America/Halifax', 'America/St_Johns', 'America/Regina', 'America/Moncton',
  'America/Glace_Bay', 'America/Goose_Bay', 'America/Blanc-Sablon', 'America/Atikokan',
  'America/Creston', 'America/Dawson', 'America/Dawson_Creek', 'America/Fort_Nelson',
  'America/Inuvik', 'America/Iqaluit', 'America/Nipigon', 'America/Pangnirtung',
  'America/Rainy_River', 'America/Rankin_Inlet', 'America/Resolute',
  'America/Swift_Current', 'America/Thunder_Bay', 'America/Whitehorse',
  'America/Yellowknife', 'America/Cambridge_Bay', 'America/Coral_Harbour',
  'America/Mexico_City', 'America/Cancun', 'America/Merida', 'America/Monterrey',
  'America/Matamoros', 'America/Mazatlan', 'America/Chihuahua', 'America/Ojinaga',
  'America/Hermosillo', 'America/Tijuana', 'America/Bahia_Banderas', 'America/Ciudad_Juarez',
  'America/Puerto_Rico', 'Asia/Manila', 'America/Costa_Rica', 'America/Guatemala',
  'America/Panama', 'America/Santo_Domingo', 'America/El_Salvador',
  'America/Tegucigalpa', 'America/Managua', 'America/Belize',
  'America/Bogota', 'America/Caracas', 'America/Santiago',
]);

function detectPrintPaperSize(): PrintPaperSize {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    const tz = resolved.timeZone;
    if (tz && tz !== 'UTC' && tz !== 'Etc/UTC' && tz !== 'Etc/GMT') {
      if (
        LETTER_TIMEZONES.has(tz) ||
        tz.startsWith('US/') ||
        tz.startsWith('Canada/') ||
        tz.startsWith('Mexico/') ||
        tz.startsWith('America/Indiana/') ||
        tz.startsWith('America/Kentucky/') ||
        tz.startsWith('America/North_Dakota/')
      ) {
        return 'letter';
      }
      if (tz.includes('/')) return 'a4';
    }
    const locale = resolved.locale || '';
    const region = locale.split(/[-_]/)[1]?.toUpperCase();
    if (region && LETTER_REGIONS.has(region)) return 'letter';
  } catch {
    // Fall back to A4 when Intl is unavailable.
  }
  return 'a4';
}

/**
 * Feature-detect CSS `@page` margin-box support via CSSOM (zero UA sniffing).
 * Engines that do not implement `@page` margin boxes strip `@bottom-center`
 * at CSS parse time, leaving `pageRule.cssRules.length === 0`.
 */
export function supportsPageMarginBoxes(): boolean {
  try {
    if (typeof CSSStyleSheet === 'undefined') return false;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('@page { @bottom-center { content: "x"; } }');
    const rule = sheet.cssRules[0] as CSSGroupingRule | undefined;
    return Boolean(rule && 'cssRules' in rule && rule.cssRules.length > 0);
  } catch {
    return false;
  }
}

/**
 * Split syntax-highlighted `<code>` HTML into standalone per-line HTML strings,
 * closing any open `<span>` tags at line end and re-opening them on the next
 * line so a `<pre>` split across printed sheets stays valid HTML.
 */
function splitHighlightedLines(codeHtml: string): string[] {
  const rawLines = codeHtml.split('\n');
  const openTags: string[] = [];
  const out: string[] = [];
  const tagRe = /<(\/?)span\b[^>]*>/gi;
  for (const line of rawLines) {
    const prefix = openTags.join('');
    let m: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(line)) !== null) {
      if (m[1] === '/') {
        openTags.pop();
      } else {
        openTags.push(m[0]);
      }
    }
    const suffix = '</span>'.repeat(openTags.length);
    out.push(prefix + line + suffix);
  }
  return out;
}

function measureMmPx(doc: Document, mm: number, fallbackPx: number): number {
  const probe = doc.createElement('div');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.height = `${mm}mm`;
  probe.style.width = '1px';
  doc.body.appendChild(probe);
  // Prefer `offsetHeight` over `getBoundingClientRect().height`: in WebKit/Safari
  // when pageZoom != 1, `getBoundingClientRect()` inside an off-screen iframe is
  // scaled by 1/pageZoom while `scrollHeight` and `offsetHeight` stay in matching
  // layout pixels.
  const h = probe.offsetHeight || probe.getBoundingClientRect().height;
  probe.remove();
  return h > 0 ? h : fallbackPx;
}

function cloneShallow(doc: Document, el: Element): HTMLElement {
  return doc.importNode(el.cloneNode(false), false) as HTMLElement;
}

function isHeading(el: Element): boolean {
  return /^H[1-6]$/.test(el.tagName);
}

function isKeepWithNext(el: Element): boolean {
  if (isHeading(el)) return true;
  if (el.classList.contains('vault-notes') && el.children.length === 1 && el.firstElementChild?.tagName === 'STRONG') {
    return true;
  }
  return false;
}

function isBlankBlock(el: Element): boolean {
  if (el.tagName !== 'P') return false;
  if (el.querySelector('img, svg, math, input, iframe')) return false;
  return !/\S/.test((el.textContent ?? '').replace(/\u00a0/g, ' '));
}

// Inline DOM tree splitter used to split both Compact/Tight `<br>`-joined
// paragraphs (`joinParagraphLinesHtml`) and long single prose paragraphs at
// word/character boundaries while preserving nested links, marks, and styles.
type InlineUnit =
  | { kind: 'text'; text: string; chain: Element[] }
  | { kind: 'br'; chain: Element[] }
  | { kind: 'node'; node: Node; chain: Element[] };

const ATOMIC_INLINE_TAGS = new Set(['IMG', 'SVG', 'MATH', 'INPUT', 'BUTTON', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME']);

function isAtomicInlineElement(el: Element): boolean {
  if (ATOMIC_INLINE_TAGS.has(el.tagName)) return true;
  if (
    el.classList.contains('katex') ||
    el.classList.contains('pn-inline-icon') ||
    el.classList.contains('pn-task-reminder') ||
    el.classList.contains('pn-attachment-chip') ||
    el.classList.contains('pn-map-link') ||
    el.classList.contains('pn-spoiler') ||
    el.classList.contains('footnote-ref')
  ) {
    return true;
  }
  return false;
}

function tokenizeText(text: string): string[] {
  const raw = text.match(/\S+\s*|\s+/g);
  if (!raw) return [];
  const out: string[] = [];
  for (const tok of raw) {
    if (tok.length <= MAX_UNBROKEN_TOKEN_CHARS || !/\S/.test(tok)) {
      out.push(tok);
      continue;
    }
    // Split long unbroken runs (CJK prose without spaces, long URLs) into
    // bounded slices using Array.from so surrogate pairs stay intact.
    const chars = Array.from(tok);
    for (let i = 0; i < chars.length; i += LONG_TOKEN_CHUNK_CHARS) {
      out.push(chars.slice(i, i + LONG_TOKEN_CHUNK_CHARS).join(''));
    }
  }
  return out;
}

function flattenInlineUnits(root: Element): InlineUnit[] {
  const units: InlineUnit[] = [];
  const walk = (parent: Node, chain: Element[]) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === 3) {
        const text = child.textContent ?? '';
        if (!text) continue;
        for (const tok of tokenizeText(text)) {
          units.push({ kind: 'text', text: tok, chain });
        }
      } else if (child.nodeType === 1) {
        const el = child as Element;
        if (el.tagName === 'BR') {
          units.push({ kind: 'br', chain });
        } else if (isAtomicInlineElement(el)) {
          units.push({ kind: 'node', node: el, chain });
        } else if (el.childNodes.length === 0) {
          units.push({ kind: 'node', node: el, chain });
        } else {
          walk(el, [...chain, el]);
        }
      }
    }
  };
  walk(root, []);
  return units;
}

function buildInlineFragment(doc: Document, units: readonly InlineUnit[]): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const stack: Array<{ orig: Element; clone: HTMLElement }> = [];
  for (const unit of units) {
    let common = 0;
    while (common < stack.length && common < unit.chain.length && stack[common]!.orig === unit.chain[common]) {
      common++;
    }
    stack.length = common;
    let target: Node = common > 0 ? stack[common - 1]!.clone : frag;
    for (let i = common; i < unit.chain.length; i++) {
      const orig = unit.chain[i]!;
      const clone = cloneShallow(doc, orig);
      target.appendChild(clone);
      stack.push({ orig, clone });
      target = clone;
    }
    if (unit.kind === 'text') {
      const last = target.lastChild;
      if (last && last.nodeType === 3) {
        last.textContent = (last.textContent ?? '') + unit.text;
      } else {
        target.appendChild(doc.createTextNode(unit.text));
      }
    } else if (unit.kind === 'br') {
      target.appendChild(doc.createElement('br'));
    } else {
      target.appendChild(doc.importNode(unit.node.cloneNode(true), true));
    }
  }
  return frag;
}

function isBlankUnit(u: InlineUnit): boolean {
  return u.kind === 'br' || (u.kind === 'text' && !/\S/.test(u.text.replace(/\u00a0/g, ' ')));
}

function trimHeadUnits(raw: readonly InlineUnit[]): InlineUnit[] {
  let end = raw.length;
  while (end > 0 && isBlankUnit(raw[end - 1]!)) end--;
  const out = raw.slice(0, end);
  if (out.length > 0) {
    const last = out[out.length - 1]!;
    if (last.kind === 'text') {
      const trimmed = last.text.replace(/[ \t]+$/, '');
      if (trimmed !== last.text) {
        out[out.length - 1] = { ...last, text: trimmed };
      }
    }
  }
  return out;
}

function trimTailUnits(raw: readonly InlineUnit[]): InlineUnit[] {
  let start = 0;
  while (start < raw.length && isBlankUnit(raw[start]!)) start++;
  const out = raw.slice(start);
  if (out.length > 0) {
    const first = out[0]!;
    if (first.kind === 'text') {
      const trimmed = first.text.replace(/^[ \t]+/, '');
      if (trimmed !== first.text) {
        out[0] = { ...first, text: trimmed };
      }
    }
  }
  return out;
}

function isUnbreakableBoundary(units: readonly InlineUnit[], idx: number): boolean {
  if (idx <= 0 || idx >= units.length) return false;
  const prev = units[idx - 1]!;
  const cur = units[idx]!;
  // Keep a favicon icon attached to its following link label.
  if (prev.kind === 'node' && prev.node.nodeType === 1 && (prev.node as Element).classList.contains('pn-favicon')) {
    return true;
  }
  // Keep superscript footnote / citation markers attached to the word/period before them.
  if (cur.chain.some((e) => e.tagName === 'SUP')) return true;
  if (cur.kind === 'node' && cur.node.nodeType === 1 && (cur.node as Element).tagName === 'SUP') return true;
  return false;
}

/**
 * Reflow a standalone print `iframeDoc` into fixed `.pn-print-sheet` boxes
 * sized for the user's paper (A4 or US Letter), each carrying a real
 * `.pn-print-footer` page number (`1 / N` or `N`).
 * Called by `printNote()` only when page numbers are enabled AND the engine
 * lacks CSS `@page` margin-box support.
 */
export function paginateDocumentForPrint(
  doc: Document,
  setting: PageNumbersSetting,
  paperSize: PrintPaperSize = detectPrintPaperSize(),
): number {
  if (setting.placement === 'off' || !setting.print) return 0;
  const origPage = doc.querySelector('.page');
  const origArticle = origPage?.querySelector('article.content');
  if (!origPage || !origArticle) return 0;

  // Open folded callouts before measuring so they measure and print expanded
  // on engines without CSS `::details-content` support.
  for (const d of origPage.querySelectorAll('details.pn-callout')) {
    d.setAttribute('open', '');
  }

  const paper = PAPER_SPECS[paperSize];
  const align = setting.placement === 'left' ? 'left' : setting.placement === 'right' ? 'right' : 'center';
  const rawBg =
    doc.documentElement.getAttribute('data-page-bg')?.trim() ||
    doc.defaultView?.getComputedStyle(doc.documentElement).getPropertyValue('--pn-page-bg').trim() ||
    '';
  const pageBg = /^#[0-9a-fA-F]{6}$/.test(rawBg) ? rawBg : '#ffffff';
  const style = doc.createElement('style');
  style.setAttribute('data-pn-print-fallback', '');
  style.textContent = `
    @page {
      size: ${paper.sizeCss};
      margin: 0;
      background: ${pageBg};
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: ${pageBg} !important;
      color: #4a4a4a !important;
      font-size: 10pt !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }${pageBg !== '#ffffff' ? `
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      background: ${pageBg};
      z-index: -1;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }` : ''}
    /* Keep exact physical sheet and body widths in both screen measurement and
       @media print: prevents Safari from collapsing width: 100% inside a newly
       written off-screen iframe, prevents WebKit's ~1.067x viewport stretch
       when width: 100% prints onto A4/Letter, and guarantees line wrapping
       during measurement matches the printed page 1:1. */
    .pn-print-sheet {
      position: relative;
      width: ${paper.widthMm}mm;
      height: ${paper.heightMm}mm;
      padding: 18mm 20mm 20mm 20mm;
      margin: 0 auto;
      box-sizing: border-box;
      background: ${pageBg};
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }
    .pn-print-sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .pn-print-sheet--oversized {
      height: auto;
      min-height: ${paper.heightMm}mm;
      overflow: visible;
    }
    .pn-sheet-body {
      width: ${paper.bodyWidthMm}mm;
      margin: 0;
      padding: 0;
    }
    .pn-sheet-body img {
      max-height: ${paper.maxImageHeightMm}mm;
      width: auto;
      height: auto;
    }
    .pn-sheet-body .content {
      padding-inline: 1px;
    }
    .pn-sheet-body .content pre:not(.pn-copybox) {
      white-space: pre-wrap;
      overflow-wrap: break-word;
      overflow-x: visible;
    }
    .pn-sheet-body .content pre:not(.pn-copybox) code {
      white-space: pre-wrap;
      overflow-wrap: break-word;
    }
    .pn-print-footer {
      position: absolute;
      left: 20mm;
      right: 20mm;
      bottom: 9mm;
      text-align: ${align};
      font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 9pt;
      line-height: 1;
      color: #6a6a6a;
      font-variant-numeric: tabular-nums;
    }
  `;
  doc.head.appendChild(style);

  const maxBodyPx = measureMmPx(doc, paper.bodyHeightMm, paper.fallbackBodyHeightPx);
  const header = origPage.querySelector('header.note-head');
  const trackers = origPage.querySelector('section.trackers');
  const queue: Element[] = Array.from(origArticle.children);
  origPage.remove();

  const sheets: HTMLElement[] = [];
  let currentSheet!: HTMLElement;
  let currentBody!: HTMLElement;
  let currentArticle!: HTMLElement;

  const openSheet = (first: boolean) => {
    const sheet = doc.createElement('section');
    sheet.className = 'pn-print-sheet';
    const body = doc.createElement('div');
    body.className = 'pn-sheet-body';
    if (first) {
      if (header) body.appendChild(header);
      if (trackers) body.appendChild(trackers);
    }
    const article = doc.createElement('article');
    article.className = 'content';
    body.appendChild(article);
    sheet.appendChild(body);
    doc.body.appendChild(sheet);
    sheets.push(sheet);
    currentSheet = sheet;
    currentBody = body;
    currentArticle = article;
  };

  const fits = () => currentBody.scrollHeight <= maxBodyPx + 0.5;
  const sheetHasContent = () =>
    currentArticle.children.length > 0 || currentBody.children.length > 1;

  /**
   * Open the next sheet, pulling any trailing orphan heading(s) off the bottom
   * of the current sheet so a heading is never stranded alone before a block
   * that moved to the following page.
   */
  const openNextSheet = () => {
    const carried: Element[] = [];
    while (
      currentArticle.lastElementChild &&
      isKeepWithNext(currentArticle.lastElementChild) &&
      (currentArticle.children.length > 1 || currentBody.children.length > 1)
    ) {
      carried.unshift(currentArticle.lastElementChild);
      currentArticle.lastElementChild.remove();
    }
    openSheet(false);
    for (const heading of carried) {
      currentArticle.appendChild(heading);
    }
  };

  /**
   * Split a `<p>` across the current sheet and the next one. Handles both
   * `<br>`-joined paragraphs (Compact/Tight line spacing) and long single
   * prose paragraphs with inline formatting, while respecting 2-line orphan
   * and widow thresholds when the sheet already holds earlier content.
   */
  const splitParagraphInto = (
    p: HTMLElement,
    target: HTMLElement,
    mustProgress: boolean,
  ): HTMLElement | null | false => {
    const units = flattenInlineUnits(p);
    if (units.length < 2) return false;

    const hasExisting = sheetHasContent() && !mustProgress;
    const headP = cloneShallow(doc, p);
    target.appendChild(headP);

    let preserveRtl = false;
    if (!p.hasAttribute('dir') && doc.defaultView) {
      try {
        preserveRtl = doc.defaultView.getComputedStyle(p).direction === 'rtl';
      } catch {
        preserveRtl = false;
      }
    }

    const setUnits = (el: HTMLElement, slice: readonly InlineUnit[]) => {
      el.replaceChildren(buildInlineFragment(doc, slice));
    };

    // Binary search for the largest prefix of inline units that fits cleanly.
    let lo = 0;
    let hi = units.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      setUnits(headP, units.slice(0, mid));
      if (fits()) lo = mid;
      else hi = mid - 1;
    }

    if (lo <= 0) {
      headP.remove();
      return false;
    }

    // Step back off unbreakable boundaries (citation <sup>, link favicon).
    let splitIdx = lo;
    while (splitIdx > 1 && isUnbreakableBoundary(units, splitIdx)) {
      splitIdx--;
    }

    // Locate the `<br>`-delimited paragraph segment containing `splitIdx`.
    let segStart = splitIdx;
    while (segStart > 0 && units[segStart - 1]!.kind !== 'br') segStart--;
    let segEnd = splitIdx;
    while (segEnd < units.length && units[segEnd]!.kind !== 'br') segEnd++;

    const splitMidSegment = segStart < splitIdx && splitIdx < segEnd;

    // Enforce 2-line orphan / widow protection in real layout engines when
    // splitting mid-paragraph (without blocking progress on an empty sheet).
    if (splitMidSegment && doc.defaultView) {
      let linePx = 0;
      try {
        linePx = parseFloat(doc.defaultView.getComputedStyle(headP).lineHeight) || 0;
      } catch {
        linePx = 0;
      }
      if (linePx > 0 && headP.offsetHeight > 0) {
        const measureSegment = (slice: readonly InlineUnit[]): number => {
          const trimmed = trimHeadUnits(trimTailUnits(slice));
          if (trimmed.length === 0) return 0;
          const probe = cloneShallow(doc, p);
          probe.style.position = 'absolute';
          probe.style.visibility = 'hidden';
          probe.style.width = `${headP.offsetWidth || 640}px`;
          probe.style.margin = '0';
          setUnits(probe, trimmed);
          target.appendChild(probe);
          const h = probe.offsetHeight;
          probe.remove();
          return h;
        };

        const headSegH = measureSegment(units.slice(segStart, splitIdx));
        const tailSegH = measureSegment(units.slice(splitIdx, segEnd));
        const minTwoLines = linePx * 1.75;

        if (headSegH < minTwoLines) {
          // Fewer than 2 lines of this paragraph fit on the current page.
          if (segStart > 0) {
            splitIdx = segStart;
          } else if (hasExisting) {
            headP.remove();
            return false;
          }
        } else if (tailSegH > 0 && tailSegH < minTwoLines) {
          // Only 1 widow line would carry onto the next page.
          if (headSegH >= linePx * 2.75) {
            // Pull one line down so both sides keep at least 2 lines.
            const targetH = headSegH - linePx * 0.75;
            let sLo = segStart + 1;
            let sHi = splitIdx - 1;
            while (sLo < sHi) {
              const sMid = Math.ceil((sLo + sHi) / 2);
              if (measureSegment(units.slice(segStart, sMid)) <= targetH) sLo = sMid;
              else sHi = sMid - 1;
            }
            if (measureSegment(units.slice(segStart, sLo)) >= minTwoLines) {
              splitIdx = sLo;
              while (splitIdx > segStart + 1 && isUnbreakableBoundary(units, splitIdx)) splitIdx--;
            } else if (segStart > 0) {
              splitIdx = segStart;
            } else if (hasExisting) {
              headP.remove();
              return false;
            }
          } else if (segStart > 0) {
            splitIdx = segStart;
          } else if (hasExisting) {
            headP.remove();
            return false;
          }
        }
      }
    }

    const headUnits = trimHeadUnits(units.slice(0, splitIdx));
    const tailUnits = trimTailUnits(units.slice(splitIdx));

    if (headUnits.length === 0) {
      headP.remove();
      return false;
    }

    setUnits(headP, headUnits);
    if (!fits()) {
      headP.remove();
      return false;
    }

    if (tailUnits.length === 0) {
      return null;
    }

    const restP = cloneShallow(doc, p);
    const endedOnBr = splitIdx === segStart || splitIdx === segEnd;
    if (preserveRtl && !endedOnBr) {
      restP.setAttribute('dir', 'rtl');
    }
    setUnits(restP, tailUnits);
    return restP;
  };

  const trySplitParagraph = (p: HTMLElement): boolean => {
    const res = splitParagraphInto(p, currentArticle, !sheetHasContent());
    if (res === false) return false;
    if (res) {
      queue.unshift(res);
      openNextSheet();
    }
    return true;
  };

  const trySplitTable = (table: HTMLTableElement): boolean => {
    const tbody = table.tBodies[0];
    const rows = tbody ? Array.from(tbody.rows) : [];
    if (!tbody || rows.length < 2) return false;

    const makeTableShell = () => {
      const shell = cloneShallow(doc, table) as HTMLTableElement;
      const colgroup = table.querySelector(':scope > colgroup');
      if (colgroup) shell.appendChild(colgroup.cloneNode(true));
      if (table.tHead) shell.appendChild(table.tHead.cloneNode(true));
      const nextBody = doc.createElement('tbody');
      shell.appendChild(nextBody);
      return { shell, nextBody };
    };

    const { shell, nextBody } = makeTableShell();
    currentArticle.appendChild(shell);
    let placed = 0;
    for (const row of rows) {
      nextBody.appendChild(row);
      if (!fits()) {
        row.remove();
        break;
      }
      placed++;
    }
    if (placed === 0) {
      shell.remove();
      for (const row of rows) tbody.appendChild(row);
      return false;
    }
    const remaining = rows.slice(placed);
    if (remaining.length > 0) {
      const { shell: restTable, nextBody: restBody } = makeTableShell();
      for (const row of remaining) restBody.appendChild(row);
      queue.unshift(restTable);
      openNextSheet();
    }
    return true;
  };

  const trySplitList = (list: HTMLElement, target: HTMLElement = currentArticle): HTMLElement | null | false => {
    const items = Array.from(list.children).filter((c) => c.tagName === 'LI');
    if (items.length === 0) return false;

    const startAttr = list.tagName === 'OL' ? Number(list.getAttribute('start') ?? '1') : 1;
    const baseStart = Number.isFinite(startAttr) ? startAttr : 1;

    const headList = cloneShallow(doc, list);
    target.appendChild(headList);
    let placed = 0;
    for (const item of items) {
      headList.appendChild(item);
      if (!fits()) {
        item.remove();
        break;
      }
      placed++;
    }

    // If an item with a large nested sub-list did not fit on an otherwise empty
    // sheet (or after earlier siblings), split its trailing nested list cleanly.
    let splitNestedRemainder: HTMLElement | null = null;
    if (placed < items.length) {
      const blockingItem = items[placed]!;
      const nestedList = Array.from(blockingItem.children).find(
        (c) => (c.tagName === 'UL' || c.tagName === 'OL') && c.children.length >= 2,
      ) as HTMLElement | undefined;
      if (nestedList && (placed > 0 || !sheetHasContent() || items.length === 1)) {
        const subItems = Array.from(nestedList.children).filter((c) => c.tagName === 'LI');
        const subStart = nestedList.tagName === 'OL' ? Number(nestedList.getAttribute('start') ?? '1') : 1;
        const subBase = Number.isFinite(subStart) ? subStart : 1;

        const headLi = cloneShallow(doc, blockingItem);
        for (const child of Array.from(blockingItem.childNodes)) {
          if (child === nestedList) break;
          headLi.appendChild(child.cloneNode(true));
        }
        const headSub = cloneShallow(doc, nestedList);
        headLi.appendChild(headSub);
        headList.appendChild(headLi);

        let subPlaced = 0;
        for (const si of subItems) {
          headSub.appendChild(si);
          if (!fits()) {
            si.remove();
            break;
          }
          subPlaced++;
        }
        if (subPlaced > 0 && subPlaced < subItems.length) {
          const contLi = cloneShallow(doc, blockingItem);
          contLi.style.listStyleType = 'none';
          const restSub = cloneShallow(doc, nestedList);
          if (restSub.tagName === 'OL') restSub.setAttribute('start', String(subBase + subPlaced));
          for (const si of subItems.slice(subPlaced)) restSub.appendChild(si);
          contLi.appendChild(restSub);
          // Carry any siblings that came after the nested list inside blockingItem.
          let pastNested = false;
          for (const child of Array.from(blockingItem.childNodes)) {
            if (child === nestedList) {
              pastNested = true;
              continue;
            }
            if (pastNested) contLi.appendChild(child);
          }
          splitNestedRemainder = contLi;
          placed++;
        } else {
          headLi.remove();
          for (const si of subItems) nestedList.appendChild(si);
        }
      }
    }

    if (placed === 0) {
      headList.remove();
      for (const item of items) list.appendChild(item);
      return false;
    }

    const remaining = items.slice(placed);
    if (splitNestedRemainder || remaining.length > 0) {
      const restList = cloneShallow(doc, list);
      if (restList.tagName === 'OL') {
        restList.setAttribute('start', String(baseStart + placed));
      }
      if (splitNestedRemainder) restList.appendChild(splitNestedRemainder);
      for (const item of remaining) restList.appendChild(item);
      return restList;
    }
    return null;
  };

  const trySplitPre = (pre: HTMLElement): boolean => {
    const code = pre.querySelector(':scope > code');
    if (!code) return false;
    const lines = splitHighlightedLines(code.innerHTML);
    const minLines = sheetHasContent() ? 4 : 2;
    const minHead = sheetHasContent() ? 3 : 1;
    if (lines.length < minLines) return false;

    const makePreShell = (includeHeader: boolean) => {
      const shell = cloneShallow(doc, pre);
      if (includeHeader) {
        for (const child of Array.from(pre.children)) {
          if (child !== code) shell.appendChild(child.cloneNode(true));
        }
      }
      const nextCode = cloneShallow(doc, code);
      shell.appendChild(nextCode);
      return { shell, nextCode };
    };

    const { shell, nextCode } = makePreShell(true);
    currentArticle.appendChild(shell);
    // Binary search for the largest prefix of lines that fits cleanly on this sheet.
    let lo = 0;
    let hi = lines.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      nextCode.innerHTML = lines.slice(0, mid).join('\n');
      if (fits()) lo = mid;
      else hi = mid - 1;
    }
    if (lo < minHead) {
      shell.remove();
      return false;
    }
    nextCode.innerHTML = lines.slice(0, lo).join('\n');
    const restLines = lines.slice(lo);
    if (restLines.length > 0) {
      const { shell: restPre, nextCode: restCode } = makePreShell(false);
      restCode.innerHTML = restLines.join('\n');
      queue.unshift(restPre);
      openNextSheet();
    }
    return true;
  };

  /**
   * Split a multi-block container (`<blockquote>` or tall `<details class="pn-callout">`)
   * across sheets while preserving its outer frame and splitting inner `<p>` / lists.
   */
  const trySplitFlowContainer = (
    outer: HTMLElement,
    bodySelector: string | null,
    summaryEl: Element | null,
    onlyIfTall: boolean,
  ): boolean => {
    const innerHost = bodySelector ? outer.querySelector<HTMLElement>(bodySelector) : outer;
    if (!innerHost) return false;
    const children = Array.from(innerHost.children);
    if (children.length === 0) return false;

    // Keep short callouts intact when moving them to the next sheet won't leave
    // a large empty gap on the current sheet.
    if (onlyIfTall && sheetHasContent()) {
      const remainingSpace = maxBodyPx - currentBody.scrollHeight;
      if (remainingSpace < maxBodyPx * 0.35) return false;
    }

    const makeShell = (withSummary: boolean) => {
      const shell = cloneShallow(doc, outer);
      if (withSummary && summaryEl) {
        shell.appendChild(summaryEl.cloneNode(true));
      } else if (!withSummary && outer.tagName === 'DETAILS') {
        // Suppress the browser's synthetic "Details" label on continuation slices.
        const hiddenSummary = doc.createElement('summary');
        hiddenSummary.style.display = 'none';
        shell.appendChild(hiddenSummary);
      }
      let host: HTMLElement = shell;
      if (bodySelector) {
        host = cloneShallow(doc, innerHost);
        shell.appendChild(host);
      }
      return { shell, host };
    };

    const { shell: headShell, host: headHost } = makeShell(true);
    currentArticle.appendChild(headShell);
    let placed = 0;
    let splitChildRest: HTMLElement | null = null;

    for (const child of children) {
      headHost.appendChild(child);
      if (fits()) {
        placed++;
        continue;
      }
      child.remove();
      if (child.tagName === 'P') {
        const restP = splitParagraphInto(child as HTMLElement, headHost, placed === 0 && !sheetHasContent());
        if (restP !== false) {
          splitChildRest = restP;
          placed++;
        }
      } else if (child.tagName === 'UL' || child.tagName === 'OL') {
        const restList = trySplitList(child as HTMLElement, headHost);
        if (restList !== false) {
          splitChildRest = restList;
          placed++;
        }
      }
      break;
    }

    if (placed === 0 || (headHost.children.length === 0 && !splitChildRest)) {
      headShell.remove();
      for (const child of children) innerHost.appendChild(child);
      return false;
    }

    const remaining = children.slice(placed);
    if (splitChildRest || remaining.length > 0) {
      const { shell: restShell, host: restHost } = makeShell(false);
      if (splitChildRest) restHost.appendChild(splitChildRest);
      for (const child of remaining) restHost.appendChild(child);
      queue.unshift(restShell);
      openNextSheet();
    }
    return true;
  };

  const trySplitFootnotes = (sec: HTMLElement): boolean => {
    const ol = sec.querySelector<HTMLElement>(':scope > ol');
    if (!ol) return false;
    const headSec = cloneShallow(doc, sec);
    const hr = sec.querySelector(':scope > hr');
    if (hr) headSec.appendChild(hr.cloneNode(true));
    currentArticle.appendChild(headSec);
    const restOl = trySplitList(ol, headSec);
    if (restOl === false) {
      headSec.remove();
      return false;
    }
    if (restOl) {
      const restSec = cloneShallow(doc, sec);
      restSec.style.marginTop = '0';
      restSec.style.paddingTop = '0';
      restSec.style.borderTop = 'none';
      restSec.appendChild(restOl);
      queue.unshift(restSec);
      openNextSheet();
    }
    return true;
  };

  const trySplitContactGroup = (sec: HTMLElement): boolean => {
    const dl = sec.querySelector<HTMLElement>(':scope > dl.contact-rows');
    if (dl) {
      const rows = Array.from(dl.children);
      if (rows.length < 2) return false;
      const title = sec.querySelector(':scope > .contact-group-title');
      const headSec = cloneShallow(doc, sec);
      if (title) headSec.appendChild(title.cloneNode(true));
      const headDl = cloneShallow(doc, dl);
      headSec.appendChild(headDl);
      currentArticle.appendChild(headSec);

      let placed = 0;
      for (const row of rows) {
        headDl.appendChild(row);
        if (!fits()) {
          row.remove();
          break;
        }
        placed++;
      }
      if (placed === 0) {
        headSec.remove();
        for (const row of rows) dl.appendChild(row);
        return false;
      }
      const remaining = rows.slice(placed);
      if (remaining.length > 0) {
        const restSec = cloneShallow(doc, sec);
        const restDl = cloneShallow(doc, dl);
        for (const row of remaining) restDl.appendChild(row);
        restSec.appendChild(restDl);
        queue.unshift(restSec);
        openNextSheet();
      }
      return true;
    }

    const notes = sec.querySelector<HTMLElement>(':scope > .contact-notes');
    if (notes) {
      const title = sec.querySelector(':scope > .contact-group-title');
      return trySplitFlowContainer(sec, ':scope > .contact-notes', title, false);
    }
    return false;
  };

  openSheet(true);

  while (queue.length > 0) {
    const el = queue.shift()!;

    // Drop a blank spacer paragraph if it lands as the very first element of a
    // continuation sheet, keeping every page's top margin identical.
    if (sheets.length > 1 && currentArticle.children.length === 0 && isBlankBlock(el)) {
      continue;
    }

    currentArticle.appendChild(el);
    if (fits()) {
      // Avoid stranding a heading alone at the very bottom of a page.
      if (
        isHeading(el) &&
        queue.length > 0 &&
        maxBodyPx - currentBody.scrollHeight < MIN_HEADING_TAIL_PX &&
        (currentArticle.children.length > 1 || currentBody.children.length > 1)
      ) {
        el.remove();
        openNextSheet();
        currentArticle.appendChild(el);
      }
      continue;
    }

    el.remove();

    // Try splitting multi-part and prose blocks in place first.
    if (el.tagName === 'P' && trySplitParagraph(el as HTMLElement)) continue;
    if (el.tagName === 'TABLE' && trySplitTable(el as HTMLTableElement)) continue;
    if (el.tagName === 'UL' || el.tagName === 'OL') {
      const restList = trySplitList(el as HTMLElement);
      if (restList !== false) {
        if (restList) {
          queue.unshift(restList);
          openNextSheet();
        }
        continue;
      }
    }
    if (el.tagName === 'PRE' && trySplitPre(el as HTMLElement)) continue;
    if (el.tagName === 'BLOCKQUOTE' && trySplitFlowContainer(el as HTMLElement, null, null, false)) continue;
    if (
      el.tagName === 'DETAILS' &&
      el.classList.contains('pn-callout') &&
      !el.classList.contains('pn-callout-kanban') &&
      trySplitFlowContainer(el as HTMLElement, ':scope > .pn-callout-body', el.querySelector(':scope > summary'), true)
    ) {
      continue;
    }
    if (el.classList.contains('footnotes') && trySplitFootnotes(el as HTMLElement)) continue;
    if (el.classList.contains('contact-group') && trySplitContactGroup(el as HTMLElement)) continue;

    // Unwrap multi-block vault-notes wrappers so their inner markdown blocks flow cleanly.
    if (el.classList.contains('vault-notes')) {
      const label = el.querySelector(':scope > strong');
      const bodyWrap = el.querySelector(':scope > .vault-notes-body');
      if (bodyWrap && bodyWrap.children.length > 0) {
        const inner = Array.from(bodyWrap.children);
        const unwrapped: Element[] = [];
        if (label) {
          const head = doc.createElement('div');
          head.className = 'vault-notes';
          head.appendChild(label);
          unwrapped.push(head);
        }
        unwrapped.push(...inner);
        queue.unshift(...unwrapped);
        continue;
      }
    }

    if (sheetHasContent()) {
      openNextSheet();
      queue.unshift(el);
      continue;
    }

    // Single atomic element taller than a full sheet: place it without clipping.
    currentArticle.appendChild(el);
    currentSheet.classList.add('pn-print-sheet--oversized');
  }

  // Drop a trailing empty sheet if a split opened one with nothing left to place.
  if (sheets.length > 1 && currentArticle.children.length === 0 && currentBody.children.length === 1) {
    sheets.pop()!.remove();
  }

  const total = sheets.length;
  for (let i = 0; i < total; i++) {
    const footer = doc.createElement('footer');
    footer.className = 'pn-print-footer';
    footer.textContent = formatPageNumber(i + 1, total, setting.format);
    sheets[i]!.appendChild(footer);
  }

  return total;
}
