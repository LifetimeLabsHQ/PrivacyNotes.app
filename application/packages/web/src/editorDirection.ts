/**
 * Direction for every block whose own text sets its reading direction:
 * paragraphs, headings, callout titles, lists (the bullet, the number), tasks
 * (the checkbox), quotes (the bar), callouts (the icon and the fold caret) and
 * the footnotes (their numbers).
 *
 * `unicode-bidi: plaintext` (index.css) turns a paragraph's rendered text the
 * way its letters read, but it does not change the element's CSS `direction`,
 * which stays on the app language:
 * - Block chrome beside the text (bullets, numbers, checkboxes, quote bar,
 *   callout icon) followed the app language instead of the text (GitHub #725).
 * - WebKit (Linux WebKitGTK, Safari, macOS and iOS apps) moves the caret and
 *   inserts characters by the block's CSS `direction`, not by `plaintext`
 *   (WebKit bug 71189, GitHub #1121), so typing Arabic in an English app or
 *   English in an Arabic app ran arrow keys and new letters backwards.
 *
 * This plugin gives each directed block a `dir` decoration from its own first
 * letter (textDirection.ts). Decorations only: nothing is stored, and the
 * markdown does not change. A block with no letter yet (an empty paragraph or
 * new list) gets no `dir` and inherits its container or the app language until
 * the first letter is typed. An ordered list in Arabic script that writes
 * Persian also counts in Persian digits (`listNumerals`, `data-numerals` in
 * index.css).
 *
 * An edit recomputes only the blocks it touched: a full pass over a note of
 * 2,000 short lists took 10 ms, on every key. A full pass runs only when the
 * note starts or stops writing Persian, which changes the digits of lists the
 * edit did not touch.
 * Spec: docs/internal/design/patterns/061-070.md (section 67)
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { firstLetter, letterDirection, listNumerals, writesPersian } from './textDirection';

// Textblocks (paragraph, heading, calloutTitle) get `dir` so WebKit's caret
// follows the line's own direction (GitHub #1121). Container blocks get `dir`
// so their chrome sits on the reading side (GitHub #725). A task item turns on
// its own as well: it is a row with no list gutter, so an English task in a
// Persian checklist keeps its checkbox beside its text. A bullet or number
// keeps the list's side, which its gutter is on.
const DIRECTED = new Set([
  'paragraph',
  'heading',
  'calloutTitle',
  'bulletList',
  'orderedList',
  'taskList',
  'taskItem',
  'blockquote',
  'callout',
  'footnotes',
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
  for (let i = 0; i < node.childCount; i++) {
    const letter = firstLetterIn(node.child(i));
    if (letter) return letter;
  }
  return null;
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

type DirSpec = { dir: string; numerals?: string };

/** Compute the direction attributes for a single DIRECTED node, or null when
 *  it has no letter yet. */
function nodeDirectionAttrs(node: PMNode, isPersian: () => boolean): Record<string, string> | null {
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
function decorate(node: PMNode, base: number, out: Decoration[], isPersian: () => boolean): void {
  const visit = (child: PMNode, pos: number): boolean => {
    if (DIRECTED.has(child.type.name)) {
      const attrs = nodeDirectionAttrs(child, isPersian);
      if (attrs) {
        const spec: DirSpec = { dir: attrs.dir!, numerals: attrs['data-numerals'] };
        out.push(Decoration.node(pos, pos + child.nodeSize, attrs, spec));
      }
    }
    // No block that takes a direction lives inside a textblock or an atom.
    return !child.isTextblock && !child.isAtom;
  };
  if (visit(node, base)) node.descendants((child, pos) => visit(child, base + 1 + pos));
}

function build(doc: PMNode): DirectionState {
  const out: Decoration[] = [];
  let persian: boolean | null = null;
  const isPersian = () => (persian ??= notePersian(doc));
  doc.forEach((node, offset) => decorate(node, offset, out, isPersian));
  return { decorations: DecorationSet.create(doc, out), persian };
}

/** The ranges an edit touched in `tr.doc`, widened by 1 on each side so joins
 *  and splits include the neighbouring boundary node. */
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

function update(tr: Transaction, state: DirectionState): DirectionState {
  if (!tr.docChanged) return state;
  if (state.persian !== null && notePersian(tr.doc) !== state.persian) return build(tr.doc);
  let persian = state.persian;
  const isPersian = () => (persian ??= notePersian(tr.doc));
  let decorations = state.decorations.map(tr.mapping, tr.doc);
  const added: Decoration[] = [];
  for (const [pos, node] of touchedDirectedNodes(tr)) {
    const end = pos + node.nodeSize;
    // Match only this container's own decoration (and any split-stretched
    // artifact sharing its exact start or end), leaving untouched nested list
    // and taskItem decorations intact (their boundaries lie strictly inside).
    const existing = decorations.find(pos, end).filter((d) => d.from === pos || d.to === end);
    const attrs = nodeDirectionAttrs(node, isPersian);
    if (!attrs) {
      // Mid-composition commits briefly clear preedit text before inserting
      // the committed character (`deleteCompositionText` -> `insertFromComposition`).
      // Keep the existing `dir` during that transient empty step so WebKit
      // does not tear down and rebuild bidi layout mid-commit (#1102).
      if (existing.length && !tr.getMeta('composition')) decorations = decorations.remove(existing);
      continue;
    }
    if (existing.length === 1 && existing[0]!.from === pos && existing[0]!.to === end) {
      const spec = existing[0]!.spec as DirSpec | undefined;
      if (spec?.dir === attrs.dir && spec?.numerals === attrs['data-numerals']) continue;
    }
    if (existing.length) decorations = decorations.remove(existing);
    const spec: DirSpec = { dir: attrs.dir!, numerals: attrs['data-numerals'] };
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
