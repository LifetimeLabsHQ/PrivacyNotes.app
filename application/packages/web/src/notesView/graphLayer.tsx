import { StatsModal, GraphModal } from './settingsCategories';
import { weekReflectionFor, noteLinkName, hasStructuredBody } from '../notesViewUtils';
import { CheckInUnitsContext } from '../checkIn';
import { updateNote } from '../notesRepo';
import { noteLinkKey, resolveNoteLinkMatches } from '../noteLinks';
import { shutSectionOfLink } from '../sectionLock';
import { setPairHidden } from '../dismissedSuggestions';
import { suggestionPairKey } from '../relatedLoader';
import type { JournalTrackerData } from '../trackerTypes';
import { LOCATION_KEY } from '../noteLocation';
import type { LocalNote } from '../db';
import type { UserSettings } from '../userSettings';
import type { Authed } from './shellTypes';
import type { Dispatch, SetStateAction, RefObject, MutableRefObject } from 'react';
import type { LinkIndex } from '../connectionsIndex';
import type { EditorHandle } from '../Editor';
import type { View } from '../views';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useNoteLists } from './useNoteLists';
import type { useSideBySide } from './useSideBySide';

/**
 * Statistics.
 */
export function renderStatsModal(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  isNoteLocked: (n: LocalNote) => boolean;
  auth: Authed;
  showTrackerEntries: (id: string) => void;
  showTrackerInCalendar: (id: string) => void;
  saveWeekReflection: (text: string) => Promise<void>;
}) {
  const { shell, settingsBag, isNoteLocked, auth, showTrackerEntries, showTrackerInCalendar, saveWeekReflection } = args;
  const { showStats, setShowStats, setShowUpgrade } = shell;
  const { notes, userSettings } = settingsBag;
  return showStats && (
    <StatsModal
      notes={notes}
      isNoteLocked={isNoteLocked}
      // Deleted medications included on purpose: their log entries
      // already count toward adherence, and without the template
      // nothing can resolve the id back into a name.
      medications={userSettings.medications}
      notesCreated={userSettings.notesCreated}
      firstSeenAt={userSettings.firstSeenAt}
      trackerSettings={userSettings.trackerSettings}
      factors={userSettings.factors}
      isPro={auth.isPro}
      onOpenUpgrade={() => { setShowStats(false); setShowUpgrade({ trigger: null }); }}
      onClose={() => setShowStats(false)}
      onShowEntries={showTrackerEntries}
      onShowInCalendar={showTrackerInCalendar}
      {...weekReflectionFor(notes, isNoteLocked, (text) => void saveWeekReflection(text))}
    />
  );
}

/**
 * The graph.
 */
