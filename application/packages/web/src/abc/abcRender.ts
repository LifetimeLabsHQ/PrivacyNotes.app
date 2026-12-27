/**
 * Lazy-loaded ABC notation renderer backed by `abcjs` (MIT, public API only).
 * Loaded only when a note contains an `abc` block, keeping `abcjs` off the
 * boot path and trivial to update via `pnpm update abcjs`.
 */
import { renderAbc, synth, type AbcVisualParams, type TuneObject } from 'abcjs';
import DOMPurify from 'dompurify';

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

/** Strip any HTML markup from abcjs warning messages so warnings stay plain text. */
function cleanWarning(raw: string): string {
  return DOMPurify.sanitize(raw, { ALLOWED_TAGS: [] }).replace(/\s+/g, ' ').trim();
}

/** Render an ABC string into a live DOM container and return the parsed tunes and plain warnings. */
export function renderAbcInto(
  container: HTMLElement,
  source: string,
  options?: { tab?: boolean; transpose?: number },
): AbcRenderResult {
  if (!source.trim()) {
    container.textContent = '';
    return { tunes: [], warnings: [] };
  }
  // Keep leading newlines intact so `abcjs` warning line numbers (`Music Line:N`)
  // match the 1-based line numbers in the source editor gutter.
  const tunes = renderAbc(
    container,
    source.replace(/[ \t\r\n]+$/, ''),
    buildParams(Boolean(options?.tab), true, options?.transpose ?? 0),
  );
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
  const trimmed = source.trim();
  if (!trimmed) return null;

  const host = document.createElement('div');
  try {
    renderAbc(host, trimmed, buildParams(Boolean(options?.tab), false));
  } catch {
    return null;
  }

  const svgs = [...host.querySelectorAll('svg')];
  if (svgs.length === 0) return null;

  const clean = svgs
    .map((svg) => {
      svg.setAttribute('style', 'width:100%;height:auto;display:block');
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      return DOMPurify.sanitize(svg.outerHTML, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['style'],
      });
    })
    .filter(Boolean)
    .join('');
  if (!clean) return null;

  return `<figure class="pn-abc" style="margin:1em 0;padding:0.75em 1em;border:1px solid var(--pn-table-border,rgba(128,128,128,0.22));border-radius:10px;overflow-x:auto">${clean}</figure>`;
}
