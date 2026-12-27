import { Extension, type Editor } from '@tiptap/core';
import type { Mark, ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { readDomSelection } from '../editorFocusCaret';
import { isImeComposing } from '../editorIndent';
import { APP_KEYS, matchesKey } from '../shortcutMatch';
import { shouldFocusEditorOnAction } from '../softKeyboard';
import { WORD_CHAR } from '../textMatch';
import { hasOpenOverlay, pushEscapeHandler } from '../useEscapeToClose';

type FormatPainterMode = 'off' | 'once' | 'locked';

interface FormatPainterState {
  readonly mode: FormatPainterMode;
  readonly marks: readonly Mark[];
  readonly armedFrom: number;
  readonly armedTo: number;
}

type FormatPainterMeta =
  | { kind: 'arm'; mode: 'once' | 'locked'; marks: readonly Mark[]; from: number; to: number }
  | { kind: 'disarm' }
  | { kind: 'painted'; from: number; to: number };

const IDLE: FormatPainterState = { mode: 'off', marks: [], armedFrom: -1, armedTo: -1 };

/** Inline formatting marks copied and overwritten by Format painter. `link` is deliberately excluded. */
const PAINTABLE_MARK_NAMES: ReadonlySet<string> = new Set([
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'highlight',
  'textStyle',
  'superscript',
  'subscript',
  'spoiler',
]);

const FORMAT_PAINTER_KEY = new PluginKey<FormatPainterState>('formatPainter');

const CONTROL_SELECTOR = 'button, input, select, textarea, [contenteditable="false"]';
const TOUCH_TAP_MAX_PX = 12;

function filterPaintableMarks(marks: readonly Mark[]): Mark[] {
  const out: Mark[] = [];
  for (const mark of marks) {
    if (!PAINTABLE_MARK_NAMES.has(mark.type.name)) continue;
    if (mark.type.name === 'textStyle') {
      const attrs = mark.attrs as { color?: string | null; fontSize?: string | null; fontFamily?: string | null };
      if (!attrs.color && !attrs.fontSize && !attrs.fontFamily) continue;
    }
    out.push(mark);
  }
  return out;
}

function marksEqual(a: readonly Mark[], b: readonly Mark[]): boolean {
  if (a.length !== b.length) return false;
  for (const mark of a) {
    if (!mark.isInSet(b)) return false;
  }
  return true;
}

/**
 * Capture the inline formatting marks at the current selection or caret,
 * excluding `link` and non-formatting marks.
 */
export function captureFormatMarks(state: EditorState): Mark[] {
  const { selection, storedMarks, doc } = state;
  if (!selection.empty) {
    let found: readonly Mark[] | null = null;
    doc.nodesBetween(selection.from, selection.to, (node, pos) => {
      if (found) return false;
      if (node.isText && pos + node.nodeSize > selection.from && pos < selection.to) {
        found = node.marks;
        return false;
      }
      return true;
    });
    if (found) return filterPaintableMarks(found);
  }
  if (storedMarks) return filterPaintableMarks(storedMarks);
  const { $from } = selection;
  const direct = filterPaintableMarks($from.marks());
  if (direct.length > 0 || !selection.empty) return direct;
  // Caret sitting at the left edge of a formatted word after a space: read the word ahead.
  const before = $from.nodeBefore;
  const after = $from.nodeAfter;
  const prevChar = before?.isText && before.text ? before.text[before.text.length - 1] ?? '' : '';
  const nextChar = after?.isText && after.text ? after.text[0] ?? '' : '';
  if (!WORD_CHAR.test(prevChar) && WORD_CHAR.test(nextChar) && after) {
    return filterPaintableMarks(after.marks);
  }
  return direct;
}

/** Word span touching `$pos` (inside a word or on either boundary), or null outside a word. */
function wordRangeAt($pos: ResolvedPos): { from: number; to: number } | null {
  const block = $pos.parent;
  if (!block.isTextblock || block.type.spec.code) return null;
  const text = block.textBetween(0, block.content.size, undefined, '\uFFFC');
  const at = $pos.parentOffset;
  if (!WORD_CHAR.test(text[at - 1] ?? '') && !WORD_CHAR.test(text[at] ?? '')) return null;
  let start = at;
  while (start > 0 && WORD_CHAR.test(text[start - 1]!)) start--;
  let end = at;
  while (end < text.length && WORD_CHAR.test(text[end]!)) end++;
  if (start >= end) return null;
  const base = $pos.start();
  return { from: base + start, to: base + end };
}

/**
 * Replace paintable marks on text spans inside `[from, to]` in `tr` while
 * preserving non-paintable marks (such as `link`), inline atoms, and code blocks.
 */
function paintRangeInTr(tr: Transaction, from: number, to: number, marks: readonly Mark[]): boolean {
  if (from >= to) return false;
  let changed = false;
  tr.doc.nodesBetween(from, to, (node, pos, parent) => {
    if (node.type.spec.code) return false;
    if (!node.isText || !parent) return true;
    const sliceFrom = Math.max(from, pos);
    const sliceTo = Math.min(to, pos + node.nodeSize);
    if (sliceFrom >= sliceTo) return false;

    const preserved = node.marks.filter((m) => !PAINTABLE_MARK_NAMES.has(m.type.name));
    const currentPaintable = node.marks.filter((m) => PAINTABLE_MARK_NAMES.has(m.type.name));
    const nextPaintable = marks.filter(
      (m) => parent.type.allowsMarkType(m.type) && !preserved.some((keep) => m.type.excludes(keep.type)),
    );
    if (marksEqual(currentPaintable, nextPaintable)) return false;

    for (const mark of currentPaintable) {
      tr.removeMark(sliceFrom, sliceTo, mark.type);
    }
    for (const mark of nextPaintable) {
      tr.addMark(sliceFrom, sliceTo, mark);
    }
    changed = true;
    return false;
  });
  return changed;
}

export function formatPainterMode(state: EditorState): FormatPainterMode {
  return FORMAT_PAINTER_KEY.getState(state)?.mode ?? 'off';
}

export function formatPainterState(state: EditorState): FormatPainterState {
  return FORMAT_PAINTER_KEY.getState(state) ?? IDLE;
}

function dispatchMeta(view: EditorView, meta: FormatPainterMeta): void {
  view.dispatch(view.state.tr.setMeta(FORMAT_PAINTER_KEY, meta).setMeta('addToHistory', false));
}

export function armFormatPainter(editor: Editor, mode: 'once' | 'locked' = 'once'): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const { state, view } = editor;
  const marks = captureFormatMarks(state);
  const { from, to } = state.selection;
  dispatchMeta(view, { kind: 'arm', mode, marks, from, to });
  if (shouldFocusEditorOnAction(view.dom)) view.focus();
  return true;
}

