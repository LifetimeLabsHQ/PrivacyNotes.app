import { isolateHistory } from '@codemirror/commands';
import { Compartment, EditorSelection, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, logException, panels, type DecorationSet } from '@codemirror/view';
import type { SourceFindHit, SourceRange, SourceSurface } from '../sourceSurface/types';
import {
  blockRows,
  getVimController,
  getVisualBounds,
  passing,
  replaceSelection,
  resumeInsertion,
  selectedText,
  vim,
  vimStateEffect,
  vimStateField,
  vimTransactionAnnotation,
  type PromptHistories,
} from './engine/index';
import i18n from './vimLocale';
import {
  cancelHeldKeys,
  caretOnText,
  cutAsDelete,
  handleAsyncRead,
  handleAsyncPut,
  holdTypedKeys,
  pastePlace,
  setActiveClipboardView,
  setNormalRunning,
  sharedRegisters,
  trackPlaces,
  visualOsPaste,
} from './clipboardRegisters';
import { readVimCaretRect, vimCaretLayer } from './caretLayer';
import { controlChars } from './controlChars';
import { ctrlKeys } from './ctrlKeys';
import { escapeGuard, vimTakesEscape } from './escapeGuard';
import { dropHeldText, heldText, noteState, noteText } from './heldText';
import { lineDirections } from './lineDirections';
import { insertOnlyKeymaps } from './keymapGate';
import { vimKeyRouter } from './keyRouter';
import { executeExMap, sharedMappings } from './mappings';
import { headingLines, reflowMarkdownRange } from './markdownComfort';
import { setVimMessage } from './messages';
import { markSwitchedAway, modeBar, setGlobalRecording } from './modeBar';
import { typeOutText } from './optionalKeys';
import { getAllOptions, setAppNumbers, vimOptions } from './options';
import { selectionKind, vimPointer } from './pointer';
import { applyOutsideVim, outside } from './syncTransaction';
import {
  createViewportHooks,
  followCaret,
  keepStill,
  showCaret,
  showMatch,
  mountedVimViews,
  vimHosts,
  vimSends,
  viewportShim,
} from './viewportShim';
import { executeExSet } from './vimrc';
import type { VimSurfaceOptions, VimWriteResult } from './vimTypes';

export { readVimCaretRect };

const setHits = StateEffect.define<{ hits: SourceFindHit[]; current: number }>();
const hitMark = Decoration.mark({ class: 'pn-search-hit' });
const currentHitMark = Decoration.mark({
  class: 'pn-search-hit pn-search-hit-current',
  attributes: { 'data-pn-hit-current': '' },
});

const findHits = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const e of tr.effects) {
      if (!e.is(setHits)) continue;
      const end = tr.state.doc.length;
      return Decoration.set(
        e.value.hits.flatMap((hit, i) => {
          const from = Math.min(hit.from, end);
          const to = Math.min(hit.to, end);
          return to > from ? [(i === e.value.current ? currentHitMark : hitMark).range(from, to)] : [];
        }),
        true,
      );
    }
    return marks.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const NATIVE_EDIT = /^(?:delete(?!CompositionText$|ByComposition$)|history|format|insert(?:LineBreak|Paragraph|Transpose|FromYank)$)/;

function nativeEditGuard() {
  const modeOf = (view: EditorView) => getVimController(view)?.getState().mode ?? 'normal';
  const isInsertLike = (view: EditorView) => {
    const m = modeOf(view);
    return m === 'insert' || m === 'replace';
  };
  const isVisual = (view: EditorView) => {
    const m = modeOf(view);
    return m === 'visual' || m === 'visual-line' || m === 'visual-block';
  };
  const nothingSelected = (view: EditorView) =>
    !isVisual(view) && view.state.selection.ranges.every((r) => r.empty);

  return EditorView.domEventHandlers({
    beforeinput: (event, view) => {
      if (isInsertLike(view)) return false;
      if (event.inputType === 'insertText' && event.data && [...event.data].length === 1 && event.data.length >= 2) {
        const ctrl = getVimController(view);
        if (ctrl && ctrl.handleKey(event.data)) {
          event.preventDefault();
          return true;
        }
      }
      return NATIVE_EDIT.test(event.inputType);
    },
    copy: (event, view) => {
      if (nothingSelected(view)) return true;
      if (isVisual(view) && event.clipboardData) {
        // As `"+y` and a cut: whole lines with their last line break, so that they are put as lines.
        const vimState = view.state.field(vimStateField);
        const text = selectedText(view.state.doc, getVisualBounds(view, vimState), vimState.options.tabstop);
        if (text) {
          event.clipboardData.setData('text/plain', text);
          event.preventDefault();
          return true;
        }
      }
      return false;
    },
    cut: (event, view) => {
      if (nothingSelected(view)) return true;
      if (!isInsertLike(view)) {
        if (!isVisual(view)) return true;
        return cutAsDelete(event, view);
      }
      return false;
    },
  });
}

