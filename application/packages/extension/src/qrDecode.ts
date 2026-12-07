/**
 * Pure-JS + native `BarcodeDetector` QR decoder for the browser extension popup.
 * Never creates a `Blob:` Web Worker, so it stays 100% compatible with Chrome,
 * Edge, and Firefox MV3 Content Security Policies (`script-src 'self'`).
 */

type BarcodeDetectorCtor = new (opts: { formats: string[] }) => {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
};

async function loadImage(source: Blob | string): Promise<HTMLImageElement> {
  const isBlob = typeof source !== 'string';
  const url = isBlob ? URL.createObjectURL(source) : source;
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('image_load_failed'));
      img.src = url;
    });
  } finally {
    if (isBlob) URL.revokeObjectURL(url);
  }
}

async function tryNativeBarcodeDetector(img: HTMLImageElement): Promise<string | null> {
  const Ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const detector = new Ctor({ formats: ['qr_code'] });
    const hits = await detector.detect(img);
    const value = hits.find((h) => typeof h.rawValue === 'string' && h.rawValue.trim())?.rawValue;
    return value?.trim() || null;
  } catch {
    return null;
  }
}

function drawCanvas(img: HTMLImageElement, maxDim: number): ImageData | null {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (!natW || !natH) return null;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const width = Math.max(1, Math.round(natW * scale));
  const height = Math.max(1, Math.round(natH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

/** Decode a QR code from an image Blob or data URL; returns null if none found. */
export async function decodeQrFromImage(source: Blob | string): Promise<string | null> {
  const img = await loadImage(source);
  const nativeHit = await tryNativeBarcodeDetector(img);
  if (nativeHit) return nativeHit;

  const { default: jsQR } = await import('jsqr');
  // Try a fast downscaled pass first, then full resolution (up to 2400px) for
  // small QR codes sitting inside a full-page browser tab capture.
  for (const maxDim of [1280, 2400]) {
    const data = drawCanvas(img, maxDim);
    if (!data) continue;
    const hit = jsQR(data.data, data.width, data.height, { inversionAttempts: 'attemptBoth' });
    if (hit?.data?.trim()) return hit.data.trim();
    if (Math.max(img.naturalWidth, img.naturalHeight) <= maxDim) break;
  }
  return null;
}
