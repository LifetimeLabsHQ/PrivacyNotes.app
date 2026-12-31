import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { locateSourceTask, type SourceTask } from './tasks/extract';
import { useTheme } from './theme';
import { registerEditorCommand, registerEditorTextInserter } from './editorCommands';
import { formatInstant } from './intlFormat';
import { APP_KEYS, isAppChord, matchesKey } from './shortcutMatch';
import { isImeComposing } from './imeComposing';
import { proUnlocked } from './demo';
import { SourceSearchBar } from './SourceSearchBar';
import { replaceAllText, type TextMatch } from './markdownSourceSearch';
import { MarkdownSourceBar } from './MarkdownSourceBar';
import type { SourcePreviewControls } from './sourcePreviewButtons';
import { EditorPanes } from './notesView/paneDividers';
import { sourceEdit, type SourceAction } from './markdownSourceFormat';
import { sourceFoldSummary } from './markdownSourceFolds';
import { dismissSoftKeyboard, shouldFocusEditorOnAction } from './softKeyboard';
import { EditorSlotPill } from './EditorSlotPill';
import { useCopyToClipboard } from './clipboard';
import { Check, Copy } from './icons';
import { useLineNumbersPref } from './editorPrefs';
import { useIsPhoneLayout } from './useIsMobile';
import { lineGutter } from './lineNumbers';
import { countMarkdownSelection, sameSelectionCounts, type SelectionCounts } from './wordCountUtils';
import { TextareaSurface } from './sourceSurface/TextareaSurface';
import { diffMiddle } from './sourceSurface/diffMiddle';
import type { SourceSurface } from './sourceSurface/types';
import { registerSourceSurface } from './sourceSurface/registry';
import { scrollParentOf } from './scrollParent';
import { useVimKeys } from './vim/vimPrefs';
import { vimAllowed } from './vim/vimAllowed';
import { loadVimChunk } from './vim/loadVimChunk';
import type { VimHost, VimWriteResult } from './vim/vimTypes';
import type { EditorHandle } from './editorTypes';

type Props = {
  /** Initial markdown content. Only read on mount - use a `key` prop to force reload. */
  value: string;
  /** Called with the latest markdown on every keystroke. */
  onChange: (markdown: string) => void;
  /** Called with selected text counts while text is selected, or null when cleared. */
  onSelectionChange?: (selection: SelectionCounts | null) => void;
  readOnly?: boolean;
  /** Spell check is off for this note. It only takes the device switch away. */
  noSpellcheck?: boolean;
  /** Turns on find (free) and replace (Pro) for this view, with the keys and
   *  the command entries the rich editor has. */
  search?: { isPro: boolean; onOpenUpgrade?: (trigger: 'replace') => void };
  /** The Markdown toolbar. `slot` is the pane's row under the note when the
   *  bar sits at the bottom; nothing is drawn there until it exists. */
  toolbar?: {
    onShowFormatted: () => void;
    atBottom: boolean;
    slot: HTMLElement | null;
    mobileTabIndex?: number;
    /** The bar's preview and swap buttons; absent on a phone. */
    preview?: SourcePreviewControls;
  };
  /** The formatted preview beside the text, given the text as typed and,
   *  unless read only, `edit`, which replaces the text with an edit made in
   *  the preview, and `editorRef` for the preview editor's handle, whose
   *  flush sends an edit still in its save delay to `edit`. The bar spans
   *  both columns. */
  preview?: (text: string, caretLine: number | null, edit: ((markdown: string) => void) | undefined, editorRef: Ref<EditorHandle>) => ReactNode;
  /** Focuses the text, so Tab from the tag field lands in the body here too. */
  ref?: Ref<MarkdownSourceHandle>;
  /** The other side of two items side by side: it takes no keys and
   *  registers no commands, so they reach the focused side only. */
  idle?: boolean;
  /** Vim keys config when allowed (device switch, Pro, unprotected, editable,
   *  desktop/web). `onQuit`/`onWrite` handle `:q`/`:w`, `barSlot`/`onBar` mount
   *  the mode bar in the footer row, and `place` restores caret across rebuilds. */
  vim?: {
    isPro: boolean;
    isProtected: boolean;
    onQuit: () => void;
    onWrite: () => Promise<VimWriteResult>;
    /** `:Formatted`: the Formatted view, as the footer's "Show formatted";
     *  none where there is no such view. */
    onShowFormatted?: () => void;
    barSlot?: HTMLElement | null;
    onBar?: (shown: boolean) => void;
    place?: string;
  };
  /** The note's version (`editorRevision`). A new one while the view stays
   *  mounted (vim allowed: `useSourceMountKey`) puts `value` into the text
   *  in place, outside its undo history, with the caret and the vim mode
   *  kept, and then calls `onExternalApplied` with it. */
  revision?: number;
  onExternalApplied?: (body: string) => void;
};

/** A surface's live text, selection and focus, and the pane's scroll place,
 *  for the surface after it. */
type Seed = { kind: SourceSurface['kind'] | null; text: string; from: number; to: number; focused: boolean; pane: HTMLElement | null; top: number };
type VimChunk = NonNullable<Awaited<ReturnType<typeof loadVimChunk>>>;

