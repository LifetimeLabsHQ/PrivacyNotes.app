import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import type { FileItem } from '../FilesList';
import type { DirectoryEntry } from '../markdownFolder/fileAccess';
import type { ContextMenuItem } from '../ContextMenu';
import type { HelpSearchHit } from '../helpSearch';
import type { engineWords, QuickAdd, QuickAddPartKind, QuickAddType, readWords } from '../quickAdd';
import type { previewQuickTaskWithCtx, TaskReading } from '../quickTaskLine';
import type { Mark as SearchMark } from '../search/Highlights';
import type { BodySnippet } from '../searchSnippets';
import type { LoremSpec } from '../loremIpsum';
import type { PaletteEntry } from '../commandPalette';
import type { SectionId, SettingEntry } from '../settingsSearch/registry';
import type { runSettingsSearch } from '../settingsSearch/SettingsSearchResults';
import type { CustomThemes } from '../customThemes';
import type { Icon } from '../icons';
import type { SpaceId, SpaceView } from '../spaces';
import type { GalleryTemplate } from '../templates/templateGallery';
import { CALCULATE_PREFIX, CREATE_PREFIX, FOLDER_PREFIX, HELP_PREFIX, TAG_PREFIX } from '../switcherQuery';
import { NEW_GLYPHS, ArrowElbowDownRight, ArrowsHorizontal, BellSimple, Briefcase, CalendarBlank, Clock, Flag, Hash, ListChecks, PencilSimple, Repeat } from '../icons';

export type CommonT = TFunction<'common'>;
export type ShellT = TFunction<'shell'>;

/** How many items the list shows at most. */
export const LIMIT = 30;
/** How many settings show under the items at most. */
export const SETTINGS_LIMIT = 10;
/** How many commands show under the items when the query has no ">". */
export const COMMANDS_LIMIT = 3;
/** How many tags, and how many folders, show under the items with no prefix. */
export const FILTERS_LIMIT = 3;
/** How many items found by their text, and not their title, show at most. */
export const TEXT_LIMIT = 5;
/** How many of the search's hits are read for a visible match at most. */
export const TEXT_SCAN = 60;
/** A shorter query finds too much in the text to be worth a group. */
export const TEXT_MIN = 3;
/** Between the lines a ">>" row lists. */
export const LINES_JOIN = ' · ';
/** How many items a ">>" offers to add to. */
export const APPEND_LIMIT = 5;
/** How many Help articles show in Help mode ("?" or "help ") at most. */
export const HELP_LIMIT = 15;
/** The types whose body is Markdown: a snippet of any other would read as data. */
export const SNIPPET_TYPES: ReadonlySet<LocalNote['type']> = new Set(['note', 'task', 'journal', 'event']);
/** The command list's entries that type a prefix instead of running. The
 *  quick add's own command types "+" there, as its other doors do. */
export const PREFIX_ENTRY = { tags: 'jump:tags', folders: 'jump:folders', help: 'jump:help', newTag: 'new:tag', newFolder: 'new:folder', quickAdd: 'cmd:quickAdd', lorem: 'feature:lorem', calculator: 'feature:calculator' } as const;
export const PREFIX_OF: Record<string, { prefix: string; creating: boolean }> = {
  [PREFIX_ENTRY.tags]: { prefix: TAG_PREFIX, creating: false },
  [PREFIX_ENTRY.folders]: { prefix: FOLDER_PREFIX, creating: false },
  [PREFIX_ENTRY.help]: { prefix: HELP_PREFIX, creating: false },
  [PREFIX_ENTRY.newTag]: { prefix: TAG_PREFIX, creating: true },
  [PREFIX_ENTRY.newFolder]: { prefix: FOLDER_PREFIX, creating: true },
  [PREFIX_ENTRY.quickAdd]: { prefix: CREATE_PREFIX, creating: false },
  [PREFIX_ENTRY.calculator]: { prefix: CALCULATE_PREFIX, creating: false },
  [PREFIX_ENTRY.lorem]: { prefix: 'lorem ', creating: false },
};

/** A theme row shows once the query is this long: an empty ">" stays short;
 *  without ">" it takes one more letter, so a short title query stays on items. */
