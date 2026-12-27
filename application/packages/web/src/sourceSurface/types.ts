/**
 * The Markdown view's text surface (plain textarea or vim editor). Callers talk
 * to this interface, never to the element behind it.
 */
export type SourceRange = { from: number; to: number };
export type SourceFindHit = { from: number; to: number };

export interface SourceSurface {
  readonly kind: 'textarea' | 'vim';
  /** The element that carries `data-pn-source`. */
  readonly root: HTMLElement;
  /** Resolves once the surface can take focus and a selection. */
  readonly ready: Promise<void>;
  getValue(): string;
  /** Outside history; the caret is mapped; vim mode is kept (sync, preview edit). */
  applyExternal(text: string): void;
  getSelection(): SourceRange;
  isRectangular?(): boolean;
  setSelection(from: number, to?: number): void;
  focus(): void;
  blur(): void;
  hasFocus(): boolean;
  /** One undo step. */
  replaceRange(from: number, to: number, insert: string, select?: SourceRange): void;
  /** At the selection, one undo step. */
  insertText(text: string, cursorOffset?: number | null): void;
  /** One step back in the surface's history. The textarea surface uses the
   *  browser's undo stack, which is document wide (the last edit in the
   *  page, whichever field it was in), as the base did; the vim surface
   *  has its own history. */
  undo(): boolean;
  redo(): boolean;
  /** 0-based first and last selected line. */
  onCaretLines(cb: (lines: SourceRange) => void): () => void;
  /** Client coordinates; works for lines that are not drawn. */
  lineRect(line: number): { top: number; bottom: number } | null;
  lineAtY(clientY: number): number;
  setFindHits(hits: SourceFindHit[], current: number): void;
  revealHit(index: number): void;
  /** Vim only: true when Esc must stay with vim (the find bar). */
  escapeBelongsToEditor?(): boolean;
  /** Vim only: exact selected text across visual modes (including multi-line visual block). */
  getSelectedText?(): string;
  destroy(): void;
}
