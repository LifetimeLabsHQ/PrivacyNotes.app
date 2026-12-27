import type { EditorView } from '@codemirror/view';
import type { OperatorRange, PromptKind, RegisterContent, SearchState, VimPromptState } from './types';
import type { EngineHost } from './engineHost';
import { errorNote, notFound, wrapNote } from './lineNotes';
import { pushJump } from './marks';
import { createEmptyPending, vimStateEffect, vimStateField, type VimEngineState } from './state';
import { hasty, patternContext, PatternError } from './patterns';
import { bigWordAt, findMatch, forSearch, lastSearch, NO_OFFSET, readSearch, wordUnderOrAfterCursor, type SearchMatch } from './search';
import { insertRegister, typesKeys } from './insertText';
import { literalKeys, typedChars } from './keyNotation';
import { hasKeys } from './macros';
import { columnAtPrompt, desiredColumn } from './motions';
import { placeCaret } from './undoStep';
import { spell } from './literalKey';
import { editPrompt, historyOf, playAtPrompt, recalls, remember, typeAtPrompt } from './promptKeys';
import { matchesAll, patternTyped, type TypedPattern } from './promptPattern';
import { Walk } from './textWalk';
import { charAt, isKeywordChar, prevCharPos } from './unicode';

export interface PromptSubmitResult {
  action: 'none' | 'ex' | 'search' | 'expression' | 'cancel';
  value?: string;
  searchMatch?: SearchMatch | null;
  /** The wanted column is taken anew after the command. */
  measures?: boolean;
  error?: string;
}

const NONE: PromptSubmitResult = { action: 'none' };
const PREFIXES: Record<PromptKind, string> = { ex: ':', 'search-forward': '/', 'search-backward': '?', expression: '=', confirm: '' };
const isSearch = ({ kind }: VimPromptState): boolean => kind === 'search-forward' || kind === 'search-backward';
const say = (text: string, isError = true): VimEngineState['message'] => (isError ? errorNote(text) : { text, isError, timestamp: Date.now() });

/** `!` with a motion: the command line with the range of its lines, for the command to be typed. */
export function askFilter(view: EditorView, { from, to, start = from, endLine }: OperatorRange): void {
  const { doc } = view.state;
  const first = doc.lineAt(from).number;
  const last = endLine ?? doc.lineAt(to).number;
  placeCaret(view, start);
  openPrompt(view, 'ex', `.${last === first ? '' : last === doc.lines ? ',$' : `,.+${last - first}`}!`);
}

/** Opens a prompt for an Ex command (`:`), a search (`/`, `?`) or an expression (`=`). */
export function openPrompt(view: EditorView, kind: PromptKind, value: string, { use, outer }: Pick<VimPromptState, 'use' | 'outer'> = {}): void {
  const prompt: VimPromptState = { kind, prefix: PREFIXES[kind], value, cursor: value.length, historyIndex: null, lookFor: null, use, outer };
  view.dispatch({ effects: [vimStateEffect.of({ prompt, message: null })] });
}

const caretAt = (view: EditorView): number => {
  const { visual } = view.state.field(vimStateField);
  return visual?.head ?? view.state.selection.main.head;
};

/** Whether more keys of a macro, a mapping, `:normal` or a register wait: vim looks for a pattern only once none do. */
function keysWait(host: EngineHost): boolean {
  const { keyRun } = host;
  return host.isTypingOn() || (!host.isKeyTyped() && (keyRun?.level !== host.level() - 1 || hasKeys(keyRun)));
}

/** Where the command begins. */
const startOf = ({ looked, begins, at }: VimPromptState): number | undefined => (looked ? begins : at);

