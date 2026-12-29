import notoSansRegular from './fonts/noto-sans-arabic-400.woff2?url';
import notoSansBold from './fonts/noto-sans-arabic-700.woff2?url';
import notoNaskhRegular from './fonts/noto-naskh-arabic-400.woff2?url';
import notoNaskhBold from './fonts/noto-naskh-arabic-700.woff2?url';
import vazirRegular from './fonts/vazirmatn-arabic-400.woff2?url';
import vazirBold from './fonts/vazirmatn-arabic-700.woff2?url';
import yOffsetProbe from './fonts/vazirmatn-yoffset-probe.woff2?url';
import { clearBundledLocalFonts, registerBundledLocalFonts } from './localFonts';
import { registerFontUseListener } from './noteFont';

// WebKitGTK 2.46-2.52 (WebKit Bug 337452) paints horizontal SkTextBlobs with
// allocRunPosH, dropping per-glyph Y offsets and shifting whole RTL runs by
// glyph 0's initialAdvance. Bundled subsets bake vertical mark offsets into
// composite outlines via GSUB `rlig` with zero GPOS Y (bake-linux-arabic-marks.py);
// unbundled custom system fonts fall back to mark=0.
export const LINUX_ARABIC_RANGE =
  'U+0600-06FF, U+0750-077F, U+0870-08FF, U+FB50-FDFF, U+FE70-FEFF';

const BASE_STYLE_ID = 'pn-linux-arabic';
const CUSTOM_STYLE_ID = 'pn-linux-arabic-custom';
const BUNDLED_OVERRIDE_FAMILIES = [
  'Noto Sans Arabic',
  'Noto Naskh Arabic',
  'Vazirmatn',
] as const;

const SKIP_DYNAMIC_FAMILIES = new Set([
  'inter',
  'literata',
  'jetbrains mono',
  'noto sans arabic',
  'noto sans arabic ui',
  'noto naskh arabic',
  'noto naskh arabic ui',
  'vazirmatn',
  'dejavu sans mono',
  'pn arabic sans',
  'pn arabic serif',
  'pn arabic mono',
  'pn arabic title',
  'pn arabic ui',
  'sans-serif',
  'serif',
  'monospace',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
]);

export interface BundledLinuxArabicUrls {
  sans: readonly [string, string];
  naskh: readonly [string, string];
  vazir: readonly [string, string];
}

const BUNDLED_URLS: BundledLinuxArabicUrls = {
  sans: [notoSansRegular, notoSansBold],
  naskh: [notoNaskhRegular, notoNaskhBold],
  vazir: [vazirRegular, vazirBold],
};

