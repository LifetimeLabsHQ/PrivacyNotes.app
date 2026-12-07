/**
 * prepareRender and the engines it loads on demand: KaTeX, the code
 * highlighter, the callout and inline icon paths, doodles and ABC notation.
 * The renderer itself is synchronous and reads what was loaded here; each
 * value is written only in this module.
 */
import { DOODLE_FENCE } from '../doodle/doodleFence';
import { hasAbcFence } from '../abc/abcFence';
import type { CalloutType } from '../calloutKeywords';
import { INLINE_ICON_RE, inlineIconId } from '../editorIconSyntax';

/**
 * Math rendering for exports, the burn viewer and print.
 *
 * The editor stores math as `$..$` / `$$..$$` LaTeX, and this renderer had
 * no case for either, so every formula exported as its literal source - the
 * same class of bug underline and alignment once had, missed then because
 * math had shipped as a node type rather than a mark.
 *
 * KaTeX is asked for MATHML rather than its usual HTML. That output needs no
 * stylesheet and no fonts, which is the whole reason it works here: an
 * exported .html is a standalone file opened from disk with no external
 * calls, and embedding KaTeX's CSS plus its woff2 faces would add a quarter
 * of a megabyte to every export. Browsers render MathML natively, print
 * included.
 *
 * The import is DYNAMIC and only happens for markdown that actually contains
 * a `$`. KaTeX is ~82 KB gz and today lives only in the editor chunk; a
 * static import here would put it in the burn viewer's chunk too, which is
 * the one page a stranger loads from a link. See docs/contrib/bundle-size.md.
 *
 * Callers await prepareMath(body) before renderMarkdown(body). Skipping that
 * is not fatal: renderTex returns null and the formula falls back to the
 * literal source it printed before, which is why the loader can stay off the
 * synchronous render path.
 */
type KatexRender = (tex: string, options: Record<string, unknown>) => string;
export let katexRender: KatexRender | null = null;

async function prepareMath(md: string): Promise<void> {
  if (katexRender || !md.includes('$')) return;
  const mod = await import('katex');
  katexRender = mod.default.renderToString as unknown as KatexRender;
}

export function renderTex(tex: string, display: boolean): string | null {
  if (!katexRender || !tex.trim()) return null;
  try {
    // throwOnError renders bad LaTeX in red rather than throwing, matching
    // what the editor shows for the same source (Editor.tsx katexOptions).
    return katexRender(tex, { output: 'mathml', displayMode: display, throwOnError: false });
  } catch {
    return null;
  }
}

/**
 * Syntax highlighting for fenced code, the same shape as the KaTeX loader
 * above: a DYNAMIC import behind a prepare call, because a highlighter has
 * no business in the burn viewer's chunk for notes without code - and the
 * import goes through markdownHighlight.ts rather than the 'lowlight'
 * package directly, because a dynamic namespace import keeps every grammar
 * alive (the module header there has the full story). Skipping
 * prepareRender degrades to the plain uncolored block this renderer always
 * produced.
 */
let highlightCode: ((code: string, lang: string) => string | null) | null = null;
export let codeLangLabel: ((lang: string | null | undefined) => string | null) | null = null;

async function prepareCodeHighlight(md: string): Promise<void> {
  // A fence with a language is ``` or ~~~ followed by a tag character; a
  // bare fence has nothing to highlight and must not cost the download.
  if (highlightCode || !/(?:```|~~~)[^\s`~]/.test(md)) return;
  const mod = await import('../markdownHighlight');
  highlightCode = mod.highlightCode;
  codeLangLabel = mod.codeLanguageLabel;
}

/** Callout and Kanban Phosphor icon paths, loaded on demand only when a body
 *  contains a callout marker (`[!`), keeping them off the boot path. */
export let calloutIconPaths: Readonly<Partial<Record<CalloutType, readonly string[]>>> | null = null;

async function prepareCalloutIcons(md: string): Promise<void> {
  if (calloutIconPaths || !md.includes('[!')) return;
  calloutIconPaths = (await import('../calloutIconPaths')).CALLOUT_ICON_PATHS;
}

/** The paths of the `:icon[id]` icons the body holds, loaded by
 *  prepareRender: the renderer itself is synchronous. */
export const inlineIconPaths = new Map<string, readonly string[]>();

async function prepareInlineIcons(md: string): Promise<void> {
  const ids = [...new Set([...md.matchAll(INLINE_ICON_RE)].map((m) => inlineIconId(m[1]!, m[2]!)))];
  if (ids.length === 0) return;
  const { loadLookPaths } = await import('../looks/lookIconsLoader');
  const paths = await loadLookPaths(ids);
  for (const [id, p] of paths) inlineIconPaths.set(id, p);
}

/** Everything the three export paths and the burn viewer await before renderMarkdown. */
export async function prepareRender(md: string): Promise<void> {
  await Promise.all([
    prepareMath(md),
    prepareCodeHighlight(md),
    prepareCalloutIcons(md),
    prepareInlineIcons(md),
    prepareDoodles(md),
    prepareAbc(md),
  ]);
}

/** A doodle block's drawing, loaded by prepareRender only for a body that
 *  holds one: the stroke engine stays off the boot path. Without it a block
 *  prints as its name. */
export let doodleHtml: ((text: string, height: number | null) => string | null) | null = null;

async function prepareDoodles(md: string): Promise<void> {
  if (doodleHtml || !md.includes('```' + DOODLE_FENCE)) return;
  doodleHtml = (await import('../doodle/doodleExport')).doodleHtml;
}

/** An ABC music notation block as sanitized SVG, loaded by prepareRender only
 *  when the body has an `abc` fence so `abcjs` stays off the boot path. */
export let abcHtml: ((text: string, options?: { tab?: boolean }) => string | null) | null = null;

async function prepareAbc(md: string): Promise<void> {
  if (abcHtml || !hasAbcFence(md)) return;
  abcHtml = (await import('../abc/abcRender')).renderAbcToHtml;
}

export function renderFenceCode(code: string, lang: string): string | null {
  if (!highlightCode || !lang) return null;
  return highlightCode(code, lang);
}
