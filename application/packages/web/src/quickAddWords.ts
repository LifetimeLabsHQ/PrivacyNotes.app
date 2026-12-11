import { foldForMatch } from './textMatch';

/**
 * The words a language reads in: the catalog lists of `quickAdd.json` and the
 * weekday, month and relative-day names Intl writes, built once per locale.
 */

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
  /** A task's priority in plain words: "high priority". */
  | 'priorityHigh' | 'priorityMedium' | 'priorityLow'
  /** Number words before a unit, in order from one, one word each ("every two weeks"). */
  | 'numbers'
  /** A word that counts as one before a unit: "in a week". */
  | 'a',
  string[]
>;

/** First raw (unfolded) catalog word per key, for localized plain-words hints. */
export const rawWordsCache = new WeakMap<QuickAddWords, Partial<Record<keyof QuickAddWords, string>>>();
/** Raw (unfolded) localized relative-day words ("today", "tomorrow") from Intl. */
export const rawRelCache = new WeakMap<EngineWords, { today?: string; tomorrow?: string }>();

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
export function apos(w: string): string {
  return w.replace(/[’‘ʼ`´]/g, "'");
}

export function strip(w: string): string {
  return foldForMatch(apos(w)).replace(/[.,]+$/, '').trim();
}

/** Lower case with the accents kept. */
export function lower(w: string): string {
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
