/**
 * A `dir` decoration on each block from its own first letter (textDirection.ts).
 * `unicode-bidi: plaintext` leaves CSS `direction` on the app language, so block
 * chrome and WebKit's caret and typing (bug 71189) follow that, not the text.
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { firstLetter, letterDirection, listNumerals, writesPersian, type TextDirection } from './textDirection';

// Textblocks get `dir` for WebKit caret motion (#1121) and inline punctuation;
// top-level lists, quotes, callouts, table headers and footnotes get `dir` so
// chrome sits on the reading side. Nested lists and task items inherit their
// outer list's side so markers and checkboxes form one column (#1427).
const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);
const DIRECTED = new Set([
  'paragraph',
  'heading',
  'calloutTitle',
  'bulletList',
  'orderedList',
  'taskList',
  'blockquote',
  'callout',
  'tableHeader',
  'footnotes',
  'footnote',
]);

/**
 * The first letter of a block's text. Code does not count: it is always
 * shown left-to-right and isolated (index.css), so the paragraph's own
 * direction skips it too.
 */
function firstLetterIn(node: PMNode): string | null {
  if (node.isText) {
    return node.marks.some((m) => m.type.name === 'code') ? null : firstLetter(node.text ?? '');
  }
  if (node.type.name === 'codeBlock') return null;
  if (node.type.name === 'wikiLink') {
    const label = (node.attrs['label'] || node.attrs['target'] || '') as string;
    return firstLetter(label);
  }
  if (node.type.name === 'inlineBadge') {
    const label = (node.attrs['label'] || '') as string;
    return firstLetter(label);
  }
  for (let i = 0; i < node.childCount; i++) {
    const letter = firstLetterIn(node.child(i));
    if (letter) return letter;
  }
  return null;
}

/** Direction of a block node from its first non-code letter, or null when it has none. */
export function nodeDirection(node: PMNode): TextDirection | null {
  const letter = firstLetterIn(node);
  return letter ? letterDirection(letter) : null;
}

/** Direction of the document's opening block, or null when it has no strong letter. */
export function firstBlockDirection(doc: PMNode): TextDirection | null {
  const first = doc.firstChild;
  return first ? nodeDirection(first) : null;
}

function notePersian(doc: PMNode): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found) return false;
    if (node.isText && writesPersian(node.text ?? '')) found = true;
    return !found;
  });
  return found;
}

/**
 * `persian` is null until a list needed it: most notes never pay for the
 * scan, and a note that never asked has no digits to change when it flips.
 */
type DirectionState = { decorations: DecorationSet; persian: boolean | null };

type DirSpec = { dir?: string; numerals?: string };

/** The direction attributes for one DIRECTED node, or null when it has no
 *  own attributes to apply (it then inherits its container or the app
 *  language). Nested lists inherit the outer list's direction so sub-items stay
 *  indented on the same edge; a nested ordered list under an RTL list still
 *  counts in Persian digits when it writes Persian. */
function nodeDirectionAttrs(
  node: PMNode,
  isPersian: () => boolean,
  outerListDir: TextDirection | null = null,
): Record<string, string> | null {
  const isList = LIST_TYPES.has(node.type.name);
  if (isList && outerListDir) {
    if (node.type.name === 'orderedList' && outerListDir === 'rtl') {
      const letter = firstLetterIn(node);
      if (letter && listNumerals(letter, () => node.textContent, isPersian)) {
        return { 'data-numerals': 'persian' };
      }
    }
    return null;
  }
  const letter = firstLetterIn(node);
  if (!letter) return null;
  const dir = letterDirection(letter);
  const attrs: Record<string, string> = { dir };
  if (node.type.name === 'orderedList' && dir === 'rtl' && listNumerals(letter, () => node.textContent, isPersian)) {
    attrs['data-numerals'] = 'persian';
  }
  return attrs;
}

