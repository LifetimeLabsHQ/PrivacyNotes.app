/**
 * The wide pane: one file's text, editable, saved straight back to disk.
 *
 * Each opening owns its editor and its disk draft (fileDraft.ts).
 *
 */
import { Suspense, lazy, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAC_DRAG_PROPS } from '../macTitlebar';
import { MarkdownSourceEditor } from '../MarkdownSourceEditor';
import { WordCount } from '../WordCount';
import { sameSelectionCounts, type SelectionCounts } from '../wordCountUtils';
import { Editor, type EditorHandle } from '../Editor';
import { FormatBarContext } from '../formatBarContext';
import { setWikiLinkNavigator } from '../NoteLink';
import {
  setWikiLinkNoteContext,
  setWikiLinkNoteTitles,
  setWikiLinkStatusResolver,
  type WikiLinkStatusResolver,
} from '../NoteLinkSuggestion';
import { setLocalLinkOpener } from '../editorLinks';
import { ArrowLeft, FileMd, FileTxt, Lock, MagnifyingGlass, Swap, Trash, X } from '../icons';
import { EditorSlotPill } from '../EditorSlotPill';
import { editorCommands } from '../editorCommands';
import { keyText } from '../shortcutMatch';
import { useSplitView } from '../useSplitView';
import { useFooterDividerPref } from '../editorPrefs';
import { LineNumbersToggle } from '../sourcePreviewButtons';
import { focusNextSurface, sourceSurfaceIn } from '../sourceSurface/registry';
import { useFormattedFocus } from '../formattedFocus';
import { windowsSafeFileName } from '../exportNames';
import { cleanFileName } from '../fileNames';
import { escapeMarkdownText } from '../markdownEscape';
import { adaptFile, isTextFile, readOpenedFile, splitFileText, tidyRichSave } from './adapter';
import { FilePaneBottomSlots, statusLabel } from './filePaneVim';
import { beginFolderRead, createNumbered, openFailedText, saveMarkdownCopy, type OpenedFileRef } from './fileAccess';
import { applyAssets, assetsKey, restoreAssets, useAssets } from './useAssets';
import { openDraft } from './fileDraft';
import { isLocalHref, noteLinkPathFor, resolveNoteLinkPath, resolveRelativeLinkPath } from './links';
import type { OpenedMarkdownDir, OpenedMarkdownFile, SaveState } from './types';
import { setVimKeys, useVimKeys } from '../vim/vimPrefs';
import { vimPlatformOk } from '../vim/vimAllowed';
import { VimFooterToggle } from '../vim/VimToggleControls';
import { Banner, FeedbackButton, IconButton, SettingsSegmented } from '../ui';

/** Source mode swaps nothing in, so it has nothing to put back. Shared rather
 *  than built per render so it cannot churn the editor's props. */
const EMPTY_ASSETS: Map<string, string> = new Map();
// The pillar is free, all of it, so the editor runs with every feature open:
// callouts, find and replace. Nothing here prices anything, and no upgrade
// pitch can open from this pane. Vim keys are the one exception: they follow
// the account's Pro, and a free account simply gets the textarea.
const SOURCE_SEARCH = { isPro: true };
const SourcePreviewPane = lazy(() => import('../SourcePreviewPane').then((m) => ({ default: m.SourcePreviewPane })));
// The find pill shows only on a file longer than the pane, with a line of
// slack so it does not blink while a line wraps. The notes pane's value.
// The editor corner holds only controls that can hide themselves.
const OVERFLOW_SLACK_PX = 40;

type FilePaneProps = {
  opened: OpenedMarkdownFile;
  onUpdated: (next: OpenedMarkdownFile) => void;
  /** The open folder, when there is one. Images resolve against it; a file
   *  opened on its own resolves its own (`OpenedFileRef.resolveAsset`), on
   *  desktop only, and on the web shows its links as text. */
  dir: OpenedMarkdownDir | null;
  onDelete: (() => void) | null;
  /**
   * Put the file down and go back to the list.
   *
   * Not optional, and not cosmetic: both surfaces that hide the list column
   * while this pane is up - grid mode below 1400px, and any mode below md -
   * leave the pane as the only thing on screen, so without this control there
   * is no way back to the files at all. Closing is safe mid-edit; the flush
   * effect writes the buffered edit on the way out.
   */
  onClose: () => void;
  /** Which control says "back": the grid's X, or the list's arrow. Mirrors
   *  `NoteEditorPane`'s pair so the two editors close the same way. */
  gridMode: boolean;
  /**
   * Copy this file into the encrypted notes. A callback rather than a direct
   * write, so nothing in this module can reach the encrypted store - the
   * boundary stays one-way by construction, not by care.
   */
  onImportToNotes: (filename: string, raw: string) => void;
  /** A short message for the app's toast: a link that leads nowhere. */
  onNotice: (message: string) => void;
  /** The account's own Pro, for vim keys in the Markdown view; left out,
   *  a free account's. */
  isPro?: boolean;
  /** Opens Settings > Hotkeys > Vim from the live Vim mode bar. */
  onOpenVimSettings?: () => void;
};

