// In-note find and replace: a ProseMirror plugin that highlights matches
// of a query, tracks an "active" match for jump-to navigation, and can
// rewrite the matched ranges. Highlighting is decoration-only; the two
// replace drivers at the bottom of this file are the plugin's only writes
// to the note, and each one is a single transaction, so a replace-all is
// one undo step.
//
// Matches are found per block: consecutive text nodes inside the same
// block are concatenated before searching, so a query can span multiple
// marks (e.g. a word that is partly bold) but never crosses a block
// boundary - the same granularity a browser find gives.
//
// Two React bars drive this through the exported helpers: FindBar.tsx
// (search only) and ReplaceBar.tsx (search plus replace, a Pro feature).
// They share this one plugin because they share the editor's top-right
// slot, so only one of them is ever open. Editor.tsx registers the
// SearchHighlight extension and renders whichever bar is open. CSS for the
// highlight classes lives in index.css.

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { forEachInlineTagInDoc } from './editorInlineTags';
import { scrollParentOf } from './scrollParent';

type SearchMatch = {
  from: number;
  to: number;
  /** True when the match is a whole atom node (attachment chip matched by
   *  filename) rather than a text range; decorated via Decoration.node. */
  node?: boolean;
};

type PluginState = {
  query: string;
  caseSensitive: boolean;
  /** When true (seeded by a tag filter), match only exact inline `#tag` spans
   *  outside code, links and headings, so `#privacy` never hits `#privacy-policy`. */
  exactTag: boolean;
  matches: SearchMatch[];
  /** Index into `matches`, or -1 when there are none. */
  active: number;
  decorations: DecorationSet;
};

const searchPluginKey = new PluginKey<PluginState>('pnEditorSearch');

const HIT_CLASS = 'pn-search-hit';
const HIT_CURRENT_CLASS = 'pn-search-hit pn-search-hit-current';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Collect every match of `query` in the document, case-insensitive unless
 * `caseSensitive` is set.
 * Consecutive text nodes are merged into one run before searching so a
 * match can cross mark boundaries; a non-text node (block break, image,
 * hard break, note-link) ends the run. Sibling text nodes are
 * position-contiguous, so `run.pos + offset` maps back to a real doc
 * position.
 *
 * Attachment chips are matched by their filename attr (GitHub #167 - the
 * filename is node metadata, not document text, so the text scan can't
 * see it), and images by their caption and title the same way, because the
 * list search reads both from the markdown and a note it lists for a
 * photo's name must have something the bar can show (GitHub #288). A hit
 * marks the whole node as one node match.
 */
function findInlineTagMatches(doc: PMNode, query: string): SearchMatch[] {
  const target = (query.startsWith('#') ? query.slice(1) : query).toLowerCase();
  if (!target) return [];
  const matches: SearchMatch[] = [];
  forEachInlineTagInDoc(doc, ({ tag, from, to }) => {
    if (tag.toLowerCase() === target) matches.push({ from, to });
  });
  return matches;
}

function findMatches(doc: PMNode, query: string, caseSensitive: boolean, exactTag = false): SearchMatch[] {
  if (!query) return [];
  if (exactTag) return findInlineTagMatches(doc, query);
  let re: RegExp;
  try {
    re = new RegExp(escapeRegExp(query), caseSensitive ? 'g' : 'gi');
  } catch {
    return [];
  }

  const runs: { text: string; pos: number }[] = [];
  const nodeMatches: SearchMatch[] = [];
  let current: { text: string; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (node.isText) {
      if (current) current.text += node.text ?? '';
      else {
        current = { text: node.text ?? '', pos };
        runs.push(current);
      }
    } else {
      current = null;
      const labels =
        node.type.name === 'attachment'
          ? [node.attrs['filename'] as string | null]
          : node.type.name === 'inlineBadge'
            ? [node.attrs.label as string]
            : node.type.name === 'image'
              ? [node.attrs['alt'] as string | null, node.attrs['title'] as string | null]
              : [];
      if (labels.some((label) => { re.lastIndex = 0; return !!label && re.test(label); })) {
        nodeMatches.push({ from: pos, to: pos + node.nodeSize, node: true });
      }
    }
    return true;
  });

  const matches: SearchMatch[] = [...nodeMatches];
  for (const run of runs) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(run.text)) !== null) {
      const from = run.pos + m.index;
      matches.push({ from, to: from + m[0].length });
      if (m.index === re.lastIndex) re.lastIndex++; // guard against zero-width
    }
  }
  // Doc order so next/previous stepping walks the note top to bottom.
  matches.sort((a, b) => a.from - b.from);
  return matches;
}

function matchDecoration(m: SearchMatch, active: boolean): Decoration {
  const cls = active ? HIT_CURRENT_CLASS : HIT_CLASS;
  return m.node
    ? Decoration.node(m.from, m.to, { class: cls })
    : Decoration.inline(m.from, m.to, { class: cls });
}

