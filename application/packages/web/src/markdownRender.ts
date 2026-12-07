/**
 * Markdown → HTML renderer - single source of truth for all non-editor
 * rendering: Burn-After-Reading viewer, HTML export, and PDF (print).
 *
 * The editor produces a well-known subset (tiptap starter-kit +
 * tiptap-markdown): headings, bold/italic/strike, inline code, fenced
 * code, blockquotes, ul/ol (incl. GFM task lists), hr, links, images,
 * paragraphs. That's what we handle. Unknown syntax falls through as
 * plain paragraph text.
 *
 * Deliberately no new dependency - the subset is small enough that a
 * scoped hand-rolled renderer is less churn than pulling in marked / etc.
 */

// The one module every importer of the renderer names. It only re-exports:
// the code is in ./markdownRender/, one module per job. Keep it that way, so
// the whole renderer stays one lazy chunk.
// The names stand in the order the one file declared them, which keeps the
// order its dependencies load in (and with it the name of a shared chunk).

export { renderNoteBody, keepBlankLines, renderMarkdownWithNoteLinks, renderMarkdownSafe } from './markdownRender/wrappers';
export { prepareRender } from './markdownRender/prepare';
export { renderMarkdown } from './markdownRender/blocks';
export { inlineSameOriginImages, inlineRenderedFavicons } from './markdownRender/inlineAssets';
