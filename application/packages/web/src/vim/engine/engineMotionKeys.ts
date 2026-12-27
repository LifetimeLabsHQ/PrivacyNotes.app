import type { Text } from '@codemirror/state';
import { vimStateEffect, type VimEngineState } from './state';
import { firstNonBlankInText, resolveFindCharMotion, resolveMotion } from './motions';
import { resolveTextObject } from './textObjects';
import { bracketAround, commentAround, directiveAround } from './pairs';
import { nextMark, pushJump } from './marks';
import { openPrompt } from './prompt';
import { exitVisualToNormal } from './visual';
import { clampNormalCol, isBlankChar, prevCharPos } from './unicode';
import { findCharOf } from './keyNotation';
import { spell } from './literalKey';
import { markPosForKey } from './engineMarks';
import { applyMotion, caretOf, failCommand, failHere } from './engineMotion';
import { goToDeclaration, repeatFind, repeatSearch, searchWord, selectMatch } from './engineSearchJump';
import type { FindCharState, MotionResult } from './types';
import type { EngineHost } from './engineHost';

type WaitingFor = VimEngineState['pending']['waitingFor'];

/** Vim counts no further. */
export const MOST_COUNTED = 999_999_999;

/** The first of two keys, in normal and visual mode and after an operator. */
const PREFIXES: Record<string, WaitingFor> = {
  g: 'g-prefix',
  '[': 'bracket-open',
  ']': 'bracket-close',
  "'": 'mark-goto-line',
  '`': 'mark-goto-exact',
  f: 'find-f',
  F: 'find-F',
  t: 'find-t',
  T: 'find-T',
  z: 'z-prefix',
  '<C-\\>': 'leave',
};

const MOTIONS = new Set([
  'h', 'j', 'k', 'l', 'w', 'W', 'e', 'E', 'b', 'B', '0', '^', '$', '|', '+', '-', '_', '%', '{', '}', '(', ')', 'H', 'M', 'L', 'G', ' ',
  '<Left>', '<Right>', '<Up>', '<Down>', '<Home>', '<End>', '<BS>', '<CR>', '<C-n>', '<C-p>', '<C-Home>', '<C-End>',
]);
const G_MOTIONS = new Set(['j', 'k', '0', '^', '$', 'm', 'M', '_', 'o', 'g', 'e', 'E', '<Down>', '<Up>', '<Home>', '<End>']);
const G_NAMES: Record<string, string> = { '<Down>': 'j', '<Up>': 'k', '<Home>': '0' };

/** Motions after which a delete goes to register 1 even within a line. */
const TO_NUMBERED = new Set(['%', '(', ')', '{', '}']);

export function waitFor(host: EngineHost, key: string, waitingFor: WaitingFor, counts?: { count: string; times?: number }): true {
  host.setPending({ waitingFor, keys: host.vim().pending.keys + key, ...counts });
  return true;
}

const REPLACES: ReadonlySet<WaitingFor> = new Set(['replace-char', 'replace-virtual', 'visual-replace']);

/**
 * The character `r` or `f` waits for may take several keys: `r<C-v>065`, `f<C-k>e:`. Takes a key of
 * such a one, and gives `run` the character once it is there.
 */
export function takesSpelling(host: EngineHost, key: string, run: (char: string) => void): boolean {
  const { waitingFor, spelled = [], keys } = host.vim().pending;
  if (spelled.length === 0) {
    const replaces = REPLACES.has(waitingFor);
    if (!(replaces && (key === '<C-v>' || key === '<C-q>')) && !((replaces || waitingFor?.startsWith('find-')) && key === '<C-k>')) return false;
  }
  const came = spell([...spelled, key]);
  if (came && 'more' in came) {
    host.setPending({ spelled: [...spelled, key], keys: keys + key });
    return true;
  }
  host.setPending({ spelled: undefined });
  if (!came || 'name' in came || !came.text) return failCommand(host);
  // A note has no carriage return in a line: a line break comes instead.
  run(came.text === '\r' ? '<CR>' : came.text);
  if (came.after !== undefined) host.dispatchCore(came.after);
  return true;
}

