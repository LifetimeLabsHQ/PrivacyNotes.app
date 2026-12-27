import { diffArrays } from 'diff';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/**
 * The comparison Note history draws between a saved version and the current
 * note, on the parsed documents, never the markdown, so syntax never shows
 * as a change. Same words in a different shape (a bold word, a heading) are
 * a formatting change, not replaced words.
 */

export type NoteDiff = {
  older: DecorationSet;
  current: DecorationSet;
  /** Changed places: a run of changed words, a block, a formatting change. */
  changes: number;
};

/** Past this size of the two documents together (in editor positions,
 *  about one per character), no comparison is drawn: the word lists cost
 *  too much. */
const MAX_COMPARE_CHARS = 400_000;
const MAX_EDIT_LENGTH = 4_000;
const MAX_PAIR_EDITS = 1_000;
const MAX_KEY_CHARS = 2_000_000;
const COMPARE_MS = 200;
const STOP = Symbol('comparison too large');

class CompareBudget {
  edits = MAX_EDIT_LENGTH;
  private chars = MAX_KEY_CHARS;
  private readonly deadline = performance.now() + COMPARE_MS;

  remaining() {
    const ms = this.deadline - performance.now();
    if (ms <= 0) throw STOP;
    return ms;
  }

  private operations = 0;

  checkpoint() {
    if (++this.operations % 128 === 0) this.remaining();
  }

  compare = (left: string, right: string) => {
    this.checkpoint();
    return left === right;
  };

  // A pre-order sequence with child counts records the shape without
  // materializing the entire subtree in one call to node.toJSON().
  key(root: PMNode, charge: boolean) {
    this.remaining();
    let available = charge ? this.chars : MAX_KEY_CHARS;
    const pieces: string[] = [];
    const add = (node: PMNode) => {
      let room = available;
      const piece = JSON.stringify([node.type.name, node.attrs, node.marks, node.text, node.childCount], (k, value) => {
        this.checkpoint();
        room -= k.length + (typeof value === 'string' ? value.length : 0);
        if (room < 0) throw STOP;
        return value;
      });
      available -= piece.length;
      if (available < 0) throw STOP;
      pieces.push(piece);
    };
    add(root);
    root.descendants(add);
    if (charge) this.chars = available;
    this.remaining();
    return pieces.join('');
  }
}

/** Below this share of common text, two blocks are not one block edited. */
const MIN_SHARED = 0.3;

type Token = { s: string; from: number; to: number };
type Block = { node: PMNode; pos: number; key: string };

const SEPARATOR: Token = { s: '\n', from: -1, to: -1 };

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null;

// Words, runs of spaces, and single marks; scripts written without spaces
// fall to one character each when the browser has no word segmenter.
const FALLBACK_WORD =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[\p{L}\p{M}\p{N}_]+|\s+|./gsu;

function appendWords(text: string, start: number, out: Token[], budget: CompareBudget) {
  const add = (s: string, at: number) => {
    if (out.length % 256 === 0) budget.remaining();
    out.push({ s, from: start + at, to: start + at + s.length });
  };
  if (segmenter) {
    for (const seg of segmenter.segment(text)) add(seg.segment, seg.index);
  } else {
    for (const m of text.matchAll(FALLBACK_WORD)) add(m[0], m.index ?? 0);
  }
}

/** A leaf inside text (a note-link, an image, a hard break) is one token,
 *  keyed by everything it stores, so a changed target counts as a change. */
function atomToken(node: PMNode, from: number, budget: CompareBudget): Token {
  // The containing block already counted this inline value.
  return { s: '￼' + budget.key(node, false), from, to: from + node.nodeSize };
}

function textblockTokens(tb: PMNode, contentStart: number, out: Token[], budget: CompareBudget) {
  let buf = '';
  let bufFrom = 0;
  const flush = () => {
    if (buf) appendWords(buf, bufFrom, out, budget);
    buf = '';
  };
  tb.forEach((inline, offset) => {
    budget.checkpoint();
    if (inline.isText) {
      if (!buf) bufFrom = contentStart + offset;
      buf += inline.text ?? '';
    } else {
      flush();
      out.push(atomToken(inline, contentStart + offset, budget));
    }
  });
  flush();
}

function blockTokens(block: Block, budget: CompareBudget): Token[] {
  const out: Token[] = [];
  if (block.node.isTextblock) {
    textblockTokens(block.node, block.pos + 1, out, budget);
    return out;
  }
  block.node.descendants((child, pos) => {
    budget.checkpoint();
    const at = block.pos + 1 + pos;
    if (child.isTextblock) {
      if (out.length) out.push(SEPARATOR);
      textblockTokens(child, at + 1, out, budget);
      return false;
    }
    if (child.isLeaf) out.push(atomToken(child, at, budget));
    return true;
  });
  return out;
}

function blocksOf(doc: PMNode, budget: CompareBudget): Block[] {
  const blocks: Block[] = [];
  doc.forEach((node, pos) => blocks.push({ node, pos, key: budget.key(node, true) }));
  return blocks;
}

