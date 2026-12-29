import { useMemo, useRef, type RefObject } from 'react';
import type { TFunction } from 'i18next';
import { COMMAND_PREFIX, type CommandPaletteContextValue, type PaletteEntry } from '../commandPalette';
import type { ContextMenuItem } from '../ContextMenu';
import type { LocalNote } from '../db';
import { isDemoMode, proUnlocked } from '../demo';
import { editorCommands, getLiveEditorActions } from '../editorCommands';
import { ClipboardText, Swap, Pause, PILLAR_GLYPHS, Play } from '../icons';
import { sweepLocalOnlyBlobGC } from '../imageGC';
import { activeLocale } from '../languages';
import { helpPath } from '../localeRoutes';
import { clearNeverSynced } from '../localOnly';
import { NINJA_DOORS, pickRandom, randomItemPool, type NinjaAction } from '../ninjaFeatures';
import { isOnCalendar, noteLinkName } from '../notesViewUtils';
import { openExternal } from '../openExternal';
import { openVaultReplace } from '../search/replaceDoor';
import { keyText } from '../shortcutMatch';
import { marketingHomeHref, siteHref } from '../siteLinks';
import { setSyncPaused } from '../syncPause';
import type { useTemplates } from '../templates/useTemplates';
import { textTermsMatcher } from '../textMatch';
import { PALETTE_COMMANDS, PALETTE_ICONS, type PaletteCommand, type PaletteRunner } from '../useKeyboardShortcuts';
import type { UserSettings } from '../userSettings';
import { hiddenAtZero, sidebarViewRows } from '../viewRows';
import { isViewShown, type View } from '../views';
import { vimPlatformOk } from '../vim/vimAllowed';
import { setVimKeys, vimKeysOn } from '../vim/vimPrefs';
import { VimDiamond } from '../vim/VimToggleControls';
import type { Authed } from './shellTypes';
import type { useCalendarData } from './useCalendarData';
import type { useCheckIn } from './useCheckIn';
import type { useDisplayNotes } from './useDisplayNotes';
import type { useListScope } from './useListScope';
import type { useNoteLists } from './useNoteLists';
import type { useQuickSwitcher } from './useQuickSwitcher';
import type { useSettingsDoors } from './useSettingsDoors';
import type { useShellState } from './useShellState';

/**
 * Command Palette entries, Ninja doors, and CommandPaletteContext value.
 * `buildNewList` and `homePool` are declared below this call in AuthenticatedView,
 * so they arrive via a call lambda and `getHomePool()` read only inside `paletteEntriesRef.current()`.
 */
