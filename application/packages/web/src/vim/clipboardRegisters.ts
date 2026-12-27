import { EditorSelection, MapMode, Prec, type Extension } from '@codemirror/state';
import { EditorView, logException } from '@codemirror/view';
import {
  chordChar,
  charEndAt,
  displayColOf,
  getVimController,
  type VimController,
  getVisualBounds,
  insertRegister,
  lastCharStart,
  RegisterBank,
  replaceSelection,
  vimStateEffect,
  vimStateField,
  type RegisterContent,
  type RegisterType,
  type VimAsyncPutRequest,
  type VimClipboardRequest,
} from './engine/index';
import { dropHeldText } from './heldText';
import i18n from './vimLocale';
import { setVimMessage } from './messages';
import { promptFields } from './promptFields';
import { IS_MAC } from './systemKeys';
import { showCaret } from './viewportShim';

export const MODIFIER = /^(?:Control|Shift|Alt|Meta|AltGraph|CapsLock|OS)$/;
const WAIT_NOTE_MS = 2000;

/** The editor the last key or Ex command went to, for async clipboard write failures. */
let lastView: WeakRef<EditorView> | null = null;
export function setActiveClipboardView(view: EditorView): void {
  lastView = new WeakRef(view);
}

/** Last text pushed to `+` or `*`, with its register type for paste flag rules. */
let lastPush: { text: string; type: RegisterType; blockWidth?: number } | null = null;

/** Reads the browser has not answered, which can take it as long as the reader likes. */
const unanswered = new Set<PendingRead>();

/** Whether `:normal` is currently running (refuses async clipboard reads). */
let normalActive = false;
export function setNormalRunning(running: boolean): void {
  normalActive = running;
}

/**
 * Whether a key types a character with AltGr, which arrives as Ctrl+Alt on
 * Windows and Linux, or with a Mac's Option. Ctrl+Alt with a plain letter or
 * digit is a chord (Ctrl+Alt+F) and types none.
 */
export function altGrChar(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>): boolean {
  if (!event.altKey || event.metaKey || event.ctrlKey === IS_MAC || event.key.length !== 1 || event.key < ' ') return false;
  return IS_MAC || !/^[a-z0-9]$/i.test(event.key);
}

function callPromise<T>(run: () => Promise<T>): Promise<T> {
  try {
    return Promise.resolve(run());
  } catch (e) {
    return Promise.reject(e);
  }
}

function isLive(view: EditorView | null | undefined): view is EditorView {
  return !!view && !!getVimController(view) && view.dom.isConnected;
}

function showClipboardNote(view: EditorView | null | undefined, key: 'readFailed' | 'writeFailed' | 'pasteDropped' | 'inNormal'): void {
  if (!isLive(view)) return;
  const snap = getVimController(view)!.getState();
  if (snap.prompt && key !== 'inNormal') return;
  setVimMessage(view, i18n.t(`vim:clipboard.${key}`), true);
}

/**
 * Shared RegisterBank bridging `+` and `*` writes to `navigator.clipboard.writeText`
 * while caching the last pushed register type (linewise/blockwise) across views.
 */
class ClipboardRegisterBank extends RegisterBank {
  override recordYank(text: string, type: RegisterType, regName: string | null, blockWidth?: number): void {
    if (regName === '+' || regName === '*') {
      lastPush = { text, type, blockWidth };
    }
    super.recordYank(text, type, regName, blockWidth);
  }

  override recordDelete(text: string, type: RegisterType, regName: string | null, blockWidth?: number, toNumbered?: boolean): void {
    if (regName === '+' || regName === '*') {
      lastPush = { text, type, blockWidth };
    }
    super.recordDelete(text, type, regName, blockWidth, toNumbered);
  }

  override set(name: string, content: RegisterContent): void {
    if (name === '+' || name === '*') {
      lastPush = { text: content.text, type: content.type, blockWidth: content.blockWidth };
    }
    super.set(name, content);
  }
}

export const sharedRegisters: RegisterBank = new ClipboardRegisterBank((text) => {
  const ref = lastView;
  void callPromise(() => navigator.clipboard.writeText(text)).catch(() => {
    let target = ref?.deref() ?? null;
    if (!isLive(target)) {
      const el = document.querySelector<HTMLElement>('.cm-editor');
      target = el ? EditorView.findFromDOM(el) : null;
    }
    showClipboardNote(target, 'writeFailed');
  });
});

