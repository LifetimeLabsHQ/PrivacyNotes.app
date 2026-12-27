import type { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { RegisterWay } from './insertText';
import type { RegisterBank } from './registers';
import type { MapCommand, MappingRegistry } from './mappings';

export type VimMode =
  | 'normal'
  | 'insert'
  | 'replace'
  | 'visual'
  | 'visual-line'
  | 'visual-block';

export type RegisterType = 'charwise' | 'linewise' | 'blockwise';

export interface RegisterContent {
  text: string;
  type: RegisterType;
  blockWidth?: number;
  /** The same as characters and key names, when it holds a key that has no character (`<Left>`). */
  keys?: readonly string[];
}

export interface VimOptions {
  tabstop: number;
  shiftwidth: number;
  expandtab: boolean;
  autoindent: boolean;
  ignorecase: boolean;
  smartcase: boolean;
  incsearch: boolean;
  hlsearch: boolean;
  wrapscan: boolean;
  scrolloff: number;
  timeoutlen: number;
  textwidth: number;
  joinspaces: boolean;
  number: boolean;
  relativenumber: boolean;
  backspace: string;
  nrformats: string;
  magic: boolean;
  /** `~` waits for a motion. */
  tildeop: boolean;
  /** `>` and `<` go to a multiple of 'shiftwidth'. */
  shiftround: boolean;
  /** `:s` changes all on a line, and only the first with `g`. */
  gdefault: boolean;
  /** A move to another line goes to its first character that is no blank. */
  startofline: boolean;
  /** The keys that go on in the next line: `b s h l < > ~ [ ]`. */
  whichwrap: string;
  /** What a `<Tab>` and a `<BS>` count for while typing; below 0 'shiftwidth', 0 for off. */
  softtabstop: number;
}

export type PromptKind = 'ex' | 'search-forward' | 'search-backward' | 'expression' | 'confirm';

export interface SubstituteConfirmMatch {
  from: number;
  to: number;
  /** What to put there. */
  text: string;
  /** The line its search began on. */
  line: number;
  /** It was found so many lines below the one it was looked for from (`\n\zs`). */
  down: number;
  /** So many line breaks it takes in, that of the last line too. */
  breaks: number;
}

/** Where a `:s` looks for places, in the text as it stands. */
export interface SubstituteRange {
  first: number;
  last: number;
  /** All on a line, not only the first. */
  all: boolean;
  /** Behind `:g`: each of these lines has a turn of its own, whatever becomes of the one before. */
  only?: ReadonlySet<number>;
  /** The turn of `first` is under way and goes on here, right behind a place. */
  from?: { line: number; pos: number };
  /** So many places will do. */
  enough?: number;
}

export interface SubstituteConfirmState {
  /** What to put, as it was typed. */
  shown: string;
  /** The place asked about. */
  place: SubstituteConfirmMatch;
  /** Finds places in the text as it stands, or as it is after `edit`, with the caret at `caret`. */
  seek: (range: SubstituteRange, caret: number, edit?: { from: number; to: number; insert: string }) => SubstituteConfirmMatch[];
  /** What was wrong with a `\=` on the way: what it was for stays as it is. */
  wrong: () => string | null;
  /** What stood on the line before the place asked about, when something was put in there: vim keeps the old line until the last answer on it. */
  old: string | null;
  /** The flag `g`, and whether it still holds: it does not after `l`, or behind a match that ends below the last line. */
  wantsAll: boolean;
  all: boolean;
  appliedCount: number;
  /** Those of `line` that were changed. */
  changedLines: ReadonlySet<number>;
  /** The lines the command works on, as they are now. `:g` runs one for each of its lines, which `q`, `a` and `l` are about. */
  first: number;
  last: number;
  /** Behind `:g`: the ends of its lines that have not had their turn. */
  rest: readonly number[] | null;
  /** The lines of the marks `[`, `]` and `.`, once something was changed. */
  marked: { first: number; last: number; change: number } | null;
  /** The flags `p`, `l` and `#`, and the lines they printed: `:g` prints one for each of its lines. */
  print: string;
  printed: readonly string[];
  /** How many lines there were before the first answer. */
  before: Pick<Text, 'lines'>;
  /** The `line` whose changes make up the newest undo step: every line has one of its own, as in vim. 0 when there is none, or it has ended. */
  stepLine: number;
  /** The commands behind it on the command line, run once all is answered. */
  after: string | null;
  /** What `:keepjumps` and `:lockmarks` before it said: that holds until the last answer. */
  modifiers: { keepsJumps: boolean; locksMarks: boolean };
  /** The column wanted before the command, to which `j` keeps after it; null when it is taken anew. */
  wanted: number | null;
  /** The operator that waits for all that. */
  over?: OperatorOver;
}

/** An operator over a command line, and where it began. */
export interface OperatorOver {
  pending: PendingState;
  count: number;
  hasCount: boolean;
  line: number;
  col: number;
  /** The column wanted there. */
  wanted: number | null;
  keys: string[];
}

/** The lines typed at the prompts, oldest first; a search has its `/` or `?` in front. */
export interface PromptHistories {
  ex: string[];
  /** With the prompt's `/` or `?` in front, or `\0` for a pattern of a command. */
  search: string[];
  expr: string[];
  /** Goes on with every key typed: of the patterns one key of a macro or a mapping looks for the last is kept. */
  tick?: number;
}

export interface VimPromptState {
  kind: PromptKind;
  prefix: string;
  value: string;
  cursor: number;
  /** The line of the history that is shown, null behind the newest. */
  historyIndex: number | null;
  /** What `<Up>` and `<Down>` look for at the start of a line; null until one is pressed. */
  lookFor: string | null;
  /** `<Insert>`: characters go over the others. */
  overtype?: boolean;
  /** The keys of a character still being spelled, from `<C-v>` or `<C-k>` on. */
  spelled?: string[];
  /** `<C-r>` waits for a register's name. */
  awaitsRegister?: boolean | 'literal';
  /** `<C-\>` came before. */
  leaves?: boolean;
  /** Where the search begins once `<C-g>` or `<C-t>` moved it from the caret. */
  begins?: number;
  /** The last match of what was typed, and whether it is one of what is typed now. */
  match?: { from: number; to: number; shown: boolean };
  /** Where vim has its caret meanwhile, when that is not where it was: behind the match, for `<C-r><C-w>`. */
  at?: number;
  /** Vim has looked for the pattern. Then the command begins at `begins` and Esc goes back, else both stay `at`. */
  looked?: boolean;
  /** It was at a match while it was typed, after which vim takes the wanted column anew. */
  measures?: boolean;
  /** With 'incsearch', what is marked instead of the last search: an empty pattern for nothing. */
  shows?: { pattern: string; lines: [number, number] | null };
  /** What `"=` or `@=` does with the expression; without it insert mode types it. */
  use?: 'register' | 'macro';
  /** The prompt an expression is typed into (`<C-r>=`). */
  outer?: VimPromptState;
}

export interface VimMessage {
  text: string;
  isError: boolean;
  timestamp: number;
}

export interface MarkPos {
  pos: number;
  /** The column it was put at, when its line is shorter than that by now. */
  col?: number;
  /** It is on a line that is gone, this many below the last one: nothing can go there. */
  beyond?: number;
}

export type JumpEntry = MarkPos;

export interface SearchOffset {
  kind: 'none' | 'line' | 'start' | 'end';
  delta: number;
}

export interface SearchState {
  pattern: string;
  direction: 1 | -1;
  offset: SearchOffset;
  hlActive: boolean;
  incsearchRange: { from: number; to: number } | null;
  /** The pattern came from `*` or the like: 'smartcase' is not for it. */
  byWord?: boolean;
  /** What was last looked for other than by a `:s`, where that came later: `\/` stands for it. */
  own?: { pattern: string; byWord: boolean; shown?: string };
}

export interface FindCharState {
  kind: 'f' | 'F' | 't' | 'T';
  char: string;
}

export interface VisualState {
  anchor: number;
  /** The moving end: the caret. It may stand after a line's last character. */
  head: number;
  mode: 'visual' | 'visual-line' | 'visual-block';
  /** `$` was the last motion: a block goes to the end of every line. */
  dollarSticky: boolean;
  /** Set while `.` repeats an operator on as much text: a block's width. */
  again?: number;
}

export interface LastVisualState {
  mode: VisualState['mode'];
  /** 0 for an end that is not set: after `m>` alone there is no selection. */
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
  dollarSticky: boolean;
  /** The column wanted when it ended, which `j` and `k` keep to after `gv`; none was when only marks were set. */
  desiredCol?: number;
}

/** How much an operator worked on: `cols` is the width, but the last column of the end after `v` over several lines, and endless after `$`. */
export interface VisualSize {
  mode: VisualState['mode'];
  lines: number;
  cols: number;
}

export type OperatorKind =
  | 'd'
  | 'c'
  | 'y'
  | '>'
  | '<'
  | '='
  | 'gu'
  | 'gU'
  | 'g~'
  | 'g?'
  | 'gq'
  | 'gw'
  /** Filters lines through a command: it takes its motion and asks for the command. */
  | '!'
  /** Makes a fold, which a note has none of: it takes its motion and does nothing. */
  | 'zf'
  /** A function of the user's, which there is none of: it takes its motion and says so. */
  | 'g@';

export interface PendingState {
  count: string;
  opCount: string;
  operator: OperatorKind | null;
  /** `v`, `V` or `<C-v>` typed after the operator (`:help o_v`). */
  force: 'v' | 'V' | '<C-v>' | null;
  register: string | null;
  /** The count typed before the register's name: `2"a3x` deletes six. */
  times?: number;
  /** The command line that waits for a yes: its range is backwards. */
  asked?: string;
  /** The keys of a character still being spelled for `r` or `f`, from `<C-v>` or `<C-k>` on. */
  spelled?: string[];
  keys: string;
  /** When waiting for a single literal argument char (e.g. f, t, r, m, ', `, q, @, ") */
  waitingFor:
    | null
    | 'register'
    | 'find-f'
    | 'find-F'
    | 'find-t'
    | 'find-T'
    | 'replace-char'
    | 'mark-set'
    | 'mark-goto-exact'
    | 'mark-goto-line'
    | 'mark-look-exact'
    | 'mark-look-line'
    | 'macro-record'
    | 'macro-play'
    | 'textobj-i'
    | 'textobj-a'
    | 'g-prefix'
    | 'z-prefix'
    | 'bracket-open'
    | 'bracket-close'
    | 'z-number'
    | 'z-spell'
    | 'z-upper-prefix'
    | 'window'
    | 'window-g'
    | 'leave'
    | 'visual-replace'
    | 'replace-virtual'
    | 'swap-range';
}

interface ReplaceSnapshot {
  pos: number;
  end: number;
  /** What it took the place of, empty at a line's end. */
  oldChar: string;
  /** After `gR`: spaces that came in behind it. */
  pad?: number;
}

export interface InsertSessionState {
  startPos: number;
  /** The column of that, when its line is shorter by now. */
  startCol?: number;
  /** Where `<C-w>` and `<C-u>` stop once when that is not the start: that of an earlier insertion (`resumeInsertion`). */
  stopPos?: number;
  /** Where they stop instead before anything else is typed after a move: the start from before it. */
  firstStop?: number;
  /** A key of this insertion edited: `<Insert>` does not, nor does `<C-r><C-o>`, whose put keeps its own lines. */
  edited?: boolean;
  /** Something was typed since insert mode began. */
  typed?: boolean;
  /** The caret moved away: the next edit begins a new insertion. */
  ended?: boolean;
  /** The last character came from `<C-v>`, `<C-k>`, `<C-e>` or `<C-y>`: as a `0` or `^` it is no part of a `<C-d>`. */
  copied?: boolean;
  insertedKeys: string[];
  insertedText: string;
  /** The text that a command typed in one go so far. */
  run?: { from: number; to: number };
  repeatCount: number;
  /** With a count, the column a first move up or down goes to: the one from before the command. */
  desiredCol?: number;
  autoIndentLine: number | null;
  autoIndentUntouched: boolean;
  /** How far into the line that indent goes, which <BS> takes only with 'backspace' at `indent`. */
  autoIndentCol?: number;
  isReplace: boolean;
  /** `gR`: replace mode by screen cells instead of characters. */
  byCells?: boolean;
  replaceSnapshots: ReplaceSnapshot[];
  oneShotNormal: boolean;
  /** For i_CTRL-O: whether `<C-End>`, a scroll, or a `gj` or `gk` that found no line, took the caret to its place. */
  oneShotToEnd?: boolean;
  /** What `.` repeats there. */
  dotBefore?: EditRecord | null;
  /** The insertion this one came from by i_CTRL-O and goes back to, where vim does that. */
  outer?: InsertSessionState;
  ctrlRWaiting: boolean | Exclude<RegisterWay, 'typed'>;
  /** `<C-g>U` came before: a move left or right on the line does not end the insertion. */
  keepsUndo?: boolean;
  /** The indent the next line gets, after `^<C-d>` took it from this one. */
  nextIndent?: string;
  ctrlGWaiting?: boolean;
  /** `<C-\>` came before: `<C-n>`, `<C-g>` or `<C-o>` may follow. */
  leaving?: boolean;
  pendingUndoBreak?: boolean;
  /** The keys of a character still being spelled, from `<C-v>` or `<C-k>` on. */
  spelled: string[] | null;
  /** How many lines there were when it began: only those are typed over after `gR`. */
  lineCount?: number;
  /** The last line it has typed over since. */
  lastOver?: number;
  blockInsert: {
    mode: 'I' | 'A' | 'c';
    startLine: number;
    endLine: number;
    /** The block's display columns. */
    left: number;
    right: number;
    dollarSticky: boolean;
    /** Where the block starts on the first line, and how long the line's indent was. */
    start: number;
    indent: number;
    indentCols: number;
    /** Where the typing was to begin on it, and how long it was then. */
    col: number;
    length: number;
    /** How wide the longest of its lines was. */
    width: number;
    /** Where it began, which an arrow key may change until something is typed, or go left of later. */
    at: { line: number; col: number };
    held?: boolean;
    /** Its lines, once an edit from outside put others between them, and the cells that edit put before `at`. */
    lines?: number[];
    drift?: number;
    /** How many lines the note had after that edit: with another number other lines may stand in the place of the block's. */
    total?: number;
    /** The first line's text before and behind the insertion, once an edit changed it, and how far from there vim looks for what is typed. */
    around?: { before: string; behind: string; off: number };
  } | null;
  /** Used when inserting via c / s / S / C so dot repeat replays the operator + keys */
  originKeys: string[];
  originCount: number | null;
  originRegister: string | null;
  originArea?: VisualSize;
}

export interface LineUndoState {
  lineNumber: number;
  originalText: string;
  originalCol: number;
}

export interface EditRecord {
  keys: string[];
  count: number | null;
  register: string | null;
  /** It worked on a selection: `.` takes as much from the caret on. */
  area?: VisualSize;
}

export interface MacroState {
  recordingReg: string | null;
  recordingKeys: string[];
  lastPlayedReg: string | null;
  replayDepth: number;
}

export interface VimViewportHooks {
  windowLine?: (view: EditorView, which: 'H' | 'M' | 'L', count: number, forOperator: boolean) => number | null;
  scrollPage?: (
    view: EditorView,
    cmd: '<C-d>' | '<C-u>' | '<C-f>' | '<C-b>',
    count: number | null,
    forOperator: boolean,
  ) => number | null;
  scrollLine?: (view: EditorView, dir: 1 | -1, count: number) => number | null;
  scrollZ?: (
    view: EditorView,
    sub: 't' | 'z' | 'b' | '<CR>' | '.' | '-',
    count: number | null,
  ) => number | null;
}

/** A command that uses the register `"+` or `"*`, which the app has to read first. */
export interface VimClipboardRequest {
  view: EditorView;
  regName: string;
  /**
   * Called when the answer is there. `ready` puts it into the register and says whether the command can still
   * do its work; if not, the command has failed. What follows it in a mapping, a macro or a command line goes
   * on after the `last` of the requests that wait.
   */
  goOn: (ready: () => boolean, last: boolean) => void;
}

export interface VimAsyncPutRequest extends VimClipboardRequest {
  /** The selection it goes over. */
  visual?: VisualState | null;
}

/** What came of a command the app runs. */
export interface SaidByApp { message?: string | null; isError?: boolean; /** Lines shown above it. */ above?: readonly string[] }

export interface VimHostCallbacks {
  onWrite?: (args: string, force: boolean) => void | string | Promise<void | string>;
  onQuit?: (force: boolean) => void | string;
  onWriteQuit?: (args: string, force: boolean) => void | string | Promise<void | string>;
  onMacroStart?: (view: EditorView, reg: string) => void;
  onMacroStop?: (view: EditorView, reg: string) => void;
  /** A put from the clipboard. False where the app cannot wait for it. */
  onAsyncPut?: (req: VimAsyncPutRequest) => boolean;
  /** `<C-r>` with it, in insert mode or at a prompt, and `@`. */
  onAsyncRead?: (req: VimClipboardRequest) => boolean;
  /** The numbers of the lines that are headings. Null for a note without one. */
  headingLines?: (doc: Text) => ReadonlySet<number> | null;
  /** What `gq` makes of the lines `first` to `last` of a text, counted from 0. */
  onFormatRange?: (lines: readonly string[], first: number, last: number, options: VimOptions) => string[];
  viewport?: VimViewportHooks;
  onExSet?: (view: EditorView, args: string) => SaidByApp;
  onExMap?: (view: EditorView, spec: MapCommand, cmd: string, bang: boolean, args: string) => SaidByApp;
  onNormalRunning?: (running: boolean) => void;
  onOperationStart?: () => void;
  /** `done`: a key typed ended a command, and nothing waits for the next. */
  onOperationEnd?: (done: boolean) => void;
}

interface ExCommandInvocation {
  name: string;
  bang: boolean;
  args: string;
  hasRange: boolean;
  startLine: number;
  endLine: number;
  view: EditorView;
}

/**
 * An app-defined command that ends the run it is part of: the keys and
 * commands after it in the same mapping, macro or command line are dropped,
 * after an error (`error`, as vim drops them) or after a command that took
 * the editor away.
 */
interface ExCommandStop {
  stop: true;
  error?: string;
}

export type ExCommandHandler = (ctx: ExCommandInvocation) => void | ExCommandStop;

export interface VimExtensionConfig {
  options?: Partial<VimOptions>;
  callbacks?: VimHostCallbacks;
  exCommands?: Record<string, ExCommandHandler>;
  /** Optional shared RegisterBank instance across multiple EditorViews. */
  registers?: RegisterBank;
  /** Optional shared MappingRegistry instance across multiple EditorViews. */
  mappings?: MappingRegistry;
  /** Optional prompt histories shared across EditorViews. */
  histories?: PromptHistories;
}

export interface VimStateSnapshot {
  mode: VimMode;
  oneShotNormal: boolean;
  pendingKeys: string;
  pendingMappingKeys: string;
  pendingCount: string;
  pendingOperator: OperatorKind | null;
  pendingRegister: string | null;
  hasPendingWaiting: boolean;
  recordingReg: string | null;
  prompt: VimPromptState | null;
  confirmActive: boolean;
  message: VimMessage | null;
  visual: VisualState | null;
  searchPattern: string;
  hlsearch: boolean;
  options: Readonly<VimOptions>;
}

/** What an operator works on: `[from, to)`, or whole lines. */
export interface OperatorRange {
  from: number;
  to: number;
  linewise: boolean;
  /** Where the caret goes first: the nearer end of the motion, with its column (vim's `oap->start`). */
  start?: number;
  /** The last line, where `to` alone does not tell. */
  endLine?: number;
  /** The further end of the motion, with its column. */
  end?: number;
  /** That end is part of it. */
  inclusive?: boolean;
  /** After i_CTRL-O it went behind the last character, and so does the mark `]`. */
  behind?: boolean;
  isJump?: boolean;
  /** `%`, `(`, `)`, `` ` ``, `/`, `?`, `n`, `N`, `{` and `}`: a delete goes to register 1 however small it is. */
  toNumbered?: boolean;
  /** A selection, or a motion made characterwise by `v`: never turned into whole lines. */
  exact?: boolean;
  /** Whole lines only because it ended at a line's start: the caret does not keep its column. */
  madeLines?: boolean;
  /** Deleted by characters, but whole lines in the register. */
  storedAsLines?: boolean;
}

export interface MotionResult {
  head: number;
  /** Its other end, when that is not the caret's place, and the visual mode it leaves: a text object's. */
  start?: number;
  mode?: VisualState['mode'];
  inclusive: boolean;
  linewise: boolean;
  desiredCol: number | null;
  failed: boolean;
  isJump: boolean;
  /** An exclusive end at a line's start stays there. */
  exact?: boolean;
  /** It came by way of the line's end, to which a block made of it then goes: `g_`. */
  byEnd?: boolean;
}

export interface VimController {
  readonly view: EditorView;
  handleKey(key: string): boolean;
  handleKeys(sequence: string): void;
  runEx(commandLine: string): boolean;
  getState(): VimStateSnapshot;
  getRegister(name: string): RegisterContent | null;
  setRegister(name: string, content: RegisterContent): void;
  getMark(name: string): MarkPos | null;
  setOptionsDirect(opts: Partial<VimOptions>): void;
  registerExCommand(name: string, handler: ExCommandHandler): void;
  hasPendingMapping(): boolean;
  getPendingMappingKeys(): string;
  /**
   * True when `key` ends up in a mapping, or the start of one, once a begun
   * mapping's keys are resolved as vim does: a shorter mapping or the first
   * key runs, and the rest is tried again in the mode it leaves. The keys
   * run on the way; when false, all of them have run.
   */
  continuesMapping(key: string): boolean;
  /** Runs a begun mapping's keys now, as its timeout would. */
  flushPendingMapping(): void;
  cancelPendingMapping(): void;
  clearPending(): void;
  clearMessage(): void;
  setMessage(text: string, isError?: boolean): void;
  stopRecording(): void;
  isRecording(): boolean;
  setPromptValue(value: string, cursor?: number): void;
  /** Selects from outside vim. With `mode` the view keeps its own selection, which a drag may still be moving. */
  enterVisualSelection(from: number, to: number, mode?: VisualState['mode']): void;
  /** Visual mode from one character to another, both included, where the line's end counts as one; `j` and `k` keep to `col`. */
  selectFromTo(anchor: number, head: number, mode: VisualState['mode'], col: number): void;
  exitVisual(): void;
  exitInsert(): void;
  /** Drops a half typed command (or its count, register, mapping, awaited key) and the one command of `<C-o>`, as a click or a key of the app does; visual mode too without `keepVisual`. */
  endCommand(keepVisual: boolean): void;
  /** After an error of our own what was begun is dropped. What is done stays, and so does the mode, for the text being typed. */
  startAfresh(): void;
  /** The caret was moved in insert mode by a click or the browser, from `end`: the next edit begins a new insertion. */
  caretMovedInInsert(end: number): void;
  executeBuiltInDeleteVisual(): string;
  /** The app's undo and redo: a step of vim's, in any mode. False when there is none. */
  undoOrRedo(kind: 'u' | 'redo'): boolean;
  wipeAll(preserveMode?: boolean): void;
  subscribe(listener: (snapshot: VimStateSnapshot) => void): () => void;
  clearSearchHighlight(): void;
}