export function renderGraphModal(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  noteLists: ReturnType<typeof useNoteLists>;
  sidePane: ReturnType<typeof useSideBySide>;
  checkInUnits: { weightUnit: "kg" | "lb"; waterUnit: "glasses" | "l" | "oz"; caffeineUnit: "cups" | "mg"; bloodGlucoseUnit: "mgdL" | "mmolL"; };
  graphNotes: LocalNote[];
  linkIndex: LinkIndex;
  graphIsNoteLocked: (n: LocalNote) => boolean;
  relatedIndexVersion: number;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  auth: Authed;
  setTagPickerFor: Dispatch<SetStateAction<string[] | null>>;
  openInTab: (ids: string[]) => void;
  openNoteById: (id: string) => void;
  latestNotesRef: RefObject<LocalNote[]>;
  isNoteLocked: (n: LocalNote) => boolean;
  editorRef: RefObject<EditorHandle | null>;
  sideEditorRef: RefObject<EditorHandle | null>;
  withFreshestBody: (n: LocalNote) => LocalNote;
  isEditorStale: (noteId: string) => boolean;
  flushEditingBody: () => void;
  resetEditorBody: (noteId: string, body: string) => void;
  editingBodyRef: MutableRefObject<Map<string, string>>;
  setEditorRevision: Dispatch<SetStateAction<number>>;
  refresh: () => Promise<LocalNote[]>;
  scheduleSync: () => void;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  setWikiLinkAmbiguous: Dispatch<SetStateAction<{ title: string; heading: string | null; } | null>>;
  handleSelectView: (next: View) => Promise<void>;
  createNoteFromWikiLink: (target: string) => Promise<void>;
  handleTrackersPatch: (id: string, patch: JournalTrackerData) => Promise<boolean>;
}) {
  const {
    shell, settingsBag, spacesBag, noteLists, sidePane, checkInUnits, graphNotes, linkIndex, graphIsNoteLocked,
    relatedIndexVersion, mutateSettings, auth, setTagPickerFor, openInTab, openNoteById, latestNotesRef, isNoteLocked,
    editorRef, sideEditorRef, withFreshestBody, isEditorStale, flushEditingBody, resetEditorBody, editingBodyRef,
    setEditorRevision, refresh, scheduleSync, revealNote, setWikiLinkAmbiguous, handleSelectView, createNoteFromWikiLink,
    handleTrackersPatch,
  } = args;
  const { showGraph, setShowUpgrade, setShowGraph, selectedId } = shell;
  const { userSettings, shutViews } = settingsBag;
  const { spacesOn, viewSpace } = spacesBag;
  const { liveNotes, allLiveNotes } = noteLists;
  const { sideRoom, offersSideBySide, openSideBySide, sideNoteId, focusAt, bumpRight, bumpLeft } = sidePane;
  return showGraph && (
    <CheckInUnitsContext.Provider value={checkInUnits}>
    <GraphModal
      notes={graphNotes}
      linkIndex={linkIndex}
      isNoteLocked={graphIsNoteLocked}
      itemStyles={userSettings.itemStyles}
      folders={userSettings.folders}
      relatedIndexVersion={relatedIndexVersion}
      linkSuggestions={userSettings.linkSuggestions}
      dismissedSuggestions={userSettings.dismissedSuggestions}
      graphViews={userSettings.graphViews}
      onGraphViewsChange={(updater) =>
        mutateSettings((prev) => {
          const graphViews = updater(prev.graphViews);
          return graphViews === prev.graphViews ? prev : { ...prev, graphViews };
        })
      }
      initialLens={showGraph.lens}
      initialFocusId={showGraph.focusId}
      initialRequestTick={showGraph.tick}
      spacesEnabled={spacesOn}
      activeSpace={spacesOn ? viewSpace : 'all'}
      isPro={auth.isPro}
      canNewTab
      canSideBySide={sideRoom ? offersSideBySide : undefined}
      onOpenPlacesUpgrade={() => setShowUpgrade({ trigger: 'graph' })}
      onAddTag={(noteId) => setTagPickerFor([noteId])}
      onOpenNote={(noteId, opts) => {
        if (!opts?.keepOpen) setShowGraph(null);
        if (opts?.sideBySide && sideRoom && offersSideBySide(noteId)) { openSideBySide(noteId); return; }
        if (opts?.newTab) { openInTab([noteId]); return; }
        openNoteById(noteId);
      }}
      onLinkNotes={async (sourceId, targetId, suggested) => {
        const [
          { addItemNoteLink, canStoreNoteLinks, insertEditorFootnoteNoteLink },
          { isEligibleGraphItem },
        ] = await Promise.all([import('../noteLinkEdit'), import('../graph/graphModel')]);
        const freshNotes = latestNotesRef.current;
        const source = freshNotes.find((n) => n.id === sourceId);
        const target = freshNotes.find((n) => n.id === targetId);
        if (!source || !target) return false;
        if (!isEligibleGraphItem(source, isNoteLocked) || !isEligibleGraphItem(target, isNoteLocked)) return false;
        if (!canStoreNoteLinks(source.type) || source.locked === 1) return false;
        const targetName = noteLinkName(target, isNoteLocked(target));
        if (!targetName) return false;
        if (linkIndex.outgoing.get(source.id)?.ids.includes(target.id)) return false;
        const openPaneEditor =
          source.id === selectedId
            ? editorRef.current
            : source.id === sideNoteId
              ? sideEditorRef.current
              : null;
        const currentBody = withFreshestBody(source).body;
        const nextBody = addItemNoteLink(
          { type: source.type, body: currentBody },
          targetName,
          Boolean(suggested),
        );
        if (nextBody === null) return false;
        if (!hasStructuredBody(source.type)) {
          const liveEditor = !isEditorStale(source.id) ? openPaneEditor?.getEditor() : null;
          if (
            liveEditor &&
            insertEditorFootnoteNoteLink(liveEditor, targetName, {
              suggested: Boolean(suggested),
              focus: false,
            })
          ) {
            openPaneEditor?.flushPendingSave();
            flushEditingBody();
            return true;
          }
        }
        // Keep editingBodyRef populated until after the liveEditor branch above so
        // handleBodyChange sees prevBody === known, then flush before direct Dexie write.
        flushEditingBody();
        const written = await updateNote(source.id, { body: nextBody });
        if (!written) return false;
        if (!hasStructuredBody(source.type)) {
          if (openPaneEditor && !isEditorStale(source.id) && openPaneEditor.replaceBody(nextBody)) {
            resetEditorBody(source.id, nextBody);
          } else {
            editingBodyRef.current.delete(source.id);
            if (source.id === selectedId) setEditorRevision((r) => r + 1);
            else if (source.id === sideNoteId) {
              if (focusAt === 'left') bumpRight();
              else bumpLeft();
            }
          }
        }
        await refresh();
        scheduleSync();
        return true;
      }}
      onUnlinkNotes={async (sourceId, targetId) => {
        const [
          { canStoreNoteLinks, removeItemNoteLink },
          { isEligibleGraphItem },
        ] = await Promise.all([import('../noteLinkEdit'), import('../graph/graphModel')]);
        const freshNotes = latestNotesRef.current;
        const source = freshNotes.find((n) => n.id === sourceId);
        const target = freshNotes.find((n) => n.id === targetId);
        if (!source || !target) return false;
        if (!isEligibleGraphItem(source, isNoteLocked) || !isEligibleGraphItem(target, isNoteLocked)) return false;
        if (!canStoreNoteLinks(source.type) || source.locked === 1) return false;
        const targetName = noteLinkName(target, isNoteLocked(target));
        if (!targetName) return false;
        const openPaneEditor =
          source.id === selectedId
            ? editorRef.current
            : source.id === sideNoteId
              ? sideEditorRef.current
              : null;
        const currentBody = withFreshestBody(source).body;
        const nextBody = removeItemNoteLink({ type: source.type, body: currentBody }, targetName);
        if (nextBody === null) return false;
        flushEditingBody();
        const written = await updateNote(source.id, { body: nextBody });
        if (!written) return false;
        if (!hasStructuredBody(source.type)) {
          if (openPaneEditor && !isEditorStale(source.id) && openPaneEditor.replaceBody(nextBody)) {
            resetEditorBody(source.id, nextBody);
          } else {
            editingBodyRef.current.delete(source.id);
            if (source.id === selectedId) setEditorRevision((r) => r + 1);
            else if (source.id === sideNoteId) {
              if (focusAt === 'left') bumpRight();
              else bumpLeft();
            }
          }
        }
        await refresh();
        scheduleSync();
        return true;
      }}
      onCreateMissingNote={async (title, opts) => {
        const named = title.trim();
        if (!noteLinkKey(named)) return;
        if (!opts?.keepOpen) setShowGraph(null);
        // A target behind a shut section or a locked untitled bookmark
        // lands in missing links; open its gate instead of creating a
        // second item of that title. Spec: docs/internal/specs/section-lock.md (section 5)
        const matches = resolveNoteLinkMatches(liveNotes, named, noteLinkName);
        if (matches.length === 1) {
          revealNote(matches[0]!);
          return;
        }
        if (matches.length > 1) {
          setWikiLinkAmbiguous({ title: named, heading: null });
          return;
        }
        const behind = shutViews.size
          ? shutSectionOfLink(resolveNoteLinkMatches(allLiveNotes, named, noteLinkName), shutViews)
          : undefined;
        if (behind) {
          await handleSelectView(behind);
          return;
        }
        await createNoteFromWikiLink(named);
      }}
      onDismissSuggestion={(sourceId, targetId) => {
        mutateSettings((prev) => ({
          ...prev,
          dismissedSuggestions: setPairHidden(prev.dismissedSuggestions, suggestionPairKey(sourceId, targetId), true),
        }));
      }}
      onUndismissSuggestion={(sourceId, targetId) => {
        mutateSettings((prev) => ({
          ...prev,
          dismissedSuggestions: setPairHidden(prev.dismissedSuggestions, suggestionPairKey(sourceId, targetId), false),
        }));
      }}
      onSetItemLocation={(noteId, location) => handleTrackersPatch(noteId, { [LOCATION_KEY]: location } as JournalTrackerData)}
      onClose={() => setShowGraph(null)}
    />
    </CheckInUnitsContext.Provider>
  );
}