/**
 * The look of the editor, from the `--pn-*` tokens, so that it follows every
 * theme; the letter under the caret stays readable.
 * The room at the start of a line shows the insert caret in column 1, also in
 * text that runs from right to left.
 */
export const VIM_THEME = {
  '&.cm-editor': { color: 'rgb(var(--pn-text))', backgroundColor: 'transparent', isolation: 'isolate', minHeight: '100%' },
  '&.cm-editor.cm-focused': { outline: 'none' },
  '&.cm-editor .cm-scroller': {
    fontFamily: 'var(--font-mono)', fontSize: 'calc(14px * var(--pn-text-scale))', lineHeight: '1.625',
    flexGrow: 1, alignItems: 'stretch !important', paddingInlineStart: '1px', marginInlineStart: '-1px',
  },
  '&.cm-editor .cm-content': { padding: '0 0 clamp(6rem, 25vh, 14rem)', caretColor: 'rgb(var(--pn-text))' },
  '&.cm-editor .cm-line': { padding: '0' },
  '&.cm-editor .pn-vim-control': { color: 'rgb(var(--pn-accent))' },
  '&.cm-editor .cm-cursor': { borderLeftColor: 'rgb(var(--pn-text))' },
  '&.cm-editor.pn-vim-block-caret .cm-cursorLayer': { display: 'none' },
  '&.cm-editor .cm-vimCursorLayer .cm-fat-cursor': { background: 'rgb(var(--pn-accent))', color: 'rgb(var(--pn-surface-2)) !important', outline: 'none' },
  '&.cm-editor .cm-vimCursorLayer .cm-fat-cursor[style*="transparent"]': {
    background: 'rgb(var(--pn-accent) / 0.15)', boxShadow: 'inset 0 -2px rgb(var(--pn-accent))', color: 'transparent !important',
  },
  '&.cm-editor:not(.cm-focused) .cm-vimCursorLayer .cm-fat-cursor': {
    background: 'none', boxShadow: 'none', outline: '1px solid rgb(var(--pn-accent))', color: 'transparent !important',
  },
  '&.cm-editor > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-editor.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    background: 'rgb(var(--pn-accent) / 0.2)',
  },
  '&.cm-editor .cm-vim-visual, &.cm-editor .cm-vim-visual-line': { backgroundColor: 'rgb(var(--pn-accent) / 0.2)' },
  '&.cm-editor .cm-searchMatch, &.cm-editor .cm-vim-search-match, &.cm-editor .pn-search-hit': { backgroundColor: 'rgb(var(--pn-warning) / 0.25)' },
  '&.cm-editor .pn-search-hit-current': { backgroundColor: 'rgb(var(--pn-warning))', color: 'rgb(var(--pn-surface-2))' },
  '&.cm-editor .cm-vim-incsearch': { backgroundColor: 'rgb(var(--pn-warning))', color: 'rgb(var(--pn-surface-2))' },
  '&.cm-editor .cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'rgb(var(--pn-text-muted) / 0.7)' },
  '&.cm-editor .cm-gutterElement': { paddingBlock: '0', paddingInlineStart: '0', paddingInlineEnd: '12px', fontVariantNumeric: 'tabular-nums' },
  '&.cm-editor .pn-line-active': { color: 'rgb(var(--pn-accent))' },
  '&.cm-editor .cm-panels': { backgroundColor: 'rgb(var(--pn-surface-2))', color: 'inherit' },
  '&.cm-editor .cm-panels-bottom': { borderTop: '1px solid rgb(var(--pn-divider))', paddingTop: '6px' },
  '&.cm-editor .pn-vim-mode-bar': { display: 'flex', alignItems: 'baseline', width: '100%', fontFamily: 'var(--font-mono)', gap: '1em', padding: '0', minHeight: '1lh', color: 'rgb(var(--pn-text-muted))' },
  '&.cm-editor .pn-vim-mode-bar input': { color: 'rgb(var(--pn-text))', font: 'inherit' },
  '&.cm-editor .pn-vim-mode-bar .cm-vim-message': {
    color: 'inherit !important',
    whiteSpace: 'pre-wrap !important',
    overflowWrap: 'anywhere',
    display: 'block',
    maxHeight: '40vh',
    overflowY: 'auto',
  },
  '&.cm-editor .pn-vim-mode-bar .pn-vim-info': { color: 'rgb(var(--pn-text-muted))', minWidth: '0' },
  '&.cm-editor .pn-vim-mode-bar .pn-vim-error': { color: 'rgb(var(--pn-danger))', minWidth: '0' },
};