function buildDecorations(doc: PMNode, matches: SearchMatch[], active: number): DecorationSet {
  if (matches.length === 0) return DecorationSet.empty;
  const decos = matches.map((m, i) => matchDecoration(m, i === active));
  return DecorationSet.create(doc, decos);
}

function recompute(doc: PMNode, query: string, caseSensitive: boolean, preferActive: number, exactTag = false): PluginState {
  const matches = findMatches(doc, query, caseSensitive, exactTag);
  let active = -1;
  if (matches.length > 0) {
    active = preferActive < 0 ? 0 : Math.min(preferActive, matches.length - 1);
  }
  return { query, caseSensitive, exactTag, matches, active, decorations: buildDecorations(doc, matches, active) };
}

type Meta =
  | { kind: 'query'; query: string; caseSensitive: boolean; exactTag: boolean }
  | { kind: 'active'; active: number }
  /** A single match was rewritten; `pos` is the end of the replacement. */
  | { kind: 'afterReplace'; pos: number }
  | { kind: 'clear' };

// `caseSensitive` lives here so that `clear` resets it: the find bar never
// sets the flag, and a find opened after a replace must not inherit a
// case rule it has no control to show.
const EMPTY: PluginState = {
  query: '',
  caseSensitive: false,
  exactTag: false,
  matches: [],
  active: -1,
  decorations: DecorationSet.empty,
};

const searchPlugin = new Plugin<PluginState>({
  key: searchPluginKey,
  state: {
    init: () => EMPTY,
    apply(tr, value, _oldState, newState) {
      const meta = tr.getMeta(searchPluginKey) as Meta | undefined;
      if (meta) {
        if (meta.kind === 'clear') return EMPTY;
        if (meta.kind === 'query') return recompute(newState.doc, meta.query, meta.caseSensitive, 0, meta.exactTag);
        if (meta.kind === 'active') {
          const n = value.matches.length;
          if (n === 0) return value;
          const active = ((meta.active % n) + n) % n; // wrap past either end
          if (active === value.active) return value;
          // Moving between hits changes two decorations, regardless of note size.
          const changed = [value.active, active].filter((i) => i >= 0);
          const old = changed.flatMap((i) => {
            const m = value.matches[i]!;
            return value.decorations.find(m.from, m.to).filter((d) => d.from === m.from && d.to === m.to);
          });
          const decorations = value.decorations.remove(old).add(newState.doc,
            changed.map((i) => matchDecoration(value.matches[i]!, i === active)));
          return { ...value, active, decorations };
        }
        if (meta.kind === 'afterReplace') {
          // Land on the first match at or after the replacement, wrapping to
          // the top. One rule covers both outcomes of a replace: when the
          // replacement no longer matches, the list shrank and the next hit
          // slid into the old index; when it still matches ("cat" to
          // "cats"), the position rule steps past it instead of targeting
          // the text that was just written.
          const matches = findMatches(newState.doc, value.query, value.caseSensitive, value.exactTag);
          let active = matches.findIndex((m) => m.from >= meta.pos);
          if (active < 0) active = matches.length > 0 ? 0 : -1;
          return { ...value, matches, active, decorations: buildDecorations(newState.doc, matches, active) };
        }
      }
      // Keep highlights live as the note is edited under an open bar.
      if (tr.docChanged && value.query) {
        return recompute(newState.doc, value.query, value.caseSensitive, value.active, value.exactTag);
      }
      return value;
    },
  },
  props: {
    decorations(state) {
      return searchPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
    },
  },
});

/** TipTap extension that registers the search-highlight plugin. */
export const SearchHighlight = Extension.create({
  name: 'pnSearchHighlight',
  addProseMirrorPlugins() {
    return [searchPlugin];
  },
});

// --- Drivers used by the React bars -------------------------------------

export function setSearchQuery(view: EditorView, query: string, caseSensitive = false, exactTag = false): void {
  view.dispatch(view.state.tr.setMeta(searchPluginKey, { kind: 'query', query, caseSensitive, exactTag }));
}

/** Move the active match by absolute index; wraps past either end. */
export function setActiveMatch(view: EditorView, active: number): void {
  view.dispatch(view.state.tr.setMeta(searchPluginKey, { kind: 'active', active }));
}

export function clearSearch(view: EditorView): void {
  view.dispatch(view.state.tr.setMeta(searchPluginKey, { kind: 'clear' }));
}

export type SearchInfo = {
  active: number;
  total: number;
  /** The active match is an atom whose label cannot be replaced as text. */
  activeIsNode: boolean;
};

export function getSearchInfo(view: EditorView): SearchInfo {
  const st = searchPluginKey.getState(view.state);
  if (!st || st.matches.length === 0) return { active: -1, total: 0, activeIsNode: false };
  return { active: st.active, total: st.matches.length, activeIsNode: st.matches[st.active]?.node === true };
}

