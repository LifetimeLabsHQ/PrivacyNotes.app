import { EditorSelection } from '@codemirror/state';
import { moveInChanges, moveInJumps, pushJump } from './marks';
import { desiredColumn, resolveFindCharMotion } from './motions';
import { contextOf, PatternError, patternContext, type PatternContext, type PatternMatch } from './patterns';
import { buildWordSearchPattern, findGnMatch, findMatch, forSearch, lastSearch, NO_OFFSET, wordUnderOrAfterCursor, type SearchMatch } from './search';
import { errorNote, NO_PATTERN, notFound, staysAfter, wrapNote } from './lineNotes';
import { vimStateEffect } from './state';
import { placeCaret } from './undoStep';
import { Walk } from './textWalk';
import { clampNormalCol } from './unicode';
import { applyMotion, caretOf, columnSearched, failCommand, failHere, tabKept } from './engineMotion';
import { operateOnSelection } from './visualOperators';
import { findDeclaration } from './declaration';
import { remember } from './promptKeys';
import type { FindCharState, VisualState } from './types';
import type { EngineHost } from './engineHost';

/** Where a match takes the caret: only in visual mode past a line's last character. */
function caretFor(host: EngineHost, { targetPos }: SearchMatch): number {
  const line = host.view.state.doc.lineAt(targetPos);
  return host.vim().visual ? targetPos : line.from + clampNormalCol(line.text, targetPos - line.from);
}

/** To a match of `/`, `?`, `n` or `*`. */
export function goToMatch(host: EngineHost, match: SearchMatch, keys: string[]): void {
  const { inclusive, linewise } = match;
  const head = caretFor(host, match);
  const { message, options, pending: { force } } = host.vim();
  const { state } = host.view;
  const from = caretOf(host);
  const searched = columnSearched(host, keys.slice(1, -1).join(''));
  applyMotion(host, { head, inclusive, linewise, desiredCol: null, failed: false, isJump: !match.leavesMark }, keys, true);
  // One typed that goes nowhere leaves the column as it was at the prompt, but a block takes it anew.
  if (/^[/?]$/.test(keys[0]!) && force !== '<C-v>' && head === from && options.incsearch && host.isTyped() && host.view.state.doc === state.doc && caretOf(host) === from && host.vim().mode !== 'insert') {
    host.view.dispatch({ effects: vimStateEffect.of(searched) });
  }
  // Behind a `;` the note of an earlier search gives way to one that lines went.
  const now = host.vim().message;
  if (staysAfter(message, now) && (match.wrapped || !now)) host.view.dispatch({ effects: vimStateEffect.of({ message }) });
}

/** The next match, or what to say when there is none. */
function findOr(...args: Parameters<typeof findMatch>): SearchMatch | string {
  try {
    return findMatch(...args) ?? notFound(args[0], args[3], args[1].options.wrapscan);
  } catch (e) {
    if (e instanceof PatternError) return e.message;
    throw e;
  }
}

/** `n` and `N`. */
export function repeatSearch(host: EngineHost, key: 'n' | 'N', count: number): void {
  const { search } = host.vim();
  const last = lastSearch(search, host.registers);
  const { pattern } = last;
  if (!pattern) {
    failHere(host, { message: errorNote(NO_PATTERN) });
    return;
  }
  const dir: 1 | -1 = (search.direction === 1) === (key === 'n') ? 1 : -1;
  const context = forSearch(contextOf(host.view.state));
  const head = caretOf(host);
  let match = findOr(pattern, context, head, dir, search.offset, count);
  host.registers.setLastSearch(pattern);
  const now = { ...search, ...last, hlActive: true };
  // With an offset the last match may lead to where the caret stands: on to the one behind it.
  if (typeof match !== 'string' && !match.linewise && !match.wrapped && caretFor(host, match) === head) match = findOr(pattern, context, head, dir, search.offset, count + 1);
  if (typeof match === 'string') {
    // The pattern of a `:sm` or `:sno` is named as it was typed.
    failHere(host, { search: now, message: errorNote(match.replace(pattern, () => host.registers.get('/')?.text ?? pattern)), ...tabKept(host) });
    return;
  }
  host.view.dispatch({ effects: [vimStateEffect.of({ search: now, message: match.wrapped ? wrapNote(dir) : null })] });
  goToMatch(host, match, [key]);
}

