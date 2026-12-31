import type { UseNoteEditingReturn } from '../../useNoteEditing';
import type { SpaceId } from '../../spaces';
import type { TrackerSetupTab } from '../../TrackerConfig';
import type { SpaceMove } from '../../NoteOptionsMenu';
import type { UpgradeTrigger } from '../../UpgradeModal';
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
import type { AuthState } from '../../auth';
import type { LocalNote } from '../../db';
import type { EditorHandle } from '../../Editor';
import type { MarkdownSourceHandle } from '../../MarkdownSourceEditor';
import type { SlashRange, SlashTemplateCandidate } from '../../SlashSuggestion';
import type { TemplateMeta } from '../../templates/templateMeta';
import type { TagInputHandle } from '../../TagInput';
import type { UserSettings } from '../../userSettings';
import type { NoteColorInfo } from '../../NoteOptionsMenu';
import type { TaskPriority } from '../../taskPrioritySyntax';
import type { BookmarkClip } from '../../BookmarkItem';
import type { CanvasExportFormat, CanvasExportOptions } from '../../canvas/exportCanvas';
import type { DoodleExportFormat, DoodleExportOptions } from '../../doodle/exportDoodle';
import type { NoteJump } from '../AppFooter';
import type { FileUse, LinkIndex, LinkResolverSnapshot } from '../../connectionsIndex';
import type { View } from '../../views';
import type { JournalTrackerData } from '../../trackerTypes';
import type { QuickActionsTier } from '../NoteQuickActions';
import type { useItemHistory } from '../../itemHistory';
import type { JournalDays } from '../../notesViewUtils';
import type { ScheduleEdit } from '../../schedule';
import type { GraphLens } from '../../graph/GraphModal';
import type { FullScreenScale } from '../../fullScreen';

/**
 * The contract of the editor pane: its props, grouped as NotesView builds them.
 */
type Authed = Extract<AuthState, { status: 'authenticated' }>;

/** Where the pane sits: phone or desktop, grid, footer. */
interface NoteEditorLayout {
  gridMode: boolean;
  mobileTabIndex: -1 | undefined;
  mobileEditing: boolean;
  footerVisible: boolean;
  /** The on-screen keyboard is up on a phone. */
  keyboardUp: boolean;
  /** The phone bar floats over the text column while a note is read, and
   *  `away` once it has slid off. */
  barOver?: { away: boolean };
  /** The jump a long note offers (see NoteJump); drawn here on screens with
   *  the desktop footer, in the phone bar elsewhere. */
  noteJump?: NoteJump;
}

/** Zen mode and the formatting toolbar it shows on demand. */
interface NoteEditorZen {
  zenMode: boolean;
  setZenMode: Dispatch<SetStateAction<boolean>>;
  zenToolbar: boolean;
  setZenToolbar: Dispatch<SetStateAction<boolean>>;
}

/** Full-screen reading/presenting mode (free, desktop). */
interface NoteEditorFullScreen {
  active: boolean;
  scale: FullScreenScale;
  onEnter: () => void;
  onExit: () => void;
  onStepScale: (direction: 1 | -1) => void;
  onResetScale: () => void;
}

/** How much of the header row fits, and the previous/next arrows. */
interface NoteEditorHeaderNav {
  newTabButton?: ReactNode;
  onNewTab?: () => void;
  /** How many quick-action groups the header row fits. Measured in NotesView. */
  quickActionsTier: QuickActionsTier;
  /** The header row is phone-narrow: previous/next and share leave it, and
   *  share moves into the "..." menu. Measured in NotesView. */
  headerCompact: boolean;
  /** The header row is wide enough to show the calendar button / date pill;
   *  below this width it stays in the "..." menu. Measured in NotesView. */
  headerShowCalendar: boolean;
  history: ReturnType<typeof useItemHistory>;
}

/** The elements NotesView measures and focuses. */
interface NoteEditorPaneRefs {
  titleInputRef: RefObject<HTMLTextAreaElement | null>;
  tagInputRef: RefObject<TagInputHandle | null>;
  editorRef: RefObject<EditorHandle | null>;
  /** Writes an open drawing's waiting save, so an export reads it. */
  drawingFlushRef: RefObject<(() => void) | null>;
  /** Callback ref for the header row. NotesView measures it to pick which
   *  icon groups fit; a callback cannot go stale across a remount. */
  setHeaderRow: (node: HTMLDivElement | null) => void;
  noteOptionsButtonRef: RefObject<HTMLButtonElement | null>;
  setStickyTagRow: (node: HTMLDivElement | null) => void;
  /** Callback ref for the editor's scroll container, so NotesView can watch
   *  the note grow past it. Same shape as setStickyTagRow above. */
  setNoteScroller: (node: HTMLDivElement | null) => void;
}