// --- Tracked places for in-flight async clipboard pastes ---

type TrackedPlace = { at: number | null; bias: 1 | -1; gone: boolean };
const placesByView = new WeakMap<EditorView, Set<TrackedPlace>>();
const watchesByView = new WeakMap<EditorView, Set<{ moved: boolean }>>();

function trackPlace(view: EditorView, pos: number, bias: 1 | -1): TrackedPlace {
  const clamped = Math.max(0, Math.min(pos, view.state.doc.length));
  const place: TrackedPlace = { at: clamped, bias, gone: false };
  let set = placesByView.get(view);
  if (!set) placesByView.set(view, (set = new Set()));
  set.add(place);
  return place;
}

function untrackPlace(view: EditorView, place: TrackedPlace): void {
  placesByView.get(view)?.delete(place);
}

/** Extension keeping pending async-paste places mapped through doc/selection changes. */
export function trackPlaces(): Extension {
  return EditorView.updateListener.of((u) => {
    if (u.docChanged) {
      const set = placesByView.get(u.view);
      if (set && set.size > 0) {
        for (const p of set) {
          if (p.at === null) continue;
          const mapped = u.changes.mapPos(p.at, p.bias, MapMode.TrackDel);
          if (mapped === null) {
            p.at = null;
            p.gone = true;
          } else {
            p.at = mapped;
          }
        }
      }
    }
    if (u.selectionSet && !u.docChanged) {
      const ws = watchesByView.get(u.view);
      if (ws) {
        for (const w of ws) w.moved = true;
      }
    }
  });
}

// --- Pending clipboard read hold queue ---

type TypedKey = {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
};

/** The browser's promise holds nothing else, so that a wipe can take away what waits for the text: the rest of a macro, say. */
type PendingRead = { cancelled: boolean; answer: ((text: string | null) => void) | null };

type HoldState = {
  holder: PendingRead | null;
  inForce: PendingRead[];
  ending: boolean;
  keys: TypedKey[];
  wait: (() => void) | null;
  shown: boolean;
};

const holds = new WeakMap<EditorView, HoldState>();

function holdOf(view: EditorView): HoldState {
  let h = holds.get(view);
  if (!h) holds.set(view, (h = { holder: null, inForce: [], ending: false, keys: [], wait: null, shown: false }));
  return h;
}

function startWaiting(view: EditorView, hold: HoldState): void {
  const timer = setTimeout(() => {
    if (!isLive(view)) return;
    hold.shown = true;
    // A prompt stands where the note would.
    const ctrl = getVimController(view)!;
    if (!ctrl.getState().prompt) ctrl.setMessage(i18n.t('vim:clipboard.reading'), false);
  }, WAIT_NOTE_MS);
  hold.wait = () => {
    clearTimeout(timer);
    if (hold.shown && isLive(view)) {
      const ctrl = getVimController(view);
      if (ctrl && ctrl.getState().message?.text === i18n.t('vim:clipboard.reading')) {
        ctrl.clearMessage();
      }
    }
  };
}

function stopWaiting(hold: HoldState): void {
  hold.wait?.();
  hold.wait = null;
  hold.shown = false;
}

/** True while an async clipboard read holds typed keys in `view`. */
export function clipboardHolds(view: EditorView): boolean {
  return !!holds.get(view)?.holder;
}

/**
 * True when Esc or Ctrl+C should immediately cancel the pending clipboard read:
 * either no keys are queued behind it yet, or the 2-second waiting notice is shown.
 */
export function clipboardCancels(view: EditorView): boolean {
  const hold = holds.get(view);
  return !!hold?.holder && (hold.keys.length === 0 || hold.shown);
}

/** Cancel in-force clipboard reads and drop all queued keys for `view`. */
export function cancelHeldKeys(view: EditorView): void {
  const hold = holds.get(view);
  if (!hold) return;
  for (const r of hold.inForce) r.cancelled = true;
  hold.inForce = [];
  hold.keys = [];
  hold.holder = null;
  stopWaiting(hold);
}

