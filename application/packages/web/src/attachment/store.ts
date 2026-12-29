import { mediaWipeSignal, onMediaWipe } from '../mediaWipe';
import type { AttachmentMeta, AttachmentSaveOptions, AttachmentStore, DecryptedAttachment } from '../attachmentStore';
import { drawablePicture } from '../avifDisplay';
import { isBlobDamaged } from '../blobDamaged';
import i18n from '../i18n';
import { getActiveSharedMedia, onSharedMediaReset } from '../image/sharedMediaBridge';
import { parseSharedMediaRef, SHARED_FILE_REF_PREFIX } from '../mediaRefs';
import { saveBlob, type SaveResult } from '../saveFile';

// ------------------------------------------------------------------
// Constants
// ------------------------------------------------------------------

export const FILE_URI_PREFIX = 'pn:file/';

// ------------------------------------------------------------------
// Rename requests from outside the editor
// ------------------------------------------------------------------

type RenameListener = (uuid: string) => void;
const renameListeners = new Set<RenameListener>();

/**
 * The most recent request, kept for a moment after it is made. A chip's node
 * view mounts asynchronously, so a request that arrives with the note - which
 * is how the Files pillar sends one - reaches no listener at all. The chip
 * claims it on mount instead.
 */
let pendingRename: { uuid: string; at: number } | null = null;

/** How long a request waits for its chip to appear. */
const RENAME_REQUEST_TTL_MS = 4000;

/**
 * Ask the chip holding `uuid` to open its rename field. The Files pillar's
 * Rename row opens the parent note and calls this, so the name is written
 * only by the chip inside the live editor: a list that rewrote the note body
 * would lose the race against a debounced edit still pending there.
 */
export function requestAttachmentRename(uuid: string) {
  pendingRename = { uuid, at: Date.now() };
  for (const listener of renameListeners) listener(uuid);
}

export function subscribeToRenameRequests(listener: RenameListener): () => void {
  renameListeners.add(listener);
  return () => { renameListeners.delete(listener); };
}

/** True once, for the chip a live request was aimed at. */
export function claimPendingRename(uuid: string | null): boolean {
  if (!uuid || !pendingRename || pendingRename.uuid !== uuid) return false;
  if (Date.now() - pendingRename.at > RENAME_REQUEST_TTL_MS) {
    pendingRename = null;
    return false;
  }
  pendingRename = null;
  return true;
}

// ------------------------------------------------------------------
// Single-active media playback (#1402)
// ------------------------------------------------------------------

let activeMediaPause: (() => void) | null = null;

/**
 * Claim the single active media playback slot and pause whichever audio or
 * video chip was playing before. Replacing `activeMediaPause` first keeps
 * the previous player's release hook from clearing the new owner.
 */
export function claimMediaPlayback(pause: () => void) {
  const prev = activeMediaPause;
  activeMediaPause = pause;
  if (prev && prev !== pause) prev();
}

export function releaseMediaPlayback(pause: () => void) {
  if (activeMediaPause === pause) activeMediaPause = null;
}

// ------------------------------------------------------------------
// Audio length
// ------------------------------------------------------------------

