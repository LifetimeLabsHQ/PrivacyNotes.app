import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Editor as TipTapEditor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { blockContains, touchesTopBlock } from './editorDirection';
import { foldedPositions, openFoldsAt, toggleFold as toggleEditorFold } from './editorFolds';
import { BracketsSquare, CaretDown, Check, LinkSimple, ListBullets } from './icons';
import { ContextMenu, useContextMenu } from './ContextMenu';
import { shortcutUrl } from './noteShortcut';
import { isUuid } from './uuid';
import { useCopyToClipboard } from './clipboard';
import { getWikiLinkCurrentNote } from './NoteLinkSuggestion';
import { headingCodeAt, headingsFromDoc } from './noteHeadings';
import { noteLinkTarget } from './noteLinks';
import { keyText } from './shortcutMatch';
import { EditorSlotPanel, EditorSlotPill, SLOT_PANEL_ROW } from './EditorSlotPill';
import { CALLOUT_BY_TYPE, type CalloutType } from './calloutTypes';
import { scrollParentOf } from './scrollParent';
import { useIsSmallScreen } from './useIsMobile';

type OutlineItem = { pos: number; level: number; text: string; callout?: CalloutType };

/**
 * Walk the document and collect every heading and callout with its position,
 * level and text. Display-only - reads the doc, never mutates it. Headings and
 * callouts are leaf entries; we don't descend into their content (a callout
 * contributes one entry - its title - not its body's headings).
 */
function readHeadings(editor: TipTapEditor): OutlineItem[] {
  const out: OutlineItem[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      out.push({ pos, level: node.attrs.level ?? 1, text: node.textContent.trim() });
      return false;
    }
    if (node.type.name === 'callout') {
      // The title is the callout's first child (calloutTitle); it may be empty,
      // in which case the render falls back to the type label.
      const title = node.firstChild?.textContent.trim() ?? '';
      out.push({ pos, level: 1, text: title, callout: (node.attrs.type ?? 'info') as CalloutType });
      return false;
    }
    return !node.isTextblock;
  });
  return out;
}

/** Early-exit check when the panel is collapsed and only cares whether the
 *  outline pill should show at all. */
function hasOutlineItem(editor: TipTapEditor): boolean {
  let found = false;
  editor.state.doc.descendants((node) => {
    if (found) return false;
    if (node.type.name === 'heading' || node.type.name === 'callout') {
      found = true;
      return false;
    }
    return !node.isTextblock;
  });
  return found;
}

const hasOutlineTarget = (node: PMNode) =>
  blockContains(node, (n) => n.type.name === 'heading' || n.type.name === 'callout');

/**
 * The rows the panel shows once some branches are folded. A heading folds the
 * rows after it up to the next heading at its level or higher. Heading depths
 * are normalized against the distinct heading levels present in the document
 * (so a note with only H2s or H3s starts flush at depth 1 instead of wasting
 * empty indent columns). A callout is content of the section above it: it
 * hides with that section, never ends one, and never folds anything itself, so
 * its row indents one step under the heading above it. `shownAs` maps a hidden
 * row to the folded heading that stands in for it, so the scroll-spy still
 * marks a row.
 */
export function foldOutline(items: OutlineItem[], folded: ReadonlySet<number>) {
  const rows: { item: OutlineItem; hasKids: boolean; depth: number }[] = [];
  const hiddenUnder = new Map<number, number>();
  const headingLevels = [...new Set(items.filter((x) => !x.callout).map((x) => x.level))].sort((a, b) => a - b);
  const rankOf = (level: number) => Math.min(headingLevels.indexOf(level) + 1, 4);
  let fold: OutlineItem | null = null;
  let sectionDepth = 0;
  items.forEach((item, i) => {
    if (!item.callout) sectionDepth = rankOf(item.level);
    if (fold && (item.callout || item.level > fold.level)) {
      hiddenUnder.set(item.pos, fold.pos);
      return;
    }
    fold = null;
    const next = items[i + 1];
    const hasKids = !item.callout && !!next && (!!next.callout || next.level > item.level);
    const depth = item.callout ? Math.min(sectionDepth + 1, 4) : sectionDepth;
    rows.push({ item, hasKids, depth });
    if (hasKids && folded.has(item.pos)) fold = item;
  });
  return { rows, shownAs: (pos: number) => hiddenUnder.get(pos) ?? pos };
}

/** Cheap structural signature so we only re-render when the outline changes. */
function sig(hs: OutlineItem[]): string {
  return hs.map((h) => `${h.pos}:${h.level}:${h.callout ?? ''}:${h.text}`).join('|');
}

