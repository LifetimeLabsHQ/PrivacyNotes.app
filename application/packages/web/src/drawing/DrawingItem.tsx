/**
 * A drawing in the editor pane, and the same drawing over the whole app. Only one
 * canvas is mounted: opening the full-screen window closes the pane's, which writes
 * a waiting save, and the window's canvas opens from the newest body.
 */

// Set before the lazy canvas chunk loads.
import './assetPath';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { LocalNote } from '../db';
import { lazyModal, lazyPart } from '../chunkLoad';
import { Modal, Spinner } from '../ui';
import { ConfirmModal } from '../ConfirmModal';
import { useTranslation } from 'react-i18next';
import { isEditableTarget } from '../ContextMenu';
import { pushEscapeHandler } from '../useEscapeToClose';
import { useTheme } from '../theme';
import { openExternal } from '../openExternal';
import { wholeNoteLink } from '../noteLinks';
import { deriveDisplayTitle } from '../notesViewUtils';
import { stashPendingEdit } from '../flushStash';
import { looseDrawingFile, pictureDataUrl, storeDrawingPicture } from './pictures';
import { parseScene, serializeScene, withoutFrames } from './scene';
import { keepExtraThinOption, type ExtraThinHandle } from './extraThin';
import { keepLinkPopupInView } from './linkPopup';
import { useDrawingTips } from './DrawingTips';
import { DrawingToolbar, type DrawingToolState } from './DrawingToolbar';

const DrawingCanvas = lazyPart(() => import('./DrawingCanvas').then((m) => m.default));
const DrawingMenu = lazyPart(() => import('./DrawingMenu').then((m) => m.default));
const DrawingHotkeys = lazyModal(() => import('./DrawingHotkeys').then((m) => m.default));
/**
 * The drawing keys' window and its doors: the toolbar's Hotkeys button and `?`.
 * Excalidraw opens its own help on `?` whatever `canvasActions` says, so the
 * key is taken in the capture phase, before it reaches the canvas.
 */
