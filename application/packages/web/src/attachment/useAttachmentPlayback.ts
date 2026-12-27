import { useCallback, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { isBlobDamaged } from '../blobDamaged';
import { audioDurationFromBytes, claimMediaPlayback, getAttachmentStore, onVideoWipe, readError, releaseMediaPlayback, resolveDuration } from './store';

type PlaybackArgs = {
  uuid: string | null;
  mountedRef: RefObject<boolean>;
  playbackFailedMessage: string;
  setError: (msg: string | null) => void;
  setMissingRemote: (missing: boolean) => void;
  setDamaged: (damaged: boolean) => void;
};

/**
 * Audio and inline-video playback state for one attachment chip. Coordinates
 * single-active playback across chips (#1402) and floors audio duration from
 * container bytes so fragmented recordings seek smoothly (#1403).
 */
export function useAttachmentPlayback({
  uuid,
  mountedRef,
  playbackFailedMessage,
  setError,
  setMissingRemote,
  setDamaged,
}: PlaybackArgs) {
  const [playing, setPlaying] = useState(false);
  // Playback position and length, both in seconds. `duration` stays 0 until
  // a real length is known, which is what disables the slider.
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [formatUnsupported, setFormatUnsupported] = useState(false);
  const [openVideo, setOpenVideo] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  // A second tap during loading must not start a player the chip cannot stop.
  const loadingRef = useRef<AbortController | null>(null);
  const pausePlaybackRef = useRef<() => void>(() => {});

  const resetPlayer = useCallback(() => {
    releaseMediaPlayback(pausePlaybackRef.current);
    loadingRef.current?.abort();
    loadingRef.current = null;
    const audio = audioRef.current;
    audioRef.current = null;
    if (audio) {
      audio.onended = audio.ontimeupdate = audio.ondurationchange = null;
      audio.onerror = audio.oncanplaythrough = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    if (mountedRef.current) {
      setPlaying(false);
      setPosition(0);
      setDuration(0);
    }
  }, [mountedRef]);

  const pausePlayback = useCallback(() => {
    if (loadingRef.current) {
      resetPlayer();
      return;
    }
    if (audioRef.current) audioRef.current.pause();
    if (mountedRef.current) setPlaying(false);
  }, [mountedRef, resetPlayer]);
  pausePlaybackRef.current = pausePlayback;

  const pauseOnBackground = useCallback(() => {
    if (document.hidden && audioRef.current && playing) {
      releaseMediaPlayback(pausePlayback);
      audioRef.current.pause();
      setPlaying(false);
    }
  }, [playing, pausePlayback]);

  const fetchBlob = useCallback(async (): Promise<{ url: string; data: Uint8Array } | null> => {
    if (!uuid) return null;
    const store = getAttachmentStore();
    if (!store) return null;
    const attachment = await store.getAttachment(uuid);
    if (!attachment) return null;
    const mime = attachment.meta.mime || 'application/octet-stream';
    const blob = new Blob([attachment.data as BlobPart], { type: mime });
    return { url: URL.createObjectURL(blob), data: attachment.data };
  }, [uuid]);

  const mountVideo = useCallback((player: HTMLVideoElement) => {
    let active = true;
    const pauseVideo = () => { player.pause(); };
    const onPlay = () => claimMediaPlayback(pauseVideo);
    const onPause = () => releaseMediaPlayback(pauseVideo);
    const pauseHidden = () => { if (document.hidden) player.pause(); };
    const release = () => {
      active = false;
      releaseMediaPlayback(pauseVideo);
      player.removeEventListener('play', onPlay);
      player.removeEventListener('pause', onPause);
      player.removeEventListener('ended', onPause);
      document.removeEventListener('visibilitychange', pauseHidden);
      unsubscribe();
      if (!player.src) return;
      player.pause();
      URL.revokeObjectURL(player.src);
      player.removeAttribute('src');
      player.load();
    };
    const unsubscribe = onVideoWipe(() => { release(); setOpenVideo(null); });
    player.addEventListener('play', onPlay);
    player.addEventListener('pause', onPause);
    player.addEventListener('ended', onPause);
    document.addEventListener('visibilitychange', pauseHidden);
    void fetchBlob().then((fetched) => {
      const url = fetched?.url ?? null;
      if (!active) { if (url) URL.revokeObjectURL(url); return; }
      setMissingRemote(!url);
      if (!url) { setOpenVideo(null); return; }
      setDamaged(false);
      player.src = url;
      // If the device requires another tap after the read, its controls stay available.
      if (!document.hidden) {
        claimMediaPlayback(pauseVideo);
        void player.play().catch(() => { releaseMediaPlayback(pauseVideo); });
      }
    }, (err: unknown) => {
      if (!active) return;
      setOpenVideo(null);
      if (isBlobDamaged(err)) setDamaged(true);
      else setError(readError(err));
    });
    return release;
  }, [fetchBlob, setDamaged, setError, setMissingRemote]);

  const handlePlayPause = useCallback(async () => {
    if (loadingRef.current) return;
    if (playing && audioRef.current) {
      releaseMediaPlayback(pausePlayback);
      audioRef.current.pause();
      setPlaying(false);
      return;
    }
    if (audioRef.current && audioUrlRef.current) {
      claimMediaPlayback(pausePlayback);
      setPlaying(true);
      void audioRef.current.play().catch(() => {
        releaseMediaPlayback(pausePlayback);
        if (mountedRef.current) setPlaying(false);
      });
      return;
    }
    const attempt = new AbortController();
    loadingRef.current = attempt;
    claimMediaPlayback(pausePlayback);
    const current = () => mountedRef.current && !attempt.signal.aborted;
    setError(null);
    try {
      // A read that failed says so in words (fig 9), as Download does; a player that fails says it below.
      const fetched = await fetchBlob().catch((err: unknown) => { throw isBlobDamaged(err) ? err : new Error(readError(err)); });
      if (!current()) { if (fetched?.url) URL.revokeObjectURL(fetched.url); return; }
      if (!fetched) { releaseMediaPlayback(pausePlayback); setMissingRemote(true); return; }
      setMissingRemote(false);
      const { url, data } = fetched;
      const containerDuration = audioDurationFromBytes(data);
      if (containerDuration > 0) setDuration(containerDuration);
      audioUrlRef.current = url;
      const audio = document.createElement('audio');
      audio.preload = 'auto';
      audioRef.current = audio;
      // Fragmented recordings (e.g. MediaRecorder fMP4 on GStreamer) can report
      // only the first chunk's length and bump duration as fragments play. Keep
      // the full container length as a floor so the thumb never races or jumps.
      audio.ondurationchange = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration((known) => Math.max(known, containerDuration, audio.duration));
        }
      };
      await new Promise<void>((resolve, reject) => {
        attempt.signal.addEventListener('abort', () => resolve(), { once: true });
        audio.oncanplaythrough = () => resolve();
        audio.onerror = () => reject(new Error('format'));
        audio.src = url;
        audio.load();
      });
      if (!current() || audioRef.current !== audio) return;
      const probed = await resolveDuration(audio);
      if (!current() || audioRef.current !== audio) return;
      setDuration((known) => Math.max(known, containerDuration, probed));
      // Wire timeupdate/ended after probing so resolveDuration's seek-to-end
      // does not flash the thumb to 100% and back before playback starts.
      audio.onended = () => {
        releaseMediaPlayback(pausePlayback);
        setPlaying(false);
        setPosition(0);
      };
      audio.ontimeupdate = () => {
        if (audio.seeking) return;
        setPosition(audio.currentTime);
        setDuration((known) => (audio.currentTime > known ? audio.currentTime : known));
      };
      await audio.play();
      if (!current() || audioRef.current !== audio) return;
      setPlaying(true);
    } catch (err) {
      if (!current()) return;
      releaseMediaPlayback(pausePlayback);
      const msg = err instanceof Error ? err.message : '';
      if (isBlobDamaged(err)) setDamaged(true);
      else if (msg === 'format') { setFormatUnsupported(true); setError(null); }
      else { setError(msg || playbackFailedMessage); }
      setPlaying(false);
    } finally {
      if (loadingRef.current === attempt) loadingRef.current = null;
    }
  }, [playing, fetchBlob, mountedRef, pausePlayback, playbackFailedMessage, setDamaged, setError, setMissingRemote]);

  return {
    playing,
    position,
    setPosition,
    duration,
    audioRef,
    formatUnsupported,
    setFormatUnsupported,
    openVideo,
    setOpenVideo,
    resetPlayer,
    pauseOnBackground,
    mountVideo,
    handlePlayPause,
  };
}
