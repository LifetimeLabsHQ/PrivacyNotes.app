/**
 * The conservative three-way line merge of a markdown note body: when this
 * device and the server both changed the body since the last sync, the two
 * edits are combined only when they touch separate lines with at least one
 * unchanged line between them and no markdown block (code fence, table, math
 * block, HTML block or inline HTML over lines, callout, footnote definition,
 * front matter) could be read differently afterwards. Anything less
 * certain returns a reason instead of a body, and the caller opens the
 * conflict dialog. A wrong merge loses words silently; a refused merge only
 * asks the person, so every doubt refuses.
 *
 * Pure: no DOM, no database, no note text in any result but the merged body.
 */
import { diffArrays } from 'diff';
import { BASE_BODY_MAX_CHARS } from './noteMerge';
import { scanFootnotes } from './footnoteScan';
import { FENCE_LINE } from './markdownFence';
import { analyze, cellCount, lineTags, opensInlineSpecial, type Block, type Doc, type Table } from './bodyMergeMarkdown';

export const BODY_MERGE_MAX_CHARS = BASE_BODY_MAX_CHARS;
export const BODY_MERGE_MAX_LINES = 10_000;
const BODY_MERGE_MAX_EDITS = 4_000;
const BODY_MERGE_TIMEOUT_MS = 150;

export type BodyMergeBailReason =
  | 'size-cap'
  | 'line-cap'
  | 'edit-cap'
  | 'line-ending-mismatch'
  | 'overlap'
  | 'adjacent'
  | 'markdown-fence'
  | 'markdown-table'
  | 'markdown-math'
  | 'markdown-html'
  | 'markdown-container'
  | 'markdown-frontmatter';

export type BodyMergeResult =
  | { ok: true; body: string }
  | { ok: false; reason: BodyMergeBailReason };

/** One side's change: base lines `[baseStart, baseEnd)` became `lines`, which start at `sideStart` on that side. */
type Hunk = { baseStart: number; baseEnd: number; sideStart: number; lines: string[] };

/** A side's hunks, and where each unchanged base line sits on that side (-1 when the side changed it). */
type SideDiff = { hunks: Hunk[]; baseToSide: Int32Array };

const BASE = 0;
const LOCAL = 1;
const REMOTE = 2;

/** The merged lines, and for each one where it came from. */
type Merged = {
  lines: string[];
  src: number[];
  idx: number[];
  /** For a hunk both sides made identically, the remote line too; else -1. */
  alt: number[];
  baseToMerged: Int32Array;
};

export function mergeBodyThreeWay(base: string, local: string, remote: string): BodyMergeResult {
  if (local === remote) return { ok: true, body: local };
  if (local === base) return { ok: true, body: remote };
  if (remote === base) return { ok: true, body: local };

  if (base.length > BODY_MERGE_MAX_CHARS || local.length > BODY_MERGE_MAX_CHARS || remote.length > BODY_MERGE_MAX_CHARS) {
    return bail('size-cap');
  }
  if (!sameLineEndings([base, local, remote])) return bail('line-ending-mismatch');

  const baseLines = splitLines(base);
  const localLines = splitLines(local);
  const remoteLines = splitLines(remote);
  if (Math.max(baseLines.length, localLines.length, remoteLines.length) > BODY_MERGE_MAX_LINES) return bail('line-cap');

  const deadline = performance.now() + BODY_MERGE_TIMEOUT_MS;
  const l = diffSide(baseLines, localLines, deadline);
  if (!l) return bail('edit-cap');
  const r = diffSide(baseLines, remoteLines, deadline);
  if (!r) return bail('edit-cap');

  const merged = mergeHunks(baseLines, l.hunks, r.hunks);
  if (typeof merged === 'string') return bail(merged);
  // Only the last line may lack its newline; anything else would glue two lines together.
  for (let i = 0; i < merged.lines.length - 1; i++) {
    if (!merged.lines[i]!.endsWith('\n')) return bail('overlap');
  }

  const hazard = structuralHazard(
    { lines: baseLines, doc: analyze(baseLines, 0, deadline) },
    { lines: localLines, doc: analyze(localLines, 0, deadline), diff: l },
    { lines: remoteLines, doc: analyze(remoteLines, 0, deadline), diff: r },
    merged, deadline,
  );
  if (performance.now() > deadline) return bail('edit-cap');
  if (hazard) return bail(hazard);
  return { ok: true, body: merged.lines.join('') };
}

function bail(reason: BodyMergeBailReason): BodyMergeResult {
  return { ok: false, reason };
}