function sameNumbers(a: readonly number[] | null, b: readonly number[] | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The measurable element for a doc position. nodeDOM is typed Node | null
 * and Firefox does return a bare text node here (Chrome returns the
 * element) - calling Element methods on it unguarded crashed the whole
 * app to a white page. Fall back to the nearest parent element.
 */
function elementAt(editor: TipTapEditor, pos: number): Element | null {
  const dom = editor.view.nodeDOM(pos);
  if (dom instanceof Element) return dom;
  return dom?.parentElement ?? null;
}

type Props = {
  editor: TipTapEditor;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Brings a heading's element into view; by default it scrolls to the
   *  top. The preview beside the Markdown view moves the text instead, and
   *  the preview follows it (SourcePreviewPane.tsx). */
  reveal?: (el: Element) => void;
};

/**
 * Document outline. A twin of the FindBar: it lives in the same zero-height
 * sticky slot pinned top-right of the note body, and the parent (Editor)
 * keeps it mutually exclusive with find. Collapsed it is a single toggle
 * button; open it is a Card panel listing the note's headings. Clicking a
 * heading scrolls it into view; a scroll-spy marks the section you're in.
 * A heading or callout row carries a link icon with two copies:
 * `[[Note#Heading]]`, the note-link that opens this note at that heading or
 * callout, and the shortcut that opens it from other apps. It shows on
 * hover and on the active row, and on every row of a touch screen, which
 * has no hover.
 *
 * Renders nothing when the note has no headings - there is nothing to outline.
 */
export function OutlinePanel({ editor, open, onOpenChange, reveal }: Props) {
  const { t } = useTranslation('editor');
  const isPhone = useIsSmallScreen();
  const [headings, setHeadings] = useState<OutlineItem[]>(() => readHeadings(editor));
  const [activePos, setActivePos] = useState<number>(-1);
  // Positions folded in the editor's Folds plugin (shared switch between the
  // outline and the note text), plus local-only fallback folds for views that
  // do not mount Folds (such as the Markdown split preview) or headings the
  // editor cannot fold on its own.
  const [editorFolded, setEditorFolded] = useState<readonly number[] | null>(() => foldedPositions(editor.state));
  const [localFolded, setLocalFolded] = useState<ReadonlySet<number>>(() => new Set());
  const rootRef = useRef<HTMLElement>(null);
  const { copy, copied } = useCopyToClipboard();
  const linkMenu = useContextMenu();

  // Keep the list in sync with the document. When the panel is closed, only
  // whether any heading/callout exists matters (so typing in body paragraphs
  // does zero work and skips React renders); when it opens, refresh before paint.
  const openRef = useRef(open);
  openRef.current = open;

  useLayoutEffect(() => {
    if (!open || editor.isDestroyed) return;
    setHeadings((prev) => {
      const next = readHeadings(editor);
      return sig(prev) === sig(next) ? prev : next;
    });
    setEditorFolded((prev) => {
      const next = foldedPositions(editor.state);
      return sameNumbers(prev, next) ? prev : next;
    });
  }, [editor, open]);

  useEffect(() => {
    const refresh = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return;
      const touchedOutline = touchesTopBlock(transaction, hasOutlineTarget);
      if (!openRef.current) {
        if (!touchedOutline) return;
        setHeadings((prev) => {
          const exists = hasOutlineItem(editor);
          if (!exists) return prev.length === 0 ? prev : [];
          return prev.length > 0 ? prev : readHeadings(editor);
        });
        return;
      }
      if (!touchedOutline) {
        setHeadings((prev) => {
          if (prev.length === 0) return prev;
          let moved = false;
          const next = prev.map((h) => {
            const pos = transaction.mapping.map(h.pos);
            if (pos !== h.pos) moved = true;
            return pos === h.pos ? h : { ...h, pos };
          });
          return moved ? next : prev;
        });
        return;
      }
      setHeadings((prev) => {
        const next = readHeadings(editor);
        return sig(prev) === sig(next) ? prev : next;
      });
    };
    editor.on('update', refresh);
    return () => { editor.off('update', refresh); };
  }, [editor]);

  // Keep outline folds in step with the editor's Folds plugin, and remap any
  // local fallback folds when an edit above them shifts positions.
  useEffect(() => {
    const syncFolds = ({ transaction }: { transaction: Transaction }) => {
      if (openRef.current && !editor.isDestroyed) {
        const next = foldedPositions(editor.state);
        setEditorFolded((prev) => (sameNumbers(prev, next) ? prev : next));
      }
      if (!transaction.docChanged) return;
      setLocalFolded((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set<number>();
        for (const p of prev) {
          const r = transaction.mapping.mapResult(p, 1);
          if (!r.deleted) next.add(r.pos);
        }
        return next;
      });
    };
    editor.on('transaction', syncFolds);
    return () => { editor.off('transaction', syncFolds); };
  }, [editor]);

  const toggleFold = useCallback((pos: number) => {
    if (!editor.isDestroyed && toggleEditorFold(editor.view, pos)) {
      setLocalFolded((prev) => {
        if (!prev.has(pos)) return prev;
        const next = new Set(prev);
        next.delete(pos);
        return next;
      });
      return;
    }
    setLocalFolded((prev) => {
      const next = new Set(prev);
      if (!next.delete(pos)) next.add(pos);
      return next;
    });
  }, [editor]);

  // Scroll-spy: the active heading is the last one whose top has passed the
  // activation line (the top of this slot, which sits just under the sticky
  // chrome). Recomputed on any scroll - capture phase so it fires for the
  // editor's own scroll container, whichever ancestor that is.
  const recomputeActive = useCallback(() => {
    if (!open || editor.isDestroyed) return;
    const first = headings[0];
    if (!first) return;
    // On a phone the outline renders in a bottom PhoneSheet, so measure the
    // activation line from the editor's scroll viewport rather than the sheet.
    const scrollerTop = isPhone ? scrollParentOf(editor.view.dom)?.getBoundingClientRect().top : undefined;
    const lineY = (scrollerTop ?? rootRef.current?.getBoundingClientRect().top ?? 0) + 16;
    let active = first.pos;
    for (const h of headings) {
      const dom = elementAt(editor, h.pos);
      if (dom && dom.getBoundingClientRect().top <= lineY) active = h.pos;
    }
    setActivePos(active);
  }, [open, editor, headings, isPhone]);

  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(recomputeActive);
    };
    recomputeActive();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, recomputeActive]);

  const jumpTo = useCallback((pos: number) => {
    if (editor.isDestroyed) return;
    // A heading inside a folded section is drawn first (editorFolds.ts).
    openFoldsAt(editor.view, pos);
    const el = elementAt(editor, pos);
    if (el && reveal) reveal(el);
    else el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setActivePos(pos);
    if (isPhone) onOpenChange(false);
  }, [editor, reveal, isPhone, onOpenChange]);

  if (headings.length === 0) return null;

  if (!open) {
    // The pill this slot is built around. Its shape now lives in
    // EditorSlotPill, shared with find, the text switch and the
    // invisible-characters toggle that sit beside it.
    return (
      <EditorSlotPill label={t('outline.title')} keys={keyText('outline')} onClick={() => onOpenChange(true)}>
        <ListBullets />
      </EditorSlotPill>
    );
  }

  const folded: ReadonlySet<number> = editorFolded && editorFolded.length > 0
    ? (localFolded.size > 0 ? new Set([...editorFolded, ...localFolded]) : new Set(editorFolded))
    : localFolded;
  const outline = foldOutline(headings, folded);
  const currentPos = outline.shownAs(activePos);
  // Reserve the leading caret/icon column only when at least one visible row
  // actually has a fold arrow or callout icon, so flat heading lists stay flush.
  const hasLeading = outline.rows.some((r) => r.hasKids || !!r.item.callout);
  // Only a row a link can find gets the icon: not a heading or callout
  // inside a quote, a list or another callout, and not one with no text.
  // Outside the notes app (a Markdown folder file) the editor names no
  // note, so no row does.
  const linkNote = getWikiLinkCurrentNote(editor);
  const linkable = new Set(linkNote ? headingsFromDoc(editor.state.doc).map((h) => h.pos) : []);

  return (
    <EditorSlotPanel
      panelRef={rootRef}
      label={t('outline.ariaLabel')}
      icon={<ListBullets />}
      title={t('outline.title')}
      count={headings.length}
      closeLabel={t('outline.hide')}
      closeKeys={keyText('outline')}
      onClose={() => onOpenChange(false)}
    >
      <ul>
        {outline.rows.map(({ item: h, hasKids, depth }, rowIndex) => {
          const isActive = h.pos === currentPos;
          const isFolded = hasKids && folded.has(h.pos);
          const label = h.text || (h.callout ? t(`callout.types.${h.callout}`) : t('common:state.untitled'));
          const CalloutIcon = h.callout ? CALLOUT_BY_TYPE[h.callout].icon : null;
          const indent = (depth - 1) * 12 + (hasLeading ? 6 : 8);
          const canLink = linkNote !== null && linkable.has(h.pos);
          const isCopied = copied === String(h.pos);
          return (
            <li key={`${h.callout ?? h.level}:${rowIndex}`} className="group relative">
              <button
                type="button"
                onClick={() => jumpTo(h.pos)}
                aria-current={isActive || undefined}
                // Native title (not HoverLabel): the pn-tip would be clipped
                // by this list's overflow-y-auto, like the rail scroll tier.
                title={label}
                style={{ paddingInlineStart: `${indent}px` }}
                className={`${SLOT_PANEL_ROW} ${hasLeading ? 'gap-1.5' : 'gap-0'} max-sm:min-h-9 ${canLink ? 'pe-9 sm:pe-7' : 'pe-2'} ${
                  isActive
                    ? 'bg-accent/10 font-medium text-pn'
                    : !h.callout && depth >= 3
                      ? 'text-pn-muted'
                      : 'text-pn-soft'
                }`}
              >
                {hasLeading && (
                  <span className="flex w-5 sm:w-4 shrink-0 items-center justify-center">
                    {CalloutIcon && <CalloutIcon weight="bold" color={CALLOUT_BY_TYPE[h.callout!].color} />}
                  </span>
                )}
                <span className="max-sm:line-clamp-2 max-sm:break-words sm:truncate" dir="auto">{label}</span>
              </button>
              {canLink && (
                <button
                  type="button"
                  onClick={(e) => {
                    const noteLink = `[[${noteLinkTarget(linkNote.title)}#${noteLinkTarget(h.text)}]]`;
                    const code = isUuid(linkNote.id) ? headingCodeAt(editor.state.doc, linkNote.id, h.pos) : null;
                    if (!code) {
                      copy(noteLink, String(h.pos));
                      return;
                    }
                    // Two links to the same heading: the note-link for inside
                    // the notes, the shortcut for other apps.
                    // Spec: docs/internal/specs/note-shortcuts.md (4)
                    const r = e.currentTarget.getBoundingClientRect();
                    const rtl = document.documentElement.dir === 'rtl';
                    linkMenu.open(
                      { clientX: rtl ? r.left : r.right, clientY: r.bottom + 4, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() },
                      [
                        { label: t('shell:shortcut.copyNoteLink'), icon: <BracketsSquare aria-hidden="true" />, onSelect: () => copy(noteLink, String(h.pos)) },
                        { label: t(h.callout ? 'outline.copyCalloutShortcut' : 'outline.copyHeadingShortcut'), icon: <LinkSimple aria-hidden="true" />, onSelect: () => copy(shortcutUrl(linkNote.id, code), String(h.pos)) },
                      ],
                      e.detail === 0,
                      undefined,
                      true,
                    );
                  }}
                  aria-label={isCopied ? t('auth:createPhrase.copied') : t(h.callout ? 'outline.copyCalloutLink' : 'outline.copyHeadingLink')}
                  className={`absolute inset-y-0 end-1 flex w-8 sm:w-6 items-center justify-center rounded transition outline-none focus-visible:opacity-100 [@media(hover:none)]:opacity-100 ${
                    isCopied
                      ? 'opacity-100 text-accent'
                      : `text-pn-muted [@media(hover:hover)]:hover:text-accent ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`
                  }`}
                >
                  {/* No tip: the list clips any tip that leaves its visible
                      part, and the menu this icon opens names both links. */}
                  {isCopied
                    ? <Check weight="bold" aria-hidden="true" />
                    : <LinkSimple aria-hidden="true" />}
                </button>
              )}
              {/* The fold arrow sits over the row's icon slot, which a heading
                  leaves empty. A sibling of the row, because a button may not
                  hold another button; the folder tree's caret and labels. */}
              {hasKids && (
                <button
                  type="button"
                  onClick={() => toggleFold(h.pos)}
                  aria-expanded={!isFolded}
                  aria-label={isFolded ? t('shell:folders.expand') : t('shell:folders.collapse')}
                  title={isFolded ? t('shell:folders.expand') : t('shell:folders.collapse')}
                  style={{ insetInlineStart: `${indent}px` }}
                  className="absolute inset-y-0 flex w-6 sm:w-4 items-center justify-center text-pn-muted [@media(hover:hover)]:hover:text-accent transition outline-none"
                >
                  <CaretDown
                    weight="bold"
                    aria-hidden="true"
                    className={`transition-transform ${isFolded ? '-rotate-90 rtl:rotate-90' : ''}`}
                  />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <ContextMenu state={linkMenu.state} onClose={linkMenu.close} />
    </EditorSlotPanel>
  );
}