function useDrawingKeys() {
  const [open, setOpen] = useState(false);
  return {
    open: () => setOpen(true),
    window: open ? <DrawingHotkeys onClose={() => setOpen(false)} /> : null,
    onKeyDownCapture: (e: React.KeyboardEvent) => {
      if (e.key !== '?' || isEditableTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
    },
  };
}
const SCENE = { parse: parseScene, serialize: serializeScene, withoutFrames };
const noop = () => {};
const noPicture = async () => null;
const noFile = async (_url: string, name: string) => new File([], name);

export function DrawingItem({ note, shared, readOnly, onBodyChange, onOpenNoteLink, openFullScreenRef, flushRef, toolbarSlot }: {
  note: LocalNote;
  shared?: boolean;
  /** Opens the note a shape's `[[Note]]` link names, as a click on a
   *  note-link in a note does. */
  onOpenNoteLink?: (target: string) => void;
  /** The pane's row under the scrolling column, for the toolbar at the
   *  bottom (the note editor's bar uses the same row). */
  toolbarSlot?: HTMLElement | null;
  /** Set to the call that opens the full-screen window, for the pane
   *  header's button. */
  openFullScreenRef?: React.RefObject<(() => void) | null>;
  /** Set to a call that writes the waiting save, for the app's export and
   *  close paths. */
  flushRef?: React.RefObject<(() => void) | null>;
  /** Locked or in the Trash: the canvas only shows. */
  readOnly: boolean;
  onBodyChange: (id: string, body: string) => void;
}) {
  const { theme } = useTheme();
  const { t } = useTranslation('notes');
  const [fullScreen, setFullScreen] = useState(false);
  const [canvasOwnsEscape, setCanvasOwnsEscape] = useState(false);
  const keys = useDrawingKeys();
  const tips = useDrawingTips();
  // What the toolbar shows: the canvas reports it on every change.
  const [toolState, setToolState] = useState<DrawingToolState>({ tool: 'selection', locked: false, zoom: 1, phone: false, styled: false, styleOpen: false, extraThin: false });
  const commands = useRef<{
    toggleStyle: () => void;
    resetView: () => void;
    setExtraThin: () => void;
    clear: () => void;
    escape: () => void;
    closeMenu: () => void;
    steps: () => void;
    linkShapeHeight: () => number | null;
  } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const windowRef = useRef<HTMLDivElement | null>(null);
  const extraThinHandle = useRef<ExtraThinHandle | null>(null);
  const extraThinRef = useRef(toolState.extraThin);
  extraThinRef.current = toolState.extraThin;
  const extraThinLabel = t('drawing.tools.extraThin');
  const latestBody = useRef(note.body);
  useEffect(() => keepLinkPopupInView(fullScreen ? windowRef.current : paneRef.current, () => commands.current?.linkShapeHeight() ?? null), [fullScreen]);
  useEffect(() => {
    const handle = keepExtraThinOption(
      fullScreen ? windowRef.current : paneRef.current,
      extraThinLabel,
      extraThinRef.current,
      () => commands.current?.setExtraThin(),
    );
    extraThinHandle.current = handle;
    return () => {
      if (extraThinHandle.current === handle) extraThinHandle.current = null;
      handle.dispose();
    };
  }, [fullScreen, extraThinLabel]);
  useEffect(() => {
    extraThinHandle.current?.setActive(toolState.extraThin);
  }, [toolState.extraThin]);
  const flush = useRef<(() => void) | null>(null);
  const moveTo = (full: boolean) => {
    flush.current?.();
    setCanvasOwnsEscape(false);
    setFullScreen(full);
  };
  if (openFullScreenRef) openFullScreenRef.current = () => moveTo(true);
  // Set in an effect, not in render: a remount (a restore) renders the new
  // canvas before the old one's cleanup runs.
  useEffect(() => {
    if (!flushRef) return;
    const write = () => flush.current?.();
    flushRef.current = write;
    return () => {
      if (flushRef.current === write) flushRef.current = null;
    };
  }, [flushRef]);
  // While Escape belongs to the canvas, the Android back button does what
  // Escape does there (closes the style panel, finishes a text box) before
  // it leaves the drawing or closes its window. The key stays the canvas's.
  useEffect(() => {
    if (!canvasOwnsEscape) return;
    return pushEscapeHandler(() => commands.current?.escape(), false, false);
  }, [canvasOwnsEscape]);
  const id = note.id;
  // A shape's link: `[[Note]]` opens that note, anything else goes to the
  // browser (openExternal takes web, mail and phone links only).
  const openLink = useCallback((link: string) => {
    const target = wholeNoteLink(link);
    if (target === null) openExternal(link, { browser: true });
    else onOpenNoteLink?.(target);
  }, [onOpenNoteLink]);
  // True while a closing or hidden tab writes the save still waiting.
  const leaving = useRef(false);
  const handleBody = useCallback((body: string) => {
    // Space IDs can collide with private notes on replay (sharedSpaceCanvasIsolation.test.ts).
    if (!shared && leaving.current) stashPendingEdit(id, body);
    latestBody.current = body;
    onBodyChange(id, body);
  }, [id, shared, onBodyChange]);
  useEffect(() => {
    const onLeave = (e: Event) => {
      if (e.type === 'visibilitychange' && document.visibilityState === 'visible') return;
      leaving.current = true;
      try {
        flush.current?.();
      } finally {
        leaving.current = false;
      }
    };
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onLeave);
    };
  }, []);
  // The pointer leaving the canvas writes the save still waiting, so the
  // header's export and history read the newest body.
  const onPointerLeave = () => {
    tips.onPointerLeave();
    flush.current?.();
  };

  const canvas = (where: 'pane' | 'window') => (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner size={24} /></div>}>
      <DrawingCanvas
        key={`${id}-${where}`}
        noteId={id}
        hostRef={where === 'pane' ? paneRef : windowRef}
        body={latestBody.current}
        scene={SCENE}
        readOnly={readOnly}
        theme={theme}
        onBodyChange={handleBody}
        loadPicture={shared ? noPicture : pictureDataUrl}
        storePicture={shared ? noPicture : storeDrawingPicture}
        toFile={shared ? noFile : looseDrawingFile}
        onOpenLink={openLink}
        onToolState={setToolState}
        onEscapeOwnedChange={setCanvasOwnsEscape}
        flushRef={flush}
        commandsRef={commands}
      />
    </Suspense>
  );

  const hideStyle = !toolState.phone && toolState.styled && !toolState.styleOpen;

  // The canvas has a right-click menu of its own (DrawingMenu.tsx), so the
  // app's menu stays out of it (`data-no-app-menu`).
  return (
    <>
      {!fullScreen && <DrawingToolbar canvasRef={paneRef} state={toolState} readOnly={readOnly} onShowKeys={keys.open} onStyle={() => commands.current?.toggleStyle()} onSteps={() => commands.current?.steps()} onResetView={() => commands.current?.resetView()} onReset={() => setConfirmReset(true)} slot={toolbarSlot} />}
      <div ref={paneRef} data-no-app-menu data-pn-style-hidden={hideStyle ? '' : undefined} className="relative flex min-h-0 flex-1 flex-col" onKeyDownCapture={keys.onKeyDownCapture} onPointerOver={tips.onPointerOver} onPointerLeave={onPointerLeave} onPointerDown={tips.onPointerDown}>
        {!fullScreen && canvas('pane')}
      </div>
      {keys.window}
      {confirmReset && (
        <ConfirmModal
          title={t('drawing.resetTitle')}
          confirmLabel={t('drawing.tools.reset')}
          onConfirm={() => {
            setConfirmReset(false);
            commands.current?.clear();
          }}
          onClose={() => setConfirmReset(false)}
        >
          {t('drawing.resetBody')}
        </ConfirmModal>
      )}
      {tips.view}
      <Suspense fallback={null}>
        <DrawingMenu host={fullScreen ? windowRef : paneRef} onDismiss={() => commands.current?.closeMenu()} />
      </Suspense>
      {fullScreen && (
        <Modal
          title={deriveDisplayTitle(note)}
          header="bar"
          onClose={() => moveTo(false)}
          escape={!canvasOwnsEscape}
          closeOnBackdrop={false}
          className="flex h-full max-w-none flex-col overflow-hidden"
        >
          <DrawingToolbar canvasRef={windowRef} state={toolState} readOnly={readOnly} onShowKeys={keys.open} onStyle={() => commands.current?.toggleStyle()} onSteps={() => commands.current?.steps()} onResetView={() => commands.current?.resetView()} onReset={() => setConfirmReset(true)} />
          <div ref={windowRef} data-no-app-menu data-pn-style-hidden={hideStyle ? '' : undefined} className="relative flex min-h-0 flex-1 flex-col" onKeyDownCapture={keys.onKeyDownCapture} onPointerOver={tips.onPointerOver} onPointerLeave={onPointerLeave} onPointerDown={tips.onPointerDown}>
            {canvas('window')}
          </div>
        </Modal>
      )}
    </>
  );
}

/**
 * A version of a drawing, read-only, for the history window: the same
 * canvas, drawn from the version's body. NotesView hands it to the window,
 * which is a lazy chunk and so imports none of this.
 */
export function DrawingVersion({ body }: { body: string }) {
  const { theme } = useTheme();
  const host = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={host} data-no-app-menu className="relative flex h-full min-h-80 flex-col">
      <Suspense fallback={null}>
        <DrawingCanvas
          body={body}
          scene={SCENE}
          readOnly
          theme={theme}
          onBodyChange={noop}
          loadPicture={pictureDataUrl}
          storePicture={noPicture}
          toFile={noFile}
          onOpenLink={(link) => openExternal(link, { browser: true })}
        />
        <DrawingMenu host={host} />
      </Suspense>
    </div>
  );
}
