import { useDeferredValue, useMemo, useState, useEffect } from 'react';
import { buildLinkIndex, buildFileUses } from '../connectionsIndex';
import { noteLinkName, hasStructuredBody, NO_NOTES } from '../notesViewUtils';
import { canvasLinkText } from '../canvas/doc';
import { formNotesText } from '../vaultBody';
import { isRelatedSource, RELATED_INDEX } from '../relatedLoader';
import { useIndexSync } from '../searchIndexSync';
import { useMeaningState, restorePlugins, pluginsShown, MEANING_INDEX } from '../onDeviceAi';
import { useJobs, stopJobsForNote, stopAllJobs } from '../plugins/jobs';
import { usePluginRequest, closePluginSheet } from '../plugins/pluginDoors';
import type { LocalNote } from '../db';
import type { Authed } from './shellTypes';
import type { useShellState, useSettingsState } from './useShellState';

/**
 * The indexes built from the notes: note-links and file uses, related notes, the meaning index, and the plugin
 * jobs that stop with their note.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useNoteIndexes(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  auth: Authed;
}) {
  const { shell, settingsBag, isNoteLocked, gatedIdsKey, auth } = args;
  const { selectedId, showGraph } = shell;
  const { notes, userSettings } = settingsBag;
  // Which items link to which, for the Connections panel, and which notes use
  // each file item, for Files and the file's panel (#852). One build for both.
  // A locked note answers to its gated name, so the locked set keys the memo.
  // Deferred: the scan reads every body, and a save must not wait for it.
  // Spec: docs/internal/issues/0351.md (Spec), docs/internal/issues/0852.md
  const deferredLinkNotes = useDeferredValue(notes);
  const liveLinkNotes = useMemo(() => deferredLinkNotes.filter((n) => n.trashed === 0 && n.type !== 'template'), [deferredLinkNotes]);
  const deferredTemplateNotes = useMemo(() => deferredLinkNotes.filter((n) => n.trashed === 0 && n.type === 'template'), [deferredLinkNotes]);
  const linkIndex = useMemo(
    () => buildLinkIndex(liveLinkNotes, {
      nameOf: (n) => noteLinkName(n, isNoteLocked(n)),
      // A contact, login, or canvas (mind map links & spatial note embeds) links from its content.
      isSource: (n) => !hasStructuredBody(n.type) || n.type === 'canvas' || n.body.includes('[['),
      textOf: (n) => (n.type === 'canvas' ? canvasLinkText(n.body) : hasStructuredBody(n.type) ? formNotesText(n) : n.body),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isNoteLocked changes identity every render; gatedIdsKey carries what it reads.
    [liveLinkNotes, gatedIdsKey],
  );
  const fileUses = useMemo(() => buildFileUses(liveLinkNotes, linkIndex, deferredTemplateNotes), [liveLinkNotes, linkIndex, deferredTemplateNotes]);

  // The related notes of the Connections panel follow the same state, from
  // the notes that may be listed there: live markdown notes, never one behind
  // a PIN. The index starts with the first note opened, so a session that
  // opens none never pays for it. Spec: docs/internal/specs/related-notes.md
  const [relatedArmed, setRelatedArmed] = useState(false);
  useEffect(() => {
    if (selectedId || showGraph) setRelatedArmed(true);
  }, [selectedId, showGraph]);
  const relatedInput = useMemo(() => {
    if (!relatedArmed || !userSettings.linkSuggestions) return NO_NOTES;
    const gated = new Set(gatedIdsKey.split(' '));
    return notes.filter((n) => isRelatedSource(n) && !gated.has(n.id));
  }, [notes, gatedIdsKey, relatedArmed, userSettings.linkSuggestions]);
  const deferredRelatedInput = useDeferredValue(relatedInput);
  const relatedWordsVersion = useIndexSync(deferredRelatedInput, RELATED_INDEX);
  // The meaning index (part 2, Smart connections): the same notes,
  // once the user turned the on-device model on for this device.
  const meaningOn = useMeaningState().status === 'on';
  // A plugin job stops, its result with it, when its note is deleted, locked
  // or PIN-guarded, and when this view closes (sign-out). A job with no note
  // (a door with none, beta #240 item 4) has no note to check. The request
  // of an open sheet goes at the close too, so the next view opens no sheet
  // by itself (beta #218, PR #247).
  // Spec: docs/internal/plans/plugins.md (section 3.1)
  const pluginJobs = useJobs();
  // A door gives its job the note it sits in (beta #240 item 4); the viewer's
  // door names none and takes the note open in the pane.
  const pluginRequest = usePluginRequest();
  useEffect(() => {
    if (!pluginJobs.length) return;
    const gated = new Set(gatedIdsKey.split(' '));
    const live = new Map(notes.map((n) => [n.id, n]));
    for (const job of pluginJobs) {
      if (!job.noteId) continue;
      const n = live.get(job.noteId);
      if (!n || n.deleted || n.trashed || gated.has(job.noteId)) stopJobsForNote(job.noteId);
    }
  }, [pluginJobs, notes, gatedIdsKey]);
  useEffect(() => () => {
    stopAllJobs();
    closePluginSheet();
  }, []);
  useEffect(() => restorePlugins(auth.isPro), [auth.isPro]);
  // With Settings > Plugins, the meaning index is fed whenever Smart
  // connections is on, from boot, so Find duplicates and the tag and folder
  // suggestions work with Suggested connections off and before a note opens.
  // Spec: docs/internal/plans/plugins.md (section 5, The meaning index)
  const pluginsFeed = pluginsShown();
  const meaningInput = useMemo(() => {
    if (!pluginsFeed || !meaningOn) return NO_NOTES;
    const gated = new Set(gatedIdsKey.split(' '));
    return notes.filter((n) => isRelatedSource(n) && !gated.has(n.id));
  }, [pluginsFeed, meaningOn, notes, gatedIdsKey]);
  const deferredMeaningInput = useDeferredValue(meaningInput);
  const meaningVersion = useIndexSync(pluginsFeed ? deferredMeaningInput : meaningOn ? deferredRelatedInput : NO_NOTES, MEANING_INDEX);
  // Both counters only grow, so their sum bumps whenever either index changes.
  const relatedIndexVersion = relatedWordsVersion + meaningVersion;
  return { liveLinkNotes, linkIndex, fileUses, pluginRequest, relatedIndexVersion };
}
