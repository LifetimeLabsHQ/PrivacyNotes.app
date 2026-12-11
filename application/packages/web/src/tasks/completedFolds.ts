// The block model behind the Completed fold moves, and appending a task ahead of a bottom fold.
import { COMPLETED_FOLD_META } from '../calloutKeywords';
import { TASK_LINE, indentOf, mapBlock, outsideFences, type TaskNode } from './taskLines';

/* ------------------------------------------------------------------ */
/* Collapsible Completed fold grouping (Markdown equivalent of        */
/* moveTaskOnToggle in editorTasks.ts)                                */
/* ------------------------------------------------------------------ */

const COMPLETED_FOLD_OPEN = new RegExp(
  `^>\\s?\\[!(?:fold|toggle|details|collapse)\\|${COMPLETED_FOLD_META}\\]([+-]?)(?:\\s?(.*))?$`,
  'i',
);
export const KANBAN_COLUMN_OPEN = /^>\s?\[!column(?:\|([\w-]+))?\][+-]?/i;

export type MdBlock =
  | { kind: 'taskList'; items: TaskNode[]; gaps: string[][]; start: number; end: number }
  | { kind: 'completedFold'; header: string; body: string[]; start: number; end: number }
  | { kind: 'quote'; isKanbanColumn: boolean; lines: string[]; start: number; end: number }
  | { kind: 'blank'; lines: string[]; start: number; end: number }
  | { kind: 'other'; lines: string[]; start: number; end: number };

export const quoteInner = (lines: string[]) => lines.map((l) => (l === '' ? '>' : `> ${l}`));
export const stripQuote = (lines: string[]) => lines.map((l) => l.replace(/^>[ \t]?/, ''));

/** Parse a level's lines into contiguous blocks so top-level task lists and
 *  their adjacent `> [!fold|completed]` folds can be inspected and rewritten
 *  without index drift. */
export function parseMdBlocks(lines: string[], offset: number): MdBlock[] {
  const blocks: MdBlock[] = [];
  const prose = outsideFences(lines);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      const start = i;
      while (i < lines.length && lines[i]!.trim() === '') i++;
      blocks.push({ kind: 'blank', lines: lines.slice(start, i), start: offset + start, end: offset + i });
      continue;
    }
    if (line.startsWith('>')) {
      const start = i;
      while (i < lines.length && lines[i]!.startsWith('>')) i++;
      const raw = lines.slice(start, i);
      if (COMPLETED_FOLD_OPEN.test(raw[0]!)) {
        blocks.push({
          kind: 'completedFold',
          header: raw[0]!,
          body: stripQuote(raw.slice(1)),
          start: offset + start,
          end: offset + i,
        });
      } else {
        blocks.push({
          kind: 'quote',
          isKanbanColumn: KANBAN_COLUMN_OPEN.test(raw[0]!),
          lines: raw,
          start: offset + start,
          end: offset + i,
        });
      }
      continue;
    }
    if (prose[i] && TASK_LINE.test(line) && indentOf(line) === 0) {
      const start = i;
      const items: TaskNode[] = [];
      const gaps: string[][] = [];
      while (i < lines.length) {
        const head = lines[i]!;
        if (!TASK_LINE.test(head) || indentOf(head) !== 0) break;
        const m = head.match(TASK_LINE)!;
        const item: TaskNode = { head, rest: [], checked: m[3] !== ' ', line: offset + i };
        i++;
        while (i < lines.length) {
          const next = lines[i]!;
          if (next.trim() === '') {
            let j = i + 1;
            while (j < lines.length && lines[j]!.trim() === '') j++;
            const after = lines[j];
            const continues =
              after != null &&
              (indentOf(after) > 0 || (TASK_LINE.test(after) && indentOf(after) === 0));
            if (!continues) break;
            item.rest.push(...lines.slice(i, j));
            i = j;
            continue;
          }
          if (indentOf(next) <= 0) break;
          item.rest.push(next);
          i++;
        }
        let end = item.rest.length;
        while (end > 0 && item.rest[end - 1]!.trim() === '') end--;
        gaps.push(item.rest.slice(end));
        item.rest = item.rest.slice(0, end);
        items.push(item);
      }
      blocks.push({ kind: 'taskList', items, gaps, start: offset + start, end: offset + i });
      continue;
    }
    const start = i;
    i++;
    blocks.push({ kind: 'other', lines: [line], start: offset + start, end: offset + i });
  }
  return blocks;
}