/**
 * Center `hit` in the note's own scroll column. Never `scrollIntoView`: it
 * scrolls every ancestor, the window too. On iOS with the keyboard up the
 * window moved 44 to 54 px on each keystroke, `useKeyboardOpen` put it back,
 * the settle loop below moved it again every frame, and the web view's
 * process died under the fight (GitHub #509 is the same fight with the
 * caret). The column is the one thing that should move. A page with no
 * scrolling column (nothing to center in) is left alone.
 */
function centerHit(hit: HTMLElement): void {
  const col = scrollParentOf(hit);
  if (col === document.scrollingElement || col === document.documentElement) return;
  const box = col.getBoundingClientRect();
  const r = hit.getBoundingClientRect();
  col.scrollTop += r.top + r.height / 2 - (box.top + box.height / 2);
}

/** Center the current match in the note's scroll column. */
export function scrollToCurrentMatch(view: EditorView): void {
  const hit = view.dom.querySelector('.pn-search-hit-current') as HTMLElement | null;
  if (hit) centerHit(hit);
}

/**
 * Center the current match and keep it centered until layout settles. On a
 * note that has just opened, the images above a hit decode and grow after
 * the first scroll and push it off screen, so this re-centers every frame
 * until the hit's position holds for five frames or 1.2 s pass, the settle
 * rule the file jump uses. The element is looked up each frame because
 * ProseMirror rebuilds the decoration spans on every update.
 */
export function scrollToCurrentMatchUntilSettled(view: EditorView): void {
  const start = performance.now();
  let lastTop = Number.NaN;
  let stableFrames = 0;
  const step = () => {
    if (view.isDestroyed) return;
    const hit = view.dom.querySelector('.pn-search-hit-current') as HTMLElement | null;
    if (!hit) return;
    const top = hit.getBoundingClientRect().top;
    if (Math.abs(top - lastTop) < 1) stableFrames++;
    else stableFrames = 0;
    lastTop = top;
    centerHit(hit);
    if (stableFrames >= 5 || performance.now() - start > 1200) return;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Document range of the match currently highlighted, or null when there is
 * none. Used when the bar closes, to park the caret on the hit the reader was
 * looking at instead of leaving it wherever it was before the search started.
 */
export function getActiveMatchRange(view: EditorView): { from: number; to: number } | null {
  return activeMatchRange(view.state);
}

/** The same range read off a state, for a plugin that has no view at hand
 *  (the folds open on the match the bar steps to, editorFolds.ts). */
export function activeMatchRange(state: EditorState): { from: number; to: number } | null {
  const st = searchPluginKey.getState(state);
  if (!st || st.active < 0) return null;
  const hit = st.matches[st.active];
  return hit ? { from: hit.from, to: hit.to } : null;
}

// A text match spans consecutive siblings. ProseMirror's typing rules drop
// a link at its right edge and can spread a leading bold run over plain text.
// Keep exactly the marks shared by every part of this match.
function replaceTextMatch(tr: Transaction, { from, to }: SearchMatch, replacement: string) {
  const start = tr.doc.resolve(from);
  const end = tr.doc.resolve(to).indexAfter();
  let marks = start.parent.child(start.index()).marks;
  for (let i = start.index() + 1; marks.length && i < end; i++) {
    const next = start.parent.child(i);
    marks = marks.filter(mark => mark.isInSet(next.marks));
  }
  tr.setStoredMarks(marks).insertText(replacement, from, to);
}

/** Advance after rewriting a text hit. A chip's filename is metadata, so skip it. */
export function replaceActiveMatch(view: EditorView, replacement: string): boolean {
  if (!view.editable) return false;
  const st = searchPluginKey.getState(view.state);
  if (!st || st.active < 0) return false;
  const hit = st.matches[st.active];
  if (!hit || hit.node) return false;
  const tr = view.state.tr;
  replaceTextMatch(tr, hit, replacement);
  tr.setMeta(searchPluginKey, { kind: 'afterReplace', pos: hit.from + replacement.length });
  view.dispatch(tr);
  return true;
}

/**
 * Rewrite every text match in one transaction and return how many were
 * rewritten. Attachment chips are skipped for the reason above. The walk
 * runs from the last match to the first, because each write shifts every
 * position after it; in reverse, the positions still to be used are the
 * ones nothing has moved yet.
 */
export function replaceAllMatches(view: EditorView, replacement: string): number {
  if (!view.editable) return 0;
  const st = searchPluginKey.getState(view.state);
  if (!st || st.matches.length === 0) return 0;
  const text = st.matches.filter((m) => !m.node);
  if (text.length === 0) return 0;
  const tr = view.state.tr;
  for (let i = text.length - 1; i >= 0; i--) {
    replaceTextMatch(tr, text[i]!, replacement);
  }
  view.dispatch(tr);
  return text.length;
}
