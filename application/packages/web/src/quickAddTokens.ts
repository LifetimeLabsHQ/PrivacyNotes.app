import { foldForMatch } from './textMatch';
import { apos, strip, type EngineWords, type QuickAddWords } from './quickAddWords';

/**
 * A typed line cut into the tokens the parser reads: quoted text kept whole, a word of
 * a script with no spaces split into known pieces, a catalog phrase of several words made one.
 */

// ── Tokens ────────────────────────────────────────────────────────

/** `group`: the pieces of one typed word that a script without spaces split.
 *  `glued`: typed with no space before it, as the comma in `"Friday", party`. */
type Token = { raw: string; f: string; used: boolean; quoted: boolean; group?: number; glued?: boolean };

export function tokenize(input: string): Token[] {
  const out: Token[] = [];
  const re = /"([^"]*)"|“([^”]*)”|«([^»]*)»|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    const quoted = m[4] === undefined;
    const raw = quoted ? (m[1] ?? m[2] ?? m[3] ?? '') : m[4]!;
    const glued = m.index > 0 && !/\s/.test(input[m.index - 1]!);
    // "#school,": the comma is no part of the tag; it stays in the title.
    const tag = quoted ? null : /^(#[^\s#]*[^\s#.,;:!?])([.,;:!?]+)$/.exec(raw);
    if (tag) {
      out.push({ raw: tag[1]!, f: strip(tag[1]!), used: false, quoted, glued });
      out.push({ raw: tag[2]!, f: strip(tag[2]!), used: false, quoted, glued: true });
      continue;
    }
    out.push({ raw, f: quoted ? '' : strip(raw), used: false, quoted, glued });
  }
  return out;
}

/** The words of a line joined again: a piece of a word with no spaces, or a
 *  token typed glued to the one before, with no space between them. */
export function joinTokens(list: Token[]): string {
  return list.map((x, k) => (k > 0 && (x.glued || (x.group !== undefined && x.group === list[k - 1]!.group)) ? '' : ' ') + x.raw).join('').trim();
}

/** Scripts written without a space between words, and Korean, which glues
 *  a particle to its word ("20일까지"). */
export const NO_SPACE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}]/u;

const HANGUL_SYLLABLE = /^\p{Script=Hangul}$/u;

type Vocab = { words: Set<string>; maxLen: number; glue: string[]; phrases: string[][] };
const vocabCache = new WeakMap<QuickAddWords, WeakMap<EngineWords, Vocab>>();

/** Every word the parser knows in a language: what a word with no spaces is
 *  split into, and the catalog phrases of several words. */
function vocabOf(W: QuickAddWords, E: EngineWords): Vocab {
  let byEngine = vocabCache.get(W);
  if (!byEngine) vocabCache.set(W, (byEngine = new WeakMap()));
  let v = byEngine.get(E);
  if (v) return v;
  const catalog = Object.values(W).flat();
  const patterns = [...E.inDays, ...E.inWeeks, E.nextWeek].flat();
  // Skip #-glued patterns (e.g. zh-CN "#天后"): stripping "#" would add "天后"
  // to `words` and split "3天后" into ["3", "天后"] instead of ["3天", "后"].
  const words = new Set([
    ...catalog.filter((w) => !w.includes(' ')),
    ...E.weekdays.flat(), ...E.months.flat(), ...E.relative.keys(),
    ...patterns.filter((w) => !w.includes('#')),
    ...E.dayPeriods.am, ...E.dayPeriods.pm,
  ].filter(Boolean));
  // A word glued to a number: "31日", "30分", "3시", "10회".
  const glue = [...new Set([W.ordinal, W.minute, W.hour, W.day, W.week, W.month, W.year, W.times, W.oclock, E.dayPeriods.pm, E.dayPeriods.am].flat())].filter(Boolean);
  // The engine's own phrases too ("la setmana que ve"), so a catalog phrase
  // inside one ("que ve") does not break it.
  const engine = [...E.relative.keys(), E.nextWeek.join(' ')];
  const phrases = [...new Set([...engine, ...catalog].filter((w) => w.includes(' ')))].map((w) => w.split(' ')).sort((a, b) => b.length - a.length);
  v = { words, maxLen: Math.max(1, ...[...words].map((w) => w.length)), glue, phrases };
  byEngine.set(E, v);
  return v;
}

