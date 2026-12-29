import { base64ToBytes } from '@notes/shared';
import type JSZip from 'jszip';
import { formatBytes } from '../formatBytes';
import i18n from '../i18n';
import { nextTask } from '../nextTask';
import { unescapeXml } from '../ownStorageAnswers';
import { ImportBudget, ImportFileError, ImportTooLargeError, mediaTooLarge, ZIP_TEXT_ENTRY_LIMIT } from './zipEntry';

const WINDOW = 2 * 1024 * 1024;
const MAX_NOTE_CHARS = 16 * 1024 * 1024;
const MAX_XML_DEPTH = 256;

async function* fileBytes(file: File, signal?: AbortSignal) {
  for (let start = 0; start < file.size; start += WINDOW) {
    signal?.throwIfAborted();
    const end = Math.min(start + WINDOW, file.size);
    const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());
    if (bytes.length !== end - start) throw new ImportFileError('short read of ENEX range');
    yield bytes;
  }
}

// JSZip verifies the declared length only at EOF. Charge the actual output
// against the same budget openZip used, before the tokenizer sees it.
async function* zipBytes(entry: JSZip.JSZipObject, budget: ImportBudget) {
  const source = entry as JSZip.JSZipObject & {
    _data?: { uncompressedSize?: number };
    internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
  };
  function checkSize(size: number) {
    if (size > ZIP_TEXT_ENTRY_LIMIT) throw new ImportTooLargeError(i18n.t('importLog:zipEntry.entryTooLarge', {
      name: entry.name, limit: formatBytes(ZIP_TEXT_ENTRY_LIMIT),
    }));
  }
  checkSize(source._data?.uncompressedSize ?? 0);
  const stream = source.internalStream('uint8array');
  let stopped = false;
  let expanded = 0;
  const reader = new ReadableStream<Uint8Array>({
    start(controller) {
      stream.on('data', chunk => {
        if (stopped) return;
        try {
          expanded += chunk.length;
          checkSize(expanded);
          budget.spend(chunk.length);
          controller.enqueue(chunk);
          if ((controller.desiredSize ?? 0) <= 0) stream.pause();
        } catch (error) {
          stopped = true;
          stream.pause();
          controller.error(error);
        }
      }).on('error', error => controller.error(new ImportFileError(error)))
        .on('end', () => { if (!stopped) controller.close(); });
    },
    pull() { stream.resume(); },
    cancel() { stopped = true; stream.pause(); },
  }).getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Evernote uses MD5 to match en-media to decoded resource bytes. Keep only
// the partial block between updates so even padding needs no payload copy.
function mediaHash() {
  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Int32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  }

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Int32Array(16);

  const tail = new Uint8Array(64);
  let length = 0;

  function block(view: DataView, off: number) {
    for (let i = 0; i < 16; i++) M[i] = view.getInt32(off + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + K[i]! + M[g]!) | 0;
      A = D;
      D = C;
      C = B;
      const s = S[i]!;
      B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
    }

    a0 = (a0 + A) | 0;
    b0 = (b0 + B) | 0;
    c0 = (c0 + C) | 0;
    d0 = (d0 + D) | 0;
  }

  function update(bytes: Uint8Array) {
    const used = length % 64;
    length += bytes.length;
    let offset = 0;
    if (used) {
      offset = Math.min(64 - used, bytes.length);
      tail.set(bytes.subarray(0, offset), used);
      if (used + offset < 64) return;
      block(new DataView(tail.buffer), 0);
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (; offset + 64 <= bytes.length; offset += 64) block(view, offset);
    tail.set(bytes.subarray(offset));
  }

  function digest() {
    const used = length % 64;
    const padding = new Uint8Array(used < 56 ? 64 : 128);
    padding.set(tail.subarray(0, used));
    padding[used] = 0x80;
    const view = new DataView(padding.buffer);
    view.setUint32(padding.length - 8, length * 8, true);
    view.setUint32(padding.length - 4, Math.floor(length / 0x20000000), true);
    for (let i = 0; i < padding.length; i += 64) block(view, i);

    let hex = '';
    for (const word of [a0, b0, c0, d0]) {
      for (let i = 0; i < 4; i++) {
        hex += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
      }
    }
    return hex;
  }
  return { update, digest };
}

