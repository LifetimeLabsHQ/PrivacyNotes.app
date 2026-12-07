/**
 * Pure, deterministic template syntax and resolution engine (`{{...}}`).
 *
 * Covers Obsidian Core Templates, Joplin Templates built-ins, safe static
 * Obsidian Templater / Logseq tokens, and PrivacyNotes zero-YAML inline
 * fill-in prompts (`{{ask:...}}`, `{{pick:...}}`, `{{ask-date:...}}`,
 * `{{ask-time:...}}`, `{{ask-num:...}}`).
 *
 * Zero code execution (`eval` / `Function`), zero external date libraries,
 * CommonMark code-block/inline-code protection, TipTap markdown unescaping,
 * and single-pass non-recursive substitution.
 * Spec: docs/internal/specs/templates.md (section 4)
 */
import { dateLocale, formatInstant, WEEK_START_DAY, weekStartSetting, type WeekStart } from '../intlFormat';
import { toLocalIso } from '../localDate';

/** Collision-free Private-Use-Area marker used transiently during TipTap insertion.
 *  Never persisted into IndexedDB or synced. */
export const TEMPLATE_CURSOR_SENTINEL = '\uE000PN_CURSOR\uE001';

/** Safety caps. Spec: docs/internal/specs/templates.md (sections 4.1-4.3) */
const MAX_TEMPLATE_TOKEN_LEN = 200;
export const MAX_TEMPLATE_PROMPTS = 20;
const MAX_PROMPT_ANSWER_CHARS = 2_000;
const MAX_CLIPBOARD_CHARS = 50_000;

const MAX_OFFSET_DAYS = 36_500;
const MAX_OFFSET_WEEKS = 5_200;
const MAX_OFFSET_MONTHS = 1_200;
const MAX_OFFSET_YEARS = 100;

type TemplatePromptKind = 'text' | 'pick' | 'date' | 'time' | 'number';

export interface TemplatePrompt {
  /** Normalized lookup key (trimmed lowercase label). */
  key: string;
  /** Human label displayed in the Fill-in modal (first-seen casing). */
  label: string;
  kind: TemplatePromptKind;
  defaultValue: string;
  /** Non-empty option list when `kind === 'pick'`. */
  options?: string[];
}

export interface TemplateContext {
  /** Reference local Date for date/time/offset tokens (defaults to now). */
  referenceDate?: Date;
  /** Target note title (existing note on `/` insert, or resolved title for body). */
  title?: string;
  /** Target folder name/path (empty if unfiled). */
  folder?: string;
  /** Target tags (without leading `#` or with; normalized to `#tag` list). */
  tags?: readonly string[];
  /** Target note creation timestamp (ISO string or Date; defaults to referenceDate). */
  createdAt?: string | Date;
  /** Target note UUID. */
  noteId?: string;
  /** Plain clipboard text captured synchronously on explicit user gesture.
   *  Must be omitted/empty for default-template auto-apply and previews. */
  clipboard?: string;
  /** Optional locale override (defaults to active app date locale). */
  locale?: string;
  /** Optional week start override (defaults to synced `weekStartSetting()`). */
  weekStart?: WeekStart;
  /** Optional deterministic UUID provider for tests. */
  makeUuid?: () => string;
  /** User answers from `TemplateFillModal`, keyed by `TemplatePrompt.key`. */
  answers?: Readonly<Record<string, string>>;
}

export interface ResolvedTemplateText {
  text: string;
  /** Character offset of the first `{{cursor}}` in `text`, or `null` if none. */
  cursorOffset: number | null;
}

// ---------------------------------------------------------------------------
// 1. TipTap markdown unescaping inside tokens
// ---------------------------------------------------------------------------

/** Unescape markdown escapes that TipTap's TextWithMarkdown / escapeCellPipes
 *  insert when a template is edited in Rich mode. */
