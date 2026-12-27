import { StatsModal, GraphModal } from './settingsCategories';
import { weekReflectionFor, noteLinkName, hasStructuredBody } from '../notesViewUtils';
import { CheckInUnitsContext } from '../checkIn';
import { openEditorBody } from '../flushStash';
import { updateNoteFrom } from '../notesRepo';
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
import type { UnlinkOptions } from '../graph/modal/types';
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
      onOpenRewind={() => shell.setShowRewind(true)}
      notes={notes}
      isNoteLocked={isNoteLocked}
      // Deleted medications included on purpose: their log entries
      // already count toward adherence, and without the template
      // nothing can resolve the id back into a name.
      medications={userSettings.medications}
      notesCreated={userSettings.notesCreated}
      writingDays={userSettings.writingDays?.dates}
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
      {...graphLinkActions({
        nameOf: (target) => noteLinkName(target, isNoteLocked(target)),
        selectedId, sideNoteId, focusAt, bumpLeft, bumpRight, editorRef, sideEditorRef,
        latestNotesRef, linkIndex, isNoteLocked, withFreshestBody, isEditorStale, flushEditingBody,
        editingBodyRef, resetEditorBody, setEditorRevision, refresh, scheduleSync,
      })}
      onCreateMissingNote={async (title, opts) => {
        const named = title.trim();
        if (!noteLinkKey(named)) return;
        if (!opts?.keepOpen) setShowGraph(null);
        // A target behind a shut section or a locked untitled bookmark
        // lands in missing links; open its gate instead of creating a
        // second item of that title.
        const matches = resolveNoteLinkMatches(liveNotes, named, (n) => noteLinkName(n, isNoteLocked(n)));
        if (matches.length === 1) {
          revealNote(matches[0]!);
          return;
        }
        if (matches.length > 1) {
          setWikiLinkAmbiguous({ title: named, heading: null });
          return;
        }
        const behind = shutViews.size
          ? shutSectionOfLink(resolveNoteLinkMatches(allLiveNotes, named, (n) => noteLinkName(n, true)), shutViews)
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

type GraphArgs = Parameters<typeof renderGraphModal>[0];

function graphLinkActions(args: Pick<GraphArgs['shell'], 'selectedId'> & Pick<GraphArgs['sidePane'], 'sideNoteId' | 'focusAt' | 'bumpLeft' | 'bumpRight'> &
  Pick<GraphArgs, 'editorRef' | 'sideEditorRef' | 'latestNotesRef' | 'linkIndex' | 'isNoteLocked' | 'withFreshestBody' |
    'isEditorStale' | 'flushEditingBody' | 'editingBodyRef' | 'resetEditorBody' | 'setEditorRevision' | 'refresh' | 'scheduleSync'> & { nameOf: (note: LocalNote) => string }) {
  const {
    selectedId, sideNoteId, focusAt, bumpLeft, bumpRight, editorRef, sideEditorRef,
    latestNotesRef, linkIndex, isEditorStale, flushEditingBody,
    editingBodyRef, resetEditorBody, setEditorRevision, refresh, scheduleSync,
  } = args;
  async function editLink(sourceId: string, targetId: string, options: UnlinkOptions & {
    remove?: boolean; suggested?: boolean;
  }): Promise<boolean> {
    const { remove, suggested = false, offerUndo, restore } = options;
    const pane = sourceId === selectedId ? editorRef : sourceId === sideNoteId ? sideEditorRef : null;
    const handle = pane?.current;
    const [
      { addItemNoteLink, canStoreNoteLinks, insertEditorFootnoteNoteLink, removeItemNoteLink },
      { isEligibleGraphItem },
    ] = await Promise.all([import('../noteLinkEdit'), import('../graph/graphModel')]);
    const source = latestNotesRef.current.find((n) => n.id === sourceId);
    const target = latestNotesRef.current.find((n) => n.id === targetId);
    if (!source || !target || pane?.current !== handle) return false;
    if (!isEligibleGraphItem(source, args.isNoteLocked) || !isEligibleGraphItem(target, args.isNoteLocked)) return false;
    if (!canStoreNoteLinks(source.type) || source.locked === 1) return false;
    const targetName = args.nameOf(target);
    if (!targetName || (!remove && linkIndex.outgoing.get(sourceId)?.ids.includes(targetId))) return false;

    const draft = args.withFreshestBody(source).body;
    const structured = hasStructuredBody(source.type);
    const editor = !structured && handle?.getEditor();
    const doc = editor ? editor.state.doc : null;
    const shown = pane && !structured ? openEditorBody(sourceId) : undefined;
    if (pane && (isEditorStale(sourceId) || (shown !== undefined && shown !== draft))) return false;
    if (!remove && editor && addItemNoteLink({ type: source.type, body: draft }, targetName, suggested) !== null &&
        insertEditorFootnoteNoteLink(editor, targetName, { suggested, focus: false })) {
      handle?.flushPendingSave();
      flushEditingBody();
      return true;
    }

    // Closed notes can be newer than the graph. An open pane must still
    // match the row so its Undo history cannot restore an older document.
    const buffered = editingBodyRef.current.has(sourceId);
    flushEditingBody();
    const unchanged = () => pane?.current === handle && (!editor || editor.state.doc === doc) &&
      !editingBodyRef.current.has(sourceId) && (!pane || (!isEditorStale(sourceId) &&
        (structured || openEditorBody(sourceId) === shown)));
    let before = '';
    let updatedAt = '';
    const written = await updateNoteFrom(sourceId, (current) => {
      if (!unchanged() || current.type !== source.type || current.locked === 1 ||
          !isEligibleGraphItem(current, args.isNoteLocked) || ((pane || buffered) && current.body !== draft)) return null;
      if (restore) {
        return current.updatedAt === restore.updatedAt && current.body === restore.after
          ? { body: restore.before } : null;
      }
      before = current.body;
      const body = remove ? removeItemNoteLink(current, targetName) : addItemNoteLink(current, targetName, suggested);
      return body === null ? null : { body };
    }, { onWrite: stamp => { updatedAt = stamp.updatedAt; } });
    if (written?.body === undefined) return false;
    if (offerUndo && updatedAt) offerUndo({ before, after: written.body, updatedAt });
    if (pane && !structured && unchanged()) {
      if (handle?.replaceBody(written.body)) resetEditorBody(sourceId, written.body);
      else if (sourceId === selectedId) setEditorRevision((r) => r + 1);
      else if (focusAt === 'left') bumpRight();
      else bumpLeft();
    }
    await refresh();
    scheduleSync();
    return true;
  }

  return {
    onLinkNotes: (source: string, target: string, suggested?: boolean) => editLink(source, target, { suggested }),
    onUnlinkNotes: (source: string, target: string, options?: UnlinkOptions) => editLink(source, target, { remove: true, ...options }),
  };
}
