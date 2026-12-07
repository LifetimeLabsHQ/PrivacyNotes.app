import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { lazyPart } from './chunkLoad';
import { appSizeSupported, DEFAULT_APP_ZOOM, applyAppZoom } from './appZoom';
import { usePopoverPosition } from './usePopoverPosition';
import { useIsSmallScreen } from './useIsMobile';
import { useTranslation } from 'react-i18next';
import { useEscapeToClose } from './useEscapeToClose';
import type { FormatBarBoardProps } from './FormatBarBoard';
import { useTheme, resetStyleAxes, resetThemeAxes, previewThemeSpace, hasSpaceThemeOverride } from './theme';
import { isLocalTruthOnly } from './localOnly';
import type { UpgradeTrigger } from './UpgradeModal';
import { proUnlocked } from './demo';
import { ListBullets, DotsThreeOutlineVertical, Eye, Brain, CheckSquare, Stack } from './icons';
import { activeSeasonalPromo, seasonalEffectForChoice, useSeasonalEffectEnabled } from './seasonalThemes';
import { useSpaces } from './SpacesContext';
import { defaultSpaceName, isDefaultSpaceName, validateSpaceName, type ResolvedSpace, type SpaceId, type SpareSpaceId, type SpaceView } from './spaces';
import { useLineNumbersPref } from './editorPrefs';
import type { CustomThemes } from './customThemes';
import type { CustomIcons } from './customIcons';
import type { ThemeBuilderTarget } from './notesView/useThemeBuilder';
import { ResetDefaultsButton, SETTINGS_HELP, SettingsTabStrip, settingsTabClass, SETTINGS_TRACK } from './settingsUI';
import { writeAutoLocation } from './autoLocation';
import { useOpenItemsInTabs } from './notesView/useOpenTabs';
import { useReopenLastOpen } from './notesView/listPlace';
import { faviconUrl } from './favicon';
import { resolveStartView, startViewRows } from './viewRows';
import type { View } from './views';
import { defaultSettings, type BindSetting } from './userSettings';
import { noteColorChoice, type NoteColorChoice } from './itemStyles';
import { NinjaIcon } from './NinjaIcon';
import type { AppearancePane, SheetSettings } from './appearanceSheet/types';
import { useThemePreviewGuard } from './appearanceSheet/useThemePreviewGuard';
import { useThemeGallery } from './appearanceSheet/useThemeGallery';
import { segmentButtons } from './appearanceSheet/segmentButtons';
import { designRows } from './appearanceSheet/designRows';
import { editorDisplayRows } from './appearanceSheet/editorDisplayRows';
import { editorBehaviorRows } from './appearanceSheet/editorBehaviorRows';
import { tasksCheckboxesRows } from './appearanceSheet/tasksCheckboxesRows';
import { listsGeneralRows } from './appearanceSheet/listsGeneralRows';
import { listsSidebarRows } from './appearanceSheet/listsSidebarRows';
import { listsSpacesRows, hideSpaceConfirm, spaceIconPicker } from './appearanceSheet/listsSpacesRows';
import { formatBarPane } from './appearanceSheet/formatBarPane';
import { quickPopover } from './appearanceSheet/quickPopover';
// These two stay last, as in the file before the split: the build names the
// chunk they share with the boot path after the last module it runs
// (`toolbarSettingsTab` in packages/web/bundle-baseline.json).
import { usePaneTab } from './settingsPaneTab';
import { clearToolbarTab, readToolbarTab } from './toolbarSettingsTab';

const NinjaGuideTab = lazyPart(() => import('./NinjaGuideTab').then((m) => m.NinjaGuideTab));

