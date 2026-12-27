/**
 * LinkModifierOpen and the native interceptor share link clicks. With the
 * device preference enabled, a mouse needs Cmd/Ctrl and a touch tap waits
 * for LinkAddressPill to confirm. Right click and long press keep the menu.
 */

import { Extension, InputRule, getMarkRange } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type {} from '@tiptap/extension-link';
import type { Mark, Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import { detectPlatform, isOpenLinkModifier } from './devices';
import { editorTapAddress, openExternal } from './openExternal';
import { readLinkModifier } from './theme';
import { isTouchPointer } from './useIsMobile';

// A mark view changes only the live DOM. Saved Markdown, rich copies,
// selection and undo history still use the original link marks.
function plainLinkView() {
  const dom = document.createElement('span');
  return { dom, contentDOM: dom };
}

export function setLinkVisibility(editor: Editor, visible: boolean): void {
  const view = editor.view;
  // ProseMirror accepts mark renderers in nodeViews and rebuilds the
  // live view when that map changes. Updating markViews alone does not.
  const nodeViews = { ...view.props.nodeViews };
  if (visible) {
    if (nodeViews.link !== plainLinkView) return;
    delete nodeViews.link;
  } else {
    nodeViews.link = plainLinkView;
  }
  view.setProps({ nodeViews });
}

function isNativePlatform(): boolean {
  return typeof window !== 'undefined' && detectPlatform() !== 'web';
}

/**
 * The href of the link mark covering `pos`, or null where there is none.
 * Both sides of the position are read, because a click at either end of a
 * link resolves to a boundary the mark sits on only one side of.
 */
export function linkHrefAt(state: EditorState, pos: number): string | null {
  const type = state.schema.marks.link;
  if (!type) return null;
  const nodes = [state.doc.nodeAt(pos), pos > 0 ? state.doc.nodeAt(pos - 1) : null];
  for (const node of nodes) {
    const href = node?.marks.find((m) => m.type === type)?.attrs.href as string | undefined;
    if (href) return href;
  }
  return null;
}

/**
 * A link's hover text, the title in `[text](url "title")` (GitHub #702).
 * In the editor it is `data-title`, never `title`: the house forbids the
 * native tip (it waits a second and wears OS chrome), and
 * `LinkAddressPill.tsx` shows this one as a house tip instead. It still
 * reads `title`, which is what markdown-it and a pasted web page give it.
 * `LINK_MARKDOWN` writes the attribute back as the quoted title.
 */
export const LINK_TITLE_ATTRIBUTE = {
  default: null,
  parseHTML: (el: HTMLElement) => el.getAttribute('data-title') || el.getAttribute('title') || null,
  renderHTML: (attrs: { title?: string | null }) => (attrs.title ? { 'data-title': attrs.title } : {}),
};

/**
 * A link's `class`, `rel` and `target` are the editor's, never the
 * document's. TipTap's Link reads all three from the element it parses and
 * writes them after the configured ones, so a link in a note body, a paste,
 * a drop or an imported file could name the app's own layout classes
 * (`fixed inset-0 z-50`) and cover the window (beta #233), put its own `rel`
 * in place of ours, or name `target="_self"` and take the app's own tab to
 * the address from a read-only note (beta #216 item 2). With this on each of
 * the three, the mark reads none from an element and writes none from a
 * node: the page gets the values `Editor.tsx` configures and nothing else.
 */
export const LINK_ATTRIBUTE_FROM_SETTINGS = {
  default: null,
  parseHTML: () => null,
  renderHTML: () => ({}),
};

type LinkMarkdownState = { inAutolink?: boolean };

/**
 * How a link is written to markdown: as prosemirror-markdown's link, which
 * tiptap-markdown uses by default, writes it, except that the hover text
 * escapes `\` as well as `"`. Unescaped, a hover text ending in a backslash
 * took its closing quote with it and the link came back as text, and `\*`
 * came back as `*`. Both escapes are CommonMark's, so every markdown reader
 * gets the hover text as typed. `Editor.tsx` adds it to Link.
 */
export const LINK_MARKDOWN = {
  serialize: {
    open(state: LinkMarkdownState, mark: Mark, parent: ProseMirrorNode, index: number) {
      const { href, title } = mark.attrs as { href: string; title?: string | null };
      const content = parent.child(index);
      // A bare address linked to itself is written `<address>`.
      state.inAutolink = !title && /^[a-z][a-z0-9+.-]{1,31}:[^\s<>\\]*$/i.test(href)
        && content.isText && content.text === href && content.marks[content.marks.length - 1] === mark
        && (index === parent.childCount - 1 || !mark.isInSet(parent.child(index + 1).marks));
      return state.inAutolink ? '<' : '[';
    },
    close(state: LinkMarkdownState, mark: Mark) {
      const { inAutolink } = state;
      state.inAutolink = undefined;
      if (inAutolink) return '>';
      const { href, title } = mark.attrs as { href: string; title?: string | null };
      return `](${href.replace(/[\\()"]/g, '\\$&')}${title ? ` "${title.replace(/[\\"]/g, '\\$&')}"` : ''})`;
    },
    mixable: true,
  },
};

