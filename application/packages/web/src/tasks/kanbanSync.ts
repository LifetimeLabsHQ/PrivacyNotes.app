export const KANBAN_BODY = /^>\s?\[!(?:kanban|matrix)(?:\|[\w-]+)?\]/im;
// Markdown twin of the Kanban/Matrix Done-column sync of the editor.
import { isColumnMarkedDone, parseKanbanMeta, type BoardType } from '../calloutKeywords';
import { TASK_LINE, taskText, type TaskNode } from './taskLines';
import { KANBAN_COLUMN_OPEN, parseMdBlocks, quoteInner, renderMdBlocks, stripQuote, type MdBlock } from './completedFolds';

const KANBAN_BOARD_OPEN = /^>\s?\[!(kanban|matrix)(?:\|([\w-]+))?\][+-]?/i;

/** Returns the board kind when `body` contains a Kanban or Matrix block outside
 *  code fences (preferring `'kanban'` when a note holds both). */
export function boardKind(body: string): BoardType | null {
  if (!body || !KANBAN_BODY.test(body)) return null;
  let found: BoardType | null = null;
  function visit(blocks: MdBlock[]) {
    for (const b of blocks) {
      if (b.kind !== 'quote') continue;
      const m = b.lines[0]?.match(KANBAN_BOARD_OPEN);
      if (m) {
        const kind = m[1]!.toLowerCase() as BoardType;
        if (kind === 'kanban') { found = 'kanban'; return; }
        found = kind;
        continue;
      }
      visit(parseMdBlocks(stripQuote(b.lines), b.start));
      if (found === 'kanban') return;
    }
  }
  visit(parseMdBlocks(body.split(/\r?\n/), 0));
  return found;
}

// Embedded cards belong to Tasks even when checkboxes in prose are hidden.
export function boardLines(lines: string[]) {
  const cards = new Set<number>();
  function visit(blocks: MdBlock[]) {
    for (const b of blocks) {
      if (b.kind !== 'quote') continue;
      const inner = parseMdBlocks(stripQuote(b.lines), b.start);
      if (!KANBAN_BOARD_OPEN.test(b.lines[0]!)) { visit(inner); continue; }
      for (const column of inner) {
        if (column.kind !== 'quote' || !column.isKanbanColumn) continue;
        for (let i = column.start + 1; i < column.end; i++) cards.add(i);
      }
    }
  }
  visit(parseMdBlocks(lines, 0));
  return cards;
}

/** True when a Markdown task node is an empty Kanban placeholder (`- [ ] &nbsp;`). */
function isEmptyTaskNode(node: TaskNode): boolean {
  if (node.rest.length > 0) return false;
  const m = node.head.match(TASK_LINE);
  return !!m && taskText(m[4]) === '';
}

/**
 * Markdown twin of `syncKanbanCardOnToggle` (kanban.ts): on a board with Done
 * sync, a top-level card checked moves to the top of the Done column, and one
 * unchecked in Done moves to the open group of the first other column. Null when
 * no cross-column move applies.
 */
