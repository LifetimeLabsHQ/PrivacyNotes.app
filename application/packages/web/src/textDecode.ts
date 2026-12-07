/**
 * Plain-text attachment decoding and in-file search, pure and off the boot path.
 *
 * Handles UTF-8 (with or without BOM), UTF-16 LE/BE (BOM or alternating-NUL
 * Windows files), and legacy Windows-1252 / ISO-8859-1 files, while rejecting
 * binary payloads disguised with a text extension and capping very large files
 * (such as multi-megabyte logs) so the viewer stays responsive.
 */

/** Maximum bytes decoded for the in-app plain-text viewer (1 MB). */
export const TEXT_VIEW_MAX_BYTES = 1024 * 1024;

/** Maximum bytes decoded when inserting a plain-text file into a note body (128 KB). */
export const TEXT_INSERT_MAX_BYTES = 128 * 1024;

/** Maximum highlighted search matches rendered in the viewer at once. */
const TEXT_SEARCH_MAX_MATCHES = 5000;

/** Sample window inspected for binary / UTF-16 detection. */
const SNIFF_BYTES = 8192;

type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';

export interface DecodedText {
  /** Decoded text with normalized `\n` line endings, or empty when `binary` is true. */
  text: string;
  /** True when the bytes look like binary data rather than readable text. */
  binary: boolean;
  /** Encoding used to decode the bytes. */
  encoding: TextEncoding;
  /** Bytes from the start of the file included in the preview. */
  shownBytes: number;
  /** Total file size in bytes. */
  totalBytes: number;
  /** True when the file exceeded `maxBytes` and only the start was decoded. */
  truncated: boolean;
}

export interface TextMatch {
  start: number;
  end: number;
}

/**
 * Trim an incomplete multi-byte UTF-8 sequence at the end of a truncated slice
 * so strict UTF-8 decoding does not falsely fall back to Windows-1252.
 */
function trimIncompleteUtf8(bytes: Uint8Array): Uint8Array {
  const len = bytes.length;
  if (len === 0) return bytes;
  // Walk back at most 3 bytes to find the start byte of the final sequence.
  const limit = Math.max(0, len - 4);
  for (let i = len - 1; i >= limit; i--) {
    const b = bytes[i]!;
    if ((b & 0x80) === 0) return bytes; // ASCII ends cleanly
    if ((b & 0xc0) === 0xc0) {
      let needed = 1;
      if ((b & 0xe0) === 0xc0) needed = 2;
      else if ((b & 0xf0) === 0xe0) needed = 3;
      else if ((b & 0xf8) === 0xf0) needed = 4;
      const have = len - i;
      return have < needed ? bytes.subarray(0, i) : bytes;
    }
  }
  return bytes;
}

/** Detect BOM-less UTF-16 (common in Windows Notepad / PowerShell logs). */
function sniffUtf16NoBom(sample: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const pairs = Math.min(256, Math.floor(sample.length / 2));
  if (pairs < 2) return null;
  let evenNulls = 0;
  let oddNulls = 0;
  for (let i = 0; i < pairs * 2; i += 2) {
    if (sample[i] === 0) evenNulls++;
    if (sample[i + 1] === 0) oddNulls++;
  }
  const evenRatio = evenNulls / pairs;
  const oddRatio = oddNulls / pairs;
  if (oddRatio >= 0.3 && evenRatio < 0.05) return 'utf-16le';
  if (evenRatio >= 0.3 && oddRatio < 0.05) return 'utf-16be';
  return null;
}

/** True when a non-UTF-16 sample contains NULs or too many control bytes. */
function looksBinary(sample: Uint8Array): boolean {
  if (sample.length === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i]!;
    if (b === 0) return true;
    // Allow tab, LF, VT, FF, CR and ESC (ANSI logs).
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0b && b !== 0x0c && b !== 0x0d && b !== 0x1b) {
      suspicious++;
    }
  }
  return suspicious / sample.length > 0.1;
}

/** Decode bytes into text, detecting UTF-8, UTF-16 and Windows-1252, and guarding binary/huge files. */
export function decodeTextBytes(
  bytes: Uint8Array,
  totalBytes = bytes.byteLength,
  maxBytes = TEXT_VIEW_MAX_BYTES,
): DecodedText {
  const effectiveTotal = Math.max(totalBytes, bytes.byteLength);
  const truncated = effectiveTotal > maxBytes || bytes.byteLength > maxBytes;
  const raw = bytes.byteLength > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
  const shownBytes = raw.byteLength;

  if (raw.byteLength === 0) {
    return { text: '', binary: false, encoding: 'utf-8', shownBytes: 0, totalBytes: effectiveTotal, truncated: false };
  }

  // 1. Byte Order Marks
  let encoding: TextEncoding | null = null;
  let payload = raw;

  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    encoding = 'utf-8';
    payload = raw.subarray(3);
  } else if (
    raw.length >= 2 &&
    raw[0] === 0xff &&
    raw[1] === 0xfe &&
    !(raw.length >= 4 && raw[2] === 0x00 && raw[3] === 0x00)
  ) {
    encoding = 'utf-16le';
    payload = raw.subarray(2);
  } else if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    encoding = 'utf-16be';
    payload = raw.subarray(2);
  }

  let text = '';
  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    const even = payload.length % 2 === 1 ? payload.subarray(0, payload.length - 1) : payload;
    text = new TextDecoder(encoding).decode(even);
  } else if (encoding === 'utf-8') {
    const safe = truncated ? trimIncompleteUtf8(payload) : payload;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(safe);
    } catch {
      encoding = 'windows-1252';
      text = new TextDecoder('windows-1252').decode(payload);
    }
  } else {
    const sample = raw.subarray(0, Math.min(raw.length, SNIFF_BYTES));
    const utf16 = sniffUtf16NoBom(sample);
    if (utf16) {
      encoding = utf16;
      const even = raw.length % 2 === 1 ? raw.subarray(0, raw.length - 1) : raw;
      text = new TextDecoder(utf16).decode(even);
    } else if (looksBinary(sample)) {
      return { text: '', binary: true, encoding: 'utf-8', shownBytes, totalBytes: effectiveTotal, truncated };
    } else {
      const safe = truncated ? trimIncompleteUtf8(raw) : raw;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(safe);
        encoding = 'utf-8';
      } catch {
        text = new TextDecoder('windows-1252').decode(raw);
        encoding = 'windows-1252';
      }
    }
  }

  let normalized = text.replace(/\r\n?/g, '\n');
  if (truncated) {
    const lastNl = normalized.lastIndexOf('\n');
    // Trim a partial final line only when there is a newline in the second half.
    if (lastNl > normalized.length / 2) {
      normalized = normalized.slice(0, lastNl);
    }
  }

  return {
    text: normalized,
    binary: false,
    encoding,
    shownBytes,
    totalBytes: effectiveTotal,
    truncated,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive match offsets in `text`, capped so huge logs stay responsive. */
export function findTextMatches(
  text: string,
  query: string,
  maxMatches = TEXT_SEARCH_MAX_MATCHES,
): { matches: TextMatch[]; capped: boolean } {
  if (!query || !text) return { matches: [], capped: false };
  const re = new RegExp(escapeRegExp(query), 'gi');
  const matches: TextMatch[] = [];
  let capped = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) break;
    if (matches.length >= maxMatches) {
      capped = true;
      break;
    }
    matches.push({ start: m.index, end: m.index + m[0].length });
  }
  return { matches, capped };
}