const BAR_HOLDER = 'pn-vim-bar-slot';

const BAR_IN_ROW: Record<string, unknown> = {
  ...Object.fromEntries(
    Object.entries(VIM_THEME)
      .filter(([selector]) => /^&\.cm-editor \.(?:cm-panels|pn-vim-mode-bar)\b/.test(selector))
      .map(([selector, style]) => [selector.replace(/^&\.cm-editor/, `&.${BAR_HOLDER}`), style]),
  ),
  [`&.${BAR_HOLDER}`]: { isolation: 'isolate', flex: '1 1 0%', minWidth: '0' },
};

const vimTheme = EditorView.theme({ ...VIM_THEME, ...BAR_IN_ROW });

function caretLines(view: EditorView): SourceRange {
  const span = visualSpan(view);
  const { from, to } = span ?? view.state.selection.main;
  const doc = view.state.doc;
  const first = doc.lineAt(Math.min(from, doc.length)).number - 1;
  const endPos = to > from ? Math.min(Math.max(from, to - (span ? 1 : 0)), doc.length) : from;
  return { from: first, to: to === from ? first : doc.lineAt(endPos).number - 1 };
}

function visualSpan(view: Pick<EditorView, 'state'>): SourceRange | null {
  const vimState = view.state.field(vimStateField, false);
  if (!vimState?.visual) return null;
  const bounds = getVisualBounds(view, vimState);
  if (bounds.mode !== 'visual-block') return { from: bounds.from, to: bounds.to };
  const last = blockRows(view.state.doc, bounds, vimState.options.tabstop).at(-1)!;
  return { from: bounds.from, to: Math.max(bounds.from, last.line.from + last.to) };
}

function visualText(view: Pick<EditorView, 'state'>): string {
  const vimState = view.state.field(vimStateField, false);
  const { doc, selection } = view.state;
  if (!vimState?.visual) {
    const { from, to } = selection.main;
    return from < to ? doc.sliceString(from, to) : '';
  }
  const bounds = getVisualBounds(view, vimState);
  if (vimState.mode === 'visual-block') {
    return blockRows(doc, bounds, vimState.options.tabstop).map((row) => row.line.text.slice(row.from, row.to)).join('\n');
  }
  return bounds.from < bounds.to ? doc.sliceString(bounds.from, bounds.to) : '';
}

/** Per-place remembered caret offsets across idle-Esc close/reopen. */
const carets = new Map<string, { length: number; head: number }>();
let caretWipeGen = 0;
export function forgetCarets(): void {
  caretWipeGen++;
  carets.clear();
}

/** Prompt histories shared across mounted Vim views (cleared on wipeAll). */
const sharedHistories: PromptHistories = { ex: [], search: [], expr: [] };
export function clearSharedHistories(): void {
  sharedHistories.ex.length = 0;
  sharedHistories.search.length = 0;
  sharedHistories.expr.length = 0;
}

/** As the note holds it, so that places in it are places in the note. */
const unixLines = (text: string): string => text.replace(/\r\n?/g, '\n');

/** Guard against double-quit while an async `:wq` / `:x` / `ZZ` write is in flight. */
const quitting = new WeakSet<EditorView>();