/** End the hold early when IME composition starts so browser composition proceeds. */
function endHold(view: EditorView): void {
  const hold = holds.get(view);
  if (!hold?.holder) return;
  // A prompt would run without the text it waits for.
  if (getVimController(view)?.getState().prompt) return cancelHeldKeys(view);
  hold.holder = null;
  hold.inForce = [];
  stopWaiting(hold);
  hold.ending = true;
  try {
    release(view);
  } finally {
    hold.ending = false;
  }
}

/**
 * Reads the clipboard; the keys typed meanwhile wait. `use` gets the text, and with `goOn` says whether the
 * command that asked can go on. `done` comes last, also after a read that was given up, but not after a wipe.
 */
function readClipboardFor(view: EditorView, use: (text: string) => boolean, done: () => void, goOn?: VimClipboardRequest['goOn']): void {
  const hold = holdOf(view);
  const read: PendingRead = { cancelled: false, answer: null };
  if (!hold.ending) {
    if (!hold.wait) startWaiting(view, hold);
    hold.holder = read;
    hold.inForce.push(read);
  }
  const stillValid = () => !read.cancelled && isLive(view);
  const settled = (fn: () => boolean) => {
    // Nothing is put beside what an input method shows for now.
    if (stillValid()) dropHeldText(view);
    const before = view.state;
    try {
      if (stillValid()) {
        if (goOn) goOn(fn, !hold.holder || hold.holder === read);
        else fn();
      }
      // The command that asked has ended, so nothing else follows this edit.
      if (isLive(view) && (view.state.doc !== before.doc || !view.state.selection.eq(before.selection))) showCaret(view, true);
    } catch (e) {
      logException(view.state, e);
      if (isLive(view)) getVimController(view)?.startAfresh();
    }
    done();
    hold.inForce = hold.inForce.filter((r) => r !== read);
    if (hold.holder !== read) return;
    hold.holder = null;
    stopWaiting(hold);
    release(view);
  };
  read.answer = (text) => settled(() => {
    if (text !== null) return use(text.replace(/\r\n?/g, '\n'));
    showClipboardNote(view, 'readFailed');
    // The keys behind it were typed for a line with the text in it.
    if (getVimController(view)?.getState().prompt) hold.keys = [];
    return false;
  });
  ask(read);
}

/** On its own, for a function in it keeps all that the others around it use. */
function ask(read: PendingRead): void {
  unanswered.add(read);
  const answered = (text: string | null) => {
    const { answer } = read;
    unanswered.delete(read);
    read.answer = null;
    answer?.(text);
  };
  callPromise(() => navigator.clipboard.readText()).then((text) => answered(String(text)), () => answered(null));
}

function osPaste(t: TypedKey): boolean {
  const char = chordChar(t);
  if (t.key === 'Insert' && t.shiftKey && !t.ctrlKey && !t.altKey && !t.metaKey) return true;
  if (IS_MAC) {
    return char === 'v' && t.metaKey && !t.ctrlKey && !t.altKey;
  }
  return char === 'v' && t.ctrlKey && !t.altKey && !t.metaKey;
}

function typedInsertText(t: TypedKey): string | null {
  if (t.key.length !== 1 || t.key < ' ') return null;
  if (t.metaKey) return null;
  if (altGrChar(t)) return t.key;
  if (!t.ctrlKey && !t.altKey) return t.key;
  return null;
}

function heldPaste(view: EditorView): void {
  const fromPlace = trackPlace(view, view.state.selection.main.from, 1);
  const toPlace = trackPlace(view, view.state.selection.main.to, -1);
  const origSlice = view.state.doc.sliceString(view.state.selection.main.from, view.state.selection.main.to);
  const watch = { moved: false };
  let ws = watchesByView.get(view);
  if (!ws) watchesByView.set(view, (ws = new Set()));
  ws.add(watch);
  readClipboardFor(
    view,
    (text) => {
      if (!text) return true;
      const from = fromPlace.at;
      const to = toPlace.at;
      if (
        watch.moved
        || from === null
        || to === null
        || fromPlace.gone
        || toPlace.gone
        || view.state.doc.sliceString(from, to) !== origSlice
      ) {
        showClipboardNote(view, 'pasteDropped');
        return false;
      }
      pasteText(view, text);
      return true;
    },
    () => {
      ws.delete(watch);
      untrackPlace(view, fromPlace);
      untrackPlace(view, toPlace);
    },
  );
}

