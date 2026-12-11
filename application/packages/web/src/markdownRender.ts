/**
 * Markdown to HTML renderer for all non-editor rendering: Burn-After-Reading
 * viewer, HTML export, PDF (print). It handles the subset the editor produces
 * (starter-kit + tiptap-markdown); unknown syntax falls through as paragraph
 * text. No new dependency: a scoped renderer is less churn than marked.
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