type Props = {
  isPro: boolean;
  /** Opens the upgrade window; no trigger means the theme pitch. */
  onOpenUpgrade: (trigger?: UpgradeTrigger) => void;
  onClose: () => void;
  /** Render inline as a settings pane (no popover chrome, no outside-click). */
  embedded?: boolean;
  /** Global notes layout, and its setter. */
  viewMode: 'auto' | 'list' | 'grid';
  onViewModeChange: (mode: 'auto' | 'list' | 'grid') => void;
  /** Default editor mode for note bodies, and its setter. */
  editorMode: 'formatted' | 'markdown';
  onEditorModeChange: (mode: 'formatted' | 'markdown') => void;
  /** The Format bar tab's board. Without it the tab is not shown. */
  formatBar?: FormatBarBoardProps;
  /** The synced settings the panes show and change, each as its value and
   *  its setter (`settingsBinder` in userSettings.ts): `lineSpacing` (the gap
   *  between two paragraphs), `nestedNumbers` (how a numbered list inside a
   *  numbered list counts, #689), `startView` (the view a cold start opens on,
   *  docs/internal/specs/start-view.md), `sinkCheckedTasks` (a ticked task
   *  moves below the open ones, in the editor and in Tasks), `taskConfetti`,
   *  `typedSymbols`, `linkSuggestions`, `confirmTrash`, `confirmArchive` and
   *  `spaces` (Personal and Work, docs/internal/specs/spaces.md). */
  bind: BindSetting;
  /** Views switched off in the sidebar, and item types switched out of the
   *  All list. Both also live behind the rail's own two icons - this is the
   *  same field shown twice, like View. Spec: docs/internal/specs/sidebar-views.md */
  hiddenViews: View[];
  hiddenInAll: View[];
  archivedInAll: boolean;
  onToggleHidden: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  /** The order of the sidebar rows (GitHub #621); [] is the stock order. */
  onViewOrderChange: (order: View[]) => void;
  /** How a note shows its folder, tag or own color: a background, an accent
   *  on its icon, or off. The same control the look picker shows.
   *  Spec: docs/internal/specs/note-color-style.md (section 3) */
  noteColors: NoteColorChoice;
  onNoteColorsChange: (next: NoteColorChoice) => void;
  /** Lists only: which of its three tabs opens. */
  initialTab?: string;
  /** Embedded only: which Settings entry this is. Design is the look,
   *  Editor is writing, Format bar is its board, Lists is finding things. */
  pane?: AppearancePane;
  /** Popover only: open Settings on one of the three panes, and on one row of
   *  it when `row` names a settings search id ("All themes" lands on the
   *  themes). */
  onOpenAll?: (pane: AppearancePane, row?: string) => void;
  /** Opens Settings > Plugins (the Smart connections link row). */
  onOpenPlugins?: () => void;
  /** Settings > Tasks > Ninja's door to Settings > Hotkeys > Ninja (all Ninja actions). */
  onOpenNinjaActions?: () => void;
  /** The color themes a person made, from the settings blob.
   *  Spec: docs/contrib/color-themes.md (section 6) */
  customThemes: CustomThemes;
  /** User-uploaded custom sidebar icons keyed by theme id. */
  themeIcons?: CustomIcons;
  /** Embedded pane only: save or delete a custom theme. */
  onCustomThemesChange?: (update: (prev: CustomThemes) => CustomThemes) => void;
  /** Embedded pane only: delete a custom theme's icon when the theme is deleted. */
  onThemeIconsChange?: (update: (prev: CustomIcons) => CustomIcons) => void;
  /** Embedded pane only: open the theme builder, empty, on a theme, or on a
   *  copy of one. */
  onOpenThemeBuilder?: (target: ThemeBuilderTarget) => void;
};

export type { AppearancePane };