type Heading = { relPath: string; heading: string };

export function MarkdownFilePane(props: FilePaneProps) {
  const pendingHeadingRef = useRef<Heading | null>(null);
  const draft = openDraft(props.opened, props.dir);
  const dir = draft.folder === props.dir?.ref || (!draft.folder && !props.dir?.entries.length) ? props.dir : null;
  return <FileEditor key={draft.id} {...props} dir={dir} draft={draft} pendingHeadingRef={pendingHeadingRef} />;
}

function FileEditor({
  draft, pendingHeadingRef, onUpdated, dir, onDelete, onImportToNotes, onClose,
  gridMode, onNotice, isPro = false, onOpenVimSettings,
}: FilePaneProps & {
  draft: ReturnType<typeof openDraft>;
  pendingHeadingRef: React.RefObject<Heading | null>;
}) {
  const { t } = useTranslation('shell');
  const opened = draft.file;
  const [state, setState] = useState<SaveState>(draft.state);
  const [mode, changeMode] = useState(() => draft.raw === opened.raw
    ? opened.adapted.editorMode : adaptFile(opened.ref.name, draft.raw).editorMode);
  const adapted = useMemo(() => mode === 'rich' && draft.raw !== opened.raw
    ? adaptFile(opened.ref.name, draft.raw) : opened.adapted, [mode, draft.raw, opened]);
  // A `.txt` file is not Markdown: no Markdown bar and no formatted preview.
  const markdownFile = !isTextFile(opened.ref.name);
  // The format bar at the bottom gets a row under the scrolling column,
  // as in the note editor (see Editor's toolbarSlot).
  const barPosition = useContext(FormatBarContext).position;
  const barBelow = barPosition === 'bottom' && (mode === 'rich' || markdownFile);
  const [barSlot, setBarSlot] = useState<HTMLDivElement | null>(null);
  const [vimBarSlot, setVimBarSlot] = useState<HTMLDivElement | null>(null);
  const [vimBar, setVimBar] = useState(false);
  const vimKeys = useVimKeys();
  const pinFooter = vimBar;
  /** Mirrors the editor's current text so the counter moves while typing,
   *  rather than only after a save lands. Same job as the note editor's `liveBody` (`useEditorSession`). */
  const [liveBody, setLiveBody] = useState<string | null>(null);
  const [selectionCounts, setSelectionCounts] = useState<SelectionCounts | null>(null);
  const handleSelectionChange = useCallback((next: SelectionCounts | null) => {
    setSelectionCounts((prev) => (sameSelectionCounts(prev, next) ? prev : next));
  }, []);
  useEffect(() => {
    setSelectionCounts(null);
  }, [opened.ref.location, opened.reloadToken, mode]);
  // Relative image paths become loadable URLs on the way in, and are put back
  // verbatim on the way out - the file must keep saying what it said.
  // A file opened on its own resolves its pictures itself, beside it, even
  // while a folder is open: its location is then a full path, not one under
  // that folder.
  // The ref itself, not a copy: `useAssets` keeps a map only for the same one.
  const lone = opened.ref.resolveAsset ? (opened.ref as Required<Pick<OpenedFileRef, 'resolveAsset'>>) : null;
  const noteDir = !lone && opened.ref.location.includes('/')
    ? opened.ref.location.slice(0, opened.ref.location.lastIndexOf('/') + 1)
    : '';
  const assets = useAssets(opened.raw, lone ?? dir?.ref ?? null, noteDir);
  const onUpdatedRef = useRef(onUpdated);
  onUpdatedRef.current = onUpdated;
  const editorRef = useRef<EditorHandle>(null);
  const previewEditor = useRef<EditorHandle>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  function flushEditor() {
    editorRef.current?.flushPendingSave();
    previewEditor.current?.flushPendingSave();
  }
  function setMode(next: 'rich' | 'source') {
    flushEditor();
    if (next === 'source') richFocus.cancel();
    setLiveBody(null);
    changeMode(next);
  }
  // Vim's `:Formatted`: the rich editor of this file takes the focus once it
  // is ready, as the Markdown view had it, rather than the page.
  const richFocus = useFormattedFocus(String(draft.id));
  const showRichFocused = () => {
    richFocus.request();
    setMode('rich');
  };
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // The scroller for a pane resize, the content for the text growing. The
  // column is `min-h-full` under a header that scrolls with it, so its own
  // height overflows on every file; what counts is what its children need.
  const [bodyOverflows, setBodyOverflows] = useState(false);
  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) return;
    const measure = () => {
      const col = contentRef.current;
      if (!col) return;
      const style = getComputedStyle(col);
      const needed = [...col.children].reduce((h, c) => h + (c as HTMLElement).offsetHeight, 0)
        + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setBodyOverflows(node.scrollHeight - col.offsetHeight + needed - node.clientHeight > OVERFLOW_SLACK_PX);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    if (contentRef.current) ro.observe(contentRef.current);
    measure();
    return () => ro.disconnect();
  }, []);
  // Split view and line numbers, the note editor's own (`useSplitView`).
  const footerDivider = useFooterDividerPref();
  const [paneEl, setPaneEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => setPaneEl(scrollerRef.current), []);
  const { split, first: previewFirst, lineNumbers, sourceControls, formattedControls } = useSplitView({
    pane: paneEl,
    markdownShown: mode === 'source' && markdownFile,
    showMarkdown: () => setMode('source'),
  });
  /** Blob URLs of files just pasted, dropped or picked in rich mode, by the
   *  relative path the file is written under. The editor shows the blob until
   *  the save lands and `useAssets` resolves the path itself; until then this
   *  is what turns the blob back into the path on the way to disk. */
  const pastedAssets = useRef(new Map<string, string>());
  useEffect(() => {
    const urls = pastedAssets.current;
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [opened.ref.location]);

  // Links resolve inside this folder and nowhere else: a local file never
  // names an encrypted note, and an encrypted note never names a file.
  const relPaths = useMemo(() => (dir?.entries ?? []).map((e) => e.relPath), [dir]);
  const linkTitles = useMemo(
    () => relPaths.map((rel) => ({ id: rel, title: noteLinkPathFor(rel, relPaths) })),
    [relPaths],
  );
  // A lone file opened outside a folder has no peer list, so leave its links
  // neutral; inside a folder, match the same basename/path rule as clicks.
  const wikiLinkStatusResolver = useMemo<WikiLinkStatusResolver>(() => {
    if (!dir) return () => 'active';
    return (target: string) => {
      const hash = target.indexOf('#');
      if (hash >= 0 && !target.slice(0, hash).trim()) return 'active';
      return resolveNoteLinkPath(relPaths, target) ? 'active' : 'missing';
    };
  }, [dir, relPaths]);

  /** Open another file of the folder in this pane. A pending edit to the
   *  file on screen still lands in it: the flush below names its own file. */
  async function openLinked(relPath: string) {
    const entry = dir?.entries.find((e) => e.relPath === relPath);
    if (!entry || entry.relPath === currentRelPath()) return;
    const latest = beginFolderRead(dir?.ref);
    const current = () => latest() && !!draft.pane && draft.pane.element === paneRef.current;
    flushEditor();
    try {
      const next = await readOpenedFile(entry.ref);
      if (current()) onUpdatedRef.current({ ...next, folder: dir?.ref });
    } catch (err) {
      if (current()) onNotice(openFailedText(t, err));
    }
  }

  /** The file on screen as a path in the scan, or null for a lone file. */
  function currentRelPath(): string | null {
    const loc = opened.ref.location;
    return dir?.entries.some((e) => e.relPath === loc) ? loc : null;
  }

  function scrollToHeading(heading: string) {
    editorRef.current?.scrollToHeading(heading, () => onNotice(t('editor:noteLink.headingNotFound')));
  }

  function followNoteLink(target: string) {
    // `[[bar#Part]]` opens bar at the heading Part; `[[#Part]]` is the
    // heading in the file on screen, which needs no folder.
    const hash = target.indexOf('#');
    const heading = hash >= 0 ? target.slice(hash + 1).trim() : '';
    if (hash >= 0 && !target.slice(0, hash).trim() && heading) {
      scrollToHeading(heading);
      return;
    }
    const from = currentRelPath();
    if (from === null) {
      onNotice(t('markdown.linkNeedsFolder'));
      return;
    }
    const hit = resolveNoteLinkPath(relPaths, target);
    if (!hit) {
      onNotice(t('markdown.linkNotFound', { target: target.split('#')[0]!.trim() }));
      return;
    }
    if (hit === from) {
      if (heading) scrollToHeading(heading);
      return;
    }
    pendingHeadingRef.current = heading ? { relPath: hit, heading } : null;
    void openLinked(hit);
  }

  function followRelativeLink(href: string): boolean {
    if (!isLocalHref(href)) return false;
    const from = currentRelPath();
    if (from === null) {
      onNotice(t('markdown.linkNeedsFolder'));
      return true;
    }
    const hit = resolveRelativeLinkPath(relPaths, from, href);
    if (hit) void openLinked(hit);
    else onNotice(t('markdown.linkNotFound', { target: href }));
    return true;
  }

  // Re-installed on every render, because the handlers close over the
  // current folder and file. The editor reads them at click time.
  useEffect(() => {
    const ed = editorRef.current?.getEditor() ?? null;
    setWikiLinkNavigator(ed, followNoteLink);
    setWikiLinkNoteTitles(ed, linkTitles);
    setWikiLinkStatusResolver(ed, wikiLinkStatusResolver);
    setLocalLinkOpener(ed, followRelativeLink);
    const rel = currentRelPath();
    setWikiLinkNoteContext(ed, rel === null ? null : { id: rel, title: noteLinkPathFor(rel, relPaths) });
    const pending = pendingHeadingRef.current;
    if (ed && pending && pending.relPath === rel) {
      pendingHeadingRef.current = null;
      scrollToHeading(pending.heading);
    }
  });

  // The old editor can flush during teardown, after another file has mounted.
  // Its change handler still closes over its own draft and picture maps.
  function scheduleSave(shown: string, assetMap: Map<string, string>, bodyOnly: boolean) {
    setLiveBody(shown);
    const restored = restoreAssets(shown, assetMap);
    draft.edit(bodyOnly ? adapted.frontMatterRaw + tidyRichSave(restored, adapted.body) : restored);
  }

  const insertRef = useRef(insert);
  insertRef.current = insert;
  useLayoutEffect(() => {
    const unmount = draft.mount({
      element: paneRef.current!,
      flush: flushEditor,
      changed: setState,
      saved: (file) => onUpdatedRef.current(file),
      insert: (...args) => insertRef.current(...args),
      pictures: pastedAssets.current,
    }, onNotice, t('markdown.saveFailed'), t('markdown.changedOnDisk'));
    const flush = () => { void draft.flush(true); };
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      unmount();
    };
    // The callbacks read the editor handles and the latest parent callback through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  /**
   * A pasted or dropped file becomes a real file next to the note, referenced
   * by a relative path - which is what makes the folder portable. The encrypted
   * side's `pn:img/<uuid>` scheme is meaningless outside our app and must never
   * appear in somebody's vault.
   *
   * One body for both entry points on purpose: paste and drop reach the same
   * TipTap plugins and would otherwise be two chances to get this wrong.
   */
  async function attachFiles(files: File[], at?: { x: number; y: number }) {
    const dirRef = dir?.ref;
    // Nothing to write into: a lone file opened without a folder has nowhere to
    // put an attachment. The handlers have already blocked the event by the time
    // we get here, so the paste is refused rather than quietly encrypted.
    const row = dir?.entries.find((e) => e.relPath === opened.ref.location);
    if (!dirRef || !row || lone || !files.length) return;
    // Rescans replace handles. A standalone browser pick only supplies a basename.
    if (row.ref !== opened.ref) {
      if (opened.ref.browserHandle && row.ref.browserHandle) {
        if (!await opened.ref.browserHandle.isSameEntry(row.ref.browserHandle).catch(() => false)) return;
      } else if (!opened.ref.desktopPath || row.ref.desktopPath !== opened.ref.desktopPath) return;
      if (draft.pane?.element !== paneRef.current) return;
    }
    if (draft.removing) return;
    draft.attachments++;
    const current = draft.file;
    const noteFolder = current.ref.location.includes('/')
      ? current.ref.location.slice(0, current.ref.location.lastIndexOf('/') + 1)
      : '';
    // Named from the note, so the folder stays legible to a human browsing it
    // in Finder rather than filling with opaque ids.
    const stem = windowsSafeFileName(current.adapted.title.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40)) || 'image';
    const refs: string[] = [];
    // The same references as the editor shows them: an image by a blob URL,
    // because the editor cannot load a path from the folder itself.
    const shown: string[] = [];
    try {
      for (const file of files) {
        const fromName = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.') + 1) : '';
        const suffix = (fromName || file.type.split('/')[1] || 'bin').replace('jpeg', 'jpg');
        const ext = /^[a-z0-9]{1,16}$/i.test(suffix) ? suffix : 'bin';
        const bytes = new Uint8Array(await file.arrayBuffer());
        const rel = await createNumbered(`attachments/${stem}.${ext}`, '-', async (candidate) => {
          await dirRef.writeAsset(`${noteFolder}${candidate}`, bytes);
          return candidate;
        });
        // An image embeds, anything else becomes a plain link - both are ordinary
        // markdown that any other editor resolves the same way we do.
        if (file.type.startsWith('image/')) {
          const url = draft.pane ? URL.createObjectURL(file) : rel;
          draft.pane?.pictures.set(rel, url);
          refs.push(`![${stem}](${rel})`);
          shown.push(`![${stem}](${url})`);
        } else {
          const label = escapeMarkdownText(cleanFileName(file.name, 'file'));
          refs.push(`[${label}](${rel})`);
          shown.push(`[${label}](${rel})`);
        }
      }
      if (draft.pane?.insert(refs, shown, at)) return;
      // An attachment that outlives its editor belongs after its latest text.
      draft.edit(`${draft.raw.replace(/\n*$/, '')}\n\n${refs.join('\n\n')}\n`);
    } catch {
      onNotice(t('markdown.saveFailed'));
    } finally {
      draft.attachments--;
      draft.release();
    }
  }

  function insert(refs: string[], shown: string[], at?: { x: number; y: number }) {
    const ed = mode === 'rich' ? editorRef.current?.getEditor() : null;
    if (ed && !ed.isDestroyed) {
      const pos = at ? ed.view.posAtCoords({ left: at.x, top: at.y })?.pos : undefined;
      const chain = ed.chain().focus();
      if (pos !== undefined) chain.setTextSelection(pos);
      // On a line of its own, as the notes editor places a picture: a
      // line with text in it is split at the caret first.
      chain.command(({ state, commands }) => (state.selection.$from.parent.content.size > 0 ? commands.splitBlock() : true));
      chain.setMeta('pnFileAttachment', true).insertContent(shown.join('\n\n')).run();
      return true;
    }
    const source = mode === 'source' ? sourceSurfaceIn(contentRef.current) : null;
    if (source) {
      previewEditor.current?.flushPendingSave();
      // A blank line on each side, unless the caret already has one.
      const value = source.getValue();
      const { from, to } = source.getSelection();
      const before = value.slice(0, from);
      const after = value.slice(to);
      const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
      const trail = after === '' || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
      // One undo step, through the view's own change event, caret after.
      source.replaceRange(from, to, lead + refs.join('\n\n') + trail);
      return true;
    }
    return false;
  }

  // Stop file pastes during capture, even if the folder write fails.
  // Otherwise TipTap's paste plugin would upload the file to encrypted storage.
  function handlePasteFile(e: React.ClipboardEvent) {
    const files = Array.from(e.clipboardData.files);
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    void attachFiles(files);
  }

  /** The same interception for a drag from Finder or a browser. Without it a
   *  dropped image goes straight to the encrypted image plugin, which uploads
   *  it to blob storage and writes a `pn:img/` reference into the user's own
   *  file. Dragging text WITHIN the editor carries no files and falls through
   *  to ProseMirror untouched. */
  function handleDropFile(e: React.DragEvent) {
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    void attachFiles(files, { x: e.clientX, y: e.clientY });
  }

  const [copying, setCopying] = useState(false);
  async function saveCopy() {
    flushEditor();
    const text = draft.raw;
    setCopying(true);
    try {
      if (!await saveMarkdownCopy(opened.ref, text)) return;
      if (!paneRef.current || draft.pane?.element !== paneRef.current) return;
      flushEditor();
      if (draft.raw !== text || draft.attachments) return;
      draft.discard();
      onClose();
    } catch {
      onNotice(t('markdown.saveFailed'));
    } finally {
      setCopying(false);
    }
  }

  async function reloadFromDisk() {
    flushEditor();
    const before = draft.raw;
    try {
      const next = await readOpenedFile(opened.ref, { reload: true });
      flushEditor();
      if (draft.pane?.element !== paneRef.current || draft.raw !== before || draft.attachments) return;
      draft.discard();
      onUpdatedRef.current({ ...next, folder: draft.folder, reloadToken: opened.reloadToken + 1 });
    } catch (err) {
      onNotice(openFailedText(t, err));
    }
  }

  /* Same footer row as the encrypted editor: counts on the left, the mode
     link on the right, same two strings. It is the app's familiar mode
     control and stays exactly where a reader of notes expects it; the
     header's segmented control is the second affordance on the same `mode`
     state, for the reason given up there. */
  const footer = (
    <div className={`@container/status shrink-0 border-t ${footerDivider && !vimBar ? 'border-divider/60' : 'border-transparent'} ${vimBar ? 'pt-1' : 'pt-2'} flex items-center justify-between gap-3`}>
      <WordCount key={opened.ref.location} body={liveBody ?? (mode === 'source' ? draft.raw : adapted.body)} selection={selectionCounts} />
      <div className="shrink-0 flex items-center gap-3">
      {mode === 'source' && isPro && vimPlatformOk() && (
        <VimFooterToggle checked={vimKeys} onClick={() => { focusNextSurface(contentRef.current); setVimKeys(!vimKeys); }} />
      )}
      <LineNumbersToggle />
      <button
        type="button"
        onClick={() => setMode(mode === 'source' ? 'rich' : 'source')}
        className="shrink-0 select-none text-small text-pn-muted hover:text-pn-soft hover:underline transition"
      >
        {/* The notes namespace, because this is the encrypted editor's own
            link and its wording must not fork from it. */}
        {mode === 'source' ? t('notes:editor.showFormatted') : t('editor:formatBar.items.markdownView')}
      </button>
      </div>
    </div>
  );

  return (
    <div ref={paneRef} className="flex-1 min-h-0 flex flex-col">
    <div ref={scrollerRef} className="flex-1 min-h-0 overflow-y-auto">
      {(state.kind === 'stale' || state.kind === 'error') && (
        <Banner
          tone="warning"
          action={state.kind === 'stale' ? (
            <>
              <FeedbackButton action="save" disabled={copying} onClick={() => void saveCopy()}>
                {t('media:pdfEdit.saveCopy')}
              </FeedbackButton>
              <FeedbackButton action="retry" disabled={copying} onClick={() => void reloadFromDisk()}>
                {t('markdown.reload')}
              </FeedbackButton>
            </>
          ) : (
            <FeedbackButton action="retry" onClick={() => { flushEditor(); void draft.flush(true); }}>
              {t('auth:signIn.tryAgain')}
            </FeedbackButton>
          )}
        >
          <bdi className="break-all">{opened.ref.location}</bdi> {state.kind === 'stale' ? t('markdown.changedOnDisk') : state.message}
        </Banner>
      )}
      {/* Same header as the encrypted editor: fixed h-14 so its bottom border
          lines up with the sidebar brand row and the list header across all
          three columns, same content column, same responsive title type scale.
          The title is a span rather than that pane's textarea - a filename is
          renamed on disk, not typed over here - so it truncates instead of
          scroll-fading. The only addition is the open padlock, which is the
          whole point of this pillar. */}
      <div {...MAC_DRAG_PROPS} className="pn-mac-editor-head flex justify-center min-h-11 sm:min-h-14 py-1.5 sm:py-0 sm:h-14 border-b border-divider shrink-0">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1.5 px-4 sm:px-6 pn-content-col min-w-0" data-split={split ? '' : undefined}>
          {/* Row 1 on phones: Back + full-width filename + status so the title
              never collapses to a single letter behind the action controls. */}
          <div className="flex items-center gap-2 min-w-0 basis-full sm:basis-auto sm:flex-1">
            {gridMode ? (
              <IconButton
                label={t('notes:editor.backToGrid')}
                position="below-start"
                onClick={onClose}
                className="-ms-1 shrink-0"
              >
                <X aria-hidden="true" />
              </IconButton>
            ) : (
              <span className="md:hidden inline-flex shrink-0">
                <IconButton
                  label={t('notes:editor.backToList')}
                  position="below-start"
                  onClick={onClose}
                  className="-ms-1"
                >
                  <ArrowLeft aria-hidden="true" />
                </IconButton>
              </span>
            )}
            <span
              className="flex-1 min-w-0 truncate text-heading sm:text-display lg:text-display-2 font-semibold tracking-tight text-pn"
              title={opened.ref.location}
            >
              {opened.adapted.title}
            </span>
            <span className="shrink-0 text-small text-pn-muted">{statusLabel(state, t)}</span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 basis-full sm:basis-auto sm:shrink-0">
            {/* File type glyph sits at the start of the action group so the
                leading slot stays reserved for back/close navigation. Keyed off
                extension rather than editor mode (`isTextFile`). */}
            {isTextFile(opened.ref.name)
              ? <FileTxt className="shrink-0 text-pn-muted" />
              : <FileMd className="shrink-0 text-pn-muted" />}
            {/* Header trigger for Find & Replace across both editor modes
                (matching Cmd/Ctrl+F and Option+Cmd+F). */}
            <IconButton
              label={t('common:palette.commands.findReplace')}
              keys={keyText('findReplace')}
              position="below"
              onClick={() => (mode === 'rich' ? editorRef.current?.toggleReplace() : editorCommands.findReplace?.())}
            >
              <Swap size={20} aria-hidden="true" />
            </IconButton>
            <IconButton
              label={t('markdown.saveToNotes')}
              tone="accent"
              position="below"
              onClick={() => {
                flushEditor();
                onImportToNotes(opened.ref.name, draft.raw);
              }}
            >
              <Lock size={20} aria-hidden="true" />
            </IconButton>
            {onDelete && draft.folder && dir && (
              <IconButton
                label={t('common:actions.delete')}
                tone="danger"
                position="below"
                onClick={onDelete}
              >
                <Trash size={20} aria-hidden="true" />
              </IconButton>
            )}
            {/* Segmented toggle AND the footer link below both drive `mode` -
                two affordances, one state. The footer link is the app's existing
                pattern and stays for consistency; this one is here because the
                choice matters more in a folder of foreign files than it does for
                a note, and having it in reach beats remembering it exists. */}
            <SettingsSegmented
              label={t('markdown.modeRich')}
              value={mode}
              onChange={setMode}
              className="shrink-0 ms-auto sm:ms-0"
              options={[
                { value: 'rich', label: t('markdown.modeRich') },
                { value: 'source', label: t('markdown.modeSource') },
              ]}
            />
          </div>
        </div>
      </div>
      {/* flex-col + min-h-full so the footer's `mt-auto` reaches the bottom of
          the pane on a short file, exactly as it does in the encrypted editor.
          The dragover default is prevented across the whole column, not just
          over the editor's contentEditable: without it a file dropped on the
          padding or the footer is handled by the browser, which navigates the
          webview to the dropped file and takes the pane with it. */}
      <div
        ref={contentRef}
        className={`pn-content-col px-4 sm:px-6 ${pinFooter ? 'pt-4' : 'py-4'} flex flex-col min-h-full`}
        data-split={split ? '' : undefined}
        onPasteCapture={handlePasteFile}
        onDragOverCapture={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
        onDropCapture={handleDropFile}
      >
        {mode === 'rich' ? (
          <Editor
            ref={editorRef}
            key={`rich:${opened.ref.location}:${opened.reloadToken}:${assetsKey(assets)}`}
            // The BODY, not the raw file. A front-matter block rendered as
            // body text comes out as a horizontal rule followed by a setext
            // heading - four lines of YAML in 24px bold at the top of every
            // Obsidian file. Every other editor hides it (Obsidian shows a
            // Properties panel, Typora a collapsed YAML box, iA Writer and
            // VS Code's preview drop it). It is HIDDEN, never stripped:
            // `scheduleSave` puts `frontMatterRaw` back on every write, and
            // source mode below still shows the whole file.
            value={applyAssets(adapted.body, assets)}
            // `opened` and `assets` from THIS render, not from a ref - see
            // `scheduleSave`. The editor flushes on unmount, which happens after
            // the pane has already moved to the next file.
            // A file just pasted shows by its own blob URL until `assets`
            // resolves it, so that map is undone first; one merged map would
            // lose a URL whenever both name the same path.
            onChange={(text) => scheduleSave(restoreAssets(text, pastedAssets.current), assets, true)}
            onSelectionChange={handleSelectionChange}
            hideEncryptedMedia
            // The magnifier beside the outline pill, as on a note.
            bodyControls={bodyOverflows ? (
              <EditorSlotPill label={t('common:palette.commands.find')} keys={keyText('find')} onClick={() => editorRef.current?.toggleFind()}>
                <MagnifyingGlass />
              </EditorSlotPill>
            ) : null}
            onInsertFiles={(files) => void attachFiles(files)}
            isPro
            toolbarSlot={barSlot}
            onShowMarkdown={() => setMode('source')}
            sourcePreview={markdownFile ? formattedControls : undefined}
            lineNumbers={lineNumbers}
            onReady={richFocus.ready}
          />
        ) : (
          // Source mode shows the file's real text, images included. Swapping
          // paths for blob URLs here would be showing the user something their
          // file does not say, which is the opposite of what source mode is for.
          <MarkdownSourceEditor
            key={`src:${opened.ref.location}:${opened.reloadToken}`}
            value={draft.raw}
            // Source mode never swapped anything in, so an empty map restores
            // nothing - the text is already exactly what the file says.
            onChange={(text) => scheduleSave(text, EMPTY_ASSETS, false)}
            onSelectionChange={handleSelectionChange}
            search={SOURCE_SEARCH}
            // Vim keys are Pro here too, on the account's own flag; a free
            // account gets the textarea and no upgrade pitch.
            // `:q` puts the file down, as Back does; the quit has checked
            // the write first (vim/exCommands.ts). `:Formatted` is the footer's
            // "Show formatted".
            vim={{ isPro, isProtected: false, onQuit: onClose, onWrite: () => draft.writeOut(), onShowFormatted: showRichFocused, barSlot: vimBarSlot, onBar: setVimBar, place: opened.ref.location }}
            toolbar={markdownFile ? {
              onShowFormatted: () => setMode('rich'),
              atBottom: barPosition === 'bottom',
              slot: barSlot,
              preview: sourceControls,
            } : undefined}
            preview={split ? (text, caretLine, edit, previewRef) => {
              const { frontMatterRaw, body } = splitFileText(text);
              return (
                <Suspense fallback={null}>
                  <SourcePreviewPane
                    editorRef={(handle) => {
                      previewEditor.current = handle;
                      if (typeof previewRef === 'function') return previewRef(handle);
                      if (previewRef) previewRef.current = handle;
                    }}
                    text={applyAssets(body, assets)}
                    leadingLines={lineNumbers ? frontMatterRaw.split('\n').length - 1 : 0}
                    caretLine={caretLine}
                    lineNumbers={lineNumbers}
                    pane={paneEl}
                    first={previewFirst}
                    hideEncryptedMedia
                    onInsertFiles={(files) => void attachFiles(files)}
                    isPro
                    // An edit in the preview is the body, as the formatted
                    // view's is: paths back, the front matter back on top.
                    onEdit={edit && ((md) => {
                      const next = tidyRichSave(restoreAssets(restoreAssets(md, pastedAssets.current), assets), body);
                      edit(frontMatterRaw + next);
                      return applyAssets(next, assets);
                    })}
                  />
                </Suspense>
              );
            } : undefined}
          />
        )}
        {!pinFooter && (
          <>
            <div className="mt-auto h-4 shrink-0" aria-hidden="true" />
            {footer}
          </>
        )}
      </div>
    </div>
    <FilePaneBottomSlots
      split={split}
      previewFirst={previewFirst}
      vimBar={vimBar}
      onOpenVimSettings={onOpenVimSettings}
      setVimBarSlot={setVimBarSlot}
      pinFooter={pinFooter}
      footer={footer}
      barBelow={barBelow}
      setBarSlot={setBarSlot}
    />
    </div>
  );
}