/** The decorations for one node and everything inside it, at `base`. */
function decorate(
  node: PMNode,
  base: number,
  out: Decoration[],
  isPersian: () => boolean,
  inheritedListDir: TextDirection | null = null,
): void {
  let activeListDir = inheritedListDir;
  if (DIRECTED.has(node.type.name)) {
    const attrs = nodeDirectionAttrs(node, isPersian, activeListDir);
    if (attrs) {
      const spec: DirSpec = { dir: attrs.dir, numerals: attrs['data-numerals'] };
      out.push(Decoration.node(base, base + node.nodeSize, attrs, spec));
      if (LIST_TYPES.has(node.type.name) && (attrs.dir === 'rtl' || attrs.dir === 'ltr')) {
        activeListDir = attrs.dir;
      }
    }
  }
  // No block that takes a direction lives inside a textblock or an atom.
  if (node.isTextblock || node.isAtom) return;
  let offset = base + 1;
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    decorate(child, offset, out, isPersian, activeListDir);
    offset += child.nodeSize;
  }
}

function outerListDirectionAt(doc: PMNode, pos: number): TextDirection | null {
  const $pos = doc.resolve(pos);
  for (let depth = 1; depth <= $pos.depth; depth++) {
    const ancestor = $pos.node(depth);
    if (LIST_TYPES.has(ancestor.type.name)) return nodeDirection(ancestor);
  }
  return null;
}

function build(doc: PMNode): DirectionState {
  const out: Decoration[] = [];
  let persian: boolean | null = null;
  const isPersian = () => (persian ??= notePersian(doc));
  doc.forEach((node, offset) => decorate(node, offset, out, isPersian));
  return { decorations: DecorationSet.create(doc, out), persian };
}

/** The ranges an edit touched in `tr.doc`, widened by 1 on each side so joins
 *  and splits include the neighboring boundary node. */
export function touchedRanges(tr: Transaction): [number, number][] {
  const max = tr.doc.content.size;
  const out: [number, number][] = [];
  tr.steps.forEach((step, index) => {
    const rest = tr.mapping.slice(index + 1);
    const ranges: [number, number][] = [];
    tr.mapping.maps[index]?.forEach((_oldStart, _oldEnd, newStart, newEnd) => ranges.push([newStart, newEnd]));
    // A mark or attribute step moves nothing, so its map is empty, yet
    // inline code changes which letter comes first: take its own range.
    if (!ranges.length) {
      const { from, to, pos } = step as { from?: number; to?: number; pos?: number };
      if (typeof from === 'number') ranges.push([from, to ?? from]);
      else if (typeof pos === 'number') ranges.push([pos, pos]);
    }
    for (const [start, end] of ranges) {
      out.push([Math.max(0, rest.map(start, -1) - 1), Math.min(max, rest.map(end, 1) + 1)]);
    }
  });
  return out;
}

/** Every DIRECTED block whose span intersects a touched range, without
 *  descending into untouched sibling items of a large list or into inline
 *  children of a textblock. */
function touchedDirectedNodes(tr: Transaction): Map<number, PMNode> {
  const doc = tr.doc;
  const touched = new Map<number, PMNode>();
  for (const [from, to] of touchedRanges(tr)) {
    doc.nodesBetween(from, to, (node, pos) => {
      if (DIRECTED.has(node.type.name)) touched.set(pos, node);
      return !node.isTextblock && !node.isAtom;
    });
  }
  return touched;
}

/** True when `node` or any non-inline descendant matches `pred`. */
export function blockContains(node: PMNode, pred: (n: PMNode) => boolean): boolean {
  if (pred(node)) return true;
  if (node.isTextblock || node.isAtom) return false;
  let found = false;
  node.descendants((child) => {
    if (found) return false;
    if (pred(child)) {
      found = true;
      return false;
    }
    return !child.isTextblock && !child.isAtom;
  });
  return found;
}

/** True when any step of `tr` touched a top-level block matching `pred`,
 *  either before or after the step (so deletions and replacements count too). */
export function touchesTopBlock(tr: Transaction, pred: (node: PMNode) => boolean): boolean {
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i]!;
    const before = tr.docs[i]!;
    const after = tr.docs[i + 1] ?? tr.doc;
    const oldRanges: [number, number][] = [];
    const newRanges: [number, number][] = [];
    tr.mapping.maps[i]?.forEach((oldStart, oldEnd, newStart, newEnd) => {
      oldRanges.push([oldStart, oldEnd]);
      newRanges.push([newStart, newEnd]);
    });
    if (!oldRanges.length) {
      const { from, to, pos } = step as { from?: number; to?: number; pos?: number };
      const range: [number, number] | null = typeof from === 'number'
        ? [from, to ?? from]
        : typeof pos === 'number'
          ? [pos, pos]
          : null;
      if (!range) return true;
      oldRanges.push(range);
      newRanges.push(range);
    }
    const hit = (doc: PMNode, ranges: [number, number][]) => {
      let found = false;
      for (const [start, end] of ranges) {
        const from = Math.max(0, start - 1);
        const to = Math.min(doc.content.size, end + 1);
        doc.nodesBetween(from, to, (node) => {
          if (pred(node)) found = true;
          return false;
        });
        if (found) return true;
      }
      return false;
    };
    if (hit(before, oldRanges) || hit(after, newRanges)) return true;
  }
  return false;
}

