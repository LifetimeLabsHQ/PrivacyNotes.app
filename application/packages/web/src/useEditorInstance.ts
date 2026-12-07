// The TipTap instance of a note editor: the one `useEditor` call of `Editor.tsx`, whole. It holds
// the extensions in their order, the load half of the Markdown sandwich (`content`), the DOM
// event handlers (`beforeinput`, Tab) and the first keyboard layer (`handleKeyDown`).
// Read docs/internal/refactor-editor.md ("Do not touch without a plan") before changing the
// order of the extensions, the `content` line or a handler.
import type { RefObject } from 'react';
import type { CommandPaletteContextValue } from './commandPalette';
import { useEditor, type Editor as TipTapEditor, type JSONContent } from '@tiptap/react';
import { writeDocCache, DOC_CACHE_MIN_BYTES } from './editorDocCache';
import { perfSpan } from './perf';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Link from '@tiptap/extension-link';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import Superscript from '@tiptap/extension-superscript';
import Subscript from '@tiptap/extension-subscript';
import { Color } from '@tiptap/extension-color';
import { FontSize } from '@tiptap/extension-text-style/font-size';
import { FontFamily } from '@tiptap/extension-text-style/font-family';
import { Fragment } from '@tiptap/pm/model';
import { Markdown, type MarkdownStorage } from 'tiptap-markdown';
import { invisibleCharacterBuilders, LazyInvisibleCharacters } from './editorInvisibles';
import { FaviconChips } from './editorFavicons';
import { BlockDirection } from './editorDirection';
import { EncryptedImage, sanitizePastedHtml } from './EncryptedImage';
import { ClipboardSpacing } from './clipboardSpacing';
import { EncryptedAttachment, holdsOneFile } from './EncryptedAttachment';
import { WikiLink } from './NoteLink';
import { Callout, CalloutTitle } from './Callout';
import { ColumnsBlock, ColumnsCol } from './ColumnsBlock';
import { PlaceMapNode } from './PlaceMapNode';
import { DoodleNode } from './doodle/DoodleNode';
import { AbcNode } from './abc/AbcNode';
import { typeCalloutTrigger } from './CalloutSuggestion';
import { SlashSuggestion, type SlashAction, type SlashTemplateCandidate } from './SlashSuggestion';
import { proUnlocked } from './demo';
import { stepKanban } from './kanban';
import { Footnotes, carriedSection } from './footnotes';
import { Spoiler } from './editorSpoiler';
import { InlineCodeCopy, inlineCodeHint } from './editorCodeCopy';
import { InlineTags } from './editorInlineTags';
import { InlineTagSuggestion } from './InlineTagSuggestion';
import { AddLineBetweenBlocks } from './editorAddLine';
import { Folds } from './editorFolds';
import {
  LINK_ATTRIBUTE_FROM_SETTINGS,
  LINK_MARKDOWN,
  LINK_TITLE_ATTRIBUTE,
  LinkModifierOpen,
  MarkdownLinkTyping,
  SelfLinkTyping,
} from './editorLinks';
import { isSoftKeyboardDevice, type createLongPressGuard } from './softKeyboard';
import { readCopyFormat } from './theme';
import { SearchHighlight } from './editorSearch';
import { NodeViewMount } from './editorNodeViewMount';
import { APP_KEYS, matchesKey } from './shortcutMatch';
import type { useDebouncedMarkdownSave } from './useDebouncedMarkdownSave';
import type { TaskReminder } from './taskReminderSyntax';
import type { TaskPriority } from './taskPrioritySyntax';
import {
  TextStyleMarkdown,
  TaskListInputRule,
  TypedSymbols,
  TaskListWithMarkdown,
  TaskItemMobileSafe,
  fixEmptyTaskItems,
  collapseMediaGaps,
  CodeBlockPlainCopy,
  lowlight,
  CodeBlockWithCopy,
  InlineMathWithMarkdown,
  BlockMathWithMarkdown,
  HighlightWithMarkdown,
  COPY_BOX_LANGUAGE,
  TrailingParagraph,
  PlainEscape,
  MediaGapCleaner,
  TextAlignOurLeft,
  ParagraphWithMarkdown,
  HeadingWithMarkdown,
  HardBreakWithMarkdown,
  TextWithMarkdown,
  StrikeWithMarkdown,
  UnderlineWithMarkdown,
  OrderedListWithMarkdown,
  TableWithMarkdown,
  stepTableCell,
  indentListItem,
  indentText,
  inListItem,
  isImeComposing,
  EmptyListItemEnter,
  NbspParagraphCleaner,
  MixedListSplitter,
  clipboardRenderer,
  markdownForClipboard,
  InlineIcon,
  TaskReminderNode,
  TaskPriorityNode,
  TaskDoneNode,
} from './editorExtensions';
import { FocusClickCaret, readDomSelection } from './editorFocusCaret';
import type { TFunction } from 'i18next';
import type { EditorProps } from './editorTypes';

