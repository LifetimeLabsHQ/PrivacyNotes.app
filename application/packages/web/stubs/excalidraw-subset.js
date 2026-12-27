// Excalidraw already splits our local fonts by Unicode range. Embedding each
// requested slice whole avoids the WASM subsetter, which the CSP blocks.

export async function subsetToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return `data:font/woff2;base64,${btoa(binary)}`;
}
