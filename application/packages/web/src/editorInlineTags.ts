/**
 * Inline `#tag` decorations and click-to-filter. Nothing here touches the
 * document: `#tag` stays plain Markdown text. Editing: Cmd/Ctrl-click filters,
 * so a plain click still places the caret; read-only: a plain click filters.
 * Hover text is `data-pn-tip`, drawn by `LinkAddressPill.tsx`.
 */
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { redecorateTextblocks } from './changedRanges';
import i18n from './i18n';
import { isMac, isOpenLinkModifier } from './devices';
import { findInlineTagSpansInText } from './inlineTags';
import { isLookColor, tagLookKey, type ItemStyles } from './itemStyles';

const inlineTagsKey = new PluginKey<{
  editable: boolean;
  styles: ItemStyles | undefined;
  decorations: DecorationSet;
}>('inlineTags');

const STYLES_KEY = '__inlineTagStyles';
const ON_SELECT_KEY = '__inlineTagOnSelect';
const REFRESH_META = 'inlineTagsRefresh';

function inlineTagStore(editor: { storage: unknown }): Record<string, unknown> | undefined {
  return (editor.storage as Record<string, Record<string, unknown>>).inlineTags;
}

/** Sync tag look styles, click callback, and editable-dependent tooltips into
 *  the editor's InlineTags plugin. Dispatches a lightweight metadata-only
 *  transaction only when something actually changed. */
export function syncInlineTagState(
  editor: Editor | null,
  opts: {
    styles?: ItemStyles;
    onSelect?: ((tag: string) => void) | undefined;
  },
): void {
  if (!editor || editor.isDestroyed) return;
  const store = inlineTagStore(editor);
  if (!store) return;
  const prevStyles = store[STYLES_KEY] as ItemStyles | undefined;
  const prevClickable = typeof store[ON_SELECT_KEY] === 'function';
  const nextClickable = typeof opts.onSelect === 'function';
  store[STYLES_KEY] = opts.styles;
  store[ON_SELECT_KEY] = opts.onSelect;
  const pluginState = inlineTagsKey.getState(editor.state);
  const editableChanged = pluginState ? pluginState.editable !== editor.isEditable : false;
  if (prevStyles !== opts.styles || prevClickable !== nextClickable || editableChanged) {
    editor.view.dispatch(editor.state.tr.setMeta(REFRESH_META, true));
  }
}

/** Hover tooltip label and optional hotkey for an inline `#tag` pill.
 *  Matches `HoverLabel` / `EncryptedImage` (`⌘-click` on Mac, `Ctrl-click` elsewhere). */
export function inlineTagHint(editable: boolean): { label: string; keys?: string } {
  const label = i18n.t('editor:inlineTag.filter');
  return editable ? { label, keys: isMac() ? '⌘-click' : 'Ctrl-click' } : { label };
}

type DocTagSpan = { tag: string; from: number; to: number };

/** Walk every valid inline `#tag` span in a ProseMirror document (skipping code
 *  blocks, headings, inline code and links) with exact document positions. */
export function forEachInlineTagInDoc(
  doc: ProseMirrorNode,
  visit: (span: DocTagSpan) => void,
  from = 0,
  to = doc.content.size,
): void {
  scanInlineTags(doc, from, to, (span, withinNode) => {
    if (withinNode) visit(span);
  });
}

// A click can hit a tag whose # is in the preceding marked text node.
// Decorations and search only use spans entirely inside one text node.
function scanInlineTags(
  doc: ProseMirrorNode,
  from: number,
  to: number,
  visit: (span: DocTagSpan, withinNode: boolean) => void,
): void {
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'codeBlock' || node.type.name === 'heading') {
      return false;
    }
    if (!node.isText || !node.text || !node.text.includes('#')) return;
    if (node.marks.some((m) => m.type.name === 'code' || m.type.name === 'link')) {
      return;
    }
    // Inspect the character immediately before this text node in the same
    // textblock so `**foo**#tag` does not falsely match while `**foo **#tag`
    // does.
    const text = node.text;
    const $pos = doc.resolve(pos);
    const blockStart = $pos.start();
    const prefix = pos === blockStart
      ? ''
      : (doc.textBetween(pos - 1, pos, '\0', '\0') || '\0');
    const spans = findInlineTagSpansInText(prefix + text);
    const offset = -prefix.length;
    for (const span of spans) {
      const from = pos + span.from + offset;
      const to = pos + span.to + offset;
      visit({ tag: span.tag, from, to }, from >= pos && to <= pos + text.length);
    }
  });
}