/** Shows the prompt as it is now, and with 'incsearch' the match of what is typed so far. */
export function showPrompt(host: EngineHost, next: VimPromptState, sameLine = false): PromptSubmitResult {
  const { view } = host;
  const vim = host.vim();
  let prompt = next;
  let range = vim.search.incsearchRange;
  // An empty line begins again from the caret.
  if (prompt.value === '') prompt = { ...prompt, begins: undefined };
  if (vim.options.incsearch && !sameLine && (isSearch(prompt) || prompt.kind === 'ex') && !keysWait(host)) {
    const typed = prompt.kind === 'ex' ? typedIn(host, prompt) : null;
    const { match, search } = typed ? firstMatch(host, prompt, typed) : prompt.value === '' || !isSearch(prompt) ? { match: null, search: null } : runSearch(host, prompt, true);
    if (match) prompt = { ...prompt, measures: true };
    const lines = typed?.lines ?? null;
    const shown = match && (!lines || within(view, match, lines)) ? match : null;
    const pattern = search && shown && !matchesAll(search.pattern, vim.options.magic) ? search.pattern : '';
    const first = lines?.[0] && lines[0] <= view.state.doc.lines ? view.state.doc.line(lines[0]).from : prompt.begins;
    const at = !search && !isSearch(prompt) ? (prompt.looked ? prompt.begins : prompt.at) : typed && !typed.open ? prompt.begins : shown ? shown.to : match ? prompt.begins : first;
    prompt = { ...prompt, at, looked: search !== null || isSearch(prompt), shows: search ? { pattern, lines } : undefined, match: shown ? { from: shown.from, to: shown.to, shown: true } : prompt.match && { ...prompt.match, shown: false } };
    range = shown && { from: shown.from, to: shown.to };
  }
  view.dispatch({ effects: vimStateEffect.of({ prompt, search: { ...vim.search, incsearchRange: range } }) });
  return NONE;
}

function within(view: EditorView, { from }: SearchMatch, [first, last]: [number, number]): boolean {
  const { number } = view.state.doc.lineAt(from);
  return number >= first && number <= last;
}

/** The pattern of the Ex command being typed. */
function typedIn(host: EngineHost, { value, begins }: VimPromptState): TypedPattern | null {
  const { doc } = host.view.state;
  const line = doc.lineAt(begins ?? caretAt(host.view)).number;
  const typed = patternTyped(value, doc, line, host.vim(), host.registers.searchPattern);
  // A range from above the note is refused when it runs, not while it is typed.
  return typed?.lines && typed.lines[0] < 0 ? { ...typed, lines: [1, typed.lines[1]] } : typed;
}

/** The first match of it, looked for from its first line on. */
function firstMatch(host: EngineHost, { begins }: VimPromptState, { pattern: typed, lines }: TypedPattern): { match: SearchMatch | null; search: SearchState } {
  const { doc } = host.view.state;
  const vim = host.vim();
  const pattern = typed || vim.search.pattern || host.registers.searchPattern;
  const caret = caretAt(host.view);
  // At the start of a line counts too, and below the last line there is none.
  const from = !lines?.[0] ? begins ?? caret : lines[0] > doc.lines ? doc.length : doc.line(lines[0]).from - 1;
  const search = { ...vim.search, pattern };
  if (!pattern) return { match: null, search };
  try {
    return { match: findMatch(pattern, hasty(forSearch(patternContext(doc, { ...vim, search }, caret))), from, 1, NO_OFFSET), search };
  } catch (e) {
    if (e instanceof PatternError) return { match: null, search };
    throw e;
  }
}

/** `<C-g>` and `<C-t>`: to the match after or before the one shown, from where the search then begins. */
function stepMatch(host: EngineHost, prompt: VimPromptState, forward: boolean): VimPromptState {
  const { doc } = host.view.state;
  const vim = host.vim();
  const { prefix } = prompt;
  const caret = caretAt(host.view);
  // Without a match so far it looks from the top on, and back from the caret; -1 is the place before the note.
  const match = prompt.match ?? { from: caret, to: -1 };
  const direction = prefix === '?' ? -1 : 1;
  const typed = prompt.kind === 'ex' ? typedIn(host, prompt)! : null;
  const { pattern, offset } = typed ? { pattern: typed.pattern, offset: null } : readSearch(prompt.value, direction, vim.options.magic).steps[0]!;
  const wanted = pattern || vim.search.pattern;
  if (!wanted || prompt.value === '') return prompt;
  const back = (pos: number) => { if (pos < 0) return pos; const walk = new Walk(doc, pos); walk.prev(); return walk.pos; };
  // Behind the last character of the note there is a place too.
  const on = (pos: number) => { if (pos < 0) return pos; const walk = new Walk(doc, pos); return walk.next() ? walk.pos : doc.length; };
  const lastOfMatch = match.from < match.to ? back(match.to) : match.to;
  let next: SearchMatch | null;
  try {
    next = findMatch(wanted, hasty(patternContext(doc, vim, caret)), forward ? lastOfMatch : match.from, forward ? 1 : -1, NO_OFFSET, host.getEffectiveCount(vim).full);
  } catch (e) {
    if (e instanceof PatternError) return prompt;
    throw e;
  }
  if (!next) return prompt;
  let begins = match.from;
  if (offset && offset.kind !== 'line' && offset.kind !== 'none') {
    if (offset.kind === 'end') begins = lastOfMatch;
    for (let left = Math.abs(offset.delta); left > 0; left--) begins = offset.delta > 0 ? on(begins) : back(begins);
  }
  // Just beside the match, so that the search itself ends on it.
  if (!forward && direction === 1) begins = back(next.from);
  else if (forward && (direction === -1 || next.from < begins)) begins = direction === -1 ? on(next.from) : back(next.from);
  return { ...prompt, begins, at: next.to, match: { from: next.from, to: next.to, shown: true } };
}

