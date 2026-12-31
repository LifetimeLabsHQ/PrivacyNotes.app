/**
 * Full-screen spreadsheet view over any Markdown table in the TipTap editor.
 * Lazy-loaded via lazyPart from TableControls so it adds zero bytes to boot.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Editor as TipTapEditor } from '@tiptap/react';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUUpLeft,
  ArrowUUpRight,
  ArrowUp,
  FileCsv,
  FileXls,
  Function as FunctionIcon,
  PaintBucket,
  Plus,
  SortAscending,
  SortDescending,
  Table as TableIcon,
} from '../icons';
import { Banner, Button, IconButton, Popover, ProGlyph, useProGate } from '../ui';
import { DockableWindow } from '../ui/DockableWindow';
import { ColorSwatch } from '../ColorSwatch';
import { cellFillColor, HIGHLIGHT_COLORS } from '../editorColors';
import { activeLocale } from '../i18n';
import { columnLetters, evaluateTable } from '../tableFormula';
import { FORMULA_MENU, formulaInsertion } from '../tableFormulaInsert';
import {
  buildTableFromSheet,
  cellAddressLabel,
  deleteSheetCol,
  deleteSheetRow,
  displayCellValue,
  insertSheetCol,
  insertSheetRow,
  pasteTsvIntoSheet,
  readTableToSheet,
  setSheetCellFill,
  setSheetCellText,
  SHEET_MAX_COLS,
  SHEET_MAX_ROWS,
  sheetSizeWarning,
  sheetToFills,
  sheetToGrid,
  sortSheetByCol,
  type SheetModel,
} from './tableSheetModel';
import './tableSheet.css';

const UNDO_LIMIT = 50;
const COMMIT_DEBOUNCE_MS = 250;

/** Locate the nth top-level/nested table node in the ProseMirror document. */
function findTableByIndex(doc: ProseMirrorNode, index: number): { node: ProseMirrorNode; pos: number } | null {
  let seen = 0;
  let found: { node: ProseMirrorNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === 'table') {
      if (seen === index) {
        found = { node, pos };
        return false;
      }
      seen++;
      return false;
    }
    return !node.inlineContent;
  });
  return found;
}

export interface TableSheetModalProps {
  editor: TipTapEditor;
  tableIndex: number;
  noteTitle?: string;
  isPro?: boolean;
  formulasUnlocked: boolean;
  onUpgrade?: () => void;
  onClose: () => void;
}

