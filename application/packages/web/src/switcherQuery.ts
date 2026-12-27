import { COMMAND_PREFIX } from './commandPalette';
import type { QuickAdd } from './quickAdd';
import { dayNumber, shiftDay } from './schedule';
import { bodySnippet } from './searchSnippets';
import { foldForMatch } from './textMatch';

export { bodySnippet };

/**
 * What the quick switcher reads out of its query before it matches anything.
 * A prefix typed first picks one kind of row: "+" the quick add, ">" the
 * commands, "#" the tags, "/" the folders, "@" the spaces, "?" offline Help,
 * "=" a calculation.
 * The word "add" and a space is a second way into the quick add, and "help"
 * (in English or the reader's language) and a space enters Help search.
 * Anything else is a jump. The mode lives in the query, so the input always
 * shows it and Backspace leaves it.
 */
export const CREATE_PREFIX = '+';
export const TAG_PREFIX = '#';
export const FOLDER_PREFIX = '/';
export const CALCULATE_PREFIX = '=';
export const HELP_PREFIX = '?';
export const SPACE_PREFIX = '@';

export type SwitcherMode = 'create' | 'commands' | 'tags' | 'folders' | 'spaces' | 'help' | 'calculate' | 'jump';

/**
 * The mode of a query and the text the rows match, its prefix taken off and
 * trimmed. The prefix is the first character as typed, so a leading space
 * escapes every one: " +1 ideas" finds a title that starts with "+". A word
 * prefix counts only with a space after it, so "address" and "helpful" stay
 * a jump; the words come folded, as `readWords` gives them. `filters` says
 * the switcher has the sidebar's tags and folders to list, `spaces` that
 * Spaces is on.
 */
export function readSwitcherQuery(
  query: string,
  filters: boolean,
  addWords: readonly string[] = [],
  helpWords: readonly string[] = [],
  spaces = false,
): { mode: SwitcherMode; text: string } {
  const rest = (n: number) => query.slice(n).trim();
  if (query.startsWith(CREATE_PREFIX)) return { mode: 'create', text: rest(1) };
  if (query.startsWith(COMMAND_PREFIX)) return { mode: 'commands', text: rest(1) };
  if (query.startsWith(CALCULATE_PREFIX)) return { mode: 'calculate', text: rest(1) };
  if (query.startsWith(HELP_PREFIX)) return { mode: 'help', text: rest(1) };
  if (filters && query.startsWith(TAG_PREFIX)) return { mode: 'tags', text: rest(1) };
  if (filters && query.startsWith(FOLDER_PREFIX)) return { mode: 'folders', text: rest(1) };
  if (spaces && query.startsWith(SPACE_PREFIX)) return { mode: 'spaces', text: rest(1) };
  const word = /^(\S+)\s/.exec(query)?.[1];
  if (word) {
    const folded = foldForMatch(word);
    if (addWords.includes(folded)) return { mode: 'create', text: rest(word.length) };
    if (helpWords.includes(folded)) return { mode: 'help', text: rest(word.length) };
  }
  return { mode: 'jump', text: query.trim() };
}

/**
 * What the switcher says when it lists nothing. With nothing typed the vault
 * is empty, so it names the way to add an item, not a name that was missed.
 */
export function emptyMessage(mode: SwitcherMode, query: string, quickAdd: boolean): string {
  if (mode === 'commands') return 'palette.empty';
  if (mode === 'tags') return 'quickSwitcher.emptyTags';
  if (mode === 'folders') return 'quickSwitcher.emptyFolders';
  if (mode === 'calculate') return 'quickSwitcher.formulaHint';
  if (mode === 'help') return 'quickSwitcher.emptyHelp';
  return !query && quickAdd ? 'quickSwitcher.emptyVault' : 'quickSwitcher.empty';
}

/** Typed inside a quick add, it adds the text to an item that exists.
 *  Shared with `ninjaGuideData.ts` and verified by a test. */
export const APPEND_MARK = '>>';

/** A list comma in any script: Latin, Arabic, the ideographic and the full-width one. */
const LIST_COMMA = /[,،、，]/;
/** A quoted run, as the quick add's parser reads one: its comma is text. */
const QUOTED = /"[^"]*"|“[^”]*”|«[^»]*»/g;

/**
 * "milk, eggs >> groc": the text to add and the start of the item's title.
 * The last mark counts, so a ">>" inside the text stays text, and so does
 * one in quotes ("Tom >> Jerry"). Null when the query has no mark or nothing
 * before it. The target may be empty: the switcher then offers the likely
 * items.
 */
export function splitAppend(text: string): { text: string; target: string } | null {
  const masked = text.replace(QUOTED, (m) => ' '.repeat(m.length));
  const at = masked.lastIndexOf(APPEND_MARK);
  if (at < 0) return null;
  const before = text.slice(0, at).trim();
  if (!before) return null;
  return { text: before, target: text.slice(at + APPEND_MARK.length).trim() };
}

