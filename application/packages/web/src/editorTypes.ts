// The props of the note editor (`Editor.tsx`) and the handle it gives its pane.
// Types only: nothing here reaches the bundle.
import type { SharedMediaHost } from './image/sharedMediaBridge';
import type { ReactNode } from 'react';
import type { AnyExtension } from '@tiptap/core';
import type { Editor as TipTapEditor } from '@tiptap/react';
import type { NoteLocation } from './noteLocation';
import type { HeadingLevel, HeadingSizes, NoteFontOverride } from './noteFont';
import type { SlashRange, SlashTemplateCandidate } from './SlashSuggestion';
import type { SourcePreviewControls } from './sourcePreviewButtons';
import type { SelectionCounts } from './wordCountUtils';

export type EditorProps = {
  /** Initial markdown content. Only read on mount - use a `key` prop to force reload. */
  value: string;
  /** Called with the latest markdown, debounced by 300ms of idle typing. */
  onChange: (markdown: string) => void;
  /** Called with selected text counts while text is selected, or null when cleared. */
  onSelectionChange?: (selection: SelectionCounts | null) => void;
  /** Id of the note being edited - enables the synchronous close-flush
   *  stash (flushStash.ts) so a tab closed mid-debounce loses nothing. */
  noteId?: string;
  editorKey?: string;
  /** The note shown, for the sync's merge guard only, where `noteId` stays
   *  unset (the Markdown view's preview): typing here holds its merge back. */
  mergeGuardId?: string;
  /** Title of the note being edited, used to auto-name pasted clipboard images. */
  noteTitle?: string;
  /** Spell check is off for this note. It only takes the device switch away. */
  noSpellcheck?: boolean;
  /** When true, nothing edits the note: no toolbar, no "Add a line at
   *  the top" zone, no replace. Find and the outline stay, because they only read it. */
  readOnly?: boolean;
  /** True while the editor renders in full-screen reading/presenting mode:
   *  hides corner pills and the read-only notice without disabling folds. */
  hideChrome?: boolean;
  /**
   * A static rendering: the note history preview. Read-only, and without the
   * corner, the bars or their shortcuts. The note editor stays mounted
   * behind that modal, so a second editor claiming Cmd/Ctrl+F would open a
   * second bar.
   */
  preview?: boolean;
  /** The other side of two items side by side: no keys, no commands
   *  (useEditorPanels.ts). */
  idle?: boolean;
  /** Called when the editor gains or loses focus. */
  onFocusChange?: (focused: boolean) => void;
  /**
   * Whether the formatting toolbar is shown. Controlled by NotesView so the
   * Hide/Show toggle can live on the tag row. Defaults to visible.
   */
  toolbarVisible?: boolean;
  /** Whether the user has Pro. Gates the replace bar. */
  isPro?: boolean;
  /** Opens the upgrade modal when a free account asks for the replace bar. */
  onOpenUpgrade?: (trigger: 'replace' | 'alerts' | null) => void;
  /** Hides the encrypted image / attachment / audio group - see Toolbar. */
  hideEncryptedMedia?: boolean;
  sharedMedia?: SharedMediaHost;
  /** Takes the picture and file buttons' files when that group is hidden - see Toolbar. */
  onInsertFiles?: (files: File[]) => void;
  /**
   * Controls for the BODY in the top-right slot beside the collapsed outline
   * pill (find, the rich/markdown switch, invisible characters), built by
   * NoteEditorPane, which owns their state. Hidden while a find or replace
   * bar owns the corner.
   */
  bodyControls?: ReactNode;
  /**
   * One line over the body, on the row of the corner pills (the read-only
   * hint). The pills keep their corner; the line ends where they begin, and
   * the body loses its wrap-beside spacer because the line already clears
   * them.
   */
  notice?: ReactNode;
  /**
   * The Connections pill and panel, drawn between the other pills and the
   * outline. Its open state lives here with the outline's, so the corner
   * shows one panel at a time.
   */
  connections?: (open: boolean, onOpenChange: (open: boolean) => void) => ReactNode;
  /**
   * Where the format bar goes when it sits at the bottom: a row the pane
   * keeps under its scrolling column. Nothing is drawn until it exists.
   */
  toolbarSlot?: HTMLElement | null;
  /** The format bar's "Show markdown"; absent where the note has no Markdown view. */
  onShowMarkdown?: () => void;
  /** The preview button beside "Show markdown" (sourcePreviewButtons.tsx). */
  sourcePreview?: SourcePreviewControls;
  /** Line numbers beside the blocks (BlockLineNumbers.tsx). `true`: count
   *  the note as it saves and mark the caret's block. The split view's
   *  preview passes the text it shows and the Markdown caret's line. */
  lineNumbers?: boolean | { text: string; caretLine: number | null };
  /** The note's own place: Insert > Location opens prefilled with it. */
  place?: NoteLocation;
  /** Sets the note's own place when a GPS track is inserted or dropped on an unplaced note. */
  onSetNotePlace?: (loc: NoteLocation) => Promise<boolean>;
  /** Per-note font override (`note.trackers.font`). */
  noteFont?: NoteFontOverride;
  headingSizes?: HeadingSizes;
  onSetHeadingSize?: (level: HeadingLevel, px: number | null) => void;
  /** Sets or clears this note's per-note font override. Absent on read-only / non-tracked views. */
  onSetNoteFont?: (font: NoteFontOverride | null) => void;
  /** Fires when a geotagged photo is added (GPS read on-device before EXIF strip). */
  onPhotoGps?: (gps: { lat: number; lng: number }) => void;
  /**
   * Called when a file chip in this note is renamed and that note's name
   * lives outside the document too. Only fires for a note holding exactly
   * one file - see the wiring below.
   */
  onRenameFile?: (name: string) => void;
  /**
   * The note is one the Files pillar made. While it holds one file, a picture
   * or a PDF in it renders as a card showing the file rather than as a chip;
   * a note of several files keeps its chips.
   */
  fileNote?: boolean;
  /** Whether a ticked task moves below the open ones (the synced
   *  `sinkCheckedTasks` setting). Defaults to on. */
  sinkCheckedTasks?: boolean;
  /** Whether checked tasks group into a single collapsible `Completed` section
   *  at the bottom of the note (the synced `groupCheckedTasks` setting). Defaults to off. */
  groupCheckedTasks?: boolean;
  /** Whether ticking a task stamps a `:done[...]` completion date chip (the
   *  synced `taskDoneStamp` setting). Defaults to on. */
  taskDoneStamp?: boolean;
  /** Whether a typed pair such as `->` turns into its symbol (the synced
   *  `typedSymbols` setting). Defaults to off. */
  typedSymbols?: boolean;
  /** The empty body's hint, when the item type has its own ("Add an agenda..." on an event). */
  placeholder?: string;
  /** All existing tags with note counts, for the in-editor `#` autocomplete. */
  allTags?: [string, number][];
  /** Called when the user Cmd/Ctrl-clicks (or plain-clicks read-only) an inline `#tag`. */
  onSelectTag?: (tag: string) => void;
  /** Called once with the editor after it is created. The history
   *  comparison adds its decorations through it. */
  onReady?: (editor: TipTapEditor) => void;
  /** Open the Templates picker to insert a template at the caret (or at `range` from `/`). */
  onInsertTemplate?: (range?: SlashRange) => void;
  /** Live templates surfaced for direct fuzzy matching inside `/`. */
  templateCandidates?: readonly SlashTemplateCandidate[];
  /** Called when a user picks a matched template directly inside `/`. */
  onPickSlashTemplate?: (templateId: string, range: SlashRange) => void;
  /** Live encrypted Yjs collaboration binding (Shared Spaces only; lazy-loaded by caller). */
  collab?: {
    extensions: readonly AnyExtension[];
  };
};

