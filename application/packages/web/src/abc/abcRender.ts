/**
 * Lazy-loaded ABC notation renderer backed by `abcjs` (MIT, public API only).
 * Loaded only when a note contains an `abc` block, keeping `abcjs` off the
 * boot path and trivial to update via `pnpm update abcjs`.
 */
import { renderAbc, synth, type AbcVisualParams, type TuneObject } from 'abcjs';
import DOMPurify from 'dompurify';
import { outsidePaint } from '../drawing/sceneGuards';
import { PROTOTYPE_KEYS } from '../isRecord';

export type AbcRenderResult = {
  tunes: TuneObject[];
  warnings: string[];
};

const BASE_PARAMS: AbcVisualParams = {
  responsive: 'resize',
  foregroundColor: 'currentColor',
  add_classes: true,
  paddingtop: 8,
  paddingbottom: 8,
  paddingleft: 8,
  paddingright: 8,
};

function clampTranspose(semitones: number | undefined): number {
  if (!semitones || !Number.isFinite(semitones)) return 0;
  return Math.max(-12, Math.min(12, Math.round(semitones)));
}

function buildParams(tab: boolean, responsive: boolean, transpose = 0): AbcVisualParams {
  const shift = clampTranspose(transpose);
  return {
    ...BASE_PARAMS,
    ...(responsive ? { responsive: 'resize' } : { responsive: undefined }),
    ...(tab ? { tablature: [{ instrument: 'guitar', label: '' }] } : {}),
    ...(shift !== 0 ? { visualTranspose: shift } : {}),
  };
}

// abcjs treats % as a comment even in quotes. The fullwidth form is outside the color allowlist.
const ABC_PERCENT = '\uFF05';

// Keep SVG hooks separate from other renderers using DOMPurify.
const purifier = DOMPurify();
if (purifier.isSupported) {
  purifier.addHook('uponSanitizeAttribute', (_node, data) => {
    if (data.attrName === 'fill' || data.attrName === 'stroke') data.attrValue = data.attrValue.replaceAll(ABC_PERCENT, '%');
    if (outsidePaint(data.attrValue)) data.keepAttr = false;
  });
}

