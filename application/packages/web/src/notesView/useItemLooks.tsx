import { useRef, useMemo, useCallback } from 'react';
import { subtreeIds, UNFILED_ID } from '../folders';
import type { UserSettings } from '../userSettings';
import { proUnlocked } from '../demo';
import { importTagColors, resolveNoteLook, resolveItemColorSource, noteOwnColor, type NoteOwnColor, setItemLook, noteLookKey } from '../itemStyles';
import { type TemplateTargetType, readTemplateMeta } from '../templates/templateMeta';
import type { NewMenuOption } from '../NewButton';
import { readDefaultTemplateId } from '../templates/defaultTemplates';
import { dayAtNoon } from '../MonthGrid';
import { ClipboardText, Plus } from '../icons';
import type { Authed } from './shellTypes';
import type { LocalNote } from '../db';
import type { TFunction } from 'i18next';
import type { useCalendarPillar } from './useCalendarPillar';
import type { useTemplates } from '../templates/useTemplates';
import type { useShellState } from './useShellState';

/**
 * How items look: the chip filter, colors and tints, the note's own color, and the labels of the list header.
 */
export function useItemLooks(args: {
  shell: ReturnType<typeof useShellState>;
  handleSelectTag: (tag: string | null) => Promise<void>;
  handleSelectFolder: (id: string | null) => Promise<void>;
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  auth: Authed;
  selected: LocalNote | null;
  folderNames: Map<string, string>;
  t: TFunction<"notes", undefined>;
  templateNotes: LocalNote[];
  calendar: ReturnType<typeof useCalendarPillar>;
  templates: ReturnType<typeof useTemplates>;
}) {
  const {
    shell, handleSelectTag, handleSelectFolder, userSettings, mutateSettings, auth, selected, folderNames, t, templateNotes,
    calendar, templates,
  } = args;
  const { selectedFolder, selectedTag, view } = shell;
  // Trash view header renders as a red trash icon (no word) - see the
  // notesList block below. All other views use a plain text label.
  // The active folder is NOT part of the label: it renders as a
  // dismissable chip under the title row (NotesList), so the view name
  // and a long folder name never compete for one truncating line.
  // Folder id -> name for the chip each row and tile draws beside its tags.
  // Memoized on the folder array so a keystroke in the search box does not
  // hand every visible chip a new context value.
  // A click on a row's folder or tag chip filters like the sidebar does.
  // Stable through a ref so the memoized rows keep their props; null in
  // selection mode, where a chip click selects the row. Spec: issue #333.
  const chipFilterRef = useRef({ tag: handleSelectTag, folder: handleSelectFolder });
  chipFilterRef.current = { tag: handleSelectTag, folder: handleSelectFolder };
  const chipFilter = useMemo(() => ({
    tag: (tag: string) => void chipFilterRef.current.tag(tag),
    folder: (id: string) => void chipFilterRef.current.folder(id),
  }), []);
  // The units a check-in row prints its numbers in, with a stable identity
  // so the memoized rows re-render only when a unit changes.
  const { weightUnit, waterUnit, caffeineUnit, bloodGlucoseUnit } = userSettings.trackerSettings;
  const checkInUnits = useMemo(() => ({ weightUnit, waterUnit, caffeineUnit, bloodGlucoseUnit }), [weightUnit, waterUnit, caffeineUnit, bloodGlucoseUnit]);
  // The Subfolders switch beside the folder chip, offered only while the open
  // folder has a subfolder to include. Spec: docs/internal/specs/folder-subfolders.md (D3)
  const subfoldersSwitch = useMemo(
    () => (selectedFolder && userSettings.folders.some((f) => f.parentId === selectedFolder)
      ? {
          on: userSettings.includeSubfolders,
          onToggle: () => mutateSettings((prev) => ({ ...prev, includeSubfolders: !prev.includeSubfolders })),
        }
      : null),
    [selectedFolder, userSettings.folders, userSettings.includeSubfolders, mutateSettings],
  );
  // Every folder and tag glyph reads its look from here, deep inside
  // components that never see the settings.
  // Spec: docs/internal/specs/folder-tag-icons.md (section 7)
  // The list's filter lends its color to every note in it (resolveItemColor).
  const colorFilter = useMemo(
    () => ({
      tag: selectedTag,
      folderId: selectedFolder,
      folderIds: selectedFolder ? subtreeIds(userSettings.folders, selectedFolder) : new Set<string>(),
    }),
    [selectedTag, selectedFolder, userSettings.folders],
  );
  const handleCustomIconsChange = useCallback(
    (updater: (prev: UserSettings['customIcons']) => UserSettings['customIcons']) => {
      mutateSettings((prev) => {
        const customIcons = updater(prev.customIcons);
        return customIcons === prev.customIcons ? prev : { ...prev, customIcons };
      });
    },
    [mutateSettings],
  );
  const looks = useMemo(
    () => ({
      styles: userSettings.itemStyles,
      customIcons: userSettings.customIcons,
      onCustomIconsChange: handleCustomIconsChange,
      tintNotes: userSettings.tintNotes,
      noteColorStyle: userSettings.noteColorStyle,
      filter: colorFilter,
      parents: new Map(userSettings.folders.map((f) => [f.id, f.parentId])),
    }),
    [userSettings.itemStyles, userSettings.customIcons, handleCustomIconsChange, userSettings.tintNotes, userSettings.noteColorStyle, colorFilter, userSettings.folders],
  );
  // The open note's background takes its color when the switch is on: its
  // first colored tag, else its folder. A layer over the pane's own surface,
  // never a replacement for it, so the theme still shows through.
  // Spec: docs/internal/specs/folder-tag-icons.md (sections 4.4 and 4.6)
  // An import's tag colors (Google Keep). Pro, like every look, and never
  // over a color the person already picked for that tag.
  const applyImportedTagColors = useCallback(
    (colors: Map<string, string>) => {
      if (!proUnlocked(auth.isPro)) return;
      mutateSettings((prev) => {
        const itemStyles = importTagColors(prev.itemStyles, colors);
        return itemStyles === prev.itemStyles ? prev : { ...prev, itemStyles };
      });
    },
    [auth.isPro, mutateSettings],
  );
  const noteLook = selected
    ? resolveNoteLook(
        selected.id,
        selected.tags,
        selected.folderId,
        userSettings.itemStyles,
        userSettings.tintNotes,
        userSettings.noteColorStyle,
        colorFilter,
      )
    : null;
  const noteTint = noteLook?.style === 'background' ? noteLook.color : null;
  // What the note menu's color row shows: the note's own pick, and the color
  // it would take without one, with where that color comes from.
  const noteColorInfo = useMemo(() => {
    if (!selected) return null;
    const source = userSettings.tintNotes
      ? resolveItemColorSource(selected.tags, selected.folderId, userSettings.itemStyles, colorFilter)
      : null;
    return {
      own: noteOwnColor(userSettings.itemStyles, selected.id),
      inherited: source
        ? {
            color: source.color,
            kind: source.kind,
            name: source.kind === 'folder' ? folderNames.get(source.id) ?? '' : source.id,
          }
        : null,
    };
  }, [selected, userSettings.itemStyles, userSettings.tintNotes, colorFilter, folderNames]);
  const setNoteColor = useCallback(
    (noteId: string, color: NoteOwnColor | null) => {
      mutateSettings((prev) => {
        const itemStyles = setItemLook(prev.itemStyles, noteLookKey(noteId), { color });
        return itemStyles === prev.itemStyles ? prev : { ...prev, itemStyles };
      });
    },
    [mutateSettings],
  );
  const activeFolderName = selectedFolder
    ? selectedFolder === UNFILED_ID
      ? t('shell:folders.unfiled')
      : userSettings.folders.find((f) => f.id === selectedFolder)?.name ?? null
    : null;
  // The title names the open pillar and nothing else. The tag used to take
  // it over, which is why a tag could not compose with a view: two filters
  // cannot share one truncating line. Both now ride the chip row instead.
  const listHeaderLabel =
    view === 'dashboard'
      ? t('shell:tagsRail.dashboard')
      : view === 'home'
      ? t('shell:tagsRail.allItems')
      : view === 'journal'
        ? t('shell:tagsRail.journals')
        : view === 'vault'
          ? t('shell:tagsRail.vault')
          : view === 'starred'
            ? t('shell:tagsRail.pinned')
            : view === 'archive'
              ? t('shell:tagsRail.archive')
              : view === 'calendar'
                ? t('shell:tagsRail.calendar')
                : view === 'drawings'
                  ? t('shell:tagsRail.drawings')
                  : t('shell:tagsRail.notes');

  const buildPillarTemplateOptions = (targetType: TemplateTargetType): NewMenuOption[] => {
    const defaultId = readDefaultTemplateId(userSettings.defaultTemplates, targetType);
    const matching = templateNotes
      .filter((tpl) => readTemplateMeta(tpl.trackers).targetType === targetType)
      .sort((a, b) => {
        if (a.id === defaultId) return -1;
        if (b.id === defaultId) return 1;
        return (a.title || '').localeCompare(b.title || '');
      });
    const useOpts = targetType === 'event'
      ? { overrides: { referenceDate: dayAtNoon(calendar.newDay()), openInCalendar: true } }
      : undefined;
    const rows: NewMenuOption[] = matching.slice(0, 5).map((tpl) => ({
      key: `template:${tpl.id}`,
      label: tpl.title.trim() || t('templates.untitled'),
      icon: <ClipboardText />,
      onSelect: () => void templates.handleUseTemplate(tpl, useOpts),
    }));
    rows.push({
      key: `template:browse:${targetType}`,
      label: matching.length > 0 ? t('templates.browseAll') : t('templates.title'),
      icon: <ClipboardText />,
      onSelect: () => templates.setTemplatesModal({ mode: 'create', initialFilter: targetType }),
    });
    if (matching.length === 0) {
      rows.push({
        key: `template:new:${targetType}`,
        label: t('templates.newTemplate'),
        icon: <Plus />,
        onSelect: () => void templates.handleNewTemplate(targetType),
      });
    }
    return rows;
  };
  return {
    chipFilter, checkInUnits, subfoldersSwitch, colorFilter, looks, applyImportedTagColors, noteLook, noteTint, noteColorInfo,
    setNoteColor, activeFolderName, listHeaderLabel, buildPillarTemplateOptions,
  };
}
