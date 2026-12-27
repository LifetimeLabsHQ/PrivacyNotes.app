/**
 * The types the shell and the vim chunk share. Types only, so boot code may
 * import this file without pulling in the chunk or CodeMirror.
 */
import type { SourceRange, SourceSurface } from '../sourceSurface/types';

/** What `:w` reports: written, written by the autosave, refused because the
 *  file changed on disk, or failed. */
export type VimWriteResult = 'saved' | 'autosaved' | 'changedOnDisk' | 'failed';

/** What the vim editor asks of the pane around it. */
export type VimHost = {
  /** `:q`, `ZQ`: close this side, this tab or the editor. */
  onQuit(): void;
  /** `:w`, `:wq`, `:x`, `ZZ`: flush the save and report how it went. */
  onWrite(): Promise<VimWriteResult>;
  /** Opens find or replace; false when this side has no search. */
  openFind(replace: boolean): boolean;
  findOpen(): boolean;
  closeFind(): void;
  /** The element that scrolls the note. */
  pane(): HTMLElement | null;
  /** Height in px of the sticky bars over the top of the pane. */
  topInset(): number;
  /** True for a key of the app that vim would read as another: Ctrl+Shift+M as
   *  Enter, Ctrl+Shift+O as `<C-o>`, and Option with a letter as what it types. */
  isAppChord(event: KeyboardEvent): boolean;
  /** The note or file shown, so an editor built again for it starts at the
   *  caret the last one left; none, and nothing is kept. */
  place?(): string | undefined;
  /** `:Formatted`: switch to the Formatted view, as the footer's "Show
   *  formatted" does; false, or none, when this side has no such view. */
  showFormatted?(): boolean;
};

export type VimSurfaceOptions = {
  parent: HTMLElement;
  initialValue: string;
  selection: SourceRange;
  spellcheck: boolean;
  /** The app's line numbers setting; `set number` and `set nonumber` win
   *  over it. Default false. */
  numbered?: boolean;
  /** Every change the reader makes, not an `applyExternal`. */
  onChange: (text: string) => void;
  host: VimHost;
  /** The pane's row under its scrolling column, for the mode bar: given, the
   *  bar is drawn there, so the text scrolls in the column above it and no
   *  line goes under it. Without one, the bar sits at the editor's foot,
   *  sticky to the bottom of the pane. `setBarSlot` moves it later. */
  barSlot?: HTMLElement | null;
  /** Surface registrar from the shell, or false to skip listing on build
   *  (the Markdown view builds hidden beside the textarea and lists it on
   *  take). Passed in so the lazy vim chunk never imports the registry out
   *  of the NotesView chunk. */
  register?: ((surface: SourceSurface) => () => void) | false;
  /** Input-method composing check from the shell, passed in so the lazy vim
   *  chunk never imports `imeComposing.ts` out of the NotesView chunk. */
  isComposing?: (event: KeyboardEvent) => boolean;
  /** Changed-middle helper from the shell, passed in so the lazy vim chunk
   *  never imports `sourceSurface/diffMiddle.ts` out of the NotesView chunk. */
  diffMiddle?: (a: string, b: string) => { from: number; to: number; insert: string } | null;
};