/** What a pane can ask of a mounted editor. */
export type EditorHandle = {
  /** Focus the body. False when there is no editor to focus yet. */
  focus: () => boolean;
  /** Open the find-in-note bar, or close it if it is already open. The
   *  corner magnifier and Cmd/Ctrl+F share this one action. */
  toggleFind: () => void;
  /** Open the find-and-replace bar, or close it if it is already open. The
   *  "..." menu row and Option/Alt+Cmd/Ctrl+F share this one action, and the
   *  Pro gate sits behind it (useEditorPanels.ts). */
  toggleReplace: () => void;
  /** Scroll to the attachment chip / image whose pn:file/pn:img URI contains
   *  `uuid` and flash-highlight it (jump-to-file from the Files pillar). */
  scrollToFile: (uuid: string) => void;
  scrollToTask: (target: import('./tasks/extract').SourceTask) => void;
  /** Jump to the attachment chip holding `uuid` and open its rename field.
   *  The Files pillar's Rename row, once the note is open. */
  startRenameFile: (uuid: string) => void;
  /** Scroll the heading a note-link names to the top and flash it, with the
   *  caret at its start. `onMissing` runs when the note holds no such heading. */
  scrollToHeading: (heading: string, onMissing?: () => void) => void;
  /** The same for a shortcut's heading code. A code that matches no heading
   *  leaves the note at its top, without a message. */
  scrollToHeadingCode: (itemId: string, code: string) => void;
  /** Open the find bar on the first of `candidates` the text holds, hits
   *  marked: the list search following into the open note. A
   *  no-op in the history preview, which has no bar, and when the text as
   *  written holds none of them. */
  highlightSearch: (candidates: string[], opts?: { exactTag?: boolean }) => void;
  /** Close the find bar if the search opened it; a bar the reader opened
   *  stays. Runs when the list search is emptied. */
  clearSearchHighlight: () => void;
  /** Raw TipTap editor instance - used by NotesView to wire wiki-link navigation. */
  getEditor: () => TipTapEditor | null;
  /** Put a rewritten body in as one undoable step (replaceBodyUndoably).
   *  False when this editor cannot take it, the history preview included. */
  replaceBody: (md: string) => boolean;
  /** Insert literal plain text at the current selection (used by Template `+ Token`). */
  insertPlainText: (text: string) => boolean;
  /** The note as two Markdown halves for "Split note", cut at `splitIndex`
   *  (noteSplit.ts) from the cursor. Null when the note cannot be divided. */
  splitParts: () => { head: string; tail: string } | null;
  /** Serialize and save any pending debounced edit NOW, synchronously.
   *  The editor-mode toggle calls this before it swaps editors: the
   *  unmount flush runs after the replacement has already rendered, so
   *  without this the last debounce window of typing is not in the body
   *  the replacement mounts with. */
  flushPendingSave: () => void;
};
