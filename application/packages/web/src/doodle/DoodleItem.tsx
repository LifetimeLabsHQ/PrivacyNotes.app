/**
 * Standalone Doodle ('doodle') pane editor, full-screen Modal, and read-only
 * History preview (`DoodleVersion`). Reuses `DoodleBoard` and `doodleFormat.ts`
 * so standalone Doodles share the exact same drawing feel and pen engine as
 * inline TipTap doodle blocks.
 *
 * Spec: docs/internal/specs/canvas-xyflow.md (section 1.3 / 2.5)
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { Kbd, Modal } from '../ui';
import { isEditableTarget } from '../ContextMenu';
import { deriveDisplayTitle } from '../notesViewUtils';
import { stashPendingEdit } from '../flushStash';
import { KEY_OS } from '../shortcutMatch';
import { BOARD_HEIGHT_DEFAULT, parseDoodle, serializeDoodle, type DoodleData } from './doodleFormat';
import { DEFAULT_STYLE, type DoodleStroke, type DoodleStyle } from './doodleStyle';
import { setDoodlePen, useDoodle } from './doodleStore';
import { DoodleBoard, DoodlePenPanel, DoodleTools, fitDoodleView, type DoodleEdit, type DoodleViewBox } from './DoodleBoard';

const SAVE_DEBOUNCE_MS = 500;
const MAX_UNDO_STEPS = 50;

/**
 * Interactive standalone Doodle canvas mounted inside `NoteEditorPane` (and
 * optionally promoted into a full-screen `Modal`).
 */
