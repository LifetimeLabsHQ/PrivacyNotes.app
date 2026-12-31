import { Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp as ArrowUpIcon,
  ArrowDown as ArrowDownIcon,
  ArrowLeft as ArrowLeftIcon,
  ArrowRight as ArrowRightIcon,
  FileCsv as FileCsvIcon,
  FileXls as FileXlsIcon,
  PaintBucket as PaintBucketIcon,
  Table as SheetIcon,
  Trash as TrashIcon,
} from './icons';
import { type Editor as TipTapEditor } from '@tiptap/react';
import { HoverLabel } from './HoverLabel';
import { clearTableWidths, clipToAncestors, tableWidths } from './tableColumnResize';
import { ProGlyph, useProGate } from './ui';
import { caretCell } from './tableFormulaInsert';
import { caretCellFill } from './editorTables';
import { toolbarChain, useToolbarPopover } from './editorToolbarParts';
import { CellFillPanel } from './editorToolbarPopovers';
import { shouldFocusEditorOnAction, suppressSoftKeyboard } from './softKeyboard';
import { visibleBottom } from './usePopoverPosition';
import { lazyPart } from './chunkLoad';

const TableSheetModalLazy = lazyPart(() => import('./spreadsheet/TableSheetModal').then((m) => m.TableSheetModal));

// ------------------------------------------------------------------
// Table Controls (floating toolbar below the active table, pinned to
// the bottom of the visible editor when a tall table's bottom is off-screen)
// ------------------------------------------------------------------

/** Document position of the table the caret sits in, or -1 when it is outside one. */
function activeTablePos(editor: TipTapEditor): number {
  const { $anchor } = editor.state.selection;
  for (let depth = $anchor.depth; depth > 0; depth--) {
    if ($anchor.node(depth).type.name === 'table') return $anchor.before(depth);
  }
  return -1;
}

/** Index of the table the caret sits in, else 0 when the doc holds any table, else -1. */
export function activeOrFirstTableIndex(editor: TipTapEditor): number {
  const pos = activeTablePos(editor);
  if (pos >= 0) return tableIndexAtPos(editor, pos);
  let has = false;
  editor.state.doc.descendants((node) => {
    if (has) return false;
    if (node.type.name === 'table') {
      has = true;
      return false;
    }
    return !node.inlineContent;
  });
  return has ? 0 : -1;
}
/** 0-based index of the table at `targetPos` in the document, or -1 if absent. */
function tableIndexAtPos(editor: TipTapEditor, targetPos: number): number {
  let idx = 0;
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.type.name === 'table') {
      if (pos === targetPos) {
        found = idx;
        return false;
      }
      idx++;
      return false;
    }
    return !node.inlineContent;
  });
  return found;
}

/** Document position of the cell the caret sits in, or -1 when it is outside one. */
function activeCellPos(editor: TipTapEditor): number {
  const { $anchor } = editor.state.selection;
  for (let depth = $anchor.depth; depth > 0; depth--) {
    const name = $anchor.node(depth).type.name;
    if (name === 'tableCell' || name === 'tableHeader') return $anchor.before(depth);
  }
  return -1;
}

export interface RectBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface TableBarPlacement {
  position: 'absolute' | 'fixed';
  top: number;
  left: number;
  /** True while floating over the table rather than glued flush to its bottom border. */
  pinned: boolean;
}

const PIN_MARGIN = 10;
const MIN_TABLE_VISIBLE = 40;
const CELL_CLEARANCE = 8;

/**
 * Docked (`absolute`) under the table when its bottom fits above the pin line;
 * pinned (`fixed`) at the bottom of the editor while scrolling a tall table,
 * which avoids compositor scroll jitter; riding out (`absolute`, pinned) once
 * only the top row remains, so it slides off with the table.
 */