/** Where `<C-r><C-w>` and its like look: where the prompt has the caret by now. */
const wordAt = (host: EngineHost, prompt: VimPromptState): number => prompt.at ?? caretAt(host.view);

/** Where an expression looks from: one that is typed at a search or a command has the place `<C-r><C-w>` has. */
export function placeAtPrompt(host: EngineHost): number {
  const { prompt } = host.vim();
  const around = prompt?.outer ?? prompt;
  return around && around.kind !== 'expression' ? wordAt(host, around) : host.view.state.selection.main.head;
}

/** What `<C-r>` types for `name`, or null when there is no such register. */
function registerText(host: EngineHost, prompt: VimPromptState, name: string): string | null {
  const { doc } = host.view.state;
  const at = wordAt(host, prompt);
  if (name === '<C-l>') return doc.lineAt(at).text;
  if (name !== '<C-w>' && name !== '<C-a>') return host.registers.get(name)?.text ?? null;
  const word = name === '<C-a>' ? bigWordAt(doc, at) : wordUnderOrAfterCursor(doc, at)?.word;
  // No word there is an error: the prompt stays, but the rest of a macro or a mapping does not run.
  if (!word) host.setLastCommandOk(false);
  if (!word || name === '<C-a>') return word ?? null;
  if (!host.vim().options.incsearch) return word;
  // Without what is typed of it already.
  let begun = prompt.cursor;
  while (begun > 0 && isKeywordChar(charAt(prompt.value, prevCharPos(prompt.value, begun)))) begun = prevCharPos(prompt.value, begun);
  const typed = prompt.value.slice(begun, prompt.cursor);
  const fold = (text: string) => (host.vim().options.ignorecase ? text.toLowerCase() : text);
  return fold(word).startsWith(fold(typed)) ? word.slice(typed.length) : word;
}

/** What `<C-r>` leaves as it is, also where other control characters do what their keys do. */
const KEPT_AT_PROMPT = new Set(['\x03', '\t', '\n', '\f', '\r', '\x1b']);

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** The key behind `<C-r>`. */
function insertAtPrompt(host: EngineHost, prompt: VimPromptState, key: string): PromptSubmitResult {
  if (key === '<C-r>' || key === '<C-o>') return showPrompt(host, { ...prompt, awaitsRegister: 'literal' }, true);
  const open = { ...prompt, awaitsRegister: false };
  if (key === '=' && prompt.kind !== 'expression') {
    openPrompt(host.view, 'expression', '', { outer: open });
    return NONE;
  }
  showPrompt(host, open, true);
  if (key === '=') {
    // Vim opens no second one from here, and that is a failure.
    host.setLastCommandOk(false);
    return NONE;
  }
  const type = (): boolean => {
    const now = host.vim().prompt!;
    // A prompt is one line.
    const text = registerText(host, now, key)?.replace(/\n/g, '\r');
    if (!text) return true;
    if (prompt.awaitsRegister === 'literal' || !hasControlChar(text)) showPrompt(host, typeAtPrompt(now, text));
    else {
      host.typeForReader(Array.from(text).flatMap((ch) => (KEPT_AT_PROMPT.has(ch) ? literalKeys(ch) : typedChars(ch))));
      return host.getLastCommandOk();
    }
    return true;
  };
  const { onAsyncRead } = host.callbacks ?? {};
  if ((key === '+' || key === '*') && onAsyncRead) host.askClipboard((goOn) => onAsyncRead({ view: host.view, regName: key, goOn }), type);
  else type();
  return NONE;
}

/** Ends the prompt. One opened from another by `<C-r>=` gives way to that. */
function close(host: EngineHost, { outer }: VimPromptState, patch: Partial<VimEngineState> = {}): void {
  const { search } = host.vim();
  host.view.dispatch({ effects: vimStateEffect.of({ prompt: outer ?? null, ...(outer ? {} : { search: { ...search, incsearchRange: null } }), ...patch }) });
}

