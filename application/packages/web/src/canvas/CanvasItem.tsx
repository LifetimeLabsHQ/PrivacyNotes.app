/**
 * Canvas ('canvas') item shell in the editor pane and full-screen Modal.
 * Mirrors `DrawingItem.tsx`: loads `CanvasFlow` lazily via `lazyPart`, keeps
 * `NotesView` modules out of the xyflow chunk, exports `CanvasVersion`.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import type { LocalNote } from '../db';
import { lazyModal, lazyPart } from '../chunkLoad';
import { Modal, Spinner } from '../ui';
import { ConfirmModal } from '../ConfirmModal';
import { isEditableTarget } from '../ContextMenu';
import { pushEscapeHandler } from '../useEscapeToClose';
import { openExternal } from '../openExternal';
import { wholeNoteLink } from '../noteLinks';
import { deriveDisplayTitle } from '../notesViewUtils';
import { stashPendingEdit } from '../flushStash';
import { useTheme } from '../theme';
import { pictureDataUrl, storeDrawingPicture } from '../drawing/pictures';
import { parseCanvas, sanitizeCanvasLink } from './doc';
import { canvasToSvgXml } from './svg';
import type { NoteEmbedPreview } from './nodeContext';
import type { CanvasFlowCommands } from './CanvasFlow';

const CanvasFlow = lazyPart(() => import('./CanvasFlow').then((m) => m.default));
const CanvasHotkeys = lazyModal(() => import('./CanvasHotkeys').then((m) => m.default));

function useCanvasKeys() {
  const [open, setOpen] = useState(false);
  return {
    open: () => setOpen(true),
    window: open ? <CanvasHotkeys layer="z-[60]" onClose={() => setOpen(false)} /> : null,
    onKeyDownCapture: (e: React.KeyboardEvent) => {
      if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
    },
  };
}

export function CanvasItem({
  note,
  shared,
  isProtected,
  readOnly,
  onBodyChange,
  onOpenNoteLink,
  lookupNote,
  openFullScreenRef,
  flushRef,
  toolbarSlot,
}: {
  note: LocalNote;
  shared?: boolean;
  isProtected?: boolean;
  readOnly: boolean;
  onBodyChange: (id: string, body: string) => void;
  onOpenNoteLink?: (target: string) => void;
  lookupNote?: (title: string) => NoteEmbedPreview | null;
  openFullScreenRef?: React.RefObject<(() => void) | null>;
  flushRef?: React.RefObject<(() => void) | null>;
  toolbarSlot?: HTMLElement | null;
}) {
  const { t } = useTranslation('notes');
  const [fullScreen, setFullScreen] = useState(false);
  const [canvasOwnsEscape, setCanvasOwnsEscape] = useState(false);
  const [confirmConvert, setConfirmConvert] = useState(false);
  const keys = useCanvasKeys();

  const latestBody = useRef(note.body);
  const prevPropBody = useRef(note.body);
  const pendingEchoes = useRef<string[]>([]);
  const latestId = useRef(note.id);
  if (latestId.current !== note.id) {
    latestId.current = note.id;
    latestBody.current = note.body;
    prevPropBody.current = note.body;
    pendingEchoes.current = [];
  } else if (note.body !== prevPropBody.current) {
    prevPropBody.current = note.body;
    const echoIdx = pendingEchoes.current.indexOf(note.body);
    if (echoIdx !== -1) {
      pendingEchoes.current.splice(0, echoIdx + 1);
    } else {
      pendingEchoes.current = [];
      latestBody.current = note.body;
    }
  }

  const flush = useRef<(() => void) | null>(null);
  const commands = useRef<CanvasFlowCommands | null>(null);

  const moveTo = (full: boolean) => {
    flush.current?.();
    setCanvasOwnsEscape(false);
    setFullScreen(full);
  };
  if (openFullScreenRef) openFullScreenRef.current = () => moveTo(true);

  useEffect(() => {
    if (!flushRef) return;
    const write = () => flush.current?.();
    flushRef.current = write;
    return () => {
      if (flushRef.current === write) flushRef.current = null;
    };
  }, [flushRef]);

  useEffect(() => {
    if (!canvasOwnsEscape) return;
    return pushEscapeHandler(() => commands.current?.escape(), false, true);
  }, [canvasOwnsEscape]);

  const id = note.id;
  const openLink = useCallback((link: string) => {
    const target = wholeNoteLink(link);
    if (target === null) {
      const url = sanitizeCanvasLink(link);
      if (url) openExternal(url, { browser: true });
    } else {
      flush.current?.();
      setFullScreen(false);
      onOpenNoteLink?.(target);
    }
  }, [onOpenNoteLink]);

  const leaving = useRef(false);
  const handleBody = useCallback((noteId: string, body: string) => {
    if (!shared && leaving.current) stashPendingEdit(noteId, body);
    if (noteId === latestId.current) {
      const queue = pendingEchoes.current;
      queue.push(body);
      if (queue.length > 24) queue.splice(0, queue.length - 24);
      latestBody.current = body;
    }
    onBodyChange(noteId, body);
  }, [shared, onBodyChange]);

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

  const renderFlow = (where: 'pane' | 'window') => (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner size={24} /></div>}>
      <CanvasFlow
        key={`${id}-${where}`}
        noteId={id}
        body={latestBody.current}
        readOnly={readOnly}
        pinProtected={note.pinProtected === 1 || isProtected}
        onBodyChange={handleBody}
        loadPicture={shared ? undefined : pictureDataUrl}
        storePicture={shared ? undefined : storeDrawingPicture}
        lookupNote={lookupNote}
        onOpenLink={openLink}
        onEscapeOwnedChange={setCanvasOwnsEscape}
        onShowKeys={keys.open}
        onRequestConvert={() => setConfirmConvert(true)}
        flushRef={flush}
        commandsRef={commands}
        toolbarSlot={where === 'pane' ? toolbarSlot : undefined}
      />
    </Suspense>
  );

  return (
    <>
      <div
        data-no-app-menu
        className="relative flex min-h-0 flex-1 flex-col"
        onKeyDownCapture={keys.onKeyDownCapture}
        onPointerLeave={() => flush.current?.()}
      >
        {!fullScreen && renderFlow('pane')}
      </div>
      {fullScreen && (
        <Modal
          title={deriveDisplayTitle(note)}
          header="bar"
          onClose={() => moveTo(false)}
          closeOnBackdrop={false}
          className="flex h-full max-w-none flex-col overflow-hidden"
        >
          <div
            data-no-app-menu
            className="relative flex min-h-0 flex-1 flex-col"
            onKeyDownCapture={keys.onKeyDownCapture}
          >
            {renderFlow('window')}
          </div>
        </Modal>
      )}
      {keys.window}
      {confirmConvert && (
        <ConfirmModal
          layer="z-[60]"
          title={t('canvas.convertTitle')}
          confirmLabel={t('canvas.convertToBoard')}
          onConfirm={() => {
            setConfirmConvert(false);
            commands.current?.convertToBoard();
          }}
          onClose={() => setConfirmConvert(false)}
        >
          {t('canvas.convertBody')}
        </ConfirmModal>
      )}
    </>
  );
}

/**
 * Lightweight read-only Canvas version preview for Note History.
 * Renders pure vector SVG (`svg.ts`) so viewing history never loads `@xyflow/react`.
 */
