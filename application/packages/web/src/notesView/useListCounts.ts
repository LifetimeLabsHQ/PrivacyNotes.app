import { useMemo, useState, useEffect } from 'react';
import { extractAllTasks } from '../tasks';
import { resolvePrefs } from '../listPrefs';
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
  userSettings: UserSettings;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
}) {
  const { listedNotes, userSettings, isNoteLocked, gatedIdsKey } = args;
  const starredCount = useMemo(
    () => listedNotes.filter((n) => n.starred === 1).length,
    [listedNotes]
  );

  // Plain-notes count for sidebar badge (type === 'note' only).
  const plainNotesCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'note').length,
    [listedNotes]
  );

  // Tasks view - derived from the same `activeNotes` list. Every
  // `- [ ] …` / `- [x] …` line across non-trashed notes is a task. No
  // new storage, no new entity: the body of each note IS the task list.
  // Re-runs whenever any note body changes, which is fine - parsing a
  // few thousand lines of markdown is instant.
  const allTasks = useMemo(() => extractAllTasks(listedNotes), [listedNotes]);
  // The sidebar's Tasks number counts the open lines the pillar would draw,
  // so the badge and the pane never disagree: a line behind the PIN gate is
  // not drawn, and a line inside an ordinary item is not drawn while the
  // pillar's "show tasks in other items" switch is off. The switch lives on
  // the Tasks copy of the list prefs, which is read here whatever view is open.
  const openTaskCount = useMemo(() => {
    const showOther = resolvePrefs(userSettings.listPrefs, 'tasks').showNoteTasks;
    const byId = new Map(listedNotes.map((n) => [n.id, n]));
    return allTasks.reduce((n, t) => {
      if (t.checked) return n;
      const parent = byId.get(t.noteId);
      if (!parent || isNoteLocked(parent)) return n;
      if (!showOther && parent.type !== 'task') return n;
      return n + 1;
    }, 0);
    // gatedIdsKey: the lock predicate is a fresh function each render, and this
    // is the value that changes when its answer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTasks, listedNotes, userSettings.listPrefs, gatedIdsKey]);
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
  // Spec: docs/internal/specs/editor-mode-toggle.md (persisting this override is deferred, would need a new note field)
  const [editorModeOverrides, setEditorModeOverrides] = useState<Record<string, 'formatted' | 'markdown'>>({});
  return {
    starredCount, plainNotesCount, allTasks, openTaskCount, taskDraft, setTaskDraft, editorRevision, setEditorRevision,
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
}) {
  const { noteLists, userSettings, isNoteLocked, gatedIdsKey } = args;
  const { listedNotes, activeNotes } = noteLists;
  // Journal count - derived before tagCounts so the sidebar badge stays live.
  // Check-ins without text count only while the list shows them, so the badge
  // and the list agree. Spec: docs/internal/issues/0439.md (Spec)
  const showTextless = userSettings.checkIn.showTextless;
  const journalCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'journal' && !isHealthOnlyJournal(n) && (showTextless || !isCheckIn(n))).length,
    [listedNotes, showTextless]
  );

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

  // Vault count - structured types only (logins, cards, identities, ssh keys, wi-fi, personas).
  const vaultCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'login' || n.type === 'card' || n.type === 'identity' || n.type === 'ssh-key' || n.type === 'wifi' || n.type === 'persona').length,
    [listedNotes]
  );

  /** Every live bookmark, unscoped - the pillar count and the duplicate
   *  guard's reference set (folder/tag scope must not hide a duplicate). */
  const allLinkNotes = useMemo(
    () => activeNotes.filter((n) => n.type === 'link'),
    [activeNotes]
  );
  const bookmarksCount = useMemo(
    () => allLinkNotes.filter((n) => n.archived !== 1).length,
    [allLinkNotes]
  );
  const contactsCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'contact').length,
    [listedNotes]
  );
  const drawingsCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'drawing' || n.type === 'canvas' || n.type === 'doodle').length,
    [listedNotes]
  );
  return { showTextless, journalCount, vaultCount, bookmarksCount, contactsCount, drawingsCount };
}
