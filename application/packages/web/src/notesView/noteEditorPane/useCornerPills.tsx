import { useState } from 'react';
import { MagnifyingGlass } from '../../icons';
import type { LocalNote } from '../../db';
import { EditorSlotPill } from '../../EditorSlotPill';
import type { useEditorSession } from '../../useNoteEditing';
import { proUnlocked } from '../../demo';
import { noteLinkName } from '../../notesViewUtils';
import { ConnectionsPill } from '../../ConnectionsPill';
import { linkInsertPoint, suggestionPairKey } from '../../relatedLoader';
import { setPairHidden } from '../../dismissedSuggestions';
import { keyText } from '../../shortcutMatch';
import { editorCommands } from '../../editorCommands';
import type { NoteEditorPaneProps } from './types';
import type { useTextViews } from './useTextViews';
import type { useBodyFocus } from './useBodyFocus';
import type { TFunction } from 'i18next';

/**
 * The pills in the corner of the text: find, and Connections with the two link actions of a link suggestion.
 */
export function useCornerPills(args: Pick<NoteEditorPaneProps,
    'selectedEditorMode' | 'bodyOverflows' | 'selected' | 'isNoteLocked' | 'userSettings' | 'mutateSettings' | 'view' | 'auth' |
    'onOpenGraph' | 'onRevealNote'
  >
  & Pick<ReturnType<typeof useTextViews>, 'split'>
  & Pick<NoteEditorPaneProps['paneRefs'], 'editorRef'>
  & Pick<NoteEditorPaneProps['layout'], 'isMobile'>
  & Pick<NoteEditorPaneProps['noteMenu'], 'onOpenOnDeviceAi'>
  & Pick<ReturnType<typeof useBodyFocus>, 'idle'>
  & {
    t: TFunction<'notes', undefined>;
    props: NoteEditorPaneProps;
    session: ReturnType<typeof useEditorSession>;
    readOnlyText: boolean;
  }) {
  const {
    selectedEditorMode, split, bodyOverflows, t, editorRef, isMobile, selected, isNoteLocked, props, userSettings, mutateSettings,
    session, view, readOnlyText, auth, onOpenOnDeviceAi, onOpenGraph, onRevealNote, idle,
  } = args;
  /**
   * The only control left in the editor's top-right slot, beside the
   * collapsed outline pill.
   *
   * The slot floats over the note's own text, so a control earns a place in
   * it by being able to take itself away again. The outline draws nothing on
   * a note without headings; find draws nothing on a note that fits the
   * screen, because there is nothing to scroll past and looking for a word
   * you can already see is not a thing anyone does. On a note short enough,
   * the corner is empty.
   *
   * Two controls that used to sit here have permanent homes elsewhere and
   * left. The markdown switch is the first row of the "..." menu and the
   * link under the word count. Invisible characters is a row in Settings >
   * Appearance and the toggle beside the word count. Neither could hide
   * itself, and three opaque boxes over the first line of every note is what
   * GitHub #265 reported.
   *
   * Find drives the rich editor's own search plugin through editorRef, so it
   * has nothing to act on over the markdown textarea and stays away there.
   * Spec: docs/internal/design/ui-patterns.md (section 80)
   */
  // In the Markdown view with its preview, the pill sits in the preview's
  // corner and opens the Markdown view's own find, over the text it searches.
  const findPill = (selectedEditorMode !== 'markdown' || split) && bodyOverflows ? (
    <EditorSlotPill
      label={t('common:palette.commands.find')}
      keys={keyText('find')}
      onClick={() => (selectedEditorMode === 'markdown' ? editorCommands.find?.() : editorRef.current?.toggleFind())}
      tabIndex={isMobile ? -1 : undefined}
    >
      <MagnifyingGlass />
    </EditorSlotPill>
  ) : null;

  const bodyControls = findPill;

  // The two link actions of a link suggestion (plan, "Link suggestions"):
  // "Link at the cursor" needs a cursor the reader placed in this note (a
  // focus since it opened); "Link as a footnote" puts its number at that
  // cursor, or without one at the end of the last paragraph, and the
  // note-link in the footnote list. The editor saves either like a typed change.
  // Spec: docs/internal/specs/related-notes.md
  const [cursorNoteId, setCursorNoteId] = useState('');
  const cursorPlaced = cursorNoteId === selected.id;
  const noteLinkNode = (n: LocalNote) => ({ type: 'wikiLink', attrs: { target: noteLinkName(n, isNoteLocked(n)), label: null, suggested: true } });
  const linkAtCursor = (n: LocalNote) => {
    const editor = editorRef.current?.getEditor();
    if (!editor || !cursorPlaced) return;
    const { $to } = editor.state.selection;
    // One character per inline atom, so text offsets match document offsets.
    const text = $to.parent.textBetween(0, $to.parent.content.size, undefined, '\ufffc');
    const point = linkInsertPoint(text, $to.parentOffset);
    const at = $to.start() + point.offset;
    const before = point.spaceBefore ? [{ type: 'text', text: ' ' }] : [];
    editor.chain().insertContentAt(at, [...before, noteLinkNode(n), { type: 'text', text: ' ' }]).run();
  };
  const linkAsFootnote = async (n: LocalNote) => {
    const editor = editorRef.current?.getEditor();
    if (!editor || editor.isDestroyed) return;
    const targetName = noteLinkName(n, isNoteLocked(n));
    const atCursor = cursorPlaced;
    const { insertEditorFootnoteNoteLink } = await import('../../noteLinkEdit');
    if (editor.isDestroyed || editorRef.current?.getEditor() !== editor) return;
    insertEditorFootnoteNoteLink(editor, targetName, {
      atCursor,
      suggested: true,
    });
  };
  const [pinnedGraphCenterId, setPinnedGraphCenterId] = useState<string | null>(null);
  const connections = (open: boolean, onOpenChange: (open: boolean) => void) => (
    <ConnectionsPill
      note={selected}
      notes={props.liveLinkNotes}
      index={props.linkIndex}
      fileUse={props.fileUses.get(selected.id)}
      relatedIndexVersion={props.relatedIndexVersion}
      linkSuggestions={userSettings.linkSuggestions}
      onHideSuggestions={() => mutateSettings((prev) => ({ ...prev, linkSuggestions: false }))}
      dismissedSuggestions={userSettings.dismissedSuggestions}
      liveBody={session.liveBody}
      linkActions={view === 'trash' || readOnlyText ? undefined : { cursorPlaced, onAtCursor: linkAtCursor, onAsFootnote: linkAsFootnote }}
      onDismissSuggestion={(n) => mutateSettings((prev) => ({
        ...prev,
        dismissedSuggestions: setPairHidden(prev.dismissedSuggestions, suggestionPairKey(selected.id, n.id), true),
      }))}
      onRestoreSuggestion={(n) => mutateSettings((prev) => ({
        ...prev,
        dismissedSuggestions: setPairHidden(prev.dismissedSuggestions, suggestionPairKey(selected.id, n.id), false),
      }))}
      meaningDoor={{ pro: !proUnlocked(auth.isPro), onOpen: onOpenOnDeviceAi }}
      itemStyles={userSettings.itemStyles}
      folders={userSettings.folders}
      isPro={proUnlocked(auth.isPro)}
      pinnedCenterId={pinnedGraphCenterId}
      onPinnedCenterChange={setPinnedGraphCenterId}
      onOpenFullGraph={(id) => {
        onOpenGraph?.({ lens: 'graph', focusId: id });
      }}
      isNoteLocked={isNoteLocked}
      onOpen={onRevealNote}
      open={open}
      onOpenChange={onOpenChange}
      tabIndex={isMobile ? -1 : undefined}
      idle={idle}
    />
  );
  return {
    findPill, bodyControls, setCursorNoteId, connections,
  };
}
