/**
 * Drawing ('drawing') body helpers - the single source of truth for how a
 * drawing stores its Excalidraw scene.
 *
 * The body is the `.excalidraw` file format, `{ type, version, source,
 * elements, appState, files }`, with two rules of our own:
 *   - appState keeps only the grid; the background is the note's own colour
 *     (the canvas is transparent), never a colour of Excalidraw's,
 *     never the viewport, the selection or the open tool, so opening a
 *     drawing and looking around does not change its body.
 *   - a picture is a reference, never its bytes: `files[id].src` holds the
 *     same `pn:img/<uuid>` a note body holds, so blob GC, the version holds
 *     and Files find it with no change (`extractImageIds`). A file with no
 *     `src` is never written; the canvas stores the picture first.
 * Fields this build does not know are kept, so a save never drops what a
 * newer build wrote.
 *
 */

import { OPENABLE } from '../externalSchemes';
import { wholeNoteLink } from '../noteLinks';
import { embeddedPicture, outsidePaint, sceneGrid } from './sceneGuards';
import { isRecord, PROTOTYPE_KEYS } from '../isRecord';

/** A picture of the drawing as the body stores it. */
type DrawingFile = {
  id: string;
  mimeType: string;
  created: number;
  /** `pn:img/<uuid>`: the encrypted image store holds the bytes. */
  src: string;
  [key: string]: unknown;
};

/** An Excalidraw element as far as this module reads one. */
type SceneElement = {
  id?: unknown;
  type?: unknown;
  isDeleted?: unknown;
  fileId?: unknown;
  text?: unknown;
  originalText?: unknown;
  [key: string]: unknown;
};

export type DrawingScene = {
  type: 'excalidraw';
  version: number;
  source: string;
  elements: SceneElement[];
  appState: Record<string, unknown>;
  files: Record<string, DrawingFile>;
  [key: string]: unknown;
};

const SCENE_SOURCE = 'https://privacynotes.app';

export function emptyScene(): DrawingScene {
  return { type: 'excalidraw', version: 2, source: SCENE_SOURCE, elements: [], appState: {}, files: Object.create(null) };
}

/** The body a new drawing is born with. */
export function emptyDrawingBody(): string {
  return JSON.stringify(emptyScene());
}

/**
 * The elements without an `iframe`. An `iframe` element carries a page of
 * HTML (`customData.generationData`) that Excalidraw draws as a sandboxed
 * frame with scripts on, whatever `validateEmbeddable` and `aiEnabled` say.
 * The canvas never makes one (its AI tools are off), so one came from a file,
 * a paste or a drop, and it goes. An `embeddable` stays: `validateEmbeddable`
 * refuses every link, so it draws as an empty box.
 */
export function withoutFrames(elements: readonly unknown[]): SceneElement[] {
  const kept: SceneElement[] = [];
  for (const e of elements) {
    if (!isRecord(e) || e.type === 'iframe') continue;
    const invalidLink = e.link != null && (typeof e.link !== 'string' || (!OPENABLE.test(e.link.trim()) && !wholeNoteLink(e.link)));
    const stroke = outsidePaint(e.strokeColor);
    const background = outsidePaint(e.backgroundColor);
    kept.push(invalidLink || stroke || background ? {
      ...e,
      ...(invalidLink && { link: null }),
      ...(stroke && { strokeColor: '#1e1e1e' }),
      ...(background && { backgroundColor: 'transparent' }),
    } : e);
  }
  return kept;
}

/**
 * The scene a body holds, or null when the body is not a scene. A null is
 * never saved over: the caller shows the body as unreadable instead.
 */
export function parseScene(body: string): DrawingScene | null {
  if (!body.trim()) return emptyScene();
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isRecord(data) || data.type !== 'excalidraw') return null;
  const elements = Array.isArray(data.elements) ? withoutFrames(data.elements) : [];
  const appState = sceneGrid(data.appState);
  const files: Record<string, DrawingFile> = Object.create(null);
  if (isRecord(data.files)) {
    for (const [id, file] of Object.entries(data.files)) {
      if (!PROTOTYPE_KEYS.has(id) && isRecord(file) && typeof file.src === 'string') files[id] = file as DrawingFile;
    }
  }
  return {
    ...data,
    type: 'excalidraw',
    version: typeof data.version === 'number' ? data.version : 2,
    source: typeof data.source === 'string' ? data.source : SCENE_SOURCE,
    elements,
    appState,
    files,
  };
}

/** Elements a person can see: Excalidraw keeps deleted ones for undo. */
function liveElements(elements: readonly SceneElement[]): SceneElement[] {
  return elements.filter((e) => e.isDeleted !== true);
}

/**
 * The body for a scene. `files` are the canvas's files, `srcOf` the
 * reference each one is stored under; a file with none, or one no live
 * picture uses, is left out. A `dataURL` never reaches the body.
 */
export function serializeScene(
  previous: DrawingScene,
  elements: readonly SceneElement[],
  appState: Record<string, unknown>,
  files: Record<string, { id: string; mimeType: string; created: number }>,
  srcOf: (fileId: string) => string | undefined,
): string {
  const live = liveElements(withoutFrames(elements));
  const used = new Set(live.filter((e) => e.type === 'image' && typeof e.fileId === 'string').map((e) => e.fileId as string));
  const kept: Record<string, DrawingFile> = Object.create(null);
  for (const id of used) {
    if (PROTOTYPE_KEYS.has(id)) continue;
    const src = srcOf(id);
    const file = (Object.hasOwn(files, id) ? files[id] : undefined)
      ?? (Object.hasOwn(previous.files, id) ? previous.files[id] : undefined);
    if (!src || !file) continue;
    const { dataURL: _dataURL, ...rest } = file as typeof file & { dataURL?: unknown };
    kept[id] = { ...rest, id, mimeType: file.mimeType, created: file.created, src };
  }
  const state = sceneGrid(appState);
  return JSON.stringify({ ...previous, elements: live, appState: state, files: kept });
}

/** The words of a drawing's text boxes, for search. Never the JSON. */
export function sceneText(scene: DrawingScene): string {
  return liveElements(scene.elements)
    .flatMap((e) => {
      const text = typeof e.originalText === 'string' ? e.originalText : e.text;
      return typeof text === 'string' && text.trim() ? [text.trim()] : [];
    })
    .join('\n');
}

/** Whether a scene holds nothing a person drew or placed. */
export function isEmptyScene(scene: DrawingScene): boolean {
  return liveElements(scene.elements).length === 0;
}

/**
 * The scene as a `.excalidraw` file another app opens: every picture gets
 * its bytes back as a data URL and loses our reference. A picture that could
 * not be read is left out, and Excalidraw draws its empty box.
 */
export function toExcalidrawFile(scene: DrawingScene, dataUrls: ReadonlyMap<string, string>): string {
  const files: Record<string, Record<string, unknown>> = Object.create(null);
  for (const [id, file] of Object.entries(scene.files)) {
    if (PROTOTYPE_KEYS.has(id)) continue;
    const dataURL = dataUrls.get(id);
    if (!embeddedPicture({ dataURL })) continue;
    const { src: _src, ...rest } = file;
    files[id] = { ...rest, dataURL };
  }
  return JSON.stringify({ ...scene, elements: liveElements(withoutFrames(scene.elements)), files }, null, 2);
}