export const THEMES_MIN = 2;
export const THEMES_MIN_JUMP = 3;
/** How many theme rows a name shows without ">"; the word alone shows them all. */
export const THEMES_LIMIT = 6;
/** "them" is enough to ask for the themes; "the" is not. */
export const THEME_WORD_MIN = 4;
/** A command or a setting that is the query comes first from this length on. */
export const TOP_MIN = 3;

type Mark = SearchMark | null | undefined;

/**
 * The New menu's kinds the quick add's parser does not read, in that menu's
 * order. Each makes one item from the text as typed: a name, a web address,
 * or nothing. The view hands over the call for each; one it leaves out is
 * not offered.
 */
export const MAKERS = [
  // The Ninja box only: its note mode, with the text as the title line.
  { id: 'writeNote', glyph: PencilSimple, tone: 'note', takes: 'name' },
  { id: 'kanban', glyph: NEW_GLYPHS.kanban, tone: 'task', takes: 'name' },
  { id: 'matrix', glyph: NEW_GLYPHS.matrix, tone: 'task', takes: 'name' },
  { id: 'mindmap', glyph: NEW_GLYPHS.mindmap, tone: 'canvas', takes: 'name' },
  { id: 'board', glyph: NEW_GLYPHS.board, tone: 'canvas', takes: 'name' },
  { id: 'drawing', glyph: NEW_GLYPHS.drawing, tone: 'drawing', takes: 'name' },
  { id: 'doodle', glyph: NEW_GLYPHS.doodle, tone: 'doodle', takes: 'name' },
  { id: 'login', glyph: NEW_GLYPHS.login, tone: 'login', takes: 'name' },
  { id: 'file', glyph: NEW_GLYPHS.file, tone: 'file', takes: 'none' },
  { id: 'contact', glyph: NEW_GLYPHS.contact, tone: 'contact', takes: 'name' },
  { id: 'bookmark', glyph: NEW_GLYPHS.bookmark, tone: 'link', takes: 'url' },
  { id: 'clip', glyph: NEW_GLYPHS.clip, tone: 'link', takes: 'url' },
] as const satisfies readonly { id: string; glyph: Icon; tone: LocalNote['type']; takes: 'name' | 'url' | 'none' }[];
type MakerId = (typeof MAKERS)[number]['id'];
type Maker = (typeof MAKERS)[number];
type MenuRow = Extract<ContextMenuItem, { onSelect: () => void }>;

/** Why ">>" adds nothing to an item: `quickAdd.blocked.<reason>`. */
export type BlockReason = 'trash' | 'pin' | 'readOnly' | 'board' | 'archived';

export const FORMULA_EXAMPLES = [
  ['quickSwitcher.splitBill', '(48 + 12) / 4'],
  ['quickSwitcher.increase', '100 * 1.2'],
  ['quickSwitcher.discount', '100 * 0.8'],
  ['quickSwitcher.portion', '100 * 0.2'],
  ['quickSwitcher.tax', '100 * 1.08'],
  ['quickSwitcher.unitPrice', '36 / 6'],
  ['quickSwitcher.share', '15 / 60 * 100'],
  ['editor:table.formula.AVG', 'AVG(72, 88, 95)'],
  ['quickSwitcher.round', 'ROUND(10 / 3, 2)'],
  ['quickSwitcher.power', '2 ^ 10'],
  ['editor:table.formula.SQRT', 'SQRT(144)'],
  ['editor:table.formula.MAX', 'MAX(18, 42, 36)'],
] as const;

/** A space as Ninja draws it: its name and its glyph. */
type SpaceTab = { id: SpaceId; name: string; glyph: ReactNode };

