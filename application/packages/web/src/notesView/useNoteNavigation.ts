import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import { openExternal } from '../openExternal';
import { noteLinkKey, parseNoteLinkTarget, resolveNoteLinkMatches } from '../noteLinks';
import { bookmarkHttpUrl, parseLinkBody } from '../linkBody';
import { inSection, sectionOf, shutSectionOfLink } from '../sectionLock';
import { folderSpaces, liveSpaceIds, noteSpace, type SpaceId } from '../spaces';
import { loadLocalSettings } from '../userSettings';
import type { View } from '../views';
import { matchesVaultFilter } from '../loginBody';
import { noteLinkName, opensBookmarkOnClick } from '../notesViewUtils';
import { canvasItemKindOf } from '../canvas/meta';
import type { useOpenTabs } from './useOpenTabs';
import type { useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useNoteLists } from './useNoteLists';

type SpaceSwitch = Pick<ReturnType<typeof useSpacesState>, 'filterSpace' | 'setActiveSpace' | 'spaceName'> & {
  flashToast: (text: string) => void;
  t: TFunction<'notes'>;
};

// An automatic space switch can otherwise look like items have disappeared.
export function switchToNoteSpace(target: SpaceId | undefined, { filterSpace, setActiveSpace, spaceName, flashToast, t }: SpaceSwitch) {
  if (!target || target === filterSpace) return;
  setActiveSpace(target);
  flashToast(t('shell:spaces.switchedToSpace', { space: spaceName(target) }));
}

type RevealOptions = {
  openBookmark?: boolean;
  selectBookmarkForEdit?: (id: string) => Promise<void>;
};

/**
 * Opening a template and revealing any note from outside the current list (clearing blocking filters,
 * switching pillar or Space, and opening unlocked bookmarks).
 */
