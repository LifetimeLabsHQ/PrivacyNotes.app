import { indentUnit } from '@codemirror/language';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView, gutter, GutterMarker, ViewPlugin } from '@codemirror/view';
import { DEFAULT_VIM_OPTIONS, getVimController, getVisualBounds, readNumber, vimStateField, whichwrapOf, withFlags, type VimOptions } from './engine/index';

export type OptionName = keyof VimOptions;
type Value = boolean | number | string;

const NAMES: Record<string, OptionName> = {
  number: 'number', nu: 'number',
  relativenumber: 'relativenumber', rnu: 'relativenumber',
  tabstop: 'tabstop', ts: 'tabstop',
  shiftwidth: 'shiftwidth', sw: 'shiftwidth',
  expandtab: 'expandtab', et: 'expandtab',
  scrolloff: 'scrolloff', so: 'scrolloff',
  textwidth: 'textwidth', tw: 'textwidth',
  timeoutlen: 'timeoutlen', tm: 'timeoutlen',
  joinspaces: 'joinspaces', js: 'joinspaces',
  backspace: 'backspace', bs: 'backspace',
  autoindent: 'autoindent', ai: 'autoindent',
  wrapscan: 'wrapscan', ws: 'wrapscan',
  ignorecase: 'ignorecase', ic: 'ignorecase',
  smartcase: 'smartcase', scs: 'smartcase',
  incsearch: 'incsearch', is: 'incsearch',
  hlsearch: 'hlsearch', hls: 'hlsearch',
  nrformats: 'nrformats', nf: 'nrformats',
  magic: 'magic',
  tildeop: 'tildeop', top: 'tildeop',
  shiftround: 'shiftround', sr: 'shiftround',
  gdefault: 'gdefault', gd: 'gdefault',
  startofline: 'startofline', sol: 'startofline',
  whichwrap: 'whichwrap', ww: 'whichwrap',
  softtabstop: 'softtabstop', sts: 'softtabstop',
};

const BACKSPACE_LIST = /^([0-3]|((indent|eol|start|nostop)(,|$))*)$/;
const NRFORMATS_LIST = /^((octal|hex|bin|alpha|unsigned|blank)(,|$))*$/;
const NO_WHICHWRAP = /[^bshl<>~[\],]/;

/** Options recognized for vimrc compatibility that have no effect in PrivacyNotes. */
export type NoEffectOption = 'compatible' | 'syntax' | 'filetype';
const NO_EFFECT: Record<string, NoEffectOption> = {
  compatible: 'compatible',
  cp: 'compatible',
};

/** Layout depends on soft line wrapping. */
const UNSUPPORTED = new Set(['wrap']);
/** A tab stop of ten thousand columns is refused by vim too; the others here write that many blanks into the text. */
const WIDTHS: readonly OptionName[] = ['tabstop', 'shiftwidth', 'softtabstop'];
const MAX_WIDTH = 9999;

const values: VimOptions = { ...DEFAULT_VIM_OPTIONS };
/** True once `:set number` or `:set nonumber` overrides the app's line-numbers setting. */
let numberSet = false;

export function getOptionValue<N extends OptionName>(name: N): VimOptions[N] {
  return values[name];
}

export function getAllOptions(): VimOptions {
  return { ...values };
}

type SetError = 'unknown' | 'value' | 'number' | 'positive' | 'trailing' | 'character' | 'unsupported';

export type SetArg =
  | { option: OptionName; value: Value; reset?: true }
  | { query: OptionName }
  | { noEffect: NoEffectOption }
  /** `ts<`: there is one value of each option, so it has that already. */
  | { same: true }
  /** With `query` vim shows the value before it says what is wrong. `falls`: what a number that cannot be leaves the option at. */
  | { error: SetError; query?: OptionName; character?: string; falls?: { option: OptionName; value: number } };

/** The arguments of `:set`. Blanks part them, and may also stand between a name and its sign (`ts =3`). */
export const setArgs = (args: string): string[] => args.match(/(?!all\b)[a-z]\w*[ \t]+(?:[-+^]=|[=:!&?<])(?:\\.|[^ \t])*|(?:\\.|[^ \t])+/g) ?? [];