function renderTaskListBlock(items: TaskNode[], gaps: string[][]): string[] {
  const out: string[] = [];
  items.forEach((it, k) => {
    out.push(it.head, ...it.rest);
    if (k < items.length - 1) out.push(...(gaps[k] ?? []));
  });
  return out;
}

export function renderMdBlocks(blocks: MdBlock[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.kind === 'taskList') out.push(...renderTaskListBlock(b.items, b.gaps));
    else if (b.kind === 'completedFold') out.push(b.header, ...quoteInner(b.body));
    else out.push(...b.lines);
  }
  return out;
}

/** Prepend `moved` task items to the top of a Completed fold's first task list
 *  (or right at the top of its body if it has no task list yet). */
function prependTasksToFoldBody(body: string[], moved: TaskNode[]): string[] {
  const inner = parseMdBlocks(body, 0);
  const firstList = inner.find((b): b is Extract<MdBlock, { kind: 'taskList' }> => b.kind === 'taskList');
  if (firstList) {
    firstList.items.unshift(...moved);
    firstList.gaps.unshift(...moved.map(() => []));
    return renderMdBlocks(inner);
  }
  const hasNonBlank = inner.some((b) => b.kind !== 'blank');
  const next: MdBlock[] = [
    { kind: 'taskList', items: [...moved], gaps: moved.map(() => []), start: 0, end: 0 },
  ];
  if (hasNonBlank) {
    next.push({ kind: 'blank', lines: [''], start: 0, end: 0 });
    next.push(...inner.filter((b, idx) => !(idx === 0 && b.kind === 'blank')));
  }
  return renderMdBlocks(next);
}

/** Insert `moved` unchecked items at the end of a task list's open items. */
function insertOpenTasksIntoList(list: Extract<MdBlock, { kind: 'taskList' }>, moved: TaskNode[]) {
  let lastOpen = -1;
  list.items.forEach((it, k) => { if (!it.checked) lastOpen = k; });
  list.items.splice(lastOpen + 1, 0, ...moved);
  list.gaps.splice(lastOpen + 1, 0, ...moved.map(() => []));
}

const NBSP_ONLY_LINE = /^(?:&nbsp;|\u00a0|\s)*$/;
const FOOTNOTE_DEF_START = /^ {0,3}\[\^[^\s\]]+\]:/;
const FOOTNOTE_CONT_LINE = /^(?: {4}|\t)/;
const CALLOUT_HEADER_LINE = /^\[![\w-]+(?:\|[\w-]+)?\][+-]?/i;

function isBlankOrNbspBlock(b: MdBlock): boolean {
  return b.kind === 'blank' || (b.kind === 'other' && b.lines.every((l) => NBSP_ONLY_LINE.test(l)));
}

function findLastCompletedFoldIdx(blocks: MdBlock[]): number {
  for (let k = blocks.length - 1; k >= 0; k--) {
    if (blocks[k]!.kind === 'completedFold') return k;
  }
  return -1;
}

/** Index where a bottom-of-container Completed fold belongs: after the last
 *  non-blank body block, ahead of trailing blank/&nbsp; paragraphs and any
 *  terminal Markdown footnote definitions. */
