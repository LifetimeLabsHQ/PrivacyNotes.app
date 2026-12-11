/**
 * Points Excalidraw at our own copy of its fonts (the `pn-excalidraw-fonts`
 * plugin in vite.config.ts). Without it Excalidraw fetches them from a CDN.
 * `DrawingItem.tsx` and `useExports.ts` import it, not the lazy chunks that
 * hold `@excalidraw/excalidraw`: inside that shared chunk the bundler placed
 * this assignment after Excalidraw's own code, so font URLs fell back to the
 * CDN (beta.privacynotes.app #283). From the NotesView side it runs before
 * either lazy chunk loads.
 */

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

window.EXCALIDRAW_ASSET_PATH = __PN_EXCALIDRAW_ASSET_PATH__;

export {};
