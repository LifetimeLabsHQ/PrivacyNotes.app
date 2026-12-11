/**
 * The shared types of the Settings sheet (`AppearanceSheet.tsx`) and its
 * modules in this folder. The sheet builds each bundle once and hands whole
 * bundles to the sections, which take the names they use from them.
 */
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { useTheme } from '../theme';
import type { SpacesContextValue } from '../SpacesContext';
import type { ResolvedSpace, SpaceId, SpareSpaceId, SpaceView } from '../spaces';
import type { UserSettings } from '../userSettings';
import type { activeSeasonalPromo, seasonalEffectForChoice } from '../seasonalThemes';
import type { usePopoverPosition } from '../usePopoverPosition';
import type { faviconUrl } from '../favicon';
import type { startViewRows } from '../viewRows';

export type AppearancePane = 'design' | 'editor' | 'tasks' | 'formatBar' | 'lists';

/** The sheet's translator (`settings` first) and the sidebar's own strings. */
export type SheetT = TFunction<['settings', 'trackers']>;
export type ShellT = TFunction<'shell'>;

/** The whole return of `useTheme()` and of `useSpaces()`. */
export type ThemeApi = ReturnType<typeof useTheme>;
export type SpacesApi = SpacesContextValue;

type SheetSettingKey =
  | 'lineSpacing' | 'nestedNumbers' | 'pageNumbers' | 'startView' | 'sinkCheckedTasks'
  | 'groupCheckedTasks' | 'taskConfetti' | 'taskCheckboxEffects' | 'checkedTaskStyle'
  | 'taskDoneStamp' | 'typedSymbols' | 'linkSuggestions' | 'confirmTrash' | 'confirmArchive' | 'confirmLeakCheck' | 'spaces';
/** The synced settings the panes show, each as its value and its setter
 *  (`lineSpacing` and `onLineSpacingChange`), as `bind` hands them out. */
export type SheetSettings = { [K in SheetSettingKey]: UserSettings[K] }
  & { [K in SheetSettingKey as `on${Capitalize<K>}Change`]: (next: UserSettings[K]) => void };

/** The class strings of a compact setting row (embedded panes only). */
export type RowLayout = { row: string; track: string; helpExplain: string };

/** The three examples a pane can open under a row. */
export type ExampleToggles = {
  spacingExampleOpen: boolean;
  setSpacingExampleOpen: Dispatch<SetStateAction<boolean>>;
  noteExampleOpen: boolean;
  setNoteExampleOpen: Dispatch<SetStateAction<boolean>>;
  numbersExampleOpen: boolean;
  setNumbersExampleOpen: Dispatch<SetStateAction<boolean>>;
};

/** Which space the Design pane edits, and the rename, icon and hide state of
 *  Lists > Spaces. */
export type SpaceEdit = {
  spacesOn: boolean;
  editingSpace: SpaceView;
  setEditingSpace: Dispatch<SetStateAction<SpaceView>>;
  renamingId: SpaceId | null;
  setRenamingId: Dispatch<SetStateAction<SpaceId | null>>;
  renameDraft: string;
  setRenameDraft: Dispatch<SetStateAction<string>>;
  renameError: string | null;
  setRenameError: Dispatch<SetStateAction<string | null>>;
  commitSpaceRename: (s: ResolvedSpace) => void;
  iconPickerFor: ResolvedSpace | null;
  setIconPickerFor: Dispatch<SetStateAction<ResolvedSpace | null>>;
  confirmHide: (ResolvedSpace & { id: SpareSpaceId }) | null;
  setConfirmHide: Dispatch<SetStateAction<(ResolvedSpace & { id: SpareSpaceId }) | null>>;
};

/** The seasonal theme of the moment and its ambient effect. */
export type SeasonalState = {
  seasonalEffectEnabled: boolean;
  seasonalPromo: ReturnType<typeof activeSeasonalPromo>;
  activeSeasonalEffect: ReturnType<typeof seasonalEffectForChoice>;
};

/** The device-local list choices of Lists > General. */
export type ListPrefs = {
  startMenuOpen: boolean;
  setStartMenuOpen: Dispatch<SetStateAction<boolean>>;
  startBtnRef: RefObject<HTMLButtonElement | null>;
  openItemsInTabs: boolean;
  setOpenItemsInTabs: (on: boolean) => void;
  reopenLastOpen: boolean;
  setReopenLastOpen: (on: boolean) => void;
  exampleFavicon: ReturnType<typeof faviconUrl>;
};

/** The start views on offer in Lists > General. */
export type StartRows = ReturnType<typeof startViewRows>;

/** Where the footer popover hangs: its panel, the button that opened it and
 *  the measured position. */
export type PopoverAnchor = {
  panelRef: RefObject<HTMLDivElement | null>;
  trigger: HTMLElement | null;
  centred: boolean;
  popPos: ReturnType<typeof usePopoverPosition>;
};