function bottomFoldInsertIdx(blocks: MdBlock[]): number {
  let cur = blocks.length;
  while (cur > 0 && isBlankOrNbspBlock(blocks[cur - 1]!)) cur--;
  while (cur > 0) {
    let j = cur - 1;
    while (j >= 0 && blocks[j]!.kind === 'blank') j--;
    if (j < 0) break;
    let k = j;
    while (k >= 0) {
      const blk = blocks[k]!;
      if (blk.kind === 'blank') {
        k--;
        continue;
      }
      if (blk.kind === 'other' && blk.lines.length === 1 && FOOTNOTE_CONT_LINE.test(blk.lines[0]!)) {
        k--;
        continue;
      }
      break;
    }
    const head = k >= 0 ? blocks[k] : null;
    if (head?.kind === 'other' && FOOTNOTE_DEF_START.test(head.lines[0]!)) {
      cur = k;
      while (cur > 0 && isBlankOrNbspBlock(blocks[cur - 1]!)) cur--;
      continue;
    }
    break;
  }
  return cur;
}

/** Remove `blocks[idx]` and collapse any double, leading, or trailing blank gap it leaves behind. */
function removeBlockCleanly(blocks: MdBlock[], idx: number): void {
  blocks.splice(idx, 1);
  if (idx > 0 && idx < blocks.length && blocks[idx - 1]!.kind === 'blank' && blocks[idx]!.kind === 'blank') {
    blocks.splice(idx, 1);
  }
  if (
    idx === 1 &&
    blocks.length > 2 &&
    blocks[0]!.kind === 'other' &&
    CALLOUT_HEADER_LINE.test(blocks[0]!.lines[0]!) &&
    blocks[1]!.kind === 'blank'
  ) {
    blocks.splice(1, 1);
  }
  if (idx === 0 && blocks[0]?.kind === 'blank') {
    blocks.splice(0, 1);
  }
  if (blocks.length > 0 && idx >= blocks.length && blocks[blocks.length - 1]!.kind === 'blank') {
    blocks.pop();
  }
}

/** Insert `foldBlock` at the bottom of `blocks` (before trailing blanks and footnotes) with clean blank separators. */
function insertFoldAtBottom(blocks: MdBlock[], foldBlock: MdBlock): void {
  const dest = bottomFoldInsertIdx(blocks);
  if (dest === 0) {
    blocks.splice(0, 0, foldBlock);
    if (blocks.length > 1 && blocks[1]!.kind !== 'blank') {
      blocks.splice(1, 0, { kind: 'blank', lines: [''], start: 0, end: 0 });
    }
    return;
  }
  const hasBlankBefore = blocks[dest - 1]!.kind === 'blank';
  const toInsert: MdBlock[] = hasBlankBefore
    ? [foldBlock]
    : [{ kind: 'blank', lines: [''], start: 0, end: 0 }, foldBlock];
  if (dest < blocks.length && blocks[dest]!.kind !== 'blank') {
    toInsert.push({ kind: 'blank', lines: [''], start: 0, end: 0 });
  }
  blocks.splice(dest, 0, ...toInsert);
}

function prevNonBlankIdx(blocks: MdBlock[], from: number): number {
  let i = from - 1;
  while (i >= 0 && blocks[i]!.kind === 'blank') i--;
  return i;
}

function moveTaskToGroupEdgeInLines(lines: string[], offset: number, targetLine: number): string[] {
  return mapBlock(lines, offset, (items) => {
    const self = items.findIndex((it) => it.line === targetLine);
    if (self < 0) return items;
    const others = items.filter((_, k) => k !== self);
    let lastOpen = -1;
    others.forEach((it, k) => { if (!it.checked) lastOpen = k; });
    others.splice(lastOpen + 1, 0, items[self]!);
    return others;
  });
}