export function disarmFormatPainter(target: Editor | EditorView): boolean {
  const view = 'view' in target ? (target.isDestroyed ? null : target.view) : target;
  if (!view || view.isDestroyed) return false;
  if (formatPainterMode(view.state) === 'off') return false;
  dispatchMeta(view, { kind: 'disarm' });
  return true;
}

function pointHitsCaretLine(view: EditorView, pos: number, point: { x: number; y: number }): boolean {
  try {
    const c = view.coordsAtPos(pos);
    if (c.top === 0 && c.bottom === 0 && c.left === 0 && c.right === 0) return true;
    return point.y >= c.top - 8 && point.y <= c.bottom + 8 && point.x >= c.left - 12 && point.x <= c.right + 12;
  } catch {
    return true;
  }
}

/**
 * Apply the currently armed marks onto the active selection (range, multi-cell
 * selection, caret word, or storedMarks on a bare caret outside a word) in one
 * undoable transaction, then disarm single-shot mode.
 */
export function applyFormatPainter(view: EditorView, clickPoint?: { x: number; y: number }): boolean {
  if (view.isDestroyed || !view.editable) return false;
  const painter = formatPainterState(view.state);
  if (painter.mode === 'off') return false;

  const { state } = view;
  const { selection } = state;
  const { from, to } = selection;

  if (selection instanceof NodeSelection) {
    if (painter.mode === 'once') dispatchMeta(view, { kind: 'disarm' });
    return false;
  }

  const tr = state.tr;
  let mutated = false;

  if (!selection.empty) {
    for (const range of selection.ranges) {
      if (paintRangeInTr(tr, range.$from.pos, range.$to.pos, painter.marks)) mutated = true;
    }
  } else {
    const word = wordRangeAt(selection.$from);
    if (word) {
      // A click in empty space below/beside the last line clamps the caret to the
      // nearest word edge; ignore it instead of painting the last word.
      if (clickPoint && !pointHitsCaretLine(view, from, clickPoint)) {
        if (painter.mode === 'once') dispatchMeta(view, { kind: 'disarm' });
        return false;
      }
      mutated = paintRangeInTr(tr, word.from, word.to, painter.marks);
      // Keep the caret where the reader placed it.
      if (mutated) tr.setSelection(TextSelection.create(tr.doc, from));
    } else if (!selection.$from.parent.type.spec.code) {
      const preserved = selection.$from.marks().filter((m) => !PAINTABLE_MARK_NAMES.has(m.type.name));
      const allowed = painter.marks.filter(
        (m) => selection.$from.parent.type.allowsMarkType(m.type) && !preserved.some((keep) => m.type.excludes(keep.type)),
      );
      tr.setStoredMarks([...preserved, ...allowed]);
      tr.setMeta('addToHistory', false);
      tr.setMeta(FORMAT_PAINTER_KEY, { kind: 'painted', from, to });
      view.dispatch(tr);
      return true;
    }
  }

  tr.setMeta(FORMAT_PAINTER_KEY, { kind: 'painted', from, to });
  if (!mutated) tr.setMeta('addToHistory', false);
  view.dispatch(tr);
  return true;
}

