import { isStandaloneType } from '../tasks/standaloneType';
import { taskTextOf } from '../tasks/standaloneProjection';
import { Suspense, type Dispatch, type SetStateAction, type RefObject } from 'react';
import { deriveDisplayTitle, isCheckIn, opensBookmarkOnClick } from '../notesViewUtils';
import { type View, VIEW_NOTE_TYPES } from '../views';
import { sidebarViewRows } from '../viewRows';
import { bookmarkHttpUrl, parseLinkBody, linkDomain } from '../linkBody';
import { SETTINGS_SECTION_ICONS } from './settingsCategories';
import { proUnlocked } from '../demo';
import { PILLAR_GLYPHS } from '../icons';
import { readOpenedFile } from '../markdownFolder/adapter';
import { beginFolderRead, openFailedText } from '../markdownFolder/fileAccess';
import { asWebAddress } from '../switcherQuery';
import { openBoxNoteMode, attachRemoteNinja, remoteNinjaClosed } from '../ninjaHost';
import { insertEditorPlainText } from '../editorCommands';
import { createNote, updateNote } from '../notesRepo';
import type { FileItem } from '../FilesList';
import type { LocalNote } from '../db';
import type { ContextMenuItem } from '../ContextMenu';
import type { PaletteEntry } from '../commandPalette';
import type { TFunction } from 'i18next';
import type { Authed } from './shellTypes';
import type { OpenedMarkdownDir, OpenedMarkdownFile } from '../markdownFolder/types';
import type { CanvasItemKind } from '../canvas/meta';
import type { VaultItemType } from '../vaultExpiry';
import type { useClipper } from './useClipper';
import type { useCalendarData } from './useCalendarData';
import { noteSpace, type SpaceId } from '../spaces';
import { isSoftKeyboardDevice } from '../softKeyboard';
import { SpaceGlyph } from '../SpaceSwitch';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useTagRail } from './useTagRail';
import type { useQuickAdd } from './useQuickAdd';
import type { useQuickSwitcher } from './useQuickSwitcher';

// Reuse the translated view labels across the whole result list and on each keystroke.
function itemSections(tShell: TFunction) {
  const views = sidebarViewRows(tShell);
  const byType = new Map(views.flatMap((row) => (VIEW_NOTE_TYPES[row.key] ?? []).map((type) => [type, row] as const)));
  return (n: LocalNote) => byType.get(n.type);
}

