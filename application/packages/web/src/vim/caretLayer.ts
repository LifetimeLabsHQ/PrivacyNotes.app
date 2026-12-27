import type { Extension } from '@codemirror/state';
import { Direction, EditorView, layer, type LayerMarker } from '@codemirror/view';
import { charEndAt, vimStateField } from './engine/index';

/**
 * Native CodeMirror 6 fat-cursor layer (`.cm-vimCursorLayer .cm-fat-cursor`),
 * positioning the block caret at `vim.visual.head` in visual modes and
 * `state.selection.main.head` in normal/replace modes.
 */
class FatCursorMarker implements LayerMarker {
  constructor(
    readonly left: number,
    readonly top: number,
    readonly width: number,
    readonly height: number,
    readonly ch: string,
    readonly partBlock: boolean,
  ) {}

  draw(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'cm-fat-cursor';
    el.style.position = 'absolute';
    el.style.pointerEvents = 'none';
    this.apply(el);
    return el;
  }

  update(dom: HTMLElement, old: LayerMarker): boolean {
    if (!(old instanceof FatCursorMarker)) return false;
    this.apply(dom);
    return true;
  }

  private apply(el: HTMLElement): void {
    el.style.left = `${this.left}px`;
    el.style.top = `${this.top}px`;
    el.style.width = `${this.width}px`;
    el.style.height = `${this.height}px`;
    el.style.lineHeight = `${this.height}px`;
    el.style.color = this.partBlock ? 'transparent' : '';
    el.textContent = this.partBlock ? '' : this.ch;
  }

  eq(other: LayerMarker): boolean {
    return (
      other instanceof FatCursorMarker
      && this.left === other.left
      && this.top === other.top
      && this.width === other.width
      && this.height === other.height
      && this.ch === other.ch
      && this.partBlock === other.partBlock
    );
  }
}

/** Measure the block caret's position (in content coordinates) for `view`. */
export function readVimCaretRect(view: EditorView): {
  left: number;
  top: number;
  width: number;
  height: number;
  ch: string;
  partBlock: boolean;
} | null {
  const vimState = view.state.field(vimStateField, false);
  if (!vimState || vimState.mode === 'insert') return null;
  const doc = view.state.doc;
  const head = vimState.visual ? vimState.visual.head : view.state.selection.main.head;
  const clamped = Math.max(0, Math.min(head, doc.length));
  const line = doc.lineAt(clamped);
  const rel = clamped - line.from;
  const endRel = rel < line.length ? charEndAt(line.text, rel) : rel;
  const ch = rel < line.length ? line.text.slice(rel, endRel) : '\u00a0';
  const partBlock =
    vimState.mode === 'replace'
    || vimState.pending.operator !== null
    || vimState.pending.waitingFor === 'replace-char'
    || vimState.pending.waitingFor === 'visual-replace';

  const coords = view.coordsAtPos(clamped, 1);
  if (!coords) return null;
  const baseRect = view.scrollDOM.getBoundingClientRect();
  const charRect = rel < line.length ? view.coordsForChar?.(clamped) : null;
  const width = charRect && charRect.right > charRect.left
    ? charRect.right - charRect.left
    : Math.max(1, view.defaultCharacterWidth || 8);
  // A character of right-to-left text begins at its right, and that line ends at its left.
  const endsLeft = !charRect && view.textDirectionAt(clamped) === Direction.RTL;
  const left = (charRect ?? coords).left - (endsLeft ? width : 0) - baseRect.left + view.scrollDOM.scrollLeft;
  const top = coords.top - baseRect.top + view.scrollDOM.scrollTop;
  const height = Math.max(1, coords.bottom - coords.top || view.defaultLineHeight || 20);
  return { left, top, width, height, ch, partBlock };
}

export function vimCaretLayer(): Extension {
  return [
    EditorView.editorAttributes.compute([vimStateField], (state) => {
      const vimState = state.field(vimStateField, false);
      return vimState && vimState.mode !== 'insert' ? { class: 'pn-vim-block-caret' } : { class: '' };
    }),
    layer({
      above: true,
      class: 'cm-vimCursorLayer',
      update(u) {
        return (
          u.docChanged
          || u.selectionSet
          || u.viewportChanged
          || u.geometryChanged
          || u.focusChanged
          || u.startState.field(vimStateField, false) !== u.state.field(vimStateField, false)
        );
      },
      markers(view) {
        const rect = readVimCaretRect(view);
        if (!rect) return [];
        return [new FatCursorMarker(rect.left, rect.top, rect.width, rect.height, rect.ch, rect.partBlock)];
      },
    }),
  ];
}