export function TableSheetModal({
  editor,
  tableIndex,
  noteTitle,
  isPro,
  formulasUnlocked,
  onUpgrade,
  onClose,
}: TableSheetModalProps) {
  const { t } = useTranslation('editor');
  const showPro = !(isPro ?? formulasUnlocked);
  const proGate = useProGate(formulasUnlocked, onUpgrade);
  const locale = activeLocale();

  const initialSheet = useMemo<SheetModel>(() => {
    const found = findTableByIndex(editor.state.doc, tableIndex);
    return found ? readTableToSheet(found.node) : { rows: [[{ text: '', fill: null }]], hasHeader: true };
  }, [editor, tableIndex]);

  const [sheet, setSheet] = useState<SheetModel>(initialSheet);
  const [undoStack, setUndoStack] = useState<SheetModel[]>([]);
  const [redoStack, setRedoStack] = useState<SheetModel[]>([]);
  const [sel, setSel] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [fillOpen, setFillOpen] = useState(false);
  const [formulaOpen, setFormulaOpen] = useState(false);

  const fillBtnRef = useRef<HTMLDivElement>(null);
  const formulaBtnRef = useRef<HTMLDivElement>(null);
  const cellInputRef = useRef<HTMLInputElement>(null);
  const formulaInputRef = useRef<HTMLInputElement>(null);
  const formulaBeforeRef = useRef<SheetModel | null>(null);
  const gridWrapRef = useRef<HTMLDivElement>(null);
  const latestSheetRef = useRef(sheet);
  latestSheetRef.current = sheet;
  const pendingCommit = useRef<{ model: SheetModel; deadline: AbortSignal } | null>(null);

  const commitToEditor = useCallback((model: SheetModel) => {
    if (pendingCommit.current) pendingCommit.current.deadline.onabort = null;
    if (editor.isDestroyed || !editor.isEditable) return;
    const found = findTableByIndex(editor.state.doc, tableIndex);
    if (!found) return;
    const nextTable = buildTableFromSheet(editor.state.schema, model, found.node);
    const tr = editor.state.tr.replaceWith(found.pos, found.pos + found.node.nodeSize, nextTable);
    pendingCommit.current = null;
    editor.view.dispatch(tr);
  }, [editor, tableIndex]);

  const flushCommit = useCallback(() => {
    if (pendingCommit.current) commitToEditor(pendingCommit.current.model);
  }, [commitToEditor]);

  const scheduleCommit = useCallback((model: SheetModel) => {
    if (pendingCommit.current) pendingCommit.current.deadline.onabort = null;
    const deadline = AbortSignal.timeout(COMMIT_DEBOUNCE_MS);
    pendingCommit.current = { model, deadline };
    deadline.onabort = flushCommit;
    setSheet(model);
  }, [flushCommit]);

  const attachFormulaInput = useCallback((input: HTMLInputElement | null) => {
    formulaInputRef.current = input;
    if (!input) flushCommit();
  }, [flushCommit]);

  const applySheet = useCallback((next: SheetModel) => {
    if (next === latestSheetRef.current) return;
    setUndoStack((prev) => [...prev.slice(-(UNDO_LIMIT - 1)), latestSheetRef.current]);
    setRedoStack([]);
    setSheet(next);
    commitToEditor(next);
  }, [commitToEditor]);

  const undo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1]!;
      setRedoStack((r) => [...r.slice(-(UNDO_LIMIT - 1)), latestSheetRef.current]);
      setSheet(target);
      commitToEditor(target);
      setEditing(false);
      return prev.slice(0, -1);
    });
  }, [commitToEditor]);

  const redo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1]!;
      setUndoStack((u) => [...u.slice(-(UNDO_LIMIT - 1)), latestSheetRef.current]);
      setSheet(target);
      commitToEditor(target);
      setEditing(false);
      return prev.slice(0, -1);
    });
  }, [commitToEditor]);

  const rowCount = sheet.rows.length;
  const colCount = sheet.rows[0]?.length ?? 1;
  const safeR = Math.max(0, Math.min(rowCount - 1, sel.r));
  const safeC = Math.max(0, Math.min(colCount - 1, sel.c));
  const activeCell = sheet.rows[safeR]?.[safeC] ?? { text: '', fill: null };

  const grid = useMemo(() => sheetToGrid(sheet), [sheet]);
  const evaluated = useMemo(() => evaluateTable(grid), [grid]);
  const warning = useMemo(() => sheetSizeWarning(sheet), [sheet]);

  const commitCellEdit = useCallback((value: string) => {
    setEditing(false);
    const next = setSheetCellText(latestSheetRef.current, safeR, safeC, value);
    if (next !== latestSheetRef.current) applySheet(next);
  }, [applySheet, safeR, safeC]);

  const startEditing = useCallback((seed?: string) => {
    flushSync(() => {
      setDraft(seed ?? latestSheetRef.current.rows[safeR]?.[safeC]?.text ?? '');
      setEditing(true);
    });
    cellInputRef.current?.focus();
    if (seed !== undefined) cellInputRef.current?.setSelectionRange(seed.length, seed.length);
  }, [safeR, safeC]);

  const moveSelection = useCallback((nextR: number, nextC: number, autoGrow = false) => {
    let model = latestSheetRef.current;
    let r = nextR;
    let c = nextC;
    if (autoGrow && r >= model.rows.length && model.rows.length < SHEET_MAX_ROWS) {
      model = insertSheetRow(model, model.rows.length, true);
      applySheet(model);
    }
    if (autoGrow && c >= (model.rows[0]?.length ?? 1) && (model.rows[0]?.length ?? 1) < SHEET_MAX_COLS) {
      model = insertSheetCol(model, model.rows[0]?.length ?? 1);
      applySheet(model);
    }
    r = Math.max(0, Math.min(model.rows.length - 1, r));
    c = Math.max(0, Math.min((model.rows[0]?.length ?? 1) - 1, c));
    setSel({ r, c });
  }, [applySheet]);

  const handleClose = useCallback(() => {
    if (editing) {
      const next = setSheetCellText(latestSheetRef.current, safeR, safeC, draft);
      if (next !== latestSheetRef.current) commitToEditor(next);
    }
    flushCommit();
    onClose();
  }, [commitToEditor, draft, editing, flushCommit, onClose, safeC, safeR]);

  const handleGridKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (editing) return;
    if (e.key === 'ArrowUp') { e.preventDefault(); moveSelection(safeR - 1, safeC); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveSelection(safeR + 1, safeC); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveSelection(safeR, safeC - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); moveSelection(safeR, safeC + 1); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      moveSelection(safeR, e.shiftKey ? safeC - 1 : safeC + 1, !e.shiftKey);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      startEditing();
    } else if (e.key === 'F2') {
      e.preventDefault();
      startEditing();
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      applySheet(setSheetCellText(latestSheetRef.current, safeR, safeC, ''));
    } else if (!mod && !e.altKey && e.key.length === 1) {
      e.preventDefault();
      startEditing(e.key);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    if (editing || document.activeElement === formulaInputRef.current) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    applySheet(pasteTsvIntoSheet(latestSheetRef.current, safeR, safeC, text));
  };

  const handleCopy = (e: React.ClipboardEvent) => {
    if (editing || document.activeElement === formulaInputRef.current) return;
    e.preventDefault();
    const disp = displayCellValue(activeCell.text, evaluated[safeR]?.[safeC], locale);
    e.clipboardData.setData('text/plain', disp.text);
  };

  const openFormulaMenu = proGate(() => setFormulaOpen((v) => !v));

  const insertNamedFormula = (name: string) => {
    const { text, caret } = formulaInsertion(name, grid, { row: safeR, col: safeC });
    const next = setSheetCellText(latestSheetRef.current, safeR, safeC, text);
    flushSync(() => {
      setFormulaOpen(false);
      applySheet(next);
      setDraft(text);
      setEditing(true);
    });
    formulaInputRef.current?.focus();
    formulaInputRef.current?.setSelectionRange(caret, caret);
  };

  const handleExport = async (format: 'xlsx' | 'csv') => {
    const model = editing ? setSheetCellText(latestSheetRef.current, safeR, safeC, draft) : latestSheetRef.current;
    const exportGrid = sheetToGrid(model);
    const ex = await import('../export');
    if (format === 'csv') {
      await ex.exportTableCsv(exportGrid, noteTitle);
    } else {
      await ex.exportTableXlsx(
        [{ name: noteTitle || t('shell:fileTypes.spreadsheet'), rows: exportGrid, hasHeader: model.hasHeader, fills: sheetToFills(model) }],
        noteTitle,
      );
    }
  };

  const canDeleteRow = rowCount > (sheet.hasHeader ? 2 : 1) && !(sheet.hasHeader && safeR === 0);
  const canDeleteCol = colCount > 1;
  const activeDisplay = displayCellValue(activeCell.text, evaluated[safeR]?.[safeC], locale);
  const rawTitle = noteTitle?.trim() ?? '';
  const sheetTitle = rawTitle && !/^[\s|:-]+$/.test(rawTitle) ? rawTitle : t('shell:fileTypes.spreadsheet');

  const handleEscape = useCallback(() => {
    if (formulaOpen) { setFormulaOpen(false); return; }
    if (fillOpen) { setFillOpen(false); return; }
    if (editing) {
      if (formulaBeforeRef.current) {
        scheduleCommit(formulaBeforeRef.current);
        formulaBeforeRef.current = null;
      }
      // Let the inline input unmount before focusing the grid, or blur commits the canceled draft.
      flushSync(() => setEditing(false));
      gridWrapRef.current?.focus();
      return;
    }
    handleClose();
  }, [editing, fillOpen, formulaOpen, handleClose, scheduleCommit]);

  return (
    <DockableWindow
      storagePrefix="privacynotes.spreadsheet"
      title={sheetTitle}
      icon={<TableIcon />}
      onClose={handleClose}
      onEscape={handleEscape}
      noAppMenu
      normalClassName="max-w-6xl h-[min(90vh,56rem)]"
    >
      <div className="pn-sheet-toolbar" role="toolbar" aria-label={t('sheet.toolbarLabel')}>
        <IconButton label={t('notes:editor.undo')} onClick={undo} disabled={undoStack.length === 0}>
          <ArrowUUpLeft aria-hidden="true" />
        </IconButton>
        <IconButton label={t('notes:editor.redo')} onClick={redo} disabled={redoStack.length === 0}>
          <ArrowUUpRight aria-hidden="true" />
        </IconButton>
        <div className="pn-sheet-sep" />
        <IconButton
          label={t('table.addRowAbove')}
          disabled={rowCount >= SHEET_MAX_ROWS}
          onClick={() => {
            const at = sheet.hasHeader && safeR === 0 ? 1 : safeR;
            applySheet(insertSheetRow(latestSheetRef.current, at));
            setSel({ r: at, c: safeC });
          }}
        >
          <ArrowUp aria-hidden="true" />
        </IconButton>
        <IconButton
          label={t('table.addRowBelow')}
          disabled={rowCount >= SHEET_MAX_ROWS}
          onClick={() => {
            const at = safeR + 1;
            applySheet(insertSheetRow(latestSheetRef.current, at, true));
            setSel({ r: at, c: safeC });
          }}
        >
          <ArrowDown aria-hidden="true" />
        </IconButton>
        <IconButton
          label={t('table.addColumnLeft')}
          disabled={colCount >= SHEET_MAX_COLS}
          onClick={() => {
            applySheet(insertSheetCol(latestSheetRef.current, safeC));
            setSel({ r: safeR, c: safeC });
          }}
        >
          <ArrowLeft aria-hidden="true" />
        </IconButton>
        <IconButton
          label={t('table.addColumnRight')}
          disabled={colCount >= SHEET_MAX_COLS}
          onClick={() => {
            const at = safeC + 1;
            applySheet(insertSheetCol(latestSheetRef.current, at));
            setSel({ r: safeR, c: at });
          }}
        >
          <ArrowRight aria-hidden="true" />
        </IconButton>
        <div className="pn-sheet-sep" />
        <div ref={formulaBtnRef} className="inline-flex">
          <IconButton label={t('table.insertFormula')} onClick={openFormulaMenu} active={formulaOpen}>
            <ProGlyph pro={showPro}>
              <FunctionIcon aria-hidden="true" />
            </ProGlyph>
          </IconButton>
        </div>
        <div ref={fillBtnRef} className="inline-flex">
          <IconButton label={t('table.cellColor')} onClick={() => setFillOpen((v) => !v)} active={fillOpen}>
            <PaintBucket aria-hidden="true" />
          </IconButton>
        </div>
        <IconButton
          label={t('table.sortAscending')}
          onClick={() => applySheet(sortSheetByCol(latestSheetRef.current, safeC, 'asc', locale))}
        >
          <SortAscending aria-hidden="true" />
        </IconButton>
        <IconButton
          label={t('table.sortDescending')}
          onClick={() => applySheet(sortSheetByCol(latestSheetRef.current, safeC, 'desc', locale))}
        >
          <SortDescending aria-hidden="true" />
        </IconButton>
        <div className="pn-sheet-sep" />
        <IconButton
          label={t('table.deleteRow')}
          disabled={!canDeleteRow}
          onClick={() => {
            if (!canDeleteRow) return;
            const next = deleteSheetRow(latestSheetRef.current, safeR);
            applySheet(next);
            setSel({ r: Math.min(safeR, next.rows.length - 1), c: safeC });
          }}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="8" width="18" height="8" rx="1"/><line x1="9" y1="11" x2="9" y2="13"/><line x1="15" y1="11" x2="15" y2="13"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/></svg>
        </IconButton>
        <IconButton
          label={t('table.deleteColumn')}
          disabled={!canDeleteCol}
          onClick={() => {
            if (!canDeleteCol) return;
            const next = deleteSheetCol(latestSheetRef.current, safeC);
            applySheet(next);
            setSel({ r: safeR, c: Math.min(safeC, (next.rows[0]?.length ?? 1) - 1) });
          }}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="3" width="8" height="18" rx="1"/><line x1="11" y1="9" x2="11" y2="15"/><line x1="13" y1="9" x2="13" y2="15"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/></svg>
        </IconButton>
        <div className="ms-auto flex items-center gap-1.5 ps-2 shrink-0">
          <Button icon={<FileXls />} onClick={() => void handleExport('xlsx')}>
            .xlsx
          </Button>
          <Button icon={<FileCsv />} onClick={() => void handleExport('csv')}>
            .csv
          </Button>
        </div>
      </div>

      <Popover
        open={formulaOpen}
        anchorRef={formulaBtnRef}
        onClose={() => setFormulaOpen(false)}
        align="start"
        label={t('table.insertFormula')}
        className="w-64 max-h-72 overflow-y-auto p-1"
      >
        <div role="menu" aria-label={t('table.insertFormula')}>
          {FORMULA_MENU.map((name) => (
            <button
              key={name}
              type="button"
              role="menuitem"
              onClick={() => insertNamedFormula(name)}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-start text-body hover:bg-track transition cursor-pointer"
            >
              <FunctionIcon aria-hidden="true" className="shrink-0 text-accent" />
              <span className="font-mono font-semibold text-pn shrink-0">{name}</span>
              <span className="ms-auto text-small text-pn-muted truncate">{t(`table.formula.${name}`)}</span>
            </button>
          ))}
        </div>
      </Popover>

      <Popover
        open={fillOpen}
        anchorRef={fillBtnRef}
        onClose={() => setFillOpen(false)}
        align="start"
        label={t('table.cellColor')}
        className="p-2.5 w-52"
      >
        <div className="grid grid-cols-6 gap-1.5">
          {HIGHLIGHT_COLORS.map((c) => {
            const key = c.name.toLowerCase();
            return (
              <ColorSwatch
                key={key}
                background={cellFillColor(key) ?? ''}
                label={c.name}
                selected={activeCell.fill === key}
                onClick={() => {
                  applySheet(setSheetCellFill(latestSheetRef.current, safeR, safeC, key));
                  setFillOpen(false);
                }}
              />
            );
          })}
        </div>
        {activeCell.fill && (
          <div className="mt-2 pt-2 border-t border-divider">
            <Button
              action="remove"
              className="w-full"
              onClick={() => {
                applySheet(setSheetCellFill(latestSheetRef.current, safeR, safeC, null));
                setFillOpen(false);
              }}
            >
              {t('sheet.clearFill')}
            </Button>
          </div>
        )}
      </Popover>

      <div className="pn-sheet-formula-bar">
        <span className="pn-sheet-addr" aria-label={t('sheet.selectedCell')}>
          {cellAddressLabel(safeR, safeC)}
        </span>
        <span className="pn-sheet-fx" aria-hidden="true">fx</span>
        <input
          ref={attachFormulaInput}
          type="text"
          className="pn-sheet-formula-input"
          aria-label={t('sheet.formulaBarLabel')}
          placeholder={t('sheet.formulaBarPlaceholder')}
          value={editing ? draft : activeCell.text}
          onFocus={() => {
            if (!editing) {
              formulaBeforeRef.current = latestSheetRef.current;
              setDraft(activeCell.text);
              setEditing(true);
            }
          }}
          onBlur={() => {
            if (formulaBeforeRef.current && formulaBeforeRef.current !== latestSheetRef.current) {
              const before = formulaBeforeRef.current;
              setUndoStack((prev) => [...prev.slice(-(UNDO_LIMIT - 1)), before]);
              setRedoStack([]);
            }
            formulaBeforeRef.current = null;
            flushCommit();
            setEditing(false);
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            setDraft(nextVal);
            setEditing(true);
            const updated = setSheetCellText(latestSheetRef.current, safeR, safeC, nextVal);
            if (updated !== latestSheetRef.current) scheduleCommit(updated);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (formulaBeforeRef.current && formulaBeforeRef.current !== latestSheetRef.current) {
                const before = formulaBeforeRef.current;
                setUndoStack((prev) => [...prev.slice(-(UNDO_LIMIT - 1)), before]);
                setRedoStack([]);
              }
              formulaBeforeRef.current = null;
              setEditing(false);
              moveSelection(safeR + (e.shiftKey ? -1 : 1), safeC, !e.shiftKey);
              gridWrapRef.current?.focus();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              handleEscape();
            }
          }}
        />
      </div>

      {warning && (
        <div className="px-3 py-1.5 border-b border-divider bg-surface-2 shrink-0">
          <Banner tone={warning.tone}>
            {warning.stage === 'limit'
              ? t('sheet.warnLimit')
              : warning.stage === 'high'
                ? t('sheet.warnHigh', { rows: warning.rows.toLocaleString(locale), share: warning.sharePct })
                : t('sheet.warnSoft', { rows: warning.rows.toLocaleString(locale) })}
          </Banner>
        </div>
      )}

      <div
        ref={gridWrapRef}
        tabIndex={0}
        className="pn-sheet-grid-wrap outline-none"
        onKeyDown={handleGridKeyDown}
        onPaste={handlePaste}
        onCopy={handleCopy}
      >
        <table className="pn-sheet-grid" role="grid" aria-label={sheetTitle}>
          <thead>
            <tr>
              <th className="pn-sheet-corner" scope="col" aria-hidden="true" />
              {Array.from({ length: colCount }, (_, c) => (
                <th
                  key={c}
                  scope="col"
                  className="pn-sheet-col-head"
                  data-active={c === safeC ? 'true' : undefined}
                  onClick={() => {
                    if (editing) commitCellEdit(draft);
                    setSel({ r: 0, c });
                    gridWrapRef.current?.focus();
                  }}
                >
                  {columnLetters(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r}>
                <th
                  scope="row"
                  className="pn-sheet-row-head"
                  data-active={r === safeR ? 'true' : undefined}
                  onClick={() => {
                    if (editing) commitCellEdit(draft);
                    setSel({ r, c: 0 });
                    gridWrapRef.current?.focus();
                  }}
                >
                  {r + 1}
                </th>
                {row.map((cell, c) => {
                  const selected = r === safeR && c === safeC;
                  const isInlineEditing = selected && editing && document.activeElement !== formulaInputRef.current;
                  const disp = displayCellValue(cell.text, evaluated[r]?.[c], locale);
                  const bg = cell.fill ? cellFillColor(cell.fill) : null;
                  return (
                    <td
                      key={c}
                      className="pn-sheet-cell"
                      data-selected={selected ? 'true' : undefined}
                      data-header={sheet.hasHeader && r === 0 ? 'true' : undefined}
                      data-filled={bg ? 'true' : undefined}
                      data-numeric={disp.isNumeric ? 'true' : undefined}
                      data-formula={disp.isFormula ? 'true' : undefined}
                      data-error={disp.isError ? 'true' : undefined}
                      style={bg ? { backgroundColor: bg } : undefined}
                      title={disp.isFormula ? cell.text : undefined}
                      onClick={() => {
                        if (selected) return;
                        if (editing) commitCellEdit(draft);
                        setSel({ r, c });
                        gridWrapRef.current?.focus();
                      }}
                      onDoubleClick={() => {
                        setSel({ r, c });
                        startEditing();
                      }}
                    >
                      {isInlineEditing ? (
                        <input
                          ref={cellInputRef}
                          type="text"
                          className="pn-sheet-cell-input"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={() => commitCellEdit(draft)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'Tab') {
                              e.preventDefault();
                              const step = e.shiftKey ? -1 : 1;
                              flushSync(() => commitCellEdit(draft));
                              if (e.key === 'Enter') moveSelection(safeR + step, safeC, !e.shiftKey);
                              else moveSelection(safeR, safeC + step, !e.shiftKey);
                              gridWrapRef.current?.focus();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              handleEscape();
                            }
                          }}
                        />
                      ) : (
                        <span className="pn-sheet-cell-text">{disp.text}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="pn-sheet-footer">
        <span>
          {t('sheet.dimensions', { rows: rowCount.toLocaleString(locale), cols: colCount.toLocaleString(locale) })}
          {activeDisplay.isFormula && !activeDisplay.isError ? ` · ${activeCell.text} = ${activeDisplay.text}` : ''}
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            icon={<Plus />}
            disabled={rowCount >= SHEET_MAX_ROWS}
            onClick={() => {
              const at = rowCount;
              applySheet(insertSheetRow(latestSheetRef.current, at, true));
              setSel({ r: at, c: safeC });
            }}
          >
            {t('sheet.addRow')}
          </Button>
          <Button
            icon={<Plus />}
            disabled={colCount >= SHEET_MAX_COLS}
            onClick={() => {
              const at = colCount;
              applySheet(insertSheetCol(latestSheetRef.current, at));
              setSel({ r: safeR, c: at });
            }}
          >
            {t('kanban.addColumn')}
          </Button>
        </div>
      </div>
    </DockableWindow>
  );
}