/** The browser's paste at the caret of an open prompt, which is one line. */
function pasteAtPrompt(ctrl: VimController, text: string): boolean {
  const { prompt } = ctrl.getState();
  const clean = text.replace(/\n/g, '');
  if (prompt && clean) ctrl.setPromptValue(prompt.value.slice(0, prompt.cursor) + clean + prompt.value.slice(prompt.cursor), prompt.cursor + clean.length);
  return true;
}

function replayTypedKey(view: EditorView, typed: TypedKey): void {
  const ctrl = getVimController(view);
  if (!ctrl) return;
  const { prompt, confirmActive } = ctrl.getState();
  const event = new KeyboardEvent('keydown', { ...typed, bubbles: true, cancelable: true });
  const field = prompt && !confirmActive ? promptFields.get(view) : undefined;
  if (field) {
    if (osPaste(typed)) readClipboardFor(view, (text) => pasteAtPrompt(ctrl, text), () => {});
    else field.dispatchEvent(event);
    return;
  }

  view.contentDOM.dispatchEvent(event);
  if (event.defaultPrevented || !isLive(view)) return;

  if (osPaste(typed)) {
    heldPaste(view);
    return;
  }

  const modeNow = getVimController(view)?.getState().mode;
  if (modeNow !== 'insert') return;

  const text = typedInsertText(typed);
  if (text) {
    view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.type', scrollIntoView: true });
  }
}

function release(view: EditorView): void {
  const hold = holds.get(view);
  // One of them may read the clipboard again, or lock the app, which empties the queue.
  while (hold && !hold.holder && hold.keys.length > 0) {
    if (!isLive(view)) {
      holds.delete(view);
      return;
    }
    const next = hold.keys.shift()!;
    try {
      replayTypedKey(view, next);
    } catch (e) {
      logException(view.state, e);
    }
  }
}

const defaultComposing = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === 229;

/** While the clipboard is read a key waits for the text. False when nothing is read. */
export function holdKey(view: EditorView, event: KeyboardEvent): boolean {
  if (!clipboardHolds(view) || MODIFIER.test(event.key)) return false;
  const { key, code, ctrlKey, altKey, shiftKey, metaKey } = event;
  holds.get(view)!.keys.push({ key, code, ctrlKey, altKey, shiftKey, metaKey });
  event.preventDefault();
  event.stopImmediatePropagation();
  return true;
}

/** Extension holding typed keys while an async `+`/`*` clipboard read is pending. */
export function holdTypedKeys(isComposing: (event: KeyboardEvent) => boolean = defaultComposing): Extension {
  return Prec.highest([
    // An observer, as `heldText` has: the keys held run before it notes the text the input method begins in.
    EditorView.domEventObservers({ compositionstart: (_event, view) => endHold(view) }),
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (!clipboardHolds(view) || MODIFIER.test(event.key)) return false;
        if (isComposing(event) || /^(Dead|Process|Unidentified)$/.test(event.key)) {
          endHold(view);
          return false;
        }
        return holdKey(view, event);
      },
    }),
  ]);
}

// --- Async put (`"+p`, `"*p`, visual `"+p`, `:put +`) & insert `<C-r>+` ---

function pasteContentFor(text: string): RegisterContent {
  const pushed = lastPush?.text === text ? lastPush : null;
  const type: RegisterType = pushed ? pushed.type : text.endsWith('\n') ? 'linewise' : 'charwise';
  const normalized = type === 'linewise' && !text.endsWith('\n') ? `${text}\n` : text;
  const blockWidth = type === 'blockwise' ? pushed?.blockWidth : undefined;
  return blockWidth !== undefined ? { text: normalized, type, blockWidth } : { text: normalized, type };
}