function fourCC(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

function readU64(dv: DataView, at: number): number {
  const hi = dv.getUint32(at);
  const lo = dv.getUint32(at + 4);
  if (hi === 0xffffffff && lo === 0xffffffff) return 0;
  return hi * 0x100000000 + lo;
}

function forEachMp4Box(
  bytes: Uint8Array,
  dv: DataView,
  start: number,
  end: number,
  visit: (type: string, body: number, boxEnd: number) => void,
) {
  let off = start;
  while (off + 8 <= end) {
    let size = dv.getUint32(off);
    const type = fourCC(bytes, off + 4);
    let hdr = 8;
    if (size === 1) {
      if (off + 16 > end) break;
      size = readU64(dv, off + 8);
      hdr = 16;
    } else if (size === 0) {
      size = end - off;
    }
    if (size < hdr || !Number.isSafeInteger(size) || off + size > end) break;
    visit(type, off + hdr, off + size);
    off += size;
  }
}

function mp4DurationFromBytes(bytes: Uint8Array): number {
  if (bytes.byteLength < 16) return 0;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const firstType = fourCC(bytes, 4);
  if (firstType !== 'ftyp' && firstType !== 'moov' && firstType !== 'free' && firstType !== 'wide' && firstType !== 'mdat') {
    return 0;
  }

  type TrackInfo = {
    timescale: number;
    mdhdDuration: number;
    sttsDuration: number;
    defaultSampleDuration: number;
    isAudio: boolean;
    hasFragments: boolean;
    fragSum: number;
    firstTfdt: number | null;
    maxEnd: number;
  };

  let mvhdTimescale = 0;
  let mvhdDuration = 0;
  let mehdDuration = 0;
  const tracks = new Map<number, TrackInfo>();
  let anyFragments = false;

  forEachMp4Box(bytes, dv, 0, bytes.byteLength, (type, body, boxEnd) => {
    if (type === 'moov') {
      forEachMp4Box(bytes, dv, body, boxEnd, (child, cBody, cEnd) => {
        if (child === 'mvhd') {
          const ver = bytes[cBody];
          if (ver === 0 && cBody + 20 <= cEnd) {
            mvhdTimescale = dv.getUint32(cBody + 12);
            const raw = dv.getUint32(cBody + 16);
            mvhdDuration = raw === 0xffffffff ? 0 : raw;
          } else if (ver === 1 && cBody + 32 <= cEnd) {
            mvhdTimescale = dv.getUint32(cBody + 20);
            mvhdDuration = readU64(dv, cBody + 24);
          }
        } else if (child === 'trak') {
          let trackId = 0;
          let timescale = 0;
          let mdhdDuration = 0;
          let sttsDuration = 0;
          let isAudio = false;
          forEachMp4Box(bytes, dv, cBody, cEnd, (tChild, tBody, tEnd) => {
            if (tChild === 'tkhd') {
              const ver = bytes[tBody];
              if (ver === 0 && tBody + 16 <= tEnd) trackId = dv.getUint32(tBody + 12);
              else if (ver === 1 && tBody + 24 <= tEnd) trackId = dv.getUint32(tBody + 20);
            } else if (tChild === 'mdia') {
              forEachMp4Box(bytes, dv, tBody, tEnd, (mChild, mBody, mEnd) => {
                if (mChild === 'mdhd') {
                  const ver = bytes[mBody];
                  if (ver === 0 && mBody + 20 <= mEnd) {
                    timescale = dv.getUint32(mBody + 12);
                    const raw = dv.getUint32(mBody + 16);
                    mdhdDuration = raw === 0xffffffff ? 0 : raw;
                  } else if (ver === 1 && mBody + 32 <= mEnd) {
                    timescale = dv.getUint32(mBody + 20);
                    mdhdDuration = readU64(dv, mBody + 24);
                  }
                } else if (mChild === 'hdlr' && mBody + 12 <= mEnd) {
                  isAudio = fourCC(bytes, mBody + 8) === 'soun';
                } else if (mChild === 'minf') {
                  forEachMp4Box(bytes, dv, mBody, mEnd, (minChild, minBody, minEnd) => {
                    if (minChild !== 'stbl') return;
                    forEachMp4Box(bytes, dv, minBody, minEnd, (sChild, sBody, sEnd) => {
                      if (sChild !== 'stts' || sBody + 8 > sEnd) return;
                      const count = dv.getUint32(sBody + 4);
                      if (sBody + 8 + count * 8 > sEnd) return;
                      for (let i = 0; i < count; i++) {
                        sttsDuration += dv.getUint32(sBody + 8 + i * 8) * dv.getUint32(sBody + 12 + i * 8);
                      }
                    });
                  });
                }
              });
            }
          });
          if (trackId && timescale > 0) {
            tracks.set(trackId, {
              timescale,
              mdhdDuration,
              sttsDuration,
              defaultSampleDuration: 0,
              isAudio,
              hasFragments: false,
              fragSum: 0,
              firstTfdt: null,
              maxEnd: 0,
            });
          }
        } else if (child === 'mvex') {
          forEachMp4Box(bytes, dv, cBody, cEnd, (xChild, xBody, xEnd) => {
            if (xChild === 'mehd') {
              const ver = bytes[xBody];
              if (ver === 0 && xBody + 8 <= xEnd) mehdDuration = dv.getUint32(xBody + 4);
              else if (ver === 1 && xBody + 12 <= xEnd) mehdDuration = readU64(dv, xBody + 4);
            } else if (xChild === 'trex' && xBody + 16 <= xEnd) {
              const track = tracks.get(dv.getUint32(xBody + 4));
              if (track) track.defaultSampleDuration = dv.getUint32(xBody + 12);
            }
          });
        }
      });
    } else if (type === 'moof') {
      forEachMp4Box(bytes, dv, body, boxEnd, (child, cBody, cEnd) => {
        if (child !== 'traf') return;
        let trackId = 0;
        let tfhdDefaultDuration: number | null = null;
        let tfdt: number | null = null;
        let trafDuration = 0;
        let hasRun = false;
        const runs: Array<{ body: number; end: number }> = [];

        forEachMp4Box(bytes, dv, cBody, cEnd, (fChild, fBody, fEnd) => {
          if (fChild === 'tfhd' && fBody + 8 <= fEnd) {
            const flags = (bytes[fBody + 1]! << 16) | (bytes[fBody + 2]! << 8) | bytes[fBody + 3]!;
            trackId = dv.getUint32(fBody + 4);
            let cur = fBody + 8;
            if (flags & 0x000001) cur += 8;
            if (flags & 0x000002) cur += 4;
            if ((flags & 0x000008) && cur + 4 <= fEnd) tfhdDefaultDuration = dv.getUint32(cur);
          } else if (fChild === 'tfdt') {
            const ver = bytes[fBody];
            if (ver === 0 && fBody + 8 <= fEnd) tfdt = dv.getUint32(fBody + 4);
            else if (ver === 1 && fBody + 12 <= fEnd) tfdt = readU64(dv, fBody + 4);
          } else if (fChild === 'trun' && fBody + 8 <= fEnd) {
            runs.push({ body: fBody, end: fEnd });
          }
        });

        const track = tracks.get(trackId);
        if (!track) return;
        const defaultDur = tfhdDefaultDuration ?? track.defaultSampleDuration;
        for (const run of runs) {
          const flags = (bytes[run.body + 1]! << 16) | (bytes[run.body + 2]! << 8) | bytes[run.body + 3]!;
          const count = dv.getUint32(run.body + 4);
          let cur = run.body + 8;
          if (flags & 0x000001) cur += 4;
          if (flags & 0x000004) cur += 4;
          const hasDuration = Boolean(flags & 0x000100);
          const entrySize = (hasDuration ? 4 : 0)
            + (flags & 0x000200 ? 4 : 0)
            + (flags & 0x000400 ? 4 : 0)
            + (flags & 0x000800 ? 4 : 0);
          if (hasDuration) {
            if (entrySize === 0 || cur + count * entrySize > run.end) continue;
            for (let i = 0; i < count; i++) trafDuration += dv.getUint32(cur + i * entrySize);
            hasRun = true;
          } else if (defaultDur > 0 && count > 0) {
            trafDuration += count * defaultDur;
            hasRun = true;
          }
        }
        if (!hasRun) return;
        anyFragments = true;
        track.hasFragments = true;
        track.fragSum += trafDuration;
        if (tfdt !== null) {
          if (track.firstTfdt === null || tfdt < track.firstTfdt) track.firstTfdt = tfdt;
          const endTime = tfdt + trafDuration;
          if (endTime > track.maxEnd) track.maxEnd = endTime;
        }
      });
    }
  });

  const mvhdSec = mvhdTimescale > 0 && mvhdDuration > 0 ? mvhdDuration / mvhdTimescale : 0;
  const mehdSec = mvhdTimescale > 0 && mehdDuration > 0 ? mehdDuration / mvhdTimescale : 0;
  const allTracks = Array.from(tracks.values());
  const candidates = allTracks.some((t) => t.isAudio) ? allTracks.filter((t) => t.isAudio) : allTracks;

  if (anyFragments) {
    let fragSec = 0;
    for (const track of candidates) {
      if (!track.hasFragments) continue;
      const span = track.firstTfdt !== null ? Math.max(track.fragSum, track.maxEnd - track.firstTfdt) : track.fragSum;
      const sec = (track.sttsDuration + span) / track.timescale;
      if (sec > fragSec) fragSec = sec;
    }
    const best = Math.max(fragSec, mehdSec, mvhdSec);
    return Number.isFinite(best) && best > 0 ? best : 0;
  }

  if (mvhdSec > 0) return Number.isFinite(mvhdSec) ? mvhdSec : 0;
  let mdhdSec = 0;
  for (const track of candidates) {
    const sec = track.mdhdDuration / track.timescale;
    if (sec > mdhdSec) mdhdSec = sec;
  }
  return Number.isFinite(mdhdSec) && mdhdSec > 0 ? mdhdSec : 0;
}

function oggDurationFromBytes(bytes: Uint8Array): number {
  if (bytes.byteLength < 47 || fourCC(bytes, 0) !== 'OggS' || bytes[4] !== 0) return 0;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const serial = dv.getUint32(14, true);
  const segCount = bytes[26]!;
  const payload = 27 + segCount;
  if (payload + 16 > bytes.byteLength) return 0;

  let sampleRate = 0;
  let preSkip = 0;
  if (
    bytes[payload] === 0x4f && bytes[payload + 1] === 0x70 && bytes[payload + 2] === 0x75 && bytes[payload + 3] === 0x73
    && bytes[payload + 4] === 0x48 && bytes[payload + 5] === 0x65 && bytes[payload + 6] === 0x61 && bytes[payload + 7] === 0x64
  ) {
    // OpusHead: granule clock is always 48 kHz (RFC 7845).
    sampleRate = 48000;
    preSkip = dv.getUint16(payload + 10, true);
  } else if (
    bytes[payload] === 0x01 && bytes[payload + 1] === 0x76 && bytes[payload + 2] === 0x6f && bytes[payload + 3] === 0x72
    && bytes[payload + 4] === 0x62 && bytes[payload + 5] === 0x69 && bytes[payload + 6] === 0x73
  ) {
    sampleRate = dv.getUint32(payload + 12, true);
  } else {
    return 0;
  }
  if (!sampleRate) return 0;

  const minScan = Math.max(0, bytes.byteLength - 131072);
  for (let i = bytes.byteLength - 27; i >= minScan; i--) {
    if (bytes[i] !== 0x4f || bytes[i + 1] !== 0x67 || bytes[i + 2] !== 0x67 || bytes[i + 3] !== 0x53 || bytes[i + 4] !== 0) continue;
    if (dv.getUint32(i + 14, true) !== serial) continue;
    const nSegs = bytes[i + 26]!;
    if (i + 27 + nSegs > bytes.byteLength) continue;
    let bodyLen = 0;
    for (let s = 0; s < nSegs; s++) bodyLen += bytes[i + 27 + s]!;
    if (i + 27 + nSegs + bodyLen > bytes.byteLength) continue;
    const lo = dv.getUint32(i + 6, true);
    const hi = dv.getUint32(i + 10, true);
    if ((lo === 0xffffffff && hi === 0xffffffff) || hi >= 0x80000000) continue;
    const granule = hi * 0x100000000 + lo;
    if (granule <= preSkip) continue;
    const sec = (granule - preSkip) / sampleRate;
    return Number.isFinite(sec) && sec > 0 ? sec : 0;
  }
  return 0;
}

/**
 * Compute exact playback length in seconds straight from MP4 (including
 * MediaRecorder fragmented MP4) or Ogg (Opus/Vorbis) bytes without decoding.
 * Returns 0 when the format is unrecognized or has no length metadata.
 */
export function audioDurationFromBytes(bytes: Uint8Array): number {
  if (bytes.byteLength < 16) return 0;
  return oggDurationFromBytes(bytes) || mp4DurationFromBytes(bytes);
}

/**
 * The playable length of an audio element in seconds, or 0 when the browser
 * will not say. An in-app recording has no header length (`duration` reads
 * Infinity); seeking far past the end makes the browser report it. Each seek
 * finishes before the next, as a player may drop one made mid-seek.
 */
export function resolveDuration(audio: HTMLAudioElement): Promise<number> {
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    return Promise.resolve(audio.duration);
  }
  return new Promise<number>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = async () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      audio.removeEventListener('durationchange', onDurationChange);
      await seekSettled(audio);
      try { audio.currentTime = 0; } catch { /* not seekable */ }
      await seekSettled(audio);
      resolve(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0);
    };
    const onDurationChange = () => {
      if (Number.isFinite(audio.duration)) void finish();
    };
    audio.addEventListener('durationchange', onDurationChange);
    timer = setTimeout(() => { void finish(); }, 1500);
    try {
      audio.currentTime = 1e101;
    } catch {
      void finish();
    }
  });
}