/** Handles a key at a prompt. `typed` is false for the keys of a mapping, a macro or `:normal`, whose commands no history keeps. */
export function handlePromptKey(host: EngineHost, key: string, typed: boolean): PromptSubmitResult {
  const { histories, view } = host;
  const { prompt } = host.vim();
  if (!prompt) return NONE;

  if (prompt.spelled) {
    const spelled = [...prompt.spelled, key];
    const came = spell(spelled);
    if (came && 'more' in came) return showPrompt(host, { ...prompt, spelled }, true);
    const text = came === null ? '' : 'name' in came ? came.name : came.text;
    showPrompt(host, typeAtPrompt({ ...prompt, spelled: undefined }, text));
    return came && 'after' in came && came.after !== undefined ? handlePromptKey(host, came.after, typed) : NONE;
  }
  if (prompt.awaitsRegister) return insertAtPrompt(host, prompt, key);
  // `<C-\><C-n>` and `<C-\><C-g>` leave like Esc; before any other key the first is a character.
  if (prompt.leaves) {
    if (key !== '<C-n>' && key !== '<C-g>') {
      showPrompt(host, typeAtPrompt({ ...prompt, leaves: false }, '\x1c'));
      return handlePromptKey(host, key, typed);
    }
  } else if (key === '<C-\\>') return showPrompt(host, { ...prompt, leaves: true }, true);

  const { value, kind } = prompt;
  const esc = key === '<Esc>' || key === '<C-[>';
  // Not typed, Esc does what stands there, as Enter does.
  const enters = key === '<CR>' || key === '<C-j>' || (esc && !typed);
  const leaves = prompt.leaves || key === '<C-c>' || (esc && !enters);
  if (value !== '' && (leaves || enters) && (typed || isSearch(prompt))) {
    if (isSearch(prompt)) remember(histories.search, prompt.prefix + value, histories.tick);
    else remember(historyOf(histories, kind), value);
  }
  if (leaves || (value === '' && (key === '<BS>' || key === '<C-h>' || key === '<Del>'))) {
    // Where vim has not looked it does not go back, and it wants the column of before.
    if (!prompt.looked && prompt.at !== undefined) placeCaret(view, prompt.at, { desiredCol: desiredColumn(view.state, caretAt(view)) }, !!host.vim().visual);
    close(host, prompt, prompt.outer ? {} : { pending: createEmptyPending(), ...(prompt.measures ? { desiredCol: columnAtPrompt(view.state, caretAt(view)) } : {}) });
    return { action: 'cancel' };
  }
  if (enters) {
    if (kind === 'ex') {
      close(host, prompt);
      const start = startOf(prompt);
      if (start !== undefined) placeCaret(view, Math.max(0, start), prompt.looked ? pushJump(host.vim(), view.state.selection.main.head) : {});
      return { action: 'ex', value, measures: prompt.measures };
    }
    if (kind !== 'expression') return search(host, prompt);
    return expression(host, prompt);
  }

  if (key === '<C-v>' || key === '<C-q>' || key === '<C-k>') return showPrompt(host, { ...prompt, spelled: [key] }, true);
  if (key === '<C-r>') return showPrompt(host, { ...prompt, awaitsRegister: true }, true);
  if (isSearch(prompt) || prompt.kind === 'ex') {
    if (key === '<C-g>' || key === '<C-t>') {
      // Where nothing is looked for while typing they are characters like others.
      if (!host.vim().options.incsearch || (kind === 'ex' && !typedIn(host, prompt))) return showPrompt(host, typeAtPrompt(prompt, key === '<C-g>' ? '\x07' : '\x14'));
      const next = stepMatch(host, prompt, key === '<C-g>');
      view.dispatch({ effects: vimStateEffect.of({ prompt: next, search: { ...host.vim().search, incsearchRange: next.match?.shown ? { from: next.match.from, to: next.match.to } : null } }) });
      return NONE;
    }
  }
  const next = (host.isTyped() ? editPrompt : playAtPrompt)(prompt, histories, key);
  // No such line in the history is a failure: the prompt stays, but the rest of a macro or a mapping does not run.
  if (next && recalls(key) && next.historyIndex === prompt.historyIndex) host.setLastCommandOk(false);
  return next ? showPrompt(host, next, next.value === value) : NONE;
}