export function renderQuickSwitcher(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  tagRail: ReturnType<typeof useTagRail>;
  quickAddBag: ReturnType<typeof useQuickAdd>;
  quickSwitcherBag: ReturnType<typeof useQuickSwitcher>;
  switcherNotes: LocalNote[];
  otherSpaceNotes: LocalNote[];
  selectionMode: boolean;
  recentItems: () => string[];
  isNoteLocked: (n: LocalNote) => boolean;
  tShell: TFunction<"translation", undefined>;
  openInTab: (ids: string[]) => void;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  handleSelectView: (next: View) => Promise<void>;
  selectBookmarkForEdit: (id: string) => Promise<void>;
  auth: Authed;
  searchInputRef: RefObject<HTMLInputElement | null>;
  paletteEntriesRef: RefObject<() => PaletteEntry[]>;
  gatedNoteIds: () => Set<string>;
  fileItems: FileItem[];
  markdownDir: OpenedMarkdownDir | null;
  setMarkdownFile: Dispatch<SetStateAction<OpenedMarkdownFile | null>>;
  t: TFunction<"notes", undefined>;
  setPendingFileScroll: Dispatch<SetStateAction<{ noteId: string; uuid: string; rename?: boolean; } | null>>;
  handleNew: (vaultType?: VaultItemType, overrideView?: View, overrideFolderId?: string | null, overrideStarred?: boolean, template?: 'kanban' | 'matrix', titleOverride?: string, loginUrl?: string, skipEmptyReuse?: boolean, skipDefaultTemplate?: boolean, canvasKind?: CanvasItemKind) => Promise<string | undefined>;
  handleNewCanvas: (kind: CanvasItemKind, titleOverride?: string) => void;
  filesUploadRef: RefObject<HTMLInputElement | null>;
  handleNewContact: (name?: string) => void;
  handleQuickBookmark: (raw: string) => Promise<void>;
  handleNewBookmark: () => void;
  clipper: ReturnType<typeof useClipper>;
  buildNoteMenu: (n: LocalNote, opts?: { alone?: boolean; }) => ContextMenuItem[];
  calendar: ReturnType<typeof useCalendarData>['calendar'];
  isMobile: boolean;
  foldersUnlocked: boolean;
  handleSelectTag: (tag: string | null) => Promise<void>;
  handleSelectFolder: (id: string | null) => Promise<void>;
  handleCreateTag: (rawTag: string) => Promise<void>;
  handleCreateFolder: (name: string, parentId: string | null, space?: SpaceId) => string | null;
  inheritedTags: () => string[];
  inheritedFolderId: () => string | null | false;
  refresh: () => Promise<LocalNote[]>;
  pendingFocus: RefObject<"body" | "title" | null>;
  requestNoteFocus: (noteId: string) => void;
  helpMenuActions: { onHotkeys: () => void; onNinja: () => void; onQuickTasks: () => void; onQuickEvents: () => void; onExtension: () => void; onPlugins: () => void; onDownloads: () => void; onCommandLine: () => void; onImport: () => void; onFeedback: () => void; onRate: () => void; };
}) {
  const {
    shell, settingsBag, spacesBag, tagRail, quickAddBag, quickSwitcherBag, switcherNotes, otherSpaceNotes, selectionMode, recentItems, isNoteLocked,
    tShell, openInTab, revealNote, handleSelectView, selectBookmarkForEdit, auth, searchInputRef, paletteEntriesRef,
    gatedNoteIds, fileItems, markdownDir, setMarkdownFile, t, setPendingFileScroll, handleNew, handleNewCanvas,
    filesUploadRef, handleNewContact, handleQuickBookmark, handleNewBookmark, clipper, buildNoteMenu, calendar, isMobile,
    foldersUnlocked, handleSelectTag, handleSelectFolder, handleCreateTag, handleCreateFolder, inheritedTags,
    inheritedFolderId, refresh, pendingFocus, requestNoteFocus, helpMenuActions,
  } = args;
  const {
    quickSwitcherInTab, setSettingsCategory, setSettingsRow, setShowSettings, view, selectedTag, selectedFolder, setView,
    setSelectedTag, setSelectedFolder, setSearch, flashToast, setShowUpgrade, setDrawerOpen, setQuickSwitcherInTab,
  } = shell;
  const { userSettings, notes } = settingsBag;
  const { spacesOn, spaceFolderList, liveSpaces, viewSpace, filterSpace, inUse, setActiveSpace, spaceOfFolder, trackersVisible } = spacesBag;
  const { railTagCounts, favoriteTagsList } = tagRail;
  const { createFromQuickAdd, handleAppendFromQuickAdd, handleNewListFromQuickAdd } = quickAddBag;
  const {
    quickSwitcherQuery, quickSwitcherHelpId, QuickSwitcher, insertTarget, quickSwitcherMount, quickAddAt, quickSwitcherRemote,
    setQuickSwitcherQuery, setQuickSwitcherHelpId, setQuickAddAt, setQuickSwitcherMount, setQuickSwitcherRemote,
  } = quickSwitcherBag;
  return quickSwitcherQuery !== null && (
    <Suspense fallback={null}>
      <QuickSwitcher
        key={quickSwitcherMount}
        initialQuery={quickSwitcherQuery}
        initialHelpId={quickSwitcherHelpId ?? undefined}
        notes={switcherNotes}
        recentIds={recentItems()}
        titleOf={(n) => deriveDisplayTitle(n, isNoteLocked(n))}
        sectionOf={itemSections(tShell)}
        canOpenInTab
        forceNewTab={quickSwitcherInTab}
        onOpen={(n, inTab) => {
          const focus = () => { if (!isSoftKeyboardDevice()) requestNoteFocus?.(n.id); };
          if (!inTab) {
            focus();
            return revealNote(n);
          }
          const target = noteSpace(n, spaceOfFolder);
          const open = () => {
            focus();
            openInTab([n.id]);
          };
          if (filterSpace && target !== filterSpace) setActiveSpace(target, open);
          else open();
        }}
        linkOf={(n) => (opensBookmarkOnClick(n, isNoteLocked(n)) ? bookmarkHttpUrl(parseLinkBody(n.body).url) : null)}
        onEditLink={(n) => { void handleSelectView('bookmarks').then(() => selectBookmarkForEdit(n.id)); }}
        sectionIcons={SETTINGS_SECTION_ICONS}
        themes={{
          unlocked: proUnlocked(auth.isPro),
          customThemes: userSettings.customThemes,
          onLocked: () => {
            setSettingsCategory('design');
            setSettingsRow({ id: 'appearance.theme' });
            setShowSettings(true);
          },
        }}
        onOpenSetting={(entry) => {
          setSettingsCategory(entry.section);
          setSettingsRow(entry.isSection ? undefined : { id: entry.id, ...(entry.tab ? { tab: entry.tab } : {}) });
          setShowSettings(true);
        }}
        listSearch={
          // Always: "Search everything" opens All, which has the field. The
          // open section's own row needs the shared field (the Markdown
          // pane filters with a field of its own).
          {
                scoped:
                  // Home holds no items: a search there is a search of All.
                  !!searchInputRef.current && ((view !== 'home' && view !== 'dashboard') || selectedTag !== null || selectedFolder !== null),
                section: sidebarViewRows(tShell).find((r) => r.key === view)?.label,
                // The trash has no sidebar row; All with a filter draws All's icon.
                sectionIcon:
                  sidebarViewRows(tShell).find((r) => r.key === view)?.icon ??
                  (view === 'trash' ? PILLAR_GLYPHS.trash : PILLAR_GLYPHS.all),
                run: (q, everything) => {
                  // Everything is All with no tag or folder filter. The
                  // view changes in place, so the open item stays open.
                  if (everything || view === 'dashboard') {
                    setView('home');
                    setSelectedTag(null);
                    setSelectedFolder(null);
                  }
                  setSearch(q);
                  requestAnimationFrame(() => searchInputRef.current?.focus());
                },
          }
        }
        commands={() => paletteEntriesRef.current()}
        files={(() => {
          const gated = gatedNoteIds();
          return fileItems.filter((f) => !gated.has(f.noteId));
        })()}
        filesSection={sidebarViewRows(tShell).find((r) => r.key === 'files')}
        markdown={
          markdownDir
            ? {
                entries: markdownDir.entries,
                section: sidebarViewRows(tShell).find((r) => r.key === 'markdown'),
              }
            : undefined
        }
        onOpenMarkdown={(e) => {
          // Read first, then set the file and the view together, as a
          // file opened from the OS does: a pane that mounts with no file
          // opens the folder's first one by itself.
          if (!markdownDir) return;
          const folder = markdownDir.ref;
          const current = beginFolderRead(folder);
          readOpenedFile(e.ref)
            .then((file) => {
              if (!current()) return;
              setMarkdownFile({ ...file, folder });
              void handleSelectView('markdown');
            })
            .catch((err) => { if (current()) flashToast(openFailedText(t, err)); });
        }}
        onOpenFile={(f) => {
          const parent = notes.find((n) => n.id === f.noteId);
          if (!parent) return;
          revealNote(parent);
          setPendingFileScroll({ noteId: f.noteId, uuid: f.uuid });
        }}
        quickAdd={{
          ...quickAddAt,
          folders: userSettings.folders.map((f) => ({ id: f.id, name: f.name })),
          spaces: spacesOn,
          alertsUnlocked: proUnlocked(auth.isPro),
          tasks: quickAddBag.taskPort ? {
            enabled: quickAddBag.taskPort.writable,
            groups: notes.filter(n => n.type === 'taskGroup' && !n.deleted && (!filterSpace || noteSpace(n, spaceOfFolder) === filterSpace)),
            spaceId: spacesBag.activeSpace,
            name: n => [spacesOn && spacesBag.spaceName(noteSpace(n, spaceOfFolder)), n.folderId &&
              userSettings.folders.find(f => f.id === n.folderId)?.name].filter(Boolean).join(' / '),
            add: quickAddBag.taskPort.capture,
            append: handleAppendFromQuickAdd,
            begin: () => quickAddBag.taskPort.begin('inbox'),
            // The box mirrors one field. Detach before dismissing it so
            // pn-ninja-close leaves this instance and its draft in place.
            resumeHere: quickSwitcherRemote ? () => {
              attachRemoteNinja(null);
              setQuickSwitcherRemote(false);
              remoteNinjaClosed();
            } : undefined,
          } : undefined,
          onUpgradeAlerts: () => setShowUpgrade({ trigger: 'alerts' }),
          onCreate: createFromQuickAdd,
          onAppend: (n, lines, asTasks) => void handleAppendFromQuickAdd(n, lines, asTasks),
          onAppendNew: handleNewListFromQuickAdd,
          // The New menu's other kinds, through the same calls it makes.
          makers: {
            kanban: (name) => {
              void handleSelectView('tasks');
              void handleNew(undefined, 'tasks', undefined, undefined, 'kanban', name);
            },
            matrix: (name) => {
              void handleSelectView('tasks');
              void handleNew(undefined, 'tasks', undefined, undefined, 'matrix', name);
            },
            mindmap: (name) => handleNewCanvas('mindmap', name),
            board: (name) => handleNewCanvas('board', name),
            drawing: (name) => handleNewCanvas('drawing', name),
            doodle: (name) => handleNewCanvas('doodle', name),
            // A web address is the login's address, and its site the name.
            login: (name) => {
              const url = asWebAddress(name);
              void handleSelectView('vault');
              void handleNew('login', 'vault', undefined, undefined, undefined, url ? linkDomain(url) : name, url ?? undefined);
            },
            file: () => {
              void handleSelectView('files');
              filesUploadRef.current?.click();
            },
            contact: (name) => handleNewContact(name),
            bookmark: (url) => (url ? void handleQuickBookmark(url) : handleNewBookmark()),
            clip: (url) => clipper.openClipWindow(url),
            // Only in the Ninja box: its note mode takes the text as the title line.
            ...(quickSwitcherRemote ? { writeNote: (text: string) => openBoxNoteMode(text) } : {}),
          },
        }}
        bodyOf={(n) => isNoteLocked(n) ? null : isStandaloneType(n.type) ? taskTextOf(n) : n.body}
        currentItemId={!selectionMode && !quickSwitcherInTab && !quickSwitcherRemote ? shell.selectedId ?? undefined : undefined}
        actionsOf={(n) => buildNoteMenu(n, { alone: true })}
        onGoToDay={(day) => void calendar.openAt(day, { mark: true })}
        // The counter lives on the large calendar, which a phone does not show.
        onCountDays={isMobile ? undefined : (from, to) => void calendar.openCount(from, to)}
        countBoth={calendar.countBoth}
        daySection={sidebarViewRows(tShell).find((r) => r.key === 'calendar')}
        filters={{
          tags: railTagCounts.tags,
          favoriteTags: new Set(favoriteTagsList.map(([tag]) => tag)),
          folders: foldersUnlocked ? spaceFolderList : [],
          // A pick sets the filter; it never clears it, as a second click
          // on an active sidebar row does.
          onTag: (tag) => void handleSelectTag(tag),
          onFolder: (id) => void handleSelectFolder(id),
          onCreateTag: (tag) => void handleCreateTag(tag),
          onCreateFolder: (name) => {
            const id = handleCreateFolder(name, null);
            if (!id) return false;
            void handleSelectFolder(id);
          },
          untagged: {
            count: railTagCounts.untagged,
            label: tShell('tagsRail.untagged'),
            onPick: () => void handleSelectTag('__untagged__'),
          },
        }}
        spaces={spacesOn ? {
          live: liveSpaces.map((s) => ({ id: s.id, name: s.name, glyph: <SpaceGlyph space={s.id} /> })),
          allGlyph: <SpaceGlyph space="all" />,
          open: viewSpace,
          tabs: inUse,
          onSwitch: setActiveSpace,
          others: trackersVisible ? otherSpaceNotes : otherSpaceNotes?.filter((n) => !isCheckIn(n)),
          spaceOf: (n) => noteSpace(n, spaceOfFolder),
          landsIn: (q) => quickAddBag.destination(q).space,
        } : undefined}
        remote={quickSwitcherRemote ? attachRemoteNinja : undefined}
        textTools={{
          canInsert: !!insertTarget,
          onCopy: (text, message) => {
            void navigator.clipboard.writeText(text)
              .then(() => flashToast(message))
              .catch(() => flashToast(t('common:ninja.lorem.copyFailed')));
          },
          onInsert: (text) => {
            insertEditorPlainText(text, insertTarget);
          },
          onCreate: (text, title) => {
            const folderId = inheritedFolderId();
            if (folderId === false) return false;
            void (async () => {
              const note = await createNote(title, text, inheritedTags(), false, 'note', folderId);
              await updateNote(note.id, { title });
              const fresh = (await refresh()).find((n) => n.id === note.id);
              pendingFocus.current = 'body';
              if (fresh) revealNote(fresh, { openBookmark: false });
              setDrawerOpen(false);
            })();
          },
        }}
        learn={{
          onOverview: helpMenuActions.onNinja,
          onQuickTasks: helpMenuActions.onQuickTasks,
          onQuickEvents: helpMenuActions.onQuickEvents,
        }}
        onClose={() => {
          setQuickSwitcherQuery(null);
          setQuickSwitcherHelpId(null);
          setQuickSwitcherInTab(false);
          setQuickAddAt(null);
          setQuickSwitcherMount((n) => n + 1);
          if (quickSwitcherRemote) {
            setQuickSwitcherRemote(false);
            remoteNinjaClosed();
          }
        }}
      />
    </Suspense>
  );
}