export function useNoteReveal(args: {
  shell: ReturnType<typeof useShellState>;
  sideNoteId?: string | null;
  spacesBag: ReturnType<typeof useSpacesState>;
  openTabs: ReturnType<typeof useOpenTabs>;
  tabFollowRef: RefObject<string | null>;
  isNoteLocked: (n: LocalNote) => boolean;
  inScope: (n: LocalNote) => boolean;
  t: TFunction<'notes', undefined>;
}) {
  const { shell, spacesBag, openTabs, tabFollowRef, isNoteLocked, inScope, sideNoteId, t } = args;
  const {
    view, setView, openItemsInTabs, selectedId, setSelectedId, setDrawerOpen, setSelectedTag, setSelectedFolder, flashToast, search,
    setSearch, vaultFilter, setVaultFilter, canvasFilter, setCanvasFilter, linkTargetRef,
  } = shell;
  const { filterSpace, spaceOfFolder, setActiveSpace, spaceName } = spacesBag;
  const openTemplateNow = useCallback(
    (id: string) => {
      if (view === 'trash' || view === 'markdown' || view === 'calendar') setView('all');
      if (openItemsInTabs || openTabs.tabs.length > 0) {
        openTabs.addTabs([id]);
        tabFollowRef.current = id;
      }
      setSelectedId(id);
      setDrawerOpen(false);
    },
    [view, openItemsInTabs, openTabs],
  );

  // ── Reveal a note from outside the list ───────────────────────────
  // Shared by the note-link jump and ID & Sync's "Open": both arrive from
  // outside the list, so both must clear whatever scope would bounce the
  // selection straight back.
  const revealNoteNow = useCallback(
    (match: LocalNote, opts?: RevealOptions, target?: SpaceId) => {
      if (match.type === 'template' && match.trashed !== 1) {
        openTemplateNow(match.id);
        return;
      }
      // A bookmark is a URL, not an editor document: selecting it would land
      // on an empty Notes pane. Open the URL, as a bookmark row click does,
      // gate included: behind a closed gate it is selected, never opened, so
      // its address stays behind the PIN. A shortcut passes `openBookmark: false`
      // and lands on the bookmark's own editor in its pillar.
      const bookmarkUrl =
        opensBookmarkOnClick(match, isNoteLocked(match)) ? bookmarkHttpUrl(parseLinkBody(match.body).url) : '';
      if (opts?.openBookmark !== false) {
        if (bookmarkUrl) {
          openExternal(bookmarkUrl, { browser: true });
          setDrawerOpen(false);
          return;
        }
      }
      // Switch pillar so the auto-select effect doesn't snap back. A
      // trashed note lives in the Trash view; the link jump never sends
      // one here (it searches live notes), ID & Sync can.
      const targetView: View =
        match.trashed === 1 ? 'trash' :
        match.archived === 1 ? 'archive' :
        match.type === 'journal' ? 'journal' :
        match.type === 'task' || match.type === 'taskItem' || match.type === 'taskGroup' ? 'tasks' :
        match.type === 'file' ? 'files' :
        match.type === 'login' || match.type === 'card' || match.type === 'identity' || match.type === 'ssh-key' || match.type === 'wifi' || match.type === 'persona' || match.type === 'custom' ? 'vault' :
        match.type === 'contact' ? 'contacts' :
        match.type === 'event' ? 'calendar' :
        match.type === 'drawing' || match.type === 'canvas' || match.type === 'doodle' ? 'drawings' :
        // A bookmark reaches here from a shortcut, or with a URL that is
        // missing or unparseable: show it in its own pillar.
        match.type === 'link' ? 'bookmarks' :
        'all';
      setView(targetView);
      // The pillar alone is not enough. A tag, a folder, a search and the Vault
      // type filter each scope the LIST, and the auto-select effect above
      // replaces any selection the list does not hold, so a link into a note
      // the filter hides would bounce straight back. Clear whatever hides the
      // target; a filter the target passes is the user's context and stays.
      if (!inScope(match)) {
        setSelectedTag(null);
        setSelectedFolder(null);
      }
      if (match.trashed !== 1) switchToNoteSpace(target, { filterSpace, setActiveSpace, spaceName, flashToast, t });
      // Search is left behind either way: the results list is the thing the
      // reader just navigated out of, and testing membership costs a second
      // index query to keep a box that is now stale.
      if (search) setSearch('');
      // A filter the target passes stays: a login with a passkey keeps Passkeys.
      if (vaultFilter !== 'all' && !matchesVaultFilter(vaultFilter, match, isNoteLocked(match))) setVaultFilter('all');
      if (targetView === 'drawings' && canvasFilter !== 'all' && (isNoteLocked(match) || canvasItemKindOf(match) !== canvasFilter)) setCanvasFilter('all');
      linkTargetRef.current = match.id;
      if (match.type === 'link' && opts?.selectBookmarkForEdit) {
        void opts.selectBookmarkForEdit(match.id);
        return;
      }
      setSelectedId(match.id);
      setDrawerOpen(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inScope, search, vaultFilter, canvasFilter, isNoteLocked, filterSpace, spaceName, openTemplateNow, setActiveSpace]
  );
  const show = useCallback((id: string, open: () => void, switchesSpace = false) => {
    if (id !== selectedId && id !== sideNoteId &&
      requestLeaveVaultEdit(open, (leaving) => switchesSpace || leaving === selectedId)) return;
    open();
  }, [selectedId, sideNoteId]);
  const revealNote = useCallback((match: LocalNote, opts?: RevealOptions) => {
    const external = opts?.openBookmark !== false && opensBookmarkOnClick(match, isNoteLocked(match)) && bookmarkHttpUrl(parseLinkBody(match.body).url);
    if (external) return revealNoteNow(match, opts);
    // Quick add can persist a new root after this render. The draft guard
    // and the selection must agree on which space the new item belongs to.
    let folders = spaceOfFolder;
    if (filterSpace && match.folderId && !folders.has(match.folderId)) {
      const latest = loadLocalSettings();
      folders = folderSpaces(latest.folders, latest.itemStyles, new Set(liveSpaceIds(latest.spaceSlots)));
    }
    const target = filterSpace ? noteSpace(match, folders) : undefined;
    show(match.id, () => revealNoteNow(match, opts, target), !!target && target !== filterSpace);
  }, [filterSpace, isNoteLocked, revealNoteNow, show, spaceOfFolder]);
  const openTemplate = useCallback((id: string) => show(id, () => openTemplateNow(id)), [openTemplateNow, show]);
  return { openTemplate, revealNote };
}

/**
 * Navigating to a note by note-link target (handling headings, shut sections, ambiguity, and creation prompts)
 * or directly by ID from Settings.
 */
export function useNoteNavigation(args: {
  shell: ReturnType<typeof useShellState>;
  noteLists: ReturnType<typeof useNoteLists>;
  isNoteLocked: (n: LocalNote) => boolean;
  revealNote: (match: LocalNote, opts?: RevealOptions) => void;
  setPendingHeading: Dispatch<SetStateAction<{ noteId: string; heading: string; code?: undefined } | { noteId: string; code: string; heading?: undefined } | null>>;
  shutViews: ReadonlySet<View>;
  handleSelectView: (next: View) => Promise<void>;
  setWikiLinkAmbiguous: Dispatch<SetStateAction<{ title: string; heading: string | null } | null>>;
  setWikiLinkCreatePending: Dispatch<SetStateAction<string | null>>;
}) {
  const {
    shell, noteLists, isNoteLocked, revealNote, setPendingHeading, shutViews, handleSelectView, setWikiLinkAmbiguous,
    setWikiLinkCreatePending,
  } = args;
  const { selectedId, allNotes, setShowSettings } = shell;
  const { liveNotes, allLiveNotes } = noteLists;
  // ── Wiki-link navigation ──────────────────────────────────────────
  // Find a note by title and select it. If no match exists, prompt
  // before creating - a stale link whose target was renamed should not
  // silently spawn a phantom note. Called from the WikiLink TipTap
  // extension when the user clicks a [[link]].
  const navigateToNoteByTitle = useCallback(
    async (target: string, sourceNoteId?: string) => {
      // `[[Note#Heading]]` opens the note at that heading; `[[#Heading]]`
      // names the heading in the note that holds the link.
      const keys = new Set(liveNotes.map((n) => noteLinkKey(noteLinkName(n, isNoteLocked(n)))));
      const { note, heading } = parseNoteLinkTarget(target, (name) => keys.has(noteLinkKey(name)));
      const here = note === '' ? liveNotes.find((n) => n.id === (sourceNoteId ?? selectedId)) : undefined;
      const matches = here ? [here] : resolveNoteLinkMatches(liveNotes, note, (n) => noteLinkName(n, isNoteLocked(n)));
      if (matches.length === 1) {
        const match = matches[0]!;
        if (match.id !== selectedId) revealNote(match);
        if (heading !== null) setPendingHeading({ noteId: match.id, heading });
        return;
      }
      // The prompts name the NOTE, so a link to a missing note offers to
      // create "Recipes" and never "Recipes#Bread".
      if (note === '') return;
      // A link into a shut section opens its gate; offering to create the
      // note would make a second item of that title (spec section 5).
      const behind = matches.length === 0 && shutViews.size
        ? shutSectionOfLink(resolveNoteLinkMatches(allLiveNotes, note, (n) => noteLinkName(n, true)), shutViews)
        : undefined;
      if (behind) {
        void handleSelectView(behind);
        return;
      }
      const named = note;
      if (matches.length > 1) {
        // Two live items carry this title, so the link names both and the
        // reader picks which one to open rather than being sent to whichever
        // the list happened to put first (an import arrives with whatever
        // timestamp its file declares).
        setWikiLinkAmbiguous({ title: named, heading });
        return;
      }
      // No match - ask before creating so a dangling link doesn't make junk.
      setWikiLinkCreatePending(named);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveNotes, allLiveNotes, shutViews, revealNote, selectedId]
  );

  /** ID & Sync's "Open" and Storage > Usage's "Largest items": leave
   *  settings and reveal the note past any filter, Space, Archive or Trash. */
  const openNoteById = useCallback(
    (id: string) => {
      const match = allNotes.find((n) => n.id === id);
      if (!match) return;
      setShowSettings(false);
      if (shutViews.size && inSection(match, shutViews)) {
        const own = sectionOf(match);
        void handleSelectView(own && shutViews.has(own) ? own : 'trash');
        return;
      }
      revealNote(match);
    },
    [allNotes, shutViews, handleSelectView, revealNote]
  );
  return { navigateToNoteByTitle, openNoteById };
}
