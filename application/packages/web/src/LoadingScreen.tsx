import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildPool, ensureTypewriterStyle, mountTypewriter, type Typewriter } from './typewriter';

// Full-screen loading state: a blinking caret typing through on-brand
// one-liners, instead of a spinner. Rhythm, exits and line pool live in
// ./typewriter, the engine the lock screen and site footer share.

// Nothing paints for the first GRACE_MS of a loading session. Suspense churns
// this component (mount, unmount, remount 1 ms later), so the clock lives at
// module scope: liveCount only drops to a real zero once nothing has been
// mounted for SESSION_GAP_MS. No minimum display time, since holding the
// screen made the app feel slow; the fade-in softens a session that ends just
// after GRACE_MS.
const GRACE_MS = 400;
const SESSION_GAP_MS = 400;

let sessionStart = 0;
let liveCount = 0;
let idleTimer: number | undefined;

// Types a single fixed line once, then holds with the blinking caret.
// Used by overlays that show one known message (e.g. the sign-out
// screen) so they match the loading screen's feel. Deliberately slower
// than the login rotation's TYPE_MS (./typewriter): with one short line and nothing
// following, that cadence reads as a blink rather than typing.
const SINGLE_LINE_TYPE_MS = 60;

export function TypewriterLine({ text }: { text: string }) {
  const [len, setLen] = useState(0);
  const all = Array.from(text);

  useEffect(() => { ensureTypewriterStyle(); }, []);

  useEffect(() => {
    if (len >= all.length) return;
    const t = setTimeout(() => setLen(len + 1), SINGLE_LINE_TYPE_MS);
    return () => clearTimeout(t);
  }, [len, all.length]);

  const chars = all.slice(0, len);
  const done = len >= all.length;

  return (
    <div className="font-mono text-body text-pn-muted select-none">
      <span>
        {chars.map((c, i) => (
          <span key={i} className="pn-tw-ink">{c}</span>
        ))}
      </span>
      <span
        className={done ? 'pn-tw-caret pn-tw-caret-blink' : 'pn-tw-caret'}
        aria-hidden="true"
      >
        {'\u2060'}
      </span>
    </div>
  );
}

/**
 * The rotating typewriter: shuffled `loading.lines` run by the shared engine
 * in ./typewriter. `running` false holds it before its first letter (the grace
 * window). `paused` finishes the line and stops with a still caret; `human`
 * swaps the even machine cadence for a person typing (both for the lock screen).
 */
export function TypewriterRotation({ running = true, paused = false, human = false, once = false, loading = false }: {
  running?: boolean;
  paused?: boolean;
  human?: boolean;
  /** Every line one time, then the last one stays (the lock screen). */
  once?: boolean;
  /** Also the lines about loading, opening or decrypting
   *  (`loading.loadingOnly`), which only the loading screen can say truthfully;
   *  the lock screen leaves them out. */
  loading?: boolean;
}) {
  const { t } = useTranslation('common');
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Typewriter | null>(null);

  // Mounted once with the lines of the moment; `paused` and `running` follow below.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const list = (key: string) => {
      const value = t(key, { returnObjects: true });
      return Array.isArray(value) ? (value as string[]) : [];
    };
    engine.current = mountTypewriter(el, {
      pool: buildPool(list('loading.lines'), loading ? list('loading.loadingOnly') : []),
      human,
      paused,
      running,
      once,
    });
    return () => {
      engine.current?.destroy();
      engine.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one pool per mount, like the shuffle
  }, []);
  useEffect(() => { engine.current?.setPaused(paused); }, [paused]);
  useEffect(() => { engine.current?.setRunning(running); }, [running]);

  return <div ref={host} className="font-mono text-body text-pn-muted select-none" />;
}

export function LoadingScreen({ inline = false }: { inline?: boolean } = {}) {
  const [visible, setVisible] = useState(false);

  // Grace window, shared across every mount in the same loading session.
  useEffect(() => {
    window.clearTimeout(idleTimer);
    if (liveCount === 0 && sessionStart === 0) sessionStart = performance.now();
    liveCount += 1;

    const elapsed = performance.now() - sessionStart;
    let showTimer: number | undefined;
    if (elapsed >= GRACE_MS) setVisible(true);
    else showTimer = window.setTimeout(() => setVisible(true), GRACE_MS - elapsed);

    return () => {
      window.clearTimeout(showTimer);
      liveCount -= 1;
      if (liveCount === 0) {
        idleTimer = window.setTimeout(() => { sessionStart = 0; }, SESSION_GAP_MS);
      }
    };
  }, []);

  const inner = (
    <div className={`transition-opacity duration-150 ${visible ? 'opacity-100' : 'opacity-0'}`}>
      <TypewriterRotation running={visible} loading />
    </div>
  );

  if (inline) {
    return <div className="flex justify-center py-8">{inner}</div>;
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-surface-0">
      {inner}
    </div>
  );
}
