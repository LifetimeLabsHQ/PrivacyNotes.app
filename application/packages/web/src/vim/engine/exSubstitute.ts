import { DONE, noteJump, keepMessage, noteSearch, printLines, refuseLine, rememberPattern, setExMessage, vimOf, type ExCall, type ExResult } from './exCall';
import { isMagic, readName, readSubstitute } from './exNames';
import { startConfirmSubstitute } from './exConfirm';
import { globalSubs, NO_LETTERS, NO_PATTERN, NO_SUBSTITUTE, NO_SUCH_PATTERN, notFound, substitutedMessage } from './lineNotes';
import { ChangedText } from './changedText';
import { madeMagic } from './patternParse';
import { compilePattern, lineFinder, type PatternContext, type PatternMatch, type VimPattern } from './patterns';
import { forCommand } from './search';
import { evaluate } from './expression';
import { withRoom } from './exprFunctions';
import { expandReplacement } from './replacement';
import { executeJoinLines } from './formatters';
import { placeAt } from './marks';
import { vimStateEffect } from './state';
import type { SubstituteConfirmMatch, SubstituteConfirmState, SubstituteRange } from './types';
import { lastCharStart, nextCharPos } from './unicode';
import { firstNonBlankInText } from './wordMotions';
import { lineByLine, linesReplaced } from './lineChanges';
import { commitChange, placeCaret } from './undoStep';

export interface SubstitutePlace extends SubstituteConfirmMatch {
  group: (index: number) => string;
}

interface PlaceOptions extends SubstituteRange {
  /** They are only counted: a match over several lines ends its line's turn. */
  counting?: boolean;
  /** What to put for a match, which begins on this line by now. */
  put?: (match: PatternMatch, line: number) => string;
  /** Told of a match that begins behind the last line (`\n\zs`): it is found, and nothing is changed there. */
  behind?: () => void;
}

/**
 * The places `:s` changes in some lines, in the order vim finds them. A match that takes in a
 * line break goes on in the line it ends on; the lines end with one that ends behind `last`.
 */
export function findPlaces(pattern: VimPattern, context: PatternContext, { first, last, all, counting, only, from, enough = Infinity, put = () => '', behind }: PlaceOptions): SubstitutePlace[] {
  const places: SubstitutePlace[] = [];
  const { doc } = context;
  const changed = (pattern.looksBack || pattern.asksPlace) && !counting ? new ChangedText(pattern, context) : null;
  const { caret, count } = context;
  let caretLine = count(caret, 'l');
  const isCaret = (pos: number) => count(pos, 'l') === caretLine && count(pos, 'c') === count(caret, 'c');
  const find = changed ? changed.find : lineFinder(pattern, { ...context, isCaret });
  /** How many lines there are more than at first. */
  let more = 0;
  for (let n = first; n <= last; n++) {
    if (only && !only.has(n)) continue;
    const goesOn = n === first ? from : undefined;
    let line = doc.line(goesOn?.line ?? n);
    /** So many lines below the one its search began on the last match was found. */
    let down = 0;
    changed?.begin(line);
    let pos = goesOn?.pos ?? (counting || only ? line.from : Math.max(line.from, places.at(-1)?.to ?? 0));
    let before = goesOn?.pos;
    while (!goesOn || pos !== goesOn.pos || pos < line.to || pattern.seeksBreak) {
      const match = find(line.number, pos);
      down = 0;
      if (!match) break;
      if (match.from > doc.length) {
        behind?.();
        return places;
      }
      if (match.from > line.to) {
        const begins = doc.lineAt(match.from);
        down = begins.number - line.number;
        line = begins;
      }
      // Where they are only counted the caret keeps its column.
      caretLine = line.number;
      // Nothing right behind the match before it is no match.
      if (pos === before && match.to === pos) {
        if (pos >= line.to || !all) break;
        pos = line.from + nextCharPos(line.text, pos - line.from);
        if (pos >= line.to && !pattern.seeksBreak) break;
        continue;
      }
      const text = counting ? '' : put(match, line.number + more);
      const ends = match.to <= line.to ? line.number : match.to > doc.length ? doc.lines + 1 : doc.lineAt(match.to).number;
      places.push({ from: match.from, to: Math.min(doc.length, match.to), group: match.group, line: n, down, breaks: ends - line.number, text });
      if (places.length === enough) return places;
      if ((counting && ends > line.number) || (only && ends > n)) break;
      if (ends > last) return places;
      const joined = ends > line.number;
      if (joined || text.includes('\n')) more += text.split('\n').length - 1 - (ends - line.number);
      changed?.put(match, text, line.number, ends - line.number);
      if (joined) line = doc.line(ends);
      else if (!all) break;
      pos = before = match.to;
      if (pos >= line.to && !joined && !pattern.seeksBreak) break;
    }
    // With one left out on the line of a match behind `\n\zs`, that line is searched once more.
    n = Math.max(n, line.number - down);
  }
  return places;
}