function groupTaskInLines(
  lines: string[],
  offset: number,
  targetLine: number,
  checked: boolean,
  completedTitle: string,
): string[] {
  const blocks = parseMdBlocks(lines, offset);

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (targetLine < b.start || targetLine >= b.end) continue;

    if (b.kind === 'quote') {
      const inner = stripQuote(b.lines);
      const nextInner = b.isKanbanColumn
        ? moveTaskToGroupEdgeInLines(inner, b.start, targetLine)
        : groupTaskInLines(inner, b.start, targetLine, checked, completedTitle);
      b.lines = quoteInner(nextInner);
      return renderMdBlocks(blocks);
    }

    if (b.kind === 'taskList') {
      const self = b.items.findIndex((it) => it.line === targetLine);
      if (self < 0) {
        // Nested sub-task: sink within its own sub-list and never leave its parent.
        return moveTaskToGroupEdgeInLines(lines, offset, targetLine);
      }
      if (!checked) {
        // Unchecked inside an ordinary list: move to the open/done boundary in place.
        return moveTaskToGroupEdgeInLines(lines, offset, targetLine);
      }
      const [moved] = b.items.splice(self, 1);
      b.gaps.splice(self, 1);
      const foldIdx = findLastCompletedFoldIdx(blocks);

      if (foldIdx >= 0) {
        const fold = blocks[foldIdx]! as Extract<MdBlock, { kind: 'completedFold' }>;
        fold.body = prependTasksToFoldBody(fold.body, [moved!]);
        if (b.items.length === 0) removeBlockCleanly(blocks, i);
        return renderMdBlocks(blocks);
      }

      const foldBlock: MdBlock = {
        kind: 'completedFold',
        header: `> [!fold|${COMPLETED_FOLD_META}]+ ${completedTitle}`,
        body: [moved!.head, ...moved!.rest],
        start: 0,
        end: 0,
      };
      if (b.items.length === 0) removeBlockCleanly(blocks, i);
      insertFoldAtBottom(blocks, foldBlock);
      return renderMdBlocks(blocks);
    }

    if (b.kind === 'completedFold') {
      if (checked) {
        // Checking an item already inside a Completed fold: keep it in the fold.
        const nextBody = moveTaskToGroupEdgeInLines(b.body, b.start + 1, targetLine);
        b.body = nextBody;
        return renderMdBlocks(blocks);
      }
      const inner = parseMdBlocks(b.body, b.start + 1);
      let moved: TaskNode | null = null;
      for (let j = 0; j < inner.length; j++) {
        const ib = inner[j]!;
        if (ib.kind !== 'taskList') continue;
        const self = ib.items.findIndex((it) => it.line === targetLine);
        if (self < 0) continue;
        moved = ib.items.splice(self, 1)[0]!;
        ib.gaps.splice(self, 1);
        if (ib.items.length === 0) inner.splice(j, 1);
        break;
      }
      if (!moved) {
        // Nested sub-task inside a checked parent inside Completed: keep inside parent.
        b.body = moveTaskToGroupEdgeInLines(b.body, b.start + 1, targetLine);
        return renderMdBlocks(blocks);
      }

      const foldStillHasContent = inner.some((ib) => ib.kind !== 'blank');
      b.body = foldStillHasContent ? renderMdBlocks(inner) : [];

      const prevIdx = prevNonBlankIdx(blocks, i);
      const prevBlock = prevIdx >= 0 ? blocks[prevIdx]! : null;
      if (prevBlock?.kind === 'taskList') {
        insertOpenTasksIntoList(prevBlock, [moved]);
        if (!foldStillHasContent) removeBlockCleanly(blocks, i);
        return renderMdBlocks(blocks);
      }

      const freshList: MdBlock = {
        kind: 'taskList',
        items: [moved],
        gaps: [[]],
        start: 0,
        end: 0,
      };
      if (!foldStillHasContent) {
        blocks.splice(i, 1, freshList);
      } else {
        blocks.splice(i, 0, freshList, { kind: 'blank', lines: [''], start: 0, end: 0 });
      }
      return renderMdBlocks(blocks);
    }
  }

  return lines;
}

/**
 * Markdown twin of `moveTaskOnToggle(..., true)` in `editorTasks.ts`: moves a
 * checked top-level task into the container's single `> [!fold|completed]+ Completed`
 * fold at the bottom, or moves an unchecked task back out of one into its list above.
 */
export function groupTaskInBody(
  body: string,
  lineIdx: number,
  checked: boolean,
  completedTitle = 'Completed',
): string {
  return groupTaskInLines(body.split(/\r?\n/), 0, lineIdx, checked, completedTitle).join('\n');
}

