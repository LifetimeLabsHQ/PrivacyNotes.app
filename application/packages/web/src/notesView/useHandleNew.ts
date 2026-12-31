import { requestLeaveVaultEdit } from '../editorMergeGuard';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { ViewTabId } from './tabTargets';
import type { TFunction } from 'i18next';
import { createCanvasPreset, serializeCanvas } from '../canvas/doc';
import type { CanvasItemKind } from '../canvas/meta';
import { reusableCheckInForDay } from '../checkIn';
import type { LocalNote } from '../db';
import { emptyDoodleBody } from '../doodle/doodleBody';
import { emptyDrawingBody } from '../drawing/scene';
import i18n from '../i18n';
import { kanbanEmptyBody, matrixEmptyBody } from '../kanbanLayout';
import { spreadsheetEmptyBody } from '../spreadsheet/spreadsheetLayout';
import { activeLocale } from '../languages';
import { makeNewItem, newDateTitle, newEventAlerts, newItemBody, newItemDates, newJournalTitle } from '../newItem';
import { getNote, updateNote } from '../notesRepo';
import { isNoteEmpty, journalTitle, toLocalIso, VAULT_EMPTY_BODIES } from '../notesViewUtils';
import type { Alert } from '../schedule';
import { newItemType, sectionOf } from '../sectionLock';
import type { VaultItemType } from '../vaultExpiry';
import { serializeCustomBody } from '../customBody';
import type { CustomPresetId } from '../customPresets';
import type { SpaceId } from '../spaceIds';
import type { useTemplates } from '../templates/useTemplates';
import type { View } from '../views';
import type { Authed } from './shellTypes';
import type { useCalendarPillar } from './useCalendarPillar';
import type { useEditorPaneState } from './useEditorPaneState';
import type { useOpenTabs } from './useOpenTabs';
import { askForRemindersOnce } from './useReminders';
import type { useSettingsState, useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';

/** Does a plain note created from this pillar land somewhere the user can see
 *  it? A pillar that answers `false` renders something other than the notes
 *  list, so the note is made silently and the click looks like it did
 *  nothing: `handleNew` bounces to 'all' first. A total Record, not an `if`,
 *  so a new `View` fails to compile until it answers here. Journal, tasks,
 *  starred and vault answer `true`; trash hides its New Note button. */
const NEW_NOTE_IS_VISIBLE: Record<View, boolean> = {
  all: true,
  home: true,
  // Home lists no items, but a new item opens beside it and Home stays the
  // view.
  dashboard: true,
  journal: true,
  starred: true,
  trash: false,
  tasks: true,
  vault: true,
  files: false,
  markdown: false,
  bookmarks: false,
  contacts: false,
  // The Calendar creates an event, which opens in its own pane.
  calendar: true,
  // The Drawings view creates a drawing and lists it.
  drawings: true,
  // A new note is never born archived, so it lands in Notes instead.
  archive: false,
};

/**
 * Item creation (`handleNew`) and fresh-tab creation (`openCreatedTab`).
 * `checkInNotesRef` and `calendarDefaults` are declared further down in AuthenticatedView,
 * so they arrive via a `.current` getter and `getCalendarDefaults()`.
 */
export function useHandleNew(args: {
  currentViewTabId?: string | null;
  activeListViewTab?: ViewTabId | null;
  setActiveViewTab?: Dispatch<SetStateAction<ViewTabId | null>>;
  beginTask: () => void;
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  paneState: ReturnType<typeof useEditorPaneState>;
  auth: Authed;
  t: TFunction<'notes', undefined>;
  isNoteLocked: (n: LocalNote) => boolean;
  openTabs: ReturnType<typeof useOpenTabs>;
  tabFollowRef: RefObject<string | null>;
  discardIfEmpty: (id: string | null, evenWithTab?: boolean) => Promise<boolean>;
  inheritedFolderId: () => string | null | false;
  inheritedTags: () => string[];
  handleSelectView: (next: View) => Promise<void>;
  calendar: ReturnType<typeof useCalendarPillar>;
  templates: ReturnType<typeof useTemplates>;
  refresh: () => Promise<LocalNote[]>;
  checkInNotesRef: { readonly current: LocalNote[] };
  getCalendarDefaults: () => { timed: Alert[]; allDay: Alert[] };
}) {
  const {
    currentViewTabId, activeListViewTab, setActiveViewTab, beginTask, shell, settingsBag, spacesBag, paneState, auth, t, isNoteLocked, openTabs, tabFollowRef, discardIfEmpty, inheritedFolderId,
    inheritedTags, handleSelectView, calendar, templates, refresh, checkInNotesRef, getCalendarDefaults,
  } = args;
  const {
    view, selectedId, setSelectedId, setView, setSelectedTag, canvasFilter, setCanvasFilter, vaultFilter,
    setVaultFilter, setDrawerOpen, search, setSearch, linkTargetRef,
  } = shell;
  const { shutViews, userSettings } = settingsBag;
  const { focusBody, pendingFocus } = paneState;
  async function handleNew(vaultType?: VaultItemType, overrideView?: View, overrideFolderId?: string | null, overrideStarred?: boolean, template?: 'kanban' | 'matrix' | 'spreadsheet', titleOverride?: string, loginUrl?: string, skipEmptyReuse = false, skipDefaultTemplate = false, canvasKind?: CanvasItemKind,
    options: { listDocument?: boolean; onCreated?: (id: string) => void; customPreset?: CustomPresetId } = {}) {
    const { listDocument, onCreated, customPreset } = options;
    // overrideView: when the context menu "New X" fires from a different
    // pillar, the React closure's `view` is stale (re-render hasn't
    // happened yet). The caller passes the intended target so we create
    // the right type regardless.
    const effectiveView = overrideView ?? view;
    const effectiveCanvasKind: CanvasItemKind | null = effectiveView === 'drawings' ? (canvasKind ?? 'mindmap') : null;
    const targetItemType = effectiveView === 'drawings'
      ? (effectiveCanvasKind === 'drawing' ? 'drawing' : effectiveCanvasKind === 'doodle' ? 'doodle' : 'canvas')
      : newItemType(effectiveView, vaultType);
    // Leaving for the section gate can discard an empty draft on phones.
    const newSection = sectionOf({ type: targetItemType });
    if (newSection && shutViews.has(newSection)) {
      if (onCreated) shell.flashToast(t('security:protectedGate.sectionTitle'));
      else void handleSelectView(newSection);
      return;
    }
    if (selectedId && requestLeaveVaultEdit(() => void handleNew(
      vaultType, overrideView, overrideFolderId, overrideStarred, template, titleOverride, loginUrl,
      skipEmptyReuse, skipDefaultTemplate, canvasKind, options,
    ), (id) => id === selectedId)) return;
    if (effectiveView === 'tasks' && !template && !listDocument && !titleOverride) {
      beginTask();
      return;
    }
    // Folders method A - create in context: a new note files into the
    // selected folder. The folder menu's "New note here" passes an
    // explicit override for the same stale-closure reason as overrideView.
    const inheritFolderId = overrideFolderId ?? inheritedFolderId();
    if (inheritFolderId === false) return;
    const defaultTemplateTarget = !skipDefaultTemplate && template !== 'kanban' && template !== 'matrix' && template !== 'spreadsheet' && (
      targetItemType === 'note' || targetItemType === 'task' || targetItemType === 'journal' || targetItemType === 'event'
    )
      ? targetItemType
      : null;
    const hasDefaultTemplate = defaultTemplateTarget !== null && templates.findDefaultTemplate(defaultTemplateTarget) !== null;

    // Reuse the current empty note instead of creating duplicates: if the user
    // is already looking at an empty untouched note (type='note'), keep them
    // there (Alt+Shift+N spam). Only when the new item would ALSO be a plain
    // note; for another type (task, journal, vault item - e.g. from the All-view
    // "New" picker or the global menu) fall through and create it; the empty
    // draft is discarded below.
    const reuseEmptyDraft =
      !onCreated && !skipEmptyReuse &&
      template !== 'spreadsheet' &&
      !hasDefaultTemplate &&
      effectiveView !== 'trash' &&
      effectiveView !== 'vault' && effectiveView !== 'tasks' && effectiveView !== 'journal' && effectiveView !== 'calendar' && effectiveView !== 'drawings';
    if (selectedId && reuseEmptyDraft) {
      const current = await getNote(selectedId);
      if (current && current.trashed === 0 && isNoteEmpty(current, userSettings) && current.type === 'note') {
        // File the reused draft where the user is now looking, so "New
        // note here" on a folder never leaves the draft unfiled.
        if ((current.folderId ?? null) !== inheritFolderId) {
          await updateNote(selectedId, { folderId: inheritFolderId });
          await refresh();
        }
        // The draft is already on screen and selectedId does not change, so
        // the focus effect would not run: put the caret there directly.
        focusBody();
        return selectedId;
      }
    }

    // ── Bug fix #46b: navigate to 'all' from non-note views ──
    // Files and Markdown both render something other than the notes list, so
    // the shortcut creates the note silently in the background and the user
    // sees nothing happen. Switch to 'all' so it is actually visible. Which
    // pillars need the bounce - and why journal, tasks, starred and vault do
    // not - is answered by NEW_NOTE_IS_VISIBLE at the top of this file.
    if (!NEW_NOTE_IS_VISIBLE[effectiveView]) {
      setView('all');
      setSelectedTag(null);
    }
    // Empty title on purpose: the list view derives one from the first body line.
    // No runSync() here: the new note starts dirty but is not pushed until it has
    // content, so users who bail never touch the network. Inherit the active
    // filter so the new note shows in the current list (Starred view: starred=1;
    // tag filter X: tags=[X], never the __untagged__ sentinel). overrideStarred
    // lets a caller force the flag; the Pinned view's New picker sets it.
    const inheritStarred = overrideStarred ?? (effectiveView === 'starred');
    // Journal view: auto-title with today's date, auto-tag 'journal'.
    const isJournal = effectiveView === 'journal';
    // Tasks view: pre-fill with today's date title + one empty checkbox
    // so the note is immediately recognized as a task and stays visible
    // in the Tasks view. The auto-select effect already guards against
    // clobbering (returns early for tasks view), so we don't need to
    // bounce to 'all'.
    const isTasks = effectiveView === 'tasks';
    // Vault view: create structured items (login, card, ssh-key).
    const isVault = effectiveView === 'vault';
    // Calendar: an event on the day the calendar shows, or today.
    const isCalendar = effectiveView === 'calendar';
    const inheritTags = inheritedTags();
    // Titles are written in the app's language, never a hardcoded en-US:
    // a German account creating today's entry gets a German date. The
    // journal shape is the user's setting; tasks keep the
    // long date so the two pillars stay recognisably related.
    const today = new Date();
    const locale = activeLocale();
    // A Kanban or Eisenhower matrix task starts as a board, named after it.
    const kanban = isTasks && template === 'kanban';
    const matrix = isTasks && template === 'matrix';
    const spreadsheet = targetItemType === 'note' && template === 'spreadsheet';
    // A name typed in the quick add wins over every default title, and a
    // board keeps its name. Date titles (#1262) come next; a type they leave
    // out keeps the title it always had.
    const inheritTitle = titleOverride?.trim() ? titleOverride.trim()
      : kanban
      ? t('newMenu.kanban')
      : matrix
      ? t('editor:callout.types.matrix')
      : spreadsheet
      ? t('shell:fileTypes.spreadsheet')
      : isJournal
      ? newJournalTitle(today, userSettings, locale)
      : newDateTitle(targetItemType, today, userSettings, locale)
        || (isTasks ? t('tasks.newTitle', { date: journalTitle(today, 'long', '', locale) }) : '');
    const effectiveVaultType = isVault ? (vaultType ?? 'login') : null;
    // A task list opens with one empty checkbox, written now so the untouched
    // list still reads as a draft. Markdown source mode starts it blank.
    // A login made from a web address in the quick add keeps the address.
    const inheritBody = effectiveVaultType === 'login' && loginUrl
      ? JSON.stringify({ ...(JSON.parse(VAULT_EMPTY_BODIES.login!) as Record<string, string>), url: loginUrl })
      : effectiveVaultType === 'custom' && customPreset
      ? serializeCustomBody({ preset: customPreset, website: '', notes: '' })
      : effectiveVaultType
      ? (VAULT_EMPTY_BODIES[effectiveVaultType] ?? '')
      : kanban ? kanbanEmptyBody((key) => i18n.t(key))
      : matrix ? matrixEmptyBody((key) => i18n.t(key))
      : spreadsheet ? spreadsheetEmptyBody()
      : effectiveCanvasKind === 'drawing' ? emptyDrawingBody()
      : effectiveCanvasKind === 'doodle' ? emptyDoodleBody()
      : effectiveCanvasKind ? serializeCanvas(createCanvasPreset(effectiveCanvasKind, (key) => i18n.t(key)))
      : newItemBody(targetItemType, userSettings.editorMode);
    if (effectiveView === 'drawings' && effectiveCanvasKind && canvasFilter !== 'all' && canvasFilter !== effectiveCanvasKind) {
      setCanvasFilter('all');
    }
    // Vault filter mismatch: if the active filter doesn't include the
    // new item type, switch to "all" so the new item is visible.
    // e.g. creating a Credit Card while the "Logins" filter is active.
    if (isVault && effectiveVaultType && vaultFilter !== 'all' && vaultFilter !== effectiveVaultType) {
      if (!(vaultFilter === 'software-license' && effectiveVaultType === 'custom' && customPreset === 'software-license')) {
        setVaultFilter('all');
      }
    }
    const previousId = onCreated ? null : selectedId;
    // Reuse today's existing textless check-in / health-sync entry instead of
    // creating a second journal note for today (which would split health sync
    // updates onto the hidden shell while the user writes in the new note).
    const reusableToday = isJournal && !onCreated && !skipEmptyReuse && !titleOverride?.trim() && !inheritStarred && inheritTags.length === 0
      ? (() => {
          const hit = reusableCheckInForDay(checkInNotesRef.current, toLocalIso(today), isNoteLocked);
          return hit && (hit.folderId ?? null) === (inheritFolderId ?? null) ? hit : undefined;
        })()
      : undefined;

    if (defaultTemplateTarget && hasDefaultTemplate) {
      const applied = await templates.applyDefaultTemplateFor(defaultTemplateTarget, {
        titleOverride,
        folderId: inheritFolderId,
        extraTags: inheritTags,
        starred: inheritStarred,
        referenceDate: isCalendar && defaultTemplateTarget === 'event' ? undefined : today,
        openInCalendar: isCalendar,
        previousId,
        reuseJournalEntry: reusableToday,
        onCreated,
        onBlankFallback: onCreated ? undefined : async () => {
          await handleNew(vaultType, overrideView, overrideFolderId, overrideStarred, template, titleOverride, loginUrl, skipEmptyReuse, true, canvasKind, options);
        },
      });
      if (applied.handled) return applied.id ?? undefined;
    }

    if (reusableToday) {
      if (previousId && previousId !== reusableToday.id) {
        const discarded = await discardIfEmpty(previousId);
        if (discarded) await refresh();
      }
      pendingFocus.current = 'body';
      setSelectedId(reusableToday.id);
      setDrawerOpen(false);
      return reusableToday.id;
    }
    // Stamp the calendar date on journal entries. This, not the title,
    // is what the Week in Review card matches on - titles are the user's
    // to rename and their shape is a setting. See notesViewUtils.ts.
    // An event is all-day, on the day the calendar shows. Written as a
    // draft, so the stamp is no edit.
    const dated = isJournal || isCalendar
      ? newItemDates(targetItemType, undefined, {
          day: toLocalIso(today),
          calendarDay: isCalendar ? calendar.newDay() : '',
          today: toLocalIso(today),
          defaultAlerts: newEventAlerts(auth.isPro, getCalendarDefaults(), false),
        })
      : null;
    const note = await makeNewItem(
      { title: inheritTitle, body: inheritBody, tags: inheritTags, starred: inheritStarred, type: targetItemType, folderId: inheritFolderId },
      dated ? { patch: { trackers: dated.trackers }, mark: 'draft' }
        : (kanban || matrix) && titleOverride?.trim() ? { patch: { title: inheritTitle }, mark: 'asked-quiet' } : undefined,
    );
    if (dated?.addedAlerts) askForRemindersOnce();
    // PIN-protect is always off on creation. Users toggle per-item
    // in the form if they want it.
    if (!onCreated) await discardIfEmpty(previousId);
    await refresh();
    // A vault item opens in its title, the one field its form leaves empty;
    // everything else opens in the body. Clear any active search and pin the
    // new id in linkTargetRef so the mobile auto-select effect does not close
    // a newly created item while the filtered list catches up (VA-14).
    pendingFocus.current = effectiveVaultType ? 'title' : 'body';
    if (onCreated) onCreated(note.id);
    else {
      if (search) setSearch('');
      linkTargetRef.current = note.id;
      setSelectedId(note.id);
      setDrawerOpen(false);
    }
    return note.id;
  }

  // Bind the destination to this creation, so a canceled dialog cannot affect a later selection.
  function openCreatedTab(id: string, space?: SpaceId) {
    const current = shell.latestSelectedIdRef.current;
    if (current !== selectedId && current !== id) return;
    const open = () => {
      const original = !activeListViewTab && selectedId && settingsBag.notes.find(n => n.id === selectedId && !n.trashed && !n.deleted && n.type !== 'taskGroup');
      const currentTab = original ? original.id : currentViewTabId;
      openTabs.addTabs(currentTab ? [currentTab, id] : [id]);
      setActiveViewTab?.(null);
      tabFollowRef.current = id;
      if (view === 'trash' || view === 'markdown' || view === 'tasks') setView('home');
      if (search) setSearch('');
      linkTargetRef.current = id;
      setSelectedId(id);
      setDrawerOpen(false);
    };
    // Task input can name another space. Wait for its normal leave guard.
    if (space && spacesBag.filterSpace && space !== spacesBag.filterSpace) {
      spacesBag.setActiveSpace(space, () => {
        open();
        shell.flashToast(t('shell:spaces.switchedToSpace', { space: spacesBag.spaceName(space) }));
      });
      return;
    }
    // A minimized upload can finish after editing has resumed.
    if (!requestLeaveVaultEdit(open, leaving => leaving === current && leaving !== id)) open();
  }
  const newTaskDocument = (board?: boolean | 'kanban' | 'matrix') => void handleNew(
    undefined, 'tasks', undefined, undefined,
    board === 'matrix' ? 'matrix' : board ? 'kanban' : undefined,
    undefined, undefined, false, false, undefined, { listDocument: true },
  );
  return { handleNew, openCreatedTab, newTaskDocument };
}
