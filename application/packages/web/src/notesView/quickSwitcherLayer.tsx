import { taskViewTabId, viewTabIdFor } from './tabTargets';
import { isStandaloneType } from '../tasks/standaloneType';
import { taskTextOf } from '../tasks/standaloneProjection';
import { Suspense, type Dispatch, type SetStateAction, type RefObject } from 'react';
import { deriveDisplayTitle, isCheckIn, opensBookmarkOnClick } from '../notesViewUtils';
import { type View } from '../views';
import { itemSectionLookup, sidebarViewRows } from '../viewRows';
import { bookmarkHttpUrl, parseLinkBody, linkDomain } from '../linkBody';
import { SETTINGS_SECTION_ICONS } from './settingsCategories';
import { proUnlocked } from '../demo';
import { CalendarBlank, CalendarDots, CheckCircle, CheckFat, CheckSquare, Kanban, NotePencil, PILLAR_GLYPHS, Tray, iconOpenInTab } from '../icons';
import { readOpenedFile } from '../markdownFolder/adapter';
import { beginFolderRead, openFailedText } from '../markdownFolder/fileAccess';
import { asWebAddress } from '../switcherQuery';
import { openBoxNoteMode, attachRemoteNinja, remoteNinjaClosed } from '../ninjaHost';
import { insertEditorPlainText } from '../editorCommands';
import { requestLeaveVaultEdit, runAfterDraftLeave } from '../editorMergeGuard';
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
import type { useTemplates } from '../templates/useTemplates';

const KEEP_SHARED_REMOTE_COMMANDS = new Set([
  'cmd:toggleSidebar', 'cmd:toggleTheme', 'cmd:syncNow', 'cmd:syncPause',
  'cmd:zoomIn', 'cmd:zoomOut', 'cmd:zoomReset', 'cmd:vimToggle',
  'feature:lorem', 'feature:generator', 'feature:vimKeys',
]);

function wrapMenuLeaveShared(items: ContextMenuItem[], runLeaving: (fn: () => void) => void): ContextMenuItem[] {
  return items.map((item) => {
    if (!('onSelect' in item)) return item;
    return {
      ...item,
      onSelect: () => runLeaving(item.onSelect),
      ...(item.submenu ? { submenu: wrapMenuLeaveShared(item.submenu, runLeaving) } : {}),
    };
  });
}

