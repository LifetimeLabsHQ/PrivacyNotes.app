/**
 * Board and column are callouts (drawn through here by Callout.tsx), so the
 * stored form, copy, paste, export and importers need nothing of their own.
 * Every edit is a function of kanban.ts, run as one transaction.
 */

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps, type Editor as TipTapEditor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { ContextMenu, useContextMenu, type ContextMenuItem } from './ContextMenu';
import { COLOR_MENU_WIDTH, ColorSwatchRow, IconButton } from './ui';
import { BackRow } from './ui/BackRow';
import { ActionItem, Group, OptionsMenu, ToggleItem } from './OptionsMenu';
import { loadLocalSettings } from './userSettings';
import { setItemLook, type LookColor } from './itemStyles';
import { useCustomIconLock } from './editorBadge';
import {
  ArrowLeft,
  ArrowRight,
  ArrowsLeftRight,
  Check,
  CheckCircle,
  CheckSquare,
  Columns,
  DotsThree,
  Kanban,
  Palette,
  Plus,
  Shapes,
  SquaresFour,
  Trash,
  XSquare,
} from './icons';
import { PathGlyph } from './looks/LookGlyph';
import { emojiChar, useLookPaths } from './looks/lookIconsLoader';
import { columnColorOf, type BoardType } from './calloutKeywords';
import { BlockGrip } from './BlockGrip';
import { activeColumnsAt } from './columns';
import { shouldFocusEditorOnAction } from './softKeyboard';
import { readKanbanPref, writeKanbanPref } from './editorPrefs';
import { DEFAULT_COLORS, matrixStartLayout, slotName, startLayout } from './kanbanLayout';
import {
  CARD_MENU_EVENT,
  type CardMenuDetail,
  MAX_COLUMNS,
  MIN_COLUMNS,
  addColumn,
  boardOptionsOf,
  columnsOf,
  deleteColumn,
  doneColumnIndex,
  isBoard,
  isMatrix,
  isPlaceholderTask,
  leadIconOf,
  makeBoard,
  moveCard,
  moveColumn,
  removeBoard,
  setBoardIcon,
  setBoardOptions,
  setColumnColor,
  setColumnCount,
  setColumnIcon,
  setDoneColumn,
} from './kanban';

const LookPicker = lazy(() => import('./looks/LookPicker').then((m) => ({ default: m.LookPicker })));

export interface KanbanOptions {
  /** True for Pro and the demo: Add column runs. */
  kanbanUnlocked: () => boolean;
  /** Opens the upgrade window for a free account. */
  onUpgrade: () => void;
}


function insertBoard(
  editor: TipTapEditor,
  type: BoardType,
  layout: { names: string[]; colors: string[]; icons: string[]; checkboxes: boolean; syncDone: boolean },
) {
  if (activeColumnsAt(editor.state)) return false;
  const { names, colors, icons, checkboxes, syncDone } = layout;
  const chain = editor.chain();
  (shouldFocusEditorOnAction(editor.view?.dom) ? chain.focus() : chain)
    .command(({ tr, state, dispatch }) => {
      const board = makeBoard(state.schema, names, colors, icons, { checkboxes, syncDone }, type);
      if (dispatch) {
        const from = tr.selection.from;
        tr.replaceSelectionWith(board);
        // The caret goes into the first card of the first column/quadrant.
        const start = tr.mapping.map(from, -1);
        let target = -1;
        tr.doc.nodesBetween(start, Math.min(tr.doc.content.size, start + board.nodeSize + 4), (node, pos) => {
          if (target === -1 && node.type.name === 'taskItem') {
            target = pos + 2;
            return false;
          }
          return target === -1;
        });
        if (target >= 0) tr.setSelection(TextSelection.create(tr.doc, target));
        tr.scrollIntoView();
      }
      return true;
    })
    .run();
  return true;
}

/** Inserts a new Kanban board where the caret is: the count, colors and options of
 *  the last board on this device, the default names in the reader's language. */
export function insertKanbanBoard(editor: TipTapEditor, t: TFunction) {
  const layout = startLayout(t);
  if (!insertBoard(editor, 'kanban', layout)) return;
  writeKanbanPref({
    count: layout.names.length as 3 | 4,
    colors: layout.colors,
    checkboxes: layout.checkboxes,
    syncDone: layout.syncDone,
  });
}