/**
 * A word with no spaces in known pieces: the fewest pieces, and on a tie the
 * longer last piece ("ทุก|วันศุกร์", every Friday, over "ทุกวัน|ศุกร์").
 * Null when a piece is unknown: a title word stays whole.
 */
function segment(s: string, v: Vocab): [number, number][] | null {
  const n = s.length;
  const best: ({ cost: number; from: number } | undefined)[] = [{ cost: 0, from: -1 }];
  for (let k = 0; k < n; k++) {
    const here = best[k];
    if (!here) continue;
    const ends: number[] = [];
    const digits = /^\d+/.exec(s.slice(k))?.[0].length ?? 0;
    if (digits) {
      ends.push(k + digits);
      for (const g of v.glue) if (s.startsWith(g, k + digits)) ends.push(k + digits + g.length);
    }
    // Korean writes words apart and glues only a particle: a lone syllable is
    // no piece, so "전화" stays a word and is not "before" and "Tuesday".
    for (let len = 1; len <= v.maxLen && k + len <= n; len++) {
      const w = s.slice(k, k + len);
      if (v.words.has(w) && !HANGUL_SYLLABLE.test(w)) ends.push(k + len);
    }
    for (const e of ends) {
      const cur = best[e];
      if (!cur || here.cost + 1 < cur.cost || (here.cost + 1 === cur.cost && k < cur.from)) best[e] = { cost: here.cost + 1, from: k };
    }
  }
  if (!best[n] || best[n]!.cost < 2) return null;
  const out: [number, number][] = [];
  for (let e = n; e > 0; e = best[e]!.from) out.unshift([best[e]!.from, e]);
  return out;
}

/**
 * Tokens as the parser reads them: a number and a Chinese or Japanese word
 * typed apart ("10 月") joined, a word of a script with no spaces split into
 * known pieces, and a catalog phrase of several words ("dia útil") made one.
 */
export function prepare(tokens: Token[], W: QuickAddWords, E: EngineWords): Token[] {
  const v = vocabOf(W, E);
  const joined: Token[] = [];
  for (const tk of tokens) {
    const prev = joined[joined.length - 1];
    if (prev && !prev.quoted && !tk.quoted && /^\d{1,4}$/.test(prev.f) && NO_SPACE.test(tk.f)
      && (E.months.some((l) => l.includes(prev.f + tk.f)) || W.ordinal.includes(tk.f) || W.month.includes(tk.f))) {
      joined[joined.length - 1] = { ...prev, raw: `${prev.raw} ${tk.raw}`, f: prev.f + tk.f };
    } else joined.push(tk);
  }
  const split: Token[] = [];
  let group = 0;
  for (const tk of joined) {
    if (tk.quoted || !NO_SPACE.test(tk.f)) { split.push(tk); continue; }
    // Fold letter by letter, so each piece maps back to the letters typed.
    const chars = Array.from(tk.raw);
    let folded = '';
    const at: number[] = [];
    let pos = 0;
    for (const c of chars) {
      const fc = foldForMatch(apos(c));
      for (let u = 0; u < fc.length; u++) at.push(pos);
      folded += fc;
      pos += c.length;
    }
    const body = folded.replace(/[.,]+$/, '');
    const pieces = segment(body, v);
    if (!pieces) { split.push(tk); continue; }
    group++;
    pieces.forEach(([a, b], k) => {
      const raw = tk.raw.slice(at[a]!, k === pieces.length - 1 ? tk.raw.length : at[b]!);
      split.push({ raw, f: strip(raw), used: false, quoted: false, group, glued: k === 0 ? tk.glued : undefined });
    });
  }
  const out: Token[] = [];
  for (let i = 0; i < split.length; i++) {
    const hit = split[i]!.quoted ? undefined : v.phrases.find((p) => p.every((w, k) => split[i + k] && !split[i + k]!.quoted && split[i + k]!.f === w));
    if (!hit) { out.push(split[i]!); continue; }
    const parts = split.slice(i, i + hit.length);
    out.push({ raw: parts.map((p) => p.raw).join(' '), f: hit.join(' '), used: false, quoted: false, glued: parts[0]!.glued });
    i += hit.length - 1;
  }
  return out;
}

