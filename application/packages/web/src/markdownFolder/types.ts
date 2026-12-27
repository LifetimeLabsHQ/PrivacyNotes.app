/**
 * Shapes the Markdown panes share, in a module of their own so the list and file
 * panes need no import cycle through a component.
 * Never write a file whose stamp changed underneath us.
 */
import type { AdaptedFile } from './adapter';
import type { DirectoryEntry, FileStamp, OpenedDirectoryRef, OpenedFileRef } from './fileAccess';

export interface OpenedMarkdownFile {
  ref: OpenedFileRef;
  /** The picked directory, even when a rescan replaces its row handles. */
  folder?: OpenedDirectoryRef;
  /** The text we last read from or wrote to disk. */
  raw: string;
  /** A disk encoding marker kept outside the editable text. */
  utf8Bom?: boolean;
  /** Fingerprint of the file as we last saw it. Compared before every write. */
  stamp: FileStamp | null;
  desktopId?: string | null;
  adapted: AdaptedFile;
  /**
   * Bumped ONLY when the editor must re-read `raw` from scratch: a different file
   * or an explicit reload from disk. `MarkdownSourceEditor` is uncontrolled and reads
   * `value` once on mount, so its `key` is the only reload channel; a key derived
   * from the stamp would remount after every save and drop the caret.
   */
  reloadToken: number;
}

export interface OpenedMarkdownDir {
  ref: OpenedDirectoryRef;
  entries: DirectoryEntry[];
}

/**
 * What the header reports, and it has to be able to say "not yet". `dirty` exists
 * because every other state moves only when a save COMPLETES: without it the
 * label sticks on "Saved to disk" while disk and screen differ.
 */
export type SaveState =
  | { kind: 'idle' }
  /** Edited, not yet written. The one state the user must be able to see. */
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  /** The file changed underneath us. Blocking: writing now would destroy
   *  whatever the other editor wrote. */
  | { kind: 'stale' }
  | { kind: 'error'; message: string };