function pruneEmptyCompletedFoldsInLines(lines: string[]): string[] {
  const blocks = parseMdBlocks(lines, 0);
  const out: MdBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind === 'quote') {
      b.lines = quoteInner(pruneEmptyCompletedFoldsInLines(stripQuote(b.lines)));
      out.push(b);
      continue;
    }
    if (b.kind === 'completedFold') {
      const hasContent = b.body.some((l) => l.trim() !== '');
      if (!hasContent) {
        // Drop a separating blank block immediately before the removed fold
        // when it would become trailing or double-blank.
        if (out.length > 0 && out[out.length - 1]!.kind === 'blank') {
          const next = blocks[i + 1];
          if (!next || next.kind === 'blank') out.pop();
        }
        continue;
      }
      out.push(b);
      continue;
    }
    out.push(b);
  }
  return renderMdBlocks(out);
}

export function pruneEmptyCompletedFolds(body: string): string {
  return pruneEmptyCompletedFoldsInLines(body.split(/\r?\n/)).join('\n');
}

function unwrapTaskOnlyCompletedFoldsInLines(lines: string[]): string[] {
  const blocks = parseMdBlocks(lines, 0);
  const out: MdBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind === 'quote') {
      b.lines = quoteInner(unwrapTaskOnlyCompletedFoldsInLines(stripQuote(b.lines)));
      out.push(b);
      continue;
    }
    if (b.kind === 'completedFold') {
      const inner = parseMdBlocks(b.body, 0);
      const taskLists = inner.filter((ib): ib is Extract<MdBlock, { kind: 'taskList' }> => ib.kind === 'taskList');
      const onlyTasks = taskLists.length > 0 && inner.every((ib) => ib.kind === 'taskList' || ib.kind === 'blank');
      if (onlyTasks) {
        const items = taskLists.flatMap((tl) => tl.items);
        const gaps = taskLists.flatMap((tl) => tl.gaps);
        const prevIdx = prevNonBlankIdx(out, out.length);
        const prev = prevIdx >= 0 ? out[prevIdx]! : null;
        if (prev?.kind === 'taskList') {
          prev.items.push(...items);
          prev.gaps.push(...gaps);
          // Drop blank separator between prev taskList and the unwrapped fold.
          out.splice(prevIdx + 1);
        } else {
          out.push({ kind: 'taskList', items, gaps, start: 0, end: 0 });
        }
        continue;
      }
    }
    out.push(b);
  }
  return renderMdBlocks(out);
}

export function unwrapTaskOnlyCompletedFolds(body: string): string {
  return unwrapTaskOnlyCompletedFoldsInLines(body.split(/\r?\n/)).join('\n');
}

function foldHasTasks(b: Extract<MdBlock, { kind: 'completedFold' }>): boolean {
  return parseMdBlocks(b.body, 0).some((ib) => ib.kind === 'taskList' && ib.items.length > 0);
}

function hasUngroupedStatusTasksInLines(lines: string[]): boolean {
  const blocks = parseMdBlocks(lines, 0);
  const foldIndices: number[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind === 'taskList' && b.items.some((it) => it.checked)) return true;
    if (b.kind === 'completedFold') {
      foldIndices.push(i);
      const inner = parseMdBlocks(b.body, 0);
      if (inner.some((ib) => ib.kind === 'taskList' && ib.items.some((it) => !it.checked))) return true;
    }
    if (b.kind === 'quote' && !b.isKanbanColumn) {
      if (hasUngroupedStatusTasksInLines(stripQuote(b.lines))) return true;
    }
  }
  if (foldIndices.length > 1) {
    for (let k = 0; k < foldIndices.length - 1; k++) {
      const f = blocks[foldIndices[k]!] as Extract<MdBlock, { kind: 'completedFold' }>;
      if (foldHasTasks(f)) return true;
    }
  }
  if (foldIndices.length > 0) {
    const lastFoldIdx = foldIndices[foldIndices.length - 1]!;
    for (let j = lastFoldIdx + 1; j < blocks.length; j++) {
      if (blocks[j]!.kind === 'taskList') return true;
    }
  }
  return false;
}

export function hasUngroupedStatusTasks(body: string): boolean {
  return hasUngroupedStatusTasksInLines(body.split(/\r?\n/));
}

