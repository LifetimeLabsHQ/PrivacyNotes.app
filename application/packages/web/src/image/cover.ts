/**
 * The cover of a note, in the editor: the commands on it and the rule that keeps
 * it true. It is the first node, a picture whose `cover` attribute is a number;
 * a picture anywhere else never keeps the mark (`coverRulePlugin`).
 */
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { allowedImageSource } from '../markdownFolder/assetSource';
import { COVER_Y_DEFAULT, clampCoverY } from '../noteCover';
import { writtenRanges } from '../changedRanges';
import { canPlacePicture, pictureSession, plaintextViews, uploadViewPicture } from './upload';

/** The cover of a document: its first node, when that is a picture marked as one. */
export function coverInDoc(doc: PMNode): { src: string; y: number } | null {
  const first = doc.firstChild;
  if (!first || first.type.name !== 'image') return null;
  const y = clampCoverY(first.attrs['cover']);
  return y === null ? null : { src: String(first.attrs['src'] ?? ''), y };
}

/** Where the first picture that is not the cover stands, among the blocks of
 *  the note itself (not inside a table or a column), or -1. */
export function firstPicturePos(doc: PMNode): number {
  let found = -1;
  doc.forEach((node, pos) => {
    if (found >= 0 || node.type.name !== 'image') return;
    const src = typeof node.attrs['src'] === 'string' ? node.attrs['src'] : '';
    if (clampCoverY(node.attrs['cover']) === null && src && allowedImageSource(src)) found = pos;
  });
  return found;
}

/** A cover is where a note starts, so setting one shows the start. */
function showTop(view: EditorView): void {
  for (let p: HTMLElement | null = view.dom; p; p = p.parentElement) {
    if (p.scrollTop > 0) p.scrollTo({ top: 0 });
  }
}

/** Put a stored picture on the note as its cover, in place of the one it has. */
export function setCover(view: EditorView, src: string, alt: string): boolean {
  if (!view.editable || view.isDestroyed || plaintextViews.has(view) || !canPlacePicture(view, src)) return false;
  const { doc, schema } = view.state;
  const type = schema.nodes['image'];
  if (!type) return false;
  const node = type.create({ src, alt, cover: COVER_Y_DEFAULT });
  const tr = coverInDoc(doc) ? view.state.tr.replaceWith(0, doc.firstChild!.nodeSize, node) : view.state.tr.insert(0, node);
  view.dispatch(tr);
  if (view.state.doc === doc) return false;
  showTop(view);
  return true;
}

/**
 * Make the picture at `pos` the cover: it moves to the top of the note, and a
 * cover the note already had stays as a plain picture under it. Only a picture
 * among the note's own blocks; one inside a table or a column stays there.
 */
export function makePictureCover(view: EditorView, pos: number): boolean {
  if (!view.editable || view.isDestroyed) return false;
  const { doc } = view.state;
  const node = pos >= 0 ? doc.nodeAt(pos) : null;
  if (!node || node.type.name !== 'image' || doc.resolve(pos).depth !== 0) return false;
  if (!canPlacePicture(view, node.attrs.src)) return false;
  const attrs = { ...node.attrs, width: null, cover: COVER_Y_DEFAULT };
  const tr = view.state.tr;
  if (pos === 0) {
    tr.setNodeMarkup(0, undefined, attrs);
  } else {
    if (coverInDoc(doc)) tr.setNodeMarkup(0, undefined, { ...doc.firstChild!.attrs, width: null, cover: null });
    // In before out, so the note is never empty in between.
    tr.insert(0, node.type.create(attrs));
    const from = tr.mapping.map(pos);
    tr.delete(from, from + node.nodeSize);
  }
  view.dispatch(tr);
  if (view.state.doc === doc) return false;
  showTop(view);
  return true;
}

