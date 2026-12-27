import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { isImageFile } from '../attachmentValidation';
import { pasteImageFiles } from '../image/pastePlugin';
import { imageUploadPluginKey, looksLikeImage } from '../image/upload';
import { handleAttachmentUpload } from './upload';

// ------------------------------------------------------------------
// ProseMirror plugin for paste/drop interception (non-image files)
// ------------------------------------------------------------------

const attachmentUploadPluginKey = new PluginKey('attachmentUpload');

const GEO_DROP_EXT_RE = /\.(gpx|kml|kmz|geojson)$/i;

const geoDropPlaceHandlers = new WeakMap<EditorView, (loc: { lat: number; lng: number; label?: string }) => void>();

/** Register a per-editor callback invoked when a dropped GPX/KML/GeoJSON file offers a place for the note. */
export function registerGeoDropPlaceHandler(
  view: EditorView,
  handler: ((loc: { lat: number; lng: number; label?: string }) => void) | null,
): void {
  if (handler) geoDropPlaceHandlers.set(view, handler);
  else geoDropPlaceHandlers.delete(view);
}

async function handleGeoFileDrop(file: File, view: EditorView): Promise<boolean> {
  if (!view.editable || view.isDestroyed) return false;
  try {
    const [{ parseSingleGeoFileForEditor }, { trackMapAttrs }] = await Promise.all([
      import('../import/geoParse'),
      import('../geoTrackIO'),
    ]);
    const parsed = await parseSingleGeoFileForEditor(file);
    if (!parsed || view.isDestroyed || !view.editable) return false;
    const nodeType = view.state.schema.nodes['placeMap'];
    if (!nodeType) return false;
    const nodes = trackMapAttrs(parsed.location, parsed.track).map((attrs) => nodeType.create(attrs));
    const pos = view.state.selection.to;
    const tr = view.state.tr.insert(pos, nodes);
    view.dispatch(tr);
    geoDropPlaceHandlers.get(view)?.(parsed.location);
    return true;
  } catch {
    return false;
  }
}

export function createAttachmentUploadPlugin() {
  return new Plugin({
    key: attachmentUploadPluginKey,
    props: {
      handleDrop(view, event, slice, moved) {
        if (!event.dataTransfer?.files?.length) return false;
        const all = Array.from(event.dataTransfer.files);
        const images = all.some(isImageFile) && imageUploadPluginKey.get(view.state);
        const files = all.filter((file) => !(images ? looksLikeImage(file) : isImageFile(file)));
        if (files.length === 0) return false;

        // ProseMirror stops at the first handler that accepts the event.
        if (images && files.length < all.length) images.props.handleDrop?.call(images, view, event, slice, moved);
        event.preventDefault();
        for (const file of files) {
          if (GEO_DROP_EXT_RE.test(file.name.trim())) {
            void handleGeoFileDrop(file, view).then((handled) => {
              if (!handled) void handleAttachmentUpload(file, view);
            });
          } else {
            void handleAttachmentUpload(file, view);
          }
        }
        return true;
      },

      handlePaste(view, event) {
        const items = event.clipboardData?.items;
        if (!items) return false;

        const files: File[] = [];
        const pictures: File[] = [];
        for (const item of Array.from(items)) {
          if (item.kind === 'file') {
            const file = item.getAsFile();
            if (!file) continue;
            if (isImageFile(file)) pictures.push(file);
            else files.push(file);
          }
        }

        if (files.length === 0) return false;
        if (pictures.length && imageUploadPluginKey.get(view.state)) pasteImageFiles(view, pictures);
        event.preventDefault();
        for (const file of files) {
          void handleAttachmentUpload(file, view);
        }
        return true;
      },
    },
  });
}

