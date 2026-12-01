/**
 * On-device EXIF GPS reader for JPEG, PNG, and WebP images.
 *
 * Loaded dynamically on photo upload so its TIFF/GPS IFD parser never lands on
 * the boot path. Reads WGS84 coordinates strictly before `processImage` strips
 * EXIF metadata from the saved image. Every read is bounds-checked and never
 * throws.
 */
import { extractExif } from './imageMetadata';

const GPS_IFD_POINTER_TAG = 0x8825;
const GPS_LAT_REF_TAG = 0x0001;
const GPS_LAT_TAG = 0x0002;
const GPS_LNG_REF_TAG = 0x0003;
const GPS_LNG_TAG = 0x0004;
const TIFF_ASCII = 2;
const TIFF_SHORT = 3;
const TIFF_LONG = 4;
const TIFF_RATIONAL = 5;

function readGpsFromTiff(tiff: Uint8Array): { lat: number; lng: number } | null {
  if (tiff.length < 8) return null;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!le && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return null;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const u16 = (off: number) => (off + 2 <= tiff.length ? view.getUint16(off, le) : -1);
  const u32 = (off: number) => (off + 4 <= tiff.length ? view.getUint32(off, le) : -1);
  const rat = (off: number) => {
    const num = u32(off);
    const den = u32(off + 4);
    return num >= 0 && den > 0 ? num / den : null;
  };

  if (u16(2) !== 42) return null;
  const ifd0 = u32(4);
  if (ifd0 < 8 || ifd0 + 2 > tiff.length) return null;
  const count0 = u16(ifd0);
  let gpsOffset = -1;
  for (let i = 0; i < count0; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) !== GPS_IFD_POINTER_TAG) continue;
    const type = u16(entry + 2);
    const count = u32(entry + 4);
    if ((type === TIFF_LONG || type === TIFF_SHORT) && count === 1) {
      gpsOffset = type === TIFF_SHORT ? u16(entry + 8) : u32(entry + 8);
      break;
    }
  }
  if (gpsOffset < 8 || gpsOffset + 2 > tiff.length) return null;

  const gpsCount = u16(gpsOffset);
  let latRef: string | null = null;
  let lngRef: string | null = null;
  let latDms: [number, number, number] | null = null;
  let lngDms: [number, number, number] | null = null;

  for (let i = 0; i < gpsCount; i++) {
    const entry = gpsOffset + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    const tag = u16(entry);
    const type = u16(entry + 2);
    const count = u32(entry + 4);

    if ((tag === GPS_LAT_REF_TAG || tag === GPS_LNG_REF_TAG) && type === TIFF_ASCII && count >= 1 && count <= 4) {
      const ch = String.fromCharCode(tiff[entry + 8] ?? 0).toUpperCase();
      if (tag === GPS_LAT_REF_TAG) latRef = ch;
      else lngRef = ch;
    } else if ((tag === GPS_LAT_TAG || tag === GPS_LNG_TAG) && type === TIFF_RATIONAL && count === 3) {
      const valOff = u32(entry + 8);
      if (valOff < 8 || valOff + 24 > tiff.length) continue;
      const d = rat(valOff);
      const m = rat(valOff + 8);
      const s = rat(valOff + 16);
      if (d === null || m === null || s === null) continue;
      if (tag === GPS_LAT_TAG) latDms = [d, m, s];
      else lngDms = [d, m, s];
    }
  }

  if (!latDms || !lngDms) return null;
  let lat = latDms[0] + latDms[1] / 60 + latDms[2] / 3600;
  let lng = lngDms[0] + lngDms[1] / 60 + lngDms[2] / 3600;
  if (latRef === 'S') lat = -lat;
  else if (latRef && latRef !== 'N') return null;
  if (lngRef === 'W') lng = -lng;
  else if (lngRef && lngRef !== 'E') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return {
    lat: Math.round(lat * 1e5) / 1e5,
    lng: Math.round(lng * 1e5) / 1e5,
  };
}

/**
 * Read WGS84 GPS coordinates from the EXIF GPS IFD of a JPEG, PNG, or WebP
 * image without modifying the file. Returns null when absent, malformed,
 * out of range, or (0, 0). Never throws.
 */
export function extractExifGps(bytes: Uint8Array): { lat: number; lng: number } | null {
  try {
    const tiff = extractExif(bytes);
    if (!tiff) return null;
    return readGpsFromTiff(tiff);
  } catch {
    return null;
  }
}