export function computeTableBarPlacement(args: {
  tableRect: RectBox & { height: number };
  wrapperRect: { top: number; left: number; width: number };
  viewBox: RectBox;
  barSize: { width: number; height: number };
  rtl?: boolean;
}): TableBarPlacement {
  const { tableRect, wrapperRect, viewBox, barSize, rtl = false } = args;
  const naturalY = tableRect.bottom;
  const pinnedY = viewBox.bottom - barSize.height - PIN_MARGIN;
  const minY = tableRect.top + Math.min(MIN_TABLE_VISIBLE, tableRect.height);

  const absRawLeft = rtl
    ? tableRect.right - wrapperRect.left - barSize.width
    : tableRect.left - wrapperRect.left;
  const absMaxLeft = Math.max(0, wrapperRect.width - barSize.width);
  const absLeft = Math.max(0, Math.min(absRawLeft, absMaxLeft));

  if (naturalY <= pinnedY + 0.5 || pinnedY < viewBox.top + 4) {
    return {
      position: 'absolute',
      top: naturalY - wrapperRect.top,
      left: absLeft,
      pinned: false,
    };
  }

  if (minY <= pinnedY) {
    const fixedRawLeft = rtl ? tableRect.right - barSize.width : tableRect.left;
    const minLeft = Math.max(0, viewBox.left);
    const maxLeft = Math.max(minLeft, viewBox.right - barSize.width);
    return {
      position: 'fixed',
      top: pinnedY,
      left: Math.max(minLeft, Math.min(fixedRawLeft, maxLeft)),
      pinned: true,
    };
  }

  return {
    position: 'absolute',
    top: Math.min(naturalY, minY) - wrapperRect.top,
    left: absLeft,
    pinned: true,
  };
}

/**
 * Find the unobstructed visible viewport rect around the editor wrapper
 * (clipping ancestors, visualViewport for soft keyboards, and sticky top/bottom
 * bars like the format bar, tag row, and pinned note footer), plus the nearest
 * vertical scroll container.
 */
export function editorViewportInfo(
  wrapper: HTMLElement,
  toolbar: HTMLElement,
  targetRect: { left: number; right: number },
): { box: RectBox; scrollEl: HTMLElement | null } {
  const vv = window.visualViewport;
  let { left, top, right, bottom, scrollEl } = clipToAncestors(wrapper, {
    left: vv ? vv.offsetLeft : 0,
    top: vv ? vv.offsetTop : 0,
    right: Math.min(window.innerWidth, vv ? vv.offsetLeft + vv.width : window.innerWidth),
    bottom: visibleBottom(),
  });
  const stickyScope = scrollEl ?? document.documentElement;

  // Sticky top bars inside Editor itself (format bar, find/replace, notice row).
  for (let child = wrapper.firstElementChild; child; child = child.nextElementSibling) {
    if (child === toolbar) continue;
    const cs = getComputedStyle(child);
    if (cs.position !== 'sticky' || cs.pointerEvents === 'none' || cs.top === 'auto') continue;
    const r = child.getBoundingClientRect();
    if (r.height > 0 && r.right > targetRect.left && r.left < targetRect.right && r.bottom < bottom) {
      top = Math.max(top, r.bottom);
    }
  }

  // Sticky siblings walking up from wrapper to the scroll container (tag row above, pinned footer below).
  for (let child: HTMLElement = wrapper, parent = wrapper.parentElement; parent; child = parent, parent = parent.parentElement) {
    for (let sib = child.previousElementSibling; sib; sib = sib.previousElementSibling) {
      const cs = getComputedStyle(sib);
      if (cs.position !== 'sticky' || cs.pointerEvents === 'none' || cs.top === 'auto') continue;
      const r = sib.getBoundingClientRect();
      if (r.height > 0 && r.right > targetRect.left && r.left < targetRect.right && r.bottom < bottom) {
        top = Math.max(top, r.bottom);
      }
    }
    for (let sib = child.nextElementSibling; sib; sib = sib.nextElementSibling) {
      const cs = getComputedStyle(sib);
      if (cs.position !== 'sticky' || cs.pointerEvents === 'none' || cs.bottom === 'auto') continue;
      const r = sib.getBoundingClientRect();
      if (r.height > 0 && r.right > targetRect.left && r.left < targetRect.right && r.top > top) {
        bottom = Math.min(bottom, r.top);
      }
    }
    if (parent === stickyScope) break;
  }

  return { box: { left, top, right, bottom }, scrollEl };
}

