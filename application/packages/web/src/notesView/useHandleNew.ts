import type { RefObject } from 'react';
import type { TFunction } from 'i18next';
import { createCanvasPreset, serializeCanvas } from '../canvas/doc';
import type { CanvasItemKind } from '../canvas/meta';
import { reusableCheckInForDay } from '../checkIn';
import type { LocalNote } from '../db';
import { emptyDoodleBody } from '../doodle/doodleBody';
import { emptyDrawingBody } from '../drawing/scene';
import i18n from '../i18n';
import { kanbanEmptyBody } from '../kanbanLayout';
import { activeLocale } from '../languages';
import { makeNewItem, newEventAlerts, newItemBody, newItemDates, newJournalTitle } from '../newItem';
import { getNote, updateNote } from '../notesRepo';
import { isNoteEmpty, journalTitle, toLocalIso, VAULT_EMPTY_BODIES } from '../notesViewUtils';
import type { Alert } from '../schedule';
import { newItemType, sectionOf } from '../sectionLock';
import type { useTemplates } from '../templates/useTemplates';
import type { View } from '../views';
import type { Authed } from './shellTypes';
import type { useCalendarPillar } from './useCalendarPillar';
import type { useEditorPaneState } from './useEditorPaneState';
import type { useOpenTabs } from './useOpenTabs';
import { askForRemindersOnce } from './useReminders';
import type { useSettingsState, useShellState } from './useShellState';

/** Does a plain note created from this pillar land somewhere the user can see
 *  it? A pillar that answers `false` renders something other than the notes
 *  list, so the note is made silently in the background and the click looks
 *  like it did nothing - `handleNew` bounces to 'all' first (#46b). Written as
 *  a total Record rather than an `if` on one view name so that adding a pillar
 *  to `View` fails to compile until it answers here: the Files-only condition
 *  shipped the identical bug a second time when the Markdown pillar arrived.
 *  Journal, tasks, starred and vault answer `true` - each creates its own type
 *  and shows it in place - and trash hides its "New Note" button entirely. */