/** Takes a count's digit or the first of two keys. */
export function takesPrefix(host: EngineHost, key: string): boolean {
  const { pending } = host.vim();
  const counted = pending.operator ? 'opCount' : 'count';
  const digits = pending[counted];
  if (/^[1-9]$/.test(key) || (key === '0' && digits !== '')) {
    host.setPending(digits.length < 9 ? { [counted]: digits + key, keys: pending.keys + key } : { [counted]: String(MOST_COUNTED) });
    return true;
  }
  // It takes the last digit back.
  if (key === '<Del>' && digits !== '') {
    host.setPending({ [counted]: digits.slice(0, -1) });
    return true;
  }
  const waitingFor = PREFIXES[key];
  return waitingFor ? waitFor(host, key, waitingFor) : false;
}

/** A motion or search of one key, in every mode but insert. False when `key` is none. */
export function takesMotion(host: EngineHost, key: string, count: number, hasCount: boolean): boolean {
  const { full } = host.getEffectiveCount(host.vim());
  if (key === '/' || key === '?') openPrompt(host.view, key === '/' ? 'search-forward' : 'search-backward', '');
  else if (key === 'n' || key === 'N') repeatSearch(host, key, full);
  else if (key === '*' || key === '#') searchWord(host, key, true, full);
  else if (key === ';' || key === ',') repeatFind(host, key, count);
  else if (MOTIONS.has(key)) applyMotion(host, resolveKey(host, key, count, hasCount), [key], TO_NUMBERED.has(key) && !(key === '%' && hasCount));
  else return false;
  return true;
}

function resolveKey(host: EngineHost, key: string, count: number, hasCount: boolean): MotionResult {
  const vim = host.vim();
  const { view, callbacks } = host;
  // These stop where the text ends, however far they are to go.
  const to = /^(?:[hl| ]|<(?:BS|Left|Right)>|go)$/.test(key) ? host.getEffectiveCount(vim).full : count;
  return resolveMotion(key, { state: view.state, view, vim, head: caretOf(host), count: to, hasCount, operator: vim.pending.operator, visual: vim.visual !== null, callbacks });
}

/** `g<End>` ends on the last character of the row that is no blank, also where it fails: on the last row then. */
function beforeBlanks(doc: Text, pos: number): number {
  const { from, text } = doc.lineAt(pos);
  let col = clampNormalCol(text, pos - from);
  while (col > 0 && isBlankChar(text[col]!)) col = prevCharPos(text, col);
  return from + col;
}