export type MarkdownSourceHandle = {
  focus: () => boolean;
  captureSelection?: () => () => boolean;
  /** Insert text at the current selection (with optional relative cursor offset). */
  insertText: (inserted: string, cursorOffset?: number | null) => boolean;
  /** Place caret at a character offset (used by `New -> From template` `{{cursor}}`). */
  setCursor: (offset: number) => boolean;
  /** Opens the find bar on a heading's words, which scrolls them into view; `onMissing` when the text holds none. */
  scrollToHeading: (heading: string, onMissing?: () => void) => void;
  scrollToTask: (target: SourceTask) => void;
  /** Opens the find bar on the first term, its matches marked and the first scrolled into view. */
  highlightSearch: (terms: string[], opts?: { exactTag?: boolean }) => void;
  /** Closes the find bar a search opened, and no bar the reader opened or typed in. */
  clearSearchHighlight: () => void;
  /** Sends an edit still in the split preview's save delay on now, as a write
   *  does: before the other view mounts from the saved text. */
  flushPendingSave: () => void;
};

/**
 * Markdown source editor shell: bars, folds, split preview, copy pill, and
 * handle. Text lives in a `SourceSurface` (`TextareaSurface` or the lazy vim
 * editor) sharing the same markdown value/onChange save and sync path.
 */
