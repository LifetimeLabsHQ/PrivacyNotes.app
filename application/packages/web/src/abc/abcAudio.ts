/**
 * Offline Web Audio API playback for ABC tunes using `abcjs`'s public
 * `TimingCallbacks` API. Makes zero network requests and loads no external
 * soundfonts, keeping playback private and functional offline.
 */
import { TimingCallbacks, type NoteTimingEvent, type TuneObject } from 'abcjs';

export type AbcPlayer = {
  start: () => void;
  stop: () => void;
  setLoop: (enabled: boolean) => void;
  dispose: () => void;
};

export type AbcPlayOptions = {
  /** Semitone shift (-12 to +12) matching visual transpose. */
  transpose?: number;
  /** Playback tempo multiplier (e.g. 0.5, 0.75, 1, 1.25, 1.5). */
  tempoScale?: number;
  /** Restart automatically when the tune ends. */
  loop?: boolean;
};

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/** Whether the current runtime supports offline Web Audio playback. */
export function supportsAbcAudio(): boolean {
  return getAudioContextCtor() !== null;
}

function midiToHz(pitch: number, cents = 0): number {
  return 440 * Math.pow(2, (pitch + cents / 100 - 69) / 12);
}

/**
 * Create a self-contained offline player for a rendered `TuneObject`.
 * Highlights active note SVG elements via `onHighlight` as they play.
 */
export function createAbcPlayer(
  tune: TuneObject,
  callbacks: {
    onPlayChange: (playing: boolean) => void;
    onHighlight: (elements: Element[]) => void;
  },
  options?: AbcPlayOptions,
): AbcPlayer {
  let ctx: AudioContext | null = null;
  let timer: TimingCallbacks | null = null;
  let loopTimer: number | null = null;
  let playing = false;
  let loopEnabled = Boolean(options?.loop);
  const transpose = options?.transpose && Number.isFinite(options.transpose)
    ? Math.max(-12, Math.min(12, Math.round(options.transpose)))
    : 0;
  const tempoScale = options?.tempoScale && Number.isFinite(options.tempoScale)
    ? Math.max(0.25, Math.min(2, options.tempoScale))
    : 1;
  const activeNodes = new Set<OscillatorNode>();

  function clearLoopTimer(): void {
    if (loopTimer !== null) {
      window.clearTimeout(loopTimer);
      loopTimer = null;
    }
  }

  function silenceAll(): void {
    for (const osc of activeNodes) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        /* oscillator already stopped */
      }
    }
    activeNodes.clear();
  }

  function playEvent(event: NoteTimingEvent): void {
    if (!ctx || !event.midiPitches || event.midiPitches.length === 0) return;
    const now = ctx.currentTime;
    const msPerMeasure = event.millisecondsPerMeasure || 2000;
    const count = event.midiPitches.length;
    const gainScale = Math.min(0.26, 0.42 / Math.max(1, Math.sqrt(count)));

    for (const note of event.midiPitches) {
      const duration = Math.max(0.08, Math.min(6, (note.duration * msPerMeasure) / 1000));
      const freq = midiToHz(note.pitch, note.cents ?? 0);
      if (!Number.isFinite(freq) || freq <= 0) continue;

      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.min(4800, freq * 5), now);

      const peak = gainScale * Math.max(0.2, Math.min(1, (note.volume || 80) / 100));
      const attack = Math.min(0.015, duration * 0.2);
      const release = Math.min(0.08, duration * 0.35);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + attack);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * 0.55), now + Math.max(attack + 0.01, duration - release));
      gain.gain.linearRampToValueAtTime(0.0001, now + duration);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      activeNodes.add(osc);
      osc.onended = () => {
        activeNodes.delete(osc);
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
      osc.start(now);
      osc.stop(now + duration + 0.015);
    }
  }

  let startSeq = 0;

  function stop(): void {
    startSeq++;
    clearLoopTimer();
    if (timer) {
      timer.stop();
      timer = null;
    }
    silenceAll();
    callbacks.onHighlight([]);
    if (playing) {
      playing = false;
      callbacks.onPlayChange(false);
    }
  }

  function beginPlayback(seq: number): void {
    if (seq !== startSeq) return;
    // Populate `midiPitches` on every parsed note element purely in memory
    // (no network requests, no soundfont loading) before starting TimingCallbacks.
    if (typeof tune.setUpAudio === 'function') {
      tune.setUpAudio(transpose !== 0 ? { midiTranspose: transpose } : {});
    }

    const baseBpm = typeof tune.getBpm === 'function' ? tune.getBpm() : 120;
    const qpm = tempoScale !== 1 ? Math.max(20, Math.round(baseBpm * tempoScale)) : undefined;

    playing = true;
    callbacks.onPlayChange(true);

    timer = new TimingCallbacks(tune, {
      ...(qpm ? { qpm } : {}),
      eventCallback(event) {
        if (!playing || seq !== startSeq) return;
        if (!event) {
          if (loopEnabled) {
            if (timer) {
              timer.stop();
              timer = null;
            }
            callbacks.onHighlight([]);
            loopTimer = window.setTimeout(() => {
              loopTimer = null;
              beginPlayback(seq);
            }, 180);
            return;
          }
          stop();
          return;
        }
        const els: Element[] = [];
        if (event.elements) {
          for (const group of event.elements) {
            for (const el of group) els.push(el);
          }
        }
        callbacks.onHighlight(els);
        playEvent(event);
      },
    });
    timer.start();
  }

  function start(): void {
    stop();
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;
    // On iOS Safari / WKWebView, mark the session as playback so audio plays
    // even when the hardware silent switch is on (matching `<audio>` playback).
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { audioSession?: { type: string } }) : null;
    if (nav?.audioSession) {
      try { nav.audioSession.type = 'playback'; } catch { /* unsupported */ }
    }
    if (!ctx || ctx.state === 'closed') {
      ctx = new Ctor();
    }
    const seq = ++startSeq;
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => beginPlayback(seq)).catch(() => {
        if (seq === startSeq) stop();
      });
      return;
    }
    beginPlayback(seq);
  }

  function setLoop(enabled: boolean): void {
    loopEnabled = enabled;
  }

  function dispose(): void {
    stop();
    if (ctx && ctx.state !== 'closed') {
      void ctx.close();
    }
    ctx = null;
  }

  return { start, stop, setLoop, dispose };
}