export function createVimSurface(o: VimSurfaceOptions): SourceSurface & {
  view: EditorView;
  setNumbered(on: boolean): void;
  setBarSlot(slot: HTMLElement | null): void;
} {
  const place = o.host.place?.();
  const last = place === undefined ? undefined : carets.get(place);
  let kept = !o.selection.from && !o.selection.to && last?.length === o.initialValue.length ? last.head : null;
  const listeners = new Set<(lines: SourceRange) => void>();
  let hits: SourceFindHit[] = [];
  let lastSelText = '';
  let alive = true;
  let surfaceWipeGen = caretWipeGen;

  let depth = 0;
  let waiting = false;
  const send = () => {
    if (!waiting || !alive) return;
    waiting = false;
    o.onChange(noteText(view));
  };

  const isInsert = (v: EditorView) => {
    const m = getVimController(v)?.getState().mode;
    return m === 'insert' || m === 'replace';
  };

  const writeThen = (quit: boolean) => {
    send();
    if (quit) {
      if (quitting.has(view)) return;
      quitting.add(view);
    }
    Promise.resolve(o.host.onWrite()).then(
      (result: VimWriteResult) => {
        if (quit) quitting.delete(view);
        if (result === 'saved' || result === 'autosaved') {
          if (quit) {
            o.host.onQuit();
          } else if (alive) {
            setVimMessage(view, i18n.t(`vim:write.${result}`), false);
          }
        } else if (alive) {
          setVimMessage(view, i18n.t(`vim:write.${result}`), true);
        }
      },
      () => {
        if (quit) quitting.delete(view);
        if (alive) setVimMessage(view, i18n.t('vim:write.failed'), true);
      },
    );
  };

  let composition: { from: number; to: number; original: string; textStart: number; keysStart: number } | null = null;
  const barPlace = new Compartment();
  let holder: HTMLElement | null = null;
  const holderIn = (slot: HTMLElement | null | undefined): HTMLElement | null => {
    if (!slot) return null;
    const el = document.createElement('div');
    el.className = BAR_HOLDER;
    el.setAttribute('data-pn-vim-bar', '');
    slot.append(el);
    return el;
  };
  const barAt = (el: HTMLElement | null): Extension => [el ? panels({ bottomContainer: el }) : [], modeBar()];
  holder = holderIn(o.barSlot);

  const view = new EditorView({
    parent: o.parent,
    state: EditorState.create({
      doc: o.initialValue,
      selection: EditorSelection.cursor(kept ?? Math.min(o.selection.from, o.initialValue.length)),
      extensions: [
        escapeGuard(o.isComposing),
        ctrlKeys(o.host),
        holdTypedKeys(o.isComposing),
        trackPlaces(),
        visualOsPaste(),
        vim({
          registers: sharedRegisters,
          mappings: sharedMappings,
          histories: sharedHistories,
          options: getAllOptions(),
          // `:Formatted`, the footer's "Show formatted"; an error where there
          // is none. Read as a vim user command with no -range, -bang or
          // arguments. The text goes out first, edits of the running command
          // included, so the Formatted view starts from it. Either way the
          // rest of the mapping or macro is dropped: after an error as vim
          // does, after the switch because this editor is going away.
          exCommands: {
            Formatted: ({ bang, hasRange, args }) => {
              const wrong = hasRange ? i18n.t('vim:err.noRange')
                : bang ? i18n.t('vim:err.noBang')
                : args ? i18n.t('vim:err.trailing', { input: args })
                : null;
              if (wrong) return { stop: true, error: wrong };
              send();
              if (!o.host.showFormatted?.()) return { stop: true, error: i18n.t('vim:noFormatted') };
              markSwitchedAway(view);
              return { stop: true };
            },
          },
          callbacks: {
            onWrite: () => writeThen(false),
            onQuit: () => writeThen(true),
            onWriteQuit: () => writeThen(true),
            onMacroStart: (v, reg) => setGlobalRecording(v, reg),
            onMacroStop: () => setGlobalRecording(null, null),
            onAsyncPut: handleAsyncPut,
            onAsyncRead: handleAsyncRead,
            headingLines,
            onFormatRange: reflowMarkdownRange,
            viewport: createViewportHooks(),
            onExSet: executeExSet,
            onExMap: executeExMap,
            onNormalRunning: setNormalRunning,
            onOperationStart: () => {
              // A mapping whose time is up runs also while an input method writes.
              dropHeldText(view);
              setActiveClipboardView(view);
              depth++;
            },
            onOperationEnd: (done) => {
              if (depth === 0 || --depth > 0) return;
              try {
                if (alive && !showMatch(view)) showCaret(view, done);
              } finally {
                // Whatever goes wrong with the scrolling, the text is there and is to be saved.
                send();
              }
            },
          },
        }),
        vimKeyRouter(o.isComposing),
        vimCaretLayer(),
        vimPointer(),
        controlChars(),
        heldText(),
        barPlace.of(barAt(holder)),
        vimTheme,
        vimOptions(!!o.numbered),
        viewportShim(),
        followCaret(() => depth > 0),
        nativeEditGuard(),
        insertOnlyKeymaps(isInsert),
        drawSelection(),
        EditorState.allowMultipleSelections.of(true),
        EditorView.lineWrapping,
        lineDirections,
        EditorView.contentAttributes.of({ spellcheck: String(o.spellcheck) }),
        EditorView.editorAttributes.of({ 'data-pn-source': '' }),
        findHits,
        EditorView.updateListener.of((u) => {
          if (!alive || u.transactions.some((tr) => tr.annotation(passing))) return;

          const stored = u.state.field(vimStateField, false)?.insertSession;
          if (!stored) composition = null;
          if (u.docChanged && stored && !stored.oneShotNormal) {
            const session = resumeInsertion(stored, u.startState.doc, u.startState.selection.main.from);
            let insertedText = session.insertedText;
            const insertedKeys = [...session.insertedKeys];
            let recorded = false;
            for (const tr of u.transactions) {
              if (!tr.docChanged) continue;
              if (tr.annotation(outside) && composition) {
                // A sync edit immediately beside the composition only shifts it.
                const { from, to } = composition;
                let overlap = false;
                tr.changes.iterChangedRanges((start, end) => {
                  if (start < to && end > from) overlap = true;
                });
                if (overlap) {
                  insertedText = insertedText.slice(0, composition.textStart);
                  insertedKeys.length = composition.keysStart;
                  recorded = true;
                  composition = null;
                } else {
                  composition.from = tr.changes.mapPos(from, 1);
                  composition.to = from === to ? composition.from : tr.changes.mapPos(to, -1);
                }
                continue;
              }
              if (!tr.isUserEvent('input.type.compose') || tr.isUserEvent('input.type.compose.start')) composition = null;
              if (tr.annotation(outside) || tr.annotation(vimTransactionAnnotation) || !tr.isUserEvent('input.type')) continue;
              tr.changes.iterChanges((from, to, start, end, inserted) => {
                // An input method revises its own text. Repeat only the final revision.
                let added = inserted.toString();
                if (tr.isUserEvent('input.type.compose')) {
                  if (composition && from >= composition.from && to <= composition.to) {
                    composition.to += end - start - (to - from);
                    insertedText = insertedText.slice(0, composition.textStart);
                    insertedKeys.length = composition.keysStart;
                    added = tr.newDoc.sliceString(composition.from, composition.to);
                  } else {
                    const original = tr.startState.doc.sliceString(from, to);
                    composition = { from: start, to: end, original, textStart: insertedText.length, keysStart: insertedKeys.length };
                  }
                  if (added === composition.original) added = '';
                }
                insertedText += added;
                for (const ch of added) insertedKeys.push(ch);
                recorded = true;
              });
            }
            if (recorded) {
              u.view.dispatch({
                annotations: [vimTransactionAnnotation.of('ime-sync')],
                effects: vimStateEffect.of({
                  insertSession: { ...session, pendingUndoBreak: false, edited: true, autoIndentUntouched: false, insertedText, insertedKeys },
                }),
              });
            }
          }

          // Mirror external / pointer selection range changes into Vim visual mode (never during Vim operations).
          if (u.selectionSet && !u.docChanged && depth === 0) {
            const isInternal = u.transactions.some(
              (tr) => tr.annotation(outside) || tr.annotation(vimTransactionAnnotation) !== undefined,
            );
            const hasVimEffect = u.transactions.some((tr) => tr.effects.some((e) => e.is(vimStateEffect)));
            if (!isInternal && !hasVimEffect) {
              const ctrl = getVimController(u.view);
              const main = u.state.selection.main;
              if (ctrl) {
                const snap = ctrl.getState();
                const visual = snap.mode === 'visual' || snap.mode === 'visual-line' || snap.mode === 'visual-block';
                if (!main.empty && (visual || snap.mode === 'normal')) {
                  ctrl.enterVisualSelection(main.anchor, main.head, selectionKind(u.view));
                } else if (visual) {
                  if (snap.visual?.head !== main.head) {
                    ctrl.exitVisual();
                    u.view.dispatch({ selection: main });
                  }
                } else if (snap.mode === 'insert' || snap.mode === 'replace') {
                  ctrl.caretMovedInInsert(u.startState.selection.main.head);
                } else caretOnText(u.view);
              }
            }
          }

          if (u.transactions.some((tr) => tr.docChanged && !tr.annotation(outside))) {
            waiting = true;
            if (depth === 0) send();
          }

          if ((u.selectionSet || u.docChanged || u.startState.field(vimStateField, false)?.visual !== u.state.field(vimStateField, false)?.visual) && listeners.size > 0) {
            const lines = caretLines(u.view);
            listeners.forEach((cb) => cb(lines));
          }

          if (u.selectionSet || u.docChanged) {
            surfaceWipeGen = caretWipeGen;
          }
          if (u.selectionSet || u.docChanged || u.startState.field(vimStateField, false)?.visual !== u.state.field(vimStateField, false)?.visual) {
            const nextSel = visualText(u.view);
            if (nextSel !== lastSelText) {
              lastSelText = nextSel;
              u.view.dom.dispatchEvent(new Event('select'));
            }
          }
        }),
      ],
    }),
  });

  vimHosts.set(view, o.host);
  vimSends.set(view, send);
  mountedVimViews.add(view);
  setActiveClipboardView(view);
  caretOnText(view);
  if (kept !== null) kept = view.state.selection.main.head;

  const clamp = (at: number) => Math.max(0, Math.min(at, view.state.doc.length));
  const undoOrRedo = (kind: 'u' | 'redo'): boolean => {
    if (!alive) return false;
    dropHeldText(view);
    return !!getVimController(view)?.undoOrRedo(kind);
  };

  let unregister: (() => void) | null = null;
  const surface: ReturnType<typeof createVimSurface> = {
    kind: 'vim',
    view,
    setNumbered(on) {
      if (alive) setAppNumbers(view, on);
    },
    setBarSlot(slot) {
      if (!alive || slot === (holder?.parentElement ?? null)) return;
      const old = holder;
      holder = holderIn(slot);
      view.dispatch({ effects: barPlace.reconfigure(barAt(holder)) });
      old?.remove();
    },
    root: view.dom,
    ready: Promise.resolve(),
    getValue() {
      send();
      return alive ? noteText(view) : '';
    },
    applyExternal(text) {
      send();
      if (alive) dropHeldText(view);
      if (alive) keepStill(view, () => applyOutsideVim(view, text, o.diffMiddle));
    },
    getSelection() {
      if (!alive) return { from: 0, to: 0 };
      const note = { state: noteState(view) };
      const { from, to, empty } = note.state.selection.main;
      return visualSpan(note) ?? (empty ? { from: pastePlace(note), to: pastePlace(note) } : { from, to });
    },
    isRectangular: () => alive && view.state.field(vimStateField).visual?.mode === 'visual-block',
    getSelectedText: () => (alive ? visualText({ state: noteState(view) }) : ''),
    setSelection(from, to = from) {
      const at = kept;
      kept = null;
      if (!alive) return;
      dropHeldText(view);
      if (at !== null && !from && !to && view.state.selection.main.head === at) {
        view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'center' }) });
        return;
      }
      const cFrom = clamp(from);
      const cTo = clamp(to);
      const ctrl = getVimController(view);
      // As a click does: the next key is no part of a command begun elsewhere.
      if (ctrl && !ctrl.getState().prompt) ctrl.endCommand(true);
      if (cFrom !== cTo && ctrl) {
        ctrl.enterVisualSelection(cFrom, cTo);
      } else {
        if (ctrl && ctrl.getState().visual) ctrl.exitVisual();
        view.dispatch({ selection: { anchor: cFrom, head: cTo } });
      }
    },
    focus: () => {
      if (alive) view.focus();
    },
    blur: () => {
      if (alive) view.contentDOM.blur();
    },
    hasFocus: () => {
      const ae = view.root.activeElement;
      return alive && (view.hasFocus || (!!ae && (view.dom.contains(ae) || !!holder?.contains(ae))));
    },
    replaceRange(from, to, inserted, select) {
      if (!alive) return;
      dropHeldText(view);
      const insert = unixLines(inserted);
      const ctrl = getVimController(view);
      const vimBefore = view.state.field(vimStateField, false);
      const wasVisual = vimBefore?.visual ?? null;
      if (wasVisual && ctrl) ctrl.exitVisual();

      const start = clamp(from);
      const end = start + insert.length;
      const anchor = select?.from ?? end;
      view.dispatch({
        changes: { from: start, to: clamp(to), insert },
        selection: { anchor, head: wasVisual ? anchor : select?.to ?? end },
        annotations: isolateHistory.of('full'),
        userEvent: 'input',
        scrollIntoView: true,
      });
      caretOnText(view);

      if (wasVisual) {
        const trimmedStart = insert.replace(/^\n+/, '');
        const gvFrom = start + insert.length - trimmedStart.length;
        const gvEnd = gvFrom + trimmedStart.replace(/\n+$/, '').length - 1;
        const doc = view.state.doc;
        if (gvEnd < gvFrom) {
          view.dispatch({ effects: [vimStateEffect.of({ lastVisual: null })] });
        } else {
          const reversed = wasVisual.head < wasVisual.anchor;
          const aOff = reversed ? gvEnd : gvFrom;
          const hOff = reversed ? gvFrom : gvEnd;
          const aLine = doc.lineAt(Math.min(aOff, doc.length));
          const hLine = doc.lineAt(Math.min(hOff, doc.length));
          view.dispatch({
            effects: [
              vimStateEffect.of({
                lastVisual: {
                  mode: wasVisual.mode,
                  startLine: aLine.number,
                  startCol: aOff - aLine.from,
                  endLine: hLine.number,
                  endCol: hOff - hLine.from,
                  dollarSticky: false,
                  desiredCol: view.state.field(vimStateField).lastVisual?.desiredCol,
                },
              }),
            ],
          });
        }
      }
    },
    insertText(given, offset) {
      if (!alive) return;
      dropHeldText(view);
      view.focus();
      const inserted = unixLines(given);
      const cursorOffset = offset && unixLines(given.slice(0, offset)).length;
      const vim = view.state.field(vimStateField);
      if (vim.visual?.mode === 'visual-block') {
        replaceSelection(view, sharedRegisters, { text: inserted, type: 'charwise' }, { before: true });
        return;
      }
      const { from, to } = surface.getSelection();
      const at = cursorOffset !== null && cursorOffset !== undefined
        ? Math.min(view.state.doc.length - (to - from) + inserted.length, from + cursorOffset)
        : from + inserted.length;
      surface.replaceRange(from, to, inserted, { from: at, to: at });
    },
    undo: () => undoOrRedo('u'),
    redo: () => undoOrRedo('redo'),
    onCaretLines(cb) {
      if (!alive) return () => {};
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    lineRect(line) {
      if (!alive || line < 0 || line >= view.state.doc.lines) return null;
      const block = view.lineBlockAt(view.state.doc.line(line + 1).from);
      return { top: view.documentTop + block.top, bottom: view.documentTop + block.bottom };
    },
    lineAtY(clientY) {
      if (!alive) return 0;
      const block = view.lineBlockAtHeight(clientY - view.documentTop);
      return view.state.doc.lineAt(block.from).number - 1;
    },
    setFindHits(next, current) {
      if (!alive || (hits.length === 0 && next.length === 0)) return;
      hits = next;
      view.dispatch({ effects: setHits.of({ hits: next, current }) });
    },
    revealHit(index) {
      const hit = hits[index];
      if (!alive || !hit) return;
      view.dispatch({
        effects: EditorView.scrollIntoView(EditorSelection.range(clamp(hit.from), clamp(hit.to)), { y: 'center' }),
      });
    },
    escapeBelongsToEditor: () => alive && vimTakesEscape(view),
    destroy() {
      if (!alive) return;
      dropHeldText(view);
      try {
        typeOutText(view);
      } catch (e) {
        logException(view.state, e);
      }
      send();
      if (place !== undefined && surfaceWipeGen === caretWipeGen) {
        carets.set(place, { length: view.state.doc.length, head: view.state.selection.main.head });
      }
      alive = false;
      mountedVimViews.delete(view);
      cancelHeldKeys(view);
      getVimController(view)?.cancelPendingMapping();
      unregister?.();
      unregister = null;
      listeners.clear();
      hits = [];
      lastSelText = '';
      view.destroy();
      holder?.remove();
      holder = null;
    },
  };

  if (typeof o.register === 'function') unregister = o.register(surface);
  if (o.selection.to !== o.selection.from) surface.setSelection(o.selection.from, o.selection.to);
  return surface;
}