/** Resolves once a running seek ends (`seeked`), or after 1.5 s if it never says. */
function seekSettled(audio: HTMLAudioElement): Promise<void> {
  if (!audio.seeking) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      audio.removeEventListener('seeked', done);
      resolve();
    };
    const timer = setTimeout(done, 1500);
    audio.addEventListener('seeked', done);
  });
}

// ------------------------------------------------------------------
// Global store registry - set by NotesView when auth is ready
// ------------------------------------------------------------------

let _attachmentStore: AttachmentStore | null = null;

export function setAttachmentStore(store: AttachmentStore | null) {
  if (_attachmentStore !== store) replaceStore(store);
  _attachmentStore = store;
}

export function getAttachmentStore(): AttachmentStore | null {
  return _attachmentStore;
}

// The streaming module stays lazy. The preview ceiling applies to both stores.
function exceedsPreviewLimit(err: unknown) {
  return err instanceof Error && err.name === 'Format2TooLargeError';
}

/**
 * The chip's line for a read from the storage that failed: for an account
 * whose files are in its own storage, fig 9's "Your storage did not answer"
 * (the store's own message, "own storage: no-secret" say, is no sentence for
 * a person); otherwise the message as before.
 */
export function readError(err: unknown): string {
  if (exceedsPreviewLimit(err)) return i18n.t('media:attachment.previewTooLarge');
  if (getAttachmentStore()?.inOwnStorageNow()) return i18n.t('ownStorage:app.pictureUnreachable');
  return err instanceof Error ? err.message : i18n.t('media:attachment.downloadFailed');
}