// An edit recomputes only the blocks it touched: a full pass over 2,000 short
// lists took 10 ms, on every key. A full pass runs only when the note starts or
// stops writing Persian, which changes the digits of lists the edit did not touch.
function update(tr: Transaction, state: DirectionState): DirectionState {
  if (!tr.docChanged) return state;
  if (state.persian !== null && notePersian(tr.doc) !== state.persian) return build(tr.doc);
  let persian = state.persian;
  const isPersian = () => (persian ??= notePersian(tr.doc));
  let decorations = state.decorations.map(tr.mapping, tr.doc);
  const added: Decoration[] = [];
  const rebuiltSpans: [number, number][] = [];
  for (const [pos, node] of touchedDirectedNodes(tr)) {
    if (rebuiltSpans.some(([from, to]) => pos >= from && pos < to)) continue;
    const end = pos + node.nodeSize;
    // Match only this container's own decoration (and any split-stretched
    // artifact sharing its exact start or end), leaving untouched nested
    // decorations intact unless a top-level list flipped direction.
    const existing = decorations.find(pos, end).filter((d) => d.from === pos || d.to === end);
    const outerListDir = LIST_TYPES.has(node.type.name) ? outerListDirectionAt(tr.doc, pos) : null;
    const attrs = nodeDirectionAttrs(node, isPersian, outerListDir);
    const prevDir = existing.length === 1 && existing[0]!.from === pos && existing[0]!.to === end
      ? (existing[0]!.spec as DirSpec | undefined)?.dir
      : undefined;
    // Mid-composition commits briefly clear preedit text before inserting
    // the committed character (`deleteCompositionText` -> `insertFromComposition`).
    // Keep existing `dir` on both lists and textblocks through that empty step.
    if (!attrs && tr.getMeta('composition')) continue;
    // When a top-level list's direction changes (or appears/disappears), rebuild
    // its subtree so nested ordered lists refresh Persian numeral flags too.
    if (LIST_TYPES.has(node.type.name) && !outerListDir && prevDir !== attrs?.dir) {
      const allInside = decorations.find(pos, end).filter((d) => d.from >= pos && d.to <= end);
      if (allInside.length) decorations = decorations.remove(allInside);
      decorate(node, pos, added, isPersian, null);
      rebuiltSpans.push([pos, end]);
      continue;
    }
    if (!attrs) {
      if (existing.length) decorations = decorations.remove(existing);
      continue;
    }
    if (existing.length === 1 && existing[0]!.from === pos && existing[0]!.to === end) {
      const spec = existing[0]!.spec as DirSpec | undefined;
      if (spec?.dir === attrs.dir && spec?.numerals === attrs['data-numerals']) continue;
    }
    if (existing.length) decorations = decorations.remove(existing);
    const spec: DirSpec = { dir: attrs.dir, numerals: attrs['data-numerals'] };
    added.push(Decoration.node(pos, end, attrs, spec));
  }
  if (!added.length) return { decorations, persian };
  // In document order: add() given an unsorted list dropped a decoration
  // from a set that already held others (prosemirror-view 1.42).
  added.sort((a, b) => a.from - b.from);
  return { decorations: decorations.add(tr.doc, added), persian };
}

const directionKey = new PluginKey<DirectionState>('blockDirection');

export const BlockDirection = Extension.create({
  name: 'blockDirection',

  addProseMirrorPlugins() {
    return [
      new Plugin<DirectionState>({
        key: directionKey,
        state: {
          init: (_config, state) => build(state.doc),
          apply: (tr, current) => update(tr, current),
        },
        props: {
          decorations: (state) => directionKey.getState(state)?.decorations,
        },
      }),
    ];
  },
});

/** The full pass, for the tests. */
export function directionDecorations(doc: PMNode): DecorationSet {
  return build(doc).decorations;
}