const NEW_NOTE_IS_VISIBLE: Record<View, boolean> = {
  all: true,
  home: true,
  // Home lists no items, but a new item opens beside it and Home stays the
  // view. Spec: docs/internal/specs/dashboard.md (section 2)
  dashboard: true,
  journal: true,
  starred: true,
  trash: true,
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
 * Item creation (`handleNew`) and fresh-tab creation (`handleNewTab`).
 * `checkInNotesRef` and `calendarDefaults` are declared further down in AuthenticatedView,
 * so they arrive via a `.current` getter and `getCalendarDefaults()`.
 */
export function useHandleNew(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  paneState: ReturnType<typeof useEditorPaneState>;
  auth: Authed;
  t: TFunction<'notes', undefined>;
  isNoteLocked: (n: LocalNote) => boolean;
  openTabs: ReturnType<typeof useOpenTabs>;
  tabFollowRef: RefObject<string | null>;
  discardIfEmpty: (id: string | null, evenWithTab?: boolean) => Promise<boolean>;
  inheritedFolderId: () => string | null;
  inheritedTags: () => string[];
  handleSelectView: (next: View) => Promise<void>;
  calendar: ReturnType<typeof useCalendarPillar>;
  templates: ReturnType<typeof useTemplates>;
  refresh: () => Promise<LocalNote[]>;
  checkInNotesRef: { readonly current: LocalNote[] };
  getCalendarDefaults: () => { timed: Alert[]; allDay: Alert[] };
}) {
  const {
    shell, settingsBag, paneState, auth, t, isNoteLocked, openTabs, tabFollowRef, discardIfEmpty, inheritedFolderId,
    inheritedTags, handleSelectView, calendar, templates, refresh, checkInNotesRef, getCalendarDefaults,
  } = args;
  const {
    view, selectedId, setSelectedId, setView, setSelectedTag, canvasFilter, setCanvasFilter, vaultFilter,
    setVaultFilter, setDrawerOpen, search, setSearch, linkTargetRef,
  } = shell;
  const { shutViews, userSettings } = settingsBag;
  const { focusBody, pendingFocus } = paneState;
  async function handleNew(vaultType?: 'login' | 'card' | 'identity' | 'ssh-key' | 'wifi' | 'persona', overrideView?: View, overrideFolderId?: string | null, overrideStarred?: boolean, template?: 'kanban', titleOverride?: string, loginUrl?: string, skipEmptyReuse = false, skipDefaultTemplate = false, canvasKind?: CanvasItemKind) {
    // overrideView: when the context menu "New X" fires from a different
    // pillar, the React closure's `view` is stale (re-render hasn't
    // happened yet). The caller passes the intended target so we create
    // the right type regardless. Fix: docs/internal/backlog.md #94.
    const effectiveView = overrideView ?? view;
    const effectiveCanvasKind: CanvasItemKind | null = effectiveView === 'drawings' ? (canvasKind ?? 'mindmap') : null;
    const targetItemType = effectiveView === 'drawings'
      ? (effectiveCanvasKind === 'drawing' ? 'drawing' : effectiveCanvasKind === 'doodle' ? 'doodle' : 'canvas')
      : newItemType(effectiveView, vaultType);
    // A new item in a shut section would vanish the moment it is made: the
    // section's gate opens instead, and nothing is made (beta #139).
    const newSection = sectionOf({ type: targetItemType });
    if (newSection && shutViews.has(newSection)) {
      void handleSelectView(newSection);
      return;
    }
    // Folders method A - create in context: a new note files into the
    // selected folder. The folder menu's "New note here" passes an
    // explicit override for the same stale-closure reason as overrideView.
    const inheritFolderId = overrideFolderId ?? inheritedFolderId();
    const defaultTemplateTarget = !skipDefaultTemplate && template !== 'kanban' && (
      targetItemType === 'note' || targetItemType === 'task' || targetItemType === 'journal' || targetItemType === 'event'
    )
      ? targetItemType
      : null;
    const hasDefaultTemplate = defaultTemplateTarget !== null && templates.findDefaultTemplate(defaultTemplateTarget) !== null;

    // ── Bug fix #46a: reuse current empty note instead of creating duplicates ──
    // If the user is already looking at an empty untouched note (type='note'),
    // just keep them there. Prevents Alt+Shift+N spam from creating duplicates.
    // Only reuse when the new item would ALSO be a plain note. When the caller
    // asked for a different type (task, journal, or a vault item - e.g. from
    // the All-view "New" type picker or the global menu), fall through and
    // create that type instead; the empty draft is discarded below (#190).
    const reuseEmptyDraft =
      !skipEmptyReuse &&
      !hasDefaultTemplate &&
      effectiveView !== 'trash' &&
      effectiveView !== 'vault' && effectiveView !== 'tasks' && effectiveView !== 'journal' && effectiveView !== 'calendar' && effectiveView !== 'drawings';
    if (selectedId && reuseEmptyDraft) {
      const current = await getNote(selectedId);
      if (current && current.trashed === 0 && isNoteEmpty(current) && current.type === 'note') {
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
    // Empty title on purpose - the placeholder below reads
    // "Untitled (click to edit or let it autogenerate)" and the list view
    // derives a title from the first body line if nothing is set.
    //
    // Discard any empty draft the user had open before creating a new
    // one, so rapidly clicking "+ New Note" multiple times doesn't
    // leave a trail of empties. No runSync() here: the new note
    // starts dirty but we don't push until there's content, so users
    // who bail never touch the network.
    //
    // Inherit the active filter so the new note actually shows up in
    // the list the user is currently looking at. Without this, hitting
    // "+ New Note" from the Starred view or a specific tag filter
    // creates a note that's invisible in the current view - it exists
    // in the DB, the editor opens, but the list looks unchanged and
    // the user thinks nothing happened. Rules:
    //   - Starred view   → starred=1
    //   - Tag filter X   → tags=[X] (X is the real tag name, not the
    //                       __untagged__ sentinel)
    //   - Untagged filter, All, everything else → plain empty note
    // Trash view has its "+ New Note" button hidden elsewhere, so we
    // don't need to special-case it.
    // overrideStarred lets a caller force the starred flag regardless of the
    // pillar being created into - the Pinned view's "New" picker sets it so a
    // new task/journal/login stays visible in that (starred-only) list (#190).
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
    // Drawings: an empty Excalidraw scene. Spec: docs/internal/specs/drawing.md (section 2)
    const isDrawing = effectiveView === 'drawings';
    const inheritTags = inheritedTags();
    // Titles are written in the app's language, never a hardcoded en-US:
    // a German account creating today's entry gets a German date. The
    // journal shape is the user's setting (GitHub #200); tasks keep the
    // long date so the two pillars stay recognisably related.
    const today = new Date();
    const locale = activeLocale();
    // A Kanban task starts as a board, named after it.
    const kanban = isTasks && template === 'kanban';
    // A name typed in the quick add wins over every default title.
    const inheritTitle = titleOverride?.trim() ? titleOverride.trim()
      : kanban
      ? t('newMenu.kanban')
      : isTasks
      ? t('tasks.newTitle', {
          date: journalTitle(today, 'long', '', locale),
        })
      : isJournal
        ? newJournalTitle(today, userSettings, locale)
        : '';
    const effectiveVaultType = isVault ? (vaultType ?? 'login') : null;
    // A task list opens with one empty checkbox, written now so the untouched
    // list still reads as a draft. Markdown source mode starts it blank.
    // A login made from a web address in the quick add keeps the address.
    const inheritBody = effectiveVaultType === 'login' && loginUrl
      ? JSON.stringify({ ...(JSON.parse(VAULT_EMPTY_BODIES.login!) as Record<string, string>), url: loginUrl })
      : effectiveVaultType
      ? (VAULT_EMPTY_BODIES[effectiveVaultType] ?? '')
      : kanban ? kanbanEmptyBody((key) => i18n.t(key))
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
      setVaultFilter('all');
    }
    // Trash view: bounce to All so the new note is visible. Tasks view
    // stays put (type='task' keeps it in the task list).
    if (effectiveView === 'trash') {
      setView('all');
      setSelectedTag(null);
    }
    const previousId = selectedId;
    // Reuse today's existing textless check-in / health-sync entry instead of
    // creating a second journal note for today (which would split health sync
    // updates onto the hidden shell while the user writes in the new note).
    const reusableToday = isJournal && !skipEmptyReuse && !titleOverride?.trim() && !inheritStarred && inheritTags.length === 0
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
        referenceDate: today,
        openInCalendar: isCalendar,
        previousId,
        reuseJournalEntry: reusableToday,
        onBlankFallback: async () => {
          await handleNew(vaultType, overrideView, overrideFolderId, overrideStarred, template, titleOverride, loginUrl, skipEmptyReuse, true);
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
    // draft, so the stamp is no edit (#122).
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
      dated ? { patch: { trackers: dated.trackers }, mark: 'draft' } : undefined,
    );
    if (dated?.addedAlerts) askForRemindersOnce();
    // PIN-protect is always off on creation. Users toggle per-item
    // in the form if they want it.
    const discarded = await discardIfEmpty(previousId);
    if (discarded) await refresh();
    else await refresh();
    // A vault item opens in its title, the one field its form leaves empty;
    // everything else opens in the body. Clear any active search and pin the
    // new id in linkTargetRef so the mobile auto-select effect does not close
    // a newly created item while the filtered list catches up (VA-14).
    if (search) setSearch('');
    linkTargetRef.current = note.id;
    pendingFocus.current = effectiveVaultType ? 'title' : 'body';
    setSelectedId(note.id);
    setDrawerOpen(false);
    return note.id;
  }

  /** Create a fresh note in its own new tab (phone tab switcher's "New tab").
   *  Detaches `tabFollowRef` first so the new note opens alongside the active
   *  tab instead of replacing it, even when "Show the open item in a tab" is on.
   *  Restores `tabFollowRef` if creation bails out (e.g. a shut section). */
  async function handleNewTab() {
    const prevFollow = tabFollowRef.current;
    tabFollowRef.current = null;
    try {
      const id = await handleNew(undefined, undefined, undefined, undefined, undefined, undefined, undefined, true);
      if (id) {
        openTabs.addTabs([id]);
        tabFollowRef.current = id;
        return;
      }
      tabFollowRef.current = prevFollow;
    } catch (err) {
      tabFollowRef.current = prevFollow;
      throw err;
    }
  }
  return { handleNew, handleNewTab };
}