/** The second key of a motion begun by `takesPrefix`, or that of a text object. False when the two are no motion. */
export function takesMotionArg(host: EngineHost, key: string, count: number, hasCount: boolean): boolean {
  const vim = host.vim();
  const wait = vim.pending.waitingFor;
  const { doc } = host.view.state;
  const head = caretOf(host);

  // `<C-\><C-n>` and `<C-\><C-g>` go to normal mode from anywhere, from i_CTRL-O too.
  if (wait === 'leave') {
    if (key !== '<C-n>' && key !== '<C-g>') return failCommand(host);
    host.resetPending({ message: null, insertSession: null });
    if (vim.visual) exitVisualToNormal(host.view, host.vim());
    return true;
  }

  if (wait?.startsWith('find-')) {
    // f<Right>, dt<Del>: cancelled and not kept for `;`, as in vim 9.2. f<Tab>
    // finds a tab; f<CR> and f<C-a> are searches too, kept for `;` when they fail.
    const char = findCharOf(key);
    if (char === null) return failCommand(host);
    const kind = wait.slice(5) as FindCharState['kind'];
    // One that `.` repeats leaves `;` with the last one typed.
    if (!host.isRepeating()) host.view.dispatch({ effects: [vimStateEffect.of({ lastFindChar: { kind, char } })] });
    applyMotion(host, resolveFindCharMotion(doc, head, { kind, char }, count, false), [kind, key]);
    return true;
  }

  if (wait?.startsWith('mark-goto') || wait?.startsWith('mark-look')) {
    const exact = wait.endsWith('exact');
    // After `g` the jump list stays as it is.
    const isJump = wait.startsWith('mark-goto');
    const at = markPosForKey(host, key);
    if (at === null) return true;
    const line = doc.lineAt(at);
    const col = !exact ? firstNonBlankInText(line.text) : vim.visual ? at - line.from : clampNormalCol(line.text, at - line.from);
    const motion = { head: line.from + col, inclusive: false, linewise: !exact, desiredCol: null, failed: false, isJump };
    applyMotion(host, motion, [...(isJump ? [] : ['g']), exact ? '`' : "'", key], exact && isJump);
    return true;
  }

  if (wait === 'textobj-i' || wait === 'textobj-a') {
    const around = wait === 'textobj-a';
    const found = resolveTextObject(doc, { head, anchor: vim.visual?.anchor ?? head, mode: vim.visual?.mode ?? null }, around, key, count);
    if (!found) return failHere(host);
    for (const from of found.jumps ?? []) host.view.dispatch({ effects: [vimStateEffect.of(pushJump(host.vim(), from))] });
    applyMotion(host, { ...found, head: found.end, desiredCol: null, failed: found.failed ?? false, isJump: false }, [around ? 'a' : 'i', key]);
    return true;
  }

  if (wait === 'bracket-open' || wait === 'bracket-close') {
    const prefix = wait === 'bracket-open' ? '[' : ']';
    const place = (to: number | null, linewise = false) => {
      if (to === null) return failCommand(host);
      applyMotion(host, { head: to, inclusive: false, linewise, desiredCol: null, failed: false, isJump: true }, [prefix, key]);
      return true;
    };
    if (prefix === '[' ? key === '(' || key === '{' : key === ')' || key === '}') return place(bracketAround(doc, head, key, count));
    if (key === '*' || key === '/') return place(commentAround(doc, head, prefix === '[' ? -1 : 1, count));
    if (key === '#') return place(directiveAround(doc, head, prefix === '[' ? -1 : 1, count), true);
    if (key === "'" || key === '`') {
      const at = nextMark(doc, vim, head, prefix === '[' ? -1 : 1, count, key === "'");
      const { from, text } = doc.lineAt(at);
      const to = key === '`' ? at : from + firstNonBlankInText(text);
      applyMotion(host, { head: to, inclusive: false, linewise: key === "'", desiredCol: null, failed: false, isJump: true }, [prefix, key]);
      return true;
    }
    if (key !== prefix && key !== 'm' && key !== (prefix === '[' ? ']' : '[')) return false;
    applyMotion(host, resolveKey(host, prefix + key, count, hasCount), [prefix, key]);
    return true;
  }

  if (wait !== 'g-prefix') return false;
  if (key === '*' || key === '#') searchWord(host, key, false, host.getEffectiveCount(vim).full);
  else if (key === 'n' || key === 'N') selectMatch(host, key, host.getEffectiveCount(vim).full);
  else if (key === 'd' || key === 'D') goToDeclaration(host, key, hasCount);
  else if (key === "'" || key === '`') return waitFor(host, key, key === '`' ? 'mark-look-exact' : 'mark-look-line');
  else if (G_MOTIONS.has(key)) {
    const motion = resolveKey(host, key === '<End>' ? 'g$' : `g${G_NAMES[key] ?? key}`, count, hasCount);
    applyMotion(host, key === '<End>' ? { ...motion, head: beforeBlanks(doc, motion.failed ? doc.length : motion.head), desiredCol: null } : motion, ['g', key]);
  }
  else return false;
  return true;
}