/** Adds one inline decoration per changed token, merged where they touch. */
function markTokens(tokens: Token[], into: Decoration[], kind: 'ins' | 'del') {
  let from = -1;
  let to = -1;
  const push = () => {
    if (from >= 0) into.push(Decoration.inline(from, to, { nodeName: kind, class: `pn-diff-${kind}` }));
    from = -1;
  };
  for (const t of tokens) {
    if (t.from < 0) continue;
    if (from >= 0 && t.from === to) {
      to = t.to;
    } else {
      push();
      from = t.from;
      to = t.to;
    }
  }
  push();
}

function blockDecoration(block: Block, cls: string, title?: string): Decoration {
  return Decoration.node(block.pos, block.pos + block.node.nodeSize, title ? { class: cls, title } : { class: cls });
}

export function computeNoteDiff(
  olderDoc: PMNode,
  currentDoc: PMNode,
  formatLabel: string,
): NoteDiff | null {
  if (olderDoc.content.size + currentDoc.content.size > MAX_COMPARE_CHARS) return null;
  const budget = new CompareBudget();
  try {
    const result = compareDocs(olderDoc, currentDoc, formatLabel, budget);
    budget.remaining();
    return result;
  } catch (err) {
    if (err === STOP) return null;
    throw err;
  }
}

function compareDocs(olderDoc: PMNode, currentDoc: PMNode, formatLabel: string, budget: CompareBudget): NoteDiff | null {
  const olderBlocks = blocksOf(olderDoc, budget);
  const currentBlocks = blocksOf(currentDoc, budget);
  const blockChanges = diffArrays(
    olderBlocks.map((b) => b.key),
    currentBlocks.map((b) => b.key),
    { maxEditLength: MAX_EDIT_LENGTH, comparator: budget.compare, timeout: budget.remaining() },
  );
  budget.remaining();
  if (!blockChanges) return null;

  const olderDecos: Decoration[] = [];
  const currentDecos: Decoration[] = [];
  let changes = 0;

  const wholeBlocks = (removed: Block[], added: Block[]) => {
    for (const b of removed) olderDecos.push(blockDecoration(b, 'pn-diff-block-del'));
    for (const b of added) currentDecos.push(blockDecoration(b, 'pn-diff-block-ins'));
    changes += removed.length + added.length;
  };

  const pair = (o: Block, c: Block) => {
    budget.remaining();
    if (o.node.isLeaf || c.node.isLeaf) return wholeBlocks([o], [c]);
    const ot = blockTokens(o, budget);
    const ct = blockTokens(c, budget);
    if (ot.map((t) => t.s).join('') === ct.map((t) => t.s).join('')) {
      olderDecos.push(blockDecoration(o, 'pn-diff-block-format', formatLabel));
      currentDecos.push(blockDecoration(c, 'pn-diff-block-format', formatLabel));
      changes += 1;
      return;
    }
    if (!budget.edits) return wholeBlocks([o], [c]);
    const maxEditLength = Math.min(MAX_PAIR_EDITS, budget.edits);
    const tokenChanges = diffArrays(
      ot.map((t) => t.s),
      ct.map((t) => t.s),
      { maxEditLength, comparator: budget.compare, timeout: budget.remaining() },
    );
    budget.remaining();
    if (!tokenChanges) {
      budget.edits -= maxEditLength;
      return wholeBlocks([o], [c]);
    }
    let shared = 0;
    for (const ch of tokenChanges) {
      budget.checkpoint();
      if (ch.added || ch.removed) budget.edits -= ch.count;
      else shared += ch.value.join('').length;
    }
    const longer = Math.max(ot.reduce((n, t) => n + t.s.length, 0), ct.reduce((n, t) => n + t.s.length, 0));
    if (shared / longer < MIN_SHARED) return wholeBlocks([o], [c]);
    let oi = 0;
    let ci = 0;
    let previousWasRemoval = false;
    for (const ch of tokenChanges) {
      budget.checkpoint();
      if (ch.removed) {
        markTokens(ot.slice(oi, oi + ch.count), olderDecos, 'del');
        oi += ch.count;
        changes += 1;
      } else if (ch.added) {
        markTokens(ct.slice(ci, ci + ch.count), currentDecos, 'ins');
        ci += ch.count;
        // A replacement is one change, not a removal and an addition.
        if (!previousWasRemoval) changes += 1;
      } else {
        oi += ch.count;
        ci += ch.count;
      }
      previousWasRemoval = ch.removed;
    }
  };

  let oi = 0;
  let ci = 0;
  let removed: Block[] = [];
  let added: Block[] = [];
  const flush = () => {
    const paired = Math.min(removed.length, added.length);
    removed.slice(0, paired).forEach((o, k) => pair(o, added[k] as Block));
    wholeBlocks(removed.slice(paired), added.slice(paired));
    removed = [];
    added = [];
  };
  for (const ch of blockChanges) {
    budget.remaining();
    if (ch.removed) {
      removed.push(...olderBlocks.slice(oi, oi + ch.count));
      oi += ch.count;
    } else if (ch.added) {
      added.push(...currentBlocks.slice(ci, ci + ch.count));
      ci += ch.count;
    } else {
      flush();
      oi += ch.count;
      ci += ch.count;
    }
  }
  flush();
  budget.remaining();

  return {
    older: DecorationSet.create(olderDoc, olderDecos),
    current: DecorationSet.create(currentDoc, currentDecos),
    changes,
  };
}
