import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { stepKind } from './changedRanges';

/**
 * Reading footnotes out of a document: the section, the definitions, the
 * markers and the numbers they show (footnotes.ts draws and repairs them).
 */

export const REF = 'footnoteReference';
export const SECTION = 'footnotes';

/**
 * The section's one attribute, required on purpose: `defaultType` and the content
 * fitter skip a type with a required attribute. Without one, the section (the
 * first allowed type after the first block) became `defaultType`, and TipTap's
 * `clearNodes` threw "Invalid content for node type footnotes" on a list toggle.
 */
export const SECTION_ATTRS = { kind: 'footnotes' };
export const DEF = 'footnote';

/** The section, when the note has one, with its position. */
export function sectionOf(doc: ProseMirrorNode): { node: ProseMirrorNode; pos: number } | null {
  const last = doc.lastChild;
  if (!last || last.type.name !== SECTION) return null;
  return { node: last, pos: doc.content.size - last.nodeSize };
}

export interface DefEntry {
  node: ProseMirrorNode;
  pos: number;
}

/** Every definition in section order. The first one with a label binds. */
export function definitionsOf(doc: ProseMirrorNode): DefEntry[] {
  const section = sectionOf(doc);
  if (!section) return [];
  const out: DefEntry[] = [];
  section.node.forEach((child, offset) => {
    out.push({ node: child, pos: section.pos + 1 + offset });
  });
  return out;
}

interface RefEntry {
  label: string;
  pos: number;
}

function refsIn(node: ProseMirrorNode, base: number, out: RefEntry[]): void {
  node.descendants((child, pos) => {
    if (child.type.name === REF) out.push({ label: child.attrs['label'] as string, pos: base + pos });
    return !child.isLeaf;
  });
}

/** A marker inside `from..to`, or the range reaching the section. */
function holdsFootnotes(doc: ProseMirrorNode, from: number, to: number): boolean {
  const section = sectionOf(doc);
  if (section && to >= section.pos) return true;
  let found = false;
  if (from < to) {
    doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name === REF && pos >= from && pos + node.nodeSize <= to) found = true;
      return !found;
    });
  }
  return found;
}

/**
 * Whether a change can renumber the footnotes or change the section: it adds,
 * removes or relabels a marker, or edits in the section. Any other change keeps
 * the index: the plugin maps its decorations and skips five walks of the note
 * per key. An unknown step kind counts as a change.
 */
export function footnotesTouched(tr: Transaction): boolean {
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i]!;
    const kind = stepKind(step);
    if (kind === 'mark') continue;
    if (kind !== 'replace') return true;
    const before = tr.docs[i]!;
    const after = tr.docs[i + 1] ?? tr.doc;
    let hit = false;
    step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
      hit ||= holdsFootnotes(before, oldStart, oldEnd) || holdsFootnotes(after, newStart, newEnd);
    });
    if (hit) return true;
  }
  return false;
}

export interface FootnoteIndex {
  /** Shown number of each label that a marker uses. */
  numbers: Map<string, number>;
  /** First definition of each label. */
  defs: Map<string, DefEntry>;
  /** Every marker, body first, then those inside definitions. */
  refs: RefEntry[];
  /** First marker of each label. */
  firstRef: Map<string, number>;
}

/**
 * Numbers the markers of the body in order, then the markers inside the
 * definitions in the order those definitions are reached. Each label is
 * visited once, so two definitions that point at each other end the walk.
 */
export function indexFootnotes(doc: ProseMirrorNode): FootnoteIndex {
  const defs = new Map<string, DefEntry>();
  for (const d of definitionsOf(doc)) {
    const label = d.node.attrs['label'] as string;
    if (!defs.has(label)) defs.set(label, d);
  }
  const section = sectionOf(doc);
  const body: RefEntry[] = [];
  doc.forEach((child, offset) => {
    if (child !== section?.node) refsIn(child, offset + 1, body);
  });
  const numbers = new Map<string, number>();
  const firstRef = new Map<string, number>();
  const refs: RefEntry[] = [...body];
  const order: string[] = [];
  const take = (r: RefEntry) => {
    if (!firstRef.has(r.label)) firstRef.set(r.label, r.pos);
    if (defs.has(r.label) && !numbers.has(r.label)) {
      numbers.set(r.label, numbers.size + 1);
      order.push(r.label);
    }
  };
  body.forEach(take);
  for (let i = 0; i < order.length; i++) {
    const d = defs.get(order[i]!)!;
    const inner: RefEntry[] = [];
    refsIn(d.node, d.pos + 1, inner);
    inner.forEach((r) => {
      refs.push(r);
      take(r);
    });
  }
  return { numbers, defs, refs, firstRef };
}