export function AppearanceSheet({ isPro, onOpenUpgrade, onClose, embedded = false, viewMode, onViewModeChange, editorMode, onEditorModeChange, formatBar, bind, hiddenViews, hiddenInAll, archivedInAll, onToggleHidden, onViewOrderChange, noteColors, onNoteColorsChange, initialTab, pane = 'design', onOpenAll, onOpenPlugins, onOpenNinjaActions, customThemes, themeIcons, onCustomThemesChange, onThemeIconsChange, onOpenThemeBuilder }: Props) {
  const isPhone = useIsSmallScreen();
  const { value: lineSpacing, onChange: onLineSpacingChange } = bind('lineSpacing');
  const { value: nestedNumbers, onChange: onNestedNumbersChange } = bind('nestedNumbers');
  const { value: pageNumbers, onChange: onPageNumbersChange } = bind('pageNumbers');
  const { value: startView, onChange: onStartViewChange } = bind('startView');
  const { value: sinkCheckedTasks, onChange: onSinkCheckedTasksChange } = bind('sinkCheckedTasks');
  const { value: groupCheckedTasks, onChange: onGroupCheckedTasksChange } = bind('groupCheckedTasks');
  const { value: taskConfetti, onChange: onTaskConfettiChange } = bind('taskConfetti');
  const { value: taskCheckboxEffects, onChange: onTaskCheckboxEffectsChange } = bind('taskCheckboxEffects');
  const { value: checkedTaskStyle, onChange: onCheckedTaskStyleChange } = bind('checkedTaskStyle');
  const { value: taskDoneStamp, onChange: onTaskDoneStampChange } = bind('taskDoneStamp');
  const { value: typedSymbols, onChange: onTypedSymbolsChange } = bind('typedSymbols');
  const { value: linkSuggestions, onChange: onLinkSuggestionsChange } = bind('linkSuggestions');
  const { value: confirmTrash, onChange: onConfirmTrashChange } = bind('confirmTrash');
  const { value: confirmArchive, onChange: onConfirmArchiveChange } = bind('confirmArchive');
  const { value: spaces, onChange: onSpacesChange } = bind('spaces');
  const settings: SheetSettings = {
    lineSpacing, onLineSpacingChange, nestedNumbers, onNestedNumbersChange, pageNumbers, onPageNumbersChange,
    startView, onStartViewChange, sinkCheckedTasks, onSinkCheckedTasksChange, groupCheckedTasks,
    onGroupCheckedTasksChange, taskConfetti, onTaskConfettiChange, taskCheckboxEffects, onTaskCheckboxEffectsChange,
    checkedTaskStyle, onCheckedTaskStyleChange, taskDoneStamp, onTaskDoneStampChange, typedSymbols,
    onTypedSymbolsChange, linkSuggestions, onLinkSuggestionsChange, confirmTrash, onConfirmTrashChange,
    confirmArchive, onConfirmArchiveChange, spaces, onSpacesChange,
  };
  const { t } = useTranslation(['settings', 'trackers']);
  // The table's row labels are the sidebar's own strings, so the pane and the
  // rail can never disagree in any language.
  const { t: tShell } = useTranslation('shell');
  // Which part of the embedded pane shows: Themes is the palette pair and the
  // mode, Text and layout (id `style`) is how text and panes are set, Lists
  // is what the lists hold. The footer popover has no tab strip - it renders
  // a subset of the first two. Spec: docs/internal/design/ui-patterns.md section 36

  const [startMenuOpen, setStartMenuOpen] = useState(false);
  // Lists has three tabs: General, Sidebar and All, and Spaces.
  const [listsTab, setListsTab] = usePaneTab<'general' | 'sidebar' | 'spaces'>(
    'lists',
    initialTab === 'sidebar' || initialTab === 'spaces' ? initialTab : 'general',
  );
  // Editor has two tabs: Display (how a note looks) and Behavior (what the
  // editor does). Tasks has two tabs: Checkboxes (behavior + special effects)
  // and Ninja (shared live quick-add & syntax guide).
  const [editorTab, setEditorTab] = usePaneTab<'display' | 'behavior'>(
    'editor',
    initialTab === 'behavior' ? 'behavior' : 'display',
  );
  const [tasksTab, setTasksTab] = usePaneTab<'checkboxes' | 'ninja'>(
    'tasks',
    initialTab === 'ninja' ? 'ninja' : 'checkboxes',
  );
  // The Toolbar pane's two bars: the note editor's and the drawing canvas's.
  // A gear names its side (toolbarSettingsTab.ts); it wins over the side
  // the window remembers, so each gear lands on its own bar.
  const [gearTab] = useState(readToolbarTab);
  const [barTab, setBarTab] = usePaneTab<'typing' | 'drawing'>('formatBar', gearTab ?? (initialTab === 'drawing' ? 'drawing' : 'typing'));
  useEffect(() => {
    if (!gearTab) return;
    setBarTab(gearTab);
    clearToolbarTab();
  }, [gearTab, setBarTab]);
  // The example starts closed: the pane already runs a long column of rows,
  // and a sample that is always open makes one group several times the height
  // of every other for a reader who never asked to see it. The first click on
  // either control above it opens it, because that click is the moment the
  // reader is asking what the option does.
  const [spacingExampleOpen, setSpacingExampleOpen] = useState(false);
  // The Note colors example, closed until asked for, like the one above; a
  // click on an option opens it.
  const [noteExampleOpen, setNoteExampleOpen] = useState(false);
  // The Nested numbers example, the same way.
  const [numbersExampleOpen, setNumbersExampleOpen] = useState(false);
  // The popover renders no example, so nothing there should arm one: the note
  // is still on screen behind it and is the better demonstration.
  const revealExample = () => {
    if (embedded) setSpacingExampleOpen(true);
  };
  const examples = { spacingExampleOpen, setSpacingExampleOpen, noteExampleOpen, setNoteExampleOpen, numbersExampleOpen, setNumbersExampleOpen };
  const startBtnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The popover opens above the Design button that opened it. Both footers
  // carry one and CSS hides the other, so the one with a box is the one on
  // screen. At the end of the desktop footer it lines up with the button's
  // end edge; at the start of the phone bar it centres on the screen, which
  // on a phone is nearly the full width anyway. A popover opened without a
  // button (a shortcut) falls back to the footer's end corner.
  const [trigger] = useState(() => (embedded ? null
    : [...document.querySelectorAll<HTMLElement>('[data-appearance-trigger]')].find((el) => el.getClientRects().length > 0) ?? null));
  const triggerRef = useRef(trigger);
  const triggerRect = trigger?.getBoundingClientRect();
  const centred = !!triggerRect && triggerRect.left + triggerRect.width / 2 < window.innerWidth / 2;
  const popPos = usePopoverPosition(!!trigger, triggerRef, panelRef, { gap: 8, align: 'end', shrink: true });
  const anchor = { panelRef, trigger, centred, popPos };
  const themeApi = useTheme();
  const { theme, lightTheme, darkTheme, themeSpace, setFavicons, setCopyFormat, setPasteFormat, setLinkModifier, setOpenReadOnly } = themeApi;
  const spacesApi = useSpaces();
  const { spaceSlots, isOn, renameSpace } = spacesApi;
  const spacesOn = spaces && proUnlocked(isPro);
  // Which space card is selected in Settings > Design (#948). Starts on the
  // open space when it already has its own theme, else All so single-theme
  // users change the whole app without touching the cards.
  const [editingSpace, setEditingSpace] = useState<SpaceView>(() => (hasSpaceThemeOverride(themeSpace) ? themeSpace : 'all'));
  useEffect(() => {
    if (editingSpace !== 'all' && !isOn(editingSpace)) setEditingSpace('all');
  }, [editingSpace, isOn]);
  const [renamingId, setRenamingId] = useState<SpaceId | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [iconPickerFor, setIconPickerFor] = useState<ResolvedSpace | null>(null);
  const [confirmHide, setConfirmHide] = useState<(ResolvedSpace & { id: SpareSpaceId }) | null>(null);

  useEscapeToClose(() => {
    setRenamingId(null);
    setRenameError(null);
  }, renamingId !== null);

  function commitSpaceRename(s: ResolvedSpace) {
    if (renamingId !== s.id) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      const fallback = defaultSpaceName(s.id, tShell);
      const checkDefault = validateSpaceName(fallback, spaceSlots, s.id, tShell);
      if (!checkDefault.ok) {
        setRenameError(tShell(checkDefault.error === 'reserved' ? 'spaces.nameReserved' : 'spaces.nameTaken'));
        return;
      }
      renameSpace(s.id, null);
      setRenamingId(null);
      setRenameError(null);
      return;
    }
    const check = validateSpaceName(trimmed, spaceSlots, s.id, tShell);
    if (!check.ok) {
      setRenameError(tShell(check.error === 'reserved' ? 'spaces.nameReserved' : 'spaces.nameTaken'));
      return;
    }
    renameSpace(s.id, isDefaultSpaceName(s.id, check.value, tShell) ? null : check.value);
    setRenamingId(null);
    setRenameError(null);
  }
  const spaceEdit = {
    spacesOn, editingSpace, setEditingSpace, renamingId, setRenamingId, renameDraft, setRenameDraft, renameError,
    setRenameError, commitSpaceRename, iconPickerFor, setIconPickerFor, confirmHide, setConfirmHide,
  };
  const prevThemeSpaceRef = useRef(themeSpace);
  useEffect(() => {
    if (prevThemeSpaceRef.current === themeSpace) return;
    prevThemeSpaceRef.current = themeSpace;
    setEditingSpace(hasSpaceThemeOverride(themeSpace) ? themeSpace : 'all');
  }, [themeSpace]);
  useLayoutEffect(() => {
    if (!embedded || pane !== 'design' || !spacesOn) {
      previewThemeSpace(null);
      return;
    }
    previewThemeSpace(editingSpace);
    return () => previewThemeSpace(null);
  }, [embedded, pane, spacesOn, editingSpace]);
  const lineNumbers = useLineNumbersPref();
  const seasonalEffectEnabled = useSeasonalEffectEnabled();
  const seasonalPromo = activeSeasonalPromo();
  const activeSeasonalEffect = seasonalEffectForChoice(theme === 'dark' ? darkTheme : lightTheme);
  // Its own store rather than an axis of useTheme(): a level is handed to the
  // webview under the page, not to a CSS variable on <html>, and keeping it
  // out of theme.ts keeps that module free of a native import on the boot
  // path. Spec: docs/internal/design-decisions.md (app zoom)
  const [openItemsInTabs, setOpenItemsInTabs] = useOpenItemsInTabs();
  const [reopenLastOpen, setReopenLastOpen] = useReopenLastOpen();
  const exampleFavicon = faviconUrl('google.com');
  const seasonal = { seasonalEffectEnabled, seasonalPromo, activeSeasonalEffect };
  const listPrefs = { startMenuOpen, setStartMenuOpen, startBtnRef, openItemsInTabs, setOpenItemsInTabs, reopenLastOpen, setReopenLastOpen, exampleFavicon };

  // The preview of a Pro theme on a free account, and its revert on close.
  const guard = useThemePreviewGuard({ isPro, embedded, onClose, themeApi, panelRef });
  const { savedThemesRef } = guard;

  // The theme cards, their menus and the search.
  const gallery = useThemeGallery({
    t, isPro, embedded, onOpenUpgrade, customThemes, themeIcons, onCustomThemesChange, onThemeIconsChange,
    onOpenThemeBuilder, themeApi, spaceEdit, guard,
  });

  // Each pane, and each Editor tab, resets exactly the rows it shows. The
  // device axes go back through their own setters; the synced ones go
  // through the same callbacks their rows use, so the defaults are read from
  // the settings blob's own and never copied.
  function resetDisplay() {
    const d = defaultSettings();
    resetStyleAxes();
    onLineSpacingChange(d.lineSpacing);
    onNestedNumbersChange(d.nestedNumbers);
    onPageNumbersChange(d.pageNumbers);
    onEditorModeChange(d.editorMode);
  }

  function resetBehavior() {
    const d = defaultSettings();
    setCopyFormat('markdown');
    setPasteFormat('formatted');
    setLinkModifier(false);
    setOpenReadOnly(false);
    onTypedSymbolsChange(d.typedSymbols);
    onLinkSuggestionsChange(d.linkSuggestions);
    onConfirmTrashChange(d.confirmTrash);
    onConfirmArchiveChange(d.confirmArchive);
    writeAutoLocation('note', false);
    writeAutoLocation('journal', false);
  }

  function resetCheckboxes() {
    const d = defaultSettings();
    onSinkCheckedTasksChange(d.sinkCheckedTasks);
    onGroupCheckedTasksChange(d.groupCheckedTasks);
    onTaskConfettiChange(d.taskConfetti);
    onTaskCheckboxEffectsChange(d.taskCheckboxEffects);
    onCheckedTaskStyleChange(d.checkedTaskStyle);
    onTaskDoneStampChange(d.taskDoneStamp);
  }

  function resetThemes() {
    const d = defaultSettings();
    resetThemeAxes();
    setEditingSpace('all');
    if (appSizeSupported()) applyAppZoom(DEFAULT_APP_ZOOM);
    onNoteColorsChange(noteColorChoice(d.tintNotes, d.noteColorStyle));
    savedThemesRef.current = { light: 'default', dark: 'default' };
  }

  function resetLists() {
    const d = defaultSettings();
    // A local-only vault's default is off (#862), as createLocalVault sets it.
    setFavicons(!isLocalTruthOnly());
    onStartViewChange(d.startView);
    onViewModeChange(d.viewMode);
    setOpenItemsInTabs(true);
    setReopenLastOpen(true);
    for (const v of hiddenViews) onToggleHidden('hiddenViews', v);
    for (const v of hiddenInAll) onToggleHidden('hiddenInAll', v);
    if (archivedInAll) onToggleHidden('hiddenInAll', 'archive');
    onViewOrderChange([]);
  }

  const segments = segmentButtons({ t, embedded, noteColors, onNoteColorsChange, revealExample, themeApi, settings, examples, gallery });

  // ---- Embedded: compact setting rows ------------------------------------
  // One row per setting: from lg up, label + helper on the left and the
  // control right-aligned; below lg every row stacks instead. Row labels
  // replace section eyebrows here; the footer popover below keeps its own
  // stacked layout because w-80 has no room for a label column.
  // Spec: docs/internal/design/ui-patterns.md section 36 (compact setting rows)
  if (embedded) {
    // Below lg (where the shell is the push stack) every row stacks: label
    // and helper, then the control full-width beneath. Above lg it is one
    // line with the control right-aligned. Stacking ALL of them rather than
    // letting each row wrap when it happens to run out of room is the point:
    // which rows wrapped used to change with the pane width (three of six at
    // 400px, five of six at 341px), so the list read as arbitrary.
    const rowLayout =
      'flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-x-5 lg:gap-y-2';
    const row = `${rowLayout} py-3`;
    const track = SETTINGS_TRACK;
    // A helper that only EXPLAINS its control (what Auto does, what the two
    // editor modes mean) is desktop-only: the options largely carry it, and
    // at the push-stack width these were what pushed the pane into a scroll.
    // A helper that states a FACT you cannot see from the control (text size
    // and website icons are device-local, icons pass through our proxy)
    // stays at every width - mobile is where those matter most.
    const helpExplain = `${SETTINGS_HELP} mt-0.5 hidden lg:block`;
    // Offered start views, and the one chosen. A view switched off in the
    // table below is not offered, and a stored choice that points at one
    // reads back as All, so the two settings cannot contradict each other.
    const startRows = startViewRows(tShell, hiddenViews);
    const startRow = startRows.find((r) => r.key === resolveStartView(startView, hiddenViews));
    const layout = { row, track, helpExplain };
    const themeRows = designRows({ t, isPro, noteColors, layout, themeApi, spacesApi, examples, spaceEdit, gallery, segments, seasonal });
    const displayRows = editorDisplayRows({ t, embedded, editorMode, onEditorModeChange, lineNumbers, layout, themeApi, settings, examples, segments });
    const behaviorRows = editorBehaviorRows({ t, isPro, onOpenPlugins, layout, themeApi, settings });
    const checkboxesRows = tasksCheckboxesRows({ t, resetCheckboxes, settings });
    const generalRows = listsGeneralRows({ t, viewMode, onViewModeChange, startRows, startRow, layout, themeApi, settings, listPrefs });
    const sidebarRows = listsSidebarRows({ t, hiddenViews, hiddenInAll, archivedInAll, onToggleHidden, onViewOrderChange });
    const spacesRows = listsSpacesRows({ t, tShell, isPro, onOpenUpgrade, spacesApi, settings, spaceEdit, guard });

    if (pane === 'formatBar') return formatBarPane({ t, isPro, formatBar, barTab, setBarTab });
    const tasksNinjaPane = (
      <Suspense fallback={null}>
        <NinjaGuideTab setting="tasks.ninja" onOpenAllActions={onOpenNinjaActions} />
      </Suspense>
    );
    const rows = pane === 'design' ? themeRows
      : pane === 'editor' ? (editorTab === 'behavior' ? behaviorRows : displayRows)
      : pane === 'tasks' ? (tasksTab === 'ninja' ? tasksNinjaPane : checkboxesRows)
      : listsTab === 'sidebar' ? sidebarRows
      : listsTab === 'spaces' ? spacesRows : generalRows;
    const tab = <T extends string>(id: T, current: T, pick: (id: T) => void, label: string, icon: ReactNode) =>
      ({ id, label, icon, on: current === id, pick: () => pick(id) });
    const tabs = pane === 'lists'
      ? { label: t('notes:settings.listsLabel'), items: [
          tab('general', listsTab, setListsTab, t('appearance.listsTabGeneral'), <ListBullets aria-hidden="true" />),
          tab('sidebar', listsTab, setListsTab, t('appearance.listsTabSidebar'), <DotsThreeOutlineVertical aria-hidden="true" />),
          tab('spaces', listsTab, setListsTab, t('appearance.spacesTitle'), <Stack aria-hidden="true" />),
        ] }
      : pane === 'editor'
        ? { label: t('notes:settings.editorLabel'), items: [
            tab('display', editorTab, setEditorTab, t('appearance.editorTabDisplay'), <Eye aria-hidden="true" />),
            tab('behavior', editorTab, setEditorTab, t('appearance.editorTabBehavior'), <Brain aria-hidden="true" />),
          ] }
        : pane === 'tasks'
          ? { label: t('shell:tagsRail.tasks'), items: [
              tab('checkboxes', tasksTab, setTasksTab, t('appearance.checkboxesTitle'), <CheckSquare aria-hidden="true" />),
              tab('ninja', tasksTab, setTasksTab, t('settings:ninjaGuide.tasksTab'), <NinjaIcon />),
            ] }
          : null;
    const reset = pane === 'design' ? resetThemes
      : pane === 'editor' ? (editorTab === 'behavior' ? resetBehavior : resetDisplay)
      : pane === 'tasks' ? resetCheckboxes
      : resetLists;
    const isTasksCheckboxes = pane === 'tasks' && tasksTab === 'checkboxes';
    const hideBottomReset = pane === 'tasks' || (pane === 'lists' && listsTab === 'spaces');
    return (
      <div className="flex-1 min-h-0 flex flex-col text-pn">
        {tabs && (
          <SettingsTabStrip role="tablist" aria-label={tabs.label} className="shrink-0 px-4 sm:px-6">
            {tabs.items.map((tb) => (
              <button key={tb.id} type="button" data-setting={`${pane}.${tb.id}`} role="tab" aria-selected={tb.on}
                onClick={tb.pick} className={settingsTabClass(tb.on)}>
                {tb.icon}
                <span>{tb.label}</span>
              </button>
            ))}
          </SettingsTabStrip>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
          <div className={`px-6${pane === 'tasks' && tasksTab === 'ninja' ? '' : ' divide-y divide-divider'}${isTasksCheckboxes ? ' flex-1 flex flex-col' : ''}`}>{rows}</div>
          {!hideBottomReset && (
            <div className="px-6 pb-4">
              <ResetDefaultsButton key={`${pane}.${pane === 'editor' ? editorTab : ''}`} onReset={reset} />
            </div>
          )}
        </div>
        {hideSpaceConfirm({ tShell, spacesApi, spaceEdit })}
        {spaceIconPicker({ spacesApi, spaceEdit })}
      </div>
    );
  }

  return quickPopover({ t, isPro, isPhone, onOpenAll, themeApi, guard, gallery, segments, seasonal, anchor });
}