function sortGroupedCompletedFoldsInLines(lines: string[], completedTitle: string): string[] {
  const blocks = parseMdBlocks(lines, 0);
  // Recurse into non-Kanban quotes/callouts first.
  for (const b of blocks) {
    if (b.kind === 'quote' && !b.isKanbanColumn) {
      b.lines = quoteInner(sortGroupedCompletedFoldsInLines(stripQuote(b.lines), completedTitle));
    }
  }

  // Pass 1: reopen any unchecked tasks currently sitting inside a Completed fold.
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind !== 'completedFold') continue;
    const inner = parseMdBlocks(b.body, 0);
    const reopened: TaskNode[] = [];
    for (let j = inner.length - 1; j >= 0; j--) {
      const ib = inner[j]!;
      if (ib.kind !== 'taskList') continue;
      const kept: TaskNode[] = [];
      const keptGaps: string[][] = [];
      ib.items.forEach((it, k) => {
        if (!it.checked) reopened.unshift(it);
        else {
          kept.push(it);
          keptGaps.push(ib.gaps[k] ?? []);
        }
      });
      ib.items = kept;
      ib.gaps = keptGaps;
      if (ib.items.length === 0) inner.splice(j, 1);
    }
    if (reopened.length === 0) continue;
    const foldStillHasContent = inner.some((ib) => ib.kind !== 'blank');
    b.body = foldStillHasContent ? renderMdBlocks(inner) : [];
    const prevIdx = prevNonBlankIdx(blocks, i);
    const prevBlock = prevIdx >= 0 ? blocks[prevIdx]! : null;
    if (prevBlock?.kind === 'taskList') {
      insertOpenTasksIntoList(prevBlock, reopened);
      if (!foldStillHasContent) {
        removeBlockCleanly(blocks, i);
        i = prevIdx;
      }
    } else {
      const freshList: MdBlock = {
        kind: 'taskList',
        items: reopened,
        gaps: reopened.map(() => []),
        start: 0,
        end: 0,
      };
      if (!foldStillHasContent) {
        blocks.splice(i, 1, freshList);
      } else {
        blocks.splice(i, 0, freshList, { kind: 'blank', lines: [''], start: 0, end: 0 });
        i += 2;
      }
    }
  }

  // Track whether any taskList sits below the last Completed fold before we strip empty task lists.
  const initialLastFoldIdx = findLastCompletedFoldIdx(blocks);
  const hadTaskBelowLastFold =
    initialLastFoldIdx >= 0 && blocks.slice(initialLastFoldIdx + 1).some((b) => b.kind === 'taskList');

  // Pass 2: collect every checked task from top-level task lists.
  const collectedChecked: TaskNode[] = [];
  for (let i = 0; i < blocks.length; ) {
    const b = blocks[i]!;
    if (b.kind !== 'taskList') {
      i++;
      continue;
    }
    const checked = b.items.filter((it) => it.checked);
    if (checked.length === 0) {
      i++;
      continue;
    }
    const open: TaskNode[] = [];
    const openGaps: string[][] = [];
    b.items.forEach((it, k) => {
      if (!it.checked) {
        open.push(it);
        openGaps.push(b.gaps[k] ?? []);
      }
    });
    collectedChecked.push(...checked);
    if (open.length > 0) {
      b.items = open;
      b.gaps = openGaps;
      i++;
    } else {
      removeBlockCleanly(blocks, i);
    }
  }

  // Pass 3: consolidate all remaining Completed folds + newly checked tasks into one bottom fold.
  const foldRefs = blocks.filter((b): b is Extract<MdBlock, { kind: 'completedFold' }> => b.kind === 'completedFold');
  if (foldRefs.length > 0) {
    const targetFold = foldRefs[foldRefs.length - 1]!;
    const fromEarlier: TaskNode[] = [];
    for (let k = 0; k < foldRefs.length - 1; k++) {
      const earlier = foldRefs[k]!;
      const inner = parseMdBlocks(earlier.body, 0);
      for (let j = inner.length - 1; j >= 0; j--) {
        const ib = inner[j]!;
        if (ib.kind !== 'taskList') continue;
        fromEarlier.unshift(...ib.items);
        removeBlockCleanly(inner, j);
      }
      const stillHasContent = inner.some((ib) => ib.kind !== 'blank');
      if (stillHasContent) {
        earlier.body = renderMdBlocks(inner);
      } else {
        const idx = blocks.indexOf(earlier);
        if (idx >= 0) removeBlockCleanly(blocks, idx);
      }
    }
    const toPrepend = [...fromEarlier, ...collectedChecked];
    if (toPrepend.length > 0) {
      targetFold.body = prependTasksToFoldBody(targetFold.body, toPrepend);
    }
    if (hadTaskBelowLastFold) {
      const curIdx = blocks.indexOf(targetFold);
      if (curIdx >= 0) {
        removeBlockCleanly(blocks, curIdx);
        insertFoldAtBottom(blocks, targetFold);
      }
    }
  } else if (collectedChecked.length > 0) {
    const foldBlock: MdBlock = {
      kind: 'completedFold',
      header: `> [!fold|${COMPLETED_FOLD_META}]+ ${completedTitle}`,
      body: renderTaskListBlock(collectedChecked, collectedChecked.map(() => [])),
      start: 0,
      end: 0,
    };
    insertFoldAtBottom(blocks, foldBlock);
  }

  return renderMdBlocks(blocks);
}

