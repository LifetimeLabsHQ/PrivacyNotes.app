// The right-click and long-press menu of the note body: the selection menu (clipboard, marks,
// link, sort) and the link menu (open, copy, edit, remove). One run of hooks of `EditorInner`
// in `Editor.tsx`, called in place; the hook order of the editor depends on it.
import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Editor as TipTapEditor } from '@tiptap/react';
import type { EditorState } from '@tiptap/pm/state';
import { isPictureSelection } from './EncryptedImage';
import { copySelectionAs, pasteFromClipboard } from './clipboardSpacing';
import { useContextMenu, isTouchContextMenu, isLongPressEcho, type ContextMenuItem } from './ContextMenu';
import {
  iconCopy,
  iconEditPencil,
  iconExternal,
  iconTrash,
  Clipboard,
  ClipboardText,
  Code,
  FileMd,
  Globe,
  Highlighter,
  Link as LinkGlyph,
  PaintRoller,
  Scissors,
  SortAscending,
  SortDescending,
  TextAa,
  TextB,
  TextItalic,
  TextStrikethrough,
  TextT,
  TextTSlash,
} from './icons';
import { linkHrefAt, openLinkHref } from './editorLinks';
import { openExternal } from './openExternal';
import { webSearchQuery, webSearchUrl } from './webSearch';
import { planLineSort } from './sortLines';
import { activeLocale } from './i18n';
import { readColorPref } from './editorPrefs';
import { DEFAULT_HIGHLIGHT, HIGHLIGHT_COLORS } from './editorColors';
import { readPasteFormat } from './theme';
import { inNativeShell } from './appShell';
import { bindingKeyText, keyText } from './shortcutMatch';
import { formatPainterMode, triggerFormatPainter } from './editor/formatPainter';
import type { TFunction } from 'i18next';

/** Room under a touch selection for the drag handles Android hangs below it. */
const TOUCH_HANDLE_HEIGHT = 32;

/**
 * The paste rows of the selection menu. "Paste" follows Settings > Editor >
 * Pasted text, as Cmd/Ctrl+V does, and the row under it pastes the other
 * way: as plain text, as Cmd/Ctrl+Shift+V does, or with formatting, which
 * has no key. Both replace the selection. The apps show neither, because a
 * page there never reads the clipboard (`pasteFromClipboard`).
 * Spec: GitHub #1223
 */
export function pasteMenuItems(ed: TipTapEditor, t: TFunction<'editor'>): ContextMenuItem[] {
  if (inNativeShell()) return [];
  const paste: ContextMenuItem = {
    label: t('bodyMenu.paste'),
    icon: <Clipboard />,
    shortcut: bindingKeyText({ mod: true, key: 'v' }),
    onSelect: () => void pasteFromClipboard(ed),
  };
  if (readPasteFormat() === 'plain') {
    return [paste, { label: t('bodyMenu.pasteWithFormatting'), icon: <TextAa />, onSelect: () => void pasteFromClipboard(ed, 'formatted') }];
  }
  return [paste, {
    label: t('bodyMenu.pasteAsPlain'),
    icon: <TextT />,
    shortcut: bindingKeyText({ mod: true, shift: true, key: 'v' }),
    onSelect: () => void pasteFromClipboard(ed, 'plain'),
  }];
}