/**
 * Transform only the text before the last unquoted ">>" mark, keeping the
 * mark and target name untouched. Falls back to transforming the whole query
 * when no append mark is present.
 */
export function transformBeforeAppend(query: string, fn: (head: string) => string): string {
  const masked = query.replace(QUOTED, (m) => ' '.repeat(m.length));
  const at = masked.lastIndexOf(APPEND_MARK);
  if (at < 0) return fn(query);
  return `${fn(query.slice(0, at))}${query.slice(at)}`;
}

/**
 * The lines an append writes: a comma list becomes one line a part, with
 * the comma of any script. A comma inside quotes stays in its line, and the
 * quotes go, as they do from a quick add's title - unless `keepQuotes` is
 * true, so a downstream quick-add parser still sees which tokens were quoted.
 */
export function appendLines(text: string, keepQuotes = false): string[] {
  const quoted: string[] = [];
  const masked = text.replace(QUOTED, (m) => `\u0000${quoted.push(keepQuotes ? m : m.slice(1, -1)) - 1}\u0000`);
  return masked
    .split(LIST_COMMA)
    // eslint-disable-next-line no-control-regex -- restore quoted-token sentinel
    .map((s) => s.replace(/\u0000(\d+)\u0000/g, (_, k: string) => quoted[Number(k)]!).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * The query with one read part of a quick add in quotes, so the parser keeps
 * it as text: the part where it stands as whole words ("fri" in "Buy frisbee
 * fri" is the last word, not inside "frisbee"), however many spaces are typed
 * between its words. A script with no spaces has no whole word, so there the
 * first place it stands is taken. The query as it was when the part is gone.
 */
export function quotePart(query: string, part: string): string {
  const words = part.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const whole = new RegExp(`(^|[\\s+"“«])(${words.join('\\s+')})(?=$|[\\s,;.!?"”»])`, 'u').exec(query);
  if (whole) {
    const at = whole.index + whole[1]!.length;
    return `${query.slice(0, at)}"${whole[2]}"${query.slice(at + whole[2]!.length)}`;
  }
  const at = query.indexOf(part);
  return at < 0 ? query : `${query.slice(0, at)}"${part}"${query.slice(at + part.length)}`;
}

/**
 * Whether the switcher lists an item the search found by its text, and with
 * which snippet. A Markdown body lists only when the reader can see a word of
 * the query (a snippet); a hit that is only in markup, a link's address or a
 * masked spoiler is left out. Any other type (a vault item, a contact) lists
 * with no snippet, because its body is data, not text to quote.
 */
export function textHit(body: string, query: string, markdown: boolean): { snippet: ReturnType<typeof bodySnippet> } | null {
  if (!markdown) return { snippet: null };
  const snippet = bodySnippet(body, query);
  return snippet ? { snippet } : null;
}

/** A web address with no spaces: "example.com/a", "www.x.org", "https://x.io". */
const URL_LIKE = /^(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?::\d+)?(?:[/?#]\S*)?$/iu;

/**
 * The text as a link a bookmark or a clip can take, "https://" added where
 * it was left out; null when the text is not one web address.
 */
export function asWebAddress(text: string): string | null {
  const clean = text.trim();
  // A typed scheme says it is a link, whatever the host ("http://localhost:5173").
  if (/^https?:\/\/\S+$/i.test(clean)) {
    try {
      return new URL(clean).hostname ? clean : null;
    } catch {
      return null;
    }
  }
  if (!URL_LIKE.test(clean)) return null;
  return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
}

/**
 * The day a jump query names when it is a date and nothing else ("fri",
 * "oct 24", "12/24", "mon 3pm"): the switcher's "Go to day". Null for a
 * time alone ("3pm" names no day), a span, a repeat, or words left over.
 */
export function dayOfQuery(parsed: QuickAdd, today: string): string | null {
  if (!parsed.day || parsed.title.trim() || parsed.end || parsed.repeat) return null;
  if (!parsed.parts.some((p) => p.kind === 'date')) return null;
  // A date with no year was read as the next time it comes ("oct 1" in late
  // October is next year's). To go somewhere, the nearer one is meant: this
  // year's, three weeks ago.
  if (!parsed.guessedYear) return parsed.day;
  const before = `${Number(parsed.day.slice(0, 4)) - 1}${parsed.day.slice(4)}`;
  const away = (day: string) => Math.abs(dayNumber(day) - dayNumber(today));
  return shiftDay(before, 0) === before && away(before) < away(parsed.day) ? before : parsed.day;
}

/**
 * The two days a jump query names when it is a span of dates and nothing else
 * ("mar 3 to dec 25", "12/1 - 12/25"): Ninja's day count row, which opens the
 * calendar's day counter on them (#815). Null for anything else.
 */
export function spanOfQuery(parsed: QuickAdd): { from: string; to: string } | null {
  if (!parsed.day || !parsed.end || parsed.title.trim() || parsed.repeat) return null;
  if (!parsed.parts.some((p) => p.kind === 'span')) return null;
  return { from: parsed.day, to: parsed.end };
}