export function MarkdownSourceEditor({ value, onChange, onSelectionChange, readOnly = false, noSpellcheck = false, search, toolbar, preview, ref: handleRef, idle = false, vim, revision, onExternalApplied }: Props) {
  // Set by the surface as it mounts, before any effect here runs, and cleared
  // as it goes; every use below does nothing without it. `surfaceTurn` counts
  // each mount and unmount, so the effects that bind to the surface (the
  // caret feed, the find marks) bind again to a new one: vim keys, a spell
  // check change and StrictMode's second mount each bring one under this
  // shell (toggling the preview keeps the existing one).
  const surfaceRef = useRef<SourceSurface | null>(null);
  const [taskJump, setTaskJump] = useState<SourceTask | null>(null);
  const [surfaceTurn, setSurfaceTurn] = useState(0);
  // A new surface starts from what the live one holds (the vim surface
  // comes in over the textarea), else from what the last one held as it
  // went, never from `value`, which is only the text at mount. The focus and
  // the pane's scroll place follow once the new surface shows (below).
  const seedRef = useRef<Seed | null>(null);
  const settleRef = useRef<Seed | null>(null);
  const seedOf = (s: SourceSurface): Seed => {
    const pane = rootRef.current ? scrollParentOf(rootRef.current) : null;
    return { kind: s.kind, text: s.getValue(), ...s.getSelection(), focused: s.hasFocus(), pane, top: pane?.scrollTop ?? 0 };
  };
  // A vim surface that went answers with nothing: it never seeds and is
  // never taken, and the last good seed stays.
  const vimGone = useRef(new WeakSet<SourceSurface>());
  // The seed each vim surface was built from. Taken with that same seed
  // (a spell check change's rebuild: nothing went live in between), it keeps its
  // own text and caret, keys typed into it before the take included.
  const vimBuiltFrom = useRef(new WeakMap<SourceSurface, Seed>());
  const liveSeed = () => {
    const s = surfaceRef.current;
    return s && !vimGone.current.has(s) ? seedOf(s) : seedRef.current;
  };
  const onSurface = (s: SourceSurface) => {
    if (vimGone.current.has(s)) return;
    const seed = surfaceRef.current !== s ? liveSeed() : null;
    seedRef.current = null;
    if (seed) {
      if (seed !== vimBuiltFrom.current.get(s)) {
        if (s.getValue() !== seed.text) s.applyExternal(seed.text);
        s.setSelection(seed.from, seed.to);
      }
      settleRef.current = seed;
    }
    surfaceRef.current = s;
    setSurfaceTurn((n) => n + 1);
  };
  /** `s` goes, while it still answers; only the live surface leaves a seed. */
  const offSurface = (s: SourceSurface | null | undefined) => {
    if (!s || surfaceRef.current !== s) return;
    seedRef.current = seedOf(s);
    surfaceRef.current = null;
    setSurfaceTurn((n) => n + 1);
  };
  const captureSelection = useCallback(() => {
    const surface = surfaceRef.current;
    const text = surface?.getValue();
    const range = surface?.getSelection();
    return () => {
      if (!surface || surfaceRef.current !== surface || surface.getValue() !== text) return false;
      const { from, to } = surface.getSelection();
      return from === range?.from && to === range.to;
    };
  }, []);
  useImperativeHandle(handleRef, () => ({
    captureSelection,
    focus: () => {
      surfaceRef.current?.focus();
      return !!surfaceRef.current;
    },
    // A new value outside the field's undo history, then the caret.
    insertText: (inserted: string, cursorOffset?: number | null) => {
      const s = surfaceRef.current;
      if (!s || readOnly) return false;
      if (!s.isRectangular?.()) s.focus();
      previewRef.current?.flushPendingSave();
      if (s.isRectangular?.()) {
        s.insertText(inserted, cursorOffset);
        return true;
      }
      const { from: start, to: end } = s.getSelection();
      const current = s.getValue();
      const next = current.slice(0, start) + inserted + current.slice(end);
      s.applyExternal(next);
      onChange(next);
      setText(next);
      const pos = cursorOffset !== null && cursorOffset !== undefined
        ? Math.min(next.length, start + cursorOffset)
        : start + inserted.length;
      s.setSelection(pos);
      return true;
    },
    setCursor: (offset: number) => {
      const s = surfaceRef.current;
      if (!s) return false;
      s.focus();
      const pos = Math.max(0, Math.min(offset, s.getValue().length));
      s.setSelection(pos);
      return true;
    },
    scrollToTask: setTaskJump,
    scrollToHeading: (heading: string, onMissing?: () => void) => (surfaceRef.current?.getValue().includes(heading) ? seedFindRef.current(heading) : onMissing?.()),
    highlightSearch: (terms: string[]) => seedFindRef.current(terms[0]),
    clearSearchHighlight: () => {
      if (!seededRef.current) return;
      seededRef.current = false;
      setBar('none');
    },
    flushPendingSave: () => previewRef.current?.flushPendingSave(),
  }), [captureSelection, onChange, readOnly]);
  const rootRef = useRef<HTMLDivElement>(null);
  const spellcheck = useTheme().spellcheck && !noSpellcheck;
  const [text, setText] = useState(value);
  const { t } = useTranslation('editor');
  const { copy: copyText, copied } = useCopyToClipboard();
  // Line numbers (lineNumbers.ts), not in the phone layout. `caret` is the
  // first and last line of the selection, for the live preview; the
  // surface draws the numbers' accent itself.
  const lineNumbersOn = useLineNumbersPref();
  const phoneLayout = useIsPhoneLayout();
  const numbered = lineNumbersOn && !phoneLayout;
  const [caret, setCaret] = useState<{ from: number; to: number; known: boolean }>({ from: -1, to: -1, known: false });
  useEffect(() => {
    const s = surfaceRef.current;
    if (!s || (!numbered && !preview)) return;
    return s.onCaretLines(({ from, to }) => setCaret((c) => (c.from === from && c.to === to && c.known ? c : { from, to, known: true })));
  }, [numbered, preview, surfaceTurn]);

  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const clearSelectionRef = useRef<(() => void) | null>(null);
  const hasSelectionCb = !!onSelectionChange;
  useEffect(() => {
    if (!hasSelectionCb) return;
    const s = surfaceRef.current;
    if (!s) return;
    const el = s.root;
    let lastSent: SelectionCounts | null = null;
    let lastStart = -1;
    let lastEnd = -1;
    let lastValue = '';
    let lastSelected = '';
    let rafId = 0;
    const clear = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      lastStart = -1;
      lastEnd = -1;
      lastValue = '';
      lastSelected = '';
      if (lastSent !== null) {
        lastSent = null;
        onSelectionChangeRef.current?.(null);
      }
    };
    clearSelectionRef.current = clear;
    const flush = () => {
      rafId = 0;
      const cb = onSelectionChangeRef.current;
      if (!cb) return;
      let selected: string;
      if (s.getSelectedText) {
        selected = s.getSelectedText();
        if (!selected) { clear(); return; }
        if (selected === lastSelected) return;
        lastSelected = selected;
      } else {
        const { from: start, to: end } = s.getSelection();
        if (start >= end) { clear(); return; }
        const val = s.getValue();
        if (start === lastStart && end === lastEnd && val === lastValue) return;
        lastStart = start;
        lastEnd = end;
        lastValue = val;
        selected = val.slice(start, end);
      }
      const next = countMarkdownSelection(selected);
      if (!sameSelectionCounts(lastSent, next)) {
        lastSent = next;
        cb(next);
      }
    };
    const schedule = () => {
      if (!s.hasFocus() && lastSent === null) return;
      if (s.getSelectedText) {
        if (!s.getSelectedText()) { clear(); return; }
      } else {
        const { from, to } = s.getSelection();
        if (from >= to) { clear(); return; }
      }
      if (!rafId) rafId = requestAnimationFrame(flush);
    };
    document.addEventListener('selectionchange', schedule);
    el.addEventListener('select', schedule);
    el.addEventListener('input', schedule);
    return () => {
      clearSelectionRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('selectionchange', schedule);
      el.removeEventListener('select', schedule);
      el.removeEventListener('input', schedule);
      if (lastSent !== null) {
        lastSent = null;
        onSelectionChangeRef.current?.(null);
      }
    };
  }, [hasSelectionCb, surfaceTurn]);

  // Vim keys (spec 6.3): the chunk loads in an effect, never through
  // Suspense, and the textarea stays, editable, until the vim surface is
  // ready; whenever vim stops being allowed the textarea comes back. Both
  // start from the live text, caret and scroll place.
  const vimKeys = useVimKeys();
  const allowed = !!vim && vimAllowed({ on: vimKeys, isPro: vim.isPro, isProtected: vim.isProtected, readOnly });
  const [chunk, setChunk] = useState<VimChunk | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let current = true;
    void loadVimChunk().then((m) => {
      if (current && m) setChunk(m);
    });
    return () => {
      current = false;
    };
  }, [allowed]);
  const wantVim = allowed && !!chunk;
  // The vim surface whose `ready` resolved. It is taken (made the live
  // surface, and listed in the registry) only in a commit without the
  // textarea, below: until the render that drops it the textarea is the
  // live surface, so a key typed after `ready` is in the seed vim takes.
  // Shown stays while vim is wanted, so a vim surface built again (the
  // live preview) brings no textarea back while it gets ready.
  const [vimReady, setVimReady] = useState<SourceSurface | null>(null);
  const [vimShown, setVimShown] = useState(false);
  if (vimReady && !wantVim) setVimReady(null);
  if (vimShown && !wantVim) setVimShown(false);
  const vimListed = useRef<{ s: SourceSurface; off: () => void } | null>(null);
  // The surface the host holds now. One render can both apply a `ready` and
  // build the surface again (a spellcheck change), so the
  // surface that got ready may be gone by the commit.
  const vimHeld = useRef<SourceSurface | null>(null);
  useLayoutEffect(() => {
    // The textarea's cleanup ran earlier in this commit and left its live
    // text, caret and focus as the seed.
    if (!vimShown || !vimReady || vimReady !== vimHeld.current || surfaceRef.current === vimReady) return;
    // Seeded first, then listed: a caller told of it reads the seeded text.
    vimListed.current?.off();
    onSurface(vimReady);
    vimListed.current = { s: vimReady, off: registerSourceSurface(vimReady) };
  }, [vimShown, vimReady]);
  // A newer version of the note while the view stays mounted (spec 6.4,
  // Sync): the live surface takes it in place. In the gap of a vim rebuild
  // the surface being built takes it, and so does the seed (the same object,
  // so the take keeps that surface's own text).
  /** `next` as the text while no surface is live: into the surface being
   *  built, and the seed, which takes its mapped caret. */
  const intoGap = (next: string) => {
    const held = vimHeld.current;
    held?.applyExternal(next);
    const seed = seedRef.current;
    if (seed) {
      Object.assign(seed, held
        ? { text: held.getValue(), ...held.getSelection() }
        : { text: next, from: Math.min(seed.from, next.length), to: Math.min(seed.to, next.length) });
    }
  };
  const valueRef = useRef(value);
  valueRef.current = value;
  const onExternalAppliedRef = useRef(onExternalApplied);
  onExternalAppliedRef.current = onExternalApplied;
  const intoGapRef = useRef(intoGap);
  intoGapRef.current = intoGap;
  const revisionSeen = useRef(revision);
  useLayoutEffect(() => {
    if (revisionSeen.current === revision) return;
    revisionSeen.current = revision;
    const next = valueRef.current;
    if (surfaceRef.current) surfaceRef.current.applyExternal(next);
    else intoGapRef.current(next);
    setText(next);
    onExternalAppliedRef.current?.(next);
  }, [revision]);
  const leaveVim = (s: SourceSurface) => {
    // A rebuilt surface that goes before it is taken (vim off, another
    // rebuild) shows and takes keys, and they are saved: whatever it holds
    // past what it was built from is the next surface's seed.
    if (!surfaceRef.current && vimHeld.current === s && s.getValue() !== vimBuiltFrom.current.get(s)?.text) seedRef.current = seedOf(s);
    vimGone.current.add(s);
    if (vimHeld.current === s) vimHeld.current = null;
    if (vimListed.current?.s === s) {
      vimListed.current.off();
      vimListed.current = null;
    }
    setVimReady((r) => (r === s ? null : r));
    offSurface(s);
  };
  const vimRef = useRef(vim);
  vimRef.current = vim;
  const previewRef = useRef<EditorHandle>(null);
  // False once the view has gone: a quit whose write ends after that (the
  // note switched meanwhile) closes nothing, since this view's `onQuit`
  // would act on the pane as it was. A new surface under the same view
  // (live preview, vim keys) keeps it.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // One host for the editor's life: each call reads the shell as it is now.
  // A write first sends on an edit still in the preview's save delay, so
  // the write waits for it and a quit never closes before it.
  const [vimHost] = useState<VimHost>(() => ({
    onQuit: () => {
      if (alive.current) vimRef.current?.onQuit();
    },
    onWrite: () => {
      previewRef.current?.flushPendingSave();
      return vimRef.current?.onWrite() ?? Promise.resolve('failed');
    },
    openFind: (replace) => togglesRef.current.openFind(replace),
    findOpen: () => barRef.current !== 'none',
    closeFind: () => togglesRef.current.closeBar(),
    pane: () => (rootRef.current ? scrollParentOf(rootRef.current) : null),
    topInset: () => {
      if (!rootRef.current) return 0;
      const style = getComputedStyle(rootRef.current);
      return (parseFloat(style.getPropertyValue('--pn-tagrow-h')) || 0) + (parseFloat(style.getPropertyValue('--pn-editor-toolbar-h')) || 0);
    },
    isAppChord,
    place: () => vimRef.current?.place,
    showFormatted: () => {
      const show = vimRef.current?.onShowFormatted;
      if (!alive.current || !show) return false;
      // As for a write: an edit in the preview's save delay goes first.
      previewRef.current?.flushPendingSave();
      show();
      return true;
    },
  }));
  // The new surface shows: the focus comes back, and from the other kind
  // of surface, whose text stands at another height, the pane's place.
  useLayoutEffect(() => {
    const seed = settleRef.current;
    const s = surfaceRef.current;
    if (!seed || !s) return;
    settleRef.current = null;
    if (seed.focused) s.focus();
    if (seed.pane && seed.kind !== s.kind) seed.pane.scrollTop = seed.top;
  }, [surfaceTurn]);
  function change(markdown: string) {
    onChange(markdown);
    setText(markdown);
  }

  /** An edit made in the live preview, as Markdown. The surface takes
   *  it outside its undo history with the caret mapped through it, and the
   *  preview keeps its own undo for the edit. With no surface live (the
   *  preview's own flush as the view closes, or a new surface on its way) it
   *  is still saved, and the next surface starts from it. */
  function fromPreview(markdown: string) {
    const s = surfaceRef.current;
    if ((s ? s.getValue() : vimHeld.current?.getValue() ?? seedRef.current?.text) === markdown) return;
    if (s) s.applyExternal(markdown);
    else intoGap(markdown);
    clearSelectionRef.current?.();
    change(markdown);
  }

  // Focusing the source can commit a preview field (for example, inline math).
  // Flush it before calculating offsets, including on touch and in Vim mode.
  function sourceForEdit() {
    const s = surfaceRef.current;
    if (previewRef.current) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest('[data-pn-source-preview]')) {
        if (s && shouldFocusEditorOnAction(s.root)) s.focus(); else active.blur();
      }
      previewRef.current.flushPendingSave();
    }
    return s;
  }

  /** Writes `insert` over [from, to) as one undo step, and gives focus back
   *  to whatever held it. */
  function writeRange(from: number, to: number, insert: string) {
    const s = surfaceRef.current;
    if (!s) return;
    const back = document.activeElement as HTMLElement | null;
    s.replaceRange(from, to, insert);
    if (back && !s.root.contains(back)) back.focus();
  }

  /** The date, the date and time, or the time at the caret, as one undo step
   *  of the text's own history, which the tag row's undo drives. */
  function insertDate(style: 'date' | 'dateTime' | 'time') {
    sourceForEdit()?.insertText(formatInstant(new Date(), style));
  }

  function focusedPreview() {
    const rich = previewRef.current?.getEditor?.();
    return rich && !rich.isDestroyed && rich.view.hasFocus() ? rich : null;
  }

  // The source may still hold a different selection. A mark belongs to
  // the highlighted words in the focused preview, just like its shortcut.
  function markPreviewSelection(action: SourceAction) {
    const rich = focusedPreview();
    if (!rich || rich.state.selection.empty) return false;
    switch (action) {
      case 'bold': rich.commands.toggleBold(); break;
      case 'italic': rich.commands.toggleItalic(); break;
      case 'strike': rich.commands.toggleStrike(); break;
      case 'highlight': rich.commands.toggleHighlight(); break;
      case 'inlinecode': rich.commands.toggleCode(); break;
      case 'spoiler': rich.commands.toggleSpoiler(); break;
      default: return false;
    }
    previewRef.current?.flushPendingSave();
    return true;
  }

  function format(action: SourceAction) {
    if (readOnly || markPreviewSelection(action)) return;
    const s = sourceForEdit();
    if (!s) return;
    const sel = s.getSelection();
    const edit = sourceEdit(action, s.getValue(), sel.from, sel.to);
    s.replaceRange(edit.from, edit.to, edit.insert, { from: edit.selFrom, to: edit.selTo });
  }

  // The find bar pins under the toolbar, as the rich editor's does.
  const sourceBarRef = useRef<HTMLDivElement>(null);
  const findBarRef = useRef<HTMLDivElement>(null);
  const showBar = !!toolbar && !readOnly;
  const barAtTop = showBar && !toolbar.atBottom;
  const syncVarHeight = (el: HTMLElement | null, name: string) => {
    const root = rootRef.current;
    if (!root) return;
    if (!el) { root.style.setProperty(name, '0px'); return; }
    const apply = () => root.style.setProperty(name, `${el.offsetHeight}px`);
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  };
  useEffect(() => syncVarHeight(barAtTop ? sourceBarRef.current : null, '--pn-editor-toolbar-h'), [barAtTop]);
  const [bar, setBar] = useState<'none' | 'find' | 'replace'>('none');
  useLayoutEffect(() => syncVarHeight(bar !== 'none' ? findBarRef.current : null, '--pn-source-find-h'), [bar]);
  const barRef = useRef(bar);
  barRef.current = bar;
  const [barFocusTick, setBarFocusTick] = useState(0);
  const [barSeed, setBarSeed] = useState('');
  // Whether the open bar is one a search seeded: the only bar an emptied query closes.
  const seededRef = useRef(false);
  const [hits, setHits] = useState<{ matches: TextMatch[]; active: number }>({ matches: [], active: -1 });
  const onHits = useCallback((matches: TextMatch[], active: number) => setHits({ matches, active }), []);

  // A search hit opened from the list seeds the bar; the bar is keyed by its
  // seed, so a new term starts it over even when it is open already. It takes
  // no focus (tick 0): the caret stays in the list's search box.
  const seedFind = (term?: string) => {
    if (!search || !term) return;
    seededRef.current = true;
    setBarSeed(term);
    setBar('find');
    setBarFocusTick(0);
  };
  // The handle above is made once; it reaches the newest seedFind (and its `search`) through this.
  const seedFindRef = useRef(seedFind);
  seedFindRef.current = seedFind;

  const openBar = (next: 'find' | 'replace') => {
    previewRef.current?.flushPendingSave();
    const s = surfaceRef.current;
    const { from, to } = s?.getSelection() ?? { from: 0, to: 0 };
    const rich = focusedPreview();
    const sel = rich
      ? rich.state.doc.textBetween(rich.state.selection.from, rich.state.selection.to, '\n').trim()
      : s?.getValue().slice(from, to).trim() ?? '';
    if (barRef.current === 'none') setBarSeed(sel && sel.length <= 80 && !sel.includes('\n') ? sel : '');
    seededRef.current = false;
    setBar(next);
    setBarFocusTick((n) => n + 1);
  };

  /** Back to the text with the active match selected, the way the rich bar
   *  leaves the caret on it. In vim the caret goes to the match's start, as
   *  a range would start visual mode (spec 6.4). */
  const closeBar = () => {
    const s = surfaceRef.current;
    const m = hits.matches[hits.active];
    seededRef.current = false;
    setBar('none');
    if (!s) return;
    s.focus();
    if (m) s.setSelection(m.from, s.kind === 'vim' ? m.from : m.to);
  };

  // Replace is the Pro half of search, gated here for the key and the "..."
  // row alike, as useEditorPanels gates the rich editor's.
  const toggleReplace = () => {
    if (!search || readOnly) return;
    if (barRef.current === 'replace') return closeBar();
    if (!proUnlocked(search.isPro)) return search.onOpenUpgrade?.('replace');
    openBar('replace');
  };
  const toggleFind = () => {
    if (barRef.current === 'find') closeBar();
    else openBar('find');
  };
  // The vim editor's way to the bars (its find keys, and Esc). A side with
  // no search, or the idle side, has none: false, and the key is left.
  const openFind = (replace: boolean) => {
    if (!search || idle) return false;
    if (!replace) openBar('find');
    else if (barRef.current !== 'replace') toggleReplace();
    return true;
  };
  const togglesRef = useRef({ toggleFind, toggleReplace, openFind, closeBar });
  togglesRef.current = { toggleFind, toggleReplace, openFind, closeBar };

  const hasSearch = !!search && !idle;
  useEffect(() => {
    if (!hasSearch) return;
    const off = [
      registerEditorCommand('find', () => togglesRef.current.toggleFind()),
      ...(readOnly ? [] : [registerEditorCommand('findReplace', () => togglesRef.current.toggleReplace())]),
    ];
    return () => off.forEach((f) => f());
  }, [hasSearch, readOnly]);

  // The same keys as the rich editor's (useEditorPanels.ts): capture phase on
  // the document, standing down in a field that is not this view's, and
  // keeping Escape from the global cascade while a bar is open. On the vim
  // surface the focus decides (spec 6.5): in the bar, Esc closes it; in the
  // text or a vim prompt, an Esc vim uses stays with vim and a plain one
  // closes the bar.
  useEffect(() => {
    if (!hasSearch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;
      const ae = document.activeElement as HTMLElement | null;
      const s = surfaceRef.current;
      // The surface's focus covers a vim prompt in the pane's own row
      // (`barSlot`), outside this view's root.
      const inText = !!s?.hasFocus();
      const ours = inText || (!!ae && !!rootRef.current?.contains(ae));
      const inForeignField = !!ae && /^(input|textarea)$/i.test(ae.tagName) && !ours;
      if (e.key === 'Escape') {
        if (barRef.current === 'none' || inForeignField) return;
        const inBar = !!ae && !!findBarRef.current?.contains(ae);
        if (inText && s?.escapeBelongsToEditor?.()) return;
        e.preventDefault();
        e.stopPropagation();
        if (s?.escapeBelongsToEditor && (inText || inBar)) togglesRef.current.closeBar();
        return;
      }
      const isReplace = matchesKey(e, APP_KEYS.findReplace);
      if (!isReplace && !matchesKey(e, APP_KEYS.find)) return;
      if (inForeignField) return;
      // In the vim editor's text a Ctrl key is vim's first (Ctrl+F pages
      // down); its own late handler opens the bars for one vim leaves. In a
      // vim prompt, and for Cmd+F, the keys stay here.
      if (e.ctrlKey && s?.kind === 'vim' && !!ae && s.root.contains(ae) && !!ae.closest('.cm-content')) return;
      e.preventDefault();
      if (isReplace) togglesRef.current.toggleReplace();
      else togglesRef.current.toggleFind();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [hasSearch]);

  useEffect(() => {
    if (readOnly) setBar((b) => (b === 'replace' ? 'none' : b));
  }, [readOnly]);

  // The matches are painted on the text while a bar is open, in the same
  // frame as the bar's count, and again on a new surface.
  const marking = !!search && bar !== 'none';
  useLayoutEffect(() => {
    surfaceRef.current?.setFindHits(marking ? hits.matches : [], hits.active);
  }, [marking, hits, surfaceTurn]);

  // Reuse source marks without opening Find or taking the selection.
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!taskJump || !surface) return;
    const body = surface.getValue();
    const location = !marking && locateSourceTask(taskJump, body);
    if (!location) {
      setTaskJump(null);
      return;
    }
    const lines = body.split('\n');
    const from = body.length - lines.slice(location.line).join('\n').length;
    surface.setFindHits([{ from, to: from + lines[location.line]!.length }], 0);
    surface.revealHit(0);
    const timer = window.setTimeout(() => setTaskJump(null), 1700);
    return () => {
      window.clearTimeout(timer);
      surface.setFindHits([], -1);
    };
  }, [taskJump, surfaceTurn, marking]);

  // Scroll the active match into view as the bar steps or the query changes,
  // or on a new surface, not while the reader types in the note under an
  // open bar.
  useLayoutEffect(() => {
    const s = surfaceRef.current;
    if (hits.active < 0 || !s || s.hasFocus()) return;
    s.revealHit(hits.active);
  }, [hits, surfaceTurn]);

  // The rich editor is not mounted in this view, so the text registers the
  // date and plain-text inserts and takes their keys itself.
  useLayoutEffect(() => {
    if (readOnly || idle) return;
    const off = [
      registerEditorCommand('insertDate', () => insertDate('date')),
      registerEditorCommand('insertDateTime', () => insertDate('dateTime')),
      registerEditorTextInserter((text) => sourceForEdit()?.insertText(text), captureSelection),
    ];
    return () => off.forEach((f) => f());
  }, [captureSelection, readOnly, idle]);
  // On the view's own root, which outlives the surface: turning the split
  // view on or off mounts a new surface, and the keys must reach it.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || readOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.target instanceof Node) || !surfaceRef.current?.root.contains(e.target)) return;
      const style = matchesKey(e, APP_KEYS.insertDate) ? 'date' : matchesKey(e, APP_KEYS.insertDateTime) ? 'dateTime' : null;
      if (!style) return;
      e.preventDefault();
      insertDate(style);
    };
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, [readOnly]);

  const history = (action: 'undo' | 'redo') => {
    const rich = focusedPreview();
    if (rich) {
      rich.commands[action]();
      previewRef.current?.flushPendingSave();
      return;
    }
    previewRef.current?.flushPendingSave();
    if (action === 'undo') surfaceRef.current?.undo();
    else surfaceRef.current?.redo();
  };
  // Counted per change of the text, for the Collapse all / Expand all label.
  const folds = useMemo(() => (showBar ? sourceFoldSummary(text) : { foldable: 0, open: 0 }), [showBar, text]);

  const sourceBar = showBar ? (
    <MarkdownSourceBar
      onAction={format}
      onInsertDate={insertDate}
      onInsertLorem={() => {
        void import('./loremIpsum').then((m) => sourceForEdit()?.insertText(m.generateLorem({ unit: 'paragraphs', count: 1 })));
      }}
      onHistory={history}
      folds={folds}
      getEditable={() => surfaceRef.current?.root.querySelector<HTMLElement>('.cm-content') ?? surfaceRef.current?.root}
      onHideKeyboard={() => {
        surfaceRef.current?.blur();
        dismissSoftKeyboard();
      }}
      onShowFormatted={toolbar.onShowFormatted}
      rootRef={barAtTop ? sourceBarRef : undefined}
      atBottom={toolbar.atBottom}
      mobileTabIndex={toolbar.mobileTabIndex}
      preview={toolbar.preview}
    />
  ) : null;

  // Reserve the copy pill's space when Find is closed. The sticky search
  // bar takes its own height so its second row never covers the first hit.
  const field = (
    <>
      {/* The whole note as Markdown, for a chat or an email (#744). It has
          the rich editor's top-right slot to itself and gives it to the find
          bar while that is open. */}
      {bar === 'none' && text.trim() !== '' && (
        <div
          className="sticky z-[5] flex h-0 items-start justify-end overflow-visible pointer-events-none"
          style={{ top: 'calc(var(--pn-tagrow-h, 0px) + var(--pn-editor-toolbar-h, 0px))' }}
        >
          <EditorSlotPill
            label={copied ? t('auth:createPhrase.copied') : t('bodyMenu.copyAsMarkdown')}
            onClick={() => {
              previewRef.current?.flushPendingSave();
              copyText(surfaceRef.current?.getValue() ?? text, 'note');
            }}
            tabIndex={toolbar?.mobileTabIndex}
          >
            {copied ? <Check /> : <Copy />}
          </EditorSlotPill>
        </div>
      )}
      {search && bar !== 'none' && (
        <div
          ref={findBarRef}
          className="sticky z-[5] flex min-h-11 shrink-0 items-start justify-end pb-1 pointer-events-none"
          style={{ top: 'calc(var(--pn-tagrow-h, 0px) + var(--pn-editor-toolbar-h, 0px))' }}
          onInput={() => { seededRef.current = false; }}
        >
          <SourceSearchBar
            key={barSeed}
            mode={bar}
            text={text}
            focusTick={barFocusTick}
            initialQuery={barSeed}
            onHits={onHits}
            readText={() => sourceForEdit()?.getValue() ?? ''}
            onReplaceOne={(m, replacement) => writeRange(m.from, m.to, replacement)}
            onReplaceAll={(matches, replacement) => {
              const current = surfaceRef.current?.getValue();
              if (current === undefined) return;
              const first = matches[0]!.from;
              const last = matches[matches.length - 1]!.to;
              const next = replaceAllText(current, matches, replacement);
              writeRange(first, last, next.slice(first, next.length - (current.length - last)));
            }}
            onSwap={readOnly ? undefined : () => (bar === 'find' ? toggleReplace() : openBar('find'))}
            swapPro={!search?.isPro}
            onClose={closeBar}
          />
        </div>
      )}
      <div
        className={`relative grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)]${marking ? '' : ' mt-11'}`}
        style={numbered && !vimShown ? { paddingInlineStart: lineGutter(text.split('\n').length, 12) } : undefined}
      >
        {!vimShown && (
          <TextareaSurface
            initialValue={value}
            readOnly={readOnly}
            spellcheck={spellcheck}
            numbered={numbered}
            onChange={change}
            onReady={(s) => (s ? onSurface(s) : offSurface(surfaceRef.current?.kind === 'textarea' ? surfaceRef.current : null))}
          />
        )}
        {wantVim && chunk && (
          <VimSurfaceHost
            chunk={chunk}
            hidden={!vimShown}
            spellcheck={spellcheck}
            numbered={numbered}
            host={vimHost}
            barSlot={vim?.barSlot ?? null}
            onBar={vim?.onBar}
            held={vimHeld}
            builtFrom={vimBuiltFrom.current}
            seed={() => liveSeed() ?? { kind: null, text, from: 0, to: 0, focused: false, pane: null, top: 0 }}
            onChange={change}
            onReady={(s) => {
              setVimReady(s);
              setVimShown(true);
            }}
            onLeave={leaveVim}
            onFail={() => setChunk(null)}
          />
        )}
      </div>
    </>
  );
  return (
    <div ref={rootRef} data-pn-source-view="" className="flex min-w-0 flex-1 flex-col">
      {/* The bar pins itself under the tag row (ToolbarFrame). */}
      {barAtTop && sourceBar}
      {showBar && toolbar.atBottom && toolbar.slot && createPortal(sourceBar, toolbar.slot)}
      <EditorPanes split={!!preview} markdown>
        <div className={preview ? 'flex min-w-0 flex-col' : 'contents'}>{field}</div>
        {preview?.(text, numbered && caret.known ? caret.from : null, readOnly ? undefined : fromPreview, previewRef)}
      </EditorPanes>
    </div>
  );
}