/** Inserts a new 2x2 Eisenhower matrix where the caret is. */
export function insertMatrixBoard(editor: TipTapEditor, t: TFunction) {
  insertBoard(editor, 'matrix', matrixStartLayout(t));
}

/** Remembers a Kanban board's options and (for 3 or 4 columns) its layout for the next insert. */
function rememberBoard(board: PMNode | null | undefined) {
  if (!board || !isBoard(board) || isMatrix(board)) return;
  const { checkboxes, syncDone } = boardOptionsOf(board);
  const cols = columnsOf(board);
  if (cols.length === 3 || cols.length === 4) {
    const defaults = DEFAULT_COLORS[cols.length];
    writeKanbanPref({
      count: cols.length,
      colors: cols.map((c, i) => columnColorOf(c.attrs.meta as string | null) ?? defaults[i]!),
      checkboxes,
      syncDone,
    });
    return;
  }
  const prev = readKanbanPref();
  writeKanbanPref({
    count: prev?.count ?? 3,
    colors: prev?.colors ?? DEFAULT_COLORS[3],
    checkboxes,
    syncDone,
  });
}

/** True when a click/press landed on the leading icon or emoji of `calloutEl`'s own title. */
function isLeadIconHit(
  event: { target: EventTarget | null; clientX: number; clientY: number },
  calloutEl: Element | null,
  leadIcon: string | null,
): boolean {
  if (!calloutEl || !leadIcon || !(event.target instanceof Node)) return false;
  const targetEl = event.target instanceof Element ? event.target : event.target.parentElement;
  const titleEl = targetEl?.closest('[data-callout-title]');
  if (!titleEl || titleEl.closest('.pn-callout') !== calloutEl) return false;
  const emoji = emojiChar(leadIcon);
  if (emoji) {
    const first = titleEl.firstChild;
    if (!first || first.nodeType !== Node.TEXT_NODE || !(first.textContent ?? '').startsWith(emoji)) return false;
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(first, emoji.length);
    const r = range.getBoundingClientRect();
    return event.clientX >= r.left - 2 && event.clientX <= r.right + 2 && event.clientY >= r.top - 2 && event.clientY <= r.bottom + 2;
  }
  const iconEl = targetEl?.closest('.pn-inline-icon');
  return !!iconEl && titleEl.querySelector('.pn-inline-icon') === iconEl;
}

function columnName(column: PMNode, t: TFunction): string {
  const title = column.firstChild?.type.name === 'calloutTitle' ? column.firstChild.textContent.trim() : '';
  return title || t('editor:callout.types.column');
}

/** Runs one board edit as one transaction. */
function useBoardEdit(editor: TipTapEditor, getPos: () => number | undefined) {
  return (edit: (tr: Transaction, pos: number) => boolean) => {
    const pos = getPos();
    // A menu opened before the note turned read-only must not edit it.
    if (typeof pos !== 'number' || !editor.isEditable) return;
    const tr = editor.state.tr;
    if (!edit(tr, pos)) return;
    editor.view.dispatch(tr);
    rememberBoard(editor.state.doc.nodeAt(pos));
  };
}