/** Native engine callback for async `"+p`, `"*p`, `"+P`, `"*P`, visual put, and `:put +`/`*`. */
export function handleAsyncPut(req: VimAsyncPutRequest): boolean {
  const { view, regName, visual, goOn } = req;
  setActiveClipboardView(view);
  if (normalActive) {
    showClipboardNote(view, 'inNormal');
    return false;
  }

  const headPlace = trackPlace(view, view.state.selection.main.head, 1);
  const visAnchorPlace = visual ? trackPlace(view, visual.anchor, 1) : null;
  const visHeadPlace = visual ? trackPlace(view, visual.head, 1) : null;
  const visBounds = visual ? getVisualBounds(view, view.state.field(vimStateField)) : null;
  const origVisText = visBounds ? view.state.doc.sliceString(visBounds.from, visBounds.to) : null;
  const visFromPlace = visBounds ? trackPlace(view, visBounds.from, 1) : null;
  const visToPlace = visBounds ? trackPlace(view, visBounds.to, -1) : null;

  const tracked = [headPlace, visAnchorPlace, visHeadPlace, visFromPlace, visToPlace].filter(
    (p): p is TrackedPlace => p !== null,
  );

  let empty = false;
  let typing: TrackedPlace | null = null;
  readClipboardFor(
    view,
    (read) => {
      const snap = getVimController(view)!.getState();
      const modeLost = visual ? snap.mode === 'insert' || snap.mode === 'replace' : snap.mode !== 'normal' && snap.mode !== 'insert';
      const placesGone = tracked.some((p) => p.at === null || p.gone);
      const visChanged =
        visual
        && visFromPlace?.at !== null
        && visToPlace?.at !== null
        && origVisText !== null
        && view.state.doc.sliceString(visFromPlace!.at!, visToPlace!.at!) !== origVisText;

      const targetChanged = visual && (
        snap.visual?.mode !== visual.mode || snap.visual.anchor !== visAnchorPlace?.at
        || snap.visual.head !== visHeadPlace?.at || snap.visual.dollarSticky !== visual.dollarSticky
      );
      if (modeLost || placesGone || visChanged || targetChanged) {
        showClipboardNote(view, 'pasteDropped');
        return false;
      }
      empty = !read;
      sharedRegisters.setClipboard(read ? pasteContentFor(read) : null);
      if (visual) return true;
      // An input method lets the reader type on before the answer: the caret stays with that text.
      const { head } = view.state.selection.main;
      if (snap.mode === 'insert') tracked.push((typing = trackPlace(view, head, 1)));
      if (head !== headPlace.at) view.dispatch({ selection: EditorSelection.cursor(headPlace.at!) });
      return true;
    },
    () => {
      if (typing && typing.at !== null) view.dispatch({ selection: EditorSelection.cursor(typing.at) });
      for (const p of tracked) untrackPlace(view, p);
      // In the reader's language.
      if (empty && isLive(view)) setVimMessage(view, i18n.t('vim:nothingIn', { name: regName }), true);
    },
    goOn,
  );
  return true;
}

/** Native engine callback for `<C-r>+` and `<C-r>*` in insert mode and at a prompt, and for `@+` and `@*`. */
export function handleAsyncRead({ view, goOn }: VimClipboardRequest): boolean {
  setActiveClipboardView(view);
  if (normalActive) {
    showClipboardNote(view, 'inNormal');
    return false;
  }
  const state = () => getVimController(view)!.getState();
  const takes = (text: string): true => {
    sharedRegisters.setClipboard(text ? pasteContentFor(text) : null);
    return true;
  };
  const { mode, prompt } = state();
  if (prompt || (mode !== 'insert' && mode !== 'replace')) {
    readClipboardFor(view, (text) => !prompt === !state().prompt && takes(text), () => {}, goOn);
    return true;
  }
  const place = trackPlace(view, view.state.selection.main.head, -1);
  readClipboardFor(
    view,
    (text) => {
      if (state().mode !== mode) return false;
      if (place.gone || place.at === null) {
        showClipboardNote(view, 'pasteDropped');
        return false;
      }
      const from = place.at;
      const curHead = view.state.selection.main.head;
      if (curHead === from) return takes(text);
      view.dispatch({
        changes: { from, to: from, insert: text },
        selection: EditorSelection.cursor(curHead + (from < curHead ? text.length : 0)),
        userEvent: 'input.paste',
      });
      return false;
    },
    () => untrackPlace(view, place),
    goOn,
  );
  return true;
}

/**
 * Where the browser and the app put text while nothing is selected: at the
 * caret, or behind the line's last character when a click or `$` went past it.
 */
