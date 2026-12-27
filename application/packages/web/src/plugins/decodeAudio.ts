import { nextTask } from '../nextTask';

/**
 * A recording as mono float PCM at the rate a plugin needs (16 kHz for Voice
 * to text, 48 kHz for Remove noise). WebAudio decodes the formats the platform
 * has (Linux through GStreamer); any other throws `audio-format`.
 */
export async function decodeAudio(bytes: ArrayBuffer, sampleRate: number, signal?: AbortSignal): Promise<Float32Array> {
  let decoded: AudioBuffer;
  try {
    decoded = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(bytes);
  } catch {
    throw new Error('audio-format');
  }
  signal?.throwIfAborted();
  // An hour at 48 kHz costs 691 MB per channel. The decoder already resamples
  // on most platforms, and its result belongs to this job alone.
  if (decoded.sampleRate === sampleRate && decoded.length === Math.ceil(decoded.duration * sampleRate)
    && (decoded.numberOfChannels === 1 || decoded.numberOfChannels === 2)) {
    const mono = decoded.getChannelData(0);
    if (decoded.numberOfChannels === 1) return mono;
    const right = decoded.getChannelData(1);
    const block = 1 << 20;
    for (let start = 0; start < mono.length; start += block) {
      if (start) await nextTask();
      signal?.throwIfAborted();
      const end = Math.min(start + block, mono.length);
      for (let i = start; i < end; i++) mono[i] = (mono[i]! + right[i]!) * 0.5;
    }
    return mono;
  }
  // Keep the browser's speaker downmix for surround sound or a different rate.
  const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * sampleRate)), sampleRate);
  const source = ctx.createBufferSource();
  source.buffer = decoded;
  source.connect(ctx.destination);
  source.start();
  return (await ctx.startRendering()).getChannelData(0);
}

/**
 * The longest recording Voice to text takes, on every engine: the Apple
 * plugin's own limit (`MAX_PCM` in `apple-ml/src/lib.rs`). An hour of 16 kHz
 * mono float is about 230 MB before any copy.
 */
export const MAX_AUDIO_S = 3600;

/** How long the browser waits for a recording's header before the length counts as unknown. */
const METADATA_MS = 3000;

/**
 * A recording's length in seconds from its header, read by an audio
 * element without decoding the sound; 0 when the platform will not say.
 */
export async function audioSeconds(bytes: Uint8Array, type: string): Promise<number> {
  const { audioDurationFromBytes, resolveDuration } = await import('../EncryptedAttachment');
  const fromContainer = audioDurationFromBytes(bytes);
  if (fromContainer > 0) return fromContainer;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const audio = new Audio();
  try {
    audio.preload = 'metadata';
    const ready = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), METADATA_MS);
      audio.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve(true);
      };
      audio.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      audio.src = url;
    });
    if (!ready) return 0;
    // A file with no length in its header (MediaRecorder's) is scanned to its end.
    return await resolveDuration(audio);
  } finally {
    audio.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}