function unescapeTokenInner(raw: string): string {
  return raw
    .replace(/&(amp|lt|gt);/g, (_, e: string) => (e === 'amp' ? '&' : e === 'lt' ? '<' : '>'))
    .replace(/\\([\\[\]|_*~$`<>])/g, '$1');
}

// ---------------------------------------------------------------------------
// 2. CommonMark code-block and inline-code masker
// ---------------------------------------------------------------------------

interface Span {
  start: number;
  end: number;
}

/**
 * Find every fenced code block (including inside `>` blockquotes) and
 * matching N-backtick inline code span in linear time so `{{...}}` inside
 * code stays untouched.
 */
function findCodeRanges(src: string): Span[] {
  const ranges: Span[] = [];
  let i = 0;
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let fenceStart = -1;

  while (i < src.length) {
    const lineStart = i;
    let lineEnd = src.indexOf('\n', i);
    if (lineEnd === -1) lineEnd = src.length;
    const line = src.slice(lineStart, lineEnd);

    // Strip optional blockquote prefixes and up to 3 leading spaces per CommonMark.
    const stripped = line.replace(/^(?:[ ]{0,3}>[ ]?)*[ ]{0,3}/, '');
    if (fenceChar === null) {
      const open = /^(`{3,}|~{3,})/.exec(stripped);
      if (open) {
        const marker = open[1]!;
        const rest = stripped.slice(marker.length);
        // Backtick info strings cannot contain backticks per CommonMark.
        if (marker[0] === '~' || !rest.includes('`')) {
          fenceChar = marker[0] as '`' | '~';
          fenceLen = marker.length;
          fenceStart = lineStart;
        }
      }
      if (fenceChar === null) {
        // Scan inline N-backtick code spans on this non-fenced line.
        let j = lineStart;
        while (j < lineEnd) {
          if (src[j] === '\\' && j + 1 < lineEnd) {
            j += 2;
            continue;
          }
          if (src[j] === '`') {
            let ticks = 0;
            while (j + ticks < lineEnd && src[j + ticks] === '`') ticks++;
            const spanStart = j;
            j += ticks;
            // Find exact matching closing run of `ticks` backticks on this line.
            let closed = -1;
            let k = j;
            while (k < lineEnd) {
              if (src[k] === '`') {
                let run = 0;
                while (k + run < lineEnd && src[k + run] === '`') run++;
                if (run === ticks) {
                  closed = k + run;
                  break;
                }
                k += run;
              } else {
                k++;
              }
            }
            if (closed !== -1) {
              ranges.push({ start: spanStart, end: closed });
              j = closed;
            }
          } else {
            j++;
          }
        }
      }
    } else {
      const closeRe = fenceChar === '`' ? /^`{3,}[ \t]*$/ : /^~{3,}[ \t]*$/;
      const trimmed = stripped.trimEnd();
      if (closeRe.test(trimmed) && trimmed.length >= fenceLen) {
        ranges.push({ start: fenceStart, end: lineEnd });
        fenceChar = null;
        fenceLen = 0;
        fenceStart = -1;
      }
    }

    i = lineEnd < src.length ? lineEnd + 1 : src.length;
  }

  if (fenceChar !== null && fenceStart >= 0) {
    ranges.push({ start: fenceStart, end: src.length });
  }
  return ranges;
}

// ---------------------------------------------------------------------------
// 3. Date/time arithmetic & Moment/Day.js format engine (zero external deps)
// ---------------------------------------------------------------------------

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** Add local calendar days/weeks/months/years without DST millisecond drift. */
function addCalendarOffset(base: Date, amount: number, unit: 'd' | 'w' | 'm' | 'y'): Date {
  const y = base.getFullYear();
  const m = base.getMonth();
  const d = base.getDate();
  const hh = base.getHours();
  const mm = base.getMinutes();
  const ss = base.getSeconds();
  const ms = base.getMilliseconds();

  if (unit === 'd') {
    return new Date(y, m, d + clamp(amount, -MAX_OFFSET_DAYS, MAX_OFFSET_DAYS), hh, mm, ss, ms);
  }
  if (unit === 'w') {
    return new Date(y, m, d + clamp(amount, -MAX_OFFSET_WEEKS, MAX_OFFSET_WEEKS) * 7, hh, mm, ss, ms);
  }
  if (unit === 'm') {
    const clamped = clamp(amount, -MAX_OFFSET_MONTHS, MAX_OFFSET_MONTHS);
    const totalMonths = y * 12 + m + clamped;
    const targetY = Math.floor(totalMonths / 12);
    const targetM = ((totalMonths % 12) + 12) % 12;
    const maxDay = new Date(targetY, targetM + 1, 0).getDate();
    return new Date(targetY, targetM, Math.min(d, maxDay), hh, mm, ss, ms);
  }
  const targetY = y + clamp(amount, -MAX_OFFSET_YEARS, MAX_OFFSET_YEARS);
  const maxDay = new Date(targetY, m + 1, 0).getDate();
  return new Date(targetY, m, Math.min(d, maxDay), hh, mm, ss, ms);
}

/** ISO 8601 week number (1..53) and ISO week-year (`GGGG`) for a local Date. */
function isoWeekParts(d: Date): { weekYear: number; week: number } {
  const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = utc.getUTCDay() || 7; // Monday = 1 .. Sunday = 7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const weekYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(weekYear, 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return { weekYear, week };
}

/** Resolve first weekday (0 = Sunday .. 6 = Saturday) from WeekStart + locale. */
function resolveWeekStartDay(pref: WeekStart, localeTag: string): number {
  if (pref !== 'auto') return WEEK_START_DAY[pref];
  try {
    const loc = new Intl.Locale(localeTag) as Intl.Locale & {
      getWeekInfo?: () => { firstDay?: number };
      weekInfo?: { firstDay?: number };
    };
    const info = typeof loc.getWeekInfo === 'function' ? loc.getWeekInfo() : loc.weekInfo;
    // Intl weekInfo uses 1 = Monday .. 7 = Sunday.
    if (info && typeof info.firstDay === 'number') {
      return info.firstDay % 7;
    }
  } catch {
    // Fall back below.
  }
  return /^en-us(?:-|$)/i.test(localeTag) ? 0 : 1;
}

function startOfWeekDate(base: Date, firstDay: number): Date {
  const diff = (base.getDay() - firstDay + 7) % 7;
  return addCalendarOffset(base, -diff, 'd');
}

function englishOrdinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1: return `${day}st`;
    case 2: return `${day}nd`;
    case 3: return `${day}rd`;
    default: return `${day}th`;
  }
}

const FORMAT_TOKENS = [
  'GGGG', 'gggg', 'YYYY', 'MMMM', 'dddd', 'MMM', 'ddd', 'YY', 'MM', 'DD', 'Do', 'dd',
  'HH', 'hh', 'mm', 'ss', 'WW', 'ww', 'M', 'D', 'H', 'h', 'A', 'a', 'W', 'w', 'Q',
] as const;
type FormatToken = (typeof FORMAT_TOKENS)[number];

/**
 * Format a local `Date` with Moment/Day.js format tokens (`GGGG`, `gggg`, `YYYY`,
 * `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `Do`, `D`, `dddd`, `ddd`, `dd`,
 * `HH`, `H`, `hh`, `h`, `mm`, `ss`, `A`, `a`, `WW`, `ww`, `W`, `w`, `Q`, and `[literal]`).
 * Unknown letters pass through verbatim (never throwing on user patterns).
 */
export function formatTemplateDate(d: Date, pattern: string, localeTag?: string): string {
  if (Number.isNaN(d.getTime())) return '';
  const tag = localeTag || dateLocale();
  const two = (n: number) => String(n).padStart(2, '0');
  const h24 = d.getHours();
  const h12 = h24 % 12 || 12;
  let isoCache: { weekYear: number; week: number } | null = null;
  const iso = () => (isoCache ??= isoWeekParts(d));

  const formatPart = (opts: Intl.DateTimeFormatOptions) =>
    // date-ok: user-authored Moment template format token (MMMM/MMM/dddd/ddd/dd)
    new Intl.DateTimeFormat(tag, opts).format(d);

  const valueOf = (tok: FormatToken): string => {
    switch (tok) {
      case 'GGGG':
      case 'gggg': return String(iso().weekYear).padStart(4, '0');
      case 'YYYY': return String(d.getFullYear()).padStart(4, '0');
      case 'YY': return two(Math.abs(d.getFullYear()) % 100);
      case 'MMMM': return formatPart({ month: 'long' });
      case 'MMM': return formatPart({ month: 'short' });
      case 'MM': return two(d.getMonth() + 1);
      case 'M': return String(d.getMonth() + 1);
      case 'DD': return two(d.getDate());
      case 'Do': return /^en(?:-|$)/i.test(tag) ? englishOrdinal(d.getDate()) : String(d.getDate());
      case 'D': return String(d.getDate());
      case 'dddd': return formatPart({ weekday: 'long' });
      case 'ddd': return formatPart({ weekday: 'short' });
      case 'dd': return formatPart({ weekday: 'short' });
      case 'HH': return two(h24);
      case 'H': return String(h24);
      case 'hh': return two(h12);
      case 'h': return String(h12);
      case 'mm': return two(d.getMinutes());
      case 'ss': return two(d.getSeconds());
      case 'A': return h24 < 12 ? 'AM' : 'PM';
      case 'a': return h24 < 12 ? 'am' : 'pm';
      case 'WW':
      case 'ww': return two(iso().week);
      case 'W':
      case 'w': return String(iso().week);
      case 'Q': return String(Math.floor(d.getMonth() / 3) + 1);
    }
  };

  let out = '';
  let i = 0;
  while (i < pattern.length) {
    if (pattern[i] === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end !== -1) {
        out += pattern.slice(i + 1, end);
        i = end + 1;
        continue;
      }
    }
    const tok = FORMAT_TOKENS.find((t) => pattern.startsWith(t, i));
    if (tok) {
      out += valueOf(tok);
      i += tok.length;
      continue;
    }
    out += pattern[i];
    i += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. Token & Fill-in Prompt Scanner
// ---------------------------------------------------------------------------

interface ParsedPromptToken {
  prompt: TemplatePrompt;
  /** Optional format string for `ask-date:Label:FORMAT`. */
  dateFormat?: string;
}

function normalizePromptKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

function parsePromptToken(inner: string): ParsedPromptToken | null {
  if (inner.startsWith('ask:')) {
    const rest = inner.slice(4);
    const eq = rest.indexOf('=');
    const label = (eq === -1 ? rest : rest.slice(0, eq)).trim();
    if (!label) return null;
    const defaultValue = eq === -1 ? '' : rest.slice(eq + 1).trim();
    return {
      prompt: { key: normalizePromptKey(label), label, kind: 'text', defaultValue },
    };
  }
  if (inner.startsWith('pick:')) {
    const rest = inner.slice(5);
    const bar = rest.indexOf('|');
    if (bar === -1) return null;
    const label = rest.slice(0, bar).trim();
    const options = rest
      .slice(bar + 1)
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (!label || options.length === 0) return null;
    return {
      prompt: { key: normalizePromptKey(label), label, kind: 'pick', defaultValue: options[0]!, options },
    };
  }
  if (inner.startsWith('ask-date:')) {
    const rest = inner.slice(9);
    // Split on FIRST `:` after label so formats like `YYYY-MM-DD HH:mm` stay intact.
    const colon = rest.indexOf(':');
    const label = (colon === -1 ? rest : rest.slice(0, colon)).trim();
    if (!label) return null;
    const dateFormat = colon === -1 ? undefined : rest.slice(colon + 1).trim() || undefined;
    return {
      prompt: { key: normalizePromptKey(label), label, kind: 'date', defaultValue: '' },
      dateFormat,
    };
  }
  if (inner.startsWith('ask-time:')) {
    const rest = inner.slice(9);
    const eq = rest.indexOf('=');
    const label = (eq === -1 ? rest : rest.slice(0, eq)).trim();
    if (!label) return null;
    const defaultValue = eq === -1 ? '' : rest.slice(eq + 1).trim();
    return {
      prompt: { key: normalizePromptKey(label), label, kind: 'time', defaultValue },
    };
  }
  if (inner.startsWith('ask-num:')) {
    const rest = inner.slice(8);
    const eq = rest.indexOf('=');
    const label = (eq === -1 ? rest : rest.slice(0, eq)).trim();
    if (!label) return null;
    const defaultValue = eq === -1 ? '' : rest.slice(eq + 1).trim();
    return {
      prompt: { key: normalizePromptKey(label), label, kind: 'number', defaultValue },
    };
  }
  return null;
}

interface ScannedToken {
  /** Start index of the full match (including leading backslash if escaped). */
  start: number;
  /** End index (exclusive) right after `}}`. */
  end: number;
  /** Escaped literal (`{{!foo}}` or `\{{foo}}` or `\\{{foo}}`). */
  escapedLiteral?: string;
  /** Unescaped inner text between `{{` and `}}`. */
  inner: string;
}

/**
 * Linear single-pass scanner finding all `{{...}}` tokens outside code ranges.
 * Handles triple braces `{{{date}}}` by matching the innermost `{{date}}`.
 */
function scanTokens(src: string): ScannedToken[] {
  const codeRanges = findCodeRanges(src);
  let rangeIdx = 0;
  const inCode = (pos: number): number => {
    while (rangeIdx < codeRanges.length && codeRanges[rangeIdx]!.end <= pos) rangeIdx++;
    const r = codeRanges[rangeIdx];
    return r && pos >= r.start && pos < r.end ? r.end : -1;
  };

  const out: ScannedToken[] = [];
  let i = 0;
  while (i < src.length) {
    const skipTo = inCode(i);
    if (skipTo !== -1) {
      i = skipTo;
      continue;
    }

    // Check for `\{{...}}` or `\\{{...}}` explicit escape before `{{`.
    let escapePrefixLen = 0;
    if (src[i] === '\\') {
      if (src.startsWith('\\{{', i)) {
        escapePrefixLen = 1;
      } else if (src.startsWith('\\\\{{', i)) {
        escapePrefixLen = 2;
      }
    }

    const openAt = i + escapePrefixLen;
    if (src[openAt] === '{' && src[openAt + 1] === '{') {
      // Handle triple-or-more opening braces `{{{date}}}`: skip leading extra `{`
      // unless escaped with leading backslash.
      if (escapePrefixLen === 0 && src[openAt + 2] === '{') {
        i = openAt + 1;
        continue;
      }
      const searchFrom = openAt + 2;
      const limit = Math.min(src.length, searchFrom + MAX_TEMPLATE_TOKEN_LEN);
      const closeAt = src.indexOf('}}', searchFrom);
      if (closeAt !== -1 && closeAt <= limit) {
        const rawInner = src.slice(searchFrom, closeAt);
        // Tokens cannot span newlines or contain nested `{{`.
        if (!rawInner.includes('\n') && !rawInner.includes('\r') && !rawInner.includes('{{')) {
          if (escapePrefixLen > 0) {
            out.push({
              start: i,
              end: closeAt + 2,
              escapedLiteral: `{{${rawInner}}}`,
              inner: rawInner,
            });
          } else if (rawInner.startsWith('!') && rawInner.length > 1) {
            out.push({
              start: openAt,
              end: closeAt + 2,
              escapedLiteral: `{{${rawInner.slice(1)}}}`,
              inner: rawInner,
            });
          } else {
            out.push({
              start: openAt,
              end: closeAt + 2,
              inner: unescapeTokenInner(rawInner).trim(),
            });
          }
          i = closeAt + 2;
          continue;
        }
      }
    }
    i++;
  }
  return out;
}

/**
 * Extract unique fill-in prompts across `defaultTitle` and `body` in first-seen
 * order (capped at `MAX_TEMPLATE_PROMPTS`). Deduplicated by normalized label;
 * first-seen prompt kind wins on collision.
 */
export function extractTemplatePrompts(
  defaultTitle: string | undefined,
  body: string,
  referenceDate: Date = new Date(),
): TemplatePrompt[] {
  const seen = new Map<string, TemplatePrompt>();
  const todayIso = toLocalIso(referenceDate);
  const nowTime = `${String(referenceDate.getHours()).padStart(2, '0')}:${String(referenceDate.getMinutes()).padStart(2, '0')}`;

  const collect = (text: string) => {
    if (!text) return;
    for (const tok of scanTokens(text)) {
      if (tok.escapedLiteral !== undefined) continue;
      const parsed = parsePromptToken(tok.inner);
      if (!parsed) continue;
      if (seen.has(parsed.prompt.key)) continue;
      if (seen.size >= MAX_TEMPLATE_PROMPTS) continue;
      const p = { ...parsed.prompt };
      if (p.kind === 'date' && !p.defaultValue) p.defaultValue = todayIso;
      if (p.kind === 'time' && !p.defaultValue) p.defaultValue = nowTime;
      seen.set(p.key, p);
    }
  };

  if (defaultTitle) collect(defaultTitle);
  collect(body);
  return [...seen.values()];
}

/** True when `title` or `body` references `{{clipboard}}` outside code blocks. */
export function hasClipboardToken(defaultTitle: string | undefined, body: string): boolean {
  const check = (text: string) =>
    scanTokens(text).some((t) => t.escapedLiteral === undefined && t.inner === 'clipboard');
  return Boolean((defaultTitle && check(defaultTitle)) || check(body));
}

/** Extract compact unique token preview badges for list rows (e.g. `['{{date}}', '{{ask:Client}}']`). */
export function listTemplateTokenLabels(defaultTitle: string | undefined, body: string, max = 3): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const collect = (text: string) => {
    if (!text || out.length >= max) return;
    for (const tok of scanTokens(text)) {
      if (tok.escapedLiteral !== undefined || !tok.inner) continue;
      const label = `{{${tok.inner}}}`;
      if (seen.has(label)) continue;
      seen.add(label);
      out.push(label);
      if (out.length >= max) break;
    }
  };
  if (defaultTitle) collect(defaultTitle);
  collect(body);
  return out;
}

// ---------------------------------------------------------------------------
// 5. Resolution
// ---------------------------------------------------------------------------

/** Detect whether `pos` sits inside a Markdown pipe-table row, heading, or task item line. */
function lineContextAt(src: string, pos: number): 'table' | 'singleLine' | 'normal' {
  const lineStart = src.lastIndexOf('\n', pos - 1) + 1;
  const lineEndIdx = src.indexOf('\n', pos);
  const line = src.slice(lineStart, lineEndIdx === -1 ? src.length : lineEndIdx);
  const trimmed = line.trimStart();
  if (trimmed.startsWith('|') && trimmed.includes('|', 1)) return 'table';
  if (/^(?:#{1,6}\s|[-*+]\s+\[[ xX]\]\s)/.test(trimmed)) return 'singleLine';
  return 'normal';
}

function sanitizeInsertedValue(
  value: string,
  target: 'title' | 'body',
  lineCtx: 'table' | 'singleLine' | 'normal',
  maxChars: number,
): string {
  const clipped = value.slice(0, maxChars);
  if (target === 'title' || lineCtx === 'singleLine') {
    return clipped.replace(/[\r\n]+/g, ' ');
  }
  if (lineCtx === 'table') {
    return clipped.replace(/[\r\n]+/g, ' ').replace(/[\\|]/g, '\\$&');
  }
  return clipped;
}

function parseIsoLocalDay(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatDefaultDate(d: Date): string {
  return formatInstant(d, 'date');
}

function formatDefaultTime(d: Date): string {
  return formatInstant(d, 'time');
}

function formatDefaultDateTime(d: Date): string {
  return formatInstant(d, 'dateTime');
}

function resolveBuiltInToken(
  inner: string,
  ctx: TemplateContext,
  target: 'title' | 'body',
): { handled: true; value: string; isCursor?: boolean; isUserText?: boolean } | { handled: false } {
  const ref = ctx.referenceDate ?? new Date();
  const locale = ctx.locale;
  const localeTag = locale || dateLocale();
  const wkStart = resolveWeekStartDay(ctx.weekStart ?? weekStartSetting(), localeTag);

  // Cursor marker (`{{cursor}}` or `{{cursor:N}}`).
  if (inner === 'cursor' || /^cursor:\d+$/.test(inner)) {
    return { handled: true, value: '', isCursor: true };
  }

  // Exact context/utility tokens.
  if (inner === 'title') {
    return { handled: true, value: target === 'title' ? '' : (ctx.title ?? ''), isUserText: true };
  }
  if (inner === 'folder') {
    return { handled: true, value: ctx.folder ?? '', isUserText: true };
  }
  if (inner === 'tags') {
    const formatted = (ctx.tags ?? [])
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`))
      .join(', ');
    return { handled: true, value: formatted, isUserText: true };
  }
  if (inner === 'note_id') {
    return { handled: true, value: ctx.noteId ?? '' };
  }
  if (inner === 'clipboard') {
    return { handled: true, value: ctx.clipboard ?? '', isUserText: true };
  }
  if (inner === 'uuid') {
    const gen = ctx.makeUuid ?? (() => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`));
    return { handled: true, value: gen() };
  }

  // Calendar helpers without format override.
  if (inner === 'weekday' || inner === 'day') {
    return { handled: true, value: formatTemplateDate(ref, 'dddd', localeTag) };
  }
  if (inner === 'week') {
    return { handled: true, value: formatTemplateDate(ref, 'GGGG-[W]WW', localeTag) };
  }
  if (inner === 'month') {
    return { handled: true, value: formatTemplateDate(ref, 'MMMM', localeTag) };
  }
  if (inner === 'year') {
    return { handled: true, value: formatTemplateDate(ref, 'YYYY', localeTag) };
  }
  if (inner === 'quarter') {
    return { handled: true, value: `Q${formatTemplateDate(ref, 'Q', localeTag)}` };
  }

  // Split optional `:FORMAT` on the FIRST colon.
  const colon = inner.indexOf(':');
  const head = (colon === -1 ? inner : inner.slice(0, colon)).trim();
  const fmt = colon === -1 ? undefined : inner.slice(colon + 1);

  if (head === 'date' || head === 'today') {
    return { handled: true, value: fmt ? formatTemplateDate(ref, fmt, localeTag) : formatDefaultDate(ref) };
  }
  if (head === 'time') {
    return { handled: true, value: fmt ? formatTemplateDate(ref, fmt, localeTag) : formatDefaultTime(ref) };
  }
  if (head === 'datetime') {
    return { handled: true, value: fmt ? formatTemplateDate(ref, fmt, localeTag) : formatDefaultDateTime(ref) };
  }
  if (head === 'tomorrow') {
    const d = addCalendarOffset(ref, 1, 'd');
    return { handled: true, value: fmt ? formatTemplateDate(d, fmt, localeTag) : formatDefaultDate(d) };
  }
  if (head === 'yesterday') {
    const d = addCalendarOffset(ref, -1, 'd');
    return { handled: true, value: fmt ? formatTemplateDate(d, fmt, localeTag) : formatDefaultDate(d) };
  }
  if (head === 'bow') {
    const d = startOfWeekDate(ref, wkStart);
    return { handled: true, value: fmt ? formatTemplateDate(d, fmt, localeTag) : formatDefaultDate(d) };
  }
  if (head === 'eow') {
    const d = addCalendarOffset(startOfWeekDate(ref, wkStart), 6, 'd');
    return { handled: true, value: fmt ? formatTemplateDate(d, fmt, localeTag) : formatDefaultDate(d) };
  }
  if (head === 'bowm') {
    const d = startOfWeekDate(ref, 1);
    return { handled: true, value: fmt ? formatTemplateDate(d, fmt, localeTag) : formatDefaultDate(d) };
  }
  if (head === 'bows') {
    const d = startOfWeekDate(ref, 0);
    return { handled: true, value: fmt ? formatTemplateDate(d, fmt, localeTag) : formatDefaultDate(d) };
  }
  if (head === 'created') {
    const createdDate = ctx.createdAt instanceof Date
      ? ctx.createdAt
      : typeof ctx.createdAt === 'string' && ctx.createdAt
        ? new Date(ctx.createdAt)
        : ref;
    const valid = Number.isNaN(createdDate.getTime()) ? ref : createdDate;
    return { handled: true, value: fmt ? formatTemplateDate(valid, fmt, localeTag) : formatDefaultDate(valid) };
  }

  // Relative date offset: `date+7d`, `date-1w`, `date+2m`, `date+1y` (with optional `:FORMAT`).
  const offMatch = /^date([+-])(\d+)([dwmy])$/i.exec(head);
  if (offMatch) {
    const sign = offMatch[1] === '-' ? -1 : 1;
    const amount = sign * Number(offMatch[2]);
    const unit = offMatch[3]!.toLowerCase() as 'd' | 'w' | 'm' | 'y';
    const d = addCalendarOffset(ref, amount, unit);
    return { handled: true, value: fmt ? formatTemplateDate(d, fmt, localeTag) : formatDefaultDate(d) };
  }

  return { handled: false };
}

/**
 * Resolve all template tokens in a single string (`title` or `body`),
 * returning the resolved text and the offset of the first `{{cursor}}` (if any).
 *
 * When `emitCursorSentinel` is true, the first `{{cursor}}` is replaced with
 * `TEMPLATE_CURSOR_SENTINEL` so TipTap markdown parsing can locate the exact
 * caret position without collapsing empty blocks or losing active marks.
 */
export function resolveTemplateString(
  src: string,
  ctx: TemplateContext,
  target: 'title' | 'body',
  options?: { emitCursorSentinel?: boolean; allowedPromptKeys?: ReadonlySet<string> },
): ResolvedTemplateText {
  if (!src) return { text: '', cursorOffset: null };
  const tokens = scanTokens(src);
  if (tokens.length === 0) return { text: src, cursorOffset: null };

  const emitSentinel = Boolean(options?.emitCursorSentinel);
  const locale = ctx.locale;
  const localeTag = locale || dateLocale();
  const answers = ctx.answers ?? {};

  let out = '';
  let last = 0;
  let cursorOffset: number | null = null;

  for (const tok of tokens) {
    out += src.slice(last, tok.start);
    last = tok.end;

    if (tok.escapedLiteral !== undefined) {
      out += tok.escapedLiteral;
      continue;
    }

    const lineCtx = target === 'title' ? 'singleLine' : lineContextAt(src, tok.start);

    // 1. Check inline fill-in prompts first.
    const promptParsed = parsePromptToken(tok.inner);
    if (promptParsed) {
      if (options?.allowedPromptKeys && !options.allowedPromptKeys.has(promptParsed.prompt.key)) {
        // Excess prompts past MAX_TEMPLATE_PROMPTS stay literal.
        out += src.slice(tok.start, tok.end);
        continue;
      }
      const rawAns = Object.prototype.hasOwnProperty.call(answers, promptParsed.prompt.key)
        ? answers[promptParsed.prompt.key]!
        : promptParsed.prompt.defaultValue;
      let formatted = rawAns;
      if (promptParsed.prompt.kind === 'date') {
        const parsedDay = parseIsoLocalDay(rawAns);
        if (parsedDay) {
          formatted = promptParsed.dateFormat
            ? formatTemplateDate(parsedDay, promptParsed.dateFormat, localeTag)
            : formatDefaultDate(parsedDay);
        }
      }
      out += sanitizeInsertedValue(formatted, target, lineCtx, MAX_PROMPT_ANSWER_CHARS);
      continue;
    }

    // 2. Check built-in tokens.
    const builtIn = resolveBuiltInToken(tok.inner, ctx, target);
    if (builtIn.handled) {
      if (builtIn.isCursor) {
        if (cursorOffset === null) {
          cursorOffset = out.length;
          if (emitSentinel) out += TEMPLATE_CURSOR_SENTINEL;
        }
      } else if (builtIn.isUserText) {
        const cap = tok.inner === 'clipboard' ? MAX_CLIPBOARD_CHARS : MAX_PROMPT_ANSWER_CHARS;
        out += sanitizeInsertedValue(builtIn.value, target, lineCtx, cap);
      } else {
        out += builtIn.value;
      }
      continue;
    }

    // 3. Unknown tokens stay literal.
    out += src.slice(tok.start, tok.end);
  }

  out += src.slice(last);
  return { text: out, cursorOffset };
}

/**
 * Resolve both title and body of a template together:
 * `defaultTitle` resolves first so `{{title}}` in `body` receives the resolved title.
 */
export function resolveTemplate(
  defaultTitle: string | undefined,
  body: string,
  ctx: TemplateContext,
  options?: { emitCursorSentinel?: boolean },
): { title: string; body: string; cursorOffset: number | null } {
  const prompts = extractTemplatePrompts(defaultTitle, body, ctx.referenceDate);
  const allowedPromptKeys = new Set(prompts.map((p) => p.key));

  const titleRes = defaultTitle
    ? resolveTemplateString(defaultTitle, ctx, 'title', { allowedPromptKeys })
    : { text: ctx.title ?? '', cursorOffset: null };

  const bodyCtx: TemplateContext = defaultTitle
    ? { ...ctx, title: titleRes.text }
    : ctx;

  const bodyRes = resolveTemplateString(body, bodyCtx, 'body', {
    emitCursorSentinel: options?.emitCursorSentinel,
    allowedPromptKeys,
  });

  return { title: titleRes.text, body: bodyRes.text, cursorOffset: bodyRes.cursorOffset };
}

// ---------------------------------------------------------------------------
// 6. Categorized token catalog for the `+ Token` popover
// ---------------------------------------------------------------------------

export type TemplateTokenCategory = 'date' | 'offsets' | 'context' | 'prompts' | 'flow';

export interface TemplateTokenCatalogEntry {
  category: TemplateTokenCategory;
  token: string;
  labelKey: string;
  /** Static preview label key (used for `{{clipboard}}` and prompts so the
   *  popover NEVER reads the OS clipboard). */
  staticPreviewKey?: string;
}

export const TEMPLATE_TOKEN_CATALOG: readonly TemplateTokenCatalogEntry[] = [
  // Date & Time
  { category: 'date', token: '{{date}}', labelKey: 'notes:templates.token.date' },
  { category: 'date', token: '{{time}}', labelKey: 'notes:templates.token.time' },
  { category: 'date', token: '{{datetime}}', labelKey: 'editor:toolbar.dateTime' },
  { category: 'date', token: '{{date:YYYY-MM-DD}}', labelKey: 'notes:templates.token.dateIso' },
  { category: 'date', token: '{{date:dddd, MMM D}}', labelKey: 'notes:templates.token.dateLong' },
  { category: 'date', token: '{{weekday}}', labelKey: 'notes:templates.token.weekday' },
  { category: 'date', token: '{{week}}', labelKey: 'notes:templates.token.week' },
  // Offsets & Calendar
  { category: 'offsets', token: '{{tomorrow}}', labelKey: 'notes:templates.token.tomorrow' },
  { category: 'offsets', token: '{{yesterday}}', labelKey: 'notes:templates.token.yesterday' },
  { category: 'offsets', token: '{{date+7d}}', labelKey: 'notes:templates.token.nextWeek' },
  { category: 'offsets', token: '{{bow}}', labelKey: 'notes:templates.token.bow' },
  { category: 'offsets', token: '{{eow}}', labelKey: 'notes:templates.token.eow' },
  { category: 'offsets', token: '{{quarter}}', labelKey: 'notes:templates.token.quarter' },
  { category: 'offsets', token: '{{month}}', labelKey: 'notes:templates.token.month' },
  // Note Context
  { category: 'context', token: '{{title}}', labelKey: 'notes:templates.token.title', staticPreviewKey: 'notes:templates.tokenPreview.title' },
  { category: 'context', token: '{{folder}}', labelKey: 'notes:templates.token.folder', staticPreviewKey: 'shell:folders.namePlaceholder' },
  { category: 'context', token: '{{tags}}', labelKey: 'notes:templates.token.tags', staticPreviewKey: 'notes:templates.tokenPreview.tags' },
  { category: 'context', token: '{{created}}', labelKey: 'notes:templates.token.created' },
  { category: 'context', token: '{{note_id}}', labelKey: 'notes:templates.token.noteId', staticPreviewKey: 'notes:templates.tokenPreview.noteId' },
  // Fill-in Prompts
  { category: 'prompts', token: '{{ask:Topic}}', labelKey: 'notes:templates.token.ask', staticPreviewKey: 'notes:templates.tokenPreview.ask' },
  { category: 'prompts', token: '{{pick:Priority|Low, Medium, High}}', labelKey: 'notes:templates.token.pick', staticPreviewKey: 'notes:templates.tokenPreview.pick' },
  { category: 'prompts', token: '{{ask-date:Due date}}', labelKey: 'notes:templates.token.askDate', staticPreviewKey: 'notes:templates.tokenPreview.askDate' },
  { category: 'prompts', token: '{{ask-time:Start time}}', labelKey: 'notes:templates.token.askTime', staticPreviewKey: 'notes:templates.tokenPreview.askTime' },
  { category: 'prompts', token: '{{ask-num:Amount=0}}', labelKey: 'notes:templates.token.askNum', staticPreviewKey: 'notes:templates.tokenPreview.askNum' },
  // Flow & Utility
  { category: 'flow', token: '{{cursor}}', labelKey: 'notes:templates.token.cursor', staticPreviewKey: 'notes:templates.tokenPreview.cursor' },
  { category: 'flow', token: '{{clipboard}}', labelKey: 'notes:templates.token.clipboard', staticPreviewKey: 'notes:templates.tokenPreview.clipboard' },
  { category: 'flow', token: '{{uuid}}', labelKey: 'notes:templates.token.uuid', staticPreviewKey: 'notes:templates.tokenPreview.uuid' },
];
