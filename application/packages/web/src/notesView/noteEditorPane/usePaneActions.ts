import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { updateNote } from '../../notesRepo';
import { listReplacedCopies } from '../../replacedCopies';
import type { NoteOptionsView } from '../../NoteOptionsMenu';
import type { ScheduleRow } from '../../EventCard';
import { convertPatch, type ConvertTarget } from '../../noteTypes';
import { toLocalIso } from '../../notesViewUtils';
import { noteActionGuards, protectionFromForm, type NoteActionGuardDeps } from '../../noteActionGuards';
import { noteStates } from '../../readOnlyNotice';
import type { NoteEditorPaneProps } from './types';

/**
 * What the header, the "..." menu and the notice row do to the open item: the Schedule door, the local history
 * flag, convert, the protection box of the forms, the gated menu actions, read-only and archive, and the states.
 */
export function usePaneActions(args: Pick<NoteEditorPaneProps,
    'setShowNoteOptions' | 'selected' | 'refresh' | 'onRevealNote' | 'onRequestRemoveProtection' | 'auth' | 'setShowUpgrade' |
    'openHistory' | 'onSetPinForProtect' | 'setFolderPicker' | 'view' | 'onLockProtected'
  >
  & Pick<NoteEditorPaneProps['noteMenu'], 'schedule' | 'handleSetPinProtected' | 'handleSetLocked' | 'handleToggleArchive'>
  & {
    setOptionsStartView: Dispatch<SetStateAction<NoteOptionsView>>;
    deviceReadOnly: boolean;
    setEditingId: Dispatch<SetStateAction<string | null>>;
  }) {
  const {
    setOptionsStartView, setShowNoteOptions, schedule, selected, refresh, onRevealNote, handleSetPinProtected,
    onRequestRemoveProtection, auth, handleSetLocked, setShowUpgrade, openHistory, onSetPinForProtect, setFolderPicker,
    deviceReadOnly, setEditingId, handleToggleArchive, view, onLockProtected,
  } = args;
  // The Schedule row the event card asked for (Repeat, Alert, Ends).
  const [scheduleSub, setScheduleSub] = useState<'ends' | 'repeat' | 'alerts' | undefined>(undefined);
  const openScheduleAt = (row: ScheduleRow) => {
    setScheduleSub(row === 'main' ? undefined : row);
    setOptionsStartView('schedule');
    setShowNoteOptions(true);
  };
  // A calendar menu asked for the Schedule view of this item.
  useEffect(() => {
    if (!schedule.ask || schedule.ask.id !== selected?.id) return;
    setScheduleSub(undefined);
    setOptionsStartView('schedule');
    setShowNoteOptions(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule.ask?.n, selected?.id]);
  // Text a sync pull replaced on this device: its History window opens on
  // every plan (replacedCopies.ts). Read again when a pull rewrites the note.
  const [localHistory, setLocalHistory] = useState(false);
  useEffect(() => {
    if (!selected?.id) return;
    let live = true;
    void listReplacedCopies(selected.id)
      .then((list) => { if (live) setLocalHistory(list.length > 0); })
      .catch(() => { if (live) setLocalHistory(false); });
    return () => { live = false; };
  }, [selected?.id, selected?.updatedAt]);
  /**
   * Give this item another of the note-like types, then follow it to the
   * pillar that lists it. Only `type` changes, and no field is removed: a
   * journal entry that becomes a task keeps its date and tracker values, so
   * converting it back restores the entry unchanged.
   *
   * Spec: docs/internal/specs/convert-type.md
   */
  const convertNoteType = async (target: ConvertTarget) => {
    if (target === selected.type) return;
    const trackers = selected.trackers as Record<string, unknown> | undefined;
    await updateNote(selected.id, convertPatch(trackers, target, toLocalIso(new Date())));
    const fresh = (await refresh()).find((n) => n.id === selected.id);
    if (fresh) onRevealNote(fresh);
  };
  // The "Require PIN to view" box of the item forms: on is a write, off asks
  // the PIN like the menu does (noteActionGuards.ts).
  const setProtectionFromForm = protectionFromForm({
    onProtect: (id) => void handleSetPinProtected(id, true),
    onRequestRemoveProtection,
  });
  /**
   * The wiring behind the four gated per-note actions, shared by the "..."
   * menu and the header's quick-action pill so the two cannot drift. The
   * gates themselves live in noteActionGuards.ts.
   */
  const noteGuards: NoteActionGuardDeps = {
    note: selected,
    isPro: auth.isPro,
    onClose: () => setShowNoteOptions(false),
    onSetLocked: (locked) => void handleSetLocked(selected.id, locked),
    onSetPinProtected: (p) => void handleSetPinProtected(selected.id, p),
    onRequestRemoveProtection: () => {
      setShowNoteOptions(false);
      onRequestRemoveProtection(selected.id);
    },
    onOpenUpgrade: (trigger) => {
      setShowNoteOptions(false);
      setShowUpgrade({ trigger });
    },
    onOpenHistory: () => {
      setShowNoteOptions(false);
      openHistory(selected);
    },
    localHistory,
    onSetPin: onSetPinForProtect,
    onMoveToFolder: () => {
      setShowNoteOptions(false);
      setFolderPicker({ mode: 'note', noteIds: [selected.id], currentFolderId: selected.folderId ?? null });
    },
  };
  // The notice row's actions (#723): Turn off runs the menu switch's own Pro
  // check; Unarchive is the menu's action.
  const turnOffReadOnly = deviceReadOnly ? () => setEditingId(selected.id) : () => noteActionGuards(noteGuards).toggleLock();
  /** Unarchive keeps this note open: it follows the note to the pillar that
   *  lists it, as a convert does, instead of moving on to the next one. */
  const unarchive = async () => {
    const id = selected.id;
    await handleToggleArchive(id, false);
    const fresh = (await refresh()).find((n) => n.id === id);
    if (fresh) onRevealNote(fresh);
  };
  /** Read-only, Archived and Unlocked: one answer for every body branch. */
  const states = noteStates(selected, view, deviceReadOnly);
  const stateActions = { deviceReadOnly, onTurnOff: turnOffReadOnly, onUnarchive: () => void unarchive(), onLock: () => onLockProtected(selected.id) };
  return {
    scheduleSub, setScheduleSub, openScheduleAt, convertNoteType, setProtectionFromForm, noteGuards, unarchive, states, stateActions,
  };
}
