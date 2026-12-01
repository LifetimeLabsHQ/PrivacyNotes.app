// The rotating typewriter lines: one engine for every surface that shows them.
// The app's loading screen and lock screen mount it through
// TypewriterRotation (LoadingScreen.tsx); the site footer mounts it through
// footerLines.ts, on the homepage (React) and on the static pages (the
// /footer-lines.js bundle). It is plain DOM with no framework and no i18n, so
// the static pages can run it, and a change to the rhythm or to an exit lands
// everywhere at once. Colors flow through CSS custom properties (--tw-accent,
// --tw-ink, --tw-muted, --tw-danger) with app theme defaults so every surface
// shares the same motion without duplicating keyframes.
//
// Lines are intentionally short so the typewriter never feels laborious on
// slow connections. The pool is shuffled per mount so nobody always sees the
// same first line. The lines live in the common catalog: `loading.lines`
// (every screen) and `loading.loadingOnly` (lines about loading).

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

// Cadence tuned for the waits users actually sit through (phrase
// sign-in, OAuth setup): a full type-hold-clear cycle on an average
// 34-char line is about 2.3 s. The clear is one of the six exits below.
const TYPE_MS = 30;
const HOLD_MS = 900;

// ── How a line leaves (every surface) ───────────────────────────
// Six short exits, none of them a letter-by-letter Backspace (which took a
// long line one to two seconds), each matched to what its line says (owner,
// 2026-10-22): select sweep and snap cut, luminous cipher beam that vaporizes
// behind it, kinetic word pullback, pinch-to-digest hex pill, cross-cut
// shredder slot, or ink redaction slash and wipe. With reduced motion every
// line uses select and delete without motion.

type Exit = 'select' | 'encrypt' | 'words' | 'hash' | 'shred' | 'strike';
/** The fallback when a catalog does not line up with the lists below. */
const RANDOM_EXITS: Exit[] = ['select', 'encrypt', 'words'];

/**
 * One exit per line, by position in the English `loading.lines` and
 * `loading.loadingOnly`, which every language keeps in the same order. A
 * language whose list has another length (an English edit not translated
 * yet) falls back to a random exit. `tests/typewriterPace.test.ts` holds the
 * lengths to the English catalog.
 *   encrypt: encryption, unreadable   hash: keys, math, checking
 *   shred: boring, dull, nothing found   strike: what we refuse (ads,
 *   tracking, ai, influencers)   words: writing, thinking, ideas
 *   select: personal, calm
 */
export const LINE_EXITS: Exit[] = [
  'hash', 'select', 'encrypt', 'select', 'encrypt', 'shred', 'strike', 'encrypt', 'shred', 'strike',
  'encrypt', 'strike', 'select', 'words', 'strike', 'words', 'hash', 'shred', 'strike', 'encrypt',
  'words', 'hash', 'select', 'shred', 'encrypt', 'select', 'strike', 'hash', 'encrypt', 'shred',
  'select', 'words', 'words', 'select', 'select', 'strike', 'words', 'words', 'strike',
];
export const LOADING_EXITS: Exit[] = [
  'encrypt', 'strike', 'select', 'hash', 'encrypt', 'encrypt', 'shred', 'encrypt', 'words',
  'words', 'hash', 'words', 'select', 'strike', 'select', 'words', 'hash', 'words',
];

const SELECT_HOLD_MS = 370;
const SELECT_CUT_MS = 140;
const SCAN_MS = 14;
const ENCRYPT_TRAIL = 9;
const SCAN_TAIL_MS = 210;
const WORD_POP_MS = 36;
const HASH_RATIOS = [0.68, 0.44, 0.28];
const HASH_FRAME_MS = 65;
const HASH_LENGTH = 8;
const HASH_HOLD_MS = 440;
const HASH_OUT_MS = 200;
const SHRED_OPEN_MS = 110;
const SHRED_PER_FRAME = 3;
const SHRED_FRAME_MS = 16;
const SHRED_FALL_MS = 260;
const SHRED_CLOSE_MS = 160;
const STRIKE_HOLD_MS = 440;
const STRIKE_WIPE_MS = 250;
const CIPHER = '#%&$@*+=<>/|{}[]01';
const HEX = '0123456789abcdef';

/**
 * Shared styles for the razor caret, ink character arrival, and all six exits.
 * Included verbatim in `FOOTER_LINES_CSS` for static pages and injected once
 * into `document.head` by `ensureTypewriterStyle()` for the app.
 */
