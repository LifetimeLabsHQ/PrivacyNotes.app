/**
 * The link favicon chip, applied only once the icon is in hand: the tile in
 * index.css draws even when the image never loads, so setting `--fav` from
 * renderHTML would leave an empty box for every domain the proxy misses.
 */

import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { faviconUrlFromLink } from './favicon';
import { ensureFavicon, peekFavicon } from './faviconQueue';
import { getFavicons } from './theme';
import { touchedRanges } from './editorDirection';

type ReadIcon = (url: string) => string | undefined;

const EDIT_LOOKUP_PAUSE_MS = 300;
const faviconKey = new PluginKey<DecorationSet>('pnFavicons');

/** Collect link favicon decorations inside `node` (at document position `base`). */
function collectInNode(node: PMNode, base: number, readIcon: ReadIcon, out: Decoration[]): void {
  // A single link can span several text nodes (bold or colored runs inside
  // it). Only the first of a run gets a chip.
  let prevEnd = -1;
  let prevHref = '';

  node.descendants((child, offset) => {
    if (!child.isText) return;
    const link = child.marks.find((m) => m.type.name === 'link');
    if (!link) {
      prevEnd = -1;
      return;
    }

    const pos = base + 1 + offset;
    const href: string = link.attrs.href || '';
    const continued = pos === prevEnd && href === prevHref;
    prevEnd = pos + child.nodeSize;
    prevHref = href;
    if (continued) return;

    const url = faviconUrlFromLink(href);
    if (!url) return;

    const icon = readIcon(url);
    // One character, not the whole link: an inline decoration renders as a span
    // inside the mark per text node, so a whole-link range would repeat the chip
    // wherever the link splits (bold inside it, an invisible-characters widget).
    if (icon) out.push(Decoration.inline(pos, pos + 1, { style: `--fav:url(${icon})` }));
  });
}

function build(doc: PMNode, readIcon: ReadIcon): DecorationSet {
  if (!getFavicons()) return DecorationSet.empty;
  const decos: Decoration[] = [];
  doc.forEach((node, offset) => collectInNode(node, offset, readIcon, decos));
  return DecorationSet.create(doc, decos);
}

/** Every leaf textblock whose span intersects a touched range, so typing in one
 *  bullet of a 500-item list never re-walks or recreates links in the other 499. */
function touchedTextblocks(tr: Transaction): Map<number, PMNode> {
  const doc = tr.doc;
  const touched = new Map<number, PMNode>();
  for (const [from, to] of touchedRanges(tr)) {
    doc.nodesBetween(from, to, (node, pos) => {
      if (node.isTextblock) {
        touched.set(pos, node);
        return false;
      }
      return true;
    });
  }
  return touched;
}

/** Update only the textblocks an edit touched so untouched link
 *  decorations stay mapped in place without a full-document or full-list scan. */
function update(
  tr: Transaction, current: DecorationSet, blocks: Map<number, PMNode>,
  readIcon: (url: string, pos: number, block: PMNode) => string | undefined,
): DecorationSet {
  if (!getFavicons()) return DecorationSet.empty;
  let decos = current.map(tr.mapping, tr.doc);
  const added: Decoration[] = [];
  for (const [pos, node] of blocks) {
    const end = pos + node.nodeSize;
    const old = decos.find(pos, end).filter((d) => d.from >= pos && d.to <= end);
    if (old.length) decos = decos.remove(old);
    collectInNode(node, pos, (url) => readIcon(url, pos, node), added);
  }
  if (!added.length) return decos;
  added.sort((a, b) => a.from - b.from);
  return decos.add(tr.doc, added);
}

/** Recompute the chips without touching the document. Used when the Appearance toggle flips. */
export function refreshFavicons(editor: Editor | null): void {
  const view = editor?.view;
  if (!view || view.isDestroyed) return;
  view.dispatch(view.state.tr.setMeta(faviconKey, true));
}

export const FaviconChips = Extension.create<{ linksVisible: () => boolean }>({
  name: 'faviconChips',
  addOptions: () => ({ linksVisible: () => true }),

  addProseMirrorPlugins() {
    const { editor, options: { linksVisible } } = this;
    const cacheOnly: ReadIcon = (url) => peekFavicon(url) ?? undefined;
    const repaint = () => {
      if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(faviconKey, 'repaint'));
    };
    const lookup: ReadIcon = (url) => ensureFavicon(url, repaint);
    let pending = new Map<number, PMNode>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      clearTimeout(timer);
      pending.clear();
    };

    return [
      new Plugin<DecorationSet>({
        key: faviconKey,
        state: {
          init: (_config, state) => linksVisible() ? build(state.doc, lookup) : DecorationSet.empty,
          apply: (tr, current, _old, state) => {
            if (!linksVisible() || !getFavicons()) {
              cancel();
              return DecorationSet.empty;
            }
            const action = tr.getMeta(faviconKey);
            if (action === 'flush') {
              const blocks = pending;
              pending = new Map();
              return update(tr, current, blocks, lookup);
            }
            // A download finishing elsewhere must not start a draft lookup.
            if (action) return build(state.doc, action === 'repaint' || pending.size ? cacheOnly : lookup);
            if (!tr.docChanged) return current;
            clearTimeout(timer);
            const mapped = new Map<number, PMNode>();
            for (const [pos, node] of pending) {
              const next = tr.mapping.map(pos);
              if (tr.doc.nodeAt(next) === node) mapped.set(next, node);
            }
            pending = mapped;
            const next = update(tr, current, touchedTextblocks(tr), (url, pos, node) => {
              const icon = peekFavicon(url);
              if (icon === undefined) pending.set(pos, node);
              return icon ?? undefined;
            });
            if (pending.size) timer = setTimeout(() => {
              if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(faviconKey, 'flush'));
            }, EDIT_LOOKUP_PAUSE_MS);
            return next;
          },
        },
        view: () => ({ destroy: cancel }),
        props: {
          decorations(state) { return faviconKey.getState(state); },
        },
      }),
    ];
  },
});

/** The full pass, for tests. */
export function faviconDecorations(doc: PMNode): DecorationSet {
  return build(doc, (url) => ensureFavicon(url, () => {}));
}