/**
 * Fig 9's line for a picture of an account in its own storage that did not
 * open: "Your storage did not answer" when the read failed or the storage is
 * closed on this device, "Not uploaded yet" when it answered with nothing.
 * Null for an account in our store, which keeps "Image not found".
 */
export function ownPictureMiss(readFailed: boolean, error?: unknown): string | null {
  if (exceedsPreviewLimit(error)) return readError(error);
  const open = getAttachmentStore()?.ownStorageOpenNow() ?? null;
  if (open === null) return null;
  return !open || readFailed ? i18n.t('ownStorage:app.pictureUnreachable') : i18n.t('media:attachment.notUploaded');
}

/**
 * As loadAttachmentData, except that bytes which do not open throw
 * BlobDamagedError: the one failure a chip or a picture shows as damaged.
 */
export async function readAttachmentData(uuid: string): Promise<DecryptedAttachment | null> {
  if (uuid.startsWith(SHARED_FILE_REF_PREFIX)) {
    const ref = parseSharedMediaRef(uuid);
    const host = getActiveSharedMedia();
    if (!host || !ref) return null;
    const signal = mediaWipeSignal();
    const result = await host.readBlob(ref.blobId);
    if (!result || host !== getActiveSharedMedia() || signal.aborted) return null;
    const { bytes: data, ...meta } = result;
    return { data, meta };
  }
  const store = getAttachmentStore();
  if (!store) return null;
  try {
    return await store.getAttachment(uuid);
  } catch (err) {
    if (isBlobDamaged(err) || exceedsPreviewLimit(err)) throw err;
    // In the person's own storage a read that failed is no "not here": the
    // caller says the storage did not answer (fig 9). Our store keeps its null.
    if (store.inOwnStorageNow()) throw err;
    return null;
  }
}