/** No bare CR, no CRLF mixed with LF in one body, and not CRLF on one side and LF on another. */
function sameLineEndings(bodies: string[]): boolean {
  let crlf = false;
  let lf = false;
  for (const s of bodies) {
    if (/\r(?!\n)/.test(s)) return false;
    const hasCrlf = /\r\n/.test(s);
    const hasLf = /(?<!\r)\n/.test(s);
    if (hasCrlf && hasLf) return false;
    crlf ||= hasCrlf;
    lf ||= hasLf;
  }
  return !(crlf && lf);
}

/** Lines with their newline kept, so joining them gives the body back exactly. */
function splitLines(s: string): string[] {
  return s.match(/[^\n]*\n|[^\n]+/g) ?? [];
}

function diffSide(baseLines: string[], sideLines: string[], deadline: number): SideDiff | null {
  const changes = diffArrays(baseLines, sideLines, { maxEditLength: BODY_MERGE_MAX_EDITS, timeout: Math.max(0, deadline - performance.now()) });
  if (!changes) return null;
  const hunks: Hunk[] = [];
  const baseToSide = new Int32Array(baseLines.length).fill(-1);
  let b = 0;
  let s = 0;
  let open: Hunk | null = null;
  for (const c of changes) {
    const n = c.value.length;
    if (c.added || c.removed) {
      open ??= { baseStart: b, baseEnd: b, sideStart: s, lines: [] };
      if (c.added) {
        for (const line of c.value) open.lines.push(line);
        s += n;
      } else {
        b += n;
        open.baseEnd = b;
      }
      continue;
    }
    if (open) hunks.push(open);
    open = null;
    for (let k = 0; k < n; k++) baseToSide[b + k] = s + k;
    b += n;
    s += n;
  }
  if (open) hunks.push(open);
  return { hunks, baseToSide };
}

function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

/** The diff3 walk: each side's hunks in base order, refusing any two that overlap or meet with no unchanged line between. */
function mergeHunks(baseLines: string[], local: Hunk[], remote: Hunk[]): Merged | BodyMergeBailReason {
  const m: Merged = { lines: [], src: [], idx: [], alt: [], baseToMerged: new Int32Array(baseLines.length).fill(-1) };
  let cursor = 0;
  const emitBase = (end: number) => {
    for (; cursor < end; cursor++) {
      m.baseToMerged[cursor] = m.lines.length;
      m.lines.push(baseLines[cursor]!);
      m.src.push(BASE);
      m.idx.push(cursor);
      m.alt.push(-1);
    }
  };
  const emitHunk = (h: Hunk, src: number, twin?: Hunk) => {
    emitBase(h.baseStart);
    h.lines.forEach((line, k) => {
      m.lines.push(line);
      m.src.push(src);
      m.idx.push(h.sideStart + k);
      m.alt.push(twin ? twin.sideStart + k : -1);
    });
    cursor = h.baseEnd;
  };

  let li = 0;
  let ri = 0;
  while (li < local.length || ri < remote.length) {
    const l = local[li];
    const r = remote[ri];
    if (l && r) {
      if (l.baseStart === r.baseStart && l.baseEnd === r.baseEnd && sameLines(l.lines, r.lines)) {
        emitHunk(l, LOCAL, r);
        li++;
        ri++;
        continue;
      }
      if (l.baseStart === l.baseEnd && r.baseStart === r.baseEnd && l.baseStart === r.baseStart) return 'overlap';
      if (l.baseStart < r.baseEnd && r.baseStart < l.baseEnd) return 'overlap';
      if (l.baseEnd === r.baseStart || r.baseEnd === l.baseStart) return 'adjacent';
      if (l.baseStart < r.baseStart) {
        emitHunk(l, LOCAL);
        li++;
      } else {
        emitHunk(r, REMOTE);
        ri++;
      }
    } else if (l) {
      emitHunk(l, LOCAL);
      li++;
    } else if (r) {
      emitHunk(r, REMOTE);
      ri++;
    }
  }
  emitBase(baseLines.length);
  return m;
}

type Side = { lines: string[]; doc: Doc; diff: SideDiff };

/** A hunk that changes anything at or after base line `p`. */
function atOrAfter(h: Hunk, p: number): boolean {
  return h.baseEnd > p || h.baseStart >= p;
}

/** A hunk that changes the block `[start, end)` or the line on either side of it. */
function touchesBlock(h: Hunk, b: Block): boolean {
  return h.baseStart <= b.end && h.baseEnd >= b.start;
}

/** A hunk strictly inside `[start, end)`: an insertion between two of its lines, or a change of one of them. */
function inside(h: Hunk, start: number, end: number): boolean {
  if (h.baseStart === h.baseEnd) return start < h.baseStart && h.baseStart < end;
  return h.baseStart < end && h.baseEnd > start;
}

