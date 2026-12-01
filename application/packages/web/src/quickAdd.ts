import { foldForMatch } from './textMatch';
import { shiftDay, weekdayOf, dayNumber, parseTimeText, minutesOf, timeFromMinutes, nextOccurrence, scheduleOf, MAX_ALERTS, type Alert, type Repeat } from './schedule';
import type { TaskPriority } from './taskPrioritySyntax';

/**
 * Quick add: a title with a day, a span, a time, a range, a duration, a
 * repeat, an end, alerts, a priority, a folder, a tag, a space and a type read
 * out of the typed words. Two sources of words, both folded the same way: the
 * engine's own (weekday and month names, today, tomorrow, next week, in N days,
 * from `Intl`, in every language) and one small catalog per language
 * (`quickAdd.json`). Also understands quick-add shorthands from popular task
 * and notes apps (`@13:00`, `t60m`, `=30m`, `~30m`, `+Folder`, `!fri`, `^fri`,
 * `{fri}`, `due:fri`, `p1`, `!high`, `(A)`, `ev fri`, `tom`) and records their
 * plain-words equivalent so Ninja can gently teach its no-syntax language.
 * Text in quotes is never read; a bare number is never a day; a month name
 * alone is never a date; everything read leaves the title, and the rest is the
 * title. Pure: the caller hands in the words, the locale and today.
 * Spec: docs/internal/specs/calendar-pillar-spec.md (step 8)
 */

export type QuickAddType = 'event' | 'note' | 'task' | 'journal';
export type QuickAddPartKind = 'date' | 'span' | 'time' | 'duration' | 'repeat' | 'alert' | 'priority' | 'tag' | 'folder' | 'space' | 'type';

export type QuickAddPart = {
  kind: QuickAddPartKind;
  text: string;
  /** True when the token used external app shorthand (`@13:00`, `t60m`, `!high`, etc.). */
  shorthand?: boolean;
  /** Plain-words Ninja equivalent shown as a gentle hint when `shorthand` is true. */
  plain?: string;
};

export type QuickAdd = {
  title: string;
  type: QuickAddType | null;
  day?: string;
  end?: string;
  time?: string;
  timeEnd?: string;
  repeat?: Repeat;
  alerts: Alert[];
  priority?: TaskPriority;
  tags: string[];
  folderId: string | null;
  space: 'work' | 'personal' | null;
  /** What was read, in the order typed, with the text it came from. */
  parts: QuickAddPart[];
  /** The day is a date typed with no year ("oct 1", "10/1"), read as the next
   *  time it comes; a jump to that day may want the nearer, past one. */
  guessedYear?: boolean;
};

/**
 * Plain-words translation for any external shorthand tokens in a parsed query
 * (e.g. `@13:00 t60m` -> `13:00 for 60m`). Null when no shorthand was typed,
 * so plain-words users never see extra hints.
 */
export function plainWordsHint(parsed: QuickAdd): string | null {
  const translated = parsed.parts.filter((p) => p.shorthand && p.plain).map((p) => p.plain!);
  return translated.length ? translated.join(' ') : null;
}

/**
 * Swap recognized shorthand tokens inside `query` for their plain-words
 * equivalents, preserving everything else (including a leading `+`).
 */
export function replaceShorthandWithPlain(query: string, parsed: QuickAdd): string {
  let out = query;
  for (const part of parsed.parts) {
    if (!part.shorthand || !part.plain) continue;
    const escaped = part.text.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    const re = new RegExp(`(^|[\\s+])(${escaped})(?=$|[\\s,;.!?])`, 'u');
    const m = re.exec(out);
    if (m) {
      const at = m.index + m[1]!.length;
      out = `${out.slice(0, at)}${part.plain}${out.slice(at + m[2]!.length)}`;
    }
  }
  return out;
}

/** The catalog words, each a list of folded alternatives. */
export type QuickAddWords = Record<
  'every' | 'weekday' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'until' | 'for' | 'at' | 'from' | 'to' | 'next'
  | 'this' | 'last' | 'other' | 'noon' | 'midnight' | 'tonight' | 'dayAfter'
  | 'before' | 'alert' | 'oclock' | 'on' | 'and' | 'task' | 'journal' | 'note' | 'event' | 'minute' | 'hour' | 'day'
  | 'week' | 'month' | 'year' | 'times' | 'ordinal' | 'work' | 'personal'
  /** Before an amount of days or weeks ("in 3 days"), or after it where the language puts it there. */
  | 'in'
  /** Typed first with a space, it opens the quick add in the switcher, as "+" does. */
  | 'add'
  /** "this weekend" (its Saturday), "end of month" (its last day). */
  | 'weekend' | 'endOfMonth'
  /** A part of the day after a day or "this": "tomorrow morning", "this evening". */
  | 'morning' | 'afternoon' | 'evening'
  /** Every 2 weeks ("biweekly", "fortnightly") and every 3 months ("quarterly"). */
  | 'biweekly' | 'quarterly'
  /** "half past 3": 30 minutes after the hour. */
  | 'halfPast'
  /** Number words before a unit, in order from one, one word each ("every two weeks"). */
  | 'numbers'
  /** A word that counts as one before a unit: "in a week". */
  | 'a',
  string[]
>;

/** First raw (unfolded) catalog word per key, for localized plain-words hints. */
const rawWordsCache = new WeakMap<QuickAddWords, Partial<Record<keyof QuickAddWords, string>>>();
/** Raw (unfolded) localized relative-day words ("today", "tomorrow") from Intl. */
const rawRelCache = new WeakMap<EngineWords, { today?: string; tomorrow?: string }>();

/** The catalog's comma lists, split and folded. English fills a missing word. */
export function readWords(catalog: Record<string, string> | undefined, english: Record<string, string>): QuickAddWords {
  const out = {} as QuickAddWords;
  const rawFirst: Partial<Record<keyof QuickAddWords, string>> = {};
  for (const key of Object.keys(english) as (keyof QuickAddWords)[]) {
    const raw = catalog?.[key] || english[key] || '';
    const parts = raw.split(',');
    const first = parts[0]?.trim();
    if (first) rawFirst[key] = first;
    out[key] = parts.map((w) => foldForMatch(apos(w)).trim()).filter(Boolean);
  }
  rawWordsCache.set(out, rawFirst);
  return out;
}

/** The words the engine names in a language: weekdays, months, relative days. */
export type EngineWords = {
  weekdays: string[][];
  /** The same names with their accents, which tell apart two names that fold
   *  alike (Slovak "št" Thursday and "st" Wednesday). */
  weekdaysExact: string[][];
  months: string[][];
  /** Offset in days to the folded phrase: -1, 0, 1, 2. */
  relative: Map<string, number>;
  /** "next week" as the engine writes it. */
  nextWeek: string[];
  /** "in N days" as patterns of folded words with `#` for the number, one
   *  per plural form the language writes ("za 2 dny", "za 5 dní"). */
  inDays: string[][];
  inWeeks: string[][];
  /** The long weekday names alone, folded: the ones a plural, a case ending
   *  or a stem may change ("fridays", "cuması", "пятницу"). */
  weekdaysLong: string[][];
  /** Endings a long weekday name takes in this language, folded. */
  weekdayEndings: string[];
  /** Stems with case endings, for a language that declines its weekday
   *  names: each weekday's stems and the endings they take. */
  weekdayStems: { stems: string[][]; endings: string[] };
  /** The language's words for morning and afternoon on a 12-hour clock ("午後", "오후"). */
  dayPeriods: { am: string[]; pm: string[] };
  /** The number comes before its word ("3 日後", "3 gün sonra"): the language
   *  puts "for", "in", "until" and "every" after what they govern. */
  postposed: boolean;
  /** Day first or month first, for a date in digits. */
  order: 'dmy' | 'mdy' | 'ymd';
};

/**
 * Endings a weekday name takes, per language, folded as the parser folds:
 * Swedish "fredagen", Turkish "cuması". A language that declines its names
 * by case swaps the ending for another, so it has a stem table instead.
 */
const WEEKDAY_ENDINGS: Record<string, string[]> = {
  sv: ['en', 'ar', 'arna'],
  tr: ['si', 'su', 'ya', 'ye', 'da', 'de', 'ta', 'te', 'dan', 'den', 'lari', 'leri'],
};
/** Case endings for the stem of a weekday name: Czech "sobotu", Polish
 *  "piątku", Russian "пятницу", Ukrainian "кожної п'ятниці". */
const WEEKDAY_CASES: Record<string, string[]> = {
  cs: ['u', 'y', 'i', 'e', 'ku', 'ka'],
  sk: ['u', 'y', 'i', 'e', 'ku', 'ka'],
  pl: ['e', 'y', 'i', 'ku', 'ki', 'ach', 'ami'],
  ru: ['у', 'ю', 'ы', 'е', 'а', 'я', 'ам', 'ям', 'ах', 'ях'],
  uk: ['у', 'ю', 'і', 'и', 'а', 'ка', 'га', 'ам', 'ям'],
};
/** A word a weekday name starts with that a speaker leaves out: Arabic
 *  "الجمعة" is also "جمعة", Thai "วันศุกร์" is also "ศุกร์". */
const WEEKDAY_PREFIXES = ['ال', 'วัน'];

/** One apostrophe: the engine writes a curly one or a modifier letter
 *  (French "aujourd’hui", Ukrainian "пʼятниця"), a keyboard types a straight one. */