export function sortGroupedCompletedFolds(body: string, completedTitle: string): string {
  return sortGroupedCompletedFoldsInLines(body.split(/\r?\n/), completedTitle).join('\n');
}

/**
 * Append a new unchecked task line to the end of a body (or right ahead of a
 * trailing Completed fold so newly added open tasks stay above Completed). If
 * the body doesn't already end with a blank line, one is inserted so the task
 * doesn't fuse with the previous paragraph.
 */
export function appendTaskToBody(body: string, text: string): string {
  const clean = text.trim();
  if (!clean) return body;
  const line = `- [ ] ${clean}`;
  if (!body) return line;
  const trimmed = body.replace(/\s+$/, '');
  const blocks = parseMdBlocks(trimmed.split(/\r?\n/), 0);
  const bottomIdx = bottomFoldInsertIdx(blocks);
  if (bottomIdx > 0 && blocks[bottomIdx - 1]!.kind === 'completedFold') {
    const foldIdx = bottomIdx - 1;
    const prevIdx = prevNonBlankIdx(blocks, foldIdx);
    const newItem: TaskNode = { head: line, rest: [], checked: false, line: -1 };
    if (prevIdx >= 0 && blocks[prevIdx]!.kind === 'taskList') {
      const prevList = blocks[prevIdx]! as Extract<MdBlock, { kind: 'taskList' }>;
      prevList.items.push(newItem);
      prevList.gaps.push([]);
    } else {
      const freshList: MdBlock = { kind: 'taskList', items: [newItem], gaps: [[]], start: 0, end: 0 };
      if (foldIdx === 0) {
        blocks.splice(0, 0, freshList, { kind: 'blank', lines: [''], start: 0, end: 0 });
      } else {
        const hasBlankBefore = blocks[foldIdx - 1]!.kind === 'blank';
        blocks.splice(
          foldIdx,
          0,
          ...(hasBlankBefore ? [] : [{ kind: 'blank' as const, lines: [''], start: 0, end: 0 }]),
          freshList,
          { kind: 'blank', lines: [''], start: 0, end: 0 },
        );
      }
    }
    return `${renderMdBlocks(blocks).join('\n')}\n`;
  }
  // If the last non-empty line is already a task, just append another
  // task line directly - keeps the list contiguous.
  const lastNewline = trimmed.lastIndexOf('\n');
  const lastLine = lastNewline === -1 ? trimmed : trimmed.slice(lastNewline + 1);
  if (TASK_LINE.test(lastLine)) {
    return `${trimmed}\n${line}\n`;
  }
  return `${trimmed}\n\n${line}\n`;
}