/** The first base line of a hunk that removes or writes a line `isDelimiter` matches, or null. */
function firstDelimiterChange(base: Doc, side: Side, isDelimiter: (stripped: string) => boolean): number | null {
  for (const h of side.diff.hunks) {
    for (let k = h.baseStart; k < h.baseEnd; k++) {
      if (isDelimiter(base.strip[k]!)) return h.baseStart;
    }
    for (let k = 0; k < h.lines.length; k++) {
      if (isDelimiter(side.doc.strip[h.sideStart + k]!)) return h.baseStart;
    }
  }
  return null;
}

/** Whether one side moved a delimiter while the other changed anything from there on. */
function delimiterRace(base: Doc, local: Side, remote: Side, isDelimiter: (stripped: string) => boolean): boolean {
  const l = firstDelimiterChange(base, local, isDelimiter);
  if (l !== null && remote.diff.hunks.some((h) => atOrAfter(h, l))) return true;
  const r = firstDelimiterChange(base, remote, isDelimiter);
  return r !== null && local.diff.hunks.some((h) => atOrAfter(h, r));
}

/** The first base line of a hunk that removes or writes a callout opener a line without `>` follows, or null. */
function firstCalloutChange(base: Doc, side: Side): number | null {
  for (const h of side.diff.hunks) {
    for (let k = h.baseStart; k < h.baseEnd; k++) if (base.calloutEdge[k]) return h.baseStart;
    for (let k = 0; k < h.lines.length; k++) if (side.doc.calloutEdge[h.sideStart + k]) return h.baseStart;
  }
  return null;
}

const isFenceLine = (s: string) => FENCE_LINE.test(s);
const isMathLine = (s: string) => {
  const t = s.trimEnd();
  return t.startsWith('$$') || t.endsWith('$$');
};

/**
 * The first base line from which one side changed how HTML reads: a hunk
 * that removes or writes a line opening, closing or ending an HTML block, or
 * a tag whose element spans lines; or the last hunk before a line the side
 * kept that moved into or out of an HTML block. Null when none.
 */
function firstHtmlChange(base: Doc, side: Side, deadline: number): number | null {
  const sideDoc = side.doc;
  const marks = (d: Doc, k: number) =>
    d.htmlEdge[k] === 1 || lineTags(d.sig[k]!, d.strip[k]!, deadline).size > 0 || (/^(?:hn)?$/.test(d.sig[k]!) && opensInlineSpecial(d.strip[k]!, deadline));
  let first: number | null = null;
  for (const h of side.diff.hunks) {
    let hit = false;
    for (let k = h.baseStart; k < h.baseEnd && !hit; k++) hit = marks(base, k);
    for (let k = 0; k < h.lines.length && !hit; k++) hit = marks(sideDoc, h.sideStart + k);
    if (hit) {
      first = h.baseStart;
      break;
    }
  }
  for (let k = 0; k < base.sig.length && (first === null || k < first); k++) {
    const at = side.diff.baseToSide[k]!;
    if (at < 0) continue;
    const was = base.sig[k]!;
    const now = sideDoc.sig[at]!;
    if (was === now || !(was.startsWith('h') || now.startsWith('h'))) continue;
    let cause = 0;
    for (const h of side.diff.hunks) if (h.baseStart <= k) cause = h.baseStart;
    return first === null ? cause : Math.min(first, cause);
  }
  return first;
}