function apos(w: string): string {
  return w.replace(/[’‘ʼ`´]/g, "'");
}

function strip(w: string): string {
  return foldForMatch(apos(w)).replace(/[.,]+$/, '').trim();
}

/** Lower case with the accents kept. */
function lower(w: string): string {
  return apos(w.normalize('NFC')).toLowerCase().replace(/[.,]+$/, '').trim();
}

// Building the names takes many Intl formatters, which are slow to construct
// in some engines, so each locale and order is built once.
const engineCache = new Map<string, EngineWords>();

/** Engine words for a locale, from Intl. */
export function engineWords(locale: string, order: 'dmy' | 'mdy' | 'ymd'): EngineWords {
  const key = `${locale}|${order}`;
  let words = engineCache.get(key);
  if (!words) engineCache.set(key, (words = buildEngineWords(locale, order)));
  return words;
}

function buildEngineWords(locale: string, order: 'dmy' | 'mdy' | 'ymd'): EngineWords {
  const names = (opts: Intl.DateTimeFormatOptions, dates: Date[]) =>
    dates.map((d) => [...new Set([strip(new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).format(d)), strip(new Intl.DateTimeFormat('en', { ...opts, timeZone: 'UTC' }).format(d))])]); // date-ok: names to read, never shown
  const weekdayDates = Array.from({ length: 7 }, (_, w) => new Date(Date.UTC(2026, 9, 11 + w)));
  const monthDates = Array.from({ length: 12 }, (_, m) => new Date(Date.UTC(2026, m, 15)));
  const shortWeekdays = names({ weekday: 'short' }, weekdayDates);
  const shortMonths = names({ month: 'short' }, monthDates);
  // A long name also without the word a speaker leaves out ("جمعة", "ศุกร์"),
  // and a Portuguese "sexta-feira" also as "sexta".
  const weekdaysLong = names({ weekday: 'long' }, weekdayDates).map((l) => [...new Set(l.flatMap((n) => [
    n,
    ...WEEKDAY_PREFIXES.filter((p) => n.startsWith(p) && n.length > p.length + 1).map((p) => n.slice(p.length)),
    ...(/^[^-]{3,}-/.test(n) ? [n.split('-')[0]!] : []),
  ]))]);
  const weekdays = weekdaysLong.map((l, w) => [...new Set([...l, ...shortWeekdays[w]!])]);
  const exact = (opts: Intl.DateTimeFormatOptions, d: Date) => lower(new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).format(d)); // date-ok: names to read, never shown
  const weekdaysExact = weekdayDates.map((d) => [...new Set([exact({ weekday: 'long' }, d), exact({ weekday: 'short' }, d)])]);
  // The month as it is written after a day number: the genitive "31 října",
  // "31 октября", and the Catalan "31 d'octubre".
  const withDay = monthDates.map((d) => strip(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).formatToParts(d).find((p) => p.type === 'month')?.value ?? '')); // date-ok: names to read, never shown
  const months = names({ month: 'long' }, monthDates).map((l, m) => [...new Set([...l, ...shortMonths[m]!, ...(withDay[m] && !/\d/.test(withDay[m]!) ? [withDay[m]!] : [])])]);
  const lang = locale.split('-')[0]!.toLowerCase();
  const fold = (list: string[]) => list.map((e) => strip(e));
  const cases = fold(WEEKDAY_CASES[lang] ?? []);
  // A stem drops a final vowel ("sobot-a") or a vowel that falls out ("pát-ek", "понедел-ок").
  const stems = weekdaysLong.map((l) => [...new Set(l.flatMap((n) => [n, n.replace(/[aeiouyаеиоуыэюяіїєё]$/, ''), n.replace(/(ek|ok|ек|ок)$/, '')]).filter((s) => s.length >= 3))]);
  const dayPeriod = (h: number) => strip(new Intl.DateTimeFormat(locale, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).formatToParts(new Date(Date.UTC(2026, 0, 1, h))).find((p) => p.type === 'dayPeriod')?.value ?? ''); // date-ok: words to read, never shown
  const relative = new Map<string, number>();
  const rtf = (loc: string) => new Intl.RelativeTimeFormat(loc, { numeric: 'auto' });
  const rawRel: { today?: string; tomorrow?: string } = {};
  for (const loc of [locale, 'en']) {
    for (const n of [-1, 0, 1, 2]) {
      const formatted = rtf(loc).format(n, 'day').trim();
      const phrase = strip(formatted);
      if (!/\d/.test(phrase) && !relative.has(phrase)) {
        relative.set(phrase, n);
        if (n === 0 && !rawRel.today) rawRel.today = formatted;
        if (n === 1 && !rawRel.tomorrow) rawRel.tomorrow = formatted;
      }
    }
  }
  // One pattern per plural form: Czech writes "za 2 dny" and "za 5 dní".
  const always = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });
  const patterns = (unit: Intl.RelativeTimeFormatUnit) => {
    const out = new Map<string, string[]>();
    for (const n of [5, 1, 2, 3, 21]) {
      const p = strip(always.format(n, unit)).replace(String(n), '#').split(/\s+/);
      if (p.some((w) => w.includes('#'))) out.set(p.join(' '), p);
    }
    return [...out.values()];
  };
  const inDays = patterns('day');
  const engine: EngineWords = {
    weekdays,
    weekdaysExact,
    months,
    relative,
    nextWeek: strip(rtf(locale).format(1, 'week')).split(/\s+/),
    inDays,
    inWeeks: patterns('week'),
    weekdaysLong,
    weekdayEndings: fold(WEEKDAY_ENDINGS[lang] ?? []),
    weekdayStems: { stems: cases.length ? stems : [], endings: cases },
    dayPeriods: { am: [dayPeriod(3)].filter(Boolean), pm: [dayPeriod(15)].filter(Boolean) },
    postposed: !!inDays[0]?.[0]?.startsWith('#'),
    order,
  };
  rawRelCache.set(engine, rawRel);
  return engine;
}

// ── Tokens ────────────────────────────────────────────────────────

/** `group`: the pieces of one typed word that a script without spaces split.
 *  `glued`: typed with no space before it, as the comma in `"Friday", party`. */
type Token = { raw: string; f: string; used: boolean; quoted: boolean; group?: number; glued?: boolean };

function tokenize(input: string): Token[] {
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
function joinTokens(list: Token[]): string {
  return list.map((x, k) => (k > 0 && (x.glued || (x.group !== undefined && x.group === list[k - 1]!.group)) ? '' : ' ') + x.raw).join('').trim();
}

/** Scripts written without a space between words, and Korean, which glues
 *  a particle to its word ("20일까지"). */
const NO_SPACE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}]/u;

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
  const words = new Set([
    ...catalog.filter((w) => !w.includes(' ')),
    ...E.weekdays.flat(), ...E.months.flat(), ...E.relative.keys(),
    ...patterns.map((w) => w.replace('#', '')),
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
function prepare(tokens: Token[], W: QuickAddWords, E: EngineWords): Token[] {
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

/** How many years from now a year typed after a date may be. */
const YEAR_REACH = 30;

const UNIT_MINUTES = { minute: 1, hour: 60, day: 1440, week: 10080 } as const;

type QuickAddCtx = {
  words: QuickAddWords;
  engine: EngineWords;
  today: string;
  defaultDay?: string;
  folders?: readonly { id: string; name: string }[];
  /** The local clock, "HH:MM": "in 2 hours", and a time already gone today
   *  ("fri 3pm" typed on a Friday at 16:00) moving on. Without it neither reads. */
  now?: string;
  /** The type the caller makes the item as when no type word is typed. */
  as?: QuickAddType;
  /** Keep only these part kinds; all other recognized parts stay literal in `title`. */
  only?: readonly QuickAddPartKind[];
};

/**
 * Read a quick-add line. `today` is the local ISO day, `defaultDay` the day
 * a calendar cell gave (or today); `folders` the names that `/Name` finds.
 * What is read is what the item keeps: a phrase the schedule cannot hold
 * ("5w before", "for 999 days", a repeat on a task list) is read again as
 * text, so it stays in the title.
 */
export function parseQuickAdd(input: string, ctx: QuickAddCtx): QuickAdd {
  const literal = new Set<number>();
  for (let pass = 0; ; pass++) {
    const { res, drop } = readOnce(input, ctx, literal);
    if (!drop.length || pass === 3) return res;
    for (const k of drop) literal.add(k);
  }
}

/** One read, with the tokens at `literal` kept as text. Returns what was read
 *  and the tokens of what the schedule cannot keep, to read again as text. */
function readOnce(input: string, ctx: QuickAddCtx, literal: ReadonlySet<number>): { res: QuickAdd; drop: number[] } {
  const { words: W, engine: E, today } = ctx;
  const plainWord = (key: keyof QuickAddWords, fallback: string) => rawWordsCache.get(W)?.[key] || W[key]?.[0] || fallback;
  const plainToday = rawRelCache.get(E)?.today ?? 'today';
  const plainTomorrow = rawRelCache.get(E)?.tomorrow ?? 'tomorrow';
  const t = prepare(tokenize(input), W, E);
  for (const k of literal) if (k < t.length) t[k]!.quoted = true;
  const res: QuickAdd = { title: '', type: null, alerts: [], tags: [], folderId: null, space: null, parts: [] };
  /** The tokens each part came from, by the part's index. */
  const spans: [number, number][] = [];
  const free = (i: number) => i >= 0 && i < t.length && !t[i]!.used && !t[i]!.quoted;
  const is = (i: number, list: string[]) => free(i) && list.includes(t[i]!.f);
  /** The words typed from `from`, the pieces of one word with no space between them. */
  const textOf = (from: number, len: number): string => joinTokens(t.slice(from, from + len));
  const take = (from: number, len: number, kind: QuickAddPartKind, meta?: { shorthand?: boolean; plain?: string }): number => {
    for (let k = from; k < from + len; k++) t[k]!.used = true;
    spans.push([from, len]);
    return res.parts.push({
      kind,
      text: textOf(from, len),
      ...(meta?.shorthand ? { shorthand: true } : {}),
      ...(meta?.plain ? { plain: meta.plain } : {}),
    }) - 1;
  };
  /** How many a unit word alone means: one, or two for an Arabic dual
   *  ("ساعتين", two hours), which is the singular with "ين" after it. */
  const unitCount = (f: string, list: string[]): number => {
    const base = f.endsWith('ين') ? f.slice(0, -2) : '';
    return base && (list.includes(base) || list.includes(`${base.slice(0, -1)}${strip('ة')}`)) ? 2 : 1;
  };
  /** A phrase of folded words at `i`, `#` matching a number; the number when it has one. */
  const phraseAt = (i: number, phrase: string[]): { len: number; n?: number } | null => {
    let n: number | undefined;
    for (let k = 0; k < phrase.length; k++) {
      if (!free(i + k)) return null;
      const want = phrase[k]!;
      const got = t[i + k]!.f;
      if (want.includes('#')) {
        // "#" alone, or glued to a word: Korean "3일" in "3일 후".
        const [head, tail] = want.split('#') as [string, string];
        if (!got.startsWith(head) || !got.endsWith(tail)) return null;
        const num = got.slice(head.length, got.length - tail.length);
        if (!/^\d{1,3}$/.test(num)) return null;
        n = Number(num);
      } else if (want !== got) return null;
    }
    return phrase.length ? { len: phrase.length, n } : null;
  };

  // A number glued to a unit ("10m", "2h", "3days") or standing before one.
  const amountAt = (i: number): { len: number; n: number; unit: keyof typeof UNIT_MINUTES | 'month' | 'year' } | null => {
    if (!free(i)) return null;
    const units: [keyof QuickAddWords, keyof typeof UNIT_MINUTES | 'month' | 'year'][] = [['minute', 'minute'], ['hour', 'hour'], ['day', 'day'], ['week', 'week'], ['month', 'month'], ['year', 'year']];
    const glued = /^(\d{1,3})([^\d\s]+)$/.exec(t[i]!.f);
    if (glued) {
      const hit = units.find(([k]) => W[k].includes(glued[2]!));
      if (hit) return { len: 1, n: Number(glued[1]), unit: hit[1] };
    }
    // "3 days", and a number word: "two weeks", "a week".
    const f = t[i]!.f;
    const n = /^\d{1,3}$/.test(f) ? Number(f) : W.a.includes(f) ? 1 : W.numbers.indexOf(f) + 1;
    if (n && free(i + 1)) {
      const hit = units.find(([k]) => W[k].includes(t[i + 1]!.f));
      if (hit) return { len: 2, n, unit: hit[1] };
    }
    return null;
  };

  // ── Dates ──
  const weekdayAt = (i: number): number | null => {
    if (!free(i)) return null;
    const raw = lower(t[i]!.raw);
    const exact = E.weekdaysExact.findIndex((l) => l.includes(raw));
    if (exact !== -1) return exact;
    const f = t[i]!.f;
    const w = E.weekdays.findIndex((l) => l.includes(f));
    if (w !== -1) return w;
    // A long name in the plural ("fridays", "sextas-feiras"), with an ending
    // ("fredagen", "cuması"), or in another case ("sobotu", "пятницу").
    if (f.length < 4) return null;
    const long = (name: string) => E.weekdaysLong.findIndex((l) => l.includes(name));
    const plural = f.replace(/s(?=-|$)/g, '');
    if (plural !== f && long(plural) !== -1) return long(plural);
    for (const end of E.weekdayEndings) if (f.endsWith(end) && long(f.slice(0, -end.length)) !== -1) return long(f.slice(0, -end.length));
    const { stems, endings } = E.weekdayStems;
    const s = stems.findIndex((l) => l.some((st) => f.startsWith(st) && endings.includes(f.slice(st.length))));
    return s === -1 ? null : s;
  };
  const monthAt = (i: number): number | null => {
    if (!free(i)) return null;
    const f = t[i]!.f;
    let m = E.months.findIndex((l) => l.includes(f));
    // A case suffix after an apostrophe: Turkish "Aralık'a".
    if (m === -1 && /^[^']{3,}'[^']{1,4}$/.test(f)) m = E.months.findIndex((l) => l.includes(f.split("'")[0]!));
    return m === -1 ? null : m;
  };
  const ordinalDay = (i: number): number | null => {
    if (!free(i)) return null;
    const m = /^(\d{1,2})(.*)$/.exec(t[i]!.f);
    if (!m || (m[2] && !W.ordinal.includes(m[2]))) return null;
    const d = Number(m[1]);
    return d >= 1 && d <= 31 ? d : null;
  };
  /** The day of a monthly repeat ("on the 1st"), never an alert's amount ("1 day before"). */
  const monthDay = (j: number): number | null => {
    const d = ordinalDay(j);
    const a = d === null ? null : amountAt(j);
    return a && is(j + a.len, W.before) ? null : d;
  };
  /** A day and month with no year: the next time it comes, today included. */
  const upcoming = (month: number, d: number): string | null => {
    const year = Number(today.slice(0, 4));
    // Four years ahead at most: the next 29 February can be that far.
    for (let y = year; y <= year + 4; y++) {
      const iso = `${y}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (dayNumber(iso) !== dayNumber(iso) || shiftDay(iso, 0) !== iso) continue;
      if (iso >= today) return iso;
    }
    return null;
  };
  /** The days a month and day with no year gave, read as the next time they come. */
  const guessed = new Set<string>();
  /** A year at `k` near enough to be one ("2027"); a far one ("2057") is text. */
  const yearAt = (k: number): string | null =>
    free(k) && /^\d{4}$/.test(t[k]!.f) && Math.abs(Number(t[k]!.f) - Number(today.slice(0, 4))) <= YEAR_REACH ? t[k]!.f : null;
  /** A month and day, in the year typed before it (`year`), at `k` ("2027"), or
   *  else the next time it comes. A day the year has not ("feb 29 2027") is no date. */
  const inYear = (month: number, d: number, k: number, year: string | null): { day: string; len: number } | null => {
    const y = year ?? yearAt(k);
    if (!y) {
      const day = upcoming(month, d);
      if (day) guessed.add(day);
      return day ? { day, len: 0 } : null;
    }
    const iso = `${y}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return shiftDay(iso, 0) === iso ? { day: iso, len: year ? 0 : 1 } : null;
  };
  /** "16 Oct", "Oct 16", "16th of October" at `j`: a month name only with a day.
   *  A year after it is that year ("Oct 31 2027"), never a time. */
  const monthDate = (j: number, year: string | null): { len: number; day: string } | null => {
    const d1 = ordinalDay(j);
    if (d1 !== null) {
      const of = is(j + 1, W.on) ? 1 : 0;
      const m = monthAt(j + 1 + of);
      if (m !== null) {
        const day = inYear(m, d1, j + 2 + of, year);
        if (day) return { len: 2 + of + day.len, day: day.day };
      }
    }
    const m2 = monthAt(j);
    if (m2 !== null) {
      const d2 = ordinalDay(j + 1);
      if (d2 !== null) {
        const day = inYear(m2, d2, j + 2, year);
        if (day) return { len: 2 + day.len, day: day.day };
      }
    }
    return null;
  };
  /** This year's start of a span inside one month that began before today
   *  and ends today or later: "oct 20-25" on the 23rd is the trip under way. */
  const runningSpan = (month: number, from: number, to: number): string | null => {
    const at = (d: number) => `${today.slice(0, 4)}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const start = at(from);
    const end = at(to);
    return shiftDay(start, 0) === start && shiftDay(end, 0) === end && start < today && end >= today ? start : null;
  };
  /** The Monday of next week: tomorrow on a Sunday. */
  const nextMonday = () => shiftDay(today, (8 - weekdayOf(today)) % 7 || 7);
  const numericDate = (raw: string): string | null => {
    // "2026-12-24", "2026/12/24", "2026.12.24".
    const iso = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(raw);
    if (iso) {
      const out = `${iso[1]}-${iso[3]!.padStart(2, '0')}-${iso[4]!.padStart(2, '0')}`;
      return shiftDay(out, 0) === out ? out : null;
    }
    // "24.12" with no closing dot: the clock read "10.30" before a date can.
    const dots = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4})?)?$/.exec(raw);
    const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(raw);
    const m = dots ?? slash;
    if (!m) return null;
    let d = Number(m[1]);
    let mo = Number(m[2]);
    // Month first wherever the year is not last: "10/20" is October 20 in mdy and ymd.
    if (slash && E.order !== 'dmy') [d, mo] = [mo, d];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    if (m[3]) {
      const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      const out = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      return shiftDay(out, 0) === out ? out : null;
    }
    const day = upcoming(mo - 1, d);
    if (day) guessed.add(day);
    return day;
  };
  /** Nth upcoming occurrence (1..5) of a weekday counting from today (`2mon` = Monday after next). */
  const nthUpcomingWeekday = (n: number, wd: number): string => {
    const ahead = (wd - weekdayOf(today) + 7) % 7;
    return shiftDay(today, ahead + (n - 1) * 7);
  };
  /** `2mon`, `2monday`, `4tue` (Super Productivity nth-weekday shorthand).
   *  Requires a 2+ letter non-CJK weekday name so Korean "3일" ("3 days") or
   *  Japanese "3月" never collide with short 1-character weekday names. */
  const gluedNthWeekday = (rawWord: string): { day: string; plain: string } | null => {
    const m = /^([1-5])([^\d\s.,;:!?]{2,})$/.exec(foldForMatch(apos(rawWord)).replace(/[.,]+$/, ''));
    if (!m || NO_SPACE.test(m[2]!)) return null;
    const n = Number(m[1]);
    const name = m[2]!;
    let wd = E.weekdays.findIndex((l) => l.includes(name));
    if (wd === -1 && name.length >= 4) {
      const plural = name.replace(/s(?=-|$)/g, '');
      if (plural !== name) wd = E.weekdaysLong.findIndex((l) => l.includes(plural));
    }
    if (wd === -1) return null;
    const day = nthUpcomingWeekday(n, wd);
    return { day, plain: n === 1 ? name : day };
  };
  /** A date phrase at `i`: its day and length, or null. */
  const dateAt = (i: number): { len: number; day: string; kind?: 'weekday' | 'month'; shorthand?: boolean; plain?: string } | null => {
    if (!free(i)) return null;
    let lead = 0;
    while (is(i + lead, W.on)) lead++;
    const j = i + lead;
    if (!free(j)) return null;
    // A relative day of several words ("pasado mañana") is one token by now.
    const rel = E.relative.get(t[j]!.f);
    if (rel !== undefined) return { len: lead + 1, day: shiftDay(today, rel) };
    // Todoist / Things shorthand day words: "tod", "tom", "tmrw".
    if (t[j]!.f === 'tod') return { len: lead + 1, day: today, shorthand: true, plain: plainToday };
    if (t[j]!.f === 'tom' || t[j]!.f === 'tmrw') return { len: lead + 1, day: shiftDay(today, 1), shorthand: true, plain: plainTomorrow };
    // "day after tomorrow": a catalog phrase, for a language whose engine writes "in 2 days".
    if (is(j, W.dayAfter)) return { len: lead + 1, day: shiftDay(today, 2) };
    // "next week" is its Monday.
    if (E.nextWeek.length > 1 && is(j, [E.nextWeek.join(' ')])) return { len: lead + 1, day: nextMonday() };
    // "next month", "next year": the first day of it.
    if (is(j, W.next) && (is(j + 1, W.month) || is(j + 1, W.year))) {
      return { len: lead + 2, day: is(j + 1, W.month) ? addMonths(`${today.slice(0, 8)}01`, 1) : `${Number(today.slice(0, 4)) + 1}-01-01` };
    }
    // "this weekend": its Saturday, or today on a Saturday or Sunday.
    if (is(j, W.this) && is(j + 1, W.weekend)) return { len: lead + 2, day: shiftDay(today, weekdayOf(today) === 0 ? 0 : 6 - weekdayOf(today)) };
    // "end of month": its last day.
    if (is(j, W.endOfMonth)) return { len: lead + 1, day: shiftDay(addMonths(`${today.slice(0, 8)}01`, 1), -1) };
    for (const [list, per] of [[E.inDays, 1], [E.inWeeks, 7]] as const) {
      for (const p of list) {
        const hit = phraseAt(j, p);
        if (hit?.n !== undefined) return { len: lead + hit.len, day: shiftDay(today, hit.n * per) };
      }
    }
    // "in 3 days", and "3 gün içinde" where the language puts the word after.
    {
      const days = (a: ReturnType<typeof amountAt>) => (a && (a.unit === 'day' || a.unit === 'week') ? a.n * (a.unit === 'week' ? 7 : 1) : null);
      const before = is(j, W.in) ? days(amountAt(j + 1)) : null;
      if (before !== null) return { len: lead + 1 + amountAt(j + 1)!.len, day: shiftDay(today, before) };
      // "in 2 months", "in a year": the same day then, or the month's last.
      const months = is(j, W.in) ? amountAt(j + 1) : null;
      if (months && (months.unit === 'month' || months.unit === 'year')) {
        return { len: lead + 1 + months.len, day: addMonths(today, months.n * (months.unit === 'year' ? 12 : 1)) };
      }
      // The "in" word was read as "on" (Arabic "في").
      const asLead = lead && W.in.includes(t[i]!.f) ? days(amountAt(j)) : null;
      if (asLead !== null) return { len: lead + amountAt(j)!.len, day: shiftDay(today, asLead) };
      const a = E.postposed ? amountAt(j) : null;
      if (a && days(a) !== null && is(j + a.len, W.in)) return { len: lead + a.len + 1, day: shiftDay(today, days(a)!) };
    }
    // "last friday": the one before today.
    if (is(j, W.last)) {
      const back = weekdayAt(j + 1);
      if (back !== null) return { len: lead + 2, day: shiftDay(today, -((weekdayOf(today) - back + 7) % 7 || 7)), kind: 'weekday' };
    }
    // "next friday" is the Friday of next week (weeks from Monday); "this
    // friday" is the coming one, as "friday" is. Either word may come after
    // the name: "dilluns vinent", "ศุกร์นี้", where it is a week after the coming one.
    const nextWord = is(j, W.next);
    const thisWord = !nextWord && is(j, W.this) && weekdayAt(j + 1) !== null;
    const w = weekdayAt(j + (nextWord || thisWord ? 1 : 0));
    if (w !== null) {
      let len = lead + (nextWord || thisWord ? 2 : 1);
      const after = i + len;
      const unitAfter = (k: number) => is(k, W.day) || is(k, W.week) || is(k, W.month) || is(k, W.year);
      const postNext = !nextWord && !thisWord && is(after, W.next) && !unitAfter(after + 1);
      if (postNext || (!nextWord && !thisWord && is(after, W.this) && !unitAfter(after + 1))) len++;
      const ahead = (w - weekdayOf(today) + 7) % 7;
      if (nextWord) return { len, day: shiftDay(nextMonday(), (w + 6) % 7), kind: 'weekday' };
      return { len, day: shiftDay(today, ahead + (postNext ? 7 : 0)), kind: 'weekday' };
    }
    // Super Productivity nth weekday: "2mon", "4tue" (after weekday/in-N-days).
    const nthW = gluedNthWeekday(t[j]!.raw);
    if (nthW) return { len: lead + 1, day: nthW.day, kind: 'weekday', shorthand: true, plain: nthW.plain };
    const num = numericDate(t[j]!.raw.replace(/,$/, ''));
    if (num) return { len: lead + 1, day: num };
    // "31. 10.": a Czech or Slovak date in digits with a space after the day.
    if (E.order === 'dmy' && /^\d{1,2}\.$/.test(t[j]!.raw) && free(j + 1) && /^\d{1,2}\.(\d{2,4})?$/.test(t[j + 1]!.raw)) {
      const two = numericDate(`${t[j]!.raw}${t[j + 1]!.raw}`);
      if (two) return { len: lead + 2, day: two };
    }
    const md = monthDate(j, null);
    if (md) return { len: lead + md.len, day: md.day, kind: 'month' };
    // A year before the date: "2027 oct 31".
    const y = yearAt(j);
    const after = y ? monthDate(j + 1, y) : null;
    if (after) return { len: lead + 1 + after.len, day: after.day, kind: 'month' };
    // "on the 15th": the next 15th. A bare number is never a day, so only with
    // an "on" word and an ordinal, and not before a weekday ("the 2nd tuesday").
    const nth = lead ? /^(\d{1,2})(\D+)$/.exec(t[j]!.f) : null;
    if (nth && nth[2] !== '.' && W.ordinal.includes(nth[2]!) && weekdayAt(j + 1) === null) {
      const d = Number(nth[1]);
      if (d >= 1 && d <= 31) return { len: lead + 1, day: nextMonthDay(today, d) };
    }
    return null;
  };

  // ── Times ──
  const timeToken = (raw: string, strict: boolean): string | null => {
    const f = foldForMatch(raw);
    // A bare number is a time only after "at" or before "o'clock", four
    // digits too ("2027" is a year, "1500" an amount; "at 1530" is a time); a
    // date in digits with a closing dot ("16.10.") is a date.
    if (strict && /^(\d{1,2}\.?|\d{4})$/.test(f)) return null;
    if (/^\d{1,2}\.\d{1,2}\./.test(f)) return null;
    return parseTimeText(f.replace(/\.$/, ''));
  };
  /** Where a run of "at" words from `i` ends, each run walked once: a pasted
   *  run of thousands costs no stack and no time for each word in it. */
  const runEnd: number[] = [];
  const timeAt = (i: number, afterAt = false): { len: number; time: string } | null => {
    if (!free(i)) return null;
    // "at 3pm", and a run of "at" words ("a las 12").
    if (!afterAt && is(i, W.at)) {
      let k = runEnd[i] ?? i + 1;
      while (free(k) && is(k, W.at)) k = runEnd[k] ?? k + 1;
      for (let m = i; m < k && runEnd[m] === undefined; m++) runEnd[m] = k;
      // A number before a day or week word is a date ("o 5 dní", Slovak for
      // "in 5 days", where "o" is also "at"), never a clock time.
      if (free(k) && !(is(k + 1, W.day) || is(k + 1, W.week))) {
        const at = timeAt(k, true) ?? (parseTimeText(t[k]!.f) ? { len: 1, time: parseTimeText(t[k]!.f)! } : null);
        if (at) return { len: k - i + at.len, time: at.time };
      }
    }
    // "3 pm", "15 Uhr", "15.00 น.". A lone "a" that is also "to" ("de 9 a 17") is no "am".
    if (/^\d{1,2}([:.]\d{2})?$/.test(t[i]!.f) && free(i + 1)) {
      const two = parseTimeText(`${t[i]!.f}${t[i + 1]!.f}`);
      const half = t[i + 1]!.f;
      if (two && /^(am|pm|a|p|a\.m\.|p\.m\.)$/.test(half) && !(half.length === 1 && (W.to.includes(half) || W.at.includes(half)))) return { len: 2, time: two };
      if (W.oclock.includes(half)) {
        const one = parseTimeText(t[i]!.f);
        if (one) return { len: 2, time: one };
      }
    }
    // The language's afternoon word before or after the hour ("午後3時",
    // "오후 3시", "3 م"), and an hour with its clock word glued ("3時").
    {
      const period = (k: number) => (!free(k) ? null : E.dayPeriods.pm.includes(t[k]!.f) ? 'pm' : E.dayPeriods.am.includes(t[k]!.f) ? 'am' : null);
      const hourAt = (k: number, bare: boolean): { len: number; h: number; time: string } | null => {
        if (!free(k)) return null;
        const f = t[k]!.f;
        const glued = /^(\d{1,2})(\D+)$/.exec(f);
        const word = glued && (W.oclock.includes(glued[2]!) || E.dayPeriods.pm.includes(glued[2]!) || E.dayPeriods.am.includes(glued[2]!)) ? glued : null;
        if (word) {
          const time = parseTimeText(word[1]!);
          return time ? { len: 1, h: Number(word[1]), time } : null;
        }
        if (/^\d{1,2}([:.]\d{2})?$/.test(f)) {
          const time = parseTimeText(f);
          const len = W.oclock.includes(t[k + 1]?.f ?? '') && free(k + 1) ? 2 : 1;
          return time && (bare || len === 2) ? { len, h: Number(time.slice(0, 2)), time } : null;
        }
        return null;
      };
      const shift = (time: string, p: 'am' | 'pm' | null) => {
        const h = Number(time.slice(0, 2));
        return p === 'pm' && h < 12 ? timeFromMinutes(minutesOf(time) + 720) : p === 'am' && h === 12 ? timeFromMinutes(minutesOf(time) - 720) : time;
      };
      const before = period(i);
      const h1 = before ? hourAt(i + 1, true) : null;
      if (before && h1) return { len: 1 + h1.len, time: shift(h1.time, before) };
      const h2 = hourAt(i, true);
      const glued = h2 && /\D/.test(t[i]!.f) ? /^\d{1,2}(\D+)$/.exec(t[i]!.f)?.[1] : null;
      const after = h2 ? period(i + h2.len) : null;
      if (h2 && after) return { len: h2.len + 1, time: shift(h2.time, after) };
      if (h2 && glued) return { len: h2.len, time: shift(h2.time, E.dayPeriods.pm.includes(glued) ? 'pm' : E.dayPeriods.am.includes(glued) ? 'am' : null) };
    }
    // "half past 3": 03:30, and 15:30 with "pm".
    if (is(i, W.halfPast) && free(i + 1)) {
      const pm = /^(am|pm)$/.test(t[i + 2]?.f ?? '') && free(i + 2) ? 1 : 0;
      const h = /^\d{1,2}(am|pm)?$/.test(t[i + 1]!.f) ? parseTimeText(t[i + 1]!.f + (pm ? t[i + 2]!.f : '')) : null;
      if (h) return { len: 2 + pm, time: timeFromMinutes(minutesOf(h) + 30) };
    }
    // "noon", "midnight", a language's phrase for them ("منتصف الليل"), and
    // an "on" word before them ("w południe").
    for (const [list, time] of [[W.noon, '12:00'], [W.midnight, '00:00']] as const) {
      if (is(i, list)) return { len: 1, time };
      if (is(i, W.on) && is(i + 1, list)) return { len: 2, time };
    }
    const single = timeToken(t[i]!.raw, true);
    return single ? { len: 1, time: single } : null;
  };
  /** "11-1pm": the pm of the end applies to a start with none when that keeps
   *  the start before the end, within 12 hours ("3:30-4:15pm" is 15:30); else
   *  the start is morning ("9-5pm" is 09:00). */
  const startBefore = (a: string, end: string): string => {
    const later = timeFromMinutes(minutesOf(a) + 720);
    return minutesOf(a) < 720 && minutesOf(later) < minutesOf(end) ? later : a;
  };
  /** A clock time in a word that is not four bare digits, which only "at" makes one. */
  const clockOf = (f: string): string | null => (/^\d{4}$/.test(f) ? null : parseTimeText(f));
  const rangeAt = (i: number): { len: number; time: string; end: string } | null => {
    if (!free(i)) return null;
    // "3-4pm", "15:00-16:00", "9:30-10".
    // "9h-17h": an "h" after each hour, as French and Portuguese write it.
    const m = /^(\d{1,2}(?::\d{2})?)h?\s*(am|pm)?[-–](\d{1,2}(?::\d{2})?)h?\s*(am|pm)?$/i.exec(t[i]!.f);
    if (m) {
      const half = m[4] ?? m[2] ?? '';
      let a = parseTimeText(`${m[1]}${m[2] ?? ''}`);
      let b = parseTimeText(`${m[3]}${half}`);
      if (a && b && !m[2] && m[4]?.toLowerCase() === 'pm') a = startBefore(a, b);
      // "9-5" with no am or pm is a working day: an end before the start
      // that the afternoon puts after it ends then ("22-6" stays a night).
      if (a && b && !m[2] && !m[4] && minutesOf(b) < minutesOf(a) && minutesOf(b) + 720 > minutesOf(a)) {
        b = timeFromMinutes(minutesOf(b) + 720);
      }
      if (a && b) {
        // "14-15 Uhr" carries its clock word after the range.
        return { len: is(i + 1, W.oclock) ? 2 : 1, time: a, end: b };
      }
    }
    // "в 9-17": the same after an "at" word.
    if (is(i, W.at) && free(i + 1) && /^\d{1,2}(?:[:h]\d{2})?h?[-–]\d/.test(t[i + 1]!.f)) {
      const r = rangeAt(i + 1);
      if (r) return { ...r, len: r.len + 1 };
    }
    const fromWord = is(i, W.from) ? 1 : 0;
    // After "from", a bare hour is a time: "de 9 a 17", "с 9 до 17".
    const bare = (k: number) => (fromWord && free(k) && /^\d{1,2}$/.test(t[k]!.f) && parseTimeText(t[k]!.f) ? { len: 1, time: parseTimeText(t[k]!.f)! } : null);
    const a = timeAt(i + fromWord) ?? bare(i + fromWord);
    // A start typed as a plain number ("from 3 to 4pm"), which a pm end may move.
    const plain = !!a && a.len === 1 && /^\d{1,2}([:.]\d{2})?$/.test(t[i + fromWord]!.f);
    if (!a) return null;
    const k = i + fromWord + a.len;
    const sep = free(k) && (W.to.includes(t[k]!.f) || t[k]!.f === '-') ? 1 : 0;
    if (!sep) return null;
    // A day written with dots ("20.", "20.12.") after "to" is an end day, never a time.
    const endIsDay = free(k + 1) && /^\d{1,2}\.(\d{1,2}\.?)?$/.test(t[k + 1]!.raw.trim());
    const b = endIsDay ? null : timeAt(k + 1) ?? (free(k + 1) && clockOf(t[k + 1]!.f) ? { len: 1, time: clockOf(t[k + 1]!.f)! } : null);
    if (!b) return null;
    const pmEnd = /p\.?m?\.?$/.test(textOf(k + 1, b.len)) || E.dayPeriods.pm.some((p) => textOf(k + 1, b.len).includes(p));
    return { len: fromWord + a.len + sep + b.len, time: plain && pmEnd ? startBefore(a.time, b.time) : a.time, end: b.time };
  };

  // ── Reading, longest patterns first, left to right ──
  const out: { day?: string; end?: string; time?: string; timeEnd?: string; durationMin?: number; durationDays?: number; tonight?: boolean; dayPart?: string } = {};

  /** "of the month" after a monthly rule, at `j`: "v měsíci", "im monat",
   *  "do mês". How many words it takes. */
  const ofMonth = (j: number): number => (is(j, W.on) || is(j, W.from) || is(j, W.for)) && is(j + 1, W.month) ? 2 : 0;
  /** A unit word with no number, as one of it: "час", "يوم". A letter alone ("h") is no unit. */
  const unitOnly = (k: number): ReturnType<typeof amountAt> => {
    if (!free(k) || t[k]!.f.length < 2 || /\d/.test(t[k]!.f)) return null;
    const hit = (['minute', 'hour', 'day', 'week'] as const).find((u) => W[u].includes(t[k]!.f));
    return hit ? { len: 1, n: unitCount(t[k]!.f, W[hit]), unit: hit } : null;
  };

  /** The minutes of an alert amount the schedule keeps (28 days at most), or null. */
  const alertOf = (a: ReturnType<typeof amountAt>): number | null => {
    if (!a || a.unit === 'month' || a.unit === 'year') return null;
    const before = a.n * UNIT_MINUTES[a.unit];
    return scheduleOf({ journalDate: today, alerts: [{ before }] }, 'event')?.alerts ? before : null;
  };

  /** A monthly rule after "every month" or "monthly", at `j0`: "on the 1st",
   *  "on the 2nd tuesday", "on the last friday". Where it ends, and the repeat. */
  const monthRule = (j0: number): { end: number; monthly: 'day' | 'weekday'; nth?: 1 | 2 | 3 | 4 | -1; day: string } | null => {
    let j = j0;
    while (is(j, W.on)) j++;
    if (is(j, W.last)) {
      const wd = weekdayAt(j + 1);
      return wd === null ? null : { end: j + 2 + ofMonth(j + 2), monthly: 'weekday', nth: -1, day: nextNthWeekday(today, -1, wd) };
    }
    const d = monthDay(j);
    if (d === null) return null;
    const wd = d <= 4 ? weekdayAt(j + 1) : null;
    if (wd !== null) return { end: j + 2, monthly: 'weekday', nth: d as 1 | 2 | 3 | 4, day: nextNthWeekday(today, d, wd) };
    return { end: j + 1, monthly: 'day', day: nextMonthDay(today, d) };
  };

  // Type: the first or the last word.
  const typeOf = (f: string): QuickAddType | null =>
    W.event.includes(f) ? 'event' : W.task.includes(f) ? 'task' : W.journal.includes(f) ? 'journal' : W.note.includes(f) ? 'note' : null;
  for (const i of [0, t.length - 1]) {
    if (res.type || !free(i) || t.length < 2) continue;
    const ty = typeOf(t[i]!.f);
    if (ty) {
      res.type = ty;
      take(i, 1, 'type');
    }
  }

  /** "until" and its date, read before or after the repeat: `word` is where the until word is. */
  let until: { day: string; word: number; part: number } | null = null;
  /** The parts a duration and an end day came from. */
  let durationPart = -1;
  let endPart = -1;
  /** The time came from "midnight", from these words; the day from a weekday name. */
  let midnight = false;
  let timeText = '';
  let weekdayDay = false;
  /** Where the date read last ends: a part of the day may follow it. */
  let dateEnd = -1;
  /** Temporarily swap token `idx` with an unprefixed view, always restoring `raw` and `f`. */
  const withToken = <T>(idx: number, nextRaw: string, fn: () => T): T => {
    const prevRaw = t[idx]!.raw;
    const prevF = t[idx]!.f;
    t[idx]!.raw = nextRaw;
    t[idx]!.f = strip(nextRaw);
    try { return fn(); }
    finally { t[idx]!.raw = prevRaw; t[idx]!.f = prevF; }
  };

  /** Match a folder by folded name (or space-collapsed name for `+ImportantProject`). */
  const matchFolder = (name: string) => {
    if (!ctx.folders || !name) return undefined;
    const want = foldForMatch(name);
    const compact = want.replace(/\s+/g, '');
    return ctx.folders.find((x) => foldForMatch(x.name) === want)
      ?? ctx.folders.find((x) => foldForMatch(x.name).replace(/\s+/g, '') === compact);
  };

  /** Parse a compact duration token: `1h30m`, `1.5h`, `60m`, `2h`. */
  const parseCompactDuration = (word: string): { minutes: number; canonical: string } | null => {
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
  };

  /** Parse an explicit shorthand duration: `t60m`, `t60m/t25m`, `30m/1h`, `=30m`, `~30m`, `1h30m`, `1.5h`.
   *  Bare `15h` / `60m` is handled AFTER `timeAt` (or when `allowBare` is true), so French/Portuguese
   *  clock times like `15h` always win as times before being considered a bare duration. */
  const parseShorthandDuration = (rawWord: string, allowBare: boolean): { minutes: number; canonical: string } | null => {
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
  };

  /** `@14h`, `@09h`, `@14h30`, `!09h`: Super Productivity / French clock hour right after `@` or `!`. */
  const parseClockH = (word: string): string | null => {
    const m = /^(\d{1,2})h(\d{2})?$/i.exec(word);
    if (!m) return null;
    const h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    if (h > 23 || min > 59) return null;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  };

  const PRIORITY_PLAIN: Record<TaskPriority, string> = {
    1: 'high priority',
    2: 'medium priority',
    3: 'low priority',
  };

  /** Read a frequency word (`daily`, `weekly`, `monthly`, `yearly`, `biweekly`, `quarterly`) at `idx`. */
  const matchFreqWord = (idx: number): { len: number; repeat: Repeat; day?: string } | null => {
    if (!(is(idx, W.daily) || is(idx, W.weekly) || is(idx, W.monthly) || is(idx, W.yearly) || is(idx, W.biweekly) || is(idx, W.quarterly))) return null;
    const every: Repeat['every'] = is(idx, W.daily) ? 'day' : is(idx, W.weekly) || is(idx, W.biweekly) ? 'week' : is(idx, W.monthly) || is(idx, W.quarterly) ? 'month' : 'year';
    const repeat: Repeat = { every, interval: is(idx, W.biweekly) ? 2 : is(idx, W.quarterly) ? 3 : 1 };
    let len = 1;
    let day: string | undefined;
    const rule = every === 'month' ? monthRule(idx + 1) : null;
    if (rule) {
      repeat.monthly = rule.monthly;
      if (rule.nth !== undefined) repeat.nth = rule.nth;
      day = rule.day;
      len = rule.end - idx;
    }
    return { len, repeat, day };
  };

  /** Read an `every ...` (or Todoist `ev ...`) repeat phrase starting at `idx`. */
  const matchEveryRepeat = (idx: number, allowEv = false): { len: number; repeat: Repeat; day?: string; usedEv: boolean } | null => {
    const usedEv = allowEv && free(idx) && t[idx]!.f === 'ev';
    if (!usedEv && !is(idx, W.every)) return null;
    const self = !usedEv && W.other.includes(t[idx]!.f);
    const nth = self ? null : /^(\d{1,2})(\D+)$/.exec(free(idx + 1) ? t[idx + 1]!.f : '');
    const ordinal = nth && nth[2] !== '.' && W.ordinal.includes(nth[2]!) && Number(nth[1]) >= 2 ? Number(nth[1]) - 1 : 0;
    const other = self || is(idx + 1, W.other) ? 1 : ordinal;
    const step = self ? 0 : other && 1;
    if (!other && is(idx + 1, W.last)) {
      const wd = weekdayAt(idx + 2);
      if (wd !== null) {
        return {
          len: 3 + ofMonth(idx + 3),
          repeat: { every: 'month', interval: 1, monthly: 'weekday', nth: -1 },
          day: nextNthWeekday(today, -1, wd),
          usedEv,
        };
      }
    }
    if (!other && is(idx + 1, W.weekday)) {
      return { len: 2, repeat: { every: 'week', interval: 1, weekdays: [1, 2, 3, 4, 5] }, usedEv };
    }
    const days: number[] = [];
    let k = idx + 1 + step;
    while (free(k)) {
      const w = weekdayAt(k);
      if (w !== null) { days.push(w); k++; continue; }
      if (days.length && (is(k, W.and) || t[k]!.f === ',') && weekdayAt(k + 1) !== null) { k++; continue; }
      break;
    }
    if (days.length) {
      return { len: k - idx, repeat: { every: 'week', interval: 1 + other, weekdays: [...new Set(days)].sort((a, b) => a - b) }, usedEv };
    }
    // "@every 15th" (Super Productivity monthly day-of-month shorthand).
    if (!other) {
      const ordOnly = free(idx + 1) ? /^(\d{1,2})(\D+)$/.exec(t[idx + 1]!.f) : null;
      if (ordOnly && ordOnly[2] !== '.' && W.ordinal.includes(ordOnly[2]!) && weekdayAt(idx + 2) === null) {
        const d = Number(ordOnly[1]);
        if (d >= 1 && d <= 31) {
          return {
            len: 2,
            repeat: { every: 'month', interval: 1, monthly: 'day' },
            day: nextMonthDay(today, d),
            usedEv,
          };
        }
      }
    }
    const a = other ? null : amountAt(idx + 1);
    const unitWord = (j: number): Repeat['every'] | null =>
      is(j, W.day) ? 'day' : is(j, W.week) ? 'week' : is(j, W.month) ? 'month' : is(j, W.year) ? 'year' : null;
    const single = unitWord(idx + 1 + step);
    const every = a ? (a.unit === 'minute' || a.unit === 'hour' ? null : a.unit) : single;
    if (!every) return null;
    let len = 1 + step + (a ? a.len : 1);
    const word = a ? null : t[idx + 1 + step]!.f;
    const repeat: Repeat = { every, interval: a ? Math.max(1, a.n) : word && unitCount(word, W[every]) === 2 && !other ? 2 : 1 + other };
    let day: string | undefined;
    const rule = every === 'month' ? monthRule(idx + len) : null;
    if (rule) {
      repeat.monthly = rule.monthly;
      if (rule.nth !== undefined) repeat.nth = rule.nth;
      day = rule.day;
      len = rule.end - idx;
    }
    return { len, repeat, day, usedEv };
  };

  /** Apply an unprefixed repeat/time/date match at `idx` (for `@`, `!`, `^`, `<`, `due:`, `t:`, Obsidian emojis). */
  const tryPrefixedAt = (idx: number, inner: string, allowClockH: boolean): boolean => {
    if (!inner) return false;
    // Clock time with "h": `@14h`, `@09h`, `@14h30`, `!09h`.
    if (allowClockH && !out.time) {
      const ch = parseClockH(inner);
      if (ch) {
        out.time = ch;
        timeText = ch;
        take(idx, 1, 'time', { shorthand: true, plain: ch });
        return true;
      }
    }
    // Spaced nth weekday after `@` or `!`: `@2 monday`, `!2 mon`.
    if (allowClockH && !out.day && /^[1-5]$/.test(inner) && free(idx + 1)) {
      const wd = weekdayAt(idx + 1);
      if (wd !== null) {
        const n = Number(inner);
        out.day = nthUpcomingWeekday(n, wd);
        weekdayDay = true;
        dateEnd = idx + 2;
        take(idx, 2, 'date', { shorthand: true, plain: n === 1 ? t[idx + 1]!.raw : out.day });
        return true;
      }
    }
    const found = withToken(idx, inner, () => {
      const freq = matchFreqWord(idx);
      if (freq) return { kind: 'repeat' as const, len: freq.len, repeat: freq.repeat, day: freq.day, plain: textOf(idx, freq.len) };
      // English frequency shorthand (`@daily`, `@weekly`, `@monthly`, `@yearly`) also works in non-English locales.
      const enFreq: Record<string, { every: Repeat['every']; key: 'daily' | 'weekly' | 'monthly' | 'yearly' }> = {
        daily: { every: 'day', key: 'daily' },
        weekly: { every: 'week', key: 'weekly' },
        monthly: { every: 'month', key: 'monthly' },
        yearly: { every: 'year', key: 'yearly' },
      };
      const enHit = enFreq[t[idx]!.f];
      if (enHit) {
        return { kind: 'repeat' as const, len: 1, repeat: { every: enHit.every, interval: 1 }, plain: plainWord(enHit.key, enHit.key) };
      }
      const ev = matchEveryRepeat(idx, true);
      if (ev) {
        const tail = ev.len > 1 ? ` ${textOf(idx + 1, ev.len - 1)}` : '';
        return { kind: 'repeat' as const, len: ev.len, repeat: ev.repeat, day: ev.day, plain: ev.usedEv ? `${plainWord('every', 'every')}${tail}` : textOf(idx, ev.len) };
      }
      if (!out.time) {
        const r = rangeAt(idx);
        if (r) return { kind: 'range' as const, len: r.len, time: r.time, end: r.end, plain: textOf(idx, r.len) };
        const tm = timeAt(idx);
        if (tm) return { kind: 'time' as const, len: tm.len, time: tm.time, plain: textOf(idx, tm.len) };
      }
      if (!out.day) {
        const d = dateAt(idx);
        if (d) return { kind: 'date' as const, len: d.len, day: d.day, dayKind: d.kind, plain: d.plain ?? textOf(idx, d.len) };
      }
      return null;
    });
    if (!found) return false;
    if (found.kind === 'repeat') {
      res.repeat = found.repeat;
      if (found.day) out.day ??= found.day;
      take(idx, found.len, 'repeat', { shorthand: true, plain: found.plain });
      return true;
    }
    if (found.kind === 'range') {
      out.time = found.time;
      out.timeEnd = found.end;
      timeText = found.plain;
      take(idx, found.len, 'time', { shorthand: true, plain: found.plain });
      return true;
    }
    if (found.kind === 'time') {
      out.time = found.time;
      timeText = found.plain;
      midnight = found.time === '00:00' && !/\d/.test(found.plain);
      take(idx, found.len, 'time', { shorthand: true, plain: found.plain });
      return true;
    }
    out.day = found.day;
    if (guessed.has(found.day)) res.guessedYear = true;
    weekdayDay = found.dayKind === 'weekday';
    dateEnd = idx + found.len;
    take(idx, found.len, 'date', { shorthand: true, plain: found.plain });
    return true;
  };

  for (let i = 0; i < t.length; i++) {
    if (!free(i)) continue;
    const raw = t[i]!.raw;
    // #tag, /Folder, @space
    if (/^#[^\s#]+$/.test(raw)) {
      res.tags.push(raw.slice(1));
      take(i, 1, 'tag');
      continue;
    }
    if (/^\/\S+$/.test(raw)) {
      const f = matchFolder(raw.slice(1));
      if (f) {
        res.folderId = f.id;
        take(i, 1, 'folder');
        continue;
      }
    }
    if (/^@\S+$/.test(raw)) {
      const w = strip(raw.slice(1));
      const space = W.work.includes(w) ? 'work' : W.personal.includes(w) ? 'personal' : null;
      if (space) {
        res.space = space;
        take(i, 1, 'space');
        continue;
      }
      // Super Productivity / Sunsama / Notion `@date`, `@time`, `@every ...`, `@daily`.
      if (tryPrefixedAt(i, raw.slice(1), true)) continue;
    }
    // Priority: p1-p3 (Todoist / Super Productivity), !1-!3 (RTM / Akiflow),
    // !high/!med/!low (TickTick), leading (A)-(C) (todo.txt), Obsidian emojis,
    // and plain English "high/medium/low priority". Last token wins.
    {
      let p: TaskPriority | null = null;
      let len = 1;
      let shorthand = true;
      if (raw === 'p1') p = 1;
      else if (raw === 'p2') p = 2;
      else if (raw === 'p3') p = 3;
      else if (raw === '!1') p = 1;
      else if (raw === '!2') p = 2;
      else if (raw === '!3') p = 3;
      else if (/^!high$/i.test(raw)) p = 1;
      else if (/^!med(?:ium)?$/i.test(raw)) p = 2;
      else if (/^!low$/i.test(raw)) p = 3;
      else if (i === 0 && raw === '(A)') p = 1;
      else if (i === 0 && raw === '(B)') p = 2;
      else if (i === 0 && raw === '(C)') p = 3;
      else if (raw === '🔺' || raw === '⏫') p = 1;
      else if (raw === '🔼') p = 2;
      else if (raw === '🔽' || raw === '⏬') p = 3;
      else if (free(i + 1) && t[i + 1]!.f === 'priority') {
        const level = t[i]!.f;
        if (level === 'high') { p = 1; len = 2; shorthand = false; }
        else if (level === 'medium' || level === 'med') { p = 2; len = 2; shorthand = false; }
        else if (level === 'low') { p = 3; len = 2; shorthand = false; }
      }
      if (p !== null) {
        res.priority = p;
        take(i, len, 'priority', shorthand ? { shorthand: true, plain: PRIORITY_PLAIN[p] } : undefined);
        continue;
      }
    }
    // Prefixed date aliases from other apps:
    // Super Productivity `!date`, RTM `^date`, Akiflow `<date`, todo.txt `due:date` / `t:date`,
    // Todoist `{date}`, and Obsidian `📅` / `🛫` / `⏳` / `🔁`.
    if (/^!\S+$/.test(raw) && tryPrefixedAt(i, raw.slice(1), true)) continue;
    if (/^\^\S+$/.test(raw) && tryPrefixedAt(i, raw.slice(1), false)) continue;
    if (/^<\S+$/.test(raw) && tryPrefixedAt(i, raw.slice(1), false)) continue;
    {
      const kv = /^(?:due|t):(\S+)$/i.exec(raw);
      if (kv && tryPrefixedAt(i, kv[1]!, false)) continue;
    }
    // Todoist `{date}` deadline syntax (1..4 tokens enclosed in braces).
    if (!out.day && raw.startsWith('{')) {
      let close = -1;
      for (let k = i; k < Math.min(t.length, i + 4); k++) {
        if (!free(k)) break;
        if (t[k]!.raw.endsWith('}')) { close = k; break; }
      }
      if (close >= i) {
        const saved: { raw: string; f: string }[] = [];
        for (let k = i; k <= close; k++) saved.push({ raw: t[k]!.raw, f: t[k]!.f });
        t[i]!.raw = t[i]!.raw.slice(1);
        t[close]!.raw = t[close]!.raw.slice(0, -1);
        t[i]!.f = strip(t[i]!.raw);
        t[close]!.f = strip(t[close]!.raw);
        let braceHit: { day: string; kind?: 'weekday' | 'month'; plain: string } | null = null;
        try {
          const spanLen = close - i + 1;
          const d = t[i]!.raw ? dateAt(i) : null;
          if (d && d.len === spanLen) braceHit = { day: d.day, kind: d.kind, plain: d.plain ?? textOf(i, spanLen) };
        } finally {
          for (let k = i; k <= close; k++) { t[k]!.raw = saved[k - i]!.raw; t[k]!.f = saved[k - i]!.f; }
        }
        if (braceHit) {
          out.day = braceHit.day;
          if (guessed.has(braceHit.day)) res.guessedYear = true;
          weekdayDay = braceHit.kind === 'weekday';
          dateEnd = close + 1;
          take(i, close - i + 1, 'date', { shorthand: true, plain: braceHit.plain });
          continue;
        }
      }
    }
    // Obsidian Tasks date/repeat emoji prefixes: `📅 2026-12-01`, `🛫 ...`, `⏳ ...`, `🔁 every week`.
    if ((raw === '📅' || raw === '🛫' || raw === '⏳') && !out.day && free(i + 1)) {
      const d = dateAt(i + 1);
      if (d) {
        out.day = d.day;
        if (guessed.has(d.day)) res.guessedYear = true;
        weekdayDay = d.kind === 'weekday';
        dateEnd = i + 1 + d.len;
        take(i, 1 + d.len, 'date', { shorthand: true, plain: d.plain ?? textOf(i + 1, d.len) });
        continue;
      }
    }
    if (raw === '🔁' && free(i + 1)) {
      const freq = matchFreqWord(i + 1);
      if (freq) {
        res.repeat = freq.repeat;
        if (freq.day) out.day ??= freq.day;
        take(i, 1 + freq.len, 'repeat', { shorthand: true, plain: textOf(i + 1, freq.len) });
        continue;
      }
      const ev = matchEveryRepeat(i + 1, true);
      if (ev) {
        res.repeat = ev.repeat;
        if (ev.day) out.day ??= ev.day;
        const tail = ev.len > 1 ? ` ${textOf(i + 2, ev.len - 1)}` : '';
        take(i, 1 + ev.len, 'repeat', { shorthand: true, plain: ev.usedEv ? `${plainWord('every', 'every')}${tail}` : textOf(i + 1, ev.len) });
        continue;
      }
    }
    // Alerts: "10m before", "1 hour before", "alert 10m", "remind 1 day",
    // and a list after the word: "alert 1d and 1h".
    if (is(i, W.alert)) {
      // "เตือนล่วงหน้า 1 ชั่วโมง": a "before" word right after the alert word.
      let k = is(i + 1, W.before) ? i + 2 : i + 1;
      const found: number[] = [];
      for (;;) {
        // A unit word with no number is one of it: "за час", "قبل يوم".
        const a = amountAt(k) ?? (found.length === 0 ? unitOnly(k) : null);
        const before = alertOf(a);
        if (before === null || res.alerts.length + found.length >= MAX_ALERTS) break;
        found.push(before);
        k += a!.len;
        if (is(k, W.before)) k++;
        const sep = is(k, W.and) || (free(k) && t[k]!.f === ',') ? 1 : 0;
        // "1d, 1h": the comma came with the word before it.
        const glued = !sep && t[k - 1]!.raw.endsWith(',');
        const next = sep || glued ? alertOf(amountAt(k + sep)) : null;
        if (next === null || res.alerts.length + found.length >= MAX_ALERTS) break;
        k += sep;
      }
      if (found.length) {
        for (const before of found) res.alerts.push({ before });
        take(i, k - i, 'alert');
        continue;
      }
    }
    // "1h before", and a list before the word: "1 tag und 1 stunde vorher".
    {
      const found: number[] = [];
      let k = i;
      for (;;) {
        const a = amountAt(k);
        const before = alertOf(a);
        if (before === null || res.alerts.length + found.length >= MAX_ALERTS) break;
        found.push(before);
        k += a!.len;
        if (!(is(k, W.and) || (free(k) && t[k]!.f === ',')) || alertOf(amountAt(k + 1)) === null) break;
        k++;
      }
      if (found.length && is(k, W.before)) {
        for (const before of found) res.alerts.push({ before });
        take(i, k - i + 1, 'alert');
        continue;
      }
    }
    // Durations: "for 30m", "for 1h30m", "for 1.5h", "for 2 hours", "for 3 days",
    // and "30분 동안" where the language puts the word after.
    {
      if (is(i, W.for) && free(i + 1)) {
        const compact = parseCompactDuration(t[i + 1]!.raw);
        if (compact) {
          let mins = compact.minutes;
          let len = 2;
          // "for 1h 30m" cluster.
          if (/^\d{1,2}h$/i.test(t[i + 1]!.raw) && free(i + 2) && /^\d{1,2}m$/i.test(t[i + 2]!.raw)) {
            const extra = parseCompactDuration(t[i + 2]!.raw);
            if (extra && mins + extra.minutes <= 1440) { mins += extra.minutes; len = 3; }
          }
          out.durationMin = mins;
          durationPart = take(i, len, 'duration');
          continue;
        }
      }
      const pre = is(i, W.for) ? amountAt(i + 1) : null;
      const post = !pre && E.postposed ? amountAt(i) : null;
      const a = pre ?? (post && is(i + post.len, W.for) ? post : null);
      if (a && a.unit !== 'month' && a.unit !== 'year') {
        if (a.unit === 'day' || a.unit === 'week') out.durationDays = a.n * (a.unit === 'week' ? 7 : 1);
        else out.durationMin = a.n * UNIT_MINUTES[a.unit];
        durationPart = take(i, 1 + a.len, 'duration');
        continue;
      }
    }
    // Explicit shorthand durations: `t60m`, `t60m/t25m`, `=30m`, `~30m`, `1h30m`, `1.5h`.
    // Bare `30m` / `2h` runs after `timeAt` below so French/Portuguese `15h` stays a clock time.
    if (!out.durationMin) {
      const sd = parseShorthandDuration(raw, false);
      if (sd) {
        let mins = sd.minutes;
        let canonical = sd.canonical;
        let len = 1;
        // "t1h 30m" / "=1h 30m" / "~1h 30m" cluster.
        if (/^[t=~]\d{1,2}h$/i.test(raw) && free(i + 1) && /^\d{1,2}m$/i.test(t[i + 1]!.raw)) {
          const extra = parseCompactDuration(t[i + 1]!.raw);
          if (extra && mins + extra.minutes <= 1440) {
            mins += extra.minutes;
            canonical = `${canonical}${extra.canonical}`;
            len = 2;
          }
        }
        out.durationMin = mins;
        durationPart = take(i, len, 'duration', { shorthand: true, plain: `${plainWord('for', 'for')} ${canonical}` });
        continue;
      }
    }
    // Folder aliases: `+Folder` (Super Productivity, Vikunja, todo.txt) and `~Folder` (TickTick).
    // Checked after `~30m` so Sunsama durations win over folder names.
    if (/^[+~]\S+$/.test(raw) && !res.folderId) {
      const f = matchFolder(raw.slice(1));
      if (f) {
        res.folderId = f.id;
        take(i, 1, 'folder', { shorthand: true, plain: `/${f.name}` });
        continue;
      }
    }
    // Repeats.
    // "Weekly review": a repeat word that opens the line is its title.
    if (i > 0) {
      const freq = matchFreqWord(i);
      if (freq) {
        res.repeat = freq.repeat;
        if (freq.day) out.day ??= freq.day;
        take(i, freq.len, 'repeat');
        continue;
      }
    }
    // "금요일마다", "평일마다": the "every" word after the day, where the language puts it there.
    if (E.postposed && is(i + 1, W.every) && !W.other.includes(t[i + 1]!.f)) {
      const wd = weekdayAt(i);
      if (wd !== null || is(i, W.weekday)) {
        res.repeat = { every: 'week', interval: 1, weekdays: wd === null ? [1, 2, 3, 4, 5] : [wd] };
        take(i, 2, 'repeat');
        continue;
      }
    }
    {
      const ev = matchEveryRepeat(i, true);
      if (ev) {
        res.repeat = ev.repeat;
        if (ev.day) out.day ??= ev.day;
        const tail = ev.len > 1 ? ` ${textOf(i + 1, ev.len - 1)}` : '';
        take(i, ev.len, 'repeat', ev.usedEv ? { shorthand: true, plain: `${plainWord('every', 'every')}${tail}` } : undefined);
        continue;
      }
    }
    // "until dec 20" ends a repeat read before or after it.
    if (is(i, W.until) && !until) {
      const d = dateAt(i + 1);
      if (d) {
        until = { day: d.day, word: i, part: take(i, 1 + d.len, 'repeat') };
        continue;
      }
    }
    if (res.repeat && is(i, W.for)) {
      const n = free(i + 1) && /^\d{1,3}$/.test(t[i + 1]!.f) && is(i + 2, W.times) && Number(t[i + 1]!.f) > 0 ? Number(t[i + 1]!.f) : null;
      if (n) {
        res.repeat = { ...res.repeat, count: n };
        take(i, 3, 'repeat');
        continue;
      }
    }
    // "10 times" after a repeat, with or without "for", and glued: "10krát", "10-krát", "10회".
    if (res.repeat && free(i) && /^\d{1,3}$/.test(t[i]!.f) && Number(t[i]!.f) > 0 && is(i + 1, W.times)) {
      res.repeat = { ...res.repeat, count: Number(t[i]!.f) };
      take(i, 2, 'repeat');
      continue;
    }
    {
      const glued = res.repeat && free(i) ? /^(\d{1,3})-?(\D+)$/.exec(t[i]!.f) : null;
      if (glued && W.times.includes(glued[2]!) && Number(glued[1]) > 0) {
        res.repeat = { ...res.repeat!, count: Number(glued[1]) };
        take(i, 1, 'repeat');
        continue;
      }
    }
    // "last friday of every month", "2nd tuesday of the month, monthly".
    {
      const nth = is(i, W.last) ? -1 : ordinalDay(i);
      const wd = nth !== null && (nth === -1 || nth <= 4) ? weekdayAt(i + 1) : null;
      if (nth !== null && wd !== null) {
        let j = i + 2;
        // "of": an "on" word, or a "from" or "for" word some languages use ("de", "van", "i").
        while (is(j, W.on) || is(j, W.from) || is(j, W.for)) j++;
        const len = is(j, W.every) && is(j + 1, W.month) ? 2 : is(j, W.monthly) ? 1 : 0;
        if (len) {
          res.repeat = { every: 'month', interval: 1, monthly: 'weekday', nth: nth as 1 | 2 | 3 | 4 | -1 };
          out.day ??= nextNthWeekday(today, nth, wd);
          take(i, j - i + len, 'repeat');
          continue;
        }
      }
    }
    // "tonight", "ce soir", "esta noche": the evening of today, or of the
    // day typed with it ("viernes por la noche" is Friday evening).
    {
      if (is(i, W.tonight)) {
        out.tonight = true;
        take(i, 1, 'date');
        continue;
      }
    }
    // "oct 20-25", "20-25 oct": a span inside one month, written as one word,
    // with a dot or an ordinal after each day ("20.-25. října", "20일~25일"),
    // or with the month in digits ("24.-26.10.").
    {
      const ord = W.ordinal.filter((o) => o !== '.').map((o) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      const span = new RegExp(`^(\\d{1,2})(?:${ord || '(?!)'})?\\.?[-–~〜](\\d{1,2})(?:${ord || '(?!)'})?$`);
      const inDigits = free(i) ? /^(\d{1,2})\.?[-–](\d{1,2})\.(\d{1,2})\.?$/.exec(t[i]!.f) : null;
      const m1 = monthAt(i);
      const r1 = m1 !== null && free(i + 1) ? span.exec(t[i + 1]!.f) : null;
      const r2 = r1 || !free(i) ? null : span.exec(t[i]!.f);
      const m2 = r2 ? monthAt(i + 1) : null;
      const hit = inDigits && Number(inDigits[3]) >= 1 && Number(inDigits[3]) <= 12 ? { mo: Number(inDigits[3]) - 1, r: inDigits, one: true }
        : r1 && m1 !== null ? { mo: m1, r: r1, one: false } : r2 && m2 !== null ? { mo: m2, r: r2, one: false } : null;
      if (hit && Number(hit.r[2]) > Number(hit.r[1])) {
        const start = runningSpan(hit.mo, Number(hit.r[1]), Number(hit.r[2])) ?? upcoming(hit.mo, Number(hit.r[1]));
        const end = start ? `${start.slice(0, 8)}${hit.r[2]!.padStart(2, '0')}` : null;
        if (start && end && shiftDay(end, 0) === end) {
          out.day = start;
          out.end = end;
          endPart = take(i, hit.one ? 1 : 2, 'span');
          continue;
        }
      }
    }
    // "20. bis 25. okt", "del 20 al 25 d'octubre": a day, "to", then a date
    // that names the month for both.
    {
      const lead = is(i, W.from) || is(i, W.on) ? 1 : 0;
      const d1 = /^\d{1,2}\.?$/.test(t[i + lead]?.raw ?? '') || NO_SPACE.test(t[i + lead]?.f ?? '') ? ordinalDay(i + lead) : null;
      const k = i + lead + 1;
      const e = d1 !== null && free(k) && (W.to.includes(t[k]!.f) || t[k]!.f === '-') ? dateAt(k + 1) : null;
      if (d1 !== null && e?.kind === 'month' && d1 < Number(e.day.slice(8))) {
        out.day = `${e.day.slice(0, 8)}${String(d1).padStart(2, '0')}`;
        out.end = e.day;
        endPart = take(i, lead + 2 + e.len, 'span');
        continue;
      }
    }
    // "in 2 hours", "in 30 minutes": from the clock, so only with one.
    if (ctx.now && !out.time && !out.day && is(i, W.in)) {
      const a = amountAt(i + 1);
      if (a && (a.unit === 'minute' || a.unit === 'hour')) {
        const at = minutesOf(ctx.now) + a.n * UNIT_MINUTES[a.unit];
        out.day = shiftDay(today, Math.floor(at / 1440));
        out.time = timeFromMinutes(at);
        take(i, 1 + a.len, 'time');
        continue;
      }
    }
    // "tomorrow morning", "fri evening", "this afternoon": a part of the day
    // after a day or "this" (a time typed with it wins, as with "tonight").
    {
      const lead = is(i, W.this) ? 1 : 0;
      const part = lead || i === dateEnd ? (is(i + lead, W.morning) ? '09:00' : is(i + lead, W.afternoon) ? '15:00' : is(i + lead, W.evening) ? '19:00' : null) : null;
      if (part && !out.dayPart) {
        out.dayPart = part;
        take(i, lead + 1, 'time');
        continue;
      }
    }
    // Time ranges, then times.
    // The first time wins: a later one stays in the title, never replaces it.
    const r = out.time ? null : rangeAt(i);
    if (r) {
      out.time = r.time;
      out.timeEnd = r.end;
      timeText = textOf(i, r.len);
      take(i, r.len, 'time');
      continue;
    }
    const tm = out.time ? null : timeAt(i);
    if (tm) {
      out.time = tm.time;
      timeText = textOf(i, tm.len);
      midnight = tm.time === '00:00' && !/\d/.test(timeText);
      take(i, tm.len, 'time');
      continue;
    }
    // Bare duration (`30m`, `60m`, `2h`, `1h 30m`) after `timeAt`, so French/Portuguese
    // `15h` is always read as 15:00 first. Dropped back into the title when no start time exists.
    if (!out.durationMin) {
      const bare = parseShorthandDuration(raw, true);
      if (bare) {
        let mins = bare.minutes;
        let canonical = bare.canonical;
        let len = 1;
        if (/^\d{1,2}h$/i.test(raw) && free(i + 1) && /^\d{1,2}m$/i.test(t[i + 1]!.raw)) {
          const extra = parseCompactDuration(t[i + 1]!.raw);
          if (extra && mins + extra.minutes <= 1440) {
            mins += extra.minutes;
            canonical = `${canonical}${extra.canonical}`;
            len = 2;
          }
        }
        out.durationMin = mins;
        durationPart = take(i, len, 'duration', { shorthand: true, plain: `${plainWord('for', 'for')} ${canonical}` });
        continue;
      }
    }
    // Dates, and a span "16.10. to 18.10.".
    // "from" before a span is part of it: "from oct 20 to oct 25".
    const lead = is(i, W.from) ? 1 : 0;
    const d = dateAt(i + lead);
    if (d) {
      const k = i + lead + d.len;
      if (free(k) && (W.to.includes(t[k]!.f) || t[k]!.f === '-')) {
        const e = dateAt(k + 1);
        // "fri to sun", "seg a sex": a weekday end is the first one after the start.
        if (e && e.kind === 'weekday' && d.kind === 'weekday' && e.day <= d.day) e.day = shiftDay(e.day, 7);
        // "10月 20日 〜 25日": a day alone after a date with a month ends in that
        // month. A number that starts an amount is no end day: Turkish "kadar"
        // is "to" and "until", and "20 Aralık'a kadar 30 dk" is until Dec 20.
        const amount = amountAt(k + 1);
        const startsAmount = !!amount && !(amount.len === 1 && W.ordinal.some((o) => o !== '.' && t[k + 1]!.f.endsWith(o)));
        const endDay = !e && d.kind === 'month' && !startsAmount ? ordinalDay(k + 1) : null;
        if (endDay !== null && endDay > Number(d.day.slice(8)) && monthAt(k + 2) === null) {
          const end = `${d.day.slice(0, 8)}${String(endDay).padStart(2, '0')}`;
          if (shiftDay(end, 0) === end) {
            out.day = d.day;
            out.end = end;
            endPart = take(i, lead + d.len + 2, 'span');
            continue;
          }
        }
        // A start the reader rolled into next year, with an end still to
        // come this year, is a span under way: "oct 10 to oct 20" on the 14th.
        const lastYear = `${Number(d.day.slice(0, 4)) - 1}${d.day.slice(4)}`;
        const thisYear = (day: string) => day.slice(0, 4) === today.slice(0, 4);
        if (e && e.day < d.day && shiftDay(lastYear, 0) === lastYear && thisYear(lastYear) && thisYear(e.day) && lastYear < e.day && e.day >= today) d.day = lastYear;
        if (e && e.day > d.day) {
          out.day = d.day;
          out.end = e.day;
          endPart = take(i, lead + d.len + 1 + e.len, 'span');
          continue;
        }
      }
      // "every friday from oct 16": after a repeat, "from" names where it starts.
      if (lead && res.repeat && !out.day) {
        out.day = d.day;
        take(i, lead + d.len, 'date');
        continue;
      }
      if (lead) continue;
      // "12月20日 まで", "20 Aralık'a kadar": "until" after the date, where the
      // language puts it there. It ends a repeat read before or after it.
      if (E.postposed && is(k, W.until) && !until) {
        until = { day: d.day, word: k, part: take(i, d.len + 1, 'repeat') };
        continue;
      }
      if (!out.day) {
        out.day = d.day;
        if (guessed.has(d.day)) res.guessedYear = true;
        weekdayDay = d.kind === 'weekday';
        dateEnd = i + d.len;
        take(i, d.len, 'date', d.shorthand ? { shorthand: true, plain: d.plain } : undefined);
        continue;
      }
    }
  }

  if (until && res.repeat) res.repeat = { ...res.repeat, until: until.day };
  // The pieces of one word with no spaces join again with no space between them.
  res.title = joinTokens(t.filter((x) => !x.used));
  // A dangling "at" or "on" read nothing; it stays text only inside the title.

  // "tonight", "this evening", "tomorrow morning": the part's time. A time
  // typed with an afternoon or evening is then: "tonight at 8" is 20:00.
  const part = out.tonight ? '19:00' : out.dayPart;
  if (part && !out.time) {
    out.time = part;
    // Typed after 19:00, "tonight" is the next full hour.
    if (out.tonight && ctx.now && ctx.now >= part && (out.day ?? today) === today) {
      const at = (Math.floor(minutesOf(ctx.now) / 60) + 1) * 60;
      out.day = shiftDay(today, Math.floor(at / 1440));
      out.time = timeFromMinutes(at);
    }
  } else if (part) {
    const h = Number(out.time!.slice(0, 2));
    if (part >= '12:00' && h >= 1 && h < 12 && !/\d\s*a/i.test(timeText)) out.time = timeFromMinutes(minutesOf(out.time!) + 720);
    // Midnight tonight is where today ends, not where it began.
    if (out.tonight && out.time === '00:00' && (out.day ?? today) === today && !res.repeat) out.day = shiftDay(today, 1);
  }
  const rangeHasEnd = !!out.timeEnd;
  if (out.durationMin && out.time && !out.timeEnd) out.timeEnd = timeFromMinutes(minutesOf(out.time) + out.durationMin);
  // A weekly repeat on named weekdays starts on the first of them from the
  // day typed: "every other friday in 3 days" begins on a Friday.
  if (res.repeat?.weekdays?.length && out.day && !res.repeat.weekdays.includes(weekdayOf(out.day))) {
    const from = out.day;
    out.day = shiftDay(from, Math.min(...res.repeat.weekdays.map((w) => (w - weekdayOf(from) + 7) % 7)));
  }
  if (res.repeat && !out.day) {
    // A series starts on its first occurrence from today.
    const start = res.repeat.weekdays?.length
      ? shiftDay(today, Math.min(...res.repeat.weekdays.map((w) => (w - weekdayOf(today) + 7) % 7)))
      : today;
    out.day = res.repeat.until ? start : (nextOccurrence(start, undefined, start) ?? start);
  }
  if (out.tonight && !out.day) out.day = today;
  // "midnight" with no day typed is the one where today ends.
  if (midnight && ctx.now && !out.day && (ctx.defaultDay ?? today) === today) out.day = shiftDay(today, 1);
  if ((out.time || res.alerts.length || out.durationDays) && !out.day) out.day = ctx.defaultDay ?? today;
  // A weekday whose time is gone today is next week's: "fri 3pm" on a Friday at 16:00.
  if (ctx.now && weekdayDay && !res.repeat && out.day === today && out.time && out.time < ctx.now) out.day = shiftDay(today, 7);
  const spanEnd = out.end;
  if (out.durationDays && out.day && !out.end && out.durationDays > 1) out.end = shiftDay(out.day, out.durationDays - 1);
  if (out.day) res.day = out.day;
  if (out.end) res.end = out.end;
  if (out.time) res.time = out.time;
  if (out.timeEnd && out.time && out.timeEnd !== out.time) res.timeEnd = out.timeEnd;

  // What the schedule cannot keep is read again as text (normalizeSchedule in schedule.ts).
  const drop: number[] = [];
  const dropPart = (p: number) => {
    if (p < 0) return;
    const [from, len] = spans[p]!;
    for (let k = from; k < from + len; k++) drop.push(k);
  };
  const type = res.type ?? ctx.as ?? 'event';
  // "until" with no repeat: the word stays text, its date is the day.
  if (until && !res.repeat) drop.push(until.word);
  // Journal entries do not repeat: the whole phrase stays, "every friday" with its weekday.
  else if (type === 'journal') res.parts.forEach((p, k) => p.kind === 'repeat' && dropPart(k));
  // A series that would end before it starts.
  else if (until && res.day && until.day < res.day) dropPart(until.part);
  // "for 30m" after a range, which has its end already, or with no time to
  // start from: an all-day item has no length.
  if (out.durationMin && (rangeHasEnd || !out.time)) dropPart(durationPart);
  // "for 3 days" after a span that ends already.
  if (out.durationDays && spanEnd) dropPart(durationPart);
  // A journal entry has no end day, and a span ends within a year of its day.
  if (res.end && (type === 'journal' || !scheduleOf({ journalDate: res.day, dateEnd: res.end }, 'event')?.end)) dropPart(spanEnd ? endPart : durationPart);
  // Caller-restricted fields (e.g. inline checkbox quick-add keeps only date/time/repeat/priority).
  if (ctx.only) {
    res.parts.forEach((p, k) => {
      if (!ctx.only!.includes(p.kind)) dropPart(k);
    });
  }
  return { res, drop };
}

/** The next `nth` (1..4, or -1 for the last) weekday `wd` of a month, from today on. */
function nextNthWeekday(today: string, nth: number, wd: number): string {
  for (let k = 0; k < 70; k++) {
    const iso = shiftDay(today, k);
    if (weekdayOf(iso) !== wd) continue;
    if (nth === -1 ? shiftDay(iso, 7).slice(5, 7) !== iso.slice(5, 7) : Math.ceil(Number(iso.slice(8)) / 7) === nth) return iso;
  }
  return today;
}

/** The next day of the month `d` from today on, skipping months without it. */
function nextMonthDay(today: string, d: number): string {
  for (let m = 0; m < 14; m++) {
    const y = Number(today.slice(0, 4));
    const mo = Number(today.slice(5, 7)) - 1 + m;
    const iso = `${y + Math.floor(mo / 12)}-${String((mo % 12) + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (shiftDay(iso, 0) === iso && iso >= today) return iso;
  }
  return today;
}

/** The same day `n` months on, or the last day of that month when it is shorter. */
function addMonths(day: string, n: number): string {
  const mo = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + n;
  const head = `${Math.floor(mo / 12)}-${String((mo % 12) + 1).padStart(2, '0')}-`;
  for (let d = Number(day.slice(8)); ; d--) {
    const iso = `${head}${String(d).padStart(2, '0')}`;
    if (shiftDay(iso, 0) === iso) return iso;
  }
}
