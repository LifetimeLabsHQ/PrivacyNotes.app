// Build-time replacement for Excalidraw's WebAssembly font subsetter
// (`subset-worker.chunk.js` and `subset-shared.chunk.js`, ~605 KB brotli).
//
// Our content security policy blocks WebAssembly, and our self-hosted
// Excalidraw fonts are already split by unicode-range (16-69 KB per slice).
// Returning the fetched woff2 buffer as a base64 data URL lets Excalidraw's
// own `exportToSvg` and `copyAsSvg` inline only the slices the drawing uses,
// with zero WASM and zero fallback to external `esm.sh` font URLs.
//
// `WorkerUrl = ''` makes Excalidraw's `WorkerPool.create` throw its expected
// missing-URL sentinel and fall straight through to `subsetToBase64` on the
// main thread without spawning a worker.
//
// Swapped in by `pn-excalidraw-no-unused-chunks` in vite.config.ts.
// Spec: docs/internal/specs/drawing.md (section 7, Bundle)

export const WorkerUrl = '';

export const Commands = { Subset: 'subset' };

export async function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return `data:font/woff2;base64,${btoa(binary)}`;
}

export async function subsetToBase64(buffer) {
  return toBase64(buffer);
}

export async function subsetToBinary(buffer) {
  return buffer;
}