export function usePaletteEntries(args: {
  shell: ReturnType<typeof useShellState>;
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
  selectedEditorMode: 'formatted' | 'markdown';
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
  buildNewList: (scope?: 'vaultKinds') => ContextMenuItem[];
  getHomePool: () => LocalNote[];
  trackersVisible: boolean;
  effectiveHiddenViews?: View[];
  inSharedSpace?: boolean;
}) {
  const {
    shell, noteLists, displayState, quickSwitcherBag, palette, t, tShell, railCounts, handleSelectView, auth,
    isNoteLocked, handleLockClick, selected, selectedEditorMode, runSync, handleEmptyTrash, selectionMode, handleSelectNote, templates,
    searchInputRef, userSettings, hiddenTypesInAll, openGraphWorkspace, openCalendarItem, openTrackerSettings, buildNewList,
    getHomePool, trackersVisible, effectiveHiddenViews, inSharedSpace,
  } = args;
  const {
    view, search, selectedId, setGeneratorMode, lockNote, syncPaused, flashToast, setSettingsCategory, setSettingsRow,
    setSettingsSolo, setShowSettings, setShowUpgrade,
  } = shell;
  const { listedNotes, trashedNotes, templateNotes } = noteLists;
  const { taskContainingNotes, displayNotes } = displayState;
  const { setQuickSwitcherQuery, setQuickSwitcherMount } = quickSwitcherBag;
  // The commands the quick switcher lists (commandPalette.ts): the commands
  // with their keys, a New entry per item type, and the sidebar sections.
  const paletteEntriesRef = useRef<() => PaletteEntry[]>(() => []);
  paletteEntriesRef.current = () => {
    const commandKey = (id: PaletteCommand) =>
      id === 'clearFilters' ? '' : keyText(id === 'help' ? 'help' : id);
    const commands: PaletteEntry[] = PALETTE_COMMANDS.filter((id) => (
      palette.available(id)
      && !(inSharedSpace && (id === 'moveToTrash' || id === 'closeTab' || id === 'nextTab' || id === 'previousTab'))
    )).map((id) => ({
      id: `cmd:${id}`,
      group: 'commands',
      label: t(`common:palette.commands.${id}`),
      keys: commandKey(id) || undefined,
      icon: PALETTE_ICONS[id],
      run: () => palette.run(id),
    }));
    commands.push({ id: 'cmd:replaceAcross', group: 'commands', label: t('notes:search.replaceAcross'), icon: Swap, pro: !auth.isPro, run: () => openVaultReplace() });
    const newRows = (scope?: 'vaultKinds'): PaletteEntry[] => buildNewList(scope).flatMap((it, i) =>
      // The palette searches its labels, so it takes the rows that are plain text.
      'onSelect' in it && typeof it.label === 'string'
        ? [{
            id: scope ? `new:vault:${i}` : `new:${i}`, group: 'new' as const, label: it.label, glyph: it.icon,
            run: it.onSelect, keys: it.shortcut, pro: it.pro, inCreate: !!scope,
          }]
        : [],
    );
    const created = [...newRows(), ...newRows('vaultKinds')];
    const activeHiddenViews = effectiveHiddenViews ?? userSettings.hiddenViews;
    const rows = sidebarViewRows(tShell).filter(
      (r) => isViewShown(r.key, activeHiddenViews, view) && !hiddenAtZero(r.key, railCounts[r.key], view),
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
    // Ninja's doors to the buried features (ninjaFeatures.ts): each action
    // says here when it is offered and what it runs.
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
      templatesGallery: { available: !inSharedSpace, run: () => templates.setTemplatesModal({ mode: 'create', initialTab: 'gallery' }) },
      lock: { available: true, run: handleLockClick },
      // Offered while the open note is protected and open.
      lockProtected: {
        available: Boolean(!inSharedSpace && selected && selected.pinProtected === 1 && !isNoteLocked(selected)),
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
      // Offered while the list on screen holds another item to open,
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
      vimToggle: {
        available: vimPlatformOk(),
        run: () => {
          if (!proUnlocked(auth.isPro)) {
            setShowUpgrade({ trigger: 'vim' });
            return;
          }
          // Match 2B: when the open note is in Formatted view, one Enter from
          // Ninja switches it to Markdown with Vim on instead of turning the
          // saved pref off first.
          if (selected && selectedEditorMode !== 'markdown' && editorCommands.markdownView) {
            if (!vimKeysOn()) setVimKeys(true);
            editorCommands.markdownView();
            return;
          }
          setVimKeys(!vimKeysOn());
        },
      },
    };
    const openPage = (path: string) =>
      openExternal(path === '/' ? marketingHomeHref() : siteHref(path === '/help' ? helpPath(activeLocale()) : path));
    const HIDDEN_TRACKER_DOOR_ENTRIES = new Set([
      'stats.wellness', 'stats.medication', 'stats.patterns', 'stats.moodTrend', 'stats.yearInPixels', 'import.wellness',
      'calendar.checkInReminder',
    ]);
    const doors: PaletteEntry[] = NINJA_DOORS.flatMap((door): PaletteEntry[] => {
      const { to } = door;
      if (!trackersVisible) {
        if (to.kind === 'tracker') return [];
        if (to.kind === 'settings' && (to.entry.startsWith('trackers.') || to.entry.startsWith('wellness.') || HIDDEN_TRACKER_DOOR_ENTRIES.has(to.entry))) {
          return [];
        }
      }
      if (door.id === 'feature:vimKeys' && !vimPlatformOk()) return [];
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
      const openNoteInFormatted = !!selected && selectedEditorMode !== 'markdown' && !!editorCommands.markdownView;
      const isVimDoor = door.id === 'cmd:vimToggle' || door.id === 'feature:vimKeys';
      const vimToggleOff = to.kind === 'action' && to.id === 'vimToggle' && vimKeysOn() && proUnlocked(auth.isPro) && !openNoteInFormatted;
      const label = resume ? t('common:ninja.commands.syncResume') : randomBookmark ? t('common:ninja.commands.randomBookmark') : vimToggleOff ? t('editor:vim.door.toggleOff') : t(door.label);
      return [{
        id: door.id,
        group: door.group,
        label,
        ...(door.id === 'cmd:vimToggle' ? { match: t('editor:vim.door.label') } : {}),
        ...(door.detail ? { detail: t(door.detail) } : {}),
        ...(isVimDoor ? { glyph: <VimDiamond size={18} /> } : { icon: resume ? Play : to.kind === 'action' && to.id === 'syncPause' ? Pause : door.icon }),
        ...(door.pro && !proUnlocked(auth.isPro) ? { pro: true } : {}),
        ...(door.inCreate ? { inCreate: true } : {}),
        run,
      }];
    });
    const editorActions: PaletteEntry[] = inSharedSpace
      ? []
      : getLiveEditorActions('private').map((action) => ({
          id: `editor:${action.key}`,
          group: 'commands',
          label: action.label,
          icon: action.icon,
          run: action.run,
        }));
    const canTemplateSource = !inSharedSpace && !!selected && view !== 'trash' && !isNoteLocked(selected) && (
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
    return [...doors.filter((d) => d.group === 'features'), ...commands, ...templateCommands, ...templateInsertEntries, ...editorActions, ...created, ...doors.filter((d) => d.group !== 'features'), ...templateCreateEntries, ...sections];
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
