// The effects that carry props and settings into the live editor once it exists: the ready
// callback, the note id for the plugin doors, the place and photo handlers, read-only, the
// back-reference `editorRef`, the reminder picker position, invisibles, favicons, inline tags.
// One run of hooks of `EditorInner` in `Editor.tsx`, called in place: the effects keep their order.
import { useContext, useEffect, useRef, type ContextType, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Editor as TipTapEditor } from '@tiptap/react';
import { ShowLinksContext } from './showLinksContext';
import { refreshFavicons } from './editorFavicons';
import { registerPhotoGpsHandler } from './EncryptedImage';
import { registerGeoDropPlaceHandler } from './EncryptedAttachment';
import { syncInlineTagState } from './editorInlineTags';
import { setInlineTagSuggestions } from './InlineTagSuggestion';
import type { LooksContext } from './looks/LookGlyph';
import { setEditorNote } from './plugins/pluginDoors';
import type { TaskReminder } from './taskReminderSyntax';
import type { EditorProps } from './editorTypes';

/** Runs the effects; returns nothing. */
export function useEditorPropSync({
  editor,
  onReady,
  noteId,
  onSetNotePlace,
  place,
  onPhotoGps,
  readOnly,
  editorRef,
  reminderPicker,
  setReminderPicker,
  invisibles,
  favicons,
  allTags,
  tagLookStyles,
  onSelectTag,
}: {
  editor: TipTapEditor;
  onReady: EditorProps['onReady'];
  noteId: EditorProps['noteId'];
  onSetNotePlace: EditorProps['onSetNotePlace'];
  place: EditorProps['place'];
  onPhotoGps: EditorProps['onPhotoGps'];
  readOnly: boolean;
  editorRef: RefObject<TipTapEditor | null>;
  reminderPicker: { taskPos: number; current: TaskReminder | null } | null;
  setReminderPicker: Dispatch<SetStateAction<{ taskPos: number; current: TaskReminder | null } | null>>;
  invisibles: boolean;
  favicons: boolean;
  allTags: EditorProps['allTags'];
  tagLookStyles: ContextType<typeof LooksContext>['styles'];
  onSelectTag: EditorProps['onSelectTag'];
}) {
  // An effect can run against an editor TipTap has already destroyed: a
  // Suspense boundary that hides this tree and shows it again (Home's note
  // widget, under a lazy pane) reconnects the effects before useEditor makes
  // the next instance. Every effect below that reaches into the instance
  // checks `isDestroyed` first, and the new instance runs them again.
  useEffect(() => {
    if (editor && !editor.isDestroyed && onReady) onReady(editor);
    // Once per editor instance; a new callback identity is not a new editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // The plugin doors inside (pictures, PDF and audio chips) give their job this note.
  useEffect(() => {
    if (!editor) return;
    setEditorNote(editor, noteId ?? '');
    if (!editor.isDestroyed) setEditorNote(editor.view, noteId ?? '');
  }, [editor, noteId]);

  const onSetNotePlaceRef = useRef(onSetNotePlace);
  onSetNotePlaceRef.current = onSetNotePlace;
  const placeRef = useRef(place);
  placeRef.current = place;
  const onPhotoGpsRef = useRef(onPhotoGps);
  onPhotoGpsRef.current = onPhotoGps;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const view = editor.view;
    registerGeoDropPlaceHandler(view, (loc) => {
      if (!placeRef.current && onSetNotePlaceRef.current) {
        void onSetNotePlaceRef.current(loc);
      }
    });
    registerPhotoGpsHandler(view, (gps) => {
      onPhotoGpsRef.current?.(gps);
    });
    return () => {
      registerGeoDropPlaceHandler(view, null);
      registerPhotoGpsHandler(view, null);
    };
  }, [editor]);

  // Sync readOnly prop to TipTap's editable state. The editor is keyed by
  // note id so it doesn't remount when `locked` toggles - this effect
  // makes prevent-editing take effect immediately.
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  // Feed the back-reference declared above (see editorRef).
  useEffect(() => {
    editorRef.current = editor ?? null;
  }, [editor]);

  // Keep reminderPicker.taskPos mapped across edits/syncs while the popover is open
  // or lazy-loading; close it if the underlying taskItem was deleted or replaced.
  const reminderPickerOpen = reminderPicker !== null;
  useEffect(() => {
    if (!editor || !reminderPickerOpen) return;
    const onTx = ({ transaction }: { transaction: { docChanged: boolean; mapping: { mapResult: (pos: number) => { pos: number; deleted: boolean } } } }) => {
      if (!transaction.docChanged) return;
      setReminderPicker((cur) => {
        if (!cur) return cur;
        const mapped = transaction.mapping.mapResult(cur.taskPos);
        if (mapped.deleted) return null;
        const node = editor.state.doc.nodeAt(mapped.pos);
        if (!node || node.type.name !== 'taskItem') return null;
        return mapped.pos === cur.taskPos ? cur : { ...cur, taskPos: mapped.pos };
      });
    };
    editor.on('transaction', onTx);
    return () => { editor.off('transaction', onTx); };
  }, [editor, reminderPickerOpen]);

  // Sync the persisted invisible-characters preference to the extension. The
  // `visible` option only seeds the plugin at construction time, so the footer
  // toggle has to drive the command; the editor is keyed by note id, and this
  // effect is what carries the choice across a note switch.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (invisibles) editor.commands.showInvisibleCharacters();
    else editor.commands.hideInvisibleCharacters();
  }, [editor, invisibles]);

  // Same story for website icons: the plugin reads the preference when it
  // builds its decorations, so flipping the toggle has to ask for a rebuild.
  const showLinks = useContext(ShowLinksContext)?.value ?? true;
  useEffect(() => {
    refreshFavicons(editor && !editor.isDestroyed ? editor : null);
  }, [editor, favicons, showLinks]);

  // Keep inline `#tag` autocomplete suggestions, tag look colors, click handler
  // and read-only tooltip text in sync with host state.
  useEffect(() => {
    setInlineTagSuggestions(editor, allTags ?? []);
  }, [editor, allTags]);
  useEffect(() => {
    syncInlineTagState(editor, { styles: tagLookStyles, onSelect: onSelectTag });
  }, [editor, tagLookStyles, onSelectTag, readOnly]);
}