/** Parse a single `:set` token (supports booleans, `no*`, `inv*`, `!`, `&`, `?`, `=`, `:`, `+=`, `-=`, `^=`). */
export function readSetArg(
  arg: string,
  current: (name: OptionName) => Value = (name) => values[name],
): SetArg {
  const [, word = '', op = '', raw = ''] = /^([a-z]\w*)\s*([-+^]=|[!&?=:<]?)(.*)$/.exec(arg) ?? [];
  const assign = op === '=' || op === ':' || op.length === 2;
  const known = (w: string) => !!NAMES[w] || !!NO_EFFECT[w] || UNSUPPORTED.has(w);
  const [, prefix = '', bare = word] = known(word) ? [] : /^(no|inv)(.+)$/.exec(word) ?? [];
  if (UNSUPPORTED.has(bare)) return { error: 'unsupported' };
  if (NO_EFFECT[bare]) return { noEffect: NO_EFFECT[bare]! };
  const ours = NAMES[bare];
  if (!ours) return { error: 'unknown' };
  const kind = typeof DEFAULT_VIM_OPTIONS[ours];

  if (op && !assign && raw && !(op === '&' && /^vim?$/.test(raw))) return { error: 'trailing' };
  if (kind === 'boolean') {
    if (assign) return { error: 'value' };
    if (raw && !op) return { error: 'trailing' };
  } else if (prefix && op !== '?') return { error: 'value' };
  else if (op === '!' || (raw && !op)) return { error: 'trailing', query: ours };
  if (op === '?') return { query: ours };
  if (op === '&') return { option: ours, value: DEFAULT_VIM_OPTIONS[ours], reset: true };
  if (op === '<') return { same: true };
  if (kind === 'boolean') return { option: ours, value: op === '!' || prefix === 'inv' ? !current(ours) : !prefix };
  if (op === '') return { query: ours };
  if (kind === 'string') {
    const given = ours === 'whichwrap' ? whichwrapOf(raw) : raw;
    // Several values together are taken out, and are there, only as they stand.
    const now = String(current(ours));
    const there = `,${now},`.includes(`,${given},`);
    const join = (a: string, b: string) => (ours === 'whichwrap' ? withFlags(a, b) : [a, b].filter(Boolean).join(','));
    const value =
      op === '+='
        ? (there && ours !== 'whichwrap' ? now : join(now, given))
        : op === '^='
          ? (there && ours !== 'whichwrap' ? now : join(given, now))
          : op === '-='
            ? (there ? `,${now},`.replace(`,${given},`, ',').replace(/^,|,$/g, '') : now)
            : join(given, '');
    if (ours === 'whichwrap') {
      const character = NO_WHICHWRAP.exec(given)?.[0];
      return character ? { error: 'character', character } : { option: ours, value };
    }
    const re = ours === 'nrformats' ? NRFORMATS_LIST : BACKSPACE_LIST;
    return re.test(given) && re.test(value) ? { option: ours, value } : { error: 'value' };
  }
  const [, minus = '', digits = ''] = /^(-?)(\d\w*)$/.exec(raw) ?? [];
  const read = readNumber(digits);
  if (read.length === 0 || read.length < digits.length) return { error: 'number' };
  const given = Number(read.value) * (minus ? -1 : 1);
  const now = current(ours) as number;
  const value = op === '+=' ? now + given : op === '-=' ? now - given : op === '^=' ? now * given : given;
  const tooLarge = value > (WIDTHS.includes(ours) ? MAX_WIDTH : 2 ** 31 - 1);
  if (ours === 'tabstop' && (value < 1 || tooLarge)) return { error: tooLarge ? 'value' : 'positive', falls: { option: ours, value: 8 } };
  if (tooLarge) return { error: 'value' };
  if (value < 0 && ours !== 'softtabstop') return { error: 'positive', falls: { option: ours, value: ours === 'shiftwidth' ? (current('tabstop') as number) : 0 } };
  return { option: ours, value };
}

const numbersPart = new Compartment();
const indentPart = new Compartment();
const appNumbers = new WeakMap<EditorView, boolean>();
const views = new Set<EditorView>();

class Num extends GutterMarker {
  constructor(readonly text: string, readonly active = false) {
    super();
    if (active) this.elementClass = 'pn-line-active';
  }
  eq(other: Num) {
    return other.text === this.text && other.active === this.active;
  }
  toDOM() {
    return document.createTextNode(this.text);
  }
}

function numbers(shown: boolean): Extension {
  const rel = values.relativenumber;
  if (!shown && !rel) return [];
  const label = (state: EditorState, n: number) => {
    const at = state.doc.lineAt(state.selection.main.head).number;
    return String(!rel ? n : n === at ? (shown ? n : 0) : Math.abs(n - at));
  };
  return gutter({
    class: 'cm-lineNumbers',
    lineMarker: (view, line) => {
      const vim = view.state.field(vimStateField, false);
      const { from, to } = vim?.visual ? getVisualBounds(view, vim) : view.state.selection.main;
      return new Num(label(view.state, view.state.doc.lineAt(line.from).number), line.from <= to && line.to >= from);
    },
    lineMarkerChange: (u) => u.selectionSet || u.docChanged,
    initialSpacer: (view) => new Num(String(view.state.doc.lines)),
    updateSpacer: (_spacer, u) => new Num(String(u.state.doc.lines)),
  });
}

const numbersFor = (view: EditorView) => numbers(numberSet ? values.number : !!appNumbers.get(view));

/** Update the app's line-numbers setting in place without rebuilding the editor. */
export function setAppNumbers(view: EditorView, on: boolean): void {
  if (appNumbers.get(view) === on) return;
  appNumbers.set(view, on);
  view.dispatch({ effects: numbersPart.reconfigure(numbersFor(view)) });
}

function indent(): Extension {
  const ts = values.tabstop;
  const sw = values.shiftwidth || ts;
  const unit = !values.expandtab && sw % ts === 0 ? '\t'.repeat(sw / ts) : ' '.repeat(sw);
  return [EditorState.tabSize.of(ts), indentUnit.of(unit)];
}

function refresh(): void {
  const opts = getAllOptions();
  for (const view of views) {
    view.dispatch({ effects: [numbersPart.reconfigure(numbersFor(view)), indentPart.reconfigure(indent())] });
    getVimController(view)?.setOptionsDirect(opts);
  }
}

/** Options extension attached to every Vim EditorView. */
export function vimOptions(appNumbered: boolean): Extension {
  return [
    numbersPart.of(numbers(numberSet ? values.number : appNumbered)),
    indentPart.of(indent()),
    ViewPlugin.define((view) => {
      appNumbers.set(view, appNumbered);
      views.add(view);
      return {
        destroy: () => {
          views.delete(view);
        },
      };
    }),
  ];
}

/** Update a global Vim option and synchronize all live editors. */
export function setOption(name: OptionName, value: Value, reset?: boolean): void {
  Object.assign(values, { [name]: value });
  if (name === 'number') numberSet = !reset;
  refresh();
}

/** Reset all options to their defaults and hand line numbers back to the app setting. */
export function resetOptions(): void {
  Object.assign(values, DEFAULT_VIM_OPTIONS);
  numberSet = false;
  refresh();
}