/** A decrypted attachment, or null when it is neither here nor on the server. */
export async function loadAttachmentData(uuid: string): Promise<DecryptedAttachment | null> {
  return readAttachmentData(uuid).catch(() => null);
}

interface AttachmentHead {
  meta: AttachmentMeta;
  data: Uint8Array;
  totalBytes: number;
  truncated: boolean;
}

/**
 * Read up to `maxBytes` of an attachment's decrypted bytes. Uses the streaming
 * path when available so multi-gigabyte format 2 text or log files decrypt only
 * their opening chunk instead of buffering the whole file in RAM. Rethrows
 * BlobDamagedError so callers can show the damaged-file state.
 */
export async function loadAttachmentHead(uuid: string, maxBytes: number): Promise<AttachmentHead | null> {
  const shared = uuid.startsWith(SHARED_FILE_REF_PREFIX);
  const store = shared ? null : getAttachmentStore();
  if (store && typeof store.openAttachmentStream === 'function') {
    try {
      const stream = await store.openAttachmentStream(uuid);
      if (!stream) return null;
      const chunks: Uint8Array[] = [];
      let collected = 0;
      let truncated = false;
      for await (const chunk of stream.chunks) {
        if (chunk.byteLength === 0) continue;
        const room = maxBytes - collected;
        if (room <= 0) {
          truncated = true;
          break;
        }
        if (chunk.byteLength > room) {
          chunks.push(chunk.subarray(0, room));
          collected += room;
          truncated = true;
          break;
        }
        chunks.push(chunk);
        collected += chunk.byteLength;
        if (collected >= maxBytes) {
          truncated = (stream.meta.size || 0) > maxBytes;
          break;
        }
      }
      const data = chunks.length === 1 ? new Uint8Array(chunks[0]!) : new Uint8Array(collected);
      if (chunks.length > 1) {
        let off = 0;
        for (const c of chunks) {
          data.set(c, off);
          off += c.byteLength;
        }
      }
      const totalBytes = Math.max(stream.meta.size || 0, collected);
      return { meta: stream.meta, data, totalBytes, truncated: truncated || totalBytes > maxBytes };
    } catch (err) {
      if (isBlobDamaged(err)) throw err;
      return null;
    }
  }
  try {
    const ref = shared && parseSharedMediaRef(uuid);
    const host = ref && getActiveSharedMedia();
    if (ref && host && host.readHead) {
      const signal = mediaWipeSignal();
      const head = await host.readHead(ref.blobId, maxBytes);
      if (!head || host !== getActiveSharedMedia() || signal.aborted) return null;
      const { bytes: data, ...meta } = head;
      return { data, meta, totalBytes: meta.size, truncated: meta.size > data.length };
    }
    const att = shared ? await readAttachmentData(uuid) : await store?.getAttachment(uuid);
    if (!att) return null;
    const totalBytes = Math.max(att.meta.size || 0, att.data.byteLength);
    const truncated = att.data.byteLength > maxBytes || totalBytes > maxBytes;
    const data = att.data.byteLength > maxBytes ? new Uint8Array(att.data.subarray(0, maxBytes)) : new Uint8Array(att.data);
    return { meta: att.meta, data, totalBytes, truncated };
  } catch (err) {
    if (isBlobDamaged(err)) throw err;
    return null;
  }
}