/** Enter at `=`. Nothing typed is the last expression again. For `"=` it is worked out when something is put. */
function expression(host: EngineHost, prompt: VimPromptState): PromptSubmitResult {
  const { registers, view } = host;
  if (prompt.value !== '') registers.setLastExpression(prompt.value);
  let content: RegisterContent | null = null;
  let error: string | undefined;
  try {
    if (prompt.use !== 'register') content = registers.expression();
  } catch (e) {
    error = (e as Error).message;
    host.setLastCommandOk(false);
  }
  close(host, prompt, error === undefined ? {} : { message: say(error) });
  if (prompt.outer && content) showPrompt(host, typeAtPrompt(prompt.outer, content.text));
  else if (!prompt.use && content) {
    const types = typesKeys(content);
    if (types) host.typeForReader(types);
    else insertRegister(view, content, '=');
  }
  return { action: 'expression', value: content?.text, error };
}

/** Enter at `/` or `?`. */
function search(host: EngineHost, prompt: VimPromptState): PromptSubmitResult {
  const { view, registers } = host;
  const { search: before, visual } = host.vim();
  const begins = startOf(prompt);
  const { search: after, match, wrapped, error } = runSearch(host, { ...prompt, begins });
  if (after.pattern) registers.setLastSearch(after.pattern);
  close(host, prompt, {
    ...(match ? {} : { pending: createEmptyPending() }),
    search: { ...after, hlActive: after.pattern ? match !== null : before.hlActive, incsearchRange: null },
    message: error === null ? wrapped && wrapNote(wrapped) : say(error),
  });
  // `<C-g>` took the caret along, and there it stays without a match.
  if (!match && begins !== undefined) {
    placeCaret(view, Math.max(0, begins), prompt.looked ? pushJump(host.vim(), caretAt(view)) : {}, !!visual);
  }
  // Nor does the search count as a jump when the caret had left its place already.
  const leavesMark = !prompt.looked && begins !== undefined && begins !== caretAt(view);
  return { action: 'search', value: prompt.value, searchMatch: match && { ...match, leavesMark }, ...(error === null ? {} : { error }) };
}

/** Does what was typed after `/` or `?`: one search, or with `;` one from where the other ended. `typing`: it is not done yet. */
function runSearch(host: EngineHost, { value, prefix, begins }: VimPromptState, typing = false): { search: SearchState; match: SearchMatch | null; wrapped: 1 | -1 | null; error: string | null } {
  const vim = host.vim();
  const { doc } = host.view.state;
  const { full: count } = host.getEffectiveCount(vim);
  const caret = caretAt(host.view);
  const direction = prefix === '/' ? 1 : -1;
  let { search: state } = vim;
  let match: SearchMatch | null = null;
  let takesLast = false;
  /** Which way the last search was going, if it went round: its line writes over the note of one before. */
  let wrapped: 1 | -1 | null = null;
  let wentRound = false;
  const failed = (error: string) => ({ search: state, match: null, wrapped, error });
  const { steps, rest } = readSearch(value, direction, vim.options.magic);
  /** The pattern as the message names it: one from a `:sm` or `:sno` as it was typed. */
  let shown = host.registers.get('/')?.text;
  for (const step of steps) {
    const sought = step.pattern ? { pattern: step.pattern, byWord: false, own: undefined } : lastSearch(state, host.registers);
    const { pattern } = sought;
    if (!pattern) {
      state = { ...state, direction };
      return failed('E35: No previous regular expression');
    }
    state = {
      ...state,
      ...sought,
      // After `;` too `n` goes the way of the first.
      direction,
      // Nothing typed at all is the last search again, offset and all.
      offset: step.offset ?? (step.pattern ? NO_OFFSET : state.offset),
    };
    shown = step.pattern || shown;
    const from: number = match?.targetPos ?? begins ?? caret;
    try {
      const context = forSearch(patternContext(doc, { ...vim, search: state }, caret));
      const found = findMatch(pattern, typing ? hasty(context) : context, from, step.direction, state.offset, count);
      if (!found) return failed(notFound(shown || pattern, step.direction, vim.options.wrapscan));
      takesLast ||= found.inclusive;
      wrapped = found.wrapped ? step.direction : null;
      wentRound ||= found.wrapped;
      match = { ...found, inclusive: takesLast, wrapped: wentRound };
    } catch (e) {
      if (e instanceof PatternError) return failed(e.message);
      throw e;
    }
  }
  return rest ? failed("E386: Expected '?' or '/'  after ';'") : { search: state, match, wrapped, error: null };
}