interface Substitution {
  pattern: string;
  /** What to put, with `~` as it stands and with the text before it in its place. */
  replacement: string;
  put: string;
  /** The same as the question of the `c` flag shows it. */
  asked: string;
  /** The text a later `~` means: `\=` leaves it as it was. */
  expanded: string | null;
  flags: string;
  count: number | null;
  /** The pattern as it was typed. */
  shown: string;
  byWord: boolean;
  /** It is a search of its own, which `n` goes on with. */
  searches: boolean;
  /** Neither pattern nor replacement was given. */
  again: boolean;
  /** The pattern as it stands in the command. */
  typed: string | null;
  /** It only takes line breaks out. */
  joins: boolean;
}

/** What was last looked for by something else than a `:s`. */
const ownSearch = (c: ExCall) => vimOf(c).search.own ?? { pattern: c.registers.searchPattern, byWord: vimOf(c).search.byWord === true, shown: c.registers.get('/')?.text };

/** Reads what stands behind `:s`, `:&` or `:~`. */
function readSubstitution(c: ExCall): Substitution | ExResult {
  const last = vimOf(c).lastSubstitute;
  const typed = c.name === '&' || c.name === '~' ? { pattern: null, replacement: null, tail: c.args } : readSubstitute(c.args, isMagic(c.name, vimOf(c).options.magic));
  if (typed.pattern === null && /^(?!\d)[^\W_cegriIp]/.test(c.args) && !/^[&~]$/.test(c.name)) return refuseLine(c.view, NO_LETTERS);
  if (NO_SUCH_PATTERN.test(c.args)) return refuseLine(c.view, 'E10: \\ should be followed by /, ? or &');
  if (typed.pattern === null && typeof last?.replacement !== 'string') return refuseLine(c.view, NO_SUBSTITUTE);

  let { tail } = typed;
  const keeps = tail.startsWith('&');
  if (keeps) tail = tail.slice(1);
  const on = new Set(keeps ? last?.flags ?? '' : vimOf(c).options.gdefault ? 'g' : '');
  const [, letters = '', digits, rest = ''] = /^([gcnerp#liI]*)\s*(\d+)?\s*(.*)$/.exec(tail) ?? [];
  for (const letter of letters) {
    // `g`, `c` and `e` turn round what holds.
    if ('gce'.includes(letter) && on.has(letter)) on.delete(letter);
    else on.add(letter);
    if (letter === 'i') on.delete('I');
    if (letter === 'I') on.delete('i');
  }
  let replacement = typed.replacement ?? last!.replacement!;
  const isExpression = replacement.startsWith('\\=');
  let asked: string | null = null;
  if (typed.replacement !== null && !isExpression && !isMagic(c.name, vimOf(c).options.magic)) {
    // Without magic it is `\&` and `\~` that mean something.
    asked = replacement.replace(/\\[^]/g, (part) => (part === '\\~' ? last?.expanded ?? '' : part));
    replacement = replacement.replace(/\\[^]|[&~]/g, (part) => (/^[&~]$/.test(part) ? `\\${part}` : /[&~]/.test(part) ? part[1]! : part));
  }
  const refuse = (why: string, whole = false): ExResult => {
    // What it was to put and its flags hold for the next one, the pattern does not.
    const kept = last ?? { pattern: '', shown: '', byWord: false, expanded: null };
    c.view.dispatch({ effects: vimStateEffect.of({ lastSubstitute: { ...kept, replacement, flags: [...on].join('').replace('r', '') } }) });
    return whole ? refuseLine(c.view, why) : setExMessage(c.view, why, true);
  };
  if (digits !== undefined && Number(digits) === 0) return refuse('E939: Positive count required', true);
  // Vim names all that stands there, with what is behind a `|` or a quote.
  if (rest) return refuse(`E488: Trailing characters: ${c.rest.slice(c.args.length - rest.length)}`, true);
  const newest = typed.pattern === '' || on.delete('r') || c.name === '~';
  // `\/new/` leaves out what a `:s` looked for, `\&new&` takes just that.
  const which = typed.pattern === '' ? /^\\([/?&])/.exec(c.args)?.[1] : undefined;
  const own = which === undefined ? null : which === '&' ? last : ownSearch(c);
  if (which !== undefined && !own?.pattern) return refuse(which === '&' ? NO_SUBSTITUTE : NO_PATTERN);
  let pattern = typed.pattern || own?.pattern || (newest ? c.registers.searchPattern : last?.pattern) || last?.pattern || '';
  if (!pattern) return refuse(newest ? NO_PATTERN : NO_SUBSTITUTE);
  const byWord = own?.byWord ?? (!typed.pattern && (newest && c.registers.searchPattern ? vimOf(c).search.byWord : last?.byWord) === true);
  const shown = typed.pattern || own?.shown || own?.pattern || (newest ? c.registers.get('/')?.text : last?.shown) || pattern;
  if (typed.pattern && c.name !== 'substitute') pattern = madeMagic(pattern, c.name === 'smagic');
  const put = isExpression ? replacement : replacement.replace(/\\[^]|~/g, (part) => (part === '~' ? last?.expanded ?? '' : part));
  // Vim looks for a join before it looks for a `|`: with one behind it, or a blank, it is a substitution as any other.
  const joins = typed.pattern === '\\n' && typed.replacement === '' && /^[glp#]?$/.test(readSubstitute(c.rest, isMagic(c.name, vimOf(c).options.magic)).tail);
  return { pattern, shown, byWord, replacement, put, asked: asked ?? put, expanded: isExpression ? last?.expanded ?? null : put, flags: [...on].join(''), count: digits === undefined ? null : Number(digits), searches: which !== '&' && (typed.pattern !== null || newest), again: typed.pattern === null, typed: typed.pattern, joins };
}

/** `:s`, `:&`, `:~`, `:sm` and `:sno`. */
export function substitute(c: ExCall, only?: ReadonlySet<number>): ExResult {
  const { view, doc, registers, run } = c;
  const vim = vimOf(c);
  const read = readSubstitution(c);
  if ('ok' in read) return read;
  const { pattern, byWord, replacement, put, expanded, flags } = read;
  rememberPattern(c.ctx, run, read.typed);
  const inGlobal = c.inGlobal || vim.globalMarks !== null;
  let { first, last } = c;
  if (read.count !== null) [first, last] = [last, Math.min(doc.lines, last + read.count - 1)];

  const context = forCommand(view.state, byWord);
  let compiled: VimPattern;
  try {
    compiled = compilePattern(pattern, context, /[iI]/.test(flags) ? flags.includes('i') : undefined);
  } catch (e) {
    // A wrong pattern is the last one too.
    if (read.searches) noteSearch(c, { pattern, byWord, own: ownSearch(c) }, read.shown);
    view.dispatch({ effects: vimStateEffect.of({ lastSubstitute: { pattern, byWord, shown: read.shown, replacement, expanded: vim.lastSubstitute?.expanded ?? null, flags } }) });
    return setExMessage(view, (e as Error).message, true);
  }

  if (read.searches) noteSearch(c, { pattern, byWord, own: ownSearch(c) }, read.shown);
  if (read.joins) {
    // Vim makes a join of `:s/\n//`, which jumps nowhere and leaves the flags for a later `:&&` and the text for `~`.
    const until = Math.min(doc.lines, last + 1);
    view.dispatch({ effects: vimStateEffect.of({ lastSubstitute: { pattern, byWord, shown: read.shown, replacement, expanded: vim.lastSubstitute?.expanded ?? null, flags: vim.lastSubstitute?.flags ?? '' } }) });
    const start = placeAt(doc, first, c.head - doc.line(c.line).from);
    if (until === first) {
      // Below the last line there is none to join, but the caret goes there.
      placeCaret(view, start, { desiredCol: vim.desiredCol });
      return DONE;
    }
    executeJoinLines(view, vim, first, until, false, start);
    if (inGlobal) [globalSubs.count, globalSubs.lines] = [until - first, 1];
    const message = substitutedMessage(until - first, 1, !c.ctx.unseen);
    if (!inGlobal && message) setExMessage(view, message, false);
    if (/[pl#]/.test(flags)) {
      if (!c.inGlobal) keepMessage(run);
      printLines(c, first, first, flags);
    }
    return DONE;
  }
  const lastSubstitute = { pattern, byWord, shown: read.shown, replacement, expanded, flags };
  view.dispatch({ effects: vimStateEffect.of({ lastSubstitute }) });
  const counted = flags.includes('n');
  let made = 0;
  let scope = put.startsWith('\\=') ? registers.scope!() : null;
  const textFor = ({ from, group }: Pick<PatternMatch, 'from' | 'group'>, line: number) => {
    if (!scope) return expandReplacement(put, group, true);
    const text = evaluate(put.slice(2), { ...scope, head: from, line, submatch: group }).join('').replace(/\r/g, '\n');
    withRoom(made += text.length);
    return text;
  };
  const asks = flags.includes('c') && !counted;
  const range: SubstituteRange = { first, last, all: flags.includes('g'), only, enough: asks ? 1 : undefined };
  let places: SubstitutePlace[];
  let isBehind = false;
  try {
    places = findPlaces(compiled, context, { ...range, counting: counted, put: textFor, behind: () => { isBehind = true; } });
  } catch (e) {
    // At a wrong `\=` Vim puts nothing in and so deletes what was found: here the text stays.
    return setExMessage(view, (e as Error).message, true);
  }
  if (places.length === 0) {
    if (isBehind) noteJump(c);
    return isBehind || flags.includes('e') || inGlobal || only ? DONE : setExMessage(view, notFound(read.shown, 1, true), true);
  }

  if (asks) {
    // `:g` cannot go on to its next line before the answers are in.
    if (c.inGlobal && !only) return setExMessage(view, 'Behind :g, a :s that asks must stand alone', true);
    noteJump(c);
    let wrong: string | null = null;
    const orAsItIs = (match: PatternMatch, line: number) => {
      try {
        return textFor(match, line);
      } catch (e) {
        wrong = (e as Error).message;
        return match.group(0);
      }
    };
    const seek: SubstituteConfirmState['seek'] = (within, caret, edit) => {
      made = 0;
      // Only tried out: the note stays as it is.
      const tried = edit && view.state.update({ changes: edit });
      const { state } = tried ?? view;
      if (scope) {
        const { mark, ...others } = registers.scope!();
        const line = edit && view.state.doc.lineAt(edit.from);
        const markNow = (name: string) => {
          const at = mark(name);
          if (!at || !tried || !line) return at;
          // On the line itself it keeps its column, whatever is put before it.
          return at >= line.from && at <= line.to ? Math.min(at, state.doc.lineAt(line.from).to) : tried.changes.mapPos(at, 1);
        };
        scope = { ...others, doc: state.doc, mark: markNow };
      }
      const now = { ...forCommand(state, byWord), caret };
      return findPlaces(compilePattern(pattern, now, /[iI]/.test(flags) ? flags.includes('i') : undefined), now, { enough: 1, ...within, put: orAsItIs });
    };
    startConfirmSubstitute(view, places[0]!, {
      shown: read.asked, seek, wrong: () => wrong, first, last, wantsAll: range.all, rest: only ? [...only].map((n) => doc.line(n).to) : null, print: flags.replace(/[^pl#]/g, ''), wanted: c.ctx.measures ? null : run.wanted ?? null,
    });
    return DONE;
  }

  const lines = new Set(places.map(({ line }) => line)).size;
  noteJump(c);
  let end = places.at(-1)!.from;
  if (!counted) {
    const changes = places.map(({ from, to, text }) => ({ from, to, insert: text }));
    commitChange(view, 'substitute', { changes: lineByLine(doc, changes), start: doc.lineAt(places[0]!.from).from, lines: linesReplaced(doc, changes) });
    end = changes.reduce((at, { from, to, insert }) => at + insert.length - (to - from), places.at(-1)!.to);
  }
  const after = view.state.doc;
  const caretLine = after.lineAt(counted ? Math.min(c.head, after.length) : Math.min(end, after.length));
  const [count, on] = [places.length, lines];
  let message: string | null = null;
  if (inGlobal) [globalSubs.count, globalSubs.lines, globalSubs.moved] = [globalSubs.count + count, globalSubs.lines + on, true];
  else if (counted) message = `${count} match${count === 1 ? '' : 'es'} on ${on} line${on === 1 ? '' : 's'}`;
  else message = substitutedMessage(count, on, !c.ctx.unseen);
  const lineMark = (n: number) => ({ pos: after.line(Math.max(1, Math.min(after.lines, n))).from });
  // Once more the same substitution keeps to the line's end, also where a command before it on this line left the column to be taken anew.
  const atEnd = read.again && (vim.desiredCol ?? run.wanted) === Infinity;
  placeCaret(view, caretLine.from + (atEnd ? lastCharStart(caretLine.text) : firstNonBlankInText(caretLine.text)), {
    ...(atEnd ? { desiredCol: vim.desiredCol } : {}),
    marks: { '[': lineMark(first), ']': last + after.lines > doc.lines ? lineMark(last + after.lines - doc.lines) : null, ...(counted ? {} : { '.': lineMark(doc.lineAt(places[0]!.from).number) }) },
    message: message === null ? null : { text: message, isError: false, timestamp: Date.now() },
  });
  if (/[pl#]/.test(flags)) {
    if (!c.inGlobal) keepMessage(run);
    printLines(c, caretLine.number, caretLine.number, flags);
  }
  return { ok: true, message, isError: false };
}

/** `:g/pattern/s/.../.../c` asks about the places on all its lines one after another. Null when it has none, or is not one of these. */
export function substituteOnLines(c: ExCall, command: string, lines: number[]): ExResult | null {
  const name = readName(command.trim());
  if (name?.name !== 'substitute') return null;
  const args = name.rest.trimStart();
  const { tail } = readSubstitute(args, vimOf(c).options.magic);
  if (!/c/.test(tail) || /[n|\d]/.test(tail)) return null;
  const asked = substitute({ ...c, name: 'substitute', args, rest: args, first: lines[0]!, last: lines.at(-1)! }, new Set(lines));
  // What is wrong with it is found on the first line, as with any other command.
  return vimOf(c).confirmSub ? asked : null;
}
