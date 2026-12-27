// DrawingItem and useExports run before either lazy Excalidraw entry. Inside
// their shared chunk this assignment can run after font URLs have been resolved.

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

window.EXCALIDRAW_ASSET_PATH = __PN_EXCALIDRAW_ASSET_PATH__;

export {};