/**
 * Whether this plugin opens the URL, or leaves it to the interceptor. Read
 * `view.editable` and the pointer at click time rather than at construction:
 * the editor is built once per note and then told to go read-only in place
 * when the note is locked.
 */
function clickOpensLink(editable: boolean): boolean {
  // A native build hands a tap, and any anchor outside a note being edited,
  // to the interceptor. Opening here too would open the URL twice.
  if (isNativePlatform()) return editable && !isTouchPointer();
  return true;
}

/**
 * Opens a link that names a file rather than an address, and answers whether
 * it did. Only the Markdown folder pane installs one, because only there does
 * `[text](other.md)` point at something the app can open. Everywhere else a
 * relative href has nowhere to go and the click stays a caret placement.
 */
type LocalLinkOpener = (href: string) => boolean;

type LinkOpenStorage = { openLocal: LocalLinkOpener | null };

function linkOpenStorage(editor: { storage: unknown }): LinkOpenStorage | undefined {
  return (editor.storage as Record<string, LinkOpenStorage | undefined>).linkModifierOpen;
}

/** Install or clear the local opener on one editor instance. */
export function setLocalLinkOpener(editor: { storage: unknown } | null, fn: LocalLinkOpener | null): void {
  const store = editor ? linkOpenStorage(editor) : undefined;
  if (store) store.openLocal = fn;
}

/** The link menu's "Open": the local opener first, the browser otherwise. */
export function openLinkHref(editor: { storage: unknown }, href: string): void {
  if (linkOpenStorage(editor)?.openLocal?.(href)) return;
  openExternal(href, { browser: true });
}

export const LinkModifierOpen = Extension.create<object, LinkOpenStorage>({
  name: 'linkModifierOpen',

  addStorage() {
    return { openLocal: null };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: new PluginKey('linkModifierOpen'),
        props: {
          handleClick: (view, pos, event) => {
            if (event.button !== 0) return false;
            // A click past the end of a line resolves to the line's last
            // position, which is the link's edge when the line ends in one.
            // Only a click that lands on the link itself opens it (GitHub #684).
            const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
            if (!anchor || !view.dom.contains(anchor)) return false;
            const href = linkHrefAt(view.state, pos);
            if (!href) return false;
            // A tap's confirmation waits for click. Opening here on mouseup would bypass it.
            if (readLinkModifier()) {
              if (isTouchPointer()) {
                if (editorTapAddress(anchor)) return true;
              } else if (!isOpenLinkModifier(event)) return !view.editable;
            }
            // A file link skips the native hand-off: the anchor interceptor
            // only takes addresses, so nothing else would open it.
            if (storage.openLocal?.(href)) return true;
            if (!clickOpensLink(view.editable)) return false;
            openExternal(href, { browser: true });
            return true;
          },
          // Cancel the browser's click too. Handling mouseup alone leaves a
          // read-only anchor free to navigate the app away from the note.
          handleDOMEvents: {
            click: (view, event) => {
              const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
              if (anchor && view.dom.contains(anchor)) event.preventDefault();
              return false;
            },
          },
        },
      }),
    ];
  },
});

// TipTap passes the detected text before adding a protocol to bare filenames.
export function shouldAutoLink(text: string): boolean {
  return /^(?:https?:\/\/|www\.)/i.test(text) || /^[^\s@:/?#]+@[^\s@:/]+\.[^\s@:/]+$/.test(text);
}

const URL_PATTERN = /^([a-z][a-z0-9+.-]*:\/\/|mailto:|tel:)/i;
const BARE_HOST_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z]{2,})+/i;

/** Whether a string reads as a web address: a scheme, or a bare host with
 *  a top-level domain on it. */
export function looksLikeUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  return URL_PATTERN.test(trimmed) || BARE_HOST_PATTERN.test(trimmed);
}