export type Row =
  // `from`: the item's space, on a hit from outside the open one.
  | { kind: 'item'; n: LocalNote; m: Mark; from?: Pick<SpaceTab, 'name' | 'glyph'> }
  | { kind: 'text'; n: LocalNote; snippet: BodySnippet | null; place?: true; meaning?: string; attachment?: string; blobId?: string; correction?: string; correctedQuery?: string }
  | { kind: 'day'; day: string }
  | { kind: 'count'; from: string; to: string }
  | { kind: 'lorem'; spec: Pick<LoremSpec, 'unit' | 'count'>; action: 'copy' | 'insert' | 'create' }
  | { kind: 'append'; n: LocalNote; lines: string[]; asTasks: boolean; readings?: TaskReading[]; clarify?: boolean }
  | { kind: 'appendNew'; title: string; lines: string[]; readings?: TaskReading[] }
  | { kind: 'appendHint'; text: string }
  | { kind: 'appendNone' }
  | { kind: 'appendBlocked'; n: LocalNote; why: BlockReason }
  | { kind: 'action'; item: MenuRow; label: string; m: Mark; score: number; target?: string }
  | { kind: 'calculation'; result: string; action: 'copy' | 'insert' }
  | { kind: 'formula'; label: (typeof FORMULA_EXAMPLES)[number][0]; expression: string; result: string }
  | { kind: 'make'; maker: Maker; text: string }
  | { kind: 'file'; f: FileItem; m: Mark }
  | { kind: 'markdown'; e: DirectoryEntry; title: string; m: Mark }
  | { kind: 'command'; entry: PaletteEntry; m: Mark; score?: number }
  | { kind: 'tag'; tag: string; count: number; favorite: boolean; m: Mark }
  | { kind: 'untagged'; label: string; count: number; m: Mark }
  | { kind: 'folder'; id: string; name: string; path: string; m: Mark }
  | { kind: 'newFilter'; scope: 'tags' | 'folders'; name: string }
  | { kind: 'setting'; hit: ReturnType<typeof runSettingsSearch>[number] }
  | { kind: 'helpHit'; hit: HelpSearchHit }
  | { kind: 'helpSwitch'; query: string }
  | { kind: 'webSearch'; query: string }
  | { kind: 'helpExternal'; query: string }
  | { kind: 'search'; everything: boolean }
  // `learn`: plain words with no type, day or priority, where the order came
  // from habit; picking such a row teaches Ninja (#1255).
  | { kind: 'create'; type: QuickAddType; parsed: QuickAdd; reading?: TaskReading; lead: boolean; learn?: boolean }
  | { kind: 'syntax'; id: SyntaxId }
  | { kind: 'syntaxApps' }
  | { kind: 'example'; n: number; text: string; parsed: QuickAdd };

/** The example sentences of `quickAdd.examples`, numbered from 1. */
export const EXAMPLES = 6;

/** What the quick add reads, one row a kind, under an empty input: the
 *  commands list of the quick add. Enter or a click types the first example. */
export const SYNTAX = [
  { id: 'day', Icon: CalendarBlank },
  { id: 'time', Icon: Clock },
  { id: 'length', Icon: ArrowsHorizontal },
  { id: 'repeat', Icon: Repeat },
  { id: 'alert', Icon: BellSimple },
  { id: 'priority', Icon: Flag },
  { id: 'place', Icon: Hash },
  { id: 'space', Icon: Briefcase },
  { id: 'type', Icon: ListChecks },
  { id: 'append', Icon: ArrowElbowDownRight },
] as const;
type SyntaxId = (typeof SYNTAX)[number]['id'];

/**
 * A run of rows under one header; the first group draws no rule above it.
 * `only` is the prefix that lists this group alone: its header offers it as a
 * button, so the prefix is learnt where the group shows.
 */
export type Group = { header?: string; rows: Row[]; only?: { prefix: string; label: string } };

export type QuickAddReadCtx = {
  words: ReturnType<typeof readWords>;
  engine: ReturnType<typeof engineWords>;
  /** The live spaces, for "@name" in a quick add; absent while Spaces is off. */
  spaces?: readonly Pick<SpaceTab, 'id' | 'name'>[];
};

type AppendTaskPreviewItem = {
  raw: string;
  plain: string;
  preview: ReturnType<typeof previewQuickTaskWithCtx>;
  lockedReminder: NonNullable<NonNullable<ReturnType<typeof previewQuickTaskWithCtx>>['reminder']> | null;
};

export type AppendTaskPreviews = {
  items: AppendTaskPreviewItem[];
  today: string;
  hasAny: boolean;
  parts: NonNullable<ReturnType<typeof previewQuickTaskWithCtx>>['shownParts'];
  plainHint: string | null;
};