// TipTap 3 types editor.storage as an empty augmentable interface instead of a
// permissive record, so the markdown storage tiptap-markdown registers has to
// be declared once. Both tiptap-markdown 0.8 and 0.9 export MarkdownStorage,
// so this compiles on either side of the TipTap 3 migration.
declare module '@tiptap/core' {
  interface Storage {
    markdown: MarkdownStorage;
  }
}

/**
 * Builds the editor on first render and returns it. Every argument is the value `EditorInner`
 * holds under the same name; the refs are read when a handler or an extension option runs.
 */
export function useEditorInstance({
  t,
  placeholderRef,
  sinkCheckedRef,
  groupCheckedRef,
  taskDoneStampRef,
  openTaskReminderRef,
  openTaskPriorityRef,
  typedSymbolsRef,
  isProRef,
  hideEncryptedMedia,
  noteTitleRef,
  askForLink,
  editorRef,
  onRenameFileRef,
  fileNote,
  preview,
  slashActionsRef,
  onOpenUpgradeRef,
  commandPaletteRef,
  templateCandidatesRef,
  onPickSlashTemplateRef,
  noteId,
  invisibles,
  cachedDoc,
  value,
  readOnly,
  isMobile,
  placeholder,
  spellcheck,
  longPress,
  onUpdate,
  onFocusChange,
}: {
  t: TFunction<'editor'>;
  placeholderRef: RefObject<EditorProps['placeholder']>;
  sinkCheckedRef: RefObject<boolean>;
  groupCheckedRef: RefObject<boolean>;
  taskDoneStampRef: RefObject<boolean>;
  openTaskReminderRef: RefObject<(anchor: HTMLElement, taskPos: number, current?: TaskReminder | null) => void>;
  openTaskPriorityRef: RefObject<(anchor: HTMLElement, taskPos: number, current?: TaskPriority | null) => void>;
  typedSymbolsRef: RefObject<boolean>;
  isProRef: RefObject<boolean>;
  hideEncryptedMedia: EditorProps['hideEncryptedMedia'];
  noteTitleRef: RefObject<string>;
  askForLink: () => void;
  editorRef: RefObject<TipTapEditor | null>;
  onRenameFileRef: RefObject<EditorProps['onRenameFile']>;
  fileNote: boolean;
  preview: boolean;
  slashActionsRef: RefObject<readonly SlashAction[]>;
  onOpenUpgradeRef: RefObject<EditorProps['onOpenUpgrade']>;
  commandPaletteRef: RefObject<CommandPaletteContextValue | null>;
  templateCandidatesRef: RefObject<readonly SlashTemplateCandidate[]>;
  onPickSlashTemplateRef: RefObject<EditorProps['onPickSlashTemplate']>;
  noteId: EditorProps['noteId'];
  invisibles: boolean;
  cachedDoc: JSONContent | undefined;
  value: string;
  readOnly: boolean;
  isMobile: boolean;
  placeholder: EditorProps['placeholder'];
  spellcheck: boolean;
  longPress: ReturnType<typeof createLongPressGuard>;
  onUpdate: ReturnType<typeof useDebouncedMarkdownSave>['onUpdate'];
  onFocusChange: EditorProps['onFocusChange'];
}) {
  // VITE_PERF span over editor creation - the markdown parse happens
  // synchronously inside the first useEditor render (#150); later renders
  // reuse the instance and the span reads ~0.
  const endEditorCreate = perfSpan('editorCreate');
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // Disable StarterKit's codeBlock - we register CodeBlockWithCopy
        // below to get a hover-revealed Copy button.
        codeBlock: false,
        // Inline code copies on a modifier click (editorCodeCopy); the hint
        // says so on hover.
        code: { HTMLAttributes: { title: inlineCodeHint() } },
        // TipTap 3's StarterKit absorbed extensions we already ship our own
        // way. Disable the overlaps so nothing registers twice:
        // - link: our Link.extend below carries the favicon renderHTML and
        //   the non-inclusive mark behavior.
        // - underline: registered standalone right after this block.
        // - trailingNode: our TrailingParagraph implements the same idea
        //   tuned to our media blocks; two trailing-node extensions fight.
        // - listKeymap: new list Backspace/Delete behavior in v3; keep the
        //   v2-equivalent behavior our custom Tab handling was built around,
        //   revisit deliberately if wanted.
        link: false,
        underline: false,
        trailingNode: false,
        listKeymap: false,
        // ParagraphWithMarkdown below carries the empty-paragraph markdown
        // spec; two paragraph extensions must not both register.
        paragraph: false,
        // HeadingWithMarkdown carries the alignment-aware markdown spec, same
        // reasoning as paragraph above.
        heading: false,
        // HardBreakWithMarkdown writes the next line's quote prefix early.
        hardBreak: false,
        // TextWithMarkdown escapes text so it reads back as itself.
        text: false,
        // StrikeWithMarkdown marks strike mixable so nested marks keep it open.
        strike: false,
        // OrderedListWithMarkdown preserves a list starting at 0.
        orderedList: false,
        // Footnotes brings a document with room for its section after the body.
        document: false,
        // Drop indicator for dragged text and files. The library default is a
        // 1px BLACK bar, which is the same "where is it going to land" problem
        // the gap cursor had in dark and sepia - invisible against the surface
        // it is drawn on. Match the gap cursor's treatment: accent-colored and
        // thick enough to read as a real insertion point.
        // Spec: docs/internal/design-decisions.md (Drop cursor visibility)
        dropcursor: { color: 'rgb(var(--pn-accent))', width: 2 },
      }),
      ParagraphWithMarkdown,
      HeadingWithMarkdown,
      HardBreakWithMarkdown,
      TextWithMarkdown,
      StrikeWithMarkdown,
      OrderedListWithMarkdown,
      UnderlineWithMarkdown,
      // TextStyleMarkdown must come before Color: Color sets the `color`
      // attribute on the textStyle mark, so that mark has to exist first.
      TextStyleMarkdown,
      Color.configure({ types: ['textStyle'] }),
      // Both hang off the textStyle mark above and are serialized by
      // textStyleCss - see the warning there before adding a third.
      FontSize,
      FontFamily,
      Placeholder.configure({
        placeholder: ({ node }) =>
          node.type.name !== 'codeBlock'
            ? (placeholderRef.current ?? t('placeholder'))
            : node.attrs['language'] === COPY_BOX_LANGUAGE
              ? t('copyBox.placeholder')
              : t('codeBlock.placeholder'),
      }),
      Link.extend({
        // TipTap defaults inclusive to the value of autolink (true), which
        // means typing at the end of a link extends the mark. We want the
        // opposite: typing after a link should be plain text. Autolink
        // still re-scans on input, so new URLs typed after an existing
        // link still get auto-linked - this only stops the mark from
        // silently bleeding into adjacent text.
        inclusive() { return false; },
        // class, rel and target come from the settings below and never from
        // a document: see LINK_ATTRIBUTE_FROM_SETTINGS.
        addAttributes() {
          return {
            ...this.parent?.(),
            title: LINK_TITLE_ATTRIBUTE,
            class: LINK_ATTRIBUTE_FROM_SETTINGS,
            rel: LINK_ATTRIBUTE_FROM_SETTINGS,
            target: LINK_ATTRIBUTE_FROM_SETTINGS,
          };
        },
        addStorage() { return { ...this.parent?.(), markdown: LINK_MARKDOWN }; },
      }).configure({
        // Who opens a clicked link is decided in one place, and it is not
        // here: `LinkModifierOpen` reads the pointer, the modifier and
        // whether the note is being edited, then hands the URL to
        // `openExternal`. This option cannot make any of those
        // distinctions - it is fixed when the editor is built, and it
        // opens through window.open, which Android's WebView turns into an
        // in-place navigation that replaces the app with the web page
        // (#241) while WKWebView merely swallows the call.
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        // protocols omitted - http, https, mailto are defaults.
        // Passing them explicitly triggers linkifyjs "already initialized"
        // warnings because registerCustomProtocol runs after first parse.
        HTMLAttributes: {
          rel: 'noopener noreferrer nofollow',
          target: '_blank',
          class: 'text-accent hover:text-accent-hover cursor-pointer',
        },
      }),
      LinkModifierOpen,
      SelfLinkTyping,
      MarkdownLinkTyping,
      TaskListWithMarkdown.configure({
        HTMLAttributes: {
          class: 'task-list',
        },
      }),
      TaskItemMobileSafe.configure({
        nested: true,
        HTMLAttributes: {
          class: 'task-item',
        },
        sinkChecked: () => sinkCheckedRef.current,
        groupChecked: () => groupCheckedRef.current,
        stampDone: () => taskDoneStampRef.current,
        onOpenReminder: (anchor, taskPos) => openTaskReminderRef.current(anchor, taskPos),
        onOpenPriority: (anchor, taskPos) => openTaskPriorityRef.current(anchor, taskPos),
      }),
      // Enter on an empty item that holds a sub-list ends the list (#709).
      EmptyListItemEnter,
      TaskListInputRule,
      TypedSymbols.configure({ enabled: () => typedSymbolsRef.current }),
      TableWithMarkdown.configure({
        resizable: false,
        HTMLAttributes: {
          class: 'pn-table',
        },
        formulasUnlocked: () => proUnlocked(isProRef.current),
      }),
      TableRow,
      TableCell,
      TableHeader,
      // ALWAYS registered, including when `hideEncryptedMedia` is set. It is
      // tempting to drop these two for the Markdown pillar so no event route
      // can reach the encrypted blob stores, and it silently destroys files:
      // `EncryptedImage` is the only thing that defines the `image` NODE TYPE,
      // so without it `![](path.png)` has nothing to parse into, every image in
      // the document is dropped on load, and the next keystroke writes the file
      // back to disk with its images gone. `hideEncryptedMedia` therefore stays
      // what its name says - a toolbar affordance - and the plaintext boundary
      // is held where it can be held without breaking the document model: the
      // Markdown pane's own paste and drop capture handlers.
      // Spec: docs/internal/specs/markdown-folder.md (section 5, isolation)
      // The paste guard on the upload itself rides on the same flag:
      // docs/internal/specs/paste-pictures.md (section 3.3)
      EncryptedImage.configure({ plaintextOnly: !!hideEncryptedMedia, getNoteTitle: () => noteTitleRef.current, onEditLink: askForLink }),
      EncryptedAttachment.configure({
        onRename: (name: string) => {
          // A note whose name lives in its title as well holds exactly one
          // file: that is how the Files pillar creates it. A note holding
          // several, or a file pasted into a written note, has a title of
          // its own that a single chip must not overwrite.
          const ed = editorRef.current;
          if (!ed || !holdsOneFile(ed.state.doc)) return;
          onRenameFileRef.current?.(name);
        },
        // Read once: the editor is keyed by note, so a note changing type
        // remounts it with the new value. Whether the note holds one file is
        // the chip's own question, asked again after every edit.
        filePreview: fileNote,
      }),
      WikiLink,
      ...(preview ? [] : [SlashSuggestion.configure({
        getActions: () => slashActionsRef.current,
        openReminder: (anchor, taskPos) => openTaskReminderRef.current(anchor, taskPos),
        openPriority: (anchor, taskPos) => openTaskPriorityRef.current(anchor, taskPos),
        isPro: () => isProRef.current,
        proUnlocked: () => proUnlocked(isProRef.current),
        onUpgrade: () => onOpenUpgradeRef.current?.(null),
        askNinja: () => commandPaletteRef.current?.openCommands ?? null,
        getTemplates: () => templateCandidatesRef.current,
        onPickTemplate: (templateId, range) => onPickSlashTemplateRef.current?.(templateId, range),
      })]),
      // :icon[name] / :logo[slug] - an icon or logo in the text (Insert > Icons & logos).
      InlineIcon,
      // :remind[YYYY-MM-DD HH:MM ...] - per-checkbox reminder and repeat chip.
      TaskReminderNode.configure({
        onOpenReminder: (anchor, taskPos, current) => openTaskReminderRef.current(anchor, taskPos, current),
      }),
      // :p[1..3] - per-checkbox priority chip.
      TaskPriorityNode.configure({
        onOpenPriority: (anchor, taskPos, current) => openTaskPriorityRef.current(anchor, taskPos, current),
      }),
      // :done[YYYY-MM-DD HH:MM] - when a checkbox was ticked off (editorTasks.ts writes it).
      TaskDoneNode,
      CalloutTitle,
      Callout.configure({
        kanbanUnlocked: () => proUnlocked(isProRef.current),
        onUpgrade: () => onOpenUpgradeRef.current?.(null),
      }),
      ColumnsCol,
      ColumnsBlock,
      Footnotes,
      TrailingParagraph,
      PlainEscape,
      FocusClickCaret,
      MediaGapCleaner,
      NbspParagraphCleaner,
      MixedListSplitter,
      ClipboardSpacing,
      // defaultLanguage 'plaintext': an untagged fence stays plain instead
      // of lowlight auto-guessing a grammar and tinting random words.
      CodeBlockWithCopy.configure({ lowlight, defaultLanguage: 'plaintext' }),
      // A ```map fence: Insert > Location's map in the body (note-location.md, section 4b).
      PlaceMapNode,
      DoodleNode,
      AbcNode,
      CodeBlockPlainCopy,
      SearchHighlight,
      // ==highlight== mark; input + paste rules ship with the extension.
      // multicolor lets the toolbar's palette set a `color` attribute; a
      // plain highlight still stores as ==text== (Obsidian syntax) and a
      // colored one as inline <mark style>, per HighlightWithMarkdown.
      HighlightWithMarkdown.configure({ multicolor: true }),
      // ||spoiler|| mark, blurred until the caret or a click shows it.
      Spoiler,
      InlineCodeCopy,
      InlineTags,
      ...(preview ? [] : [InlineTagSuggestion]),
      AddLineBetweenBlocks,
      // Heading and list folds: decorations only, never in the history
      // preview, which draws a saved version as it is - see editorFolds.
      ...(preview ? [] : [Folds.configure({ noteId })]),
      // <sup>/<sub> marks (Mod+. / Mod+,). Same inline-HTML round-trip.
      Superscript,
      // Subscript keeps its toolbar button but loses its default Mod-,
      // shortcut: Cmd+, is the app-wide "open settings" key, and both fired
      // at once (subscript toggled AND settings opened). The toolbar hint
      // for subscript is already null for the same reason.
      Subscript.extend({
        addKeyboardShortcuts() {
          return {};
        },
      }),
      InlineMathWithMarkdown.configure({ katexOptions: { throwOnError: false } }),
      BlockMathWithMarkdown.configure({ katexOptions: { throwOnError: false } }),
      // Alignment on the two block types that can carry prose, plus images.
      // Prose is stored as an inline-styled <p>/<h*> by ParagraphWithMarkdown
      // / HeadingWithMarkdown, the same HTML round-trip our colored text uses;
      // an image keeps plain markdown and carries the value in its own
      // attribute suffix instead (`![](src){width=50 align=center}`), which is
      // why `image` belongs here rather than getting its own command.
      TextAlignOurLeft.configure({ types: ['heading', 'paragraph', 'image'] }),
      // Proofreading overlay: pilcrows, space dots, line-break arrows. Purely
      // decorations - it never touches the document. `visible` is seeded from
      // the persisted preference; the footer toggle drives it after mount.
      // `builders` is the stock list with our space builder swapped in, so a
      // space dot inside a link stops splitting the <a> - see editorInvisibles.
      // The Lazy variant defers ALL decoration work until the toggle is on -
      // upstream built the whole-document set at creation even while hidden,
      // which was ~600 ms of every huge-note open (#150). injectCSS is dead
      // in the lazy plugin; the base rules are vendored in index.css.
      LazyInvisibleCharacters.configure({ visible: invisibles, builders: invisibleCharacterBuilders(), injectCSS: false }),
      // Website icons on links. Decorations only, and only for icons that
      // actually downloaded - see editorFavicons.
      FaviconChips,
      // A list, quote, callout or the footnotes read the way their own text
      // does, so the bullets, numbers and checkboxes sit on that side (#725).
      // Decorations only - see editorDirection.
      BlockDirection,
      // One draw of the note on mount instead of two - see editorNodeViewMount.
      NodeViewMount,
      Markdown.configure({
        html: true,
        breaks: true,
        transformPastedText: true,
        transformCopiedText: true,
      }),
    ],
    // A cached parsed doc skips the markdown parse entirely (#150) - the
    // JSON was produced from THIS exact body string by a previous mount,
    // so the two forms are interchangeable. The markdown branch keeps the
    // load half of the round-trip sandwich (collapseMediaGaps +
    // fixEmptyTaskItems) byte-identical to before.
    content: cachedDoc ?? collapseMediaGaps(fixEmptyTaskItems(value)),
    onCreate: ({ editor: created }) => {
      // Populate the cache on a miss so the NEXT open of this big note
      // mounts from JSON. On a hit there is nothing new to write.
      if (!cachedDoc && noteId && value.length >= DOC_CACHE_MIN_BYTES) {
        void writeDocCache(noteId, value, created.getJSON());
      }
    },
    editable: !readOnly,
    editorProps: {
      // Keep two lines of breathing room below the caret when typing near the
      // bottom of a long note (paired with the editor's bottom padding, #1125).
      scrollThreshold: { top: 0, right: 0, bottom: 56, left: 0 },
      scrollMargin: { top: 5, right: 5, bottom: 56, left: 5 },
      attributes: {
        class:
          'prose prose-pn max-w-none focus:outline-none min-h-[40vh] sm:min-h-[60vh] text-[length:var(--pn-editor-body)] prose-p:text-[length:var(--pn-editor-body)] prose-li:text-[length:var(--pn-editor-body)] prose-blockquote:text-[length:var(--pn-editor-body)]',
        // On mobile, remove the editor from the tab order so iOS Safari
        // doesn't show the prev/next form-assistant toolbar above the
        // keyboard. Users still tap to focus - only the automatic chain
        // is broken.
        ...(isMobile ? { tabindex: '-1' } : {}),
        ...(placeholder ? { 'data-custom-placeholder': 'true' } : {}),
        // spellcheck is inherited, so one attribute on the contenteditable
        // root covers headings, tables, callouts, code blocks and task items
        // alike. Emitted ONLY in the off case: with spell check on we leave
        // the engine's own default alone, so an Android WebView that ships
        // it off is never switched on by someone who just installed an
        // update. Spec: docs/internal/design-decisions.md (Spell check is the
        // engine's, not ours)
        ...(spellcheck ? {} : { spellcheck: 'false' }),
      },
      // Copying to another app: lines of unformatted text as typed, and
      // anything else as the note's markdown, with its line breaks written as
      // two trailing spaces instead of a backslash and only the escapes its
      // text needs (editorClipboard.ts). tiptap-markdown
      // supplies this prop too, and editorProps is consulted before any
      // plugin, so this wins; an empty string falls back to its version, which
      // is what the first paint before the editor lands would get.
      clipboardTextSerializer: (slice) => {
        // `serializer` and `parser` are real but missing from tiptap-markdown's published
        // types, which declare getMarkdown() alone - and getMarkdown() is no
        // use here, because it serializes the whole note rather than the
        // selection. Hence the cast.
        const md = editorRef.current?.storage.markdown as
          | {
              serializer?: { serialize(content: Fragment): string };
              parser?: Parameters<typeof clipboardRenderer>[0];
            }
          | undefined;
        const ser = md?.serializer;
        if (!ser) return '';
        // A copied footnote marker brings its definition along.
        const footnotes = editorRef.current ? carriedSection(slice.content, editorRef.current.schema) : null;
        return markdownForClipboard(
          footnotes ? slice.content.append(Fragment.from(footnotes)) : slice.content,
          (fragment) => ser.serialize(fragment),
          readCopyFormat(),
          md.parser ? clipboardRenderer(md.parser) : undefined,
        );
      },
      // Sort the pictures of pasted HTML: ours stay, the ones whose bytes the
      // device holds become pending pictures, the rest go, so no broken image
      // node is ever made. A Markdown folder note stores none of them.
      // Spec: GitHub #67, docs/internal/specs/paste-pictures.md (section 3.2)
      transformPastedHTML: (html) => sanitizePastedHtml(html, { store: !hideEncryptedMedia, report: true }),
      // Long-press-to-paste shouldn't drag the keyboard up with it: the user
      // is reaching for the Cut/Copy/Paste bubble, not for the keys, and an
      // accidental long press shouldn't cost them the screen either. The
      // selection handles and the bubble are unaffected by inputmode.
      // Fix: GitHub #223 (avoid opening keyboard for a long press)
      handleDOMEvents: {
        // Gboard's clipboard panel does not paste - it commits the whole clip
        // through the IME as ordinary typed text. No paste event fires, so
        // none of the paste handling above runs: not transformPastedHTML, and
        // not tiptap-markdown's text parser. The browser then applies the
        // newlines literally, and the blank line between two paragraphs
        // becomes a real empty paragraph, which the note stores as `&nbsp;`
        // (see ParagraphWithMarkdown). That is the extra blank line in #204,
        // and why the same clip is clean through long-press > Paste and dirty
        // through the keyboard's clipboard chip.
        //
        // `beforeinput` is the only place the clip is still whole: it carries
        // the entire string, newlines intact, while the `input` events that
        // follow are already split into per-line insertions. Handing it to
        // pasteText() puts it back on the paste path, where the markdown
        // parser reads `\n\n` as one paragraph break instead of two splits -
        // so a clip whose paragraphs are separated by a blank line lands as
        // paragraphs, the same way that clip does through long-press > Paste.
        // Ordinary typing carries no newline and never reaches the second
        // line of this handler.
        //
        // The two gestures still disagree on a SINGLE newline, and not in
        // this handler's favour to fix: a real paste of "a\nb" currently
        // joins the lines into "ab" (the newline is swallowed on the paste
        // path), while this lands them as two paragraphs. Two paragraphs is
        // the better answer of the two, so it stays; the swallowing is a
        // separate, older defect and belongs in its own change.
        // Fix: GitHub #204 (extra blank line pasting from the keyboard clipboard)
        beforeinput: (view, event) => {
          const input = event as InputEvent;
          if (!view.editable) return false;
          // On WebKit/WebKitGTK, ProseMirror treats the 500 ms after every
          // compositionend as Safari's Japanese confirm-Enter and ignores
          // keydown Enter. For Korean IMEs (which fire compositionend on every
          // syllable), pressing Enter to continue a nested checklist skips
          // splitListItem/EmptyListItemEnter and lets WebKit split the custom
          // taskItem DOM natively. Real Enter still fires beforeinput
          // `insertParagraph` (confirm-Enter does not), so route it back
          // through ProseMirror's Enter keymaps before WebKit mutates the DOM.
          // Skip soft-keyboard devices where iOS/Android own native Enter.
          // Fix: GitHub #1102
          if (
            input.inputType === 'insertParagraph' &&
            !isSoftKeyboardDevice() &&
            !isImeComposing(view, input)
          ) {
            readDomSelection(view);
            if (inListItem(view.state)) {
              const enter = Object.assign(new Event('keydown', { bubbles: true, cancelable: true }), {
                key: 'Enter',
                keyCode: 13,
              });
              if (view.someProp('handleKeyDown', (f) => f(view, enter as KeyboardEvent))) {
                input.preventDefault();
                return true;
              }
            }
            return false;
          }
          if (input.inputType !== 'insertText' || !input.data?.includes('\n')) return false;
          // Drop the blank lines the selection happened to start and end on.
          // They are an artifact of how the text was picked up, not content
          // anyone asked for, and on this path a blank line is a real empty
          // paragraph (#101) - so a clip ending in one newline too many adds
          // an `&nbsp;` line under the paste. The paste menu never showed it
          // because the browser hands that gesture text/html as well, where
          // boundary whitespace is discarded before we ever see it. Only
          // whole blank lines go: indentation on the first real line is
          // content and survives.
          const clip = input.data
            .replace(/^(?:[ \t]*\r?\n)+/, '')
            .replace(/(?:\r?\n[ \t]*)+$/, '');
          if (!clip) return false;
          input.preventDefault();
          return view.pasteText(clip);
        },
        // Tab inside the editor body must NEVER escape focus to the next form
        // field (iOS Safari form-chaining stuck-zoom regression v0.28.1, and
        // WebKit/WebKitGTK's 500 ms post-compositionend keydown skip jumping
        // focus onto the task checkbox input, #1102). Running in
        // handleDOMEvents puts Tab ahead of ProseMirror's Safari composition
        // window while still refusing to mutate the doc mid-composition.
        keydown: (view, event) => {
          if (!view.editable || event.key !== 'Tab') return false;
          event.preventDefault();
          if (!editor || isImeComposing(view, event)) return true;
          readDomSelection(view);
          // Inside a table, Tab/Shift+Tab moves between cells. Use our own
          // cell-stepper (stepTableCell) instead of prosemirror-tables'
          // goToNextCell, which gets stuck on image-only cells. See #145.
          if (editor.isActive('table')) {
            stepTableCell(editor, event.shiftKey ? -1 : 1);
            return true;
          }
          // Inside a Kanban board, Tab steps through titles and cards.
          if (stepKanban(editor.state, editor.view.dispatch, event.shiftKey ? -1 : 1)) return true;
          // Indent / outdent the item, checkbox lists included - this
          // handler runs BEFORE every plugin keymap, so TaskItem's own Tab
          // shortcut never gets a turn and the type has to be resolved
          // here. Outside a list, a paragraph or a code block takes spaces
          // (indentText), never a tab character, which Markdown would read
          // as the start of a code block.
          if (!indentListItem(editor, event.shiftKey ? -1 : 1)) indentText(editor, event.shiftKey ? -1 : 1);
          return true;
        },
        touchstart: (view, event) => { longPress.start(view.dom as HTMLElement, event.touches[0]); return false; },
        touchend: () => { longPress.cancel(); return false; },
        touchmove: () => { longPress.cancel(); return false; },
        touchcancel: () => { longPress.cancel(); return false; },
      },
      // Mod+Shift+9 toggles a task list. StarterKit already uses Mod+Shift+7
      // (numbered) and Mod+Shift+8 (bulleted); 9 extends the sequence for
      // the third list type we ship. Matches Bear / Notion conventions.
      handleKeyDown: (view, event) => {
        if (isImeComposing(view, event)) return false;
        if (matchesKey(event, APP_KEYS.taskList)) {
          event.preventDefault();
          editor?.chain().focus().toggleTaskList().run();
          return true;
        }
        // Cmd/Ctrl+Shift+K asks for a link. It was plain ⌘K until
        // 2026-08-21; ⌘K now focuses search everywhere (the modern search
        // convention won over the link convention), so link took the
        // shifted variant. Plain ⌘K must NOT be handled here - returning
        // false lets it bubble to the window search listener. Works with
        // or without a selection; LinkSheet handles all three states.
        if (matchesKey(event, APP_KEYS.insertLink)) {
          event.preventDefault();
          askForLink();
          return true;
        }
        // Desktop apps only (commandKeys.ts). Types `[!`, which opens the
        // callout grid at the caret.
        if (matchesKey(event, APP_KEYS.insertCallout)) {
          event.preventDefault();
          if (editor) typeCalloutTrigger(editor);
          return true;
        }
        return false;
      },
    },
    onUpdate,
    onFocus: () => onFocusChange?.(true),
    onBlur: () => onFocusChange?.(false),
  });
  endEditorCreate();
  return editor;
}
