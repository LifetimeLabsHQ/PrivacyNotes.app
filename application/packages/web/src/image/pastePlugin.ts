import type { Node as ProseMirrorNode, Slice } from '@tiptap/pm/model';
import { Plugin, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { isGenericClipboardImageName, nextPastedImageName, splitFileName } from '../fileNames';
import i18n from '../i18n';
import { currentImageOptions } from '../imageProcessing';
import { PENDING_PREFIX, archiveFile, bigEnough, dropLastReport, fetchLocalPicture, fileName, htmlBeatsFiles, imageFilesOf, pendingSources, readPasteboardPictures, releaseLastReport, settleReport, type PendingSource } from './htmlPaste';
import { IMAGE_URI_PREFIX } from './store';
import { calloutEdgeTarget, findPlaceholderPos, handleImageUpload, imageUploadPluginKey, invalidatePictureSession, looksLikeImage, nextPlaceholderId, pictureSession, placeImage, plaintextViews, removePlaceholder, storePicture } from './upload';

/** Note title lookup per editor view, used to name pasted clipboard images. */
const viewNoteTitle = new WeakMap<EditorView, () => string>();

/** Names reserved by in-flight pastes in a view before their nodes land in the doc. */
const inFlightImageNames = new WeakMap<EditorView, Set<string>>();

function extFromImageMime(mime: string): string {
  const sub = mime.split('/')[1]?.toLowerCase() ?? '';
  if (!sub) return 'png';
  if (sub === 'jpeg') return 'jpg';
  if (sub === 'svg+xml') return 'svg';
  return sub.replace(/[^a-z0-9]/g, '') || 'png';
}

/**
 * Replace a generic clipboard image name (`image.png`, `blob`, `pasted-image.png`,
 * empty) with `<note_title>_<n>.<ext>`, reserving the number across concurrent
 * pastes in the same view until the node is placed or the upload finishes.
 * Files that already carry a real name keep it unchanged.
 */
function reservePastedImageFile(view: EditorView, file: File): { file: File; release: () => void } {
  if (!isGenericClipboardImageName(file.name)) return { file, release: () => {} };
  const used: string[] = [];
  view.state.doc.descendants((node) => {
    if (node.type.name === 'image' && typeof node.attrs['alt'] === 'string' && node.attrs['alt']) {
      used.push(node.attrs['alt']);
    }
  });
  let pending = inFlightImageNames.get(view);
  if (pending) {
    for (const name of pending) used.push(name);
  }
  const ext = splitFileName(file.name).ext || extFromImageMime(file.type);
  const nextName = nextPastedImageName(viewNoteTitle.get(view)?.() ?? '', ext, used);
  if (!pending) {
    pending = new Set<string>();
    inFlightImageNames.set(view, pending);
  }
  pending.add(nextName);
  const renamed = new File([file], nextName, { type: file.type, lastModified: file.lastModified });
  return {
    file: renamed,
    release: () => {
      pending.delete(nextName);
    },
  };
}

type PendingItem = { id: string; source: PendingSource };

/** Fill the placeholders of one batch, in document order. */
async function resolvePending(view: EditorView, items: PendingItem[]): Promise<void> {
  const current = pictureSession(view);
  const archiveItems = items.filter((item) => item.source.viaArchive);
  const archive = archiveItems.length > 0 ? await readPasteboardPictures() : [];

  for (const { id, source } of items) {
    let file: File | null = null;
    if (current() && source.viaArchive) {
      const want = [source.src, ...source.srcset];
      // Only a matching address counts. The archive is the last Safari copy,
      // and a drop carries its own pasteboard, so an order match could place
      // a picture from another copy. WebKit stores one resource per address,
      // so a picture shown twice matches the same entry twice; the upload's
      // content hash then keeps one stored copy.
      const match = archive.find((p) => want.includes(p.url));
      if (match) file = archiveFile(match);
    } else if (current()) {
      file = await fetchLocalPicture(source.src);
    }

    let counted = true;
    if (current() && file && !(await bigEnough(file))) {
      file = null;
      counted = false;
    }

    let stored: { uuid: string; name: string } | null = null;
    let release = () => {};
    try {
      if (file && current() && !plaintextViews.has(view)) {
        const named = !source.alt ? reservePastedImageFile(view, file) : { file, release };
        release = named.release;
        stored = await storePicture(named.file, currentImageOptions(), undefined, false, current);
        // storePicture already told the reader why it refused.
        counted = false;
      }
      if (!view.isDestroyed) {
        const pos = findPlaceholderPos(view, id);
        removePlaceholder(view, id);
        if (current() && stored && pos !== null) {
          placeAtPlaceholder(view, `${IMAGE_URI_PREFIX}${stored.uuid}`, source.alt || stored.name, pos);
        }
      }
    } finally {
      release();
    }
    if (!current()) continue;
    if (!stored && counted) source.report.leftOut += 1;
    source.report.open -= 1;
    settleReport(source.report);
  }
}

/**
 * Put a pasted picture exactly where its pending node was, which can be
 * inside a table cell or a list item, so the caret rules of `placeImage`
 * would move it. A position that later edits pushed into text falls back
 * to those rules.
 */
function placeAtPlaceholder(view: EditorView, src: string, alt: string, pos: number): void {
  // Read-only since the paste: see placeImage.
  if (!view.editable) return;
  const { schema, doc } = view.state;
  const imageNode = schema.nodes['image'];
  if (!imageNode) return;
  const at = Math.min(pos, doc.content.size);
  const $pos = doc.resolve(at);
  if ($pos.parent.inlineContent) {
    placeImage(view, src, alt, at);
    return;
  }
  view.dispatch(view.state.tr.insert(at, imageNode.create({ src, alt })));
}

/** True when a transaction inserts content that holds a pending picture. */
function insertsPending(tr: Transaction): boolean {
  if (!tr.docChanged) return false;
  return tr.steps.some((step) => {
    const slice = (step as { slice?: Slice }).slice;
    if (!slice) return false;
    let hit = false;
    slice.content.descendants((node) => {
      if (hit) return false;
      if (node.type.name === 'image' && String(node.attrs['src'] ?? '').startsWith(PENDING_PREFIX)) hit = true;
      return !hit;
    });
    return hit;
  });
}

// ------------------------------------------------------------------
// ProseMirror plugin for paste/drop interception
// ------------------------------------------------------------------

type PlaceholderMeta =
  | { type: 'add'; id: string; pos: number; fileName: string }
  | { type: 'addPending'; items: { id: string; pos: number; fileName: string; source: PendingSource }[] }
  | { type: 'remove'; id: string };

function createPlaceholderWidget(fileName: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'image-upload-placeholder';
  el.setAttribute('style', [
    'display:flex', 'align-items:center', 'gap:8px',
    'padding:12px 16px', 'margin:4px 0',
    'border-radius:8px', 'font-size:14px',
    'background:var(--color-surface-2,#f5f5f5)',
    'color:var(--color-text-secondary,#888)',
    'border:1px dashed var(--color-border,#ddd)',
  ].join(';'));
  // Spinner
  const spinner = document.createElement('div');
  spinner.setAttribute('style', [
    'width:18px', 'height:18px', 'flex-shrink:0',
    'border:2px solid currentColor', 'border-top-color:transparent',
    'border-radius:50%', 'animation:pn-spin 0.8s linear infinite',
  ].join(';'));
  el.appendChild(spinner);
  // Label
  const label = document.createElement('span');
  const name = fileName.length > 30 ? fileName.slice(0, 27) + '...' : fileName;
  label.textContent = i18n.t('media:image.uploading', { name });
  el.appendChild(label);
  return el;
}

export function createImageUploadPlugin(plaintextOnly: boolean, getNoteTitle?: () => string) {
  return new Plugin({
    key: imageUploadPluginKey,

    state: {
      init() {
        return DecorationSet.empty;
      },
      apply(tr, decoSet) {
        // Map existing decorations through document changes.
        decoSet = decoSet.map(tr.mapping, tr.doc);
        const meta = tr.getMeta(imageUploadPluginKey) as PlaceholderMeta | undefined;
        if (!meta) return decoSet;
        if (meta.type === 'add') {
          const widget = Decoration.widget(meta.pos, createPlaceholderWidget(meta.fileName), {
            id: meta.id,
            side: 1,
          });
          return decoSet.add(tr.doc, [widget]);
        }
        if (meta.type === 'addPending') {
          return decoSet.add(tr.doc, meta.items.map((item) =>
            Decoration.widget(item.pos, createPlaceholderWidget(item.fileName), {
              id: item.id,
              side: 1,
              pending: item.source,
            })));
        }
        if (meta.type === 'remove') {
          const toRemove = decoSet.find(undefined, undefined, (spec) => spec.id === meta.id);
          if (toRemove.length) return decoSet.remove(toRemove);
        }
        return decoSet;
      },
    },

    // Swap every pending picture a paste or a drop inserted for an upload
    // placeholder at the same place, in the same dispatch, so the view never
    // draws one and no save ever sees one. It keys on the inserted content,
    // not on a paste meta, because a drop runs the same sanitizer.
    appendTransaction(transactions, _oldState, state) {
      if (!transactions.some(insertsPending)) return null;
      const found: { pos: number; node: ProseMirrorNode }[] = [];
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'image' && String(node.attrs['src'] ?? '').startsWith(PENDING_PREFIX)) {
          found.push({ pos, node });
        }
      });
      if (found.length === 0) return null;
      const tr = state.tr;
      const marks: { after: number; pos: number; id: string; source: PendingSource | undefined }[] = [];
      for (let i = found.length - 1; i >= 0; i--) {
        const { pos, node } = found[i]!;
        tr.delete(pos, pos + node.nodeSize);
        const id = String(node.attrs['src']).slice(PENDING_PREFIX.length);
        const source = pendingSources.get(id);
        pendingSources.delete(id);
        marks.push({ after: tr.steps.length, pos, id, source });
      }
      const items: { id: string; pos: number; fileName: string; source: PendingSource }[] = [];
      for (const mark of marks.reverse()) {
        if (!mark.source) continue;
        items.push({
          id: nextPlaceholderId(),
          pos: tr.mapping.slice(mark.after).map(mark.pos),
          fileName: mark.source.alt || fileName(mark.source.src, 'image/png'),
          source: mark.source,
        });
      }
      if (items.length > 0) tr.setMeta(imageUploadPluginKey, { type: 'addPending', items } satisfies PlaceholderMeta);
      return tr;
    },

    view(editorView) {
      if (plaintextOnly) plaintextViews.add(editorView);
      if (getNoteTitle) viewNoteTitle.set(editorView, getNoteTitle);
      const started = new Set<string>();
      let editable = editorView.editable;
      return {
        update(view) {
          if (editable && !view.editable) invalidatePictureSession(view);
          editable = view.editable;
          const decos = imageUploadPluginKey.getState(view.state) as DecorationSet | undefined;
          const fresh = decos?.find(undefined, undefined, (spec) => !!spec.pending && !started.has(spec.id)) ?? [];
          if (fresh.length === 0) return;
          const items = fresh
            .sort((a, b) => a.from - b.from)
            .map((deco) => ({ id: deco.spec.id as string, source: deco.spec.pending as PendingSource }));
          for (const item of items) started.add(item.id);
          void resolvePending(view, items).finally(() => {
            for (const item of items) started.delete(item.id);
          });
        },
      };
    },

    props: {
      decorations(state) {
        return imageUploadPluginKey.getState(state) as DecorationSet;
      },

      handleDrop(view, event) {
        if (!event.dataTransfer?.files?.length) {
          releaseLastReport();
          return false;
        }
        const files = Array.from(event.dataTransfer.files).filter((f) =>
          looksLikeImage(f),
        );
        if (files.length === 0) return false;
        if (plaintextViews.has(view)) return false;
        dropLastReport();

        event.preventDefault();
        const pos = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        const dropPos = pos?.pos ?? view.state.selection.from;
        const insertPos = calloutEdgeTarget(view.state.doc.resolve(dropPos)) ?? dropPos;

        for (const file of files) {
          void handleImageUpload(file, view, insertPos);
        }
        return true;
      },

      // ProseMirror has already run the sanitizer when this is called, so its
      // report of the HTML pictures is in `lastReport`. Picture files win only
      // when the HTML holds nothing but the picture: Chrome's "Copy image"
      // writes an `<img>` beside the PNG, while an app that adds a picture of
      // the whole selection also writes its text, which a picture would lose.
      handlePaste(view, event) {
        const data = event.clipboardData;
        if (!data) return false;
        const html = data.getData('text/html');
        const files = imageFilesOf(data.items);
        if (files.length > 0 && !(html && htmlBeatsFiles(html)) && !plaintextViews.has(view)) {
          event.preventDefault();
          pasteImageFiles(view, files);
          return true;
        }
        releaseLastReport();
        return false;
      },
    },
  });
}

/** A mixed attachment batch has already chosen files over the HTML flavor. */
export function pasteImageFiles(view: EditorView, files: File[]): void {
  if (plaintextViews.has(view)) return;
  dropLastReport();
  const pos = view.state.selection.from;
  for (const file of files) {
    const named = reservePastedImageFile(view, file);
    void handleImageUpload(named.file, view, pos).finally(named.release);
  }
}