function renderScore(source: string, params: AbcVisualParams) {
  // abcjs uses this control character internally to start a continued field.
  const text = source.replaceAll('\x12', ' ').trimEnd();
  if (!purifier.isSupported || !text) return null;

  // abcjs writes voice properties through a plain object. Both inline
  // fields and staff groupings can select an inherited entry.
  const reserved = new Set(PROTOTYPE_KEYS);
  for (const key of Object.getOwnPropertyNames(Object.prototype)) reserved.add(key.toLowerCase());
  for (const [, id] of text.matchAll(/(?:^|\[)[^\S\r\n]*V:[ \t]*(?:["'][ \t]*)?([^\s"'%\]\\]+)/gim)) {
    if (reserved.has(id!.toLowerCase())) return null;
  }
  for (const [, ids] of text.matchAll(/(?:^|\[)[^\S\r\n]*(?:%%|I:)[ \t]*(?:score|staves)\b([^%\r\n]*)/gim)) {
    if (ids!.toLowerCase().match(/\w+/g)?.some(id => reserved.has(id))) return null;
  }

  // An empty directive keeps the line numbers and avoids a blank line,
  // which abcjs treats as the end of the tune.
  const abc = text.replace(/((?:^|\[)[^\S\r\n]*(?:%%|I:))[ \t]*voicecolor\b([^\]\r\n]*)/gim,
    (_field, prefix: string, value: string) => {
      const color = /^(["']?)(#[\da-f]+|[a-z]+|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([a-z\d.+,% /-]+\))\1(?:\s*%.*)?$/i.exec(value.trim())?.[2];
      if (!color || !CSS.supports('color', color)) return prefix + ' ';
      return prefix + 'voicecolor "' + color.replaceAll('%', ABC_PERCENT) + '"';
    });

  // Sanitize off the page and in place so playback keeps its SVG node references.
  const host = document.createElement('div');
  try {
    const tunes = renderAbc(host, abc, params);
    for (const svg of host.querySelectorAll('svg')) {
      purifier.sanitize(svg, {
        IN_PLACE: true,
        USE_PROFILES: { svg: true },
        FORBID_TAGS: ['style', 'image', 'feImage'],
      });
    }
    return { host, tunes };
  } catch {
    return null;
  }
}

/** Strip any HTML markup from abcjs warning messages so warnings stay plain text. */
function cleanWarning(raw: string): string {
  return purifier.sanitize(raw, { ALLOWED_TAGS: [] }).replace(/\s+/g, ' ').trim();
}

/** Render an ABC string into a live DOM container and return the parsed tunes and plain warnings. */
export function renderAbcInto(
  container: HTMLElement,
  source: string,
  options?: { tab?: boolean; transpose?: number },
): AbcRenderResult {
  const score = renderScore(source, buildParams(Boolean(options?.tab), true, options?.transpose ?? 0));
  if (!score) {
    container.textContent = '';
    return { tunes: [], warnings: [] };
  }
  const { host, tunes } = score;
  container.replaceChildren(host);
  const warnings: string[] = [];
  for (const tune of tunes) {
    if (Array.isArray(tune.warnings)) {
      for (const w of tune.warnings) {
        const clean = cleanWarning(String(w));
        if (clean) warnings.push(clean);
      }
    }
  }
  return { tunes, warnings };
}

/**
 * Build standard binary MIDI bytes (`.mid`) from a parsed tune using `abcjs`'s
 * public `synth.getMidiFile` API. 100% offline, zero network requests.
 */
export function buildAbcMidiBytes(
  tune: TuneObject,
  options?: { transpose?: number; tempoScale?: number },
): Uint8Array | null {
  try {
    const shift = clampTranspose(options?.transpose);
    const scale = options?.tempoScale && Number.isFinite(options.tempoScale) ? options.tempoScale : 1;
    const baseBpm = typeof tune.getBpm === 'function' ? tune.getBpm() : 120;
    const qpm = scale !== 1 ? Math.max(20, Math.round(baseBpm * scale)) : undefined;
    // abcjs derives the MIDI tempo for eighth-note meters from the measure duration,
    // bypassing qpm. Give that calculation the same scaled beat as playback.
    const source = qpm ? { ...tune, millisecondsPerMeasure: () => tune.millisecondsPerMeasure(qpm) } : tune;
    const raw = synth.getMidiFile(source, {
      midiOutputType: 'binary',
      ...(shift !== 0 ? { midiTranspose: shift } : {}),
      ...(qpm ? { qpm } : {}),
    }) as unknown;
    if (raw instanceof Uint8Array) return raw;
    if (Array.isArray(raw) && raw[0] instanceof Uint8Array) return raw[0];
    return null;
  } catch {
    return null;
  }
}

/**
 * Render an ABC fence to sanitized inline SVG HTML for exports, print/PDF, and
 * burn notes. Uses static SVG layout (never `responsive: 'resize'`, which sets
 * `position: absolute` on the `<svg>`) so the figure keeps its natural height.
 * Returns null when no DOM is available or nothing renders, so
 * `markdownRender.ts` falls back cleanly to a readable code block.
 */
export function renderAbcToHtml(source: string, options?: { tab?: boolean }): string | null {
  if (typeof document === 'undefined') return null;
  const score = renderScore(source, buildParams(Boolean(options?.tab), false));
  if (!score) return null;

  const clean = [...score.host.querySelectorAll('svg')]
    .map((svg) => {
      svg.setAttribute('style', 'width:100%;height:auto;display:block');
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      return svg.outerHTML;
    })
    .join('');
  if (!clean) return null;

  return `<figure class="pn-abc" dir="ltr" style="margin:1em 0;padding:0.75em 1em;border:1px solid var(--pn-table-border,rgba(128,128,128,0.22));border-radius:10px;overflow-x:auto">${clean}</figure>`;
}
