import { nativeTask } from '../tasks/extract';
import { useMemo, useState, useEffect } from 'react';
import { extractAllTasks } from '../tasks';
import { resolvePrefs } from '../listPrefs';
import { isVaultItemType } from '../vaultExpiry';
import { notesById } from '../notesById';
import { isHealthOnlyJournal, isCheckIn } from '../notesViewUtils';
import { setCustomHabitsStore } from '../habitList';
import { setTaskConfetti, setTaskCheckboxEffects } from '../checkboxConfetti';
import { setTrackerHistory, trackerHistoryOf } from '../trackerLastLogged';
import type { LocalNote } from '../db';
import type { UserSettings } from '../userSettings';
import type { useNoteLists } from './useNoteLists';

/**
 * Starred and note counts, every task and the open task count, the task draft, and the editor's revision and mode overrides.
 */
export function useListCounts(args: {
  listedNotes: LocalNote[];
  taskOwners: LocalNote[];
  userSettings: UserSettings;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
}) {
  const { listedNotes, taskOwners, userSettings, isNoteLocked, gatedIdsKey } = args;
  const { starredCount, plainNotesCount } = useMemo(() => {
    let starredCount = 0;
    let plainNotesCount = 0;
    for (const n of listedNotes) {
      if (n.starred === 1) starredCount++;
      if (n.type === 'note') plainNotesCount++;
    }
    return { starredCount, plainNotesCount };
  }, [listedNotes]);

  // The combined projection excludes PIN-gated owners before reading their bodies.
  const allTasks = useMemo(() => {
    if (!gatedIdsKey) return extractAllTasks(taskOwners);
    const gated = new Set(gatedIdsKey.split(' '));
    return extractAllTasks(taskOwners.filter((n) => !gated.has(n.id)));
  }, [taskOwners, gatedIdsKey]);
  // The sidebar's Tasks number counts the open lines the pillar would draw,
  // so the badge and the pane never disagree: a line behind the PIN gate is
  // not drawn, and a line inside an ordinary item is not drawn while the
  // pillar's "show tasks in other items" switch is off. The switch lives on
  // the Tasks copy of the list prefs, which is read here whatever view is open.
  const openTasks = useMemo(() => {
    if (allTasks.length === 0) return [];
    const prefs = resolvePrefs(userSettings.listPrefs, 'tasks');
    // Index just the parents for sparse tasks. Above roughly one line per
    // four rows the extra set costs more than indexing the whole list.
    let parents: Set<string> | undefined;
    if (allTasks.length < taskOwners.length / 4) {
      parents = new Set();
      for (const task of allTasks) if (!task.checked) parents.add(task.noteId);
    }
    const byId = notesById(taskOwners, parents);
    return allTasks.filter(t => {
      if (t.checked) return false;
      const parent = byId.get(t.noteId);
      if (!parent || isNoteLocked(parent)) return false;
      if (!prefs.showNoteTasks && !nativeTask(t, parent)) return false;
      return !((!prefs.showLocked && parent.locked) || (!prefs.showProtected && parent.pinProtected));
    });
    // gatedIdsKey: the lock predicate is a fresh function each render, and this
    // is the value that changes when its answer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTasks, taskOwners, userSettings.listPrefs, gatedIdsKey]);
  // Quick-add buffer: controlled input at the top of the Tasks view.
  // Enter appends a new `- [ ] …` line to the Reminders note (auto-created
  // on first use). Empty input is a no-op.
  const [taskDraft, setTaskDraft] = useState('');
  // Bumped after each quick-add so the editor remounts and picks up
  // the appended task line (same note ID → key must change).
  const [editorRevision, setEditorRevision] = useState(0);

  // Per-note editor mode override, session-scoped and never synced. The
  // "Show markdown" link flips only the selected note; userSettings.editorMode
  // stays the default every note opens in. Cleared on reload by design.
  // Persisting this override is deferred, would need a new note field.
  const [editorModeOverrides, setEditorModeOverrides] = useState<Record<string, 'formatted' | 'markdown'>>({});
  const openTaskCount = openTasks.length;
  return {
    starredCount, plainNotesCount, allTasks, openTasks, openTaskCount, taskDraft, setTaskDraft, editorRevision, setEditorRevision,
    editorModeOverrides, setEditorModeOverrides,
  };
}

/**
 * The journal count, four settings mirrors (habits, confetti, checkbox effects, tracker history),
 * and the counts of the Vault, bookmarks, contacts and drawings.
 */
export function useTypeCounts(args: {
  noteLists: ReturnType<typeof useNoteLists>;
  userSettings: UserSettings;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  trackersVisible: boolean;
}) {
  const { noteLists, userSettings, isNoteLocked, gatedIdsKey, trackersVisible } = args;
  const { listedNotes } = noteLists;
  // Journal count - derived before tagCounts so the sidebar badge stays live.
  // Check-ins without text count only while the list shows them, so the badge
  // and the list agree.
  const showTextless = userSettings.checkIn.showTextless;
  const { showLocked, showProtected } = resolvePrefs(userSettings.listPrefs, 'journal');
  const journalCount = useMemo(() => {
    const gated = new Set(gatedIdsKey.split(' '));
    return listedNotes.filter((n) => n.type === 'journal' && (showLocked || n.locked !== 1) && (showProtected || n.pinProtected !== 1) &&
      (gated.has(n.id) || (!isHealthOnlyJournal(n) && ((trackersVisible && showTextless) || !isCheckIn(n))))).length;
  }, [listedNotes, trackersVisible, showTextless, showLocked, showProtected, gatedIdsKey]);

  // The person's own habit questions, for the readers not handed the list
  // (the statistics registry, the check-in line, the exports).
  useEffect(() => { setCustomHabitsStore(userSettings.customHabits); }, [userSettings.customHabits]);

  // The task checkbox special effects switches, for the listener outside React.
  useEffect(() => { setTaskConfetti(userSettings.taskConfetti); }, [userSettings.taskConfetti]);
  useEffect(() => { setTaskCheckboxEffects(userSettings.taskCheckboxEffects); }, [userSettings.taskCheckboxEffects]);

  // The tracker values of the live journal entries, newest day first: what
  // the number panels learn their quick picks from (`trackerLastLogged.ts`).
  useEffect(() => {
    setTrackerHistory(trackerHistoryOf(listedNotes, isNoteLocked));
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedNotes, gatedIdsKey]);

  // listedNotes already excludes archived links. The duplicate check uses
  // the separate live bookmark keys in useNoteLists.
  const { vaultCount, bookmarksCount, contactsCount, drawingsCount } = useMemo(() => {
    let vaultCount = 0;
    let bookmarksCount = 0;
    let contactsCount = 0;
    let drawingsCount = 0;
    for (const { type } of listedNotes) {
      if (type === 'link') bookmarksCount++;
      else if (type === 'contact') contactsCount++;
      else if (type === 'drawing' || type === 'canvas' || type === 'doodle') drawingsCount++;
      else if (isVaultItemType(type)) vaultCount++;
    }
    return { vaultCount, bookmarksCount, contactsCount, drawingsCount };
  }, [listedNotes]);
  return { showTextless, journalCount, vaultCount, bookmarksCount, contactsCount, drawingsCount };
}