function structuralHazard(
  base: { lines: string[]; doc: Doc },
  local: Side,
  remote: Side,
  merged: Merged,
  deadline: number,
): BodyMergeBailReason | null {
  const b = base.doc;
  const l = local.diff.hunks;
  const r = remote.diff.hunks;
  const out = analyze(merged.lines, 0, deadline);
  for (const d of [b, local.doc, remote.doc, out]) {
    if (d.unsure) return d.unsure;
  }

  // A label is local to a draft. Two new sources must not share it.
  if (merged.lines.some((line) => line.includes('[^'))) {
    const labels = ({ lines, doc }: typeof base) => {
      const explicit = new Map<string, string>();
      // Reuse the analyzed fence lengths so shorter runs in code samples stay inside the fence.
      const prose = lines.map((line, i) => doc.sig[i]?.startsWith('f') ? '\n' : line).join('');
      for (const { label, body } of scanFootnotes(prose, { explicitOnly: true }).defs) {
        if (!explicit.has(label)) explicit.set(label, body);
      }
      return explicit;
    };
    const before = labels(base);
    const left = labels(local);
    for (const [label, text] of labels(remote)) {
      if (!before.has(label) && left.has(label) && left.get(label) !== text) return 'markdown-container';
    }
  }

  const moved = (hunks: Hunk[], match: (line: string) => boolean, key = (line: string) => line.trimEnd()) => {
    const removed = new Set<string>();
    for (const h of hunks) {
      for (let i = h.baseStart; i < h.baseEnd; i++) {
        const line = base.lines[i]!.trimEnd();
        if (match(line)) removed.add(key(line));
      }
    }
    const result = new Set<string>();
    for (const h of hunks) for (const line of h.lines) {
      if (removed.has(key(line))) result.add(key(line));
    }
    return result;
  };
  const checkbox = (s: string) => /^\s*(?:[-+*]|\d+[.)])\s+\[[ xX]\]/.test(s);
  const task = (s: string) => s.trim().replace(/\[[ xX]\]/, '[ ]');
  const movedTasks = moved(l, checkbox, task);
  for (const item of moved(r, checkbox, task)) if (movedTasks.has(item)) return 'markdown-container';

  // Front matter.
  const fmMoved = (side: Side) => {
    if (b.fmEnd === null) return side.doc.fmEnd !== null;
    const end = b.fmEnd;
    return side.doc.fmEnd === null || side.diff.hunks.some((h) => h.baseStart === 0 || (h.baseStart <= end && h.baseEnd > end));
  };
  if ((fmMoved(local) && r.length) || (fmMoved(remote) && l.length)) return 'markdown-frontmatter';
  if (b.fmEnd !== null) {
    const end = b.fmEnd + 1;
    if (l.some((h) => inside(h, 0, end)) && r.some((h) => inside(h, 0, end))) return 'markdown-frontmatter';
  }

  // Code fences.
  if (out.unclosedFence && !(b.unclosedFence && local.doc.unclosedFence && remote.doc.unclosedFence)) return 'markdown-fence';
  if (delimiterRace(b, local, remote, isFenceLine)) return 'markdown-fence';

  // Display math.
  if (out.unclosedMath > 0 && (b.unclosedMath === 0 || local.doc.unclosedMath === 0 || remote.doc.unclosedMath === 0)) return 'markdown-math';
  for (const block of b.math) {
    if (l.some((h) => touchesBlock(h, block)) && r.some((h) => touchesBlock(h, block))) return 'markdown-math';
  }
  if (delimiterRace(b, local, remote, isMathLine)) return 'markdown-math';

  // Pipe tables.
  for (const t of b.tables) {
    if (!l.some((h) => touchesBlock(h, t)) || !r.some((h) => touchesBlock(h, t))) continue;
    if (l.some((h) => touchesTableFrame(h, t)) || r.some((h) => touchesTableFrame(h, t))) return 'markdown-table';
    // Colors name rows by position: a row added on one side and removed on the other would move them.
    const keepsRows = (hunks: Hunk[]) => hunks.every((h) => !touchesBlock(h, t) || h.lines.length === h.baseEnd - h.baseStart);
    const left = l.filter((h) => touchesBlock(h, t));
    const right = r.filter((h) => touchesBlock(h, t));
    const row = (line: string) => line.includes('|');
    if (moved(left, row).size || moved(right, row).size) return 'markdown-table';
    const formula = (line: string) => /(?:^|\|)\s*=\s*[^\s|]/.test(line);
    const edits = [...left, ...right];
    if (base.lines.slice(t.start, t.rowsEnd).some(formula) || edits.some((h) => h.lines.some(formula))) {
      // A positional formula needs every edited row to keep a unique, nonempty label.
      if (!keepsRows(edits)) return 'markdown-table';
      const label = (line: string) => line.trim().replace(/^\|/, '').split(/(?<!\\)\|/, 1)[0]!.trim();
      const positions = new Map<string, number>();
      for (let i = t.start + 2; i < t.rowsEnd; i++) {
        const key = label(base.lines[i]!);
        if (key) positions.set(key, positions.has(key) ? -1 : i);
      }
      if (edits.some((h) => h.lines.some((line, i) => positions.get(label(line)) !== h.baseStart + i))) return 'markdown-table';
    }
    if (t.fills && !(keepsRows(l) && keepsRows(r))) return 'markdown-table';
    if (!tableBodyHolds(t, base.lines.length, out, merged)) return 'markdown-table';
  }

  // HTML blocks, and elements whose tags span lines.
  if (out.unclosedHtml && !(b.unclosedHtml && local.doc.unclosedHtml && remote.doc.unclosedHtml)) return 'markdown-html';
  const tags = out.openTags;
  if (tags && !(b.openTags === tags && local.doc.openTags === tags && remote.doc.openTags === tags)) return 'markdown-html';
  for (const block of b.html) {
    if (l.some((h) => touchesBlock(h, block)) && r.some((h) => touchesBlock(h, block))) return 'markdown-html';
  }
  // A callout ends at the first line without `>`, where a quote takes a lazy line: adding or removing the marker moves that line.
  const ce = (side: Side, other: Hunk[]) => {
    const at = firstCalloutChange(b, side);
    return at !== null && other.some((h) => atOrAfter(h, at));
  };
  if (ce(local, r) || ce(remote, l)) return 'markdown-container';

  const lh = firstHtmlChange(b, local, deadline);
  if (lh !== null && r.some((h) => atOrAfter(h, lh))) return 'markdown-html';
  const rh = firstHtmlChange(b, remote, deadline);
  if (rh !== null && l.some((h) => atOrAfter(h, rh))) return 'markdown-html';

  return roleShift(b, local, remote, merged, out);
}