/** Save a stored attachment directly to disk (streaming format 2 blobs without RAM buffering). */
export async function saveStoredAttachment(uuid: string, filename?: string, opts?: AttachmentSaveOptions): Promise<SaveResult | null> {
  if (uuid.startsWith(SHARED_FILE_REF_PREFIX)) {
    const ref = parseSharedMediaRef(uuid);
    const host = getActiveSharedMedia();
    if (ref && host?.saveToDisk) {
      const saved = await host.saveToDisk(ref.blobId, filename, opts);
      if (saved !== undefined) return saved;
      if (host !== getActiveSharedMedia()) return null;
    }
    const att = await readAttachmentData(uuid);
    if (!att || opts?.signal?.aborted) return null;
    return saveBlob(new Blob([att.data as BlobPart], { type: att.meta.mime }), filename || att.meta.name, opts?.signal ?? mediaWipeSignal());
  }
  const store = getAttachmentStore();
  if (!store) return null;
  return store.saveAttachmentToDisk(uuid, filename, opts);
}

/**
 * Attachment pictures as object URLs, kept for the session the way the
 * picture cache in EncryptedImage.tsx is, so a chip, a Files tile, a picture
 * placed from Files and the viewer that show one file decrypt it once.
 */
function attachmentCache() {
  return {
    urls: new Map<string, string>(),
    covers: new Map<string, PdfCoverImage>(),
    strips: new Map<string, string[]>(),
    coverDraws: new Map<string, Promise<PdfCoverImage>>(),
    stripDraws: new Map<string, Promise<string[]>>(),
  };
}