function tagDecorations(
  doc: ProseMirrorNode,
  editable: boolean,
  styles: ItemStyles | undefined,
  clickable: boolean,
  range?: [number, number],
): Decoration[] {
  const decos: Decoration[] = [];
  const tip = clickable ? inlineTagHint(editable) : null;

  forEachInlineTagInDoc(doc, ({ tag, from, to }) => {
    const color = styles?.[tagLookKey(tag)]?.color?.v;
    const attrs: Record<string, string> = {
      class: 'pn-inline-tag',
      'data-inline-tag': tag,
    };
    if (tip) {
      attrs['data-pn-tip'] = tip.label;
      if (tip.keys) attrs['data-pn-tip-keys'] = tip.keys;
    }
    if (isLookColor(color)) attrs['data-pn-tag-color'] = color;
    decos.push(Decoration.inline(from, to, attrs));
  }, ...(range ?? []));

  return decos;
}

function buildDecorations(
  doc: ProseMirrorNode,
  editable: boolean,
  styles: ItemStyles | undefined,
  clickable: boolean,
): DecorationSet {
  return DecorationSet.create(doc, tagDecorations(doc, editable, styles, clickable));
}

/**
 * The tag pills after a text change: only the text blocks the change touched
 * are read again, the rest are mapped. A tag lives inside one text block, so
 * nothing outside one can change it.
 */
function updateDecorations(
  tr: Transaction,
  prev: DecorationSet,
  editable: boolean,
  styles: ItemStyles | undefined,
  clickable: boolean,
): DecorationSet {
  return redecorateTextblocks(tr, prev, (from, to) => tagDecorations(tr.doc, editable, styles, clickable, [from, to]))
    ?? buildDecorations(tr.doc, editable, styles, clickable);
}

/** Find the inline `#tag` at `pos`, or null if `pos` is outside one. */
export function inlineTagAt(doc: ProseMirrorNode, pos: number): string | null {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return null;
  let found: string | null = null;
  scanInlineTags(doc, Math.max($pos.start(), pos - 1), Math.min($pos.end(), pos + 1), ({ tag, from, to }) => {
    if (found === null && pos >= from && pos <= to) found = tag;
  });
  return found;
}

export const InlineTags = Extension.create({
  name: 'inlineTags',

  addStorage() {
    return {
      [STYLES_KEY]: undefined as ItemStyles | undefined,
      [ON_SELECT_KEY]: undefined as ((tag: string) => void) | undefined,
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: inlineTagsKey,
        state: {
          init(_config, state) {
            const store = inlineTagStore(editor);
            const styles = store?.[STYLES_KEY] as ItemStyles | undefined;
            const clickable = typeof store?.[ON_SELECT_KEY] === 'function';
            const editable = editor.isEditable;
            return {
              editable,
              styles,
              decorations: buildDecorations(state.doc, editable, styles, clickable),
            };
          },
          apply(tr, prev, _oldState, newState) {
            const store = inlineTagStore(editor);
            const styles = store?.[STYLES_KEY] as ItemStyles | undefined;
            const clickable = typeof store?.[ON_SELECT_KEY] === 'function';
            const editable = editor.isEditable;
            const needsRebuild =
              Boolean(tr.getMeta(REFRESH_META))
              || editable !== prev.editable
              || styles !== prev.styles;
            if (needsRebuild) {
              return { editable, styles, decorations: buildDecorations(newState.doc, editable, styles, clickable) };
            }
            if (!tr.docChanged) return prev;
            return { editable, styles, decorations: updateDecorations(tr, prev.decorations, editable, styles, clickable) };
          },
        },
        props: {
          decorations(state) {
            return inlineTagsKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
          handleClick(view, pos, event) {
            if (event.button !== 0) return false;
            const onSelect = inlineTagStore(editor)?.[ON_SELECT_KEY] as ((tag: string) => void) | undefined;
            if (!onSelect) return false;
            if (view.editable && !isOpenLinkModifier(event)) return false;
            const tag = inlineTagAt(view.state.doc, pos);
            if (!tag) return false;
            event.preventDefault();
            onSelect(tag);
            return true;
          },
        },
      }),
    ];
  },
});