export function KanbanBoardView({ node, editor, getPos, extension }: NodeViewProps) {
  const { t } = useTranslation('editor');
  const options = extension.options as KanbanOptions;
  const edit = useBoardEdit(editor, getPos);
  const ctx = useContextMenu();
  const dotsRef = useRef<HTMLSpanElement | null>(null);
  const [menu, setMenu] = useState<null | 'main' | 'color'>(null);
  const closeMenu = () => setMenu(null);
  const columns = columnsOf(node);
  const count = columns.length;
  const matrix = isMatrix(node);
  const boardType: BoardType = matrix ? 'matrix' : 'kanban';
  const boardLabel = t(`callout.types.${boardType}`);
  // A title that holds only its icon still shows the board type hint.
  const titleEmpty = node.firstChild?.type.name === 'calloutTitle' && node.firstChild.textContent.trim() === '';
  const editable = editor.isEditable;
  const onCustomLocked = useCustomIconLock();
  const [pickerOpen, setPickerOpen] = useState(false);
  // An icon that leads the title stands in for the Kanban glyph.
  const ownIcon = leadIconOf(node);
  const iconPaths = useLookPaths(ownIcon);

  // A tap on a card's grip asks this board for the Move to menu.
  useEffect(() => {
    const onCardMenu = (e: Event) => {
      const board = dotsRef.current?.closest('.pn-callout-kanban');
      if (!board || (e.target as HTMLElement | null)?.closest('.pn-callout-kanban') !== board) return;
      const { pos, column, x, y } = (e as CustomEvent<CardMenuDetail>).detail;
      const items: ContextMenuItem[] = [
        { type: 'header', label: t('kanban.moveTo') },
        ...columnsOf(editor.state.doc.nodeAt(getPos() ?? -1) ?? node).map((col, i) => ({
          label: columnName(col, t),
          checked: i === column,
          onSelect: () => {
            if (i === column || !editor.isEditable) return;
            const tr = editor.state.tr;
            if (moveCard(tr, pos, i, undefined, { stampDone: loadLocalSettings().taskDoneStamp })) editor.view.dispatch(tr);
          },
        })),
      ];
      ctx.open({ clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} }, items);
    };
    document.addEventListener(CARD_MENU_EVENT, onCardMenu);
    return () => document.removeEventListener(CARD_MENU_EVENT, onCardMenu);
  });

  const unlocked = options.kanbanUnlocked();
  const boardOpts = boardOptionsOf(node);
  // Each column's color, as the dots at the end of the Color row.
  const colorDots = (
    <span className="inline-flex items-center gap-1" aria-hidden="true">
      {columns.map((col, i) => (
        <span
          key={i}
          className="w-3 h-3 rounded-full border border-divider"
          style={{ background: `var(--pn-label-${columnColorOf(col.attrs.meta as string | null) ?? 'gray'}-ink)` }}
        />
      ))}
    </span>
  );
  const boardMenu = menu && (
    <OptionsMenu
      anchorRef={dotsRef}
      label={t('formatBar.optionsFor', { item: boardLabel })}
      view={menu}
      onClose={closeMenu}
      onEscape={() => (menu === 'main' ? closeMenu() : setMenu('main'))}
      // The Color view holds two rows of seven swatches; the main view holds short rows and toggles.
      className={menu === 'color' ? COLOR_MENU_WIDTH : 'w-72'}
    >
      {menu === 'color' ? (
        <>
          <BackRow title={t('shell:noteOptionsMenu.color')} onBack={() => setMenu('main')} />
          <div className="px-4 py-3 flex flex-col gap-3">
            {columns.map((col, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <span className="text-compact text-pn-muted truncate" dir="auto">{columnName(col, t)}</span>
                <ColorSwatchRow
                  selected={(columnColorOf(col.attrs.meta as string | null) as LookColor | null) ?? 'none'}
                  noneLabel={t('color.remove')}
                  colorLabel={(c) => t(`color.names.${c}`)}
                  onPick={(c) => edit((tr, pos) => setColumnColor(tr, pos, i, c))}
                />
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <Group>
            <ActionItem
              label={t('shell:noteOptionsMenu.color')}
              icon={<Palette aria-hidden="true" />}
              value={colorDots}
              chevron
              onClick={() => setMenu('color')}
            />
            <ActionItem
              label={t('shell:noteOptionsMenu.icon')}
              icon={<Shapes aria-hidden="true" />}
              value={iconPaths ? <PathGlyph paths={iconPaths} size={16} className="text-pn-soft" /> : undefined}
              onClick={() => {
                closeMenu();
                setPickerOpen(true);
              }}
            />
          </Group>
          <Group>
            {!matrix && ([3, 4] as const).map((n) => (
              <ActionItem
                key={n}
                label={t('kanban.columnCount', { count: n })}
                icon={<Columns aria-hidden="true" />}
                value={count === n ? <Check aria-hidden="true" className="text-accent" /> : undefined}
                onClick={() => {
                  edit((tr, pos) => setColumnCount(tr, pos, n, (c, slot) => slotName(t, c, slot)));
                  closeMenu();
                }}
              />
            ))}
            <ActionItem
              label={t('kanban.addColumn')}
              icon={<Plus aria-hidden="true" />}
              pro={!unlocked}
              disabled={count >= MAX_COLUMNS}
              onClick={() => {
                closeMenu();
                if (!options.kanbanUnlocked()) options.onUpgrade();
                else edit((tr, pos) => addColumn(tr, pos, '', null));
              }}
            />
          </Group>
          <Group>
            <ToggleItem
              label={t('settings:appearance.checkboxesTitle')}
              icon={<CheckSquare aria-hidden="true" />}
              checked={boardOpts.checkboxes}
              onClick={() => edit((tr, pos) => setBoardOptions(tr, pos, { checkboxes: !boardOpts.checkboxes }))}
            />
            {boardOpts.checkboxes && (
              <ToggleItem
                label={t('kanban.syncDone')}
                icon={<ArrowsLeftRight aria-hidden="true" />}
                checked={boardOpts.syncDone}
                onClick={() => edit((tr, pos) => setBoardOptions(tr, pos, { syncDone: !boardOpts.syncDone }))}
              />
            )}
          </Group>
          <Group>
            <ActionItem
              label={t(matrix ? 'matrix.removeMatrix' : 'kanban.removeBoard')}
              icon={<XSquare aria-hidden="true" />}
              tone="danger"
              onClick={() => {
                closeMenu();
                edit((tr, pos) => removeBoard(tr, pos));
              }}
            />
          </Group>
        </>
      )}
    </OptionsMenu>
  );

  const onTitleIconMouseDown = (e: React.MouseEvent) => {
    if (!editable || !ownIcon) return;
    if (isLeadIconHit(e, dotsRef.current?.closest('.pn-callout') ?? null, ownIcon)) {
      e.preventDefault();
    }
  };
  const onTitleIconClick = (e: React.MouseEvent) => {
    if (!editable || !ownIcon) return;
    if (isLeadIconHit(e, dotsRef.current?.closest('.pn-callout') ?? null, ownIcon)) {
      e.preventDefault();
      e.stopPropagation();
      setPickerOpen(true);
    }
  };

  const hasLeadInlineIcon = !!ownIcon && !emojiChar(ownIcon);
  return (
    <NodeViewWrapper
      as="div"
      className={`pn-callout pn-callout-kanban${matrix ? ' pn-callout-matrix' : ''}${count > 0 ? ' pn-kanban-has-columns' : ''}${ownIcon ? ' pn-kanban-own-icon' : ''}`}
      data-callout=""
      data-type={boardType}
      data-has-lead-icon={hasLeadInlineIcon ? '1' : undefined}
      data-kanban-checkboxes={boardOpts.checkboxes ? undefined : 'false'}
      role="group"
      aria-label={titleEmpty ? boardLabel : `${boardLabel}: ${node.firstChild?.textContent ?? ''}`}
      style={{ ['--kanban-cols' as string]: Math.max(1, count) } as React.CSSProperties}
      onMouseDownCapture={onTitleIconMouseDown}
      onClickCapture={onTitleIconClick}
    >
      {!ownIcon && (
        editable ? (
          <button
            type="button"
            className="pn-kanban-icon pn-kanban-icon-btn pn-look-glyph"
            contentEditable={false}
            aria-label={t('shell:noteOptionsMenu.icon')}
            data-pn-tip={t('shell:noteOptionsMenu.icon')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPickerOpen(true)}
          >
            {matrix ? <SquaresFour weight="bold" /> : <Kanban weight="bold" />}
          </button>
        ) : (
          <span className="pn-kanban-icon" contentEditable={false} aria-hidden="true">
            {matrix ? <SquaresFour weight="bold" /> : <Kanban weight="bold" />}
          </span>
        )
      )}
      {titleEmpty && (
        <span className="pn-callout-placeholder pn-kanban-placeholder" contentEditable={false} aria-hidden="true">
          {boardLabel}
        </span>
      )}
      {editable && (
        <span className="pn-kanban-tools" contentEditable={false} ref={dotsRef}>
          <BlockGrip editor={editor} getPos={getPos} className="pn-kanban-grip" />
          <IconButton
            label={t('formatBar.optionsFor', { item: boardLabel })}
            position="start"
            aria-haspopup="dialog"
            aria-expanded={!!menu}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMenu((m) => (m ? null : 'main'))}
          >
            <DotsThree weight="bold" />
          </IconButton>
        </span>
      )}
      <NodeViewContent className="pn-callout-content" />
      {boardMenu}
      {pickerOpen && (
        <Suspense fallback={null}>
          <LookPicker
            target={{ kind: 'board', lookKey: 'board', name: boardLabel }}
            styles={setItemLook({}, 'board', { icon: ownIcon })}
            onCustomLocked={onCustomLocked}
            onPick={({ icon }) => { if (icon !== undefined) edit((tr, pos) => setBoardIcon(tr, pos, icon)); }}
            onClose={() => setPickerOpen(false)}
          />
        </Suspense>
      )}
      <ContextMenu state={ctx.state} onClose={ctx.close} />
    </NodeViewWrapper>
  );
}

/** The number of cards in a column: the tasks of its top-level task lists. */
function cardCount(column: PMNode): number {
  let n = 0;
  column.forEach((child) => {
    if (child.type.name === 'taskList') {
      child.forEach((item) => {
        if (!isPlaceholderTask(item)) n++;
      });
    }
  });
  return n;
}

export function KanbanColumnView({ node, editor, getPos }: NodeViewProps) {
  const { t } = useTranslation('editor');
  const [menu, setMenu] = useState<null | 'main'>(null);
  const closeMenu = () => setMenu(null);
  const onCustomLocked = useCustomIconLock();
  const [pickerOpen, setPickerOpen] = useState(false);
  const dotsRef = useRef<HTMLSpanElement | null>(null);
  // The theme's label tokens, the colors the swatches show: gray without a color.
  const own = columnColorOf(node.attrs.meta as string | null) as LookColor | null;
  const key = own ?? 'gray';
  // An icon lives at the start of the column title.
  const leadIcon = leadIconOf(node);
  const iconPaths = useLookPaths(leadIcon);
  const titleEmpty = node.firstChild?.type.name === 'calloutTitle' && node.firstChild.content.size === 0;
  const editable = editor.isEditable;

  // The board around this column and this column's place in it.
  const place = () => {
    const pos = getPos();
    if (typeof pos !== 'number') return null;
    const $pos = editor.state.doc.resolve(pos);
    const board = $pos.parent;
    if (!isBoard(board)) return null;
    let index = -1;
    board.forEach((child, _o, i) => {
      if (i <= $pos.index() && child.type.name === 'callout' && child.attrs.type === 'column') index++;
    });
    return { boardPos: $pos.before(), board, index };
  };
  const inBoard = !!place();

  const run = (edit: (tr: Transaction, boardPos: number, index: number) => boolean) => {
    const p = place();
    if (!p || !editor.isEditable) return;
    const tr = editor.state.tr;
    if (!edit(tr, p.boardPos, p.index)) return;
    editor.view.dispatch(tr);
    rememberBoard(editor.state.doc.nodeAt(p.boardPos));
  };

  const p = menu ? place() : null;
  const total = p ? columnsOf(p.board).length : 0;
  const syncDone = p ? boardOptionsOf(p.board).syncDone : false;
  const isDoneCol = p ? doneColumnIndex(p.board) === p.index : false;
  const pick = (edit: (tr: Transaction, boardPos: number, index: number) => boolean) => {
    closeMenu();
    run(edit);
  };
  const columnMenu = p && (
    <OptionsMenu
      anchorRef={dotsRef}
      label={t('formatBar.optionsFor', { item: columnName(node, t) })}
      view={menu ?? 'main'}
      onClose={closeMenu}
      onEscape={closeMenu}
      className="w-max min-w-48"
    >
          <Group>
            <ActionItem
              label={t('shell:looks.menu')}
              icon={<Palette aria-hidden="true" />}
              value={<span className="inline-flex items-center gap-2">
                <span className="w-4 h-4 rounded-full border border-divider"
                  style={own ? { background: `var(--pn-label-${own}-ink)` } : undefined} />
                {iconPaths && <PathGlyph paths={iconPaths} size={16} className="text-pn-soft" />}
              </span>}
              onClick={() => { closeMenu(); setPickerOpen(true); }}
            />
          </Group>
          {syncDone && (
            <Group>
              <ActionItem
                label={t('kanban.doneColumn')}
                icon={<CheckCircle aria-hidden="true" />}
                value={isDoneCol ? <Check aria-hidden="true" className="text-accent" /> : undefined}
                onClick={() => pick((tr, b, i) => setDoneColumn(tr, b, i))}
              />
            </Group>
          )}
          <Group>
            <ActionItem
              label={t('formatBar.moveLeft')}
              icon={<ArrowLeft aria-hidden="true" />}
              disabled={p.index === 0}
              onClick={() => pick((tr, b, i) => moveColumn(tr, b, i, -1))}
            />
            <ActionItem
              label={t('formatBar.moveRight')}
              icon={<ArrowRight aria-hidden="true" />}
              disabled={p.index >= total - 1}
              onClick={() => pick((tr, b, i) => moveColumn(tr, b, i, 1))}
            />
          </Group>
          <Group>
            <ActionItem
              label={t('table.deleteColumn')}
              icon={<Trash aria-hidden="true" />}
              tone="danger"
              disabled={total <= MIN_COLUMNS}
              onClick={() => pick((tr, b, i) => deleteColumn(tr, b, i))}
            />
          </Group>
    </OptionsMenu>
  );

  const onColIconMouseDown = (e: React.MouseEvent) => {
    if (!editable || !inBoard || !leadIcon) return;
    if (isLeadIconHit(e, dotsRef.current?.closest('.pn-callout') ?? null, leadIcon)) {
      e.preventDefault();
    }
  };
  const onColIconClick = (e: React.MouseEvent) => {
    if (!editable || !inBoard || !leadIcon) return;
    if (isLeadIconHit(e, dotsRef.current?.closest('.pn-callout') ?? null, leadIcon)) {
      e.preventDefault();
      e.stopPropagation();
      setPickerOpen(true);
    }
  };

  const hasLeadInlineIcon = !!leadIcon && !emojiChar(leadIcon);
  return (
    <NodeViewWrapper
      as="div"
      className="pn-callout pn-callout-column"
      data-callout=""
      data-type="column"
      data-has-lead-icon={hasLeadInlineIcon ? '1' : undefined}
      role="group"
      aria-label={`${columnName(node, t)}, ${t('kanban.cardCount', { count: cardCount(node) })}`}
      style={{ ['--cs' as string]: `var(--pn-label-${key}-ink)`, ['--ct' as string]: `var(--pn-label-${key}-tint)` } as React.CSSProperties}
      onMouseDownCapture={onColIconMouseDown}
      onClickCapture={onColIconClick}
    >
      {titleEmpty && (
        <span className="pn-callout-placeholder pn-column-placeholder" contentEditable={false} aria-hidden="true">
          {t('callout.types.column')}
        </span>
      )}
      <span className="pn-column-tools" contentEditable={false} ref={dotsRef}>
        <span className="pn-column-count" aria-hidden="true">{cardCount(node)}</span>
        {editable && inBoard && (
          <IconButton
            label={t('formatBar.optionsFor', { item: columnName(node, t) })}
            position="start"
            aria-haspopup="dialog"
            aria-expanded={!!menu}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMenu((m) => (m ? null : 'main'))}
          >
            <DotsThree weight="bold" />
          </IconButton>
        )}
      </span>
      <NodeViewContent className="pn-callout-content" />
      {columnMenu}
      {pickerOpen && (
        <Suspense fallback={null}>
          <LookPicker
            target={{ kind: 'column', lookKey: 'column', name: columnName(node, t) }}
            styles={setItemLook({}, 'column', { icon: leadIconOf(node), color: own })}
            onCustomLocked={onCustomLocked}
            onPick={({ icon, color }) => run((tr, b, i) => {
              if (color !== undefined) setColumnColor(tr, b, i, color);
              if (icon !== undefined) setColumnIcon(tr, b, i, icon);
              return tr.docChanged;
            })}
            onClose={() => setPickerOpen(false)}
          />
        </Suspense>
      )}
    </NodeViewWrapper>
  );
}
