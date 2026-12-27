import { Suspense } from 'react';
import type { ReactNode, RefObject } from 'react';
import { TagInput } from '../../TagInput';
import { DrawingItem } from '../../drawing/DrawingItem';
import { NoteStateRow } from '../../readOnlyNotice';
import { lazyPart } from '../../chunkLoad';
import type { NoteEditorPaneProps } from './types';
import type { usePaneActions } from './usePaneActions';

const CanvasItemLazy = lazyPart(() => import('../../canvas/CanvasItem').then((m) => m.CanvasItem));
const DoodleItemLazy = lazyPart(() => import('../../doodle/DoodleItem').then((m) => m.DoodleItem));

/**
 * The body of a drawing, a canvas or a doodle. The pane calls it only behind the lock gate.
 */
export function renderCanvasBody(args: Pick<NoteEditorPaneProps['zen'], 'zenMode'>
  & Pick<NoteEditorPaneProps,
    'view' | 'selected' | 'tagCounts' | 'handleSelectTag' | 'folderChipFor' | 'suggestChipsFor' | 'editorRevision' |
    'onOpenNoteLink' | 'isItemProtected'
  >
  & Pick<NoteEditorPaneProps['paneRefs'], 'tagInputRef' | 'drawingFlushRef'>
  & Pick<NoteEditorPaneProps['editing'], 'handleTagsChange' | 'handleBodyChange'>
  & Pick<ReturnType<typeof usePaneActions>, 'states' | 'stateActions'>
  & {
    drawingFullScreen: RefObject<(() => void) | null>;
    barSlot: HTMLDivElement | null;
    editorKey: string;
    lookupEmbedNote: (rawTitle: string) => { id: string; title: string; excerpt: string; locked: boolean } | null;
    barRow: ReactNode;
  }) {
  const {
    zenMode, view, selected, tagInputRef, tagCounts, handleTagsChange, handleSelectTag, folderChipFor, suggestChipsFor, states,
    stateActions, editorRevision, drawingFullScreen, drawingFlushRef, barSlot, handleBodyChange, editorKey, onOpenNoteLink,
    lookupEmbedNote, barRow, isItemProtected,
  } = args;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!zenMode && view !== 'trash' && (
        <div className="pn-content-col">
          <TagInput
            key={`tags-${selected.id}`}
            ref={tagInputRef}
            tags={selected.tags}
            allTags={tagCounts.tags}
            onChange={(tags) => handleTagsChange(selected.id, tags)}
            onSelectTag={(tag) => void handleSelectTag(tag)}
            leading={folderChipFor(selected)}
            offers={suggestChipsFor(selected)}
            readOnly={selected.locked === 1}
          />
        </div>
      )}
      <NoteStateRow states={states} place="block" {...stateActions} />
      {/* Keyed by revision like the editors: restore/pull remounts from new body. */}
      {selected.type === 'drawing' ? (
        <DrawingItem
          key={`${selected.id}-${editorRevision}`}
          note={selected}
          openFullScreenRef={drawingFullScreen}
          flushRef={drawingFlushRef}
          toolbarSlot={barSlot}
          readOnly={view === 'trash' || selected.locked === 1}
          onBodyChange={(id, body) => void handleBodyChange(id, body, editorKey)}
          onOpenNoteLink={onOpenNoteLink}
        />
      ) : selected.type === 'canvas' ? (
        <Suspense fallback={null}>
          <CanvasItemLazy
            key={`${selected.id}-${editorRevision}`}
            note={selected}
            openFullScreenRef={drawingFullScreen}
            flushRef={drawingFlushRef}
            toolbarSlot={barSlot}
            readOnly={view === 'trash' || selected.locked === 1}
            onBodyChange={(id, body) => void handleBodyChange(id, body, editorKey)}
            onOpenNoteLink={onOpenNoteLink}
            lookupNote={lookupEmbedNote}
            isProtected={isItemProtected(selected)}
          />
        </Suspense>
      ) : (
        <Suspense fallback={null}>
          <DoodleItemLazy
            key={`${selected.id}-${editorRevision}`}
            note={selected}
            openFullScreenRef={drawingFullScreen}
            flushRef={drawingFlushRef}
            toolbarSlot={barSlot}
            readOnly={view === 'trash' || selected.locked === 1}
            onBodyChange={(id, body) => void handleBodyChange(id, body, editorKey)}
          />
        </Suspense>
      )}
      {barRow}
    </div>
  );
}