export function DoodleItem({
  note,
  readOnly,
  onBodyChange,
  openFullScreenRef,
  flushRef,
  toolbarSlot,
}: {
  note: LocalNote;
  readOnly: boolean;
  onBodyChange: (id: string, body: string) => void;
  openFullScreenRef?: React.RefObject<(() => void) | null>;
  flushRef?: React.RefObject<(() => void) | null>;
  toolbarSlot?: HTMLElement | null;
}) {
  const { t } = useTranslation('editor');
  const { pen } = useDoodle();
  const [fullScreen, setFullScreen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);

  const [state, setState] = useState<{ doc: DoodleData | null; past: DoodleData[]; future: DoodleData[] }>(() => ({
    doc: parseDoodle(note.body),
    past: [],
    future: [],
  }));
  const stateRef = useRef(state);
  stateRef.current = state;
  const doc = state.doc;

  const latestBodyRef = useRef(note.body);
  const prevPropBodyRef = useRef(note.body);
  const pendingEchoesRef = useRef<string[]>([]);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leavingRef = useRef(false);
  const activeIdRef = useRef(note.id);
  const onBodyChangeRef = useRef(onBodyChange);
  onBodyChangeRef.current = onBodyChange;

  const commitWrite = useCallback((id: string, serialized: string) => {
    dirtyRef.current = false;
    latestBodyRef.current = serialized;
    const queue = pendingEchoesRef.current;
    queue.push(serialized);
    if (queue.length > 24) queue.splice(0, queue.length - 24);
    if (leavingRef.current) stashPendingEdit(id, serialized);
    onBodyChangeRef.current(id, serialized);
  }, []);

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    commitWrite(activeIdRef.current, latestBodyRef.current);
  }, [commitWrite]);

  // Reset local editor state only when switching notes or external conflict resolution replaces the body.
  useEffect(() => {
    if (activeIdRef.current !== note.id) {
      flush();
      activeIdRef.current = note.id;
      const next = { doc: parseDoodle(note.body), past: [] as DoodleData[], future: [] as DoodleData[] };
      stateRef.current = next;
      setState(next);
      latestBodyRef.current = note.body;
      prevPropBodyRef.current = note.body;
      pendingEchoesRef.current = [];
      dirtyRef.current = false;
      setFullScreen(false);
      return;
    }
    if (note.body === prevPropBodyRef.current) return;
    prevPropBodyRef.current = note.body;
    const echoIdx = pendingEchoesRef.current.indexOf(note.body);
    if (echoIdx !== -1) {
      pendingEchoesRef.current.splice(0, echoIdx + 1);
      return;
    }
    pendingEchoesRef.current = [];
    if (!dirtyRef.current && note.body !== latestBodyRef.current) {
      latestBodyRef.current = note.body;
      const next = { doc: parseDoodle(note.body), past: [] as DoodleData[], future: [] as DoodleData[] };
      stateRef.current = next;
      setState(next);
    }
  }, [note.id, note.body, flush]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      if (dirtyRef.current) {
        onBodyChangeRef.current(activeIdRef.current, latestBodyRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = flush;
    return () => {
      if (flushRef.current === flush) flushRef.current = null;
    };
  }, [flushRef, flush]);

  useEffect(() => {
    const onLeave = (e: Event) => {
      if (e.type === 'visibilitychange' && document.visibilityState === 'visible') return;
      leavingRef.current = true;
      try {
        flush();
      } finally {
        leavingRef.current = false;
      }
    };
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onLeave);
    };
  }, [flush]);

  const scheduleSave = useCallback((nextDoc: DoodleData) => {
    const serialized = serializeDoodle(nextDoc);
    latestBodyRef.current = serialized;
    dirtyRef.current = true;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (dirtyRef.current) commitWrite(activeIdRef.current, latestBodyRef.current);
    }, SAVE_DEBOUNCE_MS);
  }, [commitWrite]);

  const applyUpdate = useCallback((updater: (cur: DoodleData) => DoodleData) => {
    if (readOnly) return;
    const { doc: cur, past } = stateRef.current;
    if (!cur) return;
    const next = updater(cur);
    if (next === cur) return;
    const nextState = { doc: next, past: [...past.slice(-(MAX_UNDO_STEPS - 1)), cur], future: [] };
    stateRef.current = nextState;
    setState(nextState);
    scheduleSave(next);
  }, [readOnly, scheduleSave]);

  const undo = useCallback(() => {
    if (readOnly) return;
    const { doc: cur, past, future } = stateRef.current;
    if (!cur || past.length === 0) return;
    const prev = past[past.length - 1]!;
    const nextState = { doc: prev, past: past.slice(0, -1), future: [cur, ...future.slice(0, MAX_UNDO_STEPS - 1)] };
    stateRef.current = nextState;
    setState(nextState);
    scheduleSave(prev);
  }, [readOnly, scheduleSave]);

  const redo = useCallback(() => {
    if (readOnly) return;
    const { doc: cur, past, future } = stateRef.current;
    if (!cur || future.length === 0) return;
    const next = future[0]!;
    const nextState = { doc: next, past: [...past.slice(-(MAX_UNDO_STEPS - 1)), cur], future: future.slice(1) };
    stateRef.current = nextState;
    setState(nextState);
    scheduleSave(next);
  }, [readOnly, scheduleSave]);

  const moveTo = (full: boolean) => {
    flush();
    setFullScreen(full);
  };
  if (openFullScreenRef) openFullScreenRef.current = () => moveTo(true);

  const edit: DoodleEdit | null = doc && {
    data: doc,
    height: BOARD_HEIGHT_DEFAULT,
    editable: !readOnly,
    commit: (strokes: DoodleStroke[]) => applyUpdate((cur) => ({ ...cur, strokes })),
    setStyle: (patch: Partial<DoodleStyle>) => {
      applyUpdate((cur) => {
        const style = { ...(cur.style ?? DEFAULT_STYLE), ...patch };
        setDoodlePen({ style });
        return { ...cur, style };
      });
    },
    setPaper: (paper: string | null) => {
      applyUpdate((cur) => {
        setDoodlePen({ paper });
        return { ...cur, paper };
      });
    },
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isEditableTarget(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (!mod) return;
    if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    }
  };

  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    setKeysOpen(true);
  };

  const focusHostOnPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEditableTarget(e.target)) e.currentTarget.focus({ preventScroll: true });
  };

  if (!doc || !edit) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center">
        <div className="max-w-md rounded-xl border border-divider bg-surface-2 p-6 shadow-sm">
          <p className="text-title font-semibold text-pn">{t('notes:canvas.corruptTitle')}</p>
          <p className="mt-2 text-body text-pn-muted">{t('notes:canvas.corruptBody')}</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {!fullScreen && (
        <DoodleTools
          edit={edit}
          slot={toolbarSlot}
          onShowKeys={() => setKeysOpen(true)}
        />
      )}
      <div
        data-no-app-menu
        tabIndex={fullScreen ? undefined : 0}
        className="pn-doodle-item relative flex min-h-0 flex-1 flex-col outline-none"
        onKeyDownCapture={onKeyDownCapture}
        onKeyDown={onKeyDown}
        onPointerDown={focusHostOnPointerDown}
        onPointerLeave={flush}
      >
        {!fullScreen && <DoodleSurface edit={edit} showSidePanel={false} />}
      </div>
      {fullScreen && (
        <Modal
          title={deriveDisplayTitle(note)}
          header="bar"
          onClose={() => moveTo(false)}
          closeOnBackdrop={false}
          className="flex h-full max-w-none flex-col overflow-hidden"
        >
          <DoodleTools edit={edit} onShowKeys={() => setKeysOpen(true)} />
          <div
            data-no-app-menu
            tabIndex={0}
            className="pn-doodle-item flex min-h-0 flex-1 flex-col outline-none"
            onKeyDownCapture={onKeyDownCapture}
            onKeyDown={onKeyDown}
            onPointerDown={focusHostOnPointerDown}
          >
            <DoodleSurface edit={edit} showSidePanel={!readOnly && pen.panel} />
          </div>
        </Modal>
      )}
      {keysOpen && <DoodleHotkeysModal onClose={() => setKeysOpen(false)} />}
    </>
  );
}