let privateCache = attachmentCache();
let sharedCache = attachmentCache();

function cacheFor(uuid: string) {
  if (uuid.startsWith(SHARED_FILE_REF_PREFIX)) return getActiveSharedMedia() ? sharedCache : null;
  return attachmentSessionCurrent() ? privateCache : null;
}

/**
 * An object URL for an attachment's bytes, or null when it is not here and
 * not on the server; bytes that do not open throw BlobDamagedError.
 * Typed by the stored MIME, because an SVG in an untyped blob does not draw.
 */
export async function readAttachmentUrl(uuid: string): Promise<string | null> {
  const cache = cacheFor(uuid);
  if (!cache) return null;
  const cached = cache.urls.get(uuid);
  if (cached) return cached;
  const att = await readAttachmentData(uuid);
  if (!att || cacheFor(uuid) !== cache) return null;
  const drawable = await drawablePicture(att.data);
  if (cacheFor(uuid) !== cache) return null;
  const existing = cache.urls.get(uuid);
  if (existing) return existing;
  const url = URL.createObjectURL(new Blob([drawable.bytes as BlobPart], { type: drawable.mime ?? (att.meta.mime || '') }));
  cache.urls.set(uuid, url);
  return url;
}

/** An object URL for an attachment's bytes, or null when it cannot be read. */
export async function loadAttachmentUrl(uuid: string): Promise<string | null> {
  return readAttachmentUrl(uuid).catch(() => null);
}

/** The cached URL, without reading anything. Lets a node view paint on its first frame. */
export function cachedAttachmentUrl(uuid: string): string | null {
  return cacheFor(uuid)?.urls.get(uuid) ?? null;
}

/** The attachment an object URL of this tab shows, or null. A paste of the
 *  browser's "Copy image" names that URL, and this turns it back into the
 *  stored file instead of a second copy. */
export function attachmentIdForUrl(url: string): string | null {
  for (const [ref, cached] of sharedCache.urls) if (cached === url) return ref;
  if (!attachmentSessionCurrent()) return null;
  for (const [uuid, cached] of privateCache.urls) if (cached === url) return uuid;
  return null;
}

/** A PDF's first page as a picture, with the document's page count. */
export type PdfCoverImage = { url: string; pages: number };

/**
 * The first page of a stored PDF, drawn once per session per file. pdf.js is
 * fetched by the first call. Rejects when the file cannot be read or opened,
 * and a failure is not remembered: the file may arrive with the next sync.
 */