/** A hunk that changes a table's header, delimiter row, marker lines, or the lines that bound it. */
function touchesTableFrame(h: Hunk, t: Table): boolean {
  const covers = (k: number) => h.baseStart <= k && h.baseEnd > k;
  if (covers(t.start) || covers(t.start + 1)) return true;
  if (h.baseStart < t.end && h.baseEnd > t.rowsEnd) return true;
  if (h.baseEnd === t.start) return true;
  if (h.baseStart === h.baseEnd) return h.baseStart === t.start + 1 || (h.baseStart > t.rowsEnd && h.baseStart <= t.end);
  return h.baseStart === t.end;
}

/**
 * After both sides edited a table's body rows: the merged body still reads
 * one table from the same header to the same line the base's rows stopped
 * at (its first marker, or the line that ended it), every row holds a pipe
 * and the table's column count, and a table with cell colors keeps its row
 * count, since the colors name rows by position.
 */
function tableBodyHolds(t: Table, baseLength: number, out: Doc, merged: Merged): boolean {
  const head = merged.baseToMerged[t.start]!;
  const sep = merged.baseToMerged[t.start + 1]!;
  const stop = t.rowsEnd < baseLength ? merged.baseToMerged[t.rowsEnd]! : merged.lines.length;
  if (head < 0 || sep !== head + 1 || stop < 0) return false;
  const table = out.tables.find((x) => x.start === head);
  if (!table || table.cols !== t.cols || table.rowsEnd !== stop) return false;
  for (let m = sep + 1; m < stop; m++) {
    const s = out.strip[m]!;
    if (!/(?:^|[^\\])\|/.test(s) || cellCount(s) !== t.cols) return false;
  }
  return !t.fills || stop - sep - 1 === t.rowsEnd - t.start - 2;
}

function reasonOf(role: string): BodyMergeBailReason {
  if (role.startsWith('F')) return 'markdown-frontmatter';
  if (role.startsWith('f')) return 'markdown-fence';
  if (role.startsWith('m')) return 'markdown-math';
  if (role.startsWith('h')) return 'markdown-html';
  return 'markdown-table';
}

/**
 * The last net: every merged line must play the markdown role it played
 * where it came from. A line only one side changed reads as on that side; a
 * base line both sides kept reads as on the side that changed its
 * surroundings, and a line whose surroundings both sides changed refuses.
 */
function roleShift(b: Doc, local: Side, remote: Side, merged: Merged, out: Doc): BodyMergeBailReason | null {
  for (let m = 0; m < merged.lines.length; m++) {
    const src = merged.src[m]!;
    const idx = merged.idx[m]!;
    let expected: string | null;
    let hint: string;
    if (src === BASE) {
      const sb = b.sig[idx]!;
      const sl = local.doc.sig[local.diff.baseToSide[idx]!] ?? '';
      const sr = remote.doc.sig[remote.diff.baseToSide[idx]!] ?? '';
      expected = sl === sb ? sr : sr === sb || sr === sl ? sl : null;
      hint = sb || sl || sr;
    } else if (src === LOCAL) {
      expected = local.doc.sig[idx]!;
      const alt = merged.alt[m]!;
      if (alt >= 0 && remote.doc.sig[alt] !== expected) expected = null;
      hint = local.doc.sig[idx]! || (alt >= 0 ? remote.doc.sig[alt]! : '');
    } else {
      expected = remote.doc.sig[idx]!;
      hint = expected;
    }
    const actual = out.sig[m]!;
    if (expected !== actual) return reasonOf(hint || actual);
  }
  return null;
}
