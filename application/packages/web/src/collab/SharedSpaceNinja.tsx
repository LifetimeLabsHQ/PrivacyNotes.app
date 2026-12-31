/**
 * Room-scoped Ninja quick switcher for Shared Spaces (`QuickSwitcher isolated`
 * inside `SharedSpaceProviders`, zero private-vault reads or writes).
 */

import { Suspense, useCallback, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { createCanvasPreset, serializeCanvas } from '../canvas/doc';
import { lazyModal } from '../chunkLoad';
import i18n from '../i18n';
import { COMMAND_PREFIX, type CommandPaletteContextValue, type PaletteEntry } from '../commandPalette';
import type { ContextMenuItem } from '../ContextMenu';
import type { LocalNote } from '../db';
import { captureEditorInsertion, getEditorCommand, getLiveEditorActions, insertEditorPlainText } from '../editorCommands';
import { runAfterDraftLeave } from '../editorMergeGuard';
import type { FolderDef } from '../folders';
import {
  ArrowLeft,
  DownloadSimple,
  Gear,
  LockSimple,
  Password,
  PILLAR_GLYPHS,
  Shuffle,
  Trash,
  UserPlus,
  UsersThree,
} from '../icons';
import { formatDay, toLocalIso } from '../intlFormat';
import { bookmarkHttpUrl, linkDomain, parseLinkBody } from '../linkBody';
import { newItemTags } from '../newItem';
import { pickRandom, randomItemPool } from '../ninjaFeatures';
import { normalizeTag } from '../notesRepo/tags';
import { deriveDisplayTitle, opensBookmarkOnClick } from '../notesViewUtils';
import { SETTINGS_SECTION_ICONS } from '../notesView/settingsCategories';
import type { useCalendarPillar } from '../notesView/useCalendarPillar';
import { openExternal } from '../openExternal';
import type { GeneratorTab } from '../passwordGen';
import type { QuickAdd, QuickAddPartKind, QuickAddType } from '../quickAdd';
import { defaultEventTimes, withSchedule } from '../schedule';
import { keyText } from '../shortcutMatch';
import { SharedSpaceGlyph } from '../SpaceSwitch';
import { asWebAddress } from '../switcherQuery';
import { KANBAN_BODY } from '../tasks/kanbanSync';
import { PALETTE_ICONS } from '../useKeyboardShortcuts';
import { useIsMobile } from '../useIsMobile';
import { itemSectionLookup, sidebarViewRows } from '../viewRows';
import { type View } from '../views';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import { buildSharedItemMenu } from './sharedItemMenu';
import {
  createCanonicalSharedItem,
  defaultSharedNoteTypeForView,
  noteTypeToSharedKind,
  sharedKindToNoteType,
  viewForSharedNoteType,
  willSharedNoteLeaveScope,
} from './sharedSpaceAdapter';
import { isMarkdownSharedKind, updateSharedItemMeta, writeSharedBody, type SharedItemMeta } from './sharedSpaceModel';
import { buildSharedNewOptions } from './SharedSpaceProviders';
import { appendSharedXmlLines, hasSharedXmlBoard } from './sharedTaskDoc';
import type { useSharedExports } from './useSharedExports';
import type { useSharedItemActions } from './useSharedItemActions';

const loadQuickSwitcher = () => import('../QuickSwitcher');
const QuickSwitcherLazy = lazyModal(() => loadQuickSwitcher().then((m) => m.default));

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_FAVORITE_TAGS: ReadonlySet<string> = new Set();
const APPENDABLE_KINDS: ReadonlySet<LocalNote['type']> = new Set(['note', 'task', 'journal']);
const SHARED_QUICK_ADD_PARTS: readonly QuickAddPartKind[] = ['date', 'span', 'time', 'duration', 'repeat', 'tag', 'folder', 'type'];
const NOOP = () => {};

/** Harmless global app actions permitted from inside a Shared Space (mirrors useKeyboardShortcuts). */
export interface SharedSpaceShellCommands {
  toggleSidebar: () => void;
  toggleTheme: () => void;
  openSettings: () => void;
  openBrowserSettings?: () => void;
  openHotkeys: () => void;
  lockApp?: () => void;
  toggleZen?: () => void;
  toggleFullScreen?: () => void;
  learn?: {
    onOverview: () => void;
    onQuickTasks: () => void;
    onQuickEvents: () => void;
  };
}

export interface SharedNinjaOpenState {
  query: string;
  helpId: string | null;
  mount: number;
}

/** Room-scoped Ninja controller owning overlay state, in-memory recents, search
 *  handoff, and reveal logic for `SharedSpaceWorkspace`. */
export function useSharedNinjaController({
  session, filteredNotes, activeNote, folders, search, folderFilter, tagFilter, sharedView,
  allowedViews, fallbackView, userPickedViewRef, setSearch, setFolderFilter, setTagFilter,
  setSharedView, setSelectedId, setCalendarInspecting, setMobileOpen,
}: {
  session: EncryptedYjsSession;
  filteredNotes: readonly LocalNote[];
  activeNote: LocalNote | null;
  folders: readonly FolderDef[];
  search: string;
  folderFilter: string | null;
  tagFilter: string | null;
  sharedView: View;
  allowedViews: ReadonlySet<View>;
  fallbackView: View;
  userPickedViewRef: MutableRefObject<boolean>;
  setSearch: (value: string) => void;
  setFolderFilter: Dispatch<SetStateAction<string | null>>;
  setTagFilter: Dispatch<SetStateAction<string | null>>;
  setSharedView: Dispatch<SetStateAction<View>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setCalendarInspecting: Dispatch<SetStateAction<boolean>>;
  setMobileOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const [ninjaOpen, setNinjaOpen] = useState<SharedNinjaOpenState | null>(null);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const ninjaMountRef = useRef(0);

  const openNinja = useCallback((seed = '', helpId?: string) => {
    setNinjaOpen({ query: seed, helpId: helpId ?? null, mount: ++ninjaMountRef.current });
  }, []);
  const toggleNinja = useCallback(() => {
    setNinjaOpen((cur) => (cur ? null : { query: '', helpId: null, mount: ++ninjaMountRef.current }));
  }, []);
  const closeNinja = useCallback(() => setNinjaOpen(null), []);

  const sharedPalette = useMemo<CommandPaletteContextValue>(
    () => ({
      searchInputRef,
      openCommands: (seed?: string) => {
        const clean = typeof seed === 'string' ? seed.trim() : '';
        openNinja(clean ? `${COMMAND_PREFIX} ${clean}` : COMMAND_PREFIX);
      },
      openSwitcher: () => openNinja(''),
    }),
    [openNinja],
  );

  const recordRecent = useCallback((id: string) => {
    setRecentIds((prev) => (prev[0] === id ? prev : [id, ...prev.filter((x) => x !== id)].slice(0, 30)));
  }, []);

  const everythingView: View = allowedViews.has('home') ? 'home' : fallbackView;
  // Reveal any live room item (including one just created in session.doc),
  // adjusting view/filters only when needed so it stays visible in the list.
  const revealSharedNote = useCallback((id: string) => {
    const item = session.doc.getMap<SharedItemMeta>('items').get(id);
    if (!item || item.deleted || item.trashed) return;
    if (activeNote && activeNote.id === id) {
      recordRecent(id);
      setSelectedId(id);
      setMobileOpen(true);
      return;
    }
    runAfterDraftLeave(() => {
      const targetView = viewForSharedNoteType(sharedKindToNoteType(item.kind));
      const inCurrentList = filteredNotes.some((n) => n.id === id);
      let nextView = sharedView;
      if (!inCurrentList) {
        if (search) setSearch('');
        if (folderFilter && (folderFilter === '__unfiled__' ? item.folderId !== null : item.folderId !== folderFilter)) {
          setFolderFilter(null);
        }
        if (tagFilter && (tagFilter === '__untagged__' ? item.tags.length > 0 : !item.tags.includes(tagFilter))) {
          setTagFilter(null);
        }
        if (
          sharedView === 'trash'
          || (sharedView === 'starred' && !item.starred)
          || (sharedView !== 'home' && sharedView !== targetView)
        ) {
          userPickedViewRef.current = true;
          nextView = allowedViews.has(targetView) ? targetView : everythingView;
          setSharedView(nextView);
        }
      }
      recordRecent(id);
      setSelectedId(id);
      setCalendarInspecting(nextView === 'calendar');
      setMobileOpen(true);
    });
  }, [
    session, activeNote, filteredNotes, search, folderFilter, tagFilter, sharedView, allowedViews, everythingView,
    userPickedViewRef, setSearch, setFolderFilter, setTagFilter, setSharedView, recordRecent,
    setSelectedId, setCalendarInspecting, setMobileOpen,
  ]);

  const handleNinjaSearchRun = useCallback((query: string, everything: boolean) => {
    const leaves = (draftId: string) => {
      if (!activeNote || draftId !== activeNote.id) return false;
      return willSharedNoteLeaveScope(activeNote, {}, {
        view: everything ? everythingView : sharedView,
        folderId: everything ? null : folderFilter,
        tag: everything ? null : tagFilter,
        search: query,
        folders,
      });
    };
    runAfterDraftLeave(() => {
      if (activeNote && !leaves(activeNote.id)) setSelectedId(activeNote.id);
      if (everything) {
        userPickedViewRef.current = true;
        setSharedView(everythingView);
        setFolderFilter(null);
        setTagFilter(null);
        setCalendarInspecting(false);
      }
      setSearch(query);
      queueMicrotask(() => searchInputRef.current?.focus());
    }, leaves);
  }, [activeNote, everythingView, sharedView, folderFilter, tagFilter, folders, userPickedViewRef, setSelectedId, setSharedView, setFolderFilter, setTagFilter, setCalendarInspecting, setSearch]);

  const clearSharedFilters = useCallback(() => {
    runAfterDraftLeave(() => {
      setFolderFilter(null);
      setTagFilter(null);
    });
  }, [setFolderFilter, setTagFilter]);

  return {
    ninjaOpen, recentIds, searchInputRef, openNinja, toggleNinja, closeNinja,
    sharedPalette, recordRecent, revealSharedNote, handleNinjaSearchRun, clearSharedFilters,
  };
}

function isSharedNoteLocked(note: LocalNote): boolean {
  return note.pinProtected === 1;
}

export function SharedSpaceNinja({
  open,
  onClose,
  session,
  spaceName,
  spaceIcon,
  readOnly,
  canInvite,
  sharedView,
  allowedViews,
  fallbackView,
  allNotes,
  shownNotes,
  trashedCount,
  notesById,
  folders,
  tagCounts,
  selectedId,
  activeNote,
  recentIds,
  searchInputRef,
  folderFilter,
  tagFilter,
  exportsApi,
  onSelectView,
  onRevealNote,
  onSelectTag,
  onSelectFolder,
  onClearFilters,
  onSearchRun,
  onOpenPeople,
  onOpenSettings,
  onOpenInvite,
  onExportSpace,
  onRequestEmptyTrash,
  onOpenTagPicker,
  onOpenFolderPicker,
  onRequestDeleteForever,
  onPickFiles,
  onPinActiveNote,
  onExit,
  onOpenGenerator,
  actions,
  flashToast,
  calendarPillar,
  shellCommands,
}: {
  open: SharedNinjaOpenState | null;
  onClose: () => void;
  session: EncryptedYjsSession;
  spaceName: string;
  spaceIcon: string | null;
  readOnly: boolean;
  canInvite: boolean;
  sharedView: View;
  allowedViews: ReadonlySet<View>;
  fallbackView: View;
  allNotes: readonly LocalNote[];
  shownNotes: readonly LocalNote[];
  trashedCount: number;
  notesById: ReadonlyMap<string, LocalNote>;
  folders: readonly FolderDef[];
  tagCounts: { tags: [string, number][]; untagged: number };
  selectedId: string | null;
  activeNote: LocalNote | null;
  recentIds: readonly string[];
  searchInputRef: RefObject<HTMLInputElement | null>;
  folderFilter: string | null;
  tagFilter: string | null;
  exportsApi: ReturnType<typeof useSharedExports>;
  onSelectView: (next: View) => void;
  onRevealNote: (id: string) => void;
  onSelectTag: (tag: string) => void;
  onSelectFolder: (folderId: string | null) => void;
  onClearFilters: () => void;
  onSearchRun: (query: string, everything: boolean) => void;
  onOpenPeople: () => void;
  onOpenSettings: () => void;
  onOpenInvite: () => void;
  onExportSpace: () => void;
  onRequestEmptyTrash: () => void;
  onOpenTagPicker: (ids: string[]) => void;
  onOpenFolderPicker: (ids: string[]) => void;
  onRequestDeleteForever: (ids: string[]) => void;
  onPickFiles: () => void;
  onPinActiveNote?: () => void;
  onExit: () => void;
  onOpenGenerator: (mode?: GeneratorTab) => void;
  actions: ReturnType<typeof useSharedItemActions>;
  flashToast: (text: string, tone?: 'info' | 'danger') => void;
  calendarPillar: ReturnType<typeof useCalendarPillar>;
  shellCommands?: SharedSpaceShellCommands;
}) {
  const { t } = useTranslation(['collab', 'common', 'notes', 'shell']);
  const { t: tShell } = useTranslation('shell');
  const isMobile = useIsMobile();

  // Re-read revocation at execution time so late callbacks cannot write after boot.
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const canWrite = () => !readOnlyRef.current && session.canEdit();

  const activeMount = open ? open.mount : null;
  const insertTarget = useMemo(() => (activeMount === null ? null : captureEditorInsertion('shared')), [activeMount]);

  const allowedQuickAddTypes = useMemo(() => {
    const set = new Set<QuickAddType>();
    if (allowedViews.has('all')) set.add('note');
    if (allowedViews.has('tasks')) set.add('task');
    if (allowedViews.has('calendar')) set.add('event');
    if (allowedViews.has('journal')) set.add('journal');
    return set;
  }, [allowedViews]);

  const sectionOf = useMemo(() => itemSectionLookup(tShell), [tShell]);
  const liveNotes = useMemo(
    () => (allowedViews.has('home') ? [...allNotes] : allNotes.filter((n) => allowedViews.has(viewForSharedNoteType(n.type)))),
    [allNotes, allowedViews],
  );
  const visibleIds = useMemo(() => new Set(liveNotes.map((n) => n.id)), [liveNotes]);
  const recentList = useMemo(() => [...recentIds], [recentIds]);

  if (!open) return null;

  const writable = canWrite();
  const everythingView: View = allowedViews.has('home') ? 'home' : fallbackView;
  const inheritedFolderId = (): string | null =>
    folderFilter && folderFilter !== '__unfiled__' && folders.some((f) => f.id === folderFilter) ? folderFilter : null;
  const inheritedTags = (): string[] =>
    tagFilter && tagFilter !== '__untagged__' ? [tagFilter] : [];

  const activeIsMarkdown = Boolean(
    activeNote && isMarkdownSharedKind(noteTypeToSharedKind(activeNote.type)) && sharedView !== 'trash',
  );
  const canEditActiveMarkdown = Boolean(activeIsMarkdown && writable && activeNote!.locked !== 1);
  const canInsertText = Boolean(insertTarget && canEditActiveMarkdown);
  const defaultNewType = defaultSharedNoteTypeForView(
    sharedView === 'trash' || sharedView === 'starred' ? 'home' : sharedView,
    allowedViews,
  );

  const openCreated = (id: string) => {
    onRevealNote(id);
  };

  const createFromQuickAdd = (q: QuickAdd, type: QuickAddType) => {
    if (!canWrite() || !allowedQuickAddTypes.has(type)) return false;
    const targetFolder = q.folderId && folders.some((f) => f.id === q.folderId) ? q.folderId : inheritedFolderId();
    const tags = newItemTags(inheritedTags(), q.tags);
    const dated = type === 'event' || type === 'journal' || Boolean(q.day);
    const day = q.day ?? toLocalIso(new Date());
    const eventFallback = type === 'event' && !q.time && !q.end ? defaultEventTimes() : null;
    const startTime = q.time ?? eventFallback?.time;
    const endTime = q.time ? q.timeEnd : eventFallback?.timeEnd;
    const scheduledTrackers = !dated
      ? undefined
      : withSchedule({ journalDate: day }, type, {
          ...(q.end ? { end: q.end } : {}),
          ...(startTime ? { time: startTime } : {}),
          ...(endTime ? { timeEnd: endTime } : {}),
          ...(q.repeat ? { repeat: q.repeat } : {}),
        });
    const title = q.title || (type === 'journal' ? formatDay(day, 'date') : '');

    runAfterDraftLeave(() => {
      if (!canWrite()) return;
      let createdId = '';
      session.doc.transact(() => {
        const created = createCanonicalSharedItem(session.doc, type, targetFolder);
        createdId = created.id;
        updateSharedItemMeta(session.doc, created.id, {
          title,
          tags,
          ...(scheduledTrackers ? { trackers: scheduledTrackers } : {}),
        });
      });
      if (createdId) openCreated(createdId);
    });
  };

  const handleAppend = (n: LocalNote, lines: string[], asTasks: boolean) => {
    const title = deriveDisplayTitle(n, isSharedNoteLocked(n));
    if (
      !canWrite()
      || !visibleIds.has(n.id)
      || !notesById.has(n.id)
      || !allowedViews.has(viewForSharedNoteType(n.type))
      || !APPENDABLE_KINDS.has(n.type)
      || KANBAN_BODY.test(n.body)
      || hasSharedXmlBoard(session.doc, n.id)
    ) {
      flashToast(t('shell:quickAdd.notAdded', { title }), 'danger');
      return;
    }
    const meta = session.doc.getMap<SharedItemMeta>('items').get(n.id);
    if (!meta || meta.deleted || meta.trashed || meta.locked) {
      flashToast(t('shell:quickAdd.notAdded', { title }), 'danger');
      return;
    }
    onPinActiveNote?.();
    const written = appendSharedXmlLines(session.doc, n.id, lines, asTasks);
    flashToast(t(written ? 'shell:quickAdd.added' : 'shell:quickAdd.notAdded', { title }));
  };

  const handleAppendNew = (title: string, lines: string[]) => {
    if (!canWrite() || !allowedViews.has('tasks')) return false;
    onPinActiveNote?.();
    const targetFolder = inheritedFolderId();
    const tags = inheritedTags();
    session.doc.transact(() => {
      const created = createCanonicalSharedItem(session.doc, 'task', targetFolder);
      updateSharedItemMeta(session.doc, created.id, { title, tags });
      appendSharedXmlLines(session.doc, created.id, lines, true);
    });
    flashToast(t('shell:quickAdd.added', { title }));
  };

  const createTitledItem = (
    type: 'drawing' | 'canvas' | 'doodle' | 'login' | 'contact',
    name: string,
    extra?: { body?: string; title?: string },
  ) => {
    if (!canWrite() || !allowedViews.has(viewForSharedNoteType(type))) return;
    runAfterDraftLeave(() => {
      if (!canWrite()) return;
      let createdId = '';
      session.doc.transact(() => {
        const created = createCanonicalSharedItem(session.doc, type, inheritedFolderId());
        createdId = created.id;
        if (extra?.body !== undefined) writeSharedBody(session.doc, created.id, extra.body);
        const finalTitle = (extra?.title ?? name).trim();
        const tags = inheritedTags();
        if (finalTitle || tags.length > 0) {
          updateSharedItemMeta(session.doc, created.id, {
            ...(finalTitle ? { title: finalTitle } : {}),
            ...(tags.length > 0 ? { tags } : {}),
          });
        }
      });
      if (createdId) openCreated(createdId);
    });
  };

  const makers = writable
    ? {
        ...(allowedViews.has('drawings')
          ? {
              mindmap: (name: string) => createTitledItem('canvas', name, {
                body: serializeCanvas(createCanvasPreset('mindmap', (key) => i18n.t(key))),
              }),
              board: (name: string) => createTitledItem('canvas', name, {
                body: serializeCanvas(createCanvasPreset('board', (key) => i18n.t(key))),
              }),
              drawing: (name: string) => createTitledItem('drawing', name),
              doodle: (name: string) => createTitledItem('doodle', name),
            }
          : {}),
        ...(allowedViews.has('vault')
          ? {
              login: (name: string) => {
                const url = asWebAddress(name);
                const body = url
                  ? JSON.stringify({ url, username: '', password: '', totp: '', notes: '' })
                  : undefined;
                createTitledItem('login', name, { body, title: url ? linkDomain(url) : name });
              },
            }
          : {}),
        ...(allowedViews.has('files') ? { file: () => { if (canWrite()) onPickFiles(); } } : {}),
        ...(allowedViews.has('contacts')
          ? {
              contact: (name: string) => {
                const clean = name.trim();
                const body = clean
                  ? JSON.stringify({ firstName: clean, phones: [], emails: [], addresses: [], notes: '' })
                  : undefined;
                createTitledItem('contact', clean, { body });
              },
            }
          : {}),
        ...(allowedViews.has('bookmarks')
          ? {
              bookmark: (url: string) => {
                if (!canWrite()) return;
                if (url) actions.handleAddBookmarkUrl(url);
                else actions.addItem('link');
              },
            }
          : {}),
      }
    : {};

  const buildCommands = (): PaletteEntry[] => {
    const canEditNow = canWrite();
    const entries: PaletteEntry[] = [];

    // Harmless global UI actions (matching useKeyboardShortcuts inSharedSpace allowlist).
    if (shellCommands) {
      entries.push(
        {
          id: 'cmd:toggleSidebar',
          group: 'commands',
          label: t('common:palette.commands.toggleSidebar'),
          keys: keyText('toggleSidebar') || undefined,
          icon: PALETTE_ICONS.toggleSidebar,
          run: shellCommands.toggleSidebar,
        },
        {
          id: 'cmd:toggleTheme',
          group: 'commands',
          label: t('common:palette.commands.toggleTheme'),
          keys: keyText('toggleTheme') || undefined,
          icon: PALETTE_ICONS.toggleTheme,
          run: shellCommands.toggleTheme,
        },
      );
      if (shellCommands.toggleZen) {
        entries.push({
          id: 'cmd:zen',
          group: 'commands',
          label: t('common:palette.commands.zen'),
          keys: keyText('zen') || undefined,
          icon: PALETTE_ICONS.zen,
          run: shellCommands.toggleZen,
        });
      }
      if (shellCommands.toggleFullScreen) {
        entries.push({
          id: 'cmd:fullScreen',
          group: 'commands',
          label: t('common:palette.commands.fullScreen'),
          keys: keyText('fullScreen') || undefined,
          icon: PALETTE_ICONS.fullScreen,
          run: shellCommands.toggleFullScreen,
        });
      }
      entries.push(
        {
          id: 'cmd:openSettings',
          group: 'commands',
          label: t('common:palette.commands.openSettings'),
          keys: keyText('openSettings') || undefined,
          icon: PALETTE_ICONS.openSettings,
          run: shellCommands.openSettings,
        },
        {
          id: 'cmd:help',
          group: 'commands',
          label: t('common:palette.commands.help'),
          keys: keyText('help') || undefined,
          icon: PALETTE_ICONS.help,
          run: shellCommands.openHotkeys,
        },
      );
      if (shellCommands.lockApp) {
        entries.push({
          id: 'cmd:lock',
          group: 'commands',
          label: t('notes:footer.lockApp'),
          icon: LockSimple,
          run: shellCommands.lockApp,
        });
      }
    }

    // Room-scoped Shared Space management commands.
    entries.push(
      {
        id: 'shared:people',
        group: 'commands',
        label: t('collab:workspace.peopleButton'),
        icon: UsersThree,
        run: onOpenPeople,
      },
      {
        id: 'shared:settings',
        group: 'commands',
        label: t('shell:spaces.spaceSettings'),
        icon: Gear,
        run: onOpenSettings,
      },
    );
    if (canInvite && canEditNow) {
      entries.push({
        id: 'shared:invite',
        group: 'commands',
        label: t('collab:workspace.invite'),
        icon: UserPlus,
        run: () => { if (canWrite()) onOpenInvite(); },
      });
    }
    entries.push(
      {
        id: 'shared:export',
        group: 'commands',
        label: t('collab:people.exportSpace'),
        icon: DownloadSimple,
        run: onExportSpace,
      },
      {
        id: 'feature:generator',
        group: 'features',
        label: t('common:ninja.features.generator.label'),
        detail: t('common:ninja.features.generator.detail'),
        icon: Password,
        run: () => onOpenGenerator(),
      },
      {
        id: 'shared:mySpaces',
        group: 'goTo',
        label: t('collab:workspace.mySpaces'),
        icon: ArrowLeft,
        run: onExit,
      },
    );

    if (folderFilter !== null || tagFilter !== null) {
      entries.push({
        id: 'cmd:clearFilters',
        group: 'commands',
        label: t('common:palette.commands.clearFilters'),
        icon: PALETTE_ICONS.clearFilters,
        run: onClearFilters,
      });
    }

    if (canEditNow) {
      entries.push({
        id: 'shared:emptyTrash',
        group: 'commands',
        label: t('common:emptyTrash.title'),
        icon: Trash,
        run: () => {
          if (!canWrite()) return;
          if (trashedCount > 0) onRequestEmptyTrash();
          else flashToast(t('common:ninja.trashEmpty'));
        },
      });
    }

    // Open a random item strictly from this Shared Space's visible items.
    const randomPool = randomItemPool(sharedView, shownNotes, selectedId, isSharedNoteLocked);
    if (randomPool.length > 0) {
      const randomBookmark = sharedView === 'bookmarks';
      entries.push({
        id: 'shared:randomItem',
        group: 'commands',
        label: randomBookmark ? t('common:ninja.commands.randomBookmark') : t('common:ninja.commands.randomItem'),
        icon: Shuffle,
        run: () => {
          const pick = pickRandom(randomPool);
          if (!pick || !notesById.has(pick.id)) return;
          if (randomBookmark) {
            const url = bookmarkHttpUrl(parseLinkBody(pick.body).url);
            if (url) {
              void openExternal(url, { browser: true });
              return;
            }
          }
          onRevealNote(pick.id);
        },
      });
    }

    // Active shared markdown editor commands & toolbar actions (strictly 'shared' scope).
    if (activeIsMarkdown) {
      const sharedFind = getEditorCommand('find', 'shared');
      if (sharedFind) {
        entries.push({
          id: 'cmd:find',
          group: 'commands',
          label: t('common:palette.commands.find'),
          keys: keyText('find') || undefined,
          icon: PALETTE_ICONS.find,
          run: () => getEditorCommand('find', 'shared')?.(),
        });
      }
      if (canEditActiveMarkdown && getEditorCommand('findReplace', 'shared')) {
        entries.push({
          id: 'cmd:findReplace',
          group: 'commands',
          label: t('common:palette.commands.findReplace'),
          keys: keyText('findReplace') || undefined,
          icon: PALETTE_ICONS.findReplace,
          run: () => { if (canWrite()) getEditorCommand('findReplace', 'shared')?.(); },
        });
      }
      if (getEditorCommand('outline', 'shared')) {
        entries.push({
          id: 'cmd:outline',
          group: 'commands',
          label: t('common:palette.commands.outline'),
          keys: keyText('outline') || undefined,
          icon: PALETTE_ICONS.outline,
          run: () => getEditorCommand('outline', 'shared')?.(),
        });
      }
      if (canEditActiveMarkdown && getEditorCommand('insertDate', 'shared')) {
        entries.push({
          id: 'cmd:insertDate',
          group: 'commands',
          label: t('common:palette.commands.insertDate'),
          keys: keyText('insertDate') || undefined,
          icon: PALETTE_ICONS.insertDate,
          run: () => { if (canWrite()) getEditorCommand('insertDate', 'shared')?.(); },
        });
      }
      if (canEditActiveMarkdown && getEditorCommand('insertDateTime', 'shared')) {
        entries.push({
          id: 'cmd:insertDateTime',
          group: 'commands',
          label: t('common:palette.commands.insertDateTime'),
          keys: keyText('insertDateTime') || undefined,
          icon: PALETTE_ICONS.insertDateTime,
          run: () => { if (canWrite()) getEditorCommand('insertDateTime', 'shared')?.(); },
        });
      }
      if (canEditActiveMarkdown) {
        for (const action of getLiveEditorActions('shared')) {
          entries.push({
            id: `editor:${action.key}`,
            group: 'commands',
            label: action.label,
            icon: action.icon,
            run: () => { if (canWrite()) action.run(); },
          });
        }
      }
    }

    // Room-scoped New entries (respecting owner's enabled sections and write access).
    if (canEditNow) {
      const addFromMenu: typeof actions.addItem = (type, customPreset, initialDay, backfill, boardTemplate) => {
        if (!canWrite()) return;
        if (type === 'file') { onPickFiles(); return; }
        actions.addItem(type, customPreset, initialDay, backfill, boardTemplate);
      };
      for (const opt of buildSharedNewOptions(t, addFromMenu, allowedViews)) {
        const rows = opt.subpage ? opt.subpage.options.filter((s) => !s.searchOnly) : [opt];
        for (const row of rows) {
          entries.push({
            id: `shared:new:${row.key}`, group: 'new', label: row.label, glyph: row.icon,
            run: row.onSelect, inCreate: opt.group === 'vault' && row.key !== 'login',
          });
        }
      }
    }

    // Room-scoped Go-to sections (strictly this Space's allowed views + Pinned + Trash).
    if (allowedViews.has('home')) {
      entries.push({
        id: 'go:home',
        group: 'goTo',
        label: t('shell:tagsRail.allItems'),
        icon: PILLAR_GLYPHS.all,
        run: () => onSelectView('home'),
      });
    }
    for (const row of sidebarViewRows(tShell)) {
      if (row.key !== 'starred' && !allowedViews.has(row.key)) continue;
      entries.push({
        id: `go:${row.key}`,
        group: 'goTo',
        label: row.label,
        icon: row.icon,
        run: () => onSelectView(row.key),
      });
    }
    entries.push({
      id: 'go:trash',
      group: 'goTo',
      label: t('shell:pillars.trash'),
      icon: PILLAR_GLYPHS.trash,
      run: () => onSelectView('trash'),
    });

    return entries;
  };

  const actionsOf = (n: LocalNote): ContextMenuItem[] => {
    if (!visibleIds.has(n.id) || !notesById.has(n.id)) return [];
    const guardWrite = <Args extends unknown[]>(fn: (...args: Args) => void) =>
      (...args: Args) => { if (canWrite()) fn(...args); };
    return buildSharedItemMenu(
      {
        t,
        view: n.trashed === 1 ? 'trash' : 'home',
        readOnly: !canWrite(),
        folders,
        liveSelectedIds: EMPTY_SET,
        selectedNotes: [],
        selectionAllStarred: false,
        selectionAllLocked: false,
        exportsApi,
        clearSelection: NOOP,
        toggleSelected: NOOP,
        onOpenBookmark: (item) => {
          const url = bookmarkHttpUrl(parseLinkBody(item.body).url);
          if (url) void openExternal(url, { browser: true });
        },
        onCopyBookmarkUrl: actions.handleCopyBookmarkUrl,
        onSelectNote: onRevealNote,
        onToggleStar: guardWrite(actions.handleToggleStarItems),
        onToggleLocked: guardWrite(actions.handleToggleLockedItems),
        onDuplicateItems: guardWrite(actions.handleDuplicateItems),
        onOpenTagPicker: guardWrite(onOpenTagPicker),
        onOpenFolderPicker: guardWrite(onOpenFolderPicker),
        onMoveToFolder: guardWrite(actions.handleMoveItemsToFolder),
        onTrashItems: guardWrite(actions.handleTrashItems),
        onRestoreItems: guardWrite(actions.handleRestoreItems),
        onDeleteForeverItems: guardWrite(onRequestDeleteForever),
      },
      n,
      { alone: true },
    );
  };

  const handleCreateTag = (rawTag: string) => {
    const clean = normalizeTag(rawTag);
    if (!clean || !canWrite()) return;
    runAfterDraftLeave(() => {
      if (!canWrite()) return;
      let createdId = '';
      session.doc.transact(() => {
        const created = createCanonicalSharedItem(session.doc, defaultNewType, inheritedFolderId());
        createdId = created.id;
        updateSharedItemMeta(session.doc, created.id, { tags: [clean] });
      });
      if (createdId) openCreated(createdId);
    });
  };

  const handleCreateFolder = (name: string) => {
    if (!canWrite() || !name.trim()) return false;
    runAfterDraftLeave(() => {
      if (!canWrite()) return;
      actions.handleCreateFolder(name, null);
    });
  };

  const scopeViewLabel = sidebarViewRows(tShell).find((r) => r.key === sharedView)?.label;
  const scopeViewIcon = sidebarViewRows(tShell).find((r) => r.key === sharedView)?.icon
    ?? (sharedView === 'trash' ? PILLAR_GLYPHS.trash : PILLAR_GLYPHS.all);
  const searchScoped = Boolean(
    searchInputRef.current && (sharedView !== everythingView || folderFilter !== null || tagFilter !== null),
  );

  return (
    <Suspense fallback={null}>
      <QuickSwitcherLazy
        key={open.mount}
        isolated
        scopeBanner={{
          icon: <SharedSpaceGlyph icon={spaceIcon} size={15} />,
          name: spaceName,
          badge: !writable ? t('notes:noteRow.readOnly') : t('shell:spaces.sharedDefaultName'),
        }}
        placeholder={t('collab:sidebar.searchPlaceholder', { spaceName })}
        initialQuery={open.query}
        initialHelpId={open.helpId ?? undefined}
        notes={liveNotes}
        recentIds={recentList}
        titleOf={(n) => deriveDisplayTitle(n, isSharedNoteLocked(n))}
        sectionOf={sectionOf}
        canOpenInTab={false}
        onOpen={(n) => {
          if (!visibleIds.has(n.id) || !notesById.has(n.id)) return;
          onRevealNote(n.id);
        }}
        linkOf={(n) => (
          visibleIds.has(n.id) && notesById.has(n.id) && opensBookmarkOnClick(n, isSharedNoteLocked(n))
            ? bookmarkHttpUrl(parseLinkBody(n.body).url)
            : null
        )}
        onEditLink={(n) => {
          if (!visibleIds.has(n.id) || !notesById.has(n.id)) return;
          onRevealNote(n.id);
        }}
        sectionIcons={SETTINGS_SECTION_ICONS}
        listSearch={{
          scoped: searchScoped,
          section: scopeViewLabel,
          sectionIcon: scopeViewIcon,
          run: onSearchRun,
        }}
        commands={buildCommands}
        files={[]}
        filesSection={sidebarViewRows(tShell).find((r) => r.key === 'files')}
        onOpenFile={NOOP}
        quickAdd={writable && (allowedQuickAddTypes.size > 0 || Object.keys(makers).length > 0) ? {
          folders: folders.map((f) => ({ id: f.id, name: f.name })),
          spaces: false,
          allowedTypes: allowedQuickAddTypes,
          allowedParts: SHARED_QUICK_ADD_PARTS,
          plainAppend: true,
          isBoard: (n) => hasSharedXmlBoard(session.doc, n.id),
          alertsUnlocked: false,
          onCreate: createFromQuickAdd,
          onAppend: handleAppend,
          onAppendNew: handleAppendNew,
          makers,
        } : undefined}
        bodyOf={(n) => (isSharedNoteLocked(n) ? null : n.body)}
        currentItemId={selectedId ?? undefined}
        actionsOf={actionsOf}
        onGoToDay={allowedViews.has('calendar') ? (day) => void calendarPillar.openAt(day, { mark: true }) : undefined}
        onCountDays={allowedViews.has('calendar') && !isMobile ? (from, to) => void calendarPillar.openCount(from, to) : undefined}
        countBoth={calendarPillar.countBoth}
        daySection={sidebarViewRows(tShell).find((r) => r.key === 'calendar')}
        filters={{
          tags: tagCounts.tags,
          favoriteTags: EMPTY_FAVORITE_TAGS,
          folders,
          onTag: (tag) => onSelectTag(tag),
          onFolder: (id) => onSelectFolder(id),
          ...(writable ? { onCreateTag: handleCreateTag, onCreateFolder: handleCreateFolder } : {}),
          untagged: {
            count: tagCounts.untagged,
            label: tShell('tagsRail.untagged'),
            onPick: () => onSelectTag('__untagged__'),
          },
        }}
        textTools={{
          canInsert: canInsertText,
          onCopy: (text, message) => {
            void navigator.clipboard.writeText(text)
              .then(() => flashToast(message))
              .catch(() => flashToast(t('common:ninja.lorem.copyFailed'), 'danger'));
          },
          onInsert: (text) => {
            if (!canWrite()) return;
            insertEditorPlainText(text, insertTarget);
          },
          ...(writable && allowedViews.has('all')
            ? {
                onCreate: (text: string, title: string) => {
                  if (!canWrite() || !allowedViews.has('all')) return false;
                  runAfterDraftLeave(() => {
                    if (!canWrite()) return;
                    let createdId = '';
                    session.doc.transact(() => {
                      const created = createCanonicalSharedItem(session.doc, 'note', inheritedFolderId());
                      createdId = created.id;
                      updateSharedItemMeta(session.doc, created.id, { title, tags: inheritedTags() });
                      appendSharedXmlLines(session.doc, created.id, text.split('\n\n'), false);
                    });
                    if (createdId) openCreated(createdId);
                  });
                },
              }
            : {}),
        }}
        learn={shellCommands?.learn}
        onClose={onClose}
      />
    </Suspense>
  );
}