/** The menu state and the two handlers the editor root binds (`onMouseDownCapture`, `onContextMenu`). */
export function useEditorBodyMenu({
  editorRef,
  t,
  askForLink,
  sinkCheckedRef,
  readOnly,
  setLinkPopoverOpen,
}: {
  editorRef: RefObject<TipTapEditor | null>;
  t: TFunction<'editor'>;
  askForLink: () => void;
  sinkCheckedRef: RefObject<boolean>;
  readOnly: boolean;
  setLinkPopoverOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const linkMenu = useContextMenu();

  /**
   * The editor state as it stood before the pointer went down. On macOS a
   * right click on a word selects that word before `contextmenu` fires, so
   * only this tells a selection the reader made from a click on a
   * misspelled word, which keeps the browser menu and its suggestions.
   */
  const preClickRef = useRef<EditorState | null>(null);
  const notePreClickState = () => {
    preClickRef.current = editorRef.current?.state ?? null;
  };

  /**
   * The menu for a right click inside a selection: the clipboard, the marks
   * of the toolbar, a link, and Sort when the selection is two or more lines
   * of one kind. Cut and Copy go through the browser so the editor's own
   * copy path writes the clipboard. "Copy as plain text" and "Copy as Markdown"
   * write that text alone, so every app pastes what the label says. The paste
   * rows go through the editor's own paste path (`pasteMenuItems`). Highlight applies the colour the
   * toolbar remembers, or removes a highlight that is already there.
   */
  const selectionMenuItems = (ed: TipTapEditor): ContextMenuItem[] => {
    const query = webSearchQuery(ed.state.doc.textBetween(ed.state.selection.from, ed.state.selection.to, ' '));
    const remembered = readColorPref('highlight');
    const highlight = HIGHLIGHT_COLORS.find((c) => c.name.toLowerCase() === remembered) ?? DEFAULT_HIGHLIGHT;
    const toggleHighlight = () => {
      const chain = ed.chain().focus();
      if (ed.isActive('highlight')) chain.unsetHighlight().run();
      else (highlight.value ? chain.setHighlight({ color: highlight.value }) : chain.setHighlight()).run();
    };
    const items: ContextMenuItem[] = [
      { label: t('bodyMenu.cut'), icon: <Scissors />, onSelect: () => { ed.commands.focus(); document.execCommand('cut'); } },
      { label: t('common:actions.copy'), icon: iconCopy(), onSelect: () => { ed.commands.focus(); document.execCommand('copy'); } },
      { label: t('bodyMenu.copyAsPlain'), icon: <ClipboardText />, onSelect: () => copySelectionAs(ed, 'plain') },
      { label: t('bodyMenu.copyAsMarkdown'), icon: <FileMd />, onSelect: () => copySelectionAs(ed, 'markdown') },
      ...pasteMenuItems(ed, t),
      // The selected words in the system browser (#1255); a picture alone has none.
      ...(query ? [{ type: 'separator' } as const, { label: t('bodyMenu.searchWeb'), icon: <Globe />, onSelect: () => openExternal(webSearchUrl(query), { browser: true }) }] : []),
      { type: 'separator' },
      { label: t('toolbar.bold'), icon: <TextB />, checked: ed.isActive('bold'), onSelect: () => ed.chain().focus().toggleBold().run() },
      { label: t('toolbar.italic'), icon: <TextItalic />, checked: ed.isActive('italic'), onSelect: () => ed.chain().focus().toggleItalic().run() },
      { label: t('toolbar.strikethrough'), icon: <TextStrikethrough />, checked: ed.isActive('strike'), onSelect: () => ed.chain().focus().toggleStrike().run() },
      { label: t('toolbar.highlight'), icon: <Highlighter />, checked: ed.isActive('highlight'), onSelect: toggleHighlight },
      { label: t('toolbar.inlineCode'), icon: <Code />, checked: ed.isActive('code'), onSelect: () => ed.chain().focus().toggleCode().run() },
      { label: t('editor:toolbar.addLink'), icon: <LinkGlyph />, onSelect: askForLink },
      {
        label: t('toolbar.formatPainter'),
        icon: <PaintRoller />,
        shortcut: keyText('formatPainter'),
        checked: formatPainterMode(ed.state) !== 'off',
        onSelect: () => { triggerFormatPainter(ed, { fromKeyboard: true }); },
      },
      { label: t('bodyMenu.clearFormatting'), icon: <TextTSlash />, onSelect: () => { void import('./editorClearFormatting').then((m) => m.clearFormatting(ed)); } },
    ];
    const sort = planLineSort(ed.state, activeLocale(), sinkCheckedRef.current);
    if (sort) {
      const doc = ed.state.doc;
      items.push({ type: 'separator' }, {
        label: t(sort.direction === 'asc' ? 'bodyMenu.sortAsc' : 'bodyMenu.sortDesc'),
        icon: sort.direction === 'asc' ? <SortAscending /> : <SortDescending />,
        onSelect: () => {
          // The plan holds positions in the document it was made for.
          if (ed.state.doc !== doc) return;
          ed.view.dispatch(sort.apply(ed.state.tr));
          ed.commands.focus();
        },
      });
    }
    return items;
  };

  /**
   * Right-click on a URL link: Open, Copy, Edit, Remove.
   *
   * This is the one route to a link that does not go through the caret, and
   * every other route does: the toolbar button and Cmd/Ctrl+Shift+K both
   * act on the link the cursor is in, so they answer "Add link" for a
   * cursor anywhere else and offer no Remove at all (GitHub #293).
   *
   * `ContextMenu.tsx` states that a link and editable text keep the
   * browser's own menu, and this is a deliberate exception to both halves,
   * for the same reason `NoteLink.tsx` is one: nothing in the platform menu
   * can take a link off a word. A touch long press on a link opens the
   * same menu, and keeps the word the long press selected (below).
   */
  const touchLinkMenuAt = useRef(0);
  const stopTouchMenuWatch = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!linkMenu.state) stopTouchMenuWatch.current?.();
  }, [linkMenu.state]);
  const openBodyMenu = (e: React.MouseEvent) => {
    const ed = editorRef.current;
    // Shift + right click always leaves the browser's own menu.
    if (!ed || readOnly || e.shiftKey) return;
    // Android fires the long press twice; only the first carries the finger.
    if (isLongPressEcho(e.nativeEvent)) {
      if (touchLinkMenuAt.current > performance.now() - 1500) e.preventDefault();
      return;
    }
    const touch = isTouchContextMenu(e);
    const at = ed.view.posAtCoords({ left: e.clientX, top: e.clientY });
    if (!at) return;
    const href = e.target instanceof Element && e.target.closest('a[href]') ? linkHrefAt(ed.state, at.pos) : null;
    if (touch && !href) return;
    if (!href) {
      // Only a click inside a selection that existed before it gets the app
      // menu. A caret, an empty line, a word and a selected picture keep the
      // browser menu, with its spelling, Look Up, Paste and Copy image. In
      // the desktop app the picture's own menu opens first (EncryptedImage.tsx).
      const before = preClickRef.current;
      const sel = before?.selection;
      if (!before || !sel || sel.empty || before.doc !== ed.state.doc || at.pos < sel.from || at.pos > sel.to) return;
      if (isPictureSelection(sel)) return;
      if (!ed.state.selection.eq(sel)) ed.view.dispatch(ed.state.tr.setSelection(sel));
      linkMenu.open(e, selectionMenuItems(ed));
      return;
    }
    // A right click does not move the caret in every browser, and Edit and
    // Remove both act on the mark the caret is in.
    if (touch) touchLinkMenuAt.current = performance.now();
    else ed.chain().focus().setTextSelection(at.pos).run();
    const items: ContextMenuItem[] = [
      { label: t('link.menuOpen'), onSelect: () => openLinkHref(ed, href), icon: iconExternal() },
      {
        label: t('link.menuCopy'),
        onSelect: () => { void navigator.clipboard.writeText(href).catch(() => { /* denied: no clipboard, no feedback */ }); },
        icon: iconCopy(),
      },
      { label: t('link.menuEdit'), onSelect: () => setLinkPopoverOpen(true), icon: iconEditPencil() },
      {
        label: t('link.menuRemove'),
        onSelect: () => { ed.chain().focus().extendMarkRange('link').unsetLink().run(); },
        destructive: true,
        icon: iconTrash(),
      },
    ];
    if (!touch) {
      linkMenu.open(e, items);
      return;
    }
    // The long press has already selected the word under the finger, and that
    // selection is the start of a drag over more text (issue #454), so it
    // stays. The menu opens clear of the word and the handles that hang below
    // it, and a drag of either handle closes it.
    const word = window.getSelection();
    const band = () => {
      const now = window.getSelection();
      const box = (now && now.rangeCount ? now.getRangeAt(0) : null)?.getBoundingClientRect()
        ?? ed.view.coordsAtPos(at.pos);
      return { top: box.top, bottom: box.bottom + TOUCH_HANDLE_HEIGHT };
    };
    linkMenu.open(e, items, false, band);
    stopTouchMenuWatch.current?.();
    const start = word && word.rangeCount ? word.getRangeAt(0).cloneRange() : null;
    const onChange = () => {
      const now = window.getSelection();
      const r = now && now.rangeCount ? now.getRangeAt(0) : null;
      if (start && r && r.startContainer === start.startContainer && r.startOffset === start.startOffset
        && r.endContainer === start.endContainer && r.endOffset === start.endOffset) return;
      stopTouchMenuWatch.current?.();
      linkMenu.close();
    };
    document.addEventListener('selectionchange', onChange);
    stopTouchMenuWatch.current = () => {
      document.removeEventListener('selectionchange', onChange);
      stopTouchMenuWatch.current = null;
    };
  };
  return { linkMenu, notePreClickState, openBodyMenu };
}