/** What an edit to the open item writes (useNoteEditing). */
interface NoteEditorEditing {
  handleTitleChange: (id: string, title: string, expectedTitle?: string) => Promise<void>;
  /** Focus/blur on the title field bracket a rename, so note-links into
   *  this note can follow it. See useNoteEditing.handleTitleBlur. */
  handleTitleFocus: (id: string) => void;
  handleTitleBlur: (id: string) => void;
  /** Resolves false when the save was refused (useNoteEditing.handleBodyChange). */
  handleBodyChange: (...args: Parameters<UseNoteEditingReturn['handleBodyChange']>) => Promise<boolean | void>;
  /** See useNoteEditing.registerEditorBody. */
  registerEditorBody: (editorKey: string, body: string) => void;
  handleTagsChange: (id: string, tags: string[]) => Promise<void>;
  handleTrackersChange: (id: string, trackers: JournalTrackerData) => Promise<void>;
  /** Merges keys into the stored trackers (undefined removes one); refuses a read-only note. */
  handleTrackersPatch: UseNoteEditingReturn['handleTrackersPatch'];
  handleVaultSave: UseNoteEditingReturn['handleVaultSave'];
}

/** The actions of the "..." menu and the header that change the item itself. The
 *  exports, history and the lock predicate stay top-level props: the lock gate
 *  wiring test reads them off the JSX. */
interface NoteEditorMenuActions {
  /** The note menu's color row: the note's own pick and the color it takes
   *  without one. */
  noteColor: NoteColorInfo | null;
  onOpenVimSettings?: () => void;
  /** Opens Settings > Offline AI. */
  onOpenOnDeviceAi: () => void;
  /** Opens the color and icon picker for this item. */
  onPickNoteIcon: (noteId: string) => void;
  handleToggleStar: (id: string, starred: boolean) => Promise<void>;
  handleToggleArchive: (id: string, archived: boolean) => Promise<void>;
  /** Move a journal entry to another day (`YYYY-MM-DD`). */
  setJournalDate: (id: string, day: string) => Promise<void>;
  /** Attach a note or a task list to a day (`YYYY-MM-DD`), or take it away (null). */
  setNoteDate: (id: string, day: string | null) => Promise<void>;
  /** Set or clear whole-item priority (`trackers.priority`). */
  setNotePriority: (id: string, priority: TaskPriority | null) => Promise<void>;
  /** Change an item's creation date (`createdAt`). */
  setCreatedAt: (id: string, createdAt: string) => Promise<void>;
  /** The days that hold a journal entry, for the Entry date calendar. */
  journalDays: JournalDays;
  /** Trash the open note through the shared confirm modal. */
  requestTrash: (ids: string[]) => void;
  handleRestore: (id: string) => Promise<void>;
  handleDuplicate: (id: string) => Promise<void>;
  /** Opens Translate notes on a note; null while Plugins is not released. */
  translateNote: ((n: LocalNote) => void) | null;
  /** "Save as contact" on a Vault identity. */
  saveIdentityAsContact: (n: LocalNote) => void;
  /** "Split note" beside the sync-limit line; null where a note cannot split. */
  splitNote: ((n: LocalNote) => void) | null;
  /** The editor's measure found the open note over the 1 MB sync limit. */
  onOverSyncLimit: (id: string) => void;
  /** True when the note has more than one task and at least one is checked. */
  canUncheckAllTasks: (n: LocalNote) => boolean;
  handleUncheckAllTasks: (n: LocalNote) => Promise<void>;
  canDeleteCheckedTasks: (n: LocalNote) => boolean;
  handleDeleteCheckedTasks: (n: LocalNote) => void;
  canSortTasksByStatus: (n: LocalNote) => boolean;
  handleSortTasksByStatus: (n: LocalNote) => Promise<void>;
  handleSetLocked: (id: string, locked: boolean) => Promise<void>;
  handleSetPinProtected: (id: string, pinProtected: boolean) => Promise<void>;
  onCopyShortcut: (n: LocalNote) => void;
  onCopyNoteLink: ((n: LocalNote) => void) | null;
  /** Move to another space row in the "..." menu, while spaces are on. */
  spaceMove?: SpaceMove;
  /** The Schedule view: the open occurrence, and the edit, which asks on a
   *  repeating event. */
  schedule: {
    occurrence: string | null;
    edit: (id: string, occurrence: string | null, edit: ScheduleEdit) => void;
    /** A calendar menu's "Schedule": opens the Schedule view on this item. */
    ask?: { id: string; n: number } | null;
  };
}