export function CanvasVersion({ body }: { body: string }) {
  const { t } = useTranslation('notes');
  const { theme } = useTheme();
  const darkMode = theme === 'dark';
  const doc = useMemo(() => parseCanvas(body), [body]);
  const [pictures, setPictures] = useState<Map<string, string>>(() => new Map());

  useEffect(() => {
    let active = true;
    const sources = new Set<string>();
    for (const node of doc?.nodes ?? []) {
      if (node.data.src?.startsWith('pn:img/')) sources.add(node.data.src);
    }
    if (!sources.size) {
      setPictures((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }
    const queue = sources.values();
    const next = new Map<string, string>();
    async function load() {
      for (const src of queue) {
        if (!active) return;
        const url = await pictureDataUrl(src);
        if (url) next.set(src, url);
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, sources.size) }, load)).then(() => {
      if (active) setPictures(next);
    });
    return () => {
      active = false;
    };
  }, [doc]);

  if (!doc) {
    return (
      <div className="rounded-lg border border-divider bg-surface-2 p-4 text-body text-pn-muted">
        {t('canvas.corruptTitle')}
      </div>
    );
  }

  const xml = canvasToSvgXml(doc, { background: true, darkMode }, pictures, (key) => i18n.t(key));
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;

  return (
    <div className="flex w-full items-center justify-center overflow-hidden rounded-lg border border-divider bg-surface-0 p-3">
      <img src={src} alt={t('newMenu.canvas')} className="max-h-[65vh] w-full object-contain" />
    </div>
  );
}