export function TableControls({
  editor,
  noteTitle,
  isPro,
  formulasUnlocked,
  onUpgrade,
  sheetTableIndex,
  onSheetTableIndexChange,
}: {
  editor: TipTapEditor;
  noteTitle?: string;
  isPro?: boolean;
  formulasUnlocked: boolean;
  onUpgrade?: () => void;
  sheetTableIndex?: number | null;
  onSheetTableIndexChange?: (index: number | null) => void;
}) {
  const showPro = !(isPro ?? formulasUnlocked);
  const { t } = useTranslation('editor');
  const toolbarRef = useRef<HTMLDivElement>(null);
  const equalRef = useRef<HTMLSpanElement>(null);
  const [localSheetIndex, setLocalSheetIndex] = useState<number | null>(null);
  const openSheetIndex = sheetTableIndex !== undefined ? sheetTableIndex : localSheetIndex;
  const setSheetIndex = onSheetTableIndexChange ?? setLocalSheetIndex;
  const proGate = useProGate(formulasUnlocked, onUpgrade);
  // The cell color panel. It closes with the bar, so a caret that
  // leaves the table by keyboard does not leave it floating.
  const fill = useToolbarPopover('wrap', { preferAbove: toolbarRef.current?.dataset.pinned === 'true' });
  const fillOpenRef = useRef(fill.open);
  fillOpenRef.current = fill.open;
  const scheduleRef = useRef<() => void>(() => {});
  const setFillOpen = (open: boolean) => {
    fillOpenRef.current = open;
    fill.setOpen(open);
    scheduleRef.current();
  };
  const closeFill = useRef<(open: boolean) => void>((open) => fill.setOpen(open));
  closeFill.current = (open) => {
    fillOpenRef.current = open;
    fill.setOpen(open);
  };

  /**
   * Types `=` into the cell and lets the suggestion plugin take over, so the
   * toolbar and the keyboard open the same menu. The cell is replaced, not
   * appended to: a formula has to be the whole cell, and the menu only opens
   * at the cell's start.
   */
  const insertFormula = proGate(() => {
    const here = caretCell(editor.state);
    if (!here) return;
    const { $anchor } = editor.state.selection;
    const start = $anchor.start();
    const end = $anchor.end();
    editor.chain().focus().insertContentAt({ from: start, to: end }, '=').run();
  });

  const exportActiveTable = async (format: 'xlsx' | 'csv') => {
    const pos = activeTablePos(editor);
    if (pos < 0) return;
    const tableNode = editor.state.doc.nodeAt(pos);
    if (!tableNode) return;
    const [{ readTableToSheet, sheetToFills, sheetToGrid }, ex] = await Promise.all([
      import('./spreadsheet/tableSheetModel'),
      import('./export'),
    ]);
    const model = readTableToSheet(tableNode);
    const grid = sheetToGrid(model);
    if (format === 'csv') {
      await ex.exportTableCsv(grid, noteTitle);
    } else {
      await ex.exportTableXlsx(
        [{ name: noteTitle || t('shell:fileTypes.spreadsheet'), rows: grid, hasHeader: model.hasHeader, fills: sheetToFills(model) }],
        noteTitle,
      );
    }
  };

  /**
   * Visibility and position come from the editor, never a React render, which a
   * transaction does not trigger (TipTap 3 leaves `shouldRerenderOnTransaction`
   * off). `transaction` covers caret moves and edits; the observer covers
   * geometry shifts with none (a resize, an image above the table loading).
   */
  useEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    let frame = 0;
    let inTable = false;
    let pendingNudge = false;

    const hide = () => {
      inTable = false;
      pendingNudge = false;
      toolbar.style.display = 'none';
      toolbar.style.minWidth = '';
      toolbar.style.maxWidth = '';
      delete toolbar.dataset.pinned;
      closeFill.current(false);
    };

    const place = (nudgeActiveCell = false) => {
      frame = 0;
      if (editor.isDestroyed || !(editor.view as { docView?: unknown }).docView) return hide();
      // Keep the floating bar hidden until the user focuses the table or interacts with the bar.
      const engaged = editor.isFocused || fillOpenRef.current || toolbar.contains(document.activeElement);
      if (!engaged) return hide();

      const tablePos = activeTablePos(editor);
      if (tablePos < 0) return hide();

      let tableDOM: Node | null | undefined;
      try { tableDOM = editor.view.nodeDOM(tablePos); } catch { return hide(); }
      if (!(tableDOM instanceof HTMLElement)) return hide();

      // The bar is measured against its parent, not `offsetParent` (null while
      // hidden): keep it a direct child of the Editor root, which is `relative`.
      const wrapper = toolbar.parentElement;
      if (!wrapper) return hide();
      const wrapperRect = wrapper.getBoundingClientRect();
      const tableRect = tableDOM.getBoundingClientRect();
      const viewInfo = editorViewportInfo(wrapper, toolbar, tableRect);
      const availWidth = Math.floor(Math.min(wrapperRect.width, viewInfo.box.right - viewInfo.box.left - 16));

      // "Make columns equal" shows only on a table that has widths to reset.
      const table = editor.state.doc.nodeAt(tablePos);
      if (equalRef.current) equalRef.current.style.display = table && tableWidths(table) ? 'contents' : 'none';

      toolbar.style.display = '';
      const spanWidth = Math.floor(Math.min(tableRect.width, availWidth > 0 ? availWidth : tableRect.width));
      toolbar.style.minWidth = spanWidth > 0 ? `${spanWidth}px` : '';
      toolbar.style.maxWidth = availWidth > 0 ? `${availWidth}px` : '';
      const scroll = toolbar.scrollWidth > toolbar.clientWidth;
      toolbar.toggleAttribute('data-scroll', scroll);
      const barSize = { width: toolbar.offsetWidth, height: toolbar.offsetHeight };
      const rtl = getComputedStyle(tableDOM).direction === 'rtl';

      const placement = computeTableBarPlacement({
        tableRect,
        wrapperRect,
        viewBox: viewInfo.box,
        barSize,
        rtl,
      });

      inTable = true;
      toolbar.style.position = placement.position;
      toolbar.style.top = `${placement.top}px`;
      toolbar.style.left = `${placement.left}px`;
      if (scroll) {
        // A scrolling bar clips normal hover labels. Center them over the visible strip.
        const x = placement.left + (placement.position === 'fixed' ? 0 : wrapperRect.left);
        toolbar.style.setProperty('--pn-table-tip-x', `${x + barSize.width / 2}px`);
      }
      if (placement.pinned) toolbar.dataset.pinned = 'true';
      else delete toolbar.dataset.pinned;

      // When the bar is pinned at the bottom of a tall table and the user
      // moves the caret or edits in the lowest visible row, nudge the scroll
      // container just enough so the active cell sits cleanly above the bar.
      if (
        nudgeActiveCell &&
        placement.position === 'fixed' &&
        viewInfo.scrollEl &&
        editor.isFocused &&
        editor.state.selection.empty
      ) {
        try {
          const caret = editor.view.coordsAtPos(editor.state.selection.head);
          const cellPos = activeCellPos(editor);
          const cellDOM = cellPos >= 0 ? editor.view.nodeDOM(cellPos) : null;
          const cellRect = cellDOM instanceof HTMLElement ? cellDOM.getBoundingClientRect() : null;
          const activeBottom = cellRect ? Math.min(cellRect.bottom, caret.bottom + 14) : caret.bottom + 8;
          const clearanceY = placement.top - CELL_CLEARANCE;
          if (
            activeBottom > clearanceY &&
            caret.top < viewInfo.box.bottom + 24 &&
            caret.bottom <= viewInfo.box.bottom + 40
          ) {
            const delta = Math.ceil(activeBottom - clearanceY);
            const { scrollEl } = viewInfo;
            if (
              delta > 0 &&
              caret.top - delta >= viewInfo.box.top + 8 &&
              scrollEl.scrollTop + scrollEl.clientHeight < scrollEl.scrollHeight
            ) {
              scrollEl.scrollTop += delta;
              place(false);
            }
          }
        } catch {
          // Caret position unavailable mid-transition; skip nudge.
        }
      }
    };

    const runScheduled = () => {
      const nudge = pendingNudge;
      pendingNudge = false;
      place(nudge);
    };

    // One measurement per frame, however many transactions land in it.
    const schedule = () => { if (!frame) frame = requestAnimationFrame(runScheduled); };
    scheduleRef.current = schedule;

    const onTransaction = ({ transaction }: { transaction: { selectionSet: boolean; docChanged: boolean } }) => {
      if (transaction.selectionSet || transaction.docChanged) pendingNudge = true;
      schedule();
    };

    const onScroll = (e: Event) => {
      if (!inTable || e.target === toolbar) return;
      place(false);
    };

    place(false);
    editor.on('transaction', onTransaction);
    editor.on('focus', schedule);
    editor.on('blur', schedule);
    toolbar.addEventListener('focusout', schedule);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    // The view can be unmounted here for a moment (React's development
    // double effects, or an editor born inside a boundary that suspends):
    // TipTap's `view` then throws on `dom`, so watch it once it mounts.
    const observer = new ResizeObserver(schedule);
    const observe = () => {
      if (editor.isDestroyed || !(editor.view as { docView?: unknown }).docView) return;
      observer.observe(editor.view.dom);
      if (toolbar.parentElement) observer.observe(toolbar.parentElement);
      schedule();
    };
    observe();
    editor.on('mount', observe);
    return () => {
      scheduleRef.current = () => {};
      editor.off('transaction', onTransaction);
      editor.off('focus', schedule);
      editor.off('blur', schedule);
      editor.off('mount', observe);
      toolbar.removeEventListener('focusout', schedule);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', schedule);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [editor]);

  // Keep the caret in its cell on press. Only a click can commit an edit,
  // since the press may start a swipe across the toolbar.
  const tableAction = (act: () => void) => ({
    onPointerDown(e: React.PointerEvent) {
      e.preventDefault();
      e.stopPropagation();
      if (e.pointerType !== 'mouse') suppressSoftKeyboard(editor.view?.dom);
    },
    onClick(e: React.MouseEvent) {
      e.stopPropagation();
      act();
    },
  });

  return (
    <>
    <div
      ref={toolbarRef}
      className="pn-table-toolbar pn-table-toolbar-split"
      contentEditable={false}
      suppressContentEditableWarning
      style={{ position: 'absolute', zIndex: 9, display: 'none' }}
    >
      <div className="pn-table-toolbar-pill">
      {/* Open table in dockable spreadsheet view */}
      <HoverLabel label={t('table.openSheet')} position="below">
        <button
          type="button"
          aria-label={t('table.openSheet')}
          className="pn-table-toolbar-btn pn-table-toolbar-sheet"
          {...tableAction(() => {
            const pos = activeTablePos(editor);
            const idx = pos >= 0 ? tableIndexAtPos(editor, pos) : -1;
            if (idx >= 0) setSheetIndex(idx);
          })}
        >
          <SheetIcon aria-hidden="true" />
          <span>{t('table.sheetButton')}</span>
        </button>
      </HoverLabel>
      <div className="pn-table-toolbar-divider" />
      {/* + Row above */}
      <HoverLabel label={t('table.addRowAbove')} position="below">
        <button type="button" aria-label={t('table.addRowAbove')} className="pn-table-toolbar-btn" {...tableAction(() => toolbarChain(editor).addRowBefore().run())}>
          <ArrowUpIcon aria-hidden="true" />
        </button>
      </HoverLabel>
      {/* + Row below */}
      <HoverLabel label={t('table.addRowBelow')} position="below">
        <button type="button" aria-label={t('table.addRowBelow')} className="pn-table-toolbar-btn" {...tableAction(() => toolbarChain(editor).addRowAfter().run())}>
          <ArrowDownIcon aria-hidden="true" />
        </button>
      </HoverLabel>
      <div className="pn-table-toolbar-divider" />
      {/* + Col left */}
      <HoverLabel label={t('table.addColumnLeft')} position="below">
        <button type="button" aria-label={t('table.addColumnLeft')} className="pn-table-toolbar-btn" {...tableAction(() => toolbarChain(editor).addColumnBefore().run())}>
          <ArrowLeftIcon aria-hidden="true" />
        </button>
      </HoverLabel>
      {/* + Col right */}
      <HoverLabel label={t('table.addColumnRight')} position="below">
        <button type="button" aria-label={t('table.addColumnRight')} className="pn-table-toolbar-btn" {...tableAction(() => toolbarChain(editor).addColumnAfter().run())}>
          <ArrowRightIcon aria-hidden="true" />
        </button>
      </HoverLabel>
      <div className="pn-table-toolbar-divider" />
      {/* Insert formula. Pro, and it stays clickable for a free account:
          clicking opens the upgrade window rather than doing nothing. The
          arithmetic itself is free, so a free account can still type
          `=SUM(B2:B4)` by hand and see the total. */}
      <HoverLabel label={t('table.insertFormula')} pro={showPro} position="below">
        <button
          type="button"
          aria-label={t('table.insertFormula')}
          className="pn-table-toolbar-btn"
          {...tableAction(insertFormula)}
        >
          <ProGlyph pro={showPro}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 5H7l6 7-6 7h11"/></svg>
          </ProGlyph>
        </button>
      </HoverLabel>
      <div className="pn-table-toolbar-divider" />
      {/* Cell color: the highlight palette, for the selected cells or the
          caret's cell. The header row is cells too, so it takes any color. */}
      <div ref={fill.wrapRef} className="flex">
        <HoverLabel label={t('table.cellColor')} position="below">
          <button
            type="button"
            aria-label={t('table.cellColor')}
            aria-expanded={fill.open}
            className="pn-table-toolbar-btn"
            {...tableAction(() => setFillOpen(!fill.open))}
          >
            <PaintBucketIcon aria-hidden="true" />
          </button>
        </HoverLabel>
      </div>
      {fill.open && (
        <CellFillPanel popoverRef={fill.popoverRef} pos={fill.pos} onClose={() => setFillOpen(false)} editor={editor} current={caretCellFill(editor)} />
      )}
      {/* Header row on/off. New tables carry one, and it is what lets a table
          be written as a pipe table rather than as raw HTML, so turning it off
          is a choice worth being able to reverse. */}
      <HoverLabel label={t('table.toggleHeaderRow')} position="below">
        <button type="button" aria-label={t('table.toggleHeaderRow')} className="pn-table-toolbar-btn" {...tableAction(() => toolbarChain(editor).toggleHeaderRow().run())}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16v4H4z" fill="currentColor" stroke="none"/><rect x="3" y="4" width="18" height="16" rx="1"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="12" y1="9" x2="12" y2="20"/></svg>
        </button>
      </HoverLabel>
      {/* Column widths back to equal shares; hidden while they already are. */}
      <span ref={equalRef} style={{ display: 'none' }}>
        <HoverLabel label={t('table.equalColumnWidths')} position="below">
          <button type="button" aria-label={t('table.equalColumnWidths')} className="pn-table-toolbar-btn" {...tableAction(() => { const pos = activeTablePos(editor); if (pos >= 0) clearTableWidths(editor.view, pos); if (shouldFocusEditorOnAction(editor.view?.dom)) editor.commands.focus(); })}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="1"/><line x1="9" y1="4" x2="9" y2="20"/><line x1="15" y1="4" x2="15" y2="20"/></svg>
          </button>
        </HoverLabel>
      </span>
      <div className="pn-table-toolbar-divider" />
      {/* Delete row */}
      <HoverLabel label={t('table.deleteRow')} position="below">
        <button type="button" aria-label={t('table.deleteRow')} className="pn-table-toolbar-btn pn-table-toolbar-danger" {...tableAction(() => toolbarChain(editor).deleteRow().run())}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="8" width="18" height="8" rx="1"/><line x1="9" y1="11" x2="9" y2="13"/><line x1="15" y1="11" x2="15" y2="13"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/></svg>
        </button>
      </HoverLabel>
      {/* Delete column */}
      <HoverLabel label={t('table.deleteColumn')} position="below">
        <button type="button" aria-label={t('table.deleteColumn')} className="pn-table-toolbar-btn pn-table-toolbar-danger" {...tableAction(() => toolbarChain(editor).deleteColumn().run())}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="3" width="8" height="18" rx="1"/><line x1="11" y1="9" x2="11" y2="15"/><line x1="13" y1="9" x2="13" y2="15"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/></svg>
        </button>
      </HoverLabel>
      <div className="pn-table-toolbar-divider" />
      {/* Delete table */}
      <HoverLabel label={t('table.deleteTable')} position="below">
        <button type="button" aria-label={t('table.deleteTable')} className="pn-table-toolbar-btn pn-table-toolbar-danger" {...tableAction(() => toolbarChain(editor).deleteTable().run())}>
          <TrashIcon aria-hidden="true" />
        </button>
      </HoverLabel>
      </div>
      {/* Export this table directly, spaced apart from destructive table controls. */}
      <div className="pn-table-toolbar-pill">
        <HoverLabel label={t('shell:fileTypes.spreadsheet')} position="below">
          <button
            type="button"
            aria-label={`${t('shell:fileTypes.spreadsheet')} (.xlsx)`}
            className="pn-table-toolbar-btn pn-table-toolbar-export"
            {...tableAction(() => void exportActiveTable('xlsx'))}
          >
            <FileXlsIcon aria-hidden="true" />
            <span>.xlsx</span>
          </button>
        </HoverLabel>
        <HoverLabel label={t('notes:share.formatCsv')} position="below">
          <button
            type="button"
            aria-label={`${t('notes:share.formatCsv')} (.csv)`}
            className="pn-table-toolbar-btn pn-table-toolbar-export"
            {...tableAction(() => void exportActiveTable('csv'))}
          >
            <FileCsvIcon aria-hidden="true" />
            <span>.csv</span>
          </button>
        </HoverLabel>
      </div>
    </div>
    {openSheetIndex !== null && (
      <Suspense fallback={null}>
        <TableSheetModalLazy
          editor={editor}
          tableIndex={openSheetIndex}
          noteTitle={noteTitle}
          isPro={isPro}
          formulasUnlocked={formulasUnlocked}
          onUpgrade={onUpgrade}
          onClose={() => setSheetIndex(null)}
        />
      </Suspense>
    )}
    </>
  );
}