/** The href to store for what the reader typed. A bare host gets https,
 *  which is what a person means by "heise.de" and what the site answers
 *  on. A path or a query is left as the relative reference it is. A space
 *  inside is percent-encoded, as a browser sends it: markdown cannot hold
 *  `(my file.pdf)`, so the link would save as plain text. */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim().replace(/\s/g, encodeURIComponent);
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  if (/^[/?#]/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * Link a selection that is already an address, and report whether it did.
 * The link button asks first: a reader who selected `heise.de/ffs` has
 * said where the link goes, so a panel asking for the URL has nothing to
 * add, and every other selection opens the panel as before. A space in
 * the selection is the tell that it is prose rather than an address.
 */
export function linkSelectionIfUrl(editor: Editor): boolean {
  const { from, to } = editor.state.selection;
  if (from === to || editor.isActive('link')) return false;
  const text = editor.state.doc.textBetween(from, to, ' ').trim();
  if (!text || /\s/.test(text) || !looksLikeUrl(text)) return false;
  editor.chain().focus().setLink({ href: normalizeUrl(text) }).run();
  return true;
}

/** Punctuation that ends a sentence rather than an address. A link run can
 *  carry it in its text; its href never should. */
const TRAILING_SENTENCE_PUNCT = /[.,;:!?]+$/;

/**
 * The address a link's text stands for, or null when the text is a label
 * rather than an address. This is what separates the two kinds of link a
 * note holds: one carries its own URL as its words, which is what a paste
 * and every autolink produce, and the other carries a name.
 */
function selfLinkHref(text: string): string | null {
  const address = text.replace(TRAILING_SENTENCE_PUNCT, '');
  if (!address || /\s/.test(address) || !looksLikeUrl(address)) return null;
  return normalizeUrl(address);
}

/** The link run covering `pos`. `getMarkRange` reads the mark on the node
 *  AFTER the position, so a caret resting at the end of a run has to ask
 *  about the character behind it. */
function linkRunAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const type = state.schema.marks.link;
  if (!type) return null;
  const here = getMarkRange(state.doc.resolve(pos), type);
  if (here) return here;
  return (pos > 0 ? getMarkRange(state.doc.resolve(pos - 1), type) : undefined) ?? null;
}

/**
 * Typing inside a link whose text IS its address edits both.
 *
 * The link mark is not inclusive, so a character typed at the edge of a
 * link is plain text and the link ends where it ended. That is the right
 * answer for a link that carries a name, where what follows it is prose.
 * It is the wrong one for a link that carries its own address, which is
 * the shape a paste produces: adding a path to one splits it, leaving the
 * head blue and the tail plain, and typing inside one leaves an address on
 * screen that is not the address the link goes to.
 *
 * So a run whose text is its own address takes the typed character into
 * the mark and re-points its href at the text it now holds. A label link
 * keeps the plain edge, whitespace never extends a link, and a character
 * typed at the very start of a run stays outside it, because that is a
 * word being written in front of the link rather than a URL being fixed.
 */
export const SelfLinkTyping = Extension.create({
  name: 'selfLinkTyping',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('selfLinkTyping'),
        props: {
          handleTextInput: (view, from, to, text) => {
            if (!view.editable || !text || /\s/.test(text)) return false;
            const { state } = view;
            const type = state.schema.marks.link;
            if (!type) return false;
            const run = linkRunAt(state, from);
            if (!run || from <= run.from || to > run.to) return false;
            const before = state.doc.textBetween(run.from, run.to);
            if (!selfLinkHref(before)) return false;
            const after = before.slice(0, from - run.from) + text + before.slice(to - run.from);
            const href = selfLinkHref(after);
            if (!href) return false;
            const tr = state.tr.insertText(text, from, to);
            tr.addMark(run.from, run.to + text.length - (to - from), type.create({ href }));
            // The autolink pass reads the same text and would answer with
            // its own mark on top of this one.
            view.dispatch(tr.setMeta('preventAutolink', true));
            return true;
          },
        },
      }),
    ];
  },
});

/** The addresses a typed markdown link may carry: a web or mail address, a
 *  phone number, or a bare host. Anything else, `javascript:` first, stays
 *  the text it was typed as. */
const TYPED_LINK_SCHEME = /^(https?:\/\/|mailto:|tel:)/i;

/**
 * Typing `[words](address)` makes `words` a link to `address` when the
 * closing parenthesis is typed, the shortcut markdown writers expect. An
 * image (`![...]`) and an escaped bracket are left alone, and so is a label
 * holding a bracket, which a note-link uses.
 */
export const MarkdownLinkTyping = Extension.create({
  name: 'markdownLinkTyping',

  addInputRules() {
    return [
      new InputRule({
        find: /(?<![!\\[])\[([^[\]\n]+)\]\(([^()\s]+)\)$/,
        handler: ({ state, range, match }) => {
          const [, label, address] = match;
          const type = state.schema.marks.link;
          if (!type || !label || !address) return null;
          const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(address);
          if (hasScheme ? !TYPED_LINK_SCHEME.test(address) : !looksLikeUrl(address)) return null;
          const { tr } = state;
          tr.insertText(label, range.from, range.to);
          tr.addMark(range.from, range.from + label.length, type.create({ href: normalizeUrl(address) }));
          tr.removeStoredMark(type);
        },
      }),
    ];
  },
});
