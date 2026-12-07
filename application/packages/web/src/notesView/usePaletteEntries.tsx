import { useMemo, useRef, type RefObject } from 'react';
import type { TFunction } from 'i18next';
import { COMMAND_PREFIX, type CommandPaletteContextValue, type PaletteEntry } from '../commandPalette';
import type { ContextMenuItem } from '../ContextMenu';
import type { LocalNote } from '../db';
import { isDemoMode, proUnlocked } from '../demo';
import { getLiveEditorActions } from '../editorCommands';
import { ClipboardText, Pause, PILLAR_GLYPHS, Play } from '../icons';
import { sweepLocalOnlyBlobGC } from '../imageGC';
import { activeLocale } from '../languages';
import { helpPath } from '../localeRoutes';
import { clearNeverSynced } from '../localOnly';
import { NINJA_DOORS, pickRandom, randomItemPool, type NinjaAction } from '../ninjaFeatures';
import { isOnCalendar, noteLinkName } from '../notesViewUtils';
import { openExternal } from '../openExternal';
import { keyText } from '../shortcutMatch';
import { marketingHomeHref, siteHref } from '../siteLinks';
import { SpaceGlyph } from '../SpaceSwitch';
import { setSyncPaused } from '../syncPause';
import type { useTemplates } from '../templates/useTemplates';
import { textTermsMatcher } from '../textMatch';
import { PALETTE_COMMANDS, PALETTE_ICONS, type PaletteCommand, type PaletteRunner } from '../useKeyboardShortcuts';
import type { UserSettings } from '../userSettings';
import { hiddenAtZero, sidebarViewRows } from '../viewRows';
import { isViewShown, type View } from '../views';
import type { Authed } from './shellTypes';
import type { useCalendarData } from './useCalendarData';
import type { useCheckIn } from './useCheckIn';
import type { useDisplayNotes } from './useDisplayNotes';
import type { useListScope } from './useListScope';
import type { useNoteLists } from './useNoteLists';
import type { useQuickSwitcher } from './useQuickSwitcher';
import type { useSettingsDoors } from './useSettingsDoors';
import type { useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';

/**
 * Command Palette entries, Ninja doors, and CommandPaletteContext value.
 * `buildNewList` and `homePool` are declared below this call in AuthenticatedView,
 * so they arrive via a call lambda and `getHomePool()` read only inside `paletteEntriesRef.current()`.
 */
export function usePaletteEntries(args: {
  shell: ReturnType<typeof useShellState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  noteLists: ReturnType<typeof useNoteLists>;
  displayState: ReturnType<typeof useDisplayNotes>;
  quickSwitcherBag: ReturnType<typeof useQuickSwitcher>;
  palette: PaletteRunner;
  t: TFunction<'notes', undefined>;
  tShell: TFunction;
  railCounts: ReturnType<typeof useCalendarData>['railCounts'];
  handleSelectView: (next: View) => Promise<void>;
  auth: Authed;
  isNoteLocked: (n: LocalNote) => boolean;
  handleLockClick: () => void;
  selected: LocalNote | null;
  runSync: () => Promise<void>;
  handleEmptyTrash: () => void;
  selectionMode: boolean;
  handleSelectNote: (id: string) => Promise<void>;
  templates: ReturnType<typeof useTemplates>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  userSettings: UserSettings;
  hiddenTypesInAll: ReturnType<typeof useListScope>['hiddenTypesInAll'];
  openGraphWorkspace: ReturnType<typeof useSettingsDoors>['openGraphWorkspace'];
  openCalendarItem: (id: string, occurrence?: string) => void;
  openTrackerSettings: ReturnType<typeof useCheckIn>['openTrackerSettings'];
  buildNewList: () => ContextMenuItem[];
  getHomePool: () => LocalNote[];
}) {
  const {
    shell, spacesBag, noteLists, displayState, quickSwitcherBag, palette, t, tShell, railCounts, handleSelectView, auth,
    isNoteLocked, handleLockClick, selected, runSync, handleEmptyTrash, selectionMode, handleSelectNote, templates,
    searchInputRef, userSettings, hiddenTypesInAll, openGraphWorkspace, openCalendarItem, openTrackerSettings, buildNewList,
    getHomePool,
  } = args;
  const {
    view, search, selectedId, setGeneratorMode, lockNote, syncPaused, flashToast, setSettingsCategory, setSettingsRow,
    setSettingsSolo, setShowSettings,
  } = shell;
  const { spacesOn, viewSpace, setActiveSpace, liveSpaces } = spacesBag;
  const { listedNotes, trashedNotes, templateNotes } = noteLists;
  const { taskContainingNotes, displayNotes } = displayState;
  const { setQuickSwitcherQuery, setQuickSwitcherMount } = quickSwitcherBag;
  // The commands the quick switcher lists (commandPalette.ts): the commands
  // with their keys, a New entry per item type, and the sidebar sections.
  const paletteEntriesRef = useRef<() => PaletteEntry[]>(() => []);
  paletteEntriesRef.current = () => {
    const commandKey = (id: PaletteCommand) =>
      id === 'clearFilters' ? '' : keyText(id === 'help' ? 'help' : id);
    const commands: PaletteEntry[] = PALETTE_COMMANDS.filter((id) => palette.available(id)).map((id) => ({
      id: `cmd:${id}`,
      group: 'commands',
      label: t(`common:palette.commands.${id}`),
      keys: commandKey(id) || undefined,
      icon: PALETTE_ICONS[id],
      run: () => palette.run(id),
    }));
    const created: PaletteEntry[] = buildNewList().flatMap((it, i) =>
      // The palette searches its labels, so it takes the rows that are plain text.
      'onSelect' in it && typeof it.label === 'string'
        ? [{ id: `new:${i}`, group: 'new' as const, label: it.label, glyph: it.icon, run: it.onSelect, ...('shortcut' in it && it.shortcut ? { keys: it.shortcut } : {}) }]
        : [],
    );
    const rows = sidebarViewRows(tShell).filter(
      (r) => isViewShown(r.key, userSettings.hiddenViews, view) && !hiddenAtZero(r.key, railCounts[r.key], view),
    );
    // The trash has no sidebar row of its own, so it joins the list here:
    // the switcher is a way to every place.
    const trashRow = { key: 'trash' as View, label: t('shell:pillars.trash'), icon: PILLAR_GLYPHS.trash };
    const sections: PaletteEntry[] = [{ key: 'home' as View, label: t('shell:tagsRail.allItems'), icon: PILLAR_GLYPHS.all }, ...rows, trashRow].map((r) => ({
      id: `go:${r.key}`,
      group: 'goTo',
      label: r.label,
      icon: r.icon,
      run: () => void handleSelectView(r.key),
    }));
    // With Spaces on, every other live view is a place to go.
    // Spec: docs/internal/specs/spaces.md (section 6)
    const spaceRow: PaletteEntry[] = spacesOn
      ? [
          ...(viewSpace !== 'all'
            ? [{ id: 'space:all', group: 'goTo' as const, label: t('shell:spaces.switchToAll'), glyph: <SpaceGlyph space="all" />, run: () => setActiveSpace('all') }]
            : []),
          ...liveSpaces
            .filter((s) => s.id !== viewSpace)
            .map((s) => ({
              id: `space:${s.id}`,
              group: 'goTo' as const,
              label: t('shell:spaces.switchToSpace', { space: s.name }),
              glyph: <SpaceGlyph space={s.id} />,
              run: () => setActiveSpace(s.id),
            })),
        ]
      : [];
    // Ninja's doors to the buried features (ninjaFeatures.ts): each action
    // says here when it is offered and what it runs.
    // Spec: docs/internal/specs/ninja-features.md
    const signedIn = auth.status === 'authenticated' && !isDemoMode();
    // Home has no list of its own: it picks from what the All list shows.
    // Tasks picks from its items with tasks, the list the J and K keys walk.
    // The agenda is a window of days, so Calendar picks from every item on
    // the calendar, by the agenda's search on the title.
    const calendarMatch = view === 'calendar' && search.trim() ? textTermsMatcher(search.trim()) : null;
    const randomShown =
      view === 'dashboard' ? getHomePool().filter((n) => !hiddenTypesInAll.has(n.type))
      : view === 'tasks' ? taskContainingNotes
      : view === 'calendar' ? listedNotes.filter((n) => isOnCalendar(n, isNoteLocked) && (!calendarMatch || calendarMatch(noteLinkName(n, isNoteLocked(n)))))
      : displayNotes;
    const randomPool = randomItemPool(view, randomShown, selectedId, isNoteLocked);
    const ACTIONS: Record<NinjaAction, { available: boolean; run: () => void }> = {
      graph: { available: true, run: () => openGraphWorkspace({ lens: 'graph' }) },
      placesMap: { available: true, run: () => openGraphWorkspace({ lens: 'places' }) },
      passwordGenerator: { available: true, run: () => setGeneratorMode('default') },
      lorem: { available: true, run: () => setQuickSwitcherQuery('lorem ') },
      lock: { available: true, run: handleLockClick },
      // Offered while the open note is protected and open.
      lockProtected: {
        available: Boolean(selected && selected.pinProtected === 1 && !isNoteLocked(selected)),
        run: () => { if (selected) lockNote(selected.id); },
      },
      syncNow: { available: signedIn && !auth.localOnly && !syncPaused, run: () => void runSync() },
      syncPause: {
        available: signedIn && !auth.localOnly,
        run: () => {
          if (syncPaused) {
            void sweepLocalOnlyBlobGC(Date.now(), 0)
              .catch(() => {})
              .then(() => clearNeverSynced())
              .finally(() => setSyncPaused(false));
            return;
          }
          setSyncPaused(true);
        },
      },
      // Always offered, so it is found: an empty trash says so.
      emptyTrash: { available: true, run: () => (trashedNotes.length ? handleEmptyTrash() : flashToast(t('common:ninja.trashEmpty'))) },
      // Offered while the list on screen holds another item to open (#801),
      // and not while items are being selected: a row click selects there.
      randomItem: {
        available: randomPool.length > 0 && !selectionMode,
        run: () => {
          const pick = pickRandom(randomPool);
          if (!pick) return;
          // As a click on its row opens it: in Bookmarks that is the
          // website, and no other list puts a bookmark in the pool; in
          // Calendar the item opens in place of the month, with Back.
          if (view === 'calendar') openCalendarItem(pick.id);
          else void handleSelectNote(pick.id);
          // A pick deep in a long list sits far below the fold: bring its row
          // to the middle of the list once the list has drawn up to it.
          window.setTimeout(() => {
            document.querySelector(`[data-pane="list"] [data-item-id="${CSS.escape(pick.id)}"]`)?.scrollIntoView({ block: 'center' });
          }, 100);
        },
      },
    };
    const openPage = (path: string) =>
      openExternal(path === '/' ? marketingHomeHref() : siteHref(path === '/help' ? helpPath(activeLocale()) : path));
    const doors: PaletteEntry[] = NINJA_DOORS.flatMap((door): PaletteEntry[] => {
      const { to } = door;
      if (to.kind === 'action' && !ACTIONS[to.id].available) return [];
      const run =
        to.kind === 'action' ? ACTIONS[to.id].run
        : to.kind === 'tracker' ? () => openTrackerSettings(to.tab)
        : to.kind === 'page' ? () => openPage(to.path)
        // The registry loads on Enter: it is the settings search's, not the boot path's.
        : () => void import('../settingsSearch/registry').then(({ SETTING_ENTRIES }) => {
            const entry = SETTING_ENTRIES.find((e) => e.id === to.entry);
            if (!entry) return;
            setSettingsCategory(entry.section);
            setSettingsRow(entry.isSection ? undefined : { id: entry.id, ...(entry.tab ? { tab: entry.tab } : {}) });
            setSettingsSolo(false);
            setShowSettings(true);
          });
      const resume = to.kind === 'action' && to.id === 'syncPause' && syncPaused;
      // In Bookmarks the random pick opens a website, and its label says so.
      const randomBookmark = to.kind === 'action' && to.id === 'randomItem' && view === 'bookmarks';
      return [{
        id: door.id,
        group: door.group,
        label: resume ? t('common:ninja.commands.syncResume') : randomBookmark ? t('common:ninja.commands.randomBookmark') : t(door.label),
        ...(door.detail ? { detail: t(door.detail) } : {}),
        icon: resume ? Play : to.kind === 'action' && to.id === 'syncPause' ? Pause : door.icon,
        ...(door.pro && !proUnlocked(auth.isPro) ? { pro: true } : {}),
        ...(door.inCreate ? { inCreate: true } : {}),
        run,
      }];
    });
    const editorActions: PaletteEntry[] = getLiveEditorActions().map((action) => ({
      id: `editor:${action.key}`,
      group: 'commands',
      label: action.label,
      icon: action.icon,
      run: action.run,
    }));
    const canTemplateSource = !!selected && view !== 'trash' && !isNoteLocked(selected) && (
      selected.type === 'note' || selected.type === 'task' || selected.type === 'journal' || selected.type === 'event'
    );
    const canInsertIntoSelected = canTemplateSource && selected.locked !== 1;
    const templateCommands: PaletteEntry[] = [
      {
        id: 'cmd:templates',
        group: 'commands',
        label: t('templates.manageTemplates'),
        icon: ClipboardText,
        run: () => templates.setTemplatesModal({ mode: 'create' }),
      },
      ...(canTemplateSource ? [{
        id: 'cmd:saveAsTemplate',
        group: 'commands' as const,
        label: t('templates.saveCurrent'),
        icon: ClipboardText,
        run: () => void templates.handleSaveAsTemplate(selected),
      }] : []),
    ];
    const templateCreateEntries: PaletteEntry[] = templateNotes.map((tpl) => {
      const title = tpl.title.trim() || t('templates.untitled');
      const label = t('templates.newFrom', { name: title });
      return {
        id: `tpl:new:${tpl.id}`,
        group: 'new',
        label,
        match: `${label} ${title}`,
        icon: ClipboardText,
        run: () => void templates.handleUseTemplate(tpl),
      };
    });
    const templateInsertEntries: PaletteEntry[] = canInsertIntoSelected
      ? templateNotes.map((tpl) => {
          const title = tpl.title.trim() || t('templates.untitled');
          const label = t('templates.insertNamed', { name: title });
          return {
            id: `tpl:insert:${tpl.id}`,
            group: 'commands',
            label,
            match: `${label} ${title}`,
            icon: ClipboardText,
            run: () => void templates.handleInsertTemplate(tpl),
          };
        })
      : [];
    return [...doors.filter((d) => d.group === 'features'), ...commands, ...templateCommands, ...templateInsertEntries, ...editorActions, ...doors.filter((d) => d.group !== 'features'), ...created, ...templateCreateEntries, ...sections, ...spaceRow];
  };
  const paletteContext = useMemo<CommandPaletteContextValue>(
    () => ({
      searchInputRef,
      openCommands: (seed?: string) => {
        const clean = typeof seed === 'string' ? seed.trim() : '';
        setQuickSwitcherQuery(clean ? `${COMMAND_PREFIX} ${clean}` : COMMAND_PREFIX);
        setQuickSwitcherMount((n) => n + 1);
      },
      openSwitcher: () => setQuickSwitcherQuery(''),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return { paletteEntriesRef, paletteContext };
}