/**
 * Unified entry point for the toolbar button, `+` menu, right-click menu,
 * Ninja, and keyboard shortcut.
 */
export function triggerFormatPainter(
  editor: Editor,
  opts: { lock?: boolean; fromKeyboard?: boolean } = {},
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const painter = formatPainterState(editor.state);
  const { from, to } = editor.state.selection;

  if (opts.lock) {
    // Double-click upgrades a freshly armed single-shot painter to locked mode.
    if (painter.mode === 'once') {
      dispatchMeta(editor.view, { kind: 'arm', mode: 'locked', marks: painter.marks, from: painter.armedFrom, to: painter.armedTo });
      if (shouldFocusEditorOnAction(editor.view.dom)) editor.view.focus();
      return true;
    }
    return false;
  }

  if (painter.mode === 'off') {
    return armFormatPainter(editor, 'once');
  }

  if (opts.fromKeyboard && (from !== painter.armedFrom || to !== painter.armedTo)) {
    return applyFormatPainter(editor.view);
  }

  return disarmFormatPainter(editor);
}

export const FormatPainter = Extension.create({
  name: 'formatPainter',
  // Higher than default (100) so armed link clicks/taps run ahead of LinkModifierOpen.
  priority: 500,

  addProseMirrorPlugins() {
    let pendingTouchTap: { x: number; y: number } | null = null;
    let pointerDown: { id: number; pointerType: string; x: number; y: number } | null = null;
    let stopWindowListeners: (() => void) | null = null;
    let removeEscapeHandler: (() => void) | null = null;
    let blockLinkUntil = 0;

    const clearPending = () => {
      pendingTouchTap = null;
      pointerDown = null;
      stopWindowListeners?.();
      stopWindowListeners = null;
    };

    const schedulePaint = (view: EditorView, clickPoint?: { x: number; y: number }) => {
      blockLinkUntil = performance.now() + 100;
      queueMicrotask(() => {
        if (view.isDestroyed || !view.editable || formatPainterMode(view.state) === 'off') return;
        readDomSelection(view);
        applyFormatPainter(view, clickPoint);
      });
    };

    const syncEscape = (view: EditorView, active: boolean) => {
      if (active && !removeEscapeHandler) {
        removeEscapeHandler = pushEscapeHandler(() => {
          disarmFormatPainter(view);
        }, true);
      } else if (!active && removeEscapeHandler) {
        removeEscapeHandler();
        removeEscapeHandler = null;
      }
    };

    return [
      new Plugin<FormatPainterState>({
        key: FORMAT_PAINTER_KEY,

        state: {
          init: () => IDLE,
          apply(tr, prev) {
            const meta = tr.getMeta(FORMAT_PAINTER_KEY) as FormatPainterMeta | undefined;
            if (meta) {
              if (meta.kind === 'arm') {
                return { mode: meta.mode, marks: meta.marks, armedFrom: meta.from, armedTo: meta.to };
              }
              if (meta.kind === 'disarm') return IDLE;
              if (meta.kind === 'painted') {
                return prev.mode === 'locked'
                  ? { ...prev, armedFrom: meta.from, armedTo: meta.to }
                  : IDLE;
              }
            }
            if (prev.mode === 'off') return prev;
            if (!tr.docChanged) return prev;
            return {
              ...prev,
              armedFrom: tr.mapping.map(prev.armedFrom),
              armedTo: tr.mapping.map(prev.armedTo),
            };
          },
        },

        view(editorView) {
          syncEscape(editorView, formatPainterMode(editorView.state) !== 'off');
          return {
            update(v) {
              const mode = formatPainterMode(v.state);
              if (mode !== 'off' && !v.editable) {
                clearPending();
                syncEscape(v, false);
                dispatchMeta(v, { kind: 'disarm' });
                return;
              }
              if (mode === 'off') clearPending();
              syncEscape(v, mode !== 'off');
            },
            destroy() {
              clearPending();
              blockLinkUntil = 0;
              if (removeEscapeHandler) {
                removeEscapeHandler();
                removeEscapeHandler = null;
              }
            },
          };
        },

        props: {
          attributes(state): Record<string, string> {
            return formatPainterMode(state) !== 'off' ? { class: 'pn-format-painter' } : {};
          },

          handleKeyDown(view, event) {
            if (isImeComposing(view, event)) return false;
            if (event.key === 'Escape' && formatPainterMode(view.state) !== 'off') {
              event.preventDefault();
              disarmFormatPainter(view);
              return true;
            }
            if (!view.editable || hasOpenOverlay()) return false;
            if (matchesKey(event, APP_KEYS.formatPainter, true)) {
              event.preventDefault();
              const painter = formatPainterState(view.state);
              const { from, to } = view.state.selection;
              if (painter.mode === 'off') {
                dispatchMeta(view, { kind: 'arm', mode: 'once', marks: captureFormatMarks(view.state), from, to });
              } else if (from !== painter.armedFrom || to !== painter.armedTo) {
                applyFormatPainter(view);
              } else {
                disarmFormatPainter(view);
              }
              return true;
            }
            return false;
          },

          handleClick(view, _pos, event) {
            if (event.button !== 0) return false;
            if (formatPainterMode(view.state) === 'off' && performance.now() >= blockLinkUntil) return false;
            const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
            if (!anchor || !view.dom.contains(anchor)) return false;
            // Swallow link navigation while painting a link's styling.
            return true;
          },

          handleDOMEvents: {
            pointerdown(view, event) {
              if (!view.editable || formatPainterMode(view.state) === 'off') return false;
              const pe = event as PointerEvent;
              if (pe.button !== 0) return false;
              const target = pe.target instanceof Element ? pe.target : null;
              if (target?.closest(CONTROL_SELECTOR)) return false;

              clearPending();
              blockLinkUntil = 0;
              pointerDown = { id: pe.pointerId, pointerType: pe.pointerType, x: pe.clientX, y: pe.clientY };

              const onPointerUp = (up: PointerEvent) => {
                if (!pointerDown || up.pointerId !== pointerDown.id) return;
                const down = pointerDown;
                if (down.pointerType !== 'touch') return;
                clearPending();
                if (view.isDestroyed || !view.editable || formatPainterMode(view.state) === 'off') return;
                // Ignore touch swipes/scrolls so users can scroll to their target while armed.
                if (Math.hypot(up.clientX - down.x, up.clientY - down.y) > TOUCH_TAP_MAX_PX) return;
                pendingTouchTap = { x: up.clientX, y: up.clientY };
              };

              const onMouseUp = (up: MouseEvent) => {
                if (!pointerDown || pointerDown.pointerType === 'touch' || up.button !== 0) return;
                clearPending();
                if (view.isDestroyed || !view.editable || formatPainterMode(view.state) === 'off') return;
                schedulePaint(view, { x: up.clientX, y: up.clientY });
              };

              const onPointerCancel = (cancel: PointerEvent) => {
                if (!pointerDown || cancel.pointerId !== pointerDown.id) return;
                clearPending();
              };

              window.addEventListener('pointerup', onPointerUp, true);
              window.addEventListener('mouseup', onMouseUp);
              window.addEventListener('pointercancel', onPointerCancel, true);
              stopWindowListeners = () => {
                window.removeEventListener('pointerup', onPointerUp, true);
                window.removeEventListener('mouseup', onMouseUp);
                window.removeEventListener('pointercancel', onPointerCancel, true);
              };
              return false;
            },

            click(view, event) {
              const target = event.target instanceof Element ? event.target : null;
              const anchor = target?.closest('a[href]');
              const armed = formatPainterMode(view.state) !== 'off';
              if (anchor && (armed || performance.now() < blockLinkUntil)) {
                event.preventDefault();
                blockLinkUntil = 0;
              }
              if (!pendingTouchTap) return Boolean(anchor && armed);
              const tap = pendingTouchTap;
              pendingTouchTap = null;
              if (view.isDestroyed || !view.editable || !armed) return false;
              schedulePaint(view, tap);
              return Boolean(anchor);
            },

            blur(view, event) {
              if (formatPainterMode(view.state) === 'off') return false;
              const next = (event as FocusEvent).relatedTarget;
              if (next instanceof Element && next.closest('[data-pn-format-painter-btn], [role="menu"], [data-pn-insert-menu]')) return false;
              disarmFormatPainter(view);
              return false;
            },
          },
        },
      }),
    ];
  },
});