export interface EnexPayload {
  hash: string;
  bytes(): Uint8Array;
}

class Resource {
  private readonly hash = mediaHash();
  private readonly parts: Uint8Array[] = [];
  private size = 0;
  private carry = '';
  private padded = false;
  private invalid = false;
  tooLarge = false;

  constructor(private readonly budget?: ImportBudget) {}

  write(text: string, final = false) {
    for (let at = 0; at < text.length && !this.invalid && !this.tooLarge; at += 65536) {
      const clean = this.carry + text.slice(at, at + 65536).replace(/[^A-Za-z0-9+/=]/g, '');
      const end = final ? clean.length : clean.length - clean.length % 4;
      this.carry = clean.slice(end);
      if (!end) continue;
      const block = clean.slice(0, end);
      let bytes: Uint8Array;
      try {
        if (this.padded) {
          this.invalid = true;
          break;
        }
        bytes = base64ToBytes(block);
      } catch {
        this.invalid = true;
        break;
      }
      this.padded = block.endsWith('=');
      this.size += bytes.length;
      if (this.budget && mediaTooLarge(this.size)) {
        this.tooLarge = true;
        this.parts.length = 0;
        break;
      }
      this.budget?.spendMedia(bytes.length);
      this.hash.update(bytes);
      this.parts.push(bytes);
    }
  }

  finish(): EnexPayload | undefined {
    const last = this.carry;
    this.carry = '';
    if (last) this.write(last, true);
    if (this.invalid || this.tooLarge || !this.size) return;
    // Only a referenced file needs a contiguous buffer for ParsedImport.
    const { parts, size } = this;
    return {
      hash: this.hash.digest(),
      bytes() {
        if (parts.length === 1) return parts[0]!;
        const out = new Uint8Array(size);
        let offset = 0;
        for (const part of parts) {
          out.set(part, offset);
          offset += part.length;
        }
        parts.length = 0;
        parts.push(out);
        return out;
      },
    };
  }
}

export interface EnexRecord {
  xml: string;
  payloads: EnexPayload[];
}

const sections = [['<!--', '-->'], ['<![CDATA[', ']]>'], ['<?', '?>']] as const;

class Notebook {
  private note?: EnexRecord;
  private resource?: Resource;
  private depth = 0;
  private pending = '';
  private until = '';
  private quote = '';
  private tag = '';
  private skipped?: 'depth' | 'size';
  oversizedNote = false;
  malformed = 0;
  oversizedMedia = 0;

  constructor(private readonly budget?: ImportBudget) {}

  get incomplete() {
    return !!this.note || /^<note(?:\s|$)/.test(this.tag);
  }

  private append(text: string) {
    if (!this.note || this.skipped) return;
    if (this.note.xml.length + text.length > MAX_NOTE_CHARS || this.depth > MAX_XML_DEPTH) {
      this.skipped = this.depth > MAX_XML_DEPTH ? 'depth' : 'size';
      this.note.xml = '';
      this.note.payloads.length = 0;
      this.resource = undefined;
    } else {
      this.note.xml += text;
    }
  }

  private element(tag: string): EnexRecord | undefined {
    const empty = tag.endsWith('/>');
    if (!this.note) {
      if (empty || !/^<note(?:\s|>)/.test(tag)) return;
      this.note = { xml: '', payloads: [] };
      this.skipped = undefined;
      this.depth = 0;
    }
    const closing = tag.startsWith('</');
    if (closing) this.depth--;
    else if (!empty && !tag.startsWith('<!')) this.depth++;

    // Leave a local index in the data element. The XML parser still validates
    // its tags and picks the payload belonging to this particular resource.
    if (this.resource && /^<\/data\s*>$/.test(tag)) {
      const payload = this.resource.finish();
      if (this.resource.tooLarge) this.oversizedMedia++;
      if (payload) this.append(String(this.note.payloads.push(payload)));
      this.resource = undefined;
    }
    this.append(tag);
    if (/^<\/note\s*>$/.test(tag)) {
      const record = this.note;
      this.note = undefined;
      this.resource = undefined;
      if (!this.skipped) return record;
      if (this.skipped === 'size') this.oversizedNote = true;
      else this.malformed++;
    } else if (!this.skipped && !empty && /^<data(?:\s|>)/.test(tag)) {
      this.resource = new Resource(this.budget);
    }
  }

