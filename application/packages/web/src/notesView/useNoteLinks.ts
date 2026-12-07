import { useCallback, useMemo, useEffect, type RefObject } from 'react';
import { createNote } from '../notesRepo';
import { noteLinkName } from '../notesViewUtils';
import { type WikiLinkStatusResolver, resolveWikiLinkStatus, setWikiLinkNoteTitles, setWikiLinkStatusResolver, setWikiLinkNoteContext } from '../NoteLinkSuggestion';
import { noteLinkKey, parseNoteLinkTarget, resolveNoteLinkMatches } from '../noteLinks';
import { shutSectionOfLink } from '../sectionLock';
import { noteHeadingsFor } from '../noteHeadings';
import type { EditorHandle } from '../Editor';
import type { LocalNote } from '../db';
import { setWikiLinkNavigator } from '../NoteLink';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useNoteLists } from './useNoteLists';

/**
 * Note-links in the editor: create the note a link names, resolve a link's status, and hand the editor both.
 */
export function useNoteLinks(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  noteLists: ReturnType<typeof useNoteLists>;
  spaceFolderForNew: () => string | null;
  refresh: () => Promise<LocalNote[]>;
  inScope: (n: LocalNote) => boolean;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  navigateToNoteByTitle: (target: string, sourceNoteId?: string) => Promise<void>;
  editorRef: RefObject<EditorHandle | null>;
  selected: LocalNote | null;
  sideEditorRef: RefObject<EditorHandle | null>;
  sideNote: LocalNote | null;
}) {
  const {
    shell, settingsBag, spacesBag, noteLists, spaceFolderForNew, refresh, inScope, isNoteLocked, gatedIdsKey,
    navigateToNoteByTitle, editorRef, selected, sideEditorRef, sideNote,
  } = args;
  const { setView, setSelectedTag, setSelectedFolder, search, setSearch, linkTargetRef, setSelectedId, setDrawerOpen } = shell;
  const { userSettings, shutViews } = settingsBag;
  const { activeSpace, spaceName, spaceOfFolder } = spacesBag;
  const { liveNotes, allLiveNotes } = noteLists;
  // Confirmed via the modal: create the note for a dangling wiki-link
  // and navigate to it.
  const createNoteFromWikiLink = useCallback(
    async (target: string) => {
      const note = await createNote(target, '', undefined, false, 'note', spaceFolderForNew());
      await refresh();
      setView('all');
      // Same trap as the jump above, one click later: a note born from a link
      // carries no tag and no folder, so an active filter hides it and the
      // auto-select effect bounced the editor back to whatever the filter did
      // leave. The note was created and then went missing. It does NOT
      // inherit the filter the way "+ New Note" does - the link named a
      // target, not a place to file it - so the filter is what gives way.
      if (!inScope(note)) {
        setSelectedTag(null);
        setSelectedFolder(null);
      }
      if (search) setSearch('');
      linkTargetRef.current = note.id;
      setSelectedId(note.id);
      setDrawerOpen(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refresh, inScope, search, activeSpace, spaceName, spaceOfFolder, userSettings.folders]
  );

  // Wire the navigator + autocomplete titles into the editor whenever
  // it mounts (the editor is keyed by note id, so it remounts on switch).
  const noteTitles = useMemo(
    // `noteLinkName`, not `n.title`: an unnamed bookmark stores an empty title
    // and shows its domain, so reading the raw title left it out of the menu
    // while the app called it "github.com" everywhere else.
    // A note behind a closed gate is offered by its stored title alone.
    // Every space: a link resolves into the other space and switches to it,
    // so the picker offers what a click can open.
    () => liveNotes
      .map((n) => ({ id: n.id, title: noteLinkName(n, isNoteLocked(n)), type: n.type, archived: n.archived === 1 }))
      .filter((e) => e.title),
    // gatedIdsKey: the lock predicate is a fresh function each render, and
    // this is the value that changes when its answer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveNotes, gatedIdsKey]
  );

  // When a section is shut, a link into it still opens the section gate rather
  // than offering "Create note?", so keep it looking active without revealing
  // whether the hidden target is archived.
  const wikiLinkStatusResolver = useMemo<WikiLinkStatusResolver | undefined>(() => {
    if (shutViews.size === 0) return undefined;
    const keys = new Set(noteTitles.map((e) => noteLinkKey(e.title)));
    const hasNote = (name: string) => !!name && keys.has(noteLinkKey(name));
    return (target: string) => {
      const status = resolveWikiLinkStatus(noteTitles, target, hasNote);
      if (status !== 'missing') return status;
      const { note } = parseNoteLinkTarget(target, hasNote);
      if (!note) return 'active';
      const behind = shutSectionOfLink(resolveNoteLinkMatches(allLiveNotes, note, noteLinkName), shutViews);
      return behind ? 'active' : 'missing';
    };
  }, [shutViews, noteTitles, allLiveNotes]);

  useEffect(() => {
    const headingsOf = (id: string) => {
      const n = liveNotes.find((x) => x.id === id);
      return n ? noteHeadingsFor(n, isNoteLocked(n)) : [];
    };
    const wire = (tiptap: ReturnType<EditorHandle['getEditor']> | undefined, note: LocalNote | null | undefined) => {
      if (!tiptap) return;
      setWikiLinkNavigator(tiptap, navigateToNoteByTitle);
      setWikiLinkNoteTitles(tiptap, noteTitles);
      setWikiLinkStatusResolver(tiptap, wikiLinkStatusResolver);
      // The open note, as a link names it, and the headings a link into any
      // other note can point at. A note behind a closed lock answers
      // 'locked': its headings are its content.
      const open = note ? noteTitles.find((e) => e.id === note.id) ?? null : null;
      setWikiLinkNoteContext(tiptap, open, headingsOf);
    };
    wire(editorRef.current?.getEditor?.(), selected);
    wire(sideEditorRef.current?.getEditor?.(), sideNote);
  });
  return { createNoteFromWikiLink };
}