/** Parse a compact duration token: `1h30m`, `1.5h`, `60m`, `2h`. */
export function parseCompactDuration(word: string): { minutes: number; canonical: string } | null {
  const w = word.toLowerCase();
  const hm = /^(\d{1,2})h(\d{1,2})m$/.exec(w);
  if (hm) {
    const minutes = Number(hm[1]) * 60 + Number(hm[2]);
    return minutes >= 1 && minutes <= 1440 ? { minutes, canonical: `${hm[1]}h${hm[2]}m` } : null;
  }
  const dec = /^(\d{1,2}\.\d{1,2})h$/.exec(w);
  if (dec) {
    const minutes = Math.round(Number(dec[1]) * 60);
    return minutes >= 1 && minutes <= 1440 ? { minutes, canonical: `${dec[1]}h` } : null;
  }
  const simple = /^(\d{1,4})(m|h)$/.exec(w);
  if (simple) {
    const n = Number(simple[1]);
    const minutes = simple[2] === 'h' ? n * 60 : n;
    return minutes >= 1 && minutes <= 1440 ? { minutes, canonical: `${n}${simple[2]}` } : null;
  }
  return null;
}

/** Parse an explicit shorthand duration: `t60m`, `t60m/t25m`, `30m/1h`, `=30m`, `~30m`, `1h30m`, `1.5h`.
 *  Bare `15h` / `60m` is handled AFTER `timeAt` (or when `allowBare` is true), so French/Portuguese
 *  clock times like `15h` always win as times before being considered a bare duration. */
export function parseShorthandDuration(rawWord: string, allowBare: boolean): { minutes: number; canonical: string } | null {
  // Super Productivity spent/estimate pair: `t60m/t25m`, `30m/1h`, `30m/`.
  if (rawWord.includes('/')) {
    const parts = rawWord.split('/');
    if (parts.length !== 2) return null;
    const stripT = (s: string) => s.replace(/^t(?=\d)/i, '');
    const left = parts[0] ? parseCompactDuration(stripT(parts[0])) : null;
    const right = parts[1] ? parseCompactDuration(stripT(parts[1])) : null;
    // Reject non-duration slashes like `3/1` or `12/24`.
    if ((parts[0] && !left) || (parts[1] && !right)) return null;
    return right ?? left;
  }
  const prefixed = /^[t=~](.+)$/i.exec(rawWord);
  if (prefixed) {
    const hit = parseCompactDuration(prefixed[1]!);
    if (hit) return hit;
  }
  // Compound `1h30m` and decimal `1.5h` are never clock times.
  if (/^\d{1,2}h\d{1,2}m$/i.test(rawWord) || /^\d{1,2}\.\d{1,2}h$/i.test(rawWord)) {
    return parseCompactDuration(rawWord);
  }
  return allowBare ? parseCompactDuration(rawWord) : null;
}

/** `@14h`, `@09h`, `@14h30`, `!09h`: Super Productivity / French clock hour right after `@` or `!`. */
export function parseClockH(word: string): string | null {
  const m = /^(\d{1,2})h(\d{2})?$/i.exec(word);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