/** `*` and `#`, or with `wholeWord` false `g*` and `g#`. */
export function searchWord(host: EngineHost, key: '*' | '#', wholeWord: boolean, count: number): void {
  const { doc } = host.view.state;
  const head = caretOf(host);
  const word = wordUnderOrAfterCursor(doc, head);
  if (!word) {
    failCommand(host, { message: errorNote('E348: No string under cursor') });
    return;
  }
  const vim = host.vim();
  const pattern = buildWordSearchPattern(word.word, wholeWord && word.isKeyword, vim.options.magic);
  const direction = key === '*' ? 1 : -1;
  host.registers.setLastSearch(pattern);
  remember(host.histories.search, `\0${pattern}`, host.histories.tick);
  const search = { pattern, direction, offset: NO_OFFSET, hlActive: true, incsearchRange: null, byWord: true } as const;
  const match = findOr(pattern, forSearch(patternContext(doc, { ...vim, search }, word.startPos)), word.startPos, direction, NO_OFFSET, count);
  host.view.dispatch({ effects: [vimStateEffect.of({ search })] });
  if (typeof match === 'string') {
    // Vim goes to the start of the word before it looks.
    placeCaret(host.view, word.startPos, pushJump(host.vim(), head));
    failHere(host, { message: errorNote(match) });
    return;
  }
  host.view.dispatch({ effects: vimStateEffect.of({ message: match.wrapped ? wrapNote(direction) : null }) });
  goToMatch(host, match, wholeWord ? [key] : ['g', key]);
}

/** `gn` and `gN`: the match the caret is on or the next one, selected or given to an operator. */
export function selectMatch(host: EngineHost, key: 'n' | 'N', count: number): void {
  const vim = host.vim();
  const { visual, pending } = vim;
  const { doc } = host.view.state;
  const { pattern } = lastSearch(vim.search, host.registers, true);
  if (!pattern) {
    failCommand(host, { message: errorNote(NO_PATTERN) });
    return;
  }
  const forward = key === 'n';
  const at = new Walk(doc, caretOf(host));
  const back = visual !== null && visual.head < visual.anchor;
  if (visual) void (forward ? at.next() : at.prev());
  let match: PatternMatch | null = null;
  try {
    // Vim takes the pattern here as one just typed, and after `*` too 'smartcase' counts.
    match = findGnMatch(pattern, contextOf(host.view.state), at.pos, forward ? 1 : -1, count, forward && back);
  } catch (e) {
    if (!(e instanceof PatternError)) throw e;
    failCommand(host, { message: errorNote(e.message) });
    return;
  }
  if (!match) {
    failCommand(host);
    return;
  }
  // Its last place, which is behind the last character of a line when the match takes the line break.
  const last = new Walk(doc, Math.min(match.to, doc.length));
  if (match.to <= doc.length && match.to > (visual && forward ? visual.anchor : match.from)) last.stepBack();
  const anchor = visual?.anchor ?? (forward ? match.from : last.pos);
  // Forwards the end that is further from where the selection began. One that ends right there takes nothing more in.
  let head = !forward || (visual && (back || match.to <= anchor)) ? match.from : last.pos;
  if (forward && visual && match.to === anchor) head = anchor;
  // `d<C-v>gn` takes it as a block; `v` and `V` change nothing, for it is a selection already.
  const isBlock = pending.force === '<C-v>';
  const mode = isBlock ? 'visual-block' : 'visual';
  const vis: VisualState = { anchor, head, mode, dollarSticky: isBlock && vim.desiredCol === Infinity };
  // `gw` leaves the caret where the command was typed.
  const caret = pending.operator === 'gw' ? caretOf(host) : head;
  host.view.dispatch({ selection: EditorSelection.cursor(caret), effects: vimStateEffect.of({ mode, visual: vis, desiredCol: desiredColumn(host.view.state, caretOf(host)) }), scrollIntoView: true });
  if (!pending.operator) {
    host.resetPending();
    return;
  }
  const { count: times, hasCount } = host.getEffectiveCount(vim);
  // What it leaves is a selection, which `>` and `<` shift as many times as the count says.
  operateOnSelection(host, pending.operator, times, false, { keys: [...pending.operator, ...(isBlock ? ['<C-v>'] : []), 'g', key], forced: { count: hasCount ? times : null }, exclusive: isBlock && match.from === match.to });
}