export const TYPEWRITER_CSS = `.pn-tw-caret{display:inline;padding-inline-end:2px;margin-inline-start:2px;border-radius:2px;background:var(--tw-accent,rgb(var(--pn-accent)));box-shadow:0 0 8px color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 45%,transparent);transition:opacity 120ms ease}
.pn-tw-caret-blink{animation:pn-tw-breathe 1.05s cubic-bezier(.4,0,.2,1) infinite}
.pn-tw-caret-off{opacity:0;animation:none}
@keyframes pn-tw-breathe{0%,100%{opacity:1}50%{opacity:.12}}
.pn-tw-ink{display:inline;animation:pn-tw-ink-in 95ms cubic-bezier(.22,1,.36,1) both}
@keyframes pn-tw-ink-in{from{opacity:0;filter:blur(1.2px)}to{opacity:1;filter:blur(0)}}
.pn-tw-sel{display:inline-block;position:relative;padding:0 3px;border-radius:4px;transition:opacity 120ms ease,transform 130ms cubic-bezier(.4,0,1,1),filter 120ms ease}
.pn-tw-sel-bg{position:absolute;inset:-1px 0;border-radius:4px;background:color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 22%,transparent);border:1px solid color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 34%,transparent);transform-origin:right center;animation:pn-tw-sel-sweep 190ms cubic-bezier(.16,1,.3,1) both;pointer-events:none}
[dir=rtl] .pn-tw-sel-bg{transform-origin:left center}
.pn-tw-sel-txt{position:relative;z-index:1;color:var(--tw-ink,rgb(var(--pn-text)));transition:color 160ms ease}
.pn-tw-sel-cut{opacity:0;transform:scale(.95);filter:blur(2px)}
@keyframes pn-tw-sel-sweep{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.pn-tw-strike{display:inline-block;position:relative;clip-path:inset(-4px -4px -4px -4px);transition:clip-path 240ms cubic-bezier(.55,0,.2,1),transform 240ms cubic-bezier(.55,0,.2,1),opacity 200ms ease}
.pn-tw-strike-txt{display:inline-block;animation:pn-tw-strike-dim 220ms ease both}
.pn-tw-strike-bar{position:absolute;left:-3px;right:-3px;top:52%;height:1.75px;border-radius:2px;background:var(--tw-danger,rgb(var(--pn-danger)));transform-origin:left center;animation:pn-tw-strike-draw 230ms cubic-bezier(.22,1,.36,1) both}
[dir=rtl] .pn-tw-strike-bar{transform-origin:right center}
.pn-tw-strike-wipe{clip-path:inset(-4px -4px -4px 104%);transform:translateX(8px);opacity:0}
[dir=rtl] .pn-tw-strike-wipe{clip-path:inset(-4px 104% -4px -4px);transform:translateX(-8px)}
@keyframes pn-tw-strike-draw{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes pn-tw-strike-dim{to{opacity:.42;filter:blur(.35px)}}
.pn-tw-enc-ch{display:inline-block;white-space:pre;transition:opacity 210ms cubic-bezier(.4,0,1,1),transform 210ms cubic-bezier(.4,0,1,1),filter 210ms ease,color 90ms ease}
.pn-tw-enc-head{color:var(--tw-ink,rgb(var(--pn-text)));background:color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 28%,transparent);border-radius:3px;box-shadow:0 0 10px color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 50%,transparent);transform:translateY(-.5px)}
.pn-tw-enc-trail{color:var(--tw-accent,rgb(var(--pn-accent)));text-shadow:0 0 6px color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 35%,transparent)}
.pn-tw-enc-cipher{color:color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 72%,var(--tw-muted,rgb(var(--pn-text-muted))))}
.pn-tw-enc-gone{opacity:0;transform:translateY(-3px) scale(.88);filter:blur(2.5px)}
.pn-tw-hash{display:inline-flex;align-items:center;justify-content:center;position:relative;transition:letter-spacing 220ms cubic-bezier(.4,0,.2,1),opacity 190ms ease,transform 210ms cubic-bezier(.4,0,.2,1),filter 190ms ease}
.pn-tw-hash-pinch{letter-spacing:-.16em;color:var(--tw-accent,rgb(var(--pn-accent)))}
.pn-tw-hash-pill{letter-spacing:.04em;padding:1px 8px;border-radius:999px;border:1px solid color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 42%,transparent);background:color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 14%,transparent);color:var(--tw-ink,rgb(var(--pn-text)));font-size:.92em;overflow:hidden;animation:pn-tw-hash-lock 240ms cubic-bezier(.22,1,.36,1) both}
.pn-tw-hash-pill::after{content:"";position:absolute;inset:0;background:linear-gradient(105deg,transparent 20%,color-mix(in srgb,var(--tw-ink,rgb(var(--pn-text))) 22%,transparent) 50%,transparent 80%);transform:translateX(-120%);animation:pn-tw-hash-sheen 360ms cubic-bezier(.22,1,.36,1) 40ms forwards}
.pn-tw-hash-out{opacity:0;transform:scale(.86);filter:blur(3px)}
@keyframes pn-tw-hash-lock{0%{transform:scale(1.12);opacity:.7}100%{transform:scale(1);opacity:1}}
@keyframes pn-tw-hash-sheen{to{transform:translateX(120%)}}
.pn-tw-shred{display:inline-block;position:relative;padding-bottom:3px;clip-path:inset(-30% -8px 0px -8px)}
.pn-tw-shred-slot{position:absolute;left:-6px;right:-6px;bottom:0;height:1.5px;border-radius:2px;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--tw-ink,rgb(var(--pn-text))) 45%,transparent) 15%,color-mix(in srgb,var(--tw-ink,rgb(var(--pn-text))) 45%,transparent) 85%,transparent);transform:scaleX(0);opacity:0;transition:transform 160ms cubic-bezier(.22,1,.36,1),opacity 140ms ease}
.pn-tw-shred-slot-open{transform:scaleX(1);opacity:1}
.pn-tw-shred-ch{display:inline-block;white-space:pre;transition:transform 260ms cubic-bezier(.55,.05,.85,.25),opacity 220ms ease-in}
.pn-tw-shred-fed{opacity:0}
.pn-tw-word{display:inline-block;white-space:pre;vertical-align:bottom;transition:opacity 130ms ease-out,transform 140ms cubic-bezier(.4,0,1,1),filter 130ms ease-out}
.pn-tw-word-pop{color:var(--tw-ink,rgb(var(--pn-text)));background:color-mix(in srgb,var(--tw-accent,rgb(var(--pn-accent))) 16%,transparent);border-radius:3px}
.pn-tw-word-out{opacity:0;transform:translateX(-8px) scale(.92);filter:blur(2px)}
[dir=rtl] .pn-tw-word-out{transform:translateX(8px) scale(.92)}
@media (prefers-reduced-motion:reduce){.pn-tw-caret-blink,.pn-tw-ink,.pn-tw-sel-bg,.pn-tw-strike-txt,.pn-tw-strike-bar,.pn-tw-hash-pill,.pn-tw-hash-pill::after{animation:none!important}.pn-tw-caret,.pn-tw-sel,.pn-tw-strike,.pn-tw-enc-ch,.pn-tw-hash,.pn-tw-shred-slot,.pn-tw-shred-ch,.pn-tw-word{transition:none!important}}`;