export function renderQuickSwitcher(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  tagRail: ReturnType<typeof useTagRail>;
  quickAddBag: ReturnType<typeof useQuickAdd>;
  quickSwitcherBag: ReturnType<typeof useQuickSwitcher>;
  switcherNotes: LocalNote[];
  spaceScope?: (n: LocalNote) => boolean;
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
  handleNew: (vaultType?: VaultItemType, overrideView?: View, overrideFolderId?: string | null, overrideStarred?: boolean, template?: 'kanban' | 'matrix' | 'spreadsheet', titleOverride?: string, loginUrl?: string, skipEmptyReuse?: boolean, skipDefaultTemplate?: boolean, canvasKind?: CanvasItemKind) => Promise<string | undefined>;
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
  templates?: ReturnType<typeof useTemplates>;
  inSharedSpace?: boolean;
  exitSharedSpace?: (() => void) | null;
  lockReady?: boolean;
}) {
  const {
    shell, settingsBag, spacesBag, tagRail, quickAddBag, quickSwitcherBag, switcherNotes, spaceScope, otherSpaceNotes, selectionMode, recentItems, isNoteLocked,
    tShell, openInTab, revealNote, handleSelectView, selectBookmarkForEdit, auth, searchInputRef, paletteEntriesRef,
    gatedNoteIds, fileItems, markdownDir, setMarkdownFile, t, setPendingFileScroll, handleNew, handleNewCanvas,
    filesUploadRef, handleNewContact, handleQuickBookmark, handleNewBookmark, clipper, buildNoteMenu, calendar, isMobile,
    foldersUnlocked, handleSelectTag, handleSelectFolder, handleCreateTag, handleCreateFolder, inheritedTags,
    inheritedFolderId, refresh, pendingFocus, requestNoteFocus, helpMenuActions, templates, inSharedSpace, exitSharedSpace, lockReady,
  } = args;
  const {
    quickSwitcherInTab, setSettingsCategory, setSettingsRow, setShowSettings, view, selectedTag, selectedFolder, setView,
    setSelectedTag, setSelectedFolder, setSearch, flashToast, setShowUpgrade, setDrawerOpen, setQuickSwitcherInTab,
  } = shell;
  const { userSettings, notes, shutViews } = settingsBag;
  const { spacesOn, spaceFolderList, liveSpaces, viewSpace, filterSpace, inUse, setActiveSpace, spaceOfFolder, trackersVisible, effectiveHiddenViews } = spacesBag;
  const { railTagCounts, favoriteTagsList } = tagRail;
  const { createFromQuickAdd, handleAppendFromQuickAdd, handleNewListFromQuickAdd } = quickAddBag;
  const {
    quickSwitcherQuery, quickSwitcherHelpId, QuickSwitcher, insertTarget, quickSwitcherMount, quickAddAt, quickSwitcherRemote,
    setQuickSwitcherQuery, setQuickSwitcherHelpId, setQuickAddAt, setQuickSwitcherMount, setQuickSwitcherRemote,
  } = quickSwitcherBag;
  // Only the invisible desktop box may run private actions from a Shared Space.
  return quickSwitcherQuery === null || (inSharedSpace && !quickSwitcherRemote) ? null :
    withPrivateActions(inSharedSpace, exitSharedSpace, runLeavingShared => (
    <Suspense fallback={null}>
      <QuickSwitcher
        key={quickSwitcherMount}
        initialQuery={quickSwitcherQuery}
        initialHelpId={quickSwitcherHelpId ?? undefined}
        notes={quickSwitcherInTab && !shutViews?.has('tasks') && !effectiveHiddenViews?.includes('tasks')
          ? (switcherNotes ?? []).concat((notes ?? []).filter(n => n.type === 'taskGroup' && !n.deleted && !n.trashed &&
            !n.archived && (!spaceScope || spaceScope(n)) && !isNoteLocked(n)))
          : switcherNotes}
        recentIds={recentItems()}
        titleOf={(n) => deriveDisplayTitle(n, isNoteLocked(n))}
        sectionOf={itemSectionLookup(tShell)}
        canOpenInTab
        forceNewTab={quickSwitcherInTab}
        onOpen={(n, inTab) => runLeavingShared(() => {
          const focus = () => { if (!isSoftKeyboardDevice()) requestNoteFocus?.(n.id); };
          if (!inTab && n.type !== 'taskGroup') {
            focus();
            revealNote(n);
            return;
          }
          const target = noteSpace(n, spaceOfFolder);
          const open = () => {
            if (n.type === 'taskGroup') {
              const id = taskViewTabId(`group/${n.id}`);
              if (id && !shutViews?.has('tasks')) openInTab([id]);
              return;
            }
            focus();
            openInTab([n.id]);
          };
          if (filterSpace && target !== filterSpace) setActiveSpace(target, open);
          else open();
        })}
        linkOf={(n) => (opensBookmarkOnClick(n, isNoteLocked(n)) ? bookmarkHttpUrl(parseLinkBody(n.body).url) : null)}
        onEditLink={(n) => runLeavingShared(() => { void handleSelectView('bookmarks').then(() => selectBookmarkForEdit(n.id)); })}
        sectionIcons={SETTINGS_SECTION_ICONS}
        themes={{
          unlocked: proUnlocked(auth.isPro),
          customThemes: userSettings.customThemes,
          onLocked: () => runLeavingShared(() => {
            setSettingsCategory('design');
            setSettingsRow({ id: 'appearance.theme' });
            setShowSettings(true);
          }),
        }}
        onOpenSetting={(entry) => runLeavingShared(() => {
          setSettingsCategory(entry.section);
          setSettingsRow(entry.isSection ? undefined : { id: entry.id, ...(entry.tab ? { tab: entry.tab } : {}) });
          setShowSettings(true);
        })}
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
                run: (q, everything) => runLeavingShared(() => {
                  // Everything is All with no tag or folder filter. The
                  // view changes in place, so the open item stays open.
                  if (everything || view === 'dashboard') {
                    setView('home');
                    setSelectedTag(null);
                    setSelectedFolder(null);
                  }
                  setSearch(q);
                  requestAnimationFrame(() => searchInputRef.current?.focus());
                }),
          }
        }
        commands={() => {
          const base = paletteEntriesRef.current();
          const withTabs = quickSwitcherInTab ? [
            ...base.map((entry) => {
              if (!entry.id.startsWith('go:')) return entry;
              const targetView = entry.id.slice(3) as View;
              if (shutViews?.has(targetView) || (targetView !== 'home' && effectiveHiddenViews?.includes(targetView))) return entry;
              const tabId = viewTabIdFor(targetView, quickAddBag.taskPort?.activeView);
              return tabId ? { ...entry, run: () => openInTab([tabId]) } : entry;
            }),
            ...(!shutViews?.has('tasks') && !effectiveHiddenViews?.includes('tasks') ? [
              { id: 'go:tasks:inbox', group: 'goTo' as const, label: tShell('standalone.inbox'), detail: tShell('tagsRail.tasks'), icon: Tray, run: () => openInTab(['view:tasks:inbox']) },
              { id: 'go:tasks:today', group: 'goTo' as const, label: tShell('backfillPopover.today'), detail: tShell('tagsRail.tasks'), icon: CalendarBlank, run: () => openInTab(['view:tasks:today']) },
              { id: 'go:tasks:scheduled', group: 'goTo' as const, label: tShell('standalone.scheduled'), detail: tShell('tagsRail.tasks'), icon: CalendarDots, run: () => openInTab(['view:tasks:scheduled']) },
              { id: 'go:tasks:all', group: 'goTo' as const, label: tShell('tasksList.allTasks'), detail: tShell('tagsRail.tasks'), icon: CheckFat, run: () => openInTab(['view:tasks:all']) },
              { id: 'go:tasks:completed', group: 'goTo' as const, label: t('editor:completedTasks.title'), detail: tShell('tagsRail.tasks'), icon: CheckCircle, run: () => openInTab(['view:tasks:completed']) },
              { id: 'go:tasks:boards', group: 'goTo' as const, label: tShell('standalone.boards'), detail: tShell('tagsRail.tasks'), icon: Kanban, run: () => openInTab(['view:tasks:boards']) },
              { id: 'go:tasks:legacy', group: 'goTo' as const, label: tShell('standalone.legacy'), detail: tShell('tagsRail.tasks'), icon: CheckSquare, run: () => openInTab(['view:tasks:legacy']) },
              { id: 'go:tasks:notes', group: 'goTo' as const, label: tShell('standalone.notes'), detail: tShell('tagsRail.tasks'), icon: NotePencil, run: () => openInTab(['view:tasks:notes']) },
            ] : []),
          ] : base;
          if (!inSharedSpace) return withTabs;
          return withTabs.map((entry) => {
            if (entry.stay || KEEP_SHARED_REMOTE_COMMANDS.has(entry.id) || (entry.id === 'cmd:lock' && lockReady)) {
              return entry;
            }
            return { ...entry, run: () => runLeavingShared(entry.run) };
          });
        }}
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
              runLeavingShared(() => {
                setMarkdownFile({ ...file, folder });
                void handleSelectView('markdown');
              });
            })
            .catch((err) => { if (current()) flashToast(openFailedText(t, err)); });
        }}
        onOpenFile={(f) => {
          const parent = notes.find((n) => n.id === f.noteId);
          if (!parent) return;
          runLeavingShared(() => {
            revealNote(parent);
            setPendingFileScroll({ noteId: f.noteId, uuid: f.uuid });
          });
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
            begin: () => runLeavingShared(() => quickAddBag.taskPort.begin('inbox')),
            // The box mirrors one field. Detach before dismissing it so
            // pn-ninja-close leaves this instance and its draft in place.
            resumeHere: quickSwitcherRemote ? () => runLeavingShared(() => {
              attachRemoteNinja(null);
              setQuickSwitcherRemote(false);
              remoteNinjaClosed();
            }) : undefined,
          } : undefined,
          onUpgradeAlerts: () => runLeavingShared(() => setShowUpgrade({ trigger: 'alerts' })),
          onCreate: (q, type) => {
            if (!inSharedSpace) return createFromQuickAdd(q, type);
            const run = () => {
              const res = createFromQuickAdd(q, type);
              if (res !== false) exitSharedSpace?.();
              return res;
            };
            return requestLeaveVaultEdit(() => { void run(); }) ? undefined : run();
          },
          onAppend: (n, lines, asTasks) => void handleAppendFromQuickAdd(n, lines, asTasks),
          onAppendNew: handleNewListFromQuickAdd,
          // The New menu's other kinds, through the same calls it makes.
          makers: {
            kanban: (name) => runLeavingShared(() => {
              void handleSelectView('tasks');
              void handleNew(undefined, 'tasks', undefined, undefined, 'kanban', name);
            }),
            matrix: (name) => runLeavingShared(() => {
              void handleSelectView('tasks');
              void handleNew(undefined, 'tasks', undefined, undefined, 'matrix', name);
            }),
            mindmap: (name) => runLeavingShared(() => handleNewCanvas('mindmap', name)),
            board: (name) => runLeavingShared(() => handleNewCanvas('board', name)),
            drawing: (name) => runLeavingShared(() => handleNewCanvas('drawing', name)),
            doodle: (name) => runLeavingShared(() => handleNewCanvas('doodle', name)),
            // A web address is the login's address, and its site the name.
            login: (name) => runLeavingShared(() => {
              const url = asWebAddress(name);
              void handleSelectView('vault');
              void handleNew('login', 'vault', undefined, undefined, undefined, url ? linkDomain(url) : name, url ?? undefined);
            }),
            file: () => runLeavingShared(() => {
              void handleSelectView('files');
              filesUploadRef.current?.click();
            }),
            contact: (name) => runLeavingShared(() => handleNewContact(name)),
            bookmark: (url) => runLeavingShared(() => { if (url) void handleQuickBookmark(url); else handleNewBookmark(); }),
            clip: (url) => runLeavingShared(() => clipper.openClipWindow(url)),
            // Only in the Ninja box: its note mode takes the text as the title line.
            ...(quickSwitcherRemote ? { writeNote: (text: string) => openBoxNoteMode(text) } : {}),
          },
        }}
        bodyOf={(n) => isNoteLocked(n) ? null : isStandaloneType(n.type) ? taskTextOf(n) : n.body}
        currentItemId={!selectionMode && !quickSwitcherInTab && !quickSwitcherRemote ? shell.selectedId ?? undefined : undefined}
        actionsOf={(n) => {
          if (n.type === 'taskGroup') {
            const id = taskViewTabId(`group/${n.id}`);
            return id ? [{ label: t('shell:contextMenu.openInTab'), icon: iconOpenInTab(),
              onSelect: () => runLeavingShared(() => openInTab([id])) }] : [];
          }
          const menu = buildNoteMenu(n, { alone: true });
          return inSharedSpace ? wrapMenuLeaveShared(menu, runLeavingShared) : menu;
        }}
        onGoToDay={(day) => runLeavingShared(() => { void calendar.openAt(day, { mark: true }); })}
        // The counter lives on the large calendar, which a phone does not show.
        onCountDays={isMobile ? undefined : (from, to) => runLeavingShared(() => { void calendar.openCount(from, to); })}
        countBoth={calendar.countBoth}
        daySection={sidebarViewRows(tShell).find((r) => r.key === 'calendar')}
        filters={{
          tags: railTagCounts.tags,
          favoriteTags: new Set(favoriteTagsList.map(([tag]) => tag)),
          folders: foldersUnlocked ? spaceFolderList : [],
          // A pick sets the filter; it never clears it, as a second click
          // on an active sidebar row does.
          onTag: (tag) => runLeavingShared(() => { void handleSelectTag(tag); }),
          onFolder: (id) => runLeavingShared(() => { void handleSelectFolder(id); }),
          onCreateTag: (tag) => runLeavingShared(() => { void handleCreateTag(tag); }),
          onCreateFolder: (name) => {
            const run = () => {
              const id = handleCreateFolder(name, null);
              if (!id) return false as const;
              if (inSharedSpace) exitSharedSpace?.();
              void handleSelectFolder(id);
            };
            if (!inSharedSpace) return run();
            return requestLeaveVaultEdit(() => { run(); }) ? undefined : run();
          },
          untagged: {
            count: railTagCounts.untagged,
            label: tShell('tagsRail.untagged'),
            onPick: () => runLeavingShared(() => { void handleSelectTag('__untagged__'); }),
          },
        }}
        spaces={spacesOn ? {
          live: liveSpaces.map((s) => ({ id: s.id, name: s.name, glyph: <SpaceGlyph space={s.id} /> })),
          allGlyph: <SpaceGlyph space="all" />,
          open: viewSpace,
          tabs: inUse,
          onSwitch: (space) => runLeavingShared(() => setActiveSpace(space)),
          others: trackersVisible ? otherSpaceNotes : otherSpaceNotes?.filter((n) => !isCheckIn(n)),
          spaceOf: (n) => noteSpace(n, spaceOfFolder),
          landsIn: (q) => quickAddBag.destination(q).space,
        } : undefined}
        remote={quickSwitcherRemote ? attachRemoteNinja : undefined}
        textTools={{
          canInsert: !inSharedSpace && !!insertTarget,
          onCopy: (text, message) => {
            void navigator.clipboard.writeText(text)
              .then(() => flashToast(message))
              .catch(() => flashToast(t('common:ninja.lorem.copyFailed')));
          },
          onInsert: (text) => {
            if (inSharedSpace) return;
            insertEditorPlainText(text, insertTarget);
          },
          onCreate: (text, title) => {
            const folderId = inheritedFolderId();
            if (folderId === false) return false;
            runLeavingShared(() => {
              void (async () => {
                const note = await createNote(title, text, inheritedTags(), false, 'note', folderId);
                await updateNote(note.id, { title });
                const fresh = (await refresh()).find((n) => n.id === note.id);
                pendingFocus.current = 'body';
                if (fresh) revealNote(fresh, { openBookmark: false });
                setDrawerOpen(false);
              })();
            });
          },
        }}
        onUseGalleryTemplate={templates ? (tpl) => runLeavingShared(() => {
          void templates.handleUseGalleryTemplate(tpl, {
            mode: 'create',
            ...(quickSwitcherInTab ? { onCreated: (id) => openInTab([id]) } : {}),
          });
        }) : undefined}
        learn={{
          onOverview: () => runLeavingShared(helpMenuActions.onNinja),
          onQuickTasks: () => runLeavingShared(helpMenuActions.onQuickTasks),
          onQuickEvents: () => runLeavingShared(helpMenuActions.onQuickEvents),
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
  ));
}

function withPrivateActions(shared: boolean | undefined, exit: (() => void) | null | undefined,
  content: (run: (action: () => void) => void) => React.JSX.Element) {
  return content(action => {
    if (!shared) return action();
    runAfterDraftLeave(() => { exit?.(); action(); });
  });
}