/**
 * Hosts the lazy vim surface in the shell's text cell, seeded from `seed` and
 * kept hidden until `ready` resolves while the textarea stays live. Calls
 * `onFail` on build error and mounts the mode bar into `barSlot` via `onBar`.
 */
function VimSurfaceHost({ chunk, hidden, spellcheck, numbered, host, barSlot, onBar, held, builtFrom, seed, onChange, onReady, onLeave, onFail }: {
  chunk: VimChunk;
  /** The pane's row for the mode bar. */
  barSlot: HTMLElement | null;
  /** Whether the bar is in `barSlot`, at each change. */
  onBar?: (shown: boolean) => void;
  /** Set to the surface built, the only one the shell may take. */
  held: { current: SourceSurface | null };
  /** Each surface built, with the seed it was built from. */
  builtFrom: WeakMap<SourceSurface, Seed>;
  hidden: boolean;
  spellcheck: boolean;
  /** The app's line numbers: a change reaches the built surface in place. */
  numbered: boolean;
  host: VimHost;
  seed: () => Seed;
  onChange: (text: string) => void;
  onReady: (s: SourceSurface) => void;
  onLeave: (s: SourceSurface) => void;
  onFail: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const built = useRef<ReturnType<VimChunk['createVimSurface']> | null>(null);
  const latest = useRef({ seed, numbered, onChange, onReady, onLeave, onFail, onBar, slot: hidden ? null : barSlot });
  latest.current = { seed, numbered, onChange, onReady, onLeave, onFail, onBar, slot: hidden ? null : barSlot };
  useEffect(() => built.current?.setNumbered(numbered), [numbered]);
  // A note switch or vim turned off ends a macro recording begun in this
  // editor, so Esc is never dead in the next note (spec 6.5); one begun in
  // the pane beside carries on.
  useEffect(() => () => chunk.endRecording(true), [chunk]);
  useLayoutEffect(() => {
    const start = latest.current.seed();
    const { text, from, to } = start;
    let s: ReturnType<VimChunk['createVimSurface']>;
    try {
      s = built.current = chunk.createVimSurface({
        parent: ref.current!,
        initialValue: text,
        selection: { from, to },
        spellcheck,
        numbered: latest.current.numbered,
        onChange: (next) => latest.current.onChange(next),
        host,
        barSlot: latest.current.slot,
        register: false,
        isComposing: isImeComposing,
        diffMiddle,
      });
    } catch (err) {
      console.error(err);
      latest.current.onFail();
      return;
    }
    held.current = s;
    builtFrom.set(s, start);
    latest.current.onBar?.(!!latest.current.slot);
    let mounted = true;
    void s.ready.then(() => {
      if (mounted) latest.current.onReady(s);
    });
    return () => {
      mounted = false;
      latest.current.onLeave(s);
      s.destroy();
      built.current = null;
      latest.current.onBar?.(false);
    };
  }, [chunk, spellcheck, host, held, builtFrom]);
  // The bar goes into the pane's row as the editor shows, never before.
  const slot = hidden ? null : barSlot;
  useLayoutEffect(() => {
    if (!built.current) return;
    built.current.setBarSlot(slot);
    latest.current.onBar?.(!!slot);
  }, [slot]);
  return <div ref={ref} hidden={hidden} className="min-w-0 [grid-area:1/1]" />;
}