/** `gd` and `gD`; `n` goes on from there. */
export function goToDeclaration(host: EngineHost, key: 'd' | 'D', sameBlock: boolean): void {
  const { doc } = host.view.state;
  const { search } = host.vim();
  const head = caretOf(host);
  const word = wordUnderOrAfterCursor(doc, head);
  if (!word?.isKeyword) {
    failCommand(host, { message: errorNote('E349: No identifier under cursor') });
    return;
  }
  const pattern = `\\V\\<${word.word}\\>`;
  const context: PatternContext = { ...contextOf(host.view.state), caret: head, byWord: true };
  const to = findDeclaration(forSearch(context), pattern, { local: key === 'd', sameBlock });
  host.registers.setLastSearch(pattern);
  host.view.dispatch({
    effects: vimStateEffect.of({ ...pushJump(host.vim(), head), search: { ...search, pattern, byWord: false, own: undefined, hlActive: true, ...(to === null ? {} : { direction: 1 }) } }),
  });
  if (to === null) failCommand(host);
  else applyMotion(host, { head: to, inclusive: false, linewise: false, desiredCol: null, failed: false, isJump: false }, ['g', key]);
}

/** `;` and `,`. */
export function repeatFind(host: EngineHost, key: ';' | ',', count: number): void {
  const last = host.vim().lastFindChar;
  if (!last) {
    failCommand(host);
    return;
  }
  const flip: Record<FindCharState['kind'], FindCharState['kind']> = { f: 'F', F: 'f', t: 'T', T: 't' };
  const find: FindCharState = key === ',' ? { kind: flip[last.kind], char: last.char } : last;
  // Only without a count does it go on from a `t` that stands before its character already.
  applyMotion(host, resolveFindCharMotion(host.view.state.doc, caretOf(host), find, count, count === 1), [key]);
}

/** `<C-o>` (`count` below 0) and `<C-i>`. */
export function goInJumpList(host: EngineHost, count: number): void {
  const { doc, selection } = host.view.state;
  const { patch, to } = moveInJumps(doc, host.vim(), selection.main.head, count);
  if (to === null) {
    host.setLastCommandOk(false);
    host.view.dispatch({ effects: [vimStateEffect.of(patch)] });
    return;
  }
  const line = doc.lineAt(Math.min(to, doc.length));
  host.view.dispatch({
    selection: EditorSelection.cursor(line.from + clampNormalCol(line.text, to - line.from)),
    effects: [vimStateEffect.of({ ...patch, desiredCol: null })],
  });
}

/** `g;` (`count` below 0) and `g,`. */
export function goInChangeList(host: EngineHost, count: number): void {
  const { doc } = host.view.state;
  const res = moveInChanges(host.vim(), count);
  if (typeof res === 'string') {
    const text = { none: 'E664: Changelist is empty', start: 'E662: At start of changelist', end: 'E663: At end of changelist' }[res];
    host.setLastCommandOk(false);
    host.view.dispatch({ effects: [vimStateEffect.of({ message: errorNote(text) })] });
    return;
  }
  if (res.to.beyond) {
    failHere(host, { ...res.patch, message: errorNote('E19: Mark has invalid line number') });
    return;
  }
  const line = doc.lineAt(Math.min(res.to.pos, doc.length));
  host.view.dispatch({
    selection: EditorSelection.cursor(host.vim().insertSession ? line.from + Math.min(res.to.pos - line.from, line.length) : line.from + clampNormalCol(line.text, res.to.pos - line.from)),
    effects: [vimStateEffect.of({ ...res.patch, desiredCol: null })],
    scrollIntoView: true,
  });
}