function DoodleSurface({ edit, showSidePanel }: { edit: DoodleEdit; showSidePanel: boolean }) {
  const { t } = useTranslation('editor');
  const areaRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<DoodleViewBox | null>(null);
  const fit = useCallback(() => {
    const r = areaRef.current?.getBoundingClientRect();
    if (!r) return;
    const next = fitDoodleView(r, edit.height);
    if (next) setView(next);
  }, [edit.height]);

  useEffect(() => {
    fit();
    const el = areaRef.current;
    if (!el) return;
    const blockGesture = (e: Event) => e.preventDefault();
    el.addEventListener('gesturestart', blockGesture, { passive: false });
    if (typeof ResizeObserver !== 'function') {
      return () => el.removeEventListener('gesturestart', blockGesture);
    }
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => {
      ro.disconnect();
      el.removeEventListener('gesturestart', blockGesture);
    };
  }, [fit]);

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <div ref={areaRef} className="relative min-h-[12rem] flex-1 overflow-hidden bg-surface-0">
        {view && <DoodleBoard edit={edit} view={view} drawable={edit.editable} onView={setView} label={t('doodle.title')} />}
      </div>
      {showSidePanel && (
        <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-divider p-4 md:max-h-none md:w-80 md:border-s md:border-t-0">
          <h3 className="mb-4 text-body font-semibold text-pn">{t('doodle.settings')}</h3>
          <DoodlePenPanel edit={edit} />
        </div>
      )}
    </div>
  );
}

function DoodleHotkeysModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('notes');
  const mod = KEY_OS === 'mac' ? '⌘' : 'Ctrl';
  const rows: [string, string][] = [
    [`${mod}+Z`, t('canvas.hotkeys.undo')],
    [KEY_OS === 'mac' ? `${mod}+Shift+Z` : 'Ctrl+Y', t('canvas.hotkeys.redo')],
    [`${mod}+K`, t('canvas.hotkeys.quickSwitcher')],
    ['?', t('canvas.hotkeys.help')],
    ['Esc', t('canvas.hotkeys.escape')],
  ];
  return (
    <Modal title={t('canvas.doodleHotkeysTitle')} onClose={onClose} layer="z-[60]" className="max-w-md">
      <div className="divide-y divide-divider px-1">
        {rows.map(([keys, desc]) => (
          <div key={keys} className="flex items-center justify-between gap-4 py-2 text-body">
            <span className="text-pn-soft">{desc}</span>
            <Kbd>{keys}</Kbd>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** Read-only preview of a historical Doodle version inside Note History. */
export function DoodleVersion({ body }: { body: string }) {
  const { t } = useTranslation('editor');
  const data = useMemo(() => parseDoodle(body), [body]);
  const noop = useCallback(() => {}, []);
  if (!data) {
    return (
      <div className="rounded-lg border border-divider bg-surface-2 p-4 text-body text-pn-muted">
        {t('notes:canvas.corruptTitle')}
      </div>
    );
  }
  const edit: DoodleEdit = {
    data,
    height: BOARD_HEIGHT_DEFAULT,
    editable: false,
    commit: noop,
    setStyle: noop,
    setPaper: noop,
    undo: noop,
    redo: noop,
  };
  return (
    <div
      className="relative w-full overflow-hidden rounded-lg border border-divider bg-surface-0"
      style={{ aspectRatio: `800 / ${BOARD_HEIGHT_DEFAULT}`, background: data.paper ?? undefined }}
    >
      <DoodleBoard
        edit={edit}
        view={{ x: 0, y: 0, w: 800, h: BOARD_HEIGHT_DEFAULT }}
        drawable={false}
        label={t('doodle.title')}
      />
    </div>
  );
}