function syncKanbanTaskInLines(
  lines: string[],
  offset: number,
  targetLine: number,
  checked: boolean,
  inserted?: (at: number, count: number) => void,
): string[] | null {
  const blocks = parseMdBlocks(lines, offset);
  for (const b of blocks) {
    if (targetLine < b.start || targetLine >= b.end) continue;
    if (b.kind !== 'quote') return null;
    const boardMatch = b.lines[0]?.match(KANBAN_BOARD_OPEN);
    if (!boardMatch) {
      const inner = stripQuote(b.lines);
      const nextInner = syncKanbanTaskInLines(inner, b.start, targetLine, checked, inserted);
      if (!nextInner) return null;
      b.lines = quoteInner(nextInner);
      return renderMdBlocks(blocks);
    }
    const boardType = boardMatch[1]!.toLowerCase() as BoardType;
    if (!parseKanbanMeta(boardMatch[2] ?? null, boardType).syncDone) return null;

    const boardInner = stripQuote(b.lines);
    const boardBlocks = parseMdBlocks(boardInner, b.start);
    type ColBlock = Extract<MdBlock, { kind: 'quote' }>;
    const cols: { block: ColBlock; done: boolean }[] = [];
    for (const cb of boardBlocks) {
      if (cb.kind !== 'quote') continue;
      const cm = cb.lines[0]?.match(KANBAN_COLUMN_OPEN);
      if (cm) cols.push({ block: cb, done: isColumnMarkedDone(cm[1] ?? null) });
    }
    if (cols.length < 2) return null;
    const srcIdx = cols.findIndex((c) => targetLine >= c.block.start && targetLine < c.block.end);
    if (srcIdx < 0) return null;
    const explicitDone = cols.findIndex((c) => c.done);
    const doneIdx = explicitDone >= 0 ? explicitDone : cols.length - 1;
    let dstIdx = -1;
    if (checked && srcIdx !== doneIdx) dstIdx = doneIdx;
    else if (!checked && srcIdx === doneIdx) dstIdx = doneIdx === 0 ? 1 : 0;
    else return null;

    const srcCol = cols[srcIdx]!.block;
    const srcInner = stripQuote(srcCol.lines);
    const srcBlocks = parseMdBlocks(srcInner, srcCol.start);
    let moved: TaskNode | null = null;
    for (let i = 0; i < srcBlocks.length; i++) {
      const sb = srcBlocks[i]!;
      if (sb.kind !== 'taskList') continue;
      const self = sb.items.findIndex((it) => it.line === targetLine);
      if (self < 0) continue;
      moved = sb.items.splice(self, 1)[0]!;
      sb.gaps.splice(self, 1);
      if (sb.items.length === 0) {
        const hasOtherContent = srcBlocks.some((other, idx) => idx > 0 && idx !== i && other.kind !== 'blank');
        if (hasOtherContent) {
          srcBlocks.splice(i, 1);
        } else {
          sb.items.push({ head: '- [ ] &nbsp;', rest: [], checked: false, line: -1 });
          sb.gaps.push([]);
        }
      }
      break;
    }
    if (!moved) return null;
    srcCol.lines = quoteInner(renderMdBlocks(srcBlocks));

    const dstCol = cols[dstIdx]!.block;
    const dstInner = stripQuote(dstCol.lines);
    const dstBlocks = parseMdBlocks(dstInner, dstCol.start);
    const dstList = dstBlocks.find((db): db is Extract<MdBlock, { kind: 'taskList' }> => db.kind === 'taskList');
    if (dstList) {
      if (dstList.items.length === 1 && isEmptyTaskNode(dstList.items[0]!)) {
        dstList.items.length = 0;
        dstList.gaps.length = 0;
      }
      let at = checked ? 0 : dstList.items.length;
      if (!checked) {
        const firstDone = dstList.items.findIndex((it) => it.checked);
        if (firstDone >= 0) at = firstDone;
      }
      dstList.items.splice(at, 0, moved);
      dstList.gaps.splice(at, 0, []);
    } else {
      dstBlocks.push({ kind: 'taskList', items: [moved], gaps: [[]], start: 0, end: 0 });
    }
    dstCol.lines = quoteInner(renderMdBlocks(dstBlocks));
    if (checked && dstIdx < srcIdx) {
      inserted?.(dstList?.start ?? dstCol.end, dstCol.lines.length - dstInner.length);
    }

    b.lines = quoteInner(renderMdBlocks(boardBlocks));
    return renderMdBlocks(blocks);
  }
  return null;
}

export type CardInsertion = (at: number, count: number) => void;

export function syncKanbanTaskInBody(body: string, lineIdx: number, checked: boolean, inserted?: CardInsertion): string | null {
  const next = syncKanbanTaskInLines(body.split(/\r?\n/), 0, lineIdx, checked, inserted);
  return next ? next.join('\n') : null;
}