export interface NoteEditorPaneProps {
  selected: LocalNote;
  view: View;
  notes: LocalNote[];
  /** Bumps after each write to the related-notes index (relatedNotes.ts). */
  relatedIndexVersion: number;
  /** The live (not trashed) notes the link index was built from, for the Connections pill. */
  liveLinkNotes: readonly LocalNote[];
  /** Which items link to which (connectionsIndex.ts), built once in NotesView. */
  linkIndex: LinkIndex;
  /** Live gate reader for `liveLinkNotes`, O(1) when unchanged and immediate on PIN expiry. */
  getLinkGatedKey?: (items: readonly LocalNote[], isNoteLocked?: (n: LocalNote) => boolean) => string;
  /** Reads the latest title resolver built alongside `linkIndex`, without double-buffering old maps on fibers. */
  getLinkResolver?: () => LinkResolverSnapshot<LocalNote> | null;
  /** Which notes use each file item, for a file's Connections panel. */
  fileUses: ReadonlyMap<string, FileUse>;
  /** Every saved bookmark URL in the account (buildLinkKeyMap), for the
   *  bookmark body's duplicate guard. Owned by NotesView so the editor and
   *  the quick-add bar can never guard against different sets. */
  bookmarkKeys: Map<string, string>;
  /** Save as note for the open bookmark (useClipper). */
  bookmarkClip: (bookmark: LocalNote) => BookmarkClip;
  auth: Authed;
  /** Opens Settings › Wellness, the one tracker setup. */
  onOpenTrackerSettings: (tab: TrackerSetupTab) => void;
  /** Opens the Graph and Places workspace on a specific lens and focus item. */
  onOpenGraph?: (opts?: { lens?: GraphLens; focusId?: string | null }) => void;

  spellcheck: boolean;
  invisibles: boolean;
  setInvisibles: (next: boolean) => void;
  toolbarVisible: boolean;
  toggleToolbar: () => void;
  selectedEditorMode: 'formatted' | 'markdown';
  setEditorModeOverrides: Dispatch<SetStateAction<Record<string, 'formatted' | 'markdown'>>>;
  /** Push buffered body edits into React state. The mode toggle must call
   *  this before it swaps editors - the replacement mounts from
   *  selected.body, which body edits do not update per keystroke. */
  flushEditingBody: () => void;

  titleFocused: boolean;
  setTitleFocused: Dispatch<SetStateAction<boolean>>;
  setEditorFocused: Dispatch<SetStateAction<boolean>>;
  titleLongPress: {
    start: (el: HTMLElement | null | undefined, touch?: { clientX: number; clientY: number }) => void;
    cancel: () => void;
  };

  /** True once the open note runs past its scroller. Drives the find pill,
   *  and nothing else. */
  bodyOverflows: boolean;

  editorRevision: number;

  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;

  tagCounts: { tags: [string, number][]; untagged: number };
  isNoteLocked: (n: LocalNote) => boolean;
  /** The PIN flag or a protected section, true even inside a PIN note's
   *  unlock window, where `isNoteLocked` is false. Such a note never takes
   *  vim keys. */
  isItemProtected: (n: LocalNote) => boolean;
  /** The protected sections, which `isItemProtected` reads. */
  protectedViews: readonly View[];
  folderChipFor: (note: LocalNote) => ReactNode;
  /** The tag and folder suggestions of Smart connections for a note's tag row. */
  suggestChipsFor: (note: LocalNote) => ReactNode;
  refresh: () => Promise<LocalNote[]>;
  /** Open a note in the pillar that lists it, clearing a filter that hides it. */
  onRevealNote: (note: LocalNote) => void;
  /** A drawing shape's `[[Note]]` link: `navigateToNoteByTitle`. */
  onOpenNoteLink?: (target: string) => void;

  handleSelectTag: (tag: string | null) => Promise<void>;

