import { useCallback, useLayoutEffect, useRef } from 'react';
import { recordingStamp } from './formatDuration';

export const MAX_RECORDING_SECONDS = 15 * 60;

type Take = { stop: (discard: boolean) => void };

export function useVoiceRecorder() {
  const active = useRef<Take | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.stop(true);
    };
  }, []);

  const stop = useCallback((discard = false) => active.current?.stop(discard), []);
  const start = useCallback(async (
    tick: (seconds: number) => void,
    finish: (file: File | null, seconds: number) => void,
    failed: () => void,
    fallbackMime: string,
  ) => {
    if (!mounted.current || active.current) return;
    let stream: MediaStream | undefined;
    let recorder: MediaRecorder | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let seconds = 0;
    const chunks: Blob[] = [];
    const release = () => {
      if (active.current === take) active.current = null;
      clearInterval(timer);
      if (recorder) {
        recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
        if (recorder.state !== 'inactive') {
          try { recorder.stop(); } catch { /* Release the stream even if the recorder failed. */ }
        }
      }
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
    };
    const fail = () => {
      const current = active.current === take;
      release();
      if (current) failed();
    };
    const take: Take = {
      stop(discard) {
        if (discard) release();
        else if (recorder && recorder.state !== 'inactive') {
          clearInterval(timer);
          try { recorder.stop(); } catch { fail(); }
        }
      },
    };
    // Reserve the take before the permission prompt. A late grant still owns its tracks.
    active.current = take;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
      });
      if (active.current !== take) return release();
      const mimeType = ['audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m));
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      recorder.ondataavailable = (e) => {
        if (active.current === take && e.data.size) chunks.push(e.data);
      };
      recorder.onerror = fail;
      recorder.onstop = () => {
        if (active.current !== take) return;
        const type = recorder?.mimeType || fallbackMime;
        release();
        const ext = type.includes('mp4') ? 'm4a' : 'ogg';
        const file = new File(chunks, `recording-${recordingStamp(new Date())}.${ext}`, { type });
        finish(file.size ? file : null, seconds);
      };
      recorder.start(1000);
      timer = setInterval(() => {
        tick(++seconds);
        if (seconds >= MAX_RECORDING_SECONDS) take.stop(false);
      }, 1000);
      tick(0);
    } catch {
      fail();
    }
  }, []);
  return { start, stop };
}
