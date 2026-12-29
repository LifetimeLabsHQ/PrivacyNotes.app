import { useLayoutEffect, useState } from 'react';

export function clamp(lo: number, v: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function easeOutCubic(t: number): number {
  const u = 1 - clamp(0, t, 1);
  return 1 - u * u * u;
}

export function easeOutQuart(t: number): number {
  const u = 1 - clamp(0, t, 1);
  const u2 = u * u;
  return 1 - u2 * u2;
}

export function tweenInt(target: number, elapsed: number, startMs: number, durMs: number): number {
  if (durMs <= 0) return elapsed >= startMs ? Math.round(target) : 0;
  const t = clamp(0, (elapsed - startMs) / durMs, 1);
  return Math.round(target * easeOutQuart(t));
}

function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Shared deterministic clock for a slide. Settles immediately under reduced motion. */
export function useRewindClock(
  durationMs: number,
  runKey: string,
  continuous = false,
): { elapsed: number; progress: number; done: boolean; reduced: boolean } {
  const safeDur = Math.max(0, durationMs);
  const reduced = reducedMotion();
  const [state, setState] = useState<{ key: string; elapsed: number }>(() => ({
    key: runKey,
    elapsed: reduced || (!continuous && safeDur === 0) ? safeDur : 0,
  }));

  useLayoutEffect(() => {
    if (reduced || (!continuous && safeDur === 0)) return;
    setState({ key: runKey, elapsed: 0 });
    let raf = 0;
    let start = 0;
    let active = true;
    const tick = (now: number) => {
      if (!active) return;
      if (start === 0) start = now;
      const raw = now - start;
      const next = continuous ? raw : Math.min(safeDur, raw);
      setState({ key: runKey, elapsed: next });
      if (continuous || next < safeDur) schedule();
    };
    const schedule = () => {
      raf = requestAnimationFrame(tick);
    };
    schedule();
    return () => {
      active = false;
      cancelAnimationFrame(raf);
    };
  }, [safeDur, runKey, reduced, continuous]);

  const elapsed = reduced || (!continuous && safeDur === 0) ? safeDur : state.key === runKey ? state.elapsed : 0;
  const progress = safeDur === 0 ? 1 : clamp(0, elapsed / safeDur, 1);
  const done = reduced || safeDur === 0 || elapsed >= safeDur;
  return { elapsed, progress, done, reduced };
}
