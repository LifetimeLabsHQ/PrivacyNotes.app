/**
 * The drawing editor: Excalidraw, with the settings the app fixes.
 *
 * The only importer of `@excalidraw/excalidraw`, reached by a dynamic import
 * from `DrawingItem.tsx`, so neither the boot path nor a note ever loads it.
 * Being a lazy chunk, it imports nothing of the NotesView chunk: the picture
 * calls and the link opener arrive as props (docs/contrib/bundle-size.md
 * section 8).
 *
 * - Pictures: every door (the image tool, a paste, a drop) reaches
 *   `generateIdForFile` with the file as it arrived, before Excalidraw
 *   shrinks it. The file goes through our pipeline there, and the stored
 *   picture is handed to the canvas under its id, so Excalidraw skips its
 *   own resize and the picture is encoded once. A picture that arrives with
 *   its bytes only (a loaded `.excalidraw` file, pasted shapes) is stored
 *   before the body names it. The body holds references, never bytes.
 * - Saving: a change is written when the scene's version or the drawing's
 *   own settings move, never for a look around, a selection or a tool.
 * - No collaboration, no Excalidraw+ or social links, no AI, no web
 *   embeds; the menu is ours.
 *
 * Spec: docs/internal/specs/drawing.md (sections 3 and 7)
 */

import './assetPath';
import '@excalidraw/excalidraw/index.css';
import './drawing.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CaptureUpdateAction, convertToExcalidrawElements, Excalidraw, getCommonBounds, getSceneVersion, newElementWith } from '@excalidraw/excalidraw';
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from '@excalidraw/excalidraw/types';
import { installCanvasFilterFallback } from './canvasFilter';
import type { DrawingScene, parseScene, serializeScene, withoutFrames } from './scene';
import { nextStep, relabel, renumberSteps, stepCount, stepIds, STEPS_TOOL, stepSkeleton } from './steps';

installCanvasFilterFallback();

type SceneElements = Parameters<NonNullable<ExcalidrawProps['onChange']>>[0];

/** A save waits this long after the last change, so a stroke is one write. */
const SAVE_DELAY_MS = 500;

/** Fonts the build leaves out (`pn-excalidraw-fonts` in vite.config.ts). */
const MISSING_FONTS = new Set(['Xiaolai']);

/**
 * Take the left-out fonts off the page, so the browser never asks for files
 * the build does not ship; their text falls back to the system font.
 */