function safeCssFontName(name: string): string {
  const trimmed = name.trim().slice(0, 100);
  if (!trimmed || /["'\\;{}()<>:/\p{Cc}]/u.test(trimmed)) return '';
  return trimmed;
}

function bundledFacePair(
  family: string,
  urls: readonly [string, string],
  sizeAdjust?: number,
): string {
  const adjust = sizeAdjust ? `\n      size-adjust: ${sizeAdjust}%;` : '';
  return urls
    .map(
      (url, index) => `
    @font-face {
      font-family: "${family}";
      font-style: normal;
      font-weight: ${index ? 700 : 400};
      font-display: swap;
      src: url("${url}") format('woff2');
      unicode-range: ${LINUX_ARABIC_RANGE};${adjust}
    }`,
    )
    .join('\n');
}

/** Build the Linux Arabic/Persian @font-face stylesheet for buggy WebKitGTK. */
export function buildLinuxArabicCss(urls: BundledLinuxArabicUrls = BUNDLED_URLS): string {
  // Keep local Vazirmatn for non-Arabic glyphs when installed, then override
  // only the Arabic range with the zero-Y baked subset so Latin metrics stay intact.
  const vazirLocalLatin = `
    @font-face {
      font-family: "Vazirmatn";
      font-style: normal;
      font-weight: 400;
      src: local("Vazirmatn"), local("Vazirmatn Regular");
    }
    @font-face {
      font-family: "Vazirmatn";
      font-style: normal;
      font-weight: 700;
      src: local("Vazirmatn Bold"), local("Vazirmatn");
    }`;

  return [
    bundledFacePair('PN Arabic Sans', urls.sans, 130),
    bundledFacePair('PN Arabic Serif', urls.naskh, 120),
    bundledFacePair('PN Arabic Mono', urls.sans, 130),
    bundledFacePair('PN Arabic Title', urls.sans, 115),
    bundledFacePair('PN Arabic UI', urls.sans, 105),
    bundledFacePair('Noto Sans Arabic', urls.sans),
    bundledFacePair('Noto Sans Arabic UI', urls.sans),
    bundledFacePair('Noto Naskh Arabic', urls.naskh),
    bundledFacePair('Noto Naskh Arabic UI', urls.naskh),
    vazirLocalLatin,
    bundledFacePair('Vazirmatn', urls.vazir),
    // Keep DejaVu Sans Mono's Latin/code glyphs intact while routing its
    // Arabic range (Markdown source view, Vim, code blocks) to clean joined
    // Noto Sans Arabic so Arabic never breaks joining or lifts on U+064B.
    `
    @font-face {
      font-family: "DejaVu Sans Mono";
      font-style: normal;
      font-weight: 400;
      src: local("DejaVu Sans Mono");
    }
    @font-face {
      font-family: "DejaVu Sans Mono";
      font-style: normal;
      font-weight: 700;
      src: local("DejaVu Sans Mono Bold"), local("DejaVu Sans Mono");
    }`,
    bundledFacePair('DejaVu Sans Mono', urls.sans),
    `
    .pn-note-title {
      font-family: 'Inter', 'PN Arabic Title', var(--font-sans);
    }
    :is(.pn-row, .pn-card) :is([data-slot="title"], [data-slot="preview"]) {
      font-family: 'Inter', 'PN Arabic UI', var(--font-sans);
    }`,
  ].join('\n');
}

/** Build a local() @font-face wrapper that disables mark/mkmk only on Arabic. */
export function buildCustomLocalArabicCss(rawName: string): string {
  const safe = safeCssFontName(rawName);
  if (!safe) return '';
  // Full-range local() faces preserve the chosen font's Latin and non-Arabic
  // glyphs; the later Arabic-range rules win only for Arabic script codepoints.
  return `
    @font-face {
      font-family: "${safe}";
      font-style: normal;
      font-weight: 400;
      src: local("${safe}"), local("${safe} Regular");
    }
    @font-face {
      font-family: "${safe}";
      font-style: normal;
      font-weight: 700;
      src: local("${safe} Bold"), local("${safe}");
    }
    @font-face {
      font-family: "${safe}";
      font-style: normal;
      font-weight: 400;
      src: local("${safe}"), local("${safe} Regular");
      unicode-range: ${LINUX_ARABIC_RANGE};
      font-feature-settings: "mark" 0, "mkmk" 0;
    }
    @font-face {
      font-family: "${safe}";
      font-style: normal;
      font-weight: 700;
      src: local("${safe} Bold"), local("${safe}");
      unicode-range: ${LINUX_ARABIC_RANGE};
      font-feature-settings: "mark" 0, "mkmk" 0;
    }`;
}

/**
 * Decide whether a system font needs a mark/mkmk-off Arabic override on a
 * WebKitGTK engine with Bug 337452. Decomposed-dot fonts shift even between
 * dotless and dotted minimal pairs and would lose dot X-alignment if mark=0;
 * level fonts like Amiri need no override.
 */
export function shouldDisableMarkForFont(probe: {
  dotlessBottom: number | null;
  dottedBottom: number | null;
  plainBottom: number | null;
  markedBottom: number | null;
  shortPlainBottom?: number | null;
  shortMarkedBottom?: number | null;
}): boolean {
  const {
    dotlessBottom,
    dottedBottom,
    plainBottom,
    markedBottom,
    shortPlainBottom = null,
    shortMarkedBottom = null,
  } = probe;
  if (
    dotlessBottom === null ||
    dottedBottom === null ||
    plainBottom === null ||
    markedBottom === null
  ) {
    return false;
  }
  const hasDecomposedDots = Math.abs(dottedBottom - dotlessBottom) > 2;
  if (hasDecomposedDots) return false;
  if (Math.abs(markedBottom - plainBottom) > 1) return true;
  if (shortPlainBottom !== null && shortMarkedBottom !== null) {
    return Math.abs(shortMarkedBottom - shortPlainBottom) > 1;
  }
  return false;
}

/** Decide from the raw probe font whether WebKit Bug 337452 is still active. */
export function hasHorizontalYOffsetBug(
  plainBottom: number | null,
  markedBottom: number | null,
): boolean {
  if (plainBottom === null || markedBottom === null) return true;
  return Math.abs(markedBottom - plainBottom) > 1;
}

function measureRightmostInkBottom(fontCss: string, text: string): number | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 100;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.direction = 'rtl';
    ctx.font = `32px ${fontCss}`;
    ctx.fillStyle = '#000';
    ctx.fillText(text, 220, 60);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let maxX = -1;
    for (let y = 0; y < canvas.height; y++) {
      const row = y * canvas.width;
      for (let x = 0; x < canvas.width; x++) {
        if (data[(row + x) * 4 + 3]! > 60 && x > maxX) maxX = x;
      }
    }
    if (maxX < 0) return null;
    // Measure only the leading right-side letters (رسم) clear of the final
    // character or combining mark on the left.
    const left = Math.max(0, maxX - 36);
    let maxY = -1;
    for (let y = 0; y < canvas.height; y++) {
      const row = y * canvas.width;
      for (let x = left; x <= maxX; x++) {
        if (data[(row + x) * 4 + 3]! > 60 && y > maxY) maxY = y;
      }
    }
    return maxY < 0 ? null : maxY;
  } catch {
    return null;
  }
}