export type QuickSwitcherProps = {
  /** Hard isolation mode for Shared Spaces: disables private search/attachment/meaning/fuzzy
   *  indexes, settings search, localStorage habit reads/writes, private spaces, and encrypted
   *  media resolution in previews. */
  isolated?: boolean;
  /** Optional header strip naming the active Shared Space when space tabs are absent. */
  scopeBanner?: { icon: ReactNode; name: string; badge?: string };
  /** Custom input placeholder for jump mode (e.g. "Search <SpaceName>..."). */
  placeholder?: string;
  /** ">" opens it in command mode, "+" in the quick add. */
  initialQuery?: string;
  /** Opens directly into Ninja's offline Help reader for this `/help/<id>` entry. */
  initialHelpId?: string;
  /**
   * The Ninja box above another app shows this switcher (ninjaHost.ts): the
   * overlay is invisible here, and the dialog goes to this ref.
   */
  remote?: (dialog: HTMLDivElement | null) => void;
  notes: LocalNote[];
  /** The body that search, preview and ">>" may read; null behind the PIN. */
  bodyOf: (n: LocalNote) => string | null;
  /** The item's own menu, the one a right click opens: Tab shows it here. */
  actionsOf?: (n: LocalNote) => ContextMenuItem[];
  currentItemId?: string;
  /** Opens the calendar at a day, for a query that is a date alone. */
  onGoToDay?: (day: string) => void;
  /** Opens the calendar's day counter on two days (#815). */
  onCountDays?: (from: string, to: string) => void;
  /** The counter's "Include the end day", so the row says what the counter will. */
  countBoth?: boolean;
  daySection?: { label: string; icon: Icon };
  /**
   * The themes ">" switches by name. A kept pick goes through `pickTheme`, as
   * a card in Settings does; a Pro theme on a free account opens the Design
   * pane, where its preview lives.
   */
  themes?: { unlocked: boolean; customThemes: CustomThemes; onLocked: () => void };
  textTools?: {
    canInsert: boolean;
    onCopy: (text: string, message: string) => void;
    onInsert: (text: string) => void;
    onCreate?: (text: string, title: string) => false | void;
  };
  /** Creates a new item directly from an offline Templates Gallery entry. Absent in isolated mode. */
  onUseGalleryTemplate?: (tpl: GalleryTemplate) => void;
  /** The items opened last, newest first. */
  recentIds: string[];
  /** The title the list shows: a note behind the PIN shows no body text. */
  titleOf: (n: LocalNote) => string;
  /** The section an item lives in, as the sidebar names and draws it. */
  sectionOf: (n: LocalNote) => { label: string; icon: Icon } | undefined;
  canOpenInTab: boolean;
  /** When true (opened from the phone tab switcher's "Find note"), picking any
   *  note or search match opens it in a new tab instead of replacing the active tab. */
  forceNewTab?: boolean;
  onOpen: (n: LocalNote, inTab: boolean) => void;
  /**
   * A bookmark's link, or null for every other item and for a bookmark
   * behind a gate. A bookmark row then has two actions: Enter opens the
   * link and Shift+Enter edits it; the arrow keys and the mouse move
   * between the two.
   */
  linkOf?: (n: LocalNote) => string | null;
  /** Opens a bookmark for editing, as its row menu's Edit does. */
  onEditLink?: (n: LocalNote) => void;
  /** Each settings section's rail icon. */
  sectionIcons: Record<SectionId, Icon>;
  /** Opens Settings at the setting's row. Absent in isolated mode. */
  onOpenSetting?: (entry: SettingEntry) => void;
  /**
   * The list search. `scoped` when the list is narrower than everything (a
   * section other than All, or a tag or folder filter), with the section's
   * name when it has one. `run` searches the list as it is, or everything.
   */
  listSearch?: { scoped: boolean; section?: string; sectionIcon: Icon; run: (query: string, everything: boolean) => void };
  /** The commands available right now (commandPalette.ts). */
  commands: () => PaletteEntry[];
  /**
   * The Files section's attachments, none from a note the PIN guards. An
   * attachment's name is not a title (a file attached inside a note keeps
   * its own name), so the switcher matches the names as well.
   */
  files: FileItem[];
  /** The Files section's name and icon, as the sidebar draws them. */
  filesSection: { label: string; icon: Icon } | undefined;
  /** Opens the file's note and scrolls to the file, as the Files list does. */
  onOpenFile: (f: Pick<FileItem, 'noteId' | 'uuid'>) => void;
  /**
   * The open Markdown folder's files, shown and matched by their full file
   * name, extension included: "MAP.md" says the row opens a file from disk,
   * and finds what the Markdown list's own search finds. Names and paths
   * only: the files stay on disk until one is opened.
   */
  markdown?: { entries: DirectoryEntry[]; section: { label: string; icon: Icon } | undefined };
  /** Opens the file in the Markdown section. */
  onOpenMarkdown?: (e: DirectoryEntry) => void;
  /**
   * Quick add: the Create rows under the hits, which read a day, a time, a
   * repeat, alerts, a folder and a tag out of the query. After a "+" typed
   * first (Q, a calendar cell, the New menu, the phone's +) they come first,
   * a cell's day and time fill what the words leave out, and "text >> name"
   * adds the text to an item that exists.
   */
  quickAdd?: {
    defaultDay?: string;
    time?: string;
    timeEnd?: string;
    folders: readonly { id: string; name: string }[];
    /** Spaces is on, so "@work" means something. */
    spaces: boolean;
    /** Restrict quick-add Create rows and new lists to these types (e.g. enabled Shared Space sections). */
    allowedTypes?: ReadonlySet<QuickAddType>;
    /** Restrict quick-add parser part kinds so unsupported syntax stays literal in the title. */
    allowedParts?: readonly QuickAddPartKind[];
    /** Strip keep-as-text grouping quotes and disable task-syntax previews for plain CRDT `>>` appends. */
    plainAppend?: boolean;
    /** Extra board detector (e.g. Y.XmlFragment Kanban/Matrix callouts) for `>>` append blocking. */
    isBoard?: (n: LocalNote) => boolean;
    /** Pro task reminders are unlocked; when false, date/time tokens stay literal. */
    alertsUnlocked?: boolean;
    tasks?: {
      enabled: boolean;
      groups: LocalNote[];
      spaceId: SpaceId;
      name: (n: LocalNote) => string;
      add: (request: import('../tasks/taskCapture').CaptureRequest, reveal: boolean) => Promise<unknown>;
      append: (n: LocalNote, lines: string[], asTasks: boolean, prepared?: string[]) => Promise<boolean>;
      begin: () => void;
      resumeHere?: () => void;
    };
    /** Opens the Pro upgrade sheet from a locked reminder preview chip. */
    onUpgradeAlerts?: () => void;
    onCreate: (q: QuickAdd, type: QuickAddType) => false | void | Promise<void>;
    /** Adds lines to an item that exists: as tasks to a task list. */
    onAppend: (n: LocalNote, lines: string[], asTasks: boolean) => void;
    /** No item has the name typed after ">>": a new task list of that name. */
    onAppendNew: (title: string, lines: string[]) => false | void | Promise<void>;
    /** The other kinds of the New menu; the text is the name or the address,
     *  or '' when the text is not one. */
    makers: Partial<Record<MakerId, (text: string) => void>>;
  };
  /**
   * The sidebar's tags and folders, in its own order and scoped to the open
   * space as it is. `folders` is empty while folders are locked.
   */
  filters?: {
    tags: readonly (readonly [string, number])[];
    favoriteTags: ReadonlySet<string>;
    folders: readonly { id: string; name: string; parentId: string | null }[];
    onTag: (tag: string) => void;
    onFolder: (id: string) => void;
    /** A new note with the tag, as the sidebar's new tag field makes. Omitted when read-only. */
    onCreateTag?: (tag: string) => void;
    /** A new top folder, then its filter. Omitted when read-only. */
    onCreateFolder?: (name: string) => false | void;
    /** The sidebar's Untagged filter, offered last in "#" while a note has no
     *  tag (#1255). `label` is its sidebar name, which a query matches. */
    untagged?: { count: number; label: string; onPick: () => void };
  };
  /**
   * Spaces is on: the "Switch to" rows and "@" list the spaces. `tabs` also
   * draws them above the field and names the space of a new item; it is false
   * while one space holds everything.
   */
  spaces?: {
    /** The live spaces in the sidebar's order; All follows them. */
    live: readonly SpaceTab[];
    allGlyph: ReactNode;
    open: SpaceView;
    tabs: boolean;
    onSwitch: (space: SpaceView) => void;
    /** The live items outside the open space; none in All. */
    others: readonly LocalNote[];
    spaceOf: (n: LocalNote) => SpaceId;
    /** The space a quick add files its item in. */
    landsIn: (q: QuickAdd) => SpaceId;
  };
  /** The guides stay reachable on touch screens too. */
  learn?: {
    onOverview: () => void;
    onQuickTasks: () => void;
    onQuickEvents: () => void;
  };
  onClose: () => void;
};