export function pastePlace(view: Pick<EditorView, 'state'>): number {
  const { head } = view.state.selection.main;
  const { mode, desiredCol, options } = view.state.field(vimStateField);
  const { from, to, text } = view.state.doc.lineAt(head);
  const past = mode === 'normal' && desiredCol !== null && desiredCol >= displayColOf(text, text.length, options.tabstop);
  return past && from + charEndAt(text, head - from) === to ? to : head;
}

/**
 * After the browser or the app has set the caret: normal mode has no place
 * behind a line's last character, so it stands on that and keeps the column
 * behind it, where `pastePlace` goes on.
 */
export function caretOnText(view: EditorView): void {
  const { head, empty } = view.state.selection.main;
  const { mode, insertSession, options } = view.state.field(vimStateField);
  const { from, to, text } = view.state.doc.lineAt(head);
  if (mode !== 'normal' || insertSession || !empty || head !== to || from === to) return;
  view.dispatch({
    selection: EditorSelection.cursor(from + lastCharStart(text)),
    effects: vimStateEffect.of({ desiredCol: displayColOf(text, text.length, options.tabstop) }),
  });
}

/**
 * The browser's paste: typed in insert and replace mode, over the selection in
 * visual mode, which it ends, and at the caret in normal mode.
 */
function pasteText(view: EditorView, text: string): void {
  const ctrl = getVimController(view);
  if (!ctrl) return;
  // What is half typed is given up, and after `<C-o>` that alone goes back to typing.
  ctrl.endCommand(true);
  const { mode } = ctrl.getState();
  const { main } = view.state.selection;
  if ((mode === 'insert' || mode === 'replace') && main.empty) {
    // Part of the insertion, for `.` and `u`, and over the old text in replace mode.
    insertRegister(view, { text, type: 'charwise' }, '+', 'pasted');
    return;
  }
  if (mode === 'visual-block') replaceSelection(view, sharedRegisters, { text, type: 'charwise' }, { before: true });
  else {
    let { from, to } = main;
    let insert = text;
    if (mode === 'visual' || mode === 'visual-line') {
      ({ from, to } = getVisualBounds(view, view.state.field(vimStateField)));
      ctrl.exitVisual();
      // The last of the lines keeps its own line break.
      if (mode === 'visual-line' && view.state.doc.sliceString(to - 1, to) !== '\n') insert = text.replace(/\n$/, '');
    } else if (mode === 'normal') from = to = pastePlace(view);
    view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length), userEvent: 'input.paste', scrollIntoView: true });
    caretOnText(view);
  }
  // A selection begun after `<C-o>` goes back to typing.
  ctrl.endCommand(true);
}

/** Files, and a paste without text, are left to the app's own handler. */
export function visualOsPaste(): Extension {
  return EditorView.domEventHandlers({
    paste(event, view) {
      const text = event.clipboardData?.files?.length ? '' : event.clipboardData?.getData('text/plain');
      const ctrl = getVimController(view);
      if (!text || !ctrl) return false;
      event.preventDefault();
      try {
        pasteText(view, text.replace(/\r\n?/g, '\n'));
      } catch (error) {
        // No command of the engine is running that would clean up.
        ctrl.startAfresh();
        throw error;
      }
      return true;
    },
  });
}

/**
 * Browser cut (Shift+Delete, Cmd+X, Edit > Cut) in visual mode runs Vim's
 * built-in visual delete without touching Vim registers or user mappings.
 */
export function cutAsDelete(event: ClipboardEvent, view: EditorView): boolean {
  const ctrl = getVimController(view);
  const data = event.clipboardData;
  if (!ctrl || !data) return false;
  if (clipboardHolds(view)) return true;
  // Before anything can fail: the browser would cut what it has selected itself.
  event.preventDefault();
  const cut = ctrl.executeBuiltInDeleteVisual();
  if (cut) data.setData('text/plain', cut);
  return true;
}

/** Reset clipboard cache, last-push flags, and drop any in-flight reads (on wipe, after `cancelHeldKeys` in each editor). */
export function resetClipboardState(): void {
  lastPush = null;
  for (const read of unanswered) read.answer = null;
  unanswered.clear();
  sharedRegisters.wipeAll();
}
