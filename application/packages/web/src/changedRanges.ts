import type { Transaction } from '@tiptap/pm/state';
import type { Step } from '@tiptap/pm/transform';
import type { Decoration, DecorationSet } from '@tiptap/pm/view';

function isReplaceStep(step: Step): boolean {
  return 'slice' in step && 'from' in step;
}

function isMarkStep(step: Step): step is Step & { from: number; to: number } {
  return 'mark' in step && 'from' in step && 'to' in step && typeof step.from === 'number' && typeof step.to === 'number';
}

/** A step's kind from its fields: `instanceof` fails when a test loads the transform module twice. */
export function stepKind(step: Step): 'replace' | 'mark' | 'other' {
  return isReplaceStep(step) ? 'replace' : isMarkStep(step) ? 'mark' : 'other';
}

/**
 * The document ranges a change wrote, in the final document, for plugins that
 * redo only what it touched. Null when a step has no range to report (an
 * attribute step), so the caller redoes everything. `marks: false` skips mark steps.
 */
export function changedRanges(tr: Transaction, { marks = true }: { marks?: boolean } = {}): [number, number][] | null {
  const out: [number, number][] = [];
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i]!;
    if (isReplaceStep(step)) {
      const rest = tr.mapping.slice(i + 1);
      step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        out.push([rest.map(newStart, -1), rest.map(newEnd, 1)]);
      });
    } else if (isMarkStep(step)) {
      if (!marks) continue;
      const rest = tr.mapping.slice(i + 1);
      out.push([rest.map(step.from, -1), rest.map(step.to, 1)]);
    } else {
      return null;
    }
  }
  return out;
}

/** `changedRanges` over a run of transactions, as `appendTransaction` gets
 * them, in the last one's document; null as soon as one has none to report. */
export function writtenRanges(trs: readonly Transaction[]): [number, number][] | null {
  const out: [number, number][] = [];
  for (let i = 0; i < trs.length; i++) {
    const tr = trs[i]!;
    if (!tr.docChanged) continue;
    const own = changedRanges(tr);
    if (!own) return null;
    const later = trs.slice(i + 1);
    for (const [from, to] of own) {
      out.push([later.reduce((p, t) => t.mapping.map(p, -1), from), later.reduce((p, t) => t.mapping.map(p, 1), to)]);
    }
  }
  return out;
}

/**
 * A decoration set whose decorations each sit inside one text block, after a
 * change: the text blocks the change touched are decorated again, whole, by
 * `decorate(from, to)`, and the rest are mapped. Null when the change has no
 * ranges to report; the caller then rebuilds the set.
 */
export function redecorateTextblocks(
  tr: Transaction,
  prev: DecorationSet,
  decorate: (from: number, to: number) => Decoration[],
): DecorationSet | null {
  const ranges = changedRanges(tr);
  if (!ranges) return null;
  const { doc } = tr;
  const size = doc.content.size;
  let next = prev.map(tr.mapping, doc);
  for (const [from, to] of ranges) {
    // Out to the edges of the text blocks at both ends.
    const $from = doc.resolve(Math.max(0, Math.min(from, size)));
    const $to = doc.resolve(Math.max(0, Math.min(to, size)));
    const start = $from.parent.isTextblock ? $from.start() : $from.pos;
    const end = $to.parent.isTextblock ? $to.end() : $to.pos;
    next = next.remove(next.find(start, end));
    next = next.add(doc, decorate(start, end));
  }
  return next;
}