function hasLocalArabicGlyphs(name: string): boolean {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    const sample = '\u0628\u0633\u0645 \u0627\u0644\u0644\u0647 \u0643\u062a\u0627\u0628';
    for (const base of ['monospace', 'serif', 'sans-serif']) {
      ctx.font = `32px "${name}", ${base}`;
      const withFont = ctx.measureText(sample).width;
      ctx.font = `32px ${base}`;
      if (withFont !== ctx.measureText(sample).width) return true;
    }
    return false;
  } catch {
    return false;
  }
}

let installed = false;
let bugActive = true;
const checkedCustom = new Set<string>();
let customStyleEl: HTMLStyleElement | null = null;

function protectCustomFont(rawName: string): void {
  if (!bugActive) return;
  const safe = safeCssFontName(rawName);
  const key = safe.toLowerCase();
  if (!safe || checkedCustom.has(key) || SKIP_DYNAMIC_FAMILIES.has(key)) return;
  checkedCustom.add(key);
  // Defer canvas probing and <style> mutation out of any synchronous render or
  // ProseMirror DOM serialization pass.
  queueMicrotask(() => {
    if (!bugActive || !hasLocalArabicGlyphs(safe)) return;
    const stack = `"${safe}", monospace`;
    const needsOverride = shouldDisableMarkForFont({
      dotlessBottom: measureRightmostInkBottom(stack, 'رسمد'),
      dottedBottom: measureRightmostInkBottom(stack, 'رسمذ'),
      plainBottom: measureRightmostInkBottom(stack, 'رسما'),
      markedBottom: measureRightmostInkBottom(stack, 'رسماً'),
      shortPlainBottom: measureRightmostInkBottom(stack, 'رسم'),
      shortMarkedBottom: measureRightmostInkBottom(stack, 'رسمَ'),
    });
    if (!needsOverride) return;
    const css = buildCustomLocalArabicCss(safe);
    if (!css) return;
    if (!customStyleEl) {
      customStyleEl = document.createElement('style');
      customStyleEl.id = CUSTOM_STYLE_ID;
      document.head.append(customStyleEl);
    }
    customStyleEl.append(document.createTextNode(css));
  });
}

async function probeWebKitHorizontalYOffsetBug(baseStyle: HTMLStyleElement): Promise<void> {
  if (typeof FontFace !== 'function' || !document.fonts) return;
  const probeName = 'PN Arabic YOffset Probe';
  // Probe uses an unbaked 5-glyph Vazirmatn subset whose GPOS mark still emits
  // a non-zero Y offset on رسماً, so fixed WebKitGTK builds still stand down.
  const face = new FontFace(probeName, `url("${yOffsetProbe}") format('woff2')`, {
    weight: '400',
  });
  try {
    await face.load();
    document.fonts.add(face);
    const plainBottom = measureRightmostInkBottom(`"${probeName}"`, 'رسما');
    const markedBottom = measureRightmostInkBottom(`"${probeName}"`, 'رسماً');
    if (!hasHorizontalYOffsetBug(plainBottom, markedBottom)) {
      bugActive = false;
      baseStyle.remove();
      customStyleEl?.remove();
      customStyleEl = null;
      clearBundledLocalFonts(BUNDLED_OVERRIDE_FAMILIES);
      registerFontUseListener(null);
    }
  } catch {
    // Keep the safe stylesheet active if the probe cannot run.
  } finally {
    document.fonts.delete(face);
  }
}

export function installLinuxArabic(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  bugActive = true;

  const baseStyle = document.createElement('style');
  baseStyle.id = BASE_STYLE_ID;
  baseStyle.textContent = buildLinuxArabicCss();
  document.head.append(baseStyle);

  registerBundledLocalFonts(BUNDLED_OVERRIDE_FAMILIES);
  registerFontUseListener(protectCustomFont);

  void probeWebKitHorizontalYOffsetBug(baseStyle);
}