export function loadPdfCover(uuid: string): Promise<PdfCoverImage> {
  const cache = cacheFor(uuid);
  if (!cache) return Promise.reject(new Error('missing'));
  return loadPdfPreview(uuid, cache.coverDraws, cache.covers, (pages, bytes) => pages.drawCover(bytes));
}

function loadPdfPreview<T extends PdfCoverImage | string[]>(
  uuid: string,
  draws: Map<string, Promise<T>>,
  cache: Map<string, T>,
  draw: (pages: typeof import('../PdfPages'), bytes: Uint8Array) => Promise<T>,
): Promise<T> {
  const started = cacheFor(uuid);
  let pending = draws.get(uuid);
  if (!pending) {
    pending = (async () => {
      const [pages, att] = await Promise.all([import('../PdfPages'), loadAttachmentData(uuid)]);
      if (!att || cacheFor(uuid) !== started) throw new Error('missing');
      // pdf.js takes ownership of the bytes it is given, so it gets a copy.
      const result = await draw(pages, new Uint8Array(att.data));
      if (cacheFor(uuid) !== started) {
        for (const url of Array.isArray(result) ? result : [result.url]) URL.revokeObjectURL?.(url);
        throw new Error('missing');
      }
      cache.set(uuid, result);
      return result;
    })();
    draws.set(uuid, pending);
    pending.catch(() => { if (draws.get(uuid) === pending) draws.delete(uuid); });
  }
  return pending;
}

/** The drawn cover, without reading anything. */
export function cachedPdfCover(uuid: string): PdfCoverImage | null {
  return cacheFor(uuid)?.covers.get(uuid) ?? null;
}

// A lock or store replacement can precede the editor's unmount.
const videoStops = new Set<() => void>();
export function onVideoWipe(stop: () => void) {
  videoStops.add(stop);
  return () => { videoStops.delete(stop); };
}

function revokeCache(cache: ReturnType<typeof attachmentCache>) {
  for (const url of cache.urls.values()) URL.revokeObjectURL?.(url);
  for (const { url } of cache.covers.values()) URL.revokeObjectURL?.(url);
  for (const strip of cache.strips.values()) for (const url of strip) URL.revokeObjectURL?.(url);
}

function clearSharedCache() {
  revokeCache(sharedCache);
  sharedCache = attachmentCache();
}
onSharedMediaReset(() => {
  clearSharedCache();
  for (const stop of videoStops) stop();
});
onMediaWipe(clearSharedCache);

function clearAttachmentUrlCache(): void {
  activeMediaPause = null;
  for (const stop of videoStops) stop();
  revokeCache(privateCache);
  privateCache = attachmentCache();
}
const replaceStore = onMediaWipe(clearAttachmentUrlCache);

function attachmentSessionCurrent(): boolean {
  if (!_attachmentStore?.ownershipLost?.()) return true;
  clearAttachmentUrlCache();
  return false;
}

export function loadPdfStrip(uuid: string, last: number): Promise<string[]> {
  const cache = cacheFor(uuid);
  if (!cache) return Promise.reject(new Error('missing'));
  return loadPdfPreview(uuid, cache.stripDraws, cache.strips, (pages, bytes) => pages.drawStrip(bytes, last));
}

export function cachedPdfStrip(uuid: string): string[] | null {
  return cacheFor(uuid)?.strips.get(uuid) ?? null;
}

export type AttachmentOptions = {
  plaintextOnly?: boolean;
  sharedMedia?: boolean;
  /**
   * Called with the new name after a chip is renamed. The editor decides
   * whether anything outside the document should follow; see the wiring in
   * `Editor.tsx`.
   */
  onRename: ((name: string) => void) | null;
  /**
   * Allow inline rename on the chip even when the host editor is read-only
   * (e.g. Vault View mode on an unlocked item, where dropzone/delete stay hidden).
   */
  allowRename?: boolean;
  /**
   * The note is one the Files pillar made. While it holds one file, that file
   * is the whole note and its name alone previews nothing, so a picture or a
   * PDF draws as a card with the file itself on it instead of a one-line
   * chip. A note of several files keeps its chips (`showsFileCard`).
   */
  filePreview: boolean;
};