/** Injects `TYPEWRITER_CSS` into `<head>` once per document (idempotent). */
export function ensureTypewriterStyle(): void {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.querySelector('style[data-pn-tw]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-pn-tw', '');
  style.textContent = TYPEWRITER_CSS;
  document.head.append(style);
}

type Line = { text: string; exit?: Exit };

/** The lines of one catalog key, each with its exit when the lengths agree. */
function withExits(lines: string[], exits: Exit[]): Line[] {
  return lines.map((text, i) => ({ text, exit: lines.length === exits.length ? exits[i] : undefined }));
}

/** The shuffled pool: `loading.lines`, plus `loading.loadingOnly` where a surface may say them. */
export function buildPool(lines: string[], loadingOnly: string[] = []): Line[] {
  return shuffle([...withExits(lines, LINE_EXITS), ...withExits(loadingOnly, LOADING_EXITS)]);
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function exitFor(line: Line | undefined): Exit {
  if (reducedMotion()) return 'select';
  return line?.exit ?? RANDOM_EXITS[Math.floor(Math.random() * RANDOM_EXITS.length)] ?? 'select';
}

function cipherChar(c: string): string {
  return c === ' ' ? ' ' : CIPHER[Math.floor(Math.random() * CIPHER.length)] ?? '#';
}

/** One cipher sign per letter, fixed for the whole scan; spaces stay, so the words keep their shape. */
export function cipherOf(line: string): string[] {
  return Array.from(line, cipherChar);
}

function hex(length: number): string {
  return Array.from({ length }, () => HEX[Math.floor(Math.random() * HEX.length)]).join('');
}

/** Sweeping cross-cut order (left-to-right with slight jitter) and gentle alternating tilts. */
function shredPlan(length: number): { order: number[]; tilt: number[] } {
  const weights = Array.from({ length }, (_, i) => i + (Math.random() * 5 - 2.5));
  const sorted = Array.from({ length }, (_, i) => i).sort((a, b) => (weights[a] ?? 0) - (weights[b] ?? 0));
  const rank: number[] = [];
  sorted.forEach((letter, k) => { rank[letter] = k; });
  const tilt = Array.from({ length }, (_, i) => (i % 2 === 0 ? 1 : -1) * (4 + Math.random() * 6));
  return { order: rank, tilt };
}

// ── The human rhythm (lock screen, site footer) ─────────────────
// Someone typing, not a machine: every key takes its own time, a word starts
// with a small hesitation, punctuation earns a breath, and now and then a
// key lands on its neighbour and is taken back. A line is read before it
// goes, longer lines longer.

/** Keys around each letter on a QWERTY board, for a believable slip. Letters
 *  outside this map (accents, other scripts) are never mistyped. */
const NEIGHBOURS: Record<string, string> = {
  q: 'wa', w: 'qes', e: 'wrd', r: 'etf', t: 'ryg', y: 'tuh', u: 'yij', i: 'uok', o: 'ipl', p: 'ol',
  a: 'qsz', s: 'adwx', d: 'sfec', f: 'dgrv', g: 'fhtb', h: 'gjyn', j: 'hkum', k: 'jli', l: 'ko',
  z: 'asx', x: 'zcs', c: 'xvd', v: 'cbf', b: 'vng', n: 'bmh', m: 'nj',
};
const TYPO_CHANCE = 0.033;

const between = (min: number, max: number) => min + Math.random() * (max - min);

/** How long the next key takes after `prev`. */
function keyDelay(prev: string, next: string): number {
  let ms = between(55, 150);
  if (prev === ' ') ms += between(40, 200);
  if (/[.,!?:;]/.test(prev)) ms += between(250, 480);
  if (next === ' ') ms = between(45, 95);
  if (Math.random() < 0.04) ms += between(300, 700);
  return ms;
}

// ── The engine ──────────────────────────────────────────────────

export type Typewriter = {
  setPaused(paused: boolean): void;
  setRunning(running: boolean): void;
  destroy(): void;
};

/**
 * Types the pool into `host`, line after line, until destroyed. `running`
 * false holds it before its next step (the loading screen's grace window, a
 * footer out of view). `paused` finishes the line on screen and stops there,
 * with a still caret. `human` swaps the even machine cadence for a person
 * typing (lock screen, owner 2026-10-22; site footer). `once` types every
 * line of the pool one time and stops on the last, with a still caret: a
 * surface that can stay up all night (the lock screen) must not animate all
 * night (issue #643, memory growth on Linux).
 */
export function mountTypewriter(host: HTMLElement, opts: {
  pool: Line[];
  human?: boolean;
  paused?: boolean;
  running?: boolean;
  once?: boolean;
}): Typewriter {
  ensureTypewriterStyle();
  const { pool, human = false, once = false } = opts;
  let paused = opts.paused ?? false;
  let running = opts.running ?? true;
  let lineIdx = 0;
  let text = '';
  let phase: 'typing' | 'holding' | 'exiting' = 'typing';
  // `once` reached the last line: it stays, and nothing moves any more.
  let done = false;
  // How the full line leaves, picked per line, and the frame it is on.
  let exit: Exit = 'select';
  let frame = 0;
  let shred: { order: number[]; tilt: number[] } = { order: [], tilt: [] };
  let cipher: string[] = [];
  let hashDigest = '';
  let wordTokens: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const lineEl = document.createElement('span');
  const caret = document.createElement('span');
  caret.setAttribute('aria-hidden', 'true');
  // An inline box around a word joiner, not an inline-block: an inline-block
  // is a break opportunity, so a line that just fit pushed the caret alone
  // onto the next row. The joiner keeps it on the last word's row.
  caret.textContent = '\u2060';
  host.replaceChildren(lineEl, caret);

  type BuiltMode = 'plain' | 'typing' | 'select' | 'strike' | 'encrypt' | 'hash' | 'shred' | 'words';
  let built: BuiltMode = 'plain';
  let builtFor = '';
  let typedShown = '';

  function hideCaret(leaving: boolean): boolean {
    if (!leaving) return false;
    if (exit === 'select') return frame >= 1;
    if (exit === 'words') return false;
    return true;
  }

  function render() {
    const leaving = !paused && phase === 'exiting' && text.length > 0;
    const busy = !paused && (phase === 'typing' || leaving);
    const caretHidden = hideCaret(leaving);
    const blink = !paused && !done && !caretHidden && (!busy || (!human && phase === 'holding'));
    caret.className = caretHidden
      ? 'pn-tw-caret pn-tw-caret-off'
      : blink
        ? 'pn-tw-caret pn-tw-caret-blink'
        : 'pn-tw-caret';

    // ── Typing & holding ────────────────────────────────────────
    if (!leaving) {
      if (paused || reducedMotion() || text.length === 0) {
        if (built !== 'plain' || lineEl.textContent !== text) {
          lineEl.className = '';
          lineEl.textContent = text;
          built = 'plain';
          typedShown = text;
        }
        return;
      }
      if (phase === 'holding' && built === 'typing' && typedShown === text) {
        return;
      }
      if (built !== 'typing') {
        lineEl.className = '';
        lineEl.replaceChildren();
        built = 'typing';
        typedShown = '';
      }
      // Sync character spans incrementally so only newly typed letters run the ink arrival.
      if (text.startsWith(typedShown)) {
        for (let i = typedShown.length; i < text.length; i++) {
          const ch = document.createElement('span');
          ch.className = 'pn-tw-ink';
          ch.textContent = text[i] ?? '';
          lineEl.append(ch);
        }
      } else if (typedShown.startsWith(text)) {
        while (lineEl.childNodes.length > text.length) lineEl.lastChild?.remove();
      } else {
        lineEl.replaceChildren(...Array.from(text, (c) => {
          const ch = document.createElement('span');
          ch.className = 'pn-tw-ink';
          ch.textContent = c;
          return ch;
        }));
      }
      typedShown = text;
      return;
    }

    // ── Exits ───────────────────────────────────────────────────
    if (exit === 'select') {
      if (built !== 'select' || builtFor !== text) {
        const wrap = document.createElement('span');
        wrap.className = 'pn-tw-sel';
        const bg = document.createElement('span');
        bg.className = 'pn-tw-sel-bg';
        const txt = document.createElement('span');
        txt.className = 'pn-tw-sel-txt';
        txt.textContent = text;
        wrap.append(bg, txt);
        lineEl.replaceChildren(wrap);
        built = 'select';
        builtFor = text;
      }
      const wrap = lineEl.firstElementChild as HTMLElement | null;
      if (wrap) wrap.className = frame >= 1 ? 'pn-tw-sel pn-tw-sel-cut' : 'pn-tw-sel';
      return;
    }

    if (exit === 'strike') {
      if (built !== 'strike' || builtFor !== text) {
        const wrap = document.createElement('span');
        wrap.className = 'pn-tw-strike';
        const txt = document.createElement('span');
        txt.className = 'pn-tw-strike-txt';
        txt.textContent = text;
        const bar = document.createElement('span');
        bar.className = 'pn-tw-strike-bar';
        wrap.append(txt, bar);
        lineEl.replaceChildren(wrap);
        built = 'strike';
        builtFor = text;
      }
      const wrap = lineEl.firstElementChild as HTMLElement | null;
      if (wrap) wrap.className = frame >= 1 ? 'pn-tw-strike pn-tw-strike-wipe' : 'pn-tw-strike';
      return;
    }

    if (exit === 'hash') {
      if (built !== 'hash' || builtFor !== text) {
        const wrap = document.createElement('span');
        wrap.className = 'pn-tw-hash pn-tw-hash-pinch';
        lineEl.replaceChildren(wrap);
        built = 'hash';
        builtFor = text;
      }
      const wrap = lineEl.firstElementChild as HTMLElement | null;
      if (!wrap) return;
      if (frame < HASH_RATIOS.length) {
        const len = Math.max(10, Math.floor(text.length * (HASH_RATIOS[frame] ?? 0.3)));
        wrap.className = 'pn-tw-hash pn-tw-hash-pinch';
        wrap.textContent = hex(len);
      } else if (frame === HASH_RATIOS.length) {
        wrap.className = 'pn-tw-hash pn-tw-hash-pill';
        wrap.textContent = hashDigest;
      } else {
        wrap.className = 'pn-tw-hash pn-tw-hash-pill pn-tw-hash-out';
      }
      return;
    }

    if (exit === 'encrypt') {
      if (built !== 'encrypt' || builtFor !== text) {
        lineEl.replaceChildren(...Array.from(text, (c) => {
          const letter = document.createElement('span');
          letter.className = 'pn-tw-enc-ch';
          letter.textContent = c;
          return letter;
        }));
        built = 'encrypt';
        builtFor = text;
      }
      const letters = lineEl.children;
      const chars = Array.from(text);
      for (let i = 0; i < chars.length; i++) {
        const letter = letters[i];
        if (!letter) continue;
        const orig = chars[i] ?? '';
        if (i === frame) {
          letter.className = 'pn-tw-enc-ch pn-tw-enc-head';
          letter.textContent = cipherChar(orig);
        } else if (i === frame - 1 || i === frame - 2) {
          letter.className = 'pn-tw-enc-ch pn-tw-enc-trail';
          letter.textContent = cipherChar(orig);
        } else if (i < frame - 2 && i >= frame - ENCRYPT_TRAIL) {
          letter.className = 'pn-tw-enc-ch pn-tw-enc-cipher';
          letter.textContent = cipher[i] ?? orig;
        } else if (i < frame - ENCRYPT_TRAIL) {
          letter.className = 'pn-tw-enc-ch pn-tw-enc-cipher pn-tw-enc-gone';
          letter.textContent = cipher[i] ?? orig;
        }
      }
      return;
    }

    if (exit === 'shred') {
      if (built !== 'shred' || builtFor !== text) {
        const box = document.createElement('span');
        box.className = 'pn-tw-shred';
        for (const c of Array.from(text)) {
          const letter = document.createElement('span');
          letter.className = 'pn-tw-shred-ch';
          letter.textContent = c;
          box.append(letter);
        }
        const slot = document.createElement('span');
        slot.className = 'pn-tw-shred-slot pn-tw-shred-slot-open';
        box.append(slot);
        lineEl.replaceChildren(box);
        built = 'shred';
        builtFor = text;
      }
      const box = lineEl.firstElementChild as HTMLElement | null;
      if (!box) return;
      const letters = box.children;
      const count = Array.from(text).length;
      const slot = letters[count] as HTMLElement | undefined;
      const batches = Math.ceil(count / SHRED_PER_FRAME);
      if (slot) {
        slot.className = frame <= batches ? 'pn-tw-shred-slot pn-tw-shred-slot-open' : 'pn-tw-shred-slot';
      }
      if (frame >= 1) {
        const dropped = frame * SHRED_PER_FRAME;
        for (let i = 0; i < count; i++) {
          const letter = letters[i] as HTMLElement | undefined;
          if (!letter) continue;
          if ((shred.order[i] ?? 0) < dropped) {
            letter.className = 'pn-tw-shred-ch pn-tw-shred-fed';
            letter.style.transform = `translateY(1.35em) rotate(${(shred.tilt[i] ?? 0).toFixed(1)}deg) scaleY(1.12)`;
          }
        }
      }
      return;
    }

    // words: kinetic Option+Backspace pullback
    if (built !== 'words' || builtFor !== text) {
      lineEl.replaceChildren(...wordTokens.map((tok) => {
        const w = document.createElement('span');
        w.className = 'pn-tw-word';
        w.textContent = tok;
        return w;
      }));
      built = 'words';
      builtFor = text;
    }
    const removed = Math.floor(frame / 2);
    const keep = wordTokens.length - removed;
    while (lineEl.children.length > keep) lineEl.lastElementChild?.remove();
    const active = lineEl.lastElementChild as HTMLElement | null;
    if (active) {
      active.className = frame % 2 === 0 ? 'pn-tw-word pn-tw-word-pop' : 'pn-tw-word pn-tw-word-out';
    }
  }

  function later(ms: number, step: () => void) {
    timer = setTimeout(() => {
      timer = undefined;
      step();
      render();
      schedule();
    }, ms);
  }

  function schedule() {
    clearTimeout(timer);
    timer = undefined;
    if (!running || pool.length === 0) return;
    const line = pool[lineIdx % pool.length];
    const current = line?.text ?? '';

    if (paused) {
      // A paused line reads whole, never cut mid-word.
      if (text !== current || phase !== 'holding') {
        text = current;
        phase = 'holding';
        render();
      }
      return;
    }

    if (phase === 'typing') {
      if (text === current) return later(0, () => { phase = 'holding'; });
      if (!human) return later(TYPE_MS, () => { text = current.slice(0, text.length + 1); });
      // A slip on screen (the text has left the line): notice it, take it back.
      if (!current.startsWith(text)) return later(between(180, 380), () => { text = text.slice(0, -1); });
      const next = current[text.length] ?? '';
      const prev = text[text.length - 1] ?? '';
      const around = NEIGHBOURS[next];
      if (around && text.length > 0 && Math.random() < TYPO_CHANCE) {
        const wrong = around[Math.floor(Math.random() * around.length)] ?? next;
        return later(keyDelay(prev, next), () => { text += wrong; });
      }
      return later(keyDelay(prev, next), () => { text += next; });
    }

    if (phase === 'holding') {
      if (once && lineIdx >= pool.length - 1) {
        done = true;
        render();
        return;
      }
      const read = human ? Math.min(1800 + current.length * 40, 4000) : HOLD_MS;
      return later(read, () => {
        const how = exitFor(line);
        if (how === 'shred') shred = shredPlan(Array.from(current).length);
        if (how === 'encrypt') cipher = cipherOf(current);
        if (how === 'hash') hashDigest = `0x${hex(HASH_LENGTH)}`;
        if (how === 'words') wordTokens = current.match(/\S+\s*/g) ?? [current];
        exit = how;
        frame = 0;
        phase = 'exiting';
      });
    }

    // exiting: the line leaves the way its exit says.
    if (text.length === 0) {
      return later(human ? 320 : 100, () => {
        frame = 0;
        lineIdx += 1;
        phase = 'typing';
      });
    }
    if (exit === 'select') {
      if (frame === 0) return later(SELECT_HOLD_MS, () => { frame = 1; });
      return later(SELECT_CUT_MS, () => { text = ''; });
    }
    if (exit === 'strike') {
      if (frame === 0) return later(STRIKE_HOLD_MS, () => { frame = 1; });
      return later(STRIKE_WIPE_MS, () => { text = ''; });
    }
    if (exit === 'encrypt') {
      const total = Array.from(text).length + ENCRYPT_TRAIL + 3;
      if (frame < total) return later(SCAN_MS, () => { frame += 1; });
      return later(SCAN_TAIL_MS, () => { text = ''; });
    }
    if (exit === 'hash') {
      if (frame < HASH_RATIOS.length) return later(HASH_FRAME_MS, () => { frame += 1; });
      if (frame === HASH_RATIOS.length) return later(HASH_HOLD_MS, () => { frame += 1; });
      return later(HASH_OUT_MS, () => { text = ''; });
    }
    if (exit === 'shred') {
      const batches = Math.ceil(Array.from(text).length / SHRED_PER_FRAME);
      if (frame === 0) return later(SHRED_OPEN_MS, () => { frame = 1; });
      if (frame < batches) return later(SHRED_FRAME_MS, () => { frame += 1; });
      if (frame === batches) return later(SHRED_FALL_MS, () => { frame += 1; });
      return later(SHRED_CLOSE_MS, () => { text = ''; });
    }
    // words: Option+Backspace pullback, accelerating word by word.
    const removed = Math.floor(frame / 2);
    if (frame % 2 === 0) return later(WORD_POP_MS, () => { frame += 1; });
    const stepMs = Math.max(46, (human ? 105 : 85) - removed * 14);
    if (removed + 1 < wordTokens.length) return later(stepMs, () => { frame += 1; });
    return later(stepMs, () => { text = ''; });
  }

  render();
  schedule();
  return {
    setPaused(next) {
      if (next === paused) return;
      paused = next;
      render();
      schedule();
    },
    setRunning(next) {
      if (next === running) return;
      running = next;
      schedule();
    },
    destroy() {
      clearTimeout(timer);
      running = false;
      host.replaceChildren();
    },
  };
}

/** Whether a set of lines starts paused: the device's saved choice under
 *  `key`, or with none, the reduced-motion setting. */
export function linesStartPaused(key: string): boolean {
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) return saved === '1';
  } catch {
    /* storage refused: fall through to the motion setting */
  }
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}