  private text(data: string, atBoundary: boolean) {
    if (!this.resource) return this.append(data);
    // XML writers can encode line wraps as &#13;. Keep a possible split
    // reference until unescapeXml can see the semicolon.
    const tail = atBoundary && data.slice(-9).match(/&[^;]*$/)?.[0];
    if (tail) {
      this.pending = tail;
      data = data.slice(0, -tail.length);
    }
    this.resource.write(unescapeXml(data));
  }

  *push(input: string): Generator<EnexRecord> {
    const text = this.pending + input;
    this.pending = '';
    let pos = 0;
    while (pos < text.length) {
      if (this.until) {
        const end = text.indexOf(this.until, pos);
        // Retain just enough to recognize a split closing delimiter.
        const stop = end < 0 ? Math.max(pos, text.length - this.until.length + 1) : end;
        if (!this.resource) this.append(text.slice(pos, stop));
        else if (this.until === ']]>') this.resource.write(text.slice(pos, stop));
        if (end < 0) {
          this.pending = text.slice(stop);
          return;
        }
        if (!this.resource) this.append(this.until);
        pos = end + this.until.length;
        this.until = '';
        continue;
      }

      if (!this.tag) {
        const open = text.indexOf('<', pos);
        if (this.note) this.text(text.slice(pos, open < 0 ? text.length : open), open < 0);
        if (open < 0) return;
        pos = open;
        const section = sections.find(([start]) => text.startsWith(start, pos));
        if (section) {
          if (!this.resource) this.append(section[0]);
          this.until = section[1];
          pos += section[0].length;
          continue;
        }
        if (text.length - pos < 9 && sections.some(([start]) => start.startsWith(text.slice(pos)))) {
          this.pending = text.slice(pos);
          return;
        }
      }

      const start = pos;
      while (pos < text.length) {
        const ch = text[pos++]!;
        if (this.quote) {
          if (ch === this.quote) this.quote = '';
        } else if (ch === '"' || ch === "'") this.quote = ch;
        else if (ch === '>') break;
      }
      this.tag += text.slice(start, pos);
      if (this.tag.length > MAX_NOTE_CHARS) throw new ImportFileError('oversized ENEX tag');
      if (this.quote || !this.tag.endsWith('>')) return;
      const record = this.element(this.tag);
      this.tag = '';
      if (record) yield record;
    }
  }
}

export async function readEnex(
  source: File | JSZip.JSZipObject,
  budget: ImportBudget,
  onNote: (note: EnexRecord) => void,
  onBytes: (bytes: number) => void,
  signal?: AbortSignal,
) {
  const plain = 'slice' in source;
  const chunks = plain ? fileBytes(source, signal) : zipBytes(source, budget);
  const scanner = new Notebook(plain ? undefined : budget);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let seen = 0;
  let nonempty = false;
  let unreported = 0;
  let lastYield = performance.now();
  for await (const chunk of chunks) {
    signal?.throwIfAborted();
    const text = decoder.decode(chunk, { stream: true });
    nonempty ||= /\S/.test(text);
    for (const record of scanner.push(text)) {
      onNote(record);
      seen++;
      if (seen % 25 === 0) {
        await nextTask();
        signal?.throwIfAborted();
      }
    }
    unreported += chunk.length;
    if (unreported >= WINDOW) {
      onBytes(unreported);
      unreported = 0;
    }
    if (performance.now() - lastYield > 16) {
      await nextTask();
      lastYield = performance.now();
    }
    signal?.throwIfAborted();
  }
  for (const record of scanner.push(decoder.decode())) onNote(record);
  if (unreported) onBytes(unreported);
  signal?.throwIfAborted();
  const { incomplete, malformed, oversizedNote, oversizedMedia } = scanner;
  const noRecords = !seen && !malformed && !oversizedNote && nonempty;
  return { incomplete, malformed: malformed + Number(incomplete || noRecords), oversizedNote, oversizedMedia };
}