function dropMissingFonts(): void {
  for (const face of document.fonts) {
    if (MISSING_FONTS.has(face.family.replace(/["']/g, ''))) document.fonts.delete(face);
  }
}

/** Whether Escape belongs to the canvas right now: a text box, a shape
 *  being drawn, or one of Excalidraw's own menus and dialogs. */
function canvasOwnsEscape(s: AppState): boolean {
  return !!(s.editingTextElement || s.newElement || s.multiElement || s.openDialog || s.openMenu || s.openPopup);
}

export type DrawingCanvasProps = {
  /** The body when the canvas opened. Later bodies come from the canvas. */
  body: string;
  /** `scene.ts`, handed down: a module of the NotesView chunk imported by
   *  this lazy chunk would be split out onto the boot path
   *  (docs/contrib/bundle-size.md section 8). */
  scene: { parse: typeof parseScene; serialize: typeof serializeScene; withoutFrames: typeof withoutFrames };
  readOnly: boolean;
  theme: 'light' | 'dark';
  onBodyChange: (body: string) => void;
  /** A picture's data URL from its `pn:img/` reference, or null. */
  loadPicture: (src: string) => Promise<string | null>;
  /** Store a picture; its `pn:img/` reference, or null when refused. */
  storePicture: (file: File) => Promise<string | null>;
  /** A data URL as a file, for a picture that arrives with bytes only. */
  toFile: (dataUrl: string, name: string) => Promise<File>;
  onOpenLink: (url: string) => void;
  /** The tool, whether it stays, and the zoom, for the app's toolbar
   *  (DrawingToolbar.tsx), which stands in for Excalidraw's own. */
  onToolState?: (state: CanvasToolState) => void;
  /** Set to the canvas calls the app's toolbar makes without a key: open or
   *  close Excalidraw's shape panel (its Style button, in both phone and wide
   *  layouts), and clear the canvas after the app's own confirm. */
  commandsRef?: React.RefObject<DrawingCommands | null>;
  /** Whether Escape belongs to the canvas, so a window around it stays. */
  onEscapeOwnedChange?: (owned: boolean) => void;
  /** Set to a call that writes a save still waiting, for the owner to run
   *  before it opens the same drawing somewhere else. */
  flushRef?: React.RefObject<(() => void) | null>;
};

/** What the canvas reports to the toolbar: the tool, whether it stays,
 *  the zoom, whether Extra thin (0.5) is active, and for the Style button
 *  the layout, whether a style applies (a selection, or a tool that draws),
 *  and whether the panel is open. */
type CanvasToolState = { tool: string; locked: boolean; zoom: number; phone: boolean; styled: boolean; styleOpen: boolean; extraThin: boolean };

type DrawingCommands = {
  toggleStyle: () => void;
  resetView: () => void;
  setExtraThin: () => void;
  clear: () => void;
  escape: () => void;
  closeMenu: () => void;
  steps: () => void;
  linkShapeHeight: () => number | null;
};

/** Half of Excalidraw's Thin (1) stroke width; see `drawing/extraThin.ts`. */
const EXTRA_THIN_WIDTH = 0.5;

/** The tools whose next shape takes the panel's style. Not the Steps tool:
 *  Excalidraw shows no panel for a custom tool; its markers take the style
 *  the panel last set, and change like any shape once selected. */
const STYLED_TOOLS = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text']);

/** Whether Excalidraw shows style controls for this state (a selection or a styled tool). */
function isStyled(appState: AppState): boolean {
  const active = appState.activeTool;
  const name = (active.type === 'custom' ? active.customType : active.type) ?? '';
  return Object.keys(appState.selectedElementIds).length > 0 || STYLED_TOOLS.has(name);
}

/** Whether the active stroke width (selection if any, else current tool default)
 *  is Extra thin. Matches Excalidraw's `changeStrokeWidth` selection rule. */
function isExtraThin(elements: SceneElements, appState: AppState): boolean {
  const selected = appState.selectedElementIds;
  let anySelected = false;
  for (const el of elements) {
    if (el.isDeleted || !selected[el.id] || !('strokeWidth' in el)) continue;
    anySelected = true;
    if (el.strokeWidth !== EXTRA_THIN_WIDTH) return false;
  }
  return anySelected ? true : appState.currentItemStrokeWidth === EXTRA_THIN_WIDTH;
}

export default function DrawingCanvas({
  body,
  scene: codec,
  readOnly,
  theme,
  onBodyChange,
  loadPicture,
  storePicture,
  toFile,
  onOpenLink,
  onToolState,
  onEscapeOwnedChange,
  flushRef,
  commandsRef,
}: DrawingCanvasProps) {
  // The scene as stored: unknown fields and pictures the canvas has not
  // loaded yet ride along into every save.
  const [initial] = useState<DrawingScene | null>(() => codec.parse(body));
  const scene = useRef(initial);
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  // A picture's reference, by its id on the canvas.
  const srcs = useRef(new Map(Object.entries(initial?.files ?? {}).map(([id, f]) => [id, f.src])));
  const uploading = useRef(new Set<string>());
  const lastSignature = useRef<string | null>(null);
  const lastBody = useRef(body);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<{ elements: SceneElements; appState: AppState; files: BinaryFiles } | null>(null);
  const escapeOwned = useRef(false);
  const props = useRef({ onBodyChange, onEscapeOwnedChange, onToolState });
  props.current = { onBodyChange, onEscapeOwnedChange, onToolState };
  const toolState = useRef('');
  // Excalidraw's layout, as its last render saw it (`renderTopRightUI`).
  const phone = useRef(false);
  const openMenu = useRef<string | null>(null);
  // Wide layout only: Excalidraw keeps `.selected-shape-actions` mounted
  // while styled, so the toolbar's Style button toggles it; starts hidden so
  // the canvas stays unobstructed until the person asks for styles (#1021).
  const styleHidden = useRef(true);
  // The Steps tool turned Excalidraw's lock on, which was off: it goes off
  // again with the next tool (`commands.steps`).
  const stepsLocked = useRef(false);
  // How many step markers the last change saw (null before the first).
  const steps = useRef<number | null>(null);
  // Every marker id the canvas has seen: a marker Undo brings back keeps
  // its place, a pasted one goes to the end (`renumberSteps`).
  const knownSteps = useRef(new Set<string>());

  const emitToolState = useCallback((elements: SceneElements, appState: AppState): boolean => {
    const active = appState.activeTool;
    const name = (active.type === 'custom' ? active.customType : active.type) ?? '';
    const styled = isStyled(appState);
    const tool: CanvasToolState = {
      tool: name, locked: active.locked && !stepsLocked.current, zoom: appState.zoom.value, phone: phone.current,
      styled,
      styleOpen: phone.current ? appState.openMenu === 'shape' : styled && !styleHidden.current,
      extraThin: isExtraThin(elements, appState),
    };
    const toolKey = Object.values(tool).join('|');
    if (toolKey !== toolState.current) {
      toolState.current = toolKey;
      props.current.onToolState?.(tool);
    }
    return styled;
  }, []);

  const save = useCallback(() => {
    pending.current = null;
    const now = latest.current;
    if (!now || !scene.current) return;
    const next = codec.serialize(scene.current, now.elements as never, now.appState as never, now.files as never, (id) => srcs.current.get(id));
    if (next === lastBody.current) return;
    lastBody.current = next;
    scene.current = codec.parse(next) ?? scene.current;
    props.current.onBodyChange(next);
  }, [codec]);

  const scheduleSave = useCallback(() => {
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(save, SAVE_DELAY_MS);
  }, [save]);

  // A save still waiting is written when the canvas closes, or at once
  // when the owner asks.
  const flush = useCallback(() => {
    if (!pending.current) return;
    clearTimeout(pending.current);
    save();
  }, [save]);
  useEffect(() => {
    if (flushRef) flushRef.current = flush;
    return () => {
      if (flushRef?.current === flush) flushRef.current = null;
      flush();
    };
  }, [flush, flushRef]);
  useEffect(() => {
    if (!commandsRef) return;
    const commands: DrawingCommands = {
      toggleStyle: () => {
        if (phone.current) {
          api.current?.updateScene({ appState: { openMenu: openMenu.current === 'shape' ? null : 'shape', openPopup: null } as never });
          return;
        }
        styleHidden.current = !styleHidden.current;
        const now = api.current?.getAppState();
        if (styleHidden.current && now?.openPopup) api.current?.updateScene({ appState: { openPopup: null } as never });
        if (now) emitToolState(api.current?.getSceneElements() ?? [], now);
      },
      // Brings pan and zoom back to the starting viewport (#1022).
      resetView: () => api.current?.updateScene({ appState: { scrollX: 0, scrollY: 0, zoom: { value: 1 } } as never }),
      // Sets stroke width to 0.5 (half of Thin) for the active tool and any
      // unlocked selected shapes (#1008).
      setExtraThin: () => {
        const now = api.current;
        if (!now) return;
        const appState = now.getAppState();
        const selected = appState.selectedElementIds;
        const all = now.getSceneElementsIncludingDeleted();
        let changed = false;
        const nextElements = all.map((el) => {
          if (!selected[el.id] || el.isDeleted || el.locked || !('strokeWidth' in el) || el.strokeWidth === EXTRA_THIN_WIDTH) return el;
          changed = true;
          return newElementWith(el, { strokeWidth: EXTRA_THIN_WIDTH });
        });
        now.updateScene({
          ...(changed ? { elements: nextElements } : {}),
          appState: { currentItemStrokeWidth: EXTRA_THIN_WIDTH } as never,
          captureUpdate: changed ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER,
        });
        emitToolState(changed ? nextElements : all, { ...appState, currentItemStrokeWidth: EXTRA_THIN_WIDTH });
      },
      // One step of the canvas's history: Undo brings the drawing back.
      clear: () => api.current?.updateScene({ elements: [], captureUpdate: CaptureUpdateAction.IMMEDIATELY }),
      // Excalidraw's hidden right-click menu, when the app's menu in its
      // place closes without a pick (DrawingMenu.tsx).
      closeMenu: () => api.current?.updateScene({ appState: { contextMenu: null } as never }),
      // The height on screen of the one selected shape, whose link popup
      // shows: the popup goes under it when there is no room above
      // (linkPopup.ts).
      linkShapeHeight: () => {
        const now = api.current;
        if (!now) return null;
        const state = now.getAppState();
        const ids = Object.keys(state.selectedElementIds);
        const shape = ids.length === 1 ? now.getSceneElements().find((e) => e.id === ids[0]) : undefined;
        if (!shape) return null;
        const [, minY, , maxY] = getCommonBounds([shape]);
        return (maxY - minY) * state.zoom.value;
      },
      // The Steps tool has no Excalidraw key: it is a custom tool, and a
      // click on the canvas while it is on drops a marker (`onApi`). It
      // stays on for the next click through Excalidraw's own lock, which
      // `onChange` gives back when the person leaves the tool.
      steps: () => {
        const now = api.current?.getAppState();
        if (!now) return;
        if (!now.activeTool.locked) stepsLocked.current = true;
        api.current?.setActiveTool({ type: 'custom', customType: STEPS_TOOL, locked: true });
      },
      // What Escape does, for the Android back button: a panel or menu
      // closes, a text box is finished by its own Escape, and a shape being
      // drawn by the canvas's.
      escape: () => {
        const now = api.current?.getAppState();
        if (!now) return;
        const press = (target: Element | null | undefined) => target?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
        if (now.openMenu || now.openPopup || now.openDialog) api.current?.updateScene({ appState: { openMenu: null, openPopup: null, openDialog: null } as never });
        else if (now.editingTextElement) press(document.querySelector('.excalidraw-wysiwyg'));
        else press(document.querySelector('.excalidraw'));
      },
    };
    commandsRef.current = commands;
    return () => {
      if (commandsRef.current === commands) commandsRef.current = null;
    };
  }, [commandsRef, emitToolState]);

  // Only the pictures of this drawing are decrypted, once it is open.
  const onApi = useCallback((ready: ExcalidrawImperativeAPI) => {
    api.current = ready;
    dropMissingFonts();
    // Dismiss the style panel on canvas pointer down: always for the phone
    // bottom sheet (Excalidraw leaves openMenu="shape" open across canvas
    // taps), and in the wide layout on touch/pen input or whenever drawing
    // starts (not when clicking shapes in Select mode with a mouse).
    // A click with the Steps tool drops the next numbered circle, one undo
    // step each.
    ready.onPointerDown((tool, pointer, event) => {
      if (phone.current && openMenu.current === 'shape') {
        ready.updateScene({ appState: { openMenu: null, openPopup: null } as never });
      } else if (!phone.current && !styleHidden.current && (event.pointerType === 'touch' || event.pointerType === 'pen' || tool.type !== 'selection')) {
        const state = ready.getAppState();
        if (isStyled(state)) {
          styleHidden.current = true;
          if (state.openPopup) ready.updateScene({ appState: { openPopup: null } as never });
          emitToolState(ready.getSceneElements(), state);
        }
      }
      if (tool.type !== 'custom' || tool.customType !== STEPS_TOOL || event.button !== 0) return;
      const elements = ready.getSceneElementsIncludingDeleted();
      const marker = convertToExcalidrawElements([stepSkeleton(nextStep(elements), pointer.origin, ready.getAppState()) as never]);
      ready.updateScene({ elements: [...elements, ...marker], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    });
    for (const [id, file] of Object.entries(scene.current?.files ?? {})) {
      void loadPicture(file.src).then((dataURL) => {
        if (!dataURL || !api.current) return;
        api.current.addFiles([{ id, mimeType: file.mimeType, created: file.created, dataURL } as BinaryFileData]);
      });
    }
  }, [loadPicture, emitToolState]);

  /** Store a picture the canvas holds only as bytes, then save again. */
  const storeLoose = useCallback(async (id: string, file: BinaryFileData) => {
    if (uploading.current.has(id)) return;
    uploading.current.add(id);
    try {
      const src = await storePicture(await toFile(file.dataURL, `drawing-${id}`));
      if (src) {
        srcs.current.set(id, src);
        scheduleSave();
      }
    } finally {
      uploading.current.delete(id);
    }
  }, [storePicture, toFile, scheduleSave]);

  const onChange = useCallback((elements: SceneElements, appState: AppState, files: BinaryFiles) => {
    const owned = canvasOwnsEscape(appState);
    if (owned !== escapeOwned.current) {
      escapeOwned.current = owned;
      props.current.onEscapeOwnedChange?.(owned);
    }
    openMenu.current = appState.openMenu;
    // The lock the Steps tool borrowed: off again with the next tool.
    // Excalidraw's Keep the tool press, the one way to Select with the lock
    // off, means the person asked for the lock: Steps stays on, and the lock
    // is theirs from then on.
    const active = appState.activeTool;
    if (stepsLocked.current && !(active.type === 'custom' && active.customType === STEPS_TOOL)) {
      stepsLocked.current = false;
      if (active.type === 'selection' && !active.locked) api.current?.setActiveTool({ type: 'custom', customType: STEPS_TOOL, locked: true });
      else api.current?.updateScene({ appState: { activeTool: { ...active, locked: false } } as never });
    }
    const styled = isStyled(appState);
    if (!phone.current && !styled && !styleHidden.current) styleHidden.current = true;
    emitToolState(elements, appState);
    if (phone.current && !styled && appState.openMenu === 'shape') {
      api.current?.updateScene({ appState: { openMenu: null, openPopup: null } as never });
    }
    dropMissingFonts();
    // A dropped `.excalidraw` file, library or picture with a scene in it
    // reaches the canvas with no hook before it (a paste has `onPaste`): an
    // `iframe` in it is taken out as soon as it lands (`withoutFrames`).
    if (elements.some((e) => e.type === 'iframe')) {
      const all = api.current?.getSceneElementsIncludingDeleted() ?? elements;
      api.current?.updateScene({ elements: codec.withoutFrames(all) as never, captureUpdate: CaptureUpdateAction.NEVER });
      return;
    }
    if (readOnly) return;
    // A step marker deleted, pasted or brought back by Undo: the markers
    // left read 1 to n again. Not undoable on its own: Undo of the delete
    // brings the marker back, and this puts the numbers back in order.
    const count = stepCount(elements);
    const all = api.current?.getSceneElementsIncludingDeleted() ?? elements;
    if (steps.current !== null && count !== steps.current) {
      const moves = renumberSteps(all, knownSteps.current);
      for (const id of stepIds(all)) knownSteps.current.add(id);
      if (moves.length) {
        const byId = new Map(all.map((e) => [e.id, e]));
        const changed = new Map<string, (typeof all)[number]>();
        for (const { id, from, to } of moves) {
          const marker = byId.get(id);
          if (!marker) continue;
          changed.set(id, newElementWith(marker, { customData: { ...marker.customData, pnStep: to } }));
          const textId = marker.boundElements?.find((b) => b.type === 'text')?.id;
          const text = textId ? byId.get(textId) : undefined;
          const label = text?.type === 'text' ? relabel(text, from, to) : null;
          if (text && label) changed.set(text.id, newElementWith(text as never, label as never));
        }
        steps.current = count;
        api.current?.updateScene({ elements: all.map((e) => changed.get(e.id) ?? e), captureUpdate: CaptureUpdateAction.NEVER });
        return;
      }
    }
    steps.current = count;
    for (const id of stepIds(all)) knownSteps.current.add(id);
    latest.current = { elements, appState, files };
    const signature = `${getSceneVersion(elements)}|${appState.gridModeEnabled}|${appState.gridSize}|${appState.gridStep}`;
    // The first call is the scene as opened: never a change.
    if (lastSignature.current === null) {
      lastSignature.current = signature;
      return;
    }
    for (const element of elements) {
      if (element.type !== 'image' || element.isDeleted || !element.fileId) continue;
      const file = files[element.fileId];
      if (file && !srcs.current.has(file.id)) void storeLoose(file.id, file);
    }
    if (signature === lastSignature.current) return;
    lastSignature.current = signature;
    scheduleSave();
  }, [readOnly, storeLoose, scheduleSave, codec, emitToolState]);

  // Every new picture: stored by our pipeline, then handed to the canvas
  // under its id, which tells Excalidraw it needs no resize of its own.
  const generateIdForFile = useCallback(async (file: File): Promise<string> => {
    const src = await storePicture(file);
    if (!src) throw new Error('');
    const dataURL = await loadPicture(src);
    const id = src.slice(src.lastIndexOf('/') + 1);
    if (!dataURL || !api.current) throw new Error('');
    srcs.current.set(id, src);
    api.current.addFiles([{ id, mimeType: dataURL.slice(5, dataURL.indexOf(';')), created: Date.now(), dataURL } as BinaryFileData]);
    return id;
  }, [storePicture, loadPicture]);

  if (!initial) return null;
  return (
    <Excalidraw
      excalidrawAPI={onApi}
      // Transparent: the note's own background colour (the "..." menu's
      // Color) shows through, where Excalidraw would paint its own.
      initialData={{ elements: initial.elements as never, appState: { ...initial.appState, viewBackgroundColor: 'transparent' } as never, files: {} }}
      onChange={onChange}
      // Draws nothing: it is the one place Excalidraw tells which layout it
      // drew; the next change report carries it to the toolbar.
      renderTopRightUI={(isMobile) => {
        phone.current = isMobile;
        return null;
      }}
      theme={theme}
      viewModeEnabled={readOnly}
      aiEnabled={false}
      validateEmbeddable={() => false}
      // Pasted shapes lose any `iframe` before they land (`withoutFrames`).
      onPaste={(data) => {
        if (data.elements) data.elements = codec.withoutFrames(data.elements) as never;
        return true;
      }}
      generateIdForFile={generateIdForFile}
      onLinkOpen={(element, event) => {
        event.preventDefault();
        if (element.link) onOpenLink(element.link);
      }}
      UIOptions={{
        // Excalidraw reads this list by action name for its keys and its
        // buttons. `hyperlink` gives Cmd+K back to the app's quick switcher;
        // a shape still gets a link from Excalidraw's right-click menu.
        // `clearCanvas`: the toolbar's reset asks the app's own confirm and
        // clears through the API (`commandsRef`). The rest have no place in
        // the app (drawing.css hides their menu rows). `toggleShortcuts`
        // hides the menu row only: `?` opens Excalidraw's help on its own,
        // so DrawingItem takes that key before the canvas sees it.
        canvasActions: {
          export: false, saveToActiveFile: false, saveAsImage: false, toggleTheme: false, hyperlink: false, changeViewBackgroundColor: false,
          zenMode: false, viewMode: false, stats: false, copyElementLink: false, copyAsSvg: false, addToLibrary: false,
          toggleShortcuts: false, clearCanvas: false,
        } as never,
        tools: { image: !readOnly },
      }}
    />
  );
}