  handleCloseEditor: () => Promise<void>;
  /** Two items side by side: false on the side that is not focused, which
   *  takes no keys and registers no commands, so they reach the focused side
   *  only. Absent (true) when the pane is alone. */
  focused?: boolean;
  /** Two items side by side: closes this side, the header's X. */
  onCloseSide?: () => void;
  /** The open tabs, for vim's `:q`, which closes a note's tab that is not
   *  pinned. */
  tabs?: { open: ReadonlySet<string>; pinned: ReadonlySet<string>; close: (id: string) => void };
  /** `pane`: the editor pane whose tag row was pressed. */
  handleHistory: (action: 'undo' | 'redo', pane?: HTMLElement | null) => void;
  handleBurnShare: (n: LocalNote) => Promise<void>;

  showShareMenu: boolean;
  setShowShareMenu: Dispatch<SetStateAction<boolean>>;
  exportSingleMarkdown: (n: LocalNote) => Promise<void> | void;
  exportSingleHtml: (n: LocalNote, titleOnly?: boolean) => Promise<void> | void;
  exportSingleImage: (n: LocalNote, format: 'png' | 'jpg', titleOnly?: boolean) => Promise<void> | void;
  exportSingleDocx: (n: LocalNote, titleOnly?: boolean) => Promise<void> | void;
  exportSingleXlsx?: (n: LocalNote) => Promise<void> | void;
  exportSingleCsv?: (n: LocalNote) => Promise<void> | void;
  printNote: (n: LocalNote, titleOnly?: boolean) => Promise<void> | void;
  exportDrawing: (n: LocalNote, format: 'excalidraw' | 'png' | 'svg', options?: { background?: boolean; darkMode?: boolean }) => Promise<void> | void;
  exportCanvas?: (n: LocalNote, format: CanvasExportFormat, options?: CanvasExportOptions) => Promise<void> | void;
  exportDoodle?: (n: LocalNote, format: DoodleExportFormat, options?: DoodleExportOptions) => Promise<void> | void;

  showNoteOptions: boolean;
  setShowNoteOptions: Dispatch<SetStateAction<boolean>>;

  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setDeleteConfirm: Dispatch<SetStateAction<{ id: string; title: string } | null>>;
  /** Ask to take a note's protection off. Owns the biometric shortcut, so the
   *  prompt is raised inside the click that asked for it. */
  onRequestRemoveProtection: (id: string) => void;
  /** The note whose gate is open purely to take its protection off, if any.
   *  Set by the two menus; cleared here when the gate is done with it. */
  removeProtectionFor: string | null;
  setRemoveProtectionFor: Dispatch<SetStateAction<string | null>>;
  /** Open a note's version history. NotesView asks for the PIN first when
   *  the note is gated, so no version is listed past the gate. */
  openHistory: (n: LocalNote) => void;
  setShowUpgrade: Dispatch<SetStateAction<null | { trigger: UpgradeTrigger }>>;
  /** Protect with no PIN yet: open Settings at Set a PIN. */
  onSetPinForProtect: () => void;
  /** The PIN on this note's own gate opened it. */
  onPinUnlocked: (id: string) => void;
  /** Shut this one protected note now. */
  onLockProtected: (id: string) => void;
  setFolderPicker: Dispatch<SetStateAction<
    | { mode: 'note'; noteIds: string[]; currentFolderId: string | null | undefined; space?: SpaceId }
    | { mode: 'folder'; folderId: string }
    | null
  >>;

  layout: NoteEditorLayout;
  zen: NoteEditorZen;
  fullScreen: NoteEditorFullScreen;
  headerNav: NoteEditorHeaderNav;
  paneRefs: NoteEditorPaneRefs;
  editing: NoteEditorEditing;
  noteMenu: NoteEditorMenuActions;
  /** Optional template callbacks & candidates (kept grouped to preserve existing pane props). */
  templates?: {
    candidates: readonly SlashTemplateCandidate[];
    onSaveAsTemplate: (note: LocalNote) => void;
    onOpenInsertPicker: (range?: SlashRange) => void;
    onPickSlashTemplate: (templateId: string, range: SlashRange) => void;
    onChangeMeta: (templateId: string, next: TemplateMeta) => void;
    onToggleDefault: (templateId: string, targetType: TemplateMeta['targetType'], on: boolean) => void;
    onOpenTemplates: () => void;
    onUseTemplate: (template: LocalNote) => void;
    onDuplicateTemplate: (template: LocalNote) => void;
    /** Consume a transient post-creation `{{cursor}}` offset for `noteId`, if any. */
    consumePendingCursor: (noteId: string) => { body: string; offset: number } | null;
    /** Register the active Markdown source handle so template insertion works in source mode. */
    setSourceHandle?: (handle: MarkdownSourceHandle | null) => void;
  };
}
