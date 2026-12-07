// Build-time replacement for the Excalidraw UI translation chunks the app
// never loads (`locales/*.js` except English, 54 chunks, ~360 KB brotli).
// The canvas gets no `langCode`, so Excalidraw asks only for English; a
// failed language import falls back to the English it bundles.
//
// The two font-subsetter chunks (`subset-worker.chunk.js`,
// `subset-shared.chunk.js`) use `stubs/excalidraw-subset.js` instead so SVG
// export and Copy as SVG inline our self-hosted woff2 slices without WASM.
//
// Importing this module fails, so each unused locale import takes
// Excalidraw's own fallback. Swapped in by `pn-excalidraw-no-unused-chunks`
// in vite.config.ts (build only).
//
// Spec: docs/internal/specs/drawing.md (section 7, Bundle)

throw new Error(
  'This part of Excalidraw is stubbed out of this build (packages/web/stubs/excalidraw-unused-chunk.js). ' +
    'Remove pn-excalidraw-no-unused-chunks in vite.config.ts to ship it.',
);