/** Move the cover's picture behind its banner. */
export function repositionCover(view: EditorView, y: number): boolean {
  const next = clampCoverY(y);
  const { doc } = view.state;
  if (!view.editable || next === null || !coverInDoc(doc)) return false;
  view.dispatch(view.state.tr.setNodeMarkup(0, undefined, { ...doc.firstChild!.attrs, cover: next }));
  return true;
}

/** Turn the cover back into a plain picture, where it stands. */
export function uncover(view: EditorView): boolean {
  const { doc } = view.state;
  if (!view.editable || !coverInDoc(doc)) return false;
  view.dispatch(view.state.tr.setNodeMarkup(0, undefined, { ...doc.firstChild!.attrs, width: null, cover: null }));
  return true;
}

/** Take the cover off the note: its picture leaves the text. */
export function removeCover(view: EditorView): boolean {
  const { doc } = view.state;
  if (!view.editable || !coverInDoc(doc)) return false;
  view.dispatch(view.state.tr.delete(0, doc.firstChild!.nodeSize));
  return true;
}

/**
 * Ask for a picture file and make it the cover, through the same pipeline a
 * pasted picture takes (the space saver, the quota, the encryption). The
 * input is made here because the menus that call this close under the click,
 * and an input that left the page with its menu never reports the file.
 */
export function pickCoverFile(view: EditorView): void {
  if (!view.editable || plaintextViews.has(view)) return;
  const current = pictureSession(view);
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.hidden = true;
  // Attached while it waits: iOS opens no picker for an input outside the page.
  document.body.appendChild(input);
  input.addEventListener('cancel', () => input.remove());
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.remove();
    if (!file || !current()) return;
    void uploadViewPicture(view, file, current).then((stored) => {
      if (stored && (!current() || !setCover(view, stored.src, stored.name))) return stored.rollback?.();
    });
  });
  input.click();
}

/**
 * Only the first node of a note is its cover. A marked picture that ends up
 * anywhere else (a line typed above it, a paste, a drag) loses the mark in the
 * same step and is a plain picture again, so the banner's rules never meet a
 * cover in the middle of a note.
 */
export function coverRulePlugin(): Plugin {
  // The note as loaded can hold a misplaced cover; the first edit reads it all.
  let swept = false;
  return new Plugin({
    key: new PluginKey('pnCoverRule'),
    appendTransaction(transactions, old, state) {
      if (!transactions.some((t) => t.docChanged)) return null;
      let tr: Transaction | null = null;
      const unmark = (node: PMNode, pos: number) => {
        if (node.type.name !== 'image') return !node.isTextblock;
        if (pos !== 0 && clampCoverY(node.attrs['cover']) !== null) {
          tr = (tr ?? state.tr).setNodeMarkup(pos, undefined, { ...node.attrs, cover: null });
        }
        return false;
      };
      // After that, a misplaced cover is one a change wrote, or the old first
      // picture pushed down; reading only those spares a walk of every block
      // per key in a long note.
      const ranges = swept ? writtenRanges(transactions) : null;
      swept = true;
      if (!ranges) {
        // A picture is a block, so a block of text holds none.
        state.doc.descendants(unmark);
        return tr;
      }
      for (const [from, to] of ranges) state.doc.nodesBetween(from, to, unmark);
      if (old.doc.firstChild?.type.name === 'image') {
        const pos = transactions.reduce((p, t) => t.mapping.map(p, 1), 0);
        const node = state.doc.nodeAt(pos);
        if (pos !== 0 && node) unmark(node, pos);
      }
      return tr;
    },
  });
}

/** The image node's cover attribute (EncryptedImage.tsx). */
export function coverAttributes() {
  return {
    // The note's cover: a number (where the picture sits behind its
    // banner) on the first picture of a note, null on every other one.
    cover: {
      default: null,
      parseHTML: (el: HTMLElement) => clampCoverY(parseInt(el.getAttribute('data-cover') ?? '', 10)),
      renderHTML: (attrs: Record<string, unknown>) => {
        const y = clampCoverY(attrs['cover']);
        return y === null ? {} : { 'data-cover': String(y) };
      },
    },
  };
}
