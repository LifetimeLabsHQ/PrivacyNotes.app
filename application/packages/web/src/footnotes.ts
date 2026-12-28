/**
 * Markdown footnotes: `[^label]` in text, `[^label]: text` at the end. The parse
 * borrows markdown-it-footnote's rules, which beat link reference definitions
 * (else `[^1]: Source.` is lost), and replaces its tail, which drops unused ones.
 */
import i18n from './i18n';
import footnotePlugin from 'markdown-it-footnote';
import { Extension, InputRule, Node, mergeAttributes, type Editor as TipTapEditor } from '@tiptap/core';
import { carriesFit, carryDefinitions, pasteDefinitions, repairCarriers } from './footnoteClipboard';
import { shouldFocusEditorOnAction } from './softKeyboard';
import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { DEF, REF, SECTION, SECTION_ATTRS, definitionsOf, footnotesTouched, indexFootnotes, sectionOf } from './footnoteIndex';

export { carriedSection } from './footnoteClipboard';
export { indexFootnotes } from './footnoteIndex';


function freeLabels(used: ReadonlySet<string>): () => string {
  let next = 1;
  // Nine digits at most: past 2^53 adding one changes nothing, and the
  // free-label loop below would never end.
  for (const label of used) if (/^\d{1,9}$/.test(label)) next = Math.max(next, Number(label) + 1);
  return () => {
    while (used.has(String(next))) next++;
    return String(next++);
  };
}

function nextFreeLabel(doc: ProseMirrorNode): string {
  const used = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === REF || node.type.name === DEF) used.add(node.attrs['label'] as string);
    return true;
  });
  return freeLabels(used)();
}

/**
 * Where a new definition for `label` goes: before the first definition that
 * numbers later or is not used, so the section keeps reading 1, 2, 3.
 * Returns null when the note has no section yet.
 */
function sortedInsertPos(doc: ProseMirrorNode, label: string): number | null {
  const section = sectionOf(doc);
  if (!section) return null;
  const { numbers } = indexFootnotes(doc);
  const target = numbers.get(label) ?? Number.POSITIVE_INFINITY;
  for (const d of definitionsOf(doc)) {
    const n = numbers.get(d.node.attrs['label'] as string);
    if (n === undefined || n > target) return d.pos;
  }
  return section.pos + section.node.nodeSize - 1;
}

/** Adds `def` to the section at its sorted place, making the section if needed. */
function insertDefinition(tr: Transaction, def: ProseMirrorNode): number {
  const at = sortedInsertPos(tr.doc, def.attrs['label'] as string);
  if (at !== null) {
    tr.insert(at, def);
    return at;
  }
  const section = tr.doc.type.schema.nodes[SECTION]!.create(SECTION_ATTRS, def);
  const end = tr.doc.content.size;
  tr.insert(end, section);
  return end + 1;
}

function emptyDefinition(schema: Schema, label: string): ProseMirrorNode {
  return schema.nodes[DEF]!.create({ label }, schema.nodes['paragraph']!.create());
}

function isEmptyDefinition(def: ProseMirrorNode): boolean {
  return def.childCount === 1 && def.firstChild!.type.name === 'paragraph' && def.firstChild!.content.size === 0;
}

/**
 * A definition that holds only note-links, as "Link as a footnote" makes it
 * (a link suggestion in the Connections panel). Without its marker it says
 * nothing, so it goes with the marker like an empty one: no typed text is lost.
 */
function isLinkOnlyDefinition(def: ProseMirrorNode): boolean {
  if (def.childCount !== 1 || def.firstChild!.type.name !== 'paragraph') return false;
  let links = 0;
  let other = false;
  def.firstChild!.forEach((child) => {
    if (child.type.name === 'wikiLink') links += 1;
    else if (!(child.isText && !child.text!.trim())) other = true;
  });
  return links > 0 && !other;
}

/** Position at the end of the last textblock of a definition. */
function endOfDefinition(doc: ProseMirrorNode, defPos: number): number {
  const def = doc.nodeAt(defPos)!;
  return Selection.near(doc.resolve(defPos + def.nodeSize - 1), -1).from;
}

/* ------------------------------------------------------------------ */
/* Markdown parse                                                     */
/* ------------------------------------------------------------------ */

/* Minimal shapes of the markdown-it objects the rules below touch. */
interface MdToken {
  type: string;
  tag: string;
  nesting: number;
  meta: { label?: string; id?: number } | null;
  block: boolean;
  content: string;
  children: MdToken[] | null;
}
interface MdFootnoteEnv {
  refs?: Record<string, number>;
  list?: { label?: string; content?: string; tokens?: MdToken[] }[];
  labels?: Record<number, string>;
}
interface MdCoreState {
  tokens: MdToken[];
  env: { footnotes?: MdFootnoteEnv };
  Token: new (type: string, tag: string, nesting: number) => MdToken;
}
type MdRenderRule = (tokens: MdToken[], idx: number, options: unknown, env: { footnotes?: MdFootnoteEnv }) => string;
interface FootnoteMarkdownIt {
  use: (plugin: unknown) => unknown;
  core: { ruler: { at: (name: string, fn: (state: MdCoreState) => void) => void } };
  renderer: { rules: Record<string, MdRenderRule> };
  utils: { escapeHtml: (s: string) => string };
}

/**
 * The replacement tail: pulls every definition out of the token stream in file
 * order, binds the first of each label, and emits one section, used definitions
 * in marker order (inline `^[...]` notes among them), then the rest in file
 * order. A later definition repeating a label gets a free one: no text is lost.
 */
function footnoteTail(state: MdCoreState): void {
  const env = state.env.footnotes;
  if (!env) return;

  const groups: { label: string; tokens: MdToken[] }[] = [];
  const stack: { label: string; tokens: MdToken[] }[] = [];
  const kept: MdToken[] = [];
  for (const tok of state.tokens) {
    if (tok.type === 'footnote_reference_open') {
      const g = { label: tok.meta?.label ?? '', tokens: [] as MdToken[] };
      groups.push(g);
      stack.push(g);
      continue;
    }
    if (tok.type === 'footnote_reference_close') {
      stack.pop();
      continue;
    }
    (stack.length ? stack[stack.length - 1]!.tokens : kept).push(tok);
  }
  const list = env.list ?? [];
  if (!groups.length && !list.length) return;
  state.tokens = kept;

  const fresh = freeLabels(new Set(groups.map((g) => g.label)));

  const bound = new Map<string, { label: string; tokens: MdToken[] }>();
  const extras: { label: string; tokens: MdToken[] }[] = [];
  for (const g of groups) {
    if (bound.has(g.label)) extras.push({ label: fresh(), tokens: g.tokens });
    else bound.set(g.label, g);
  }

  const out: { label: string; tokens: MdToken[] }[] = [];
  const emitted = new Set<string>();
  env.labels = {};
  list.forEach((entry, id) => {
    if (entry.label !== undefined) {
      env.labels![id] = entry.label;
      const g = bound.get(entry.label);
      if (g && !emitted.has(g.label)) {
        emitted.add(g.label);
        out.push(g);
      }
      return;
    }
    // An inline `^[text]` note: it becomes a definition of its own.
    const label = fresh();
    env.labels![id] = label;
    const open = new state.Token('paragraph_open', 'p', 1);
    open.block = true;
    const inline = new state.Token('inline', '', 0);
    inline.children = entry.tokens ?? [];
    inline.content = entry.content ?? '';
    const close = new state.Token('paragraph_close', 'p', -1);
    close.block = true;
    out.push({ label, tokens: [open, inline, close] });
    emitted.add(label);
  });
  for (const g of groups) if (bound.get(g.label) === g && !emitted.has(g.label)) out.push(g);
  out.push(...extras);

  state.tokens.push(new state.Token('footnote_block_open', '', 1));
  for (const g of out) {
    const open = new state.Token('footnote_open', '', 1);
    open.meta = { label: g.label };
    state.tokens.push(open, ...g.tokens, new state.Token('footnote_close', '', -1));
  }
  state.tokens.push(new state.Token('footnote_block_close', '', -1));
}

const setUp = new WeakSet<object>();

/**
 * Registers the footnote rules on a markdown-it instance, once. tiptap-markdown
 * calls every `parse.setup` on every parse, on the same instance, so a bare
 * `md.use` here would stack another copy of each rule per load.
 */
function setupFootnoteMarkdown(md: FootnoteMarkdownIt): void {
  if (setUp.has(md)) return;
  setUp.add(md);
  md.use(footnotePlugin);
  md.core.ruler.at('footnote_tail', footnoteTail);
  const esc = md.utils.escapeHtml;
  md.renderer.rules['footnote_ref'] = (tokens, idx, _o, env) => {
    const meta = tokens[idx]!.meta ?? {};
    const label = (meta.id !== undefined ? env.footnotes?.labels?.[meta.id] : undefined) ?? meta.label ?? '';
    return `<sup data-fn-ref="" data-fn-label="${esc(label)}"></sup>`;
  };
  md.renderer.rules['footnote_block_open'] = () => '<section data-fn-section="">\n';
  md.renderer.rules['footnote_block_close'] = () => '</section>\n';
  md.renderer.rules['footnote_open'] = (tokens, idx) =>
    `<div data-fn-def="" data-fn-label="${esc(tokens[idx]!.meta?.label ?? '')}">\n`;
  md.renderer.rules['footnote_close'] = () => '</div>\n';
  md.renderer.rules['footnote_anchor'] = () => '';
}

/* ------------------------------------------------------------------ */
/* Pasted HTML from the web                                           */
/* ------------------------------------------------------------------ */

const BACKLINKS = 'a.footnote-backref, a[data-footnote-backref], .mw-cite-backlink';

/**
 * Rewrites the footnotes of pasted web HTML into ours: GitHub, pandoc and
 * markdown-it (`section.footnotes li[id]`), and Wikipedia
 * (`ol.references li[id]`). A marker whose definition is not in the paste
 * stays as the text it showed, never a node with no text behind it.
 */
export function normalizePastedFootnotes(html: string): string {
  if (!/footnote|cite_note|fnref|data-fn-/i.test(html)) return html;
  // Never throws: a throw here would fail the paste open, past every other paste step.
  try {
    return rewritePastedFootnotes(html);
  } catch {
    return html;
  }
}

function rewritePastedFootnotes(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const items = new Map<string, Element>();
  doc.querySelectorAll('section.footnotes li[id], section[data-footnotes] li[id], div.footnotes li[id], ol.references li[id]').forEach(
    (li) => items.set(li.id, li),
  );
  let changed = false;
  const labels = new Map<string, string>();
  let next = 1;
  doc.querySelectorAll('sup').forEach((sup) => {
    if (sup.hasAttribute('data-fn-ref')) return;
    const a = sup.querySelector('a[href^="#"]');
    if (!a) return;
    const raw = a.getAttribute('href')!.slice(1);
    let id = raw;
    try {
      id = decodeURIComponent(raw);
    } catch {
      /* a malformed escape keeps the raw id */
    }
    if (!/fn|cite_note|footnote/i.test(id) && !items.has(id)) return;
    changed = true;
    const li = items.get(id);
    if (!li) {
      sup.replaceWith(doc.createTextNode(a.textContent ?? ''));
      return;
    }
    if (!labels.has(id)) labels.set(id, String(next++));
    const ref = doc.createElement('sup');
    ref.setAttribute('data-fn-ref', '');
    ref.setAttribute('data-fn-label', labels.get(id)!);
    sup.replaceWith(ref);
  });
  if (labels.size) {
    const section = doc.createElement('section');
    section.setAttribute('data-fn-section', '');
    for (const [id, label] of labels) {
      const li = items.get(id)!;
      li.querySelectorAll(BACKLINKS).forEach((el) => el.remove());
      const def = doc.createElement('div');
      def.setAttribute('data-fn-def', '');
      def.setAttribute('data-fn-label', label);
      const hasBlock = Array.from(li.children).some((c) => /^(P|UL|OL|PRE|BLOCKQUOTE|TABLE)$/.test(c.tagName));
      if (hasBlock) def.append(...Array.from(li.childNodes));
      else {
        const p = doc.createElement('p');
        p.append(...Array.from(li.childNodes));
        def.append(p);
      }
      section.append(def);
    }
    doc.body.append(section);
  }
  // The source's own list goes either way: its items are in the section now,
  // or none of them had a marker in the paste.
  if (changed) {
    doc.querySelectorAll('section.footnotes, section[data-footnotes], div.footnotes, ol.references').forEach((el) => {
      if (!el.hasAttribute('data-fn-section')) el.remove();
    });
  }
  return changed ? doc.body.innerHTML : html;
}

/* ------------------------------------------------------------------ */
/* Copy and paste                                                     */
/* ------------------------------------------------------------------ */

// A duplicate label on load and a marker removed during editing need repair
// even when no paste handler ran.
function repairFootnotes(state: EditorState, trs: readonly Transaction[], old: EditorState): Transaction | null {
  // In the history: the history merges an appended change into the event of
  // the change that caused it, so one undo takes a paste and its footnotes.
  const tr = state.tr;

  // A label another definition already uses: the later one takes a free label.
  const seen = new Set<string>();
  for (const d of definitionsOf(state.doc)) {
    const label = d.node.attrs['label'] as string;
    if (seen.has(label)) tr.setNodeMarkup(tr.mapping.map(d.pos), undefined, { label: nextFreeLabel(tr.doc) });
    seen.add(label);
  }

  repairCarriers(tr);
  dropEmptyOrphans(tr, trs, old);
  return tr.docChanged ? tr : null;
}

/**
 * A marker that an edit deleted takes its definition along while that
 * definition is still empty, or holds only note-links: there is no text to
 * lose, and an empty unused definition shows no remove button. A definition the edit itself
 * replaced, as when another note loads, is left alone.
 */
function dropEmptyOrphans(tr: Transaction, trs: readonly Transaction[], old: EditorState): void {
  const before = indexFootnotes(old.doc);
  const after = indexFootnotes(tr.doc);
  const gone: number[] = [];
  for (const [label, def] of after.defs) {
    const was = before.defs.get(label);
    if (!was || !before.firstRef.has(label) || after.firstRef.has(label)) continue;
    if (!isEmptyDefinition(def.node) && !isLinkOnlyDefinition(def.node)) continue;
    let pos = was.pos;
    const kept = trs.every((t) => {
      const r = t.mapping.mapResult(pos, 1);
      pos = r.pos;
      return !r.deleted;
    });
    if (kept) gone.push(def.pos);
  }
  if (!gone.length) return;
  const section = sectionOf(tr.doc)!;
  if (gone.length === section.node.childCount) {
    tr.delete(section.pos, section.pos + section.node.nodeSize);
    return;
  }
  for (const pos of gone.sort((a, b) => b - a)) tr.delete(pos, pos + tr.doc.nodeAt(pos)!.nodeSize);
}

/* ------------------------------------------------------------------ */
/* Jumps                                                              */
/* ------------------------------------------------------------------ */

interface JumpState {
  /** The marker the last jump came from, mapped through every change. */
  backTo: number | null;
}

const jumpKey = new PluginKey<JumpState>('footnoteJump');

function flash(dom: globalThis.Node | null): void {
  if (!(dom instanceof HTMLElement)) return;
  dom.scrollIntoView({ block: 'center', inline: 'nearest' });
  dom.classList.remove('pn-file-flash');
  void dom.offsetWidth;
  dom.classList.add('pn-file-flash');
  window.setTimeout(() => dom.classList.remove('pn-file-flash'), 1700);
}

/** From a marker to the end of its definition's text. */
function jumpToDefinition(view: EditorView, refPos: number): boolean {
  const ref = view.state.doc.nodeAt(refPos);
  if (!ref || ref.type.name !== REF) return false;
  const def = indexFootnotes(view.state.doc).defs.get(ref.attrs['label'] as string);
  if (!def) {
    if (!view.editable) return false;
    // A marker with no text behind it: make the definition, then go there.
    const tr = view.state.tr;
    const at = insertDefinition(tr, emptyDefinition(view.state.schema, ref.attrs['label'] as string));
    tr.setSelection(TextSelection.create(tr.doc, endOfDefinition(tr.doc, at)));
    tr.setMeta(jumpKey, { backTo: refPos });
    view.dispatch(tr.scrollIntoView());
    view.focus();
    requestAnimationFrame(() => flash(view.nodeDOM(at)));
    return true;
  }
  if (view.editable) {
    const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, endOfDefinition(view.state.doc, def.pos)));
    tr.setMeta(jumpKey, { backTo: refPos });
    view.dispatch(tr);
    view.focus();
  } else {
    view.dispatch(view.state.tr.setMeta(jumpKey, { backTo: refPos }));
  }
  flash(view.nodeDOM(def.pos));
  return true;
}

/** From a definition back to the marker the person came from, or its first marker. */
function jumpBack(view: EditorView, defPos: number): boolean {
  const def = view.state.doc.nodeAt(defPos);
  if (!def || def.type.name !== DEF) return false;
  const label = def.attrs['label'] as string;
  const remembered = jumpKey.getState(view.state)?.backTo ?? null;
  const at = remembered !== null && view.state.doc.nodeAt(remembered)?.attrs['label'] === label
    ? remembered
    : indexFootnotes(view.state.doc).firstRef.get(label);
  if (at === undefined) return false;
  if (view.editable) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at + 1)));
    view.focus();
  }
  flash(view.nodeDOM(at));
  return true;
}

/** The definition that holds the selection, if any. */
function definitionAround(state: EditorState): { node: ProseMirrorNode; pos: number } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === DEF) return { node: $from.node(d), pos: $from.before(d) };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Commands                                                           */
/* ------------------------------------------------------------------ */

/**
 * The + menu's "Footnote": a marker after the selection with the next free
 * label, an empty definition at its sorted place, and the caret in it.
 * A link suggestion's "Link as a footnote" passes `at` (where the marker
 * goes) and `inline` (what the definition holds: the note-link).
 */
export function insertFootnote(
  editor: TipTapEditor,
  { at = editor.state.selection.to, inline, focus = shouldFocusEditorOnAction(editor.view?.dom) }: { at?: number; inline?: ProseMirrorNode[]; focus?: boolean } = {},
): boolean {
  if (!editor.isEditable) return false;
  const { state, view } = editor;
  const label = nextFreeLabel(state.doc);
  const tr = state.tr.insert(at, state.schema.nodes[REF]!.create({ label }));
  const definition = inline
    ? state.schema.nodes[DEF]!.create({ label }, state.schema.nodes['paragraph']!.create(null, inline))
    : emptyDefinition(state.schema, label);
  const defAt = insertDefinition(tr, definition);
  tr.setSelection(TextSelection.create(tr.doc, endOfDefinition(tr.doc, defAt)));
  tr.setMeta(jumpKey, { backTo: at });
  view.dispatch(tr.scrollIntoView());
  if (focus) view.focus();
  requestAnimationFrame(() => flash(view.nodeDOM(defAt)));
  return true;
}

/** Removes a definition, and the section with it when it was the last one. */
function removeDefinition(view: EditorView, defPos: number): boolean {
  const { state } = view;
  const def = state.doc.nodeAt(defPos);
  const section = sectionOf(state.doc);
  if (!def || def.type.name !== DEF || !section) return false;
  const tr = section.node.childCount === 1
    ? state.tr.delete(section.pos, section.pos + section.node.nodeSize)
    : state.tr.delete(defPos, defPos + def.nodeSize);
  const target = Math.min(defPos, tr.doc.content.size);
  tr.setSelection(Selection.near(tr.doc.resolve(target), -1));
  view.dispatch(tr.scrollIntoView());
  return true;
}

function removeEmptyDefinition(editor: TipTapEditor): boolean {
  const def = definitionAround(editor.state);
  if (!def || !editor.state.selection.empty || !isEmptyDefinition(def.node)) return false;
  return removeDefinition(editor.view, def.pos);
}

/* ------------------------------------------------------------------ */
/* Nodes                                                              */
/* ------------------------------------------------------------------ */

/** The document, with room for one section after the body. */
const FootnoteDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: 'block+ footnotes?',
});

// A label from HTML keeps only what a typed label can hold: no space, no
// bracket, no caret. A newline in it would write Markdown of its own on save.
const LABEL_ATTR = {
  label: {
    default: '1',
    parseHTML: (el: HTMLElement) => (el.getAttribute('data-fn-label') ?? '').replace(/[\s[\]^]/g, '') || '1',
    renderHTML: (attrs: Record<string, unknown>) => ({ 'data-fn-label': attrs['label'] }),
  },
};

const FootnoteReference = Node.create({
  name: REF,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      ...LABEL_ATTR,
      // The definition a copy carries, as HTML (see carryDefinitions);
      // never stored.
      carry: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-fn-carry'),
        renderHTML: (attrs: Record<string, unknown>) => (attrs['carry'] ? { 'data-fn-carry': attrs['carry'] } : {}),
      },
    };
  },

  // Above the superscript mark's `sup` rule, which would otherwise claim it.
  parseHTML() {
    return [{ tag: 'sup[data-fn-ref]', priority: 100 }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['sup', mergeAttributes({ 'data-fn-ref': '', class: 'pn-fn-ref' }, HTMLAttributes)];
  },

  // No text: an outline entry, a heading match and a find read the heading
  // `## Results[^1]` as "Results".
  renderText() {
    return '';
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void }, node: ProseMirrorNode) {
          state.write(`[^${node.attrs['label'] as string}]`);
        },
        parse: {},
      },
    };
  },
});

const FootnoteSection = Node.create({
  name: SECTION,
  content: 'footnote+',
  isolating: true,
  selectable: false,

  addAttributes() {
    return { kind: { isRequired: true, rendered: false, parseHTML: () => SECTION_ATTRS.kind } };
  },

  parseHTML() {
    return [{ tag: 'section[data-fn-section]' }];
  },

  renderHTML() {
    return [
      'section',
      { 'data-fn-section': '', class: 'pn-footnotes', role: 'doc-endnotes', 'aria-label': i18n.t('editor:footnote.ariaSection') },
      0,
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { renderContent: (n: ProseMirrorNode) => void }, node: ProseMirrorNode) {
          state.renderContent(node);
        },
        parse: {
          setup(md: FootnoteMarkdownIt) {
            setupFootnoteMarkdown(md);
          },
          // `block+` comes before the section, so a note of definitions alone
          // needs a body line in front of them, or the parser cannot place the
          // section and turns it into paragraphs. The empty paragraph writes
          // nothing on save (ParagraphWithMarkdown).
          updateDOM(element: HTMLElement) {
            const first = element.firstElementChild;
            if (first?.matches('section[data-fn-section]')) element.prepend(document.createElement('p'));
          },
        },
      },
    };
  },
});

const FootnoteDefinition = Node.create({
  name: DEF,
  content: 'block+',
  isolating: true,
  defining: true,

  addAttributes() {
    return LABEL_ATTR;
  },

  parseHTML() {
    return [{ tag: 'div[data-fn-def]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-fn-def': '', class: 'pn-footnote' }, HTMLAttributes), 0];
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            write: (s: string) => void;
            closeBlock: (n: ProseMirrorNode) => void;
            wrapBlock: (delim: string, first: string, n: ProseMirrorNode, f: () => void) => void;
            renderContent: (n: ProseMirrorNode) => void;
          },
          node: ProseMirrorNode,
        ) {
          const lead = `[^${node.attrs['label'] as string}]:`;
          if (isEmptyDefinition(node)) {
            state.write(lead);
            state.closeBlock(node);
            return;
          }
          // The continuation lines of a definition are indented four spaces,
          // the way a list item writes its own indent.
          state.wrapBlock('    ', `${lead} `, node, () => state.renderContent(node));
        },
        parse: {},
      },
    };
  },
});

/* ------------------------------------------------------------------ */
/* The plugin: numbers, jumps, hover card, repairs                    */
/* ------------------------------------------------------------------ */

const REF_PATTERN = /(?<=\S)\[\^([^\s\]^]+)\]$/;
const DEF_PATTERN = /^\[\^([^\s\]^]+)\]:\s$/;

function decorate(doc: ProseMirrorNode, editable: boolean): DecorationSet {
  const idx = indexFootnotes(doc);
  const decos: Decoration[] = [];
  for (const r of idx.refs) {
    const n = idx.numbers.get(r.label);
    const attrs: Record<string, string> = n !== undefined
      ? { 'data-fn-number': String(n), role: 'doc-noteref', 'aria-label': i18n.t('editor:footnote.ariaRef', { n }) }
      : { 'data-fn-missing': '', title: i18n.t('editor:footnote.missing') };
    if (!editable) attrs['tabindex'] = '0';
    decos.push(Decoration.node(r.pos, r.pos + 1, attrs));
  }
  const firstOfLabel = new Set<string>();
  for (const d of definitionsOf(doc)) {
    const label = d.node.attrs['label'] as string;
    const n = idx.numbers.get(label);
    const bound = !firstOfLabel.has(label);
    firstOfLabel.add(label);
    decos.push(Decoration.node(d.pos, d.pos + d.node.nodeSize, n !== undefined && bound
      ? { 'data-fn-number': String(n) }
      : { 'data-fn-unused': '', 'data-fn-unused-label': i18n.t('editor:footnote.unused') }));
    const first = d.node.firstChild;
    if (first?.isTextblock) {
      const pStart = d.pos + 1;
      const empty = first.content.size === 0 && d.node.childCount === 1;
      if (empty) {
        decos.push(Decoration.node(pStart, pStart + first.nodeSize, {
          class: 'pn-fn-empty',
          'data-placeholder': i18n.t('editor:footnote.placeholder'),
        }));
      }
      const end = pStart + 1 + first.content.size;
      // An empty definition shows its placeholder there instead; Escape
      // still goes back.
      if (n !== undefined && bound && !empty) {
        decos.push(Decoration.widget(end, () => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'pn-fn-back';
          b.setAttribute('data-fn-back', '');
          b.setAttribute('contenteditable', 'false');
          b.setAttribute('aria-label', i18n.t('editor:footnote.back'));
          b.title = i18n.t('editor:footnote.back');
          b.textContent = '\u21a9\uFE0E';
          return b;
        }, { side: 1, key: `fn-back-${label}`, ignoreSelection: true }));
      } else if (editable && !empty && (n === undefined || !bound)) {
        decos.push(Decoration.widget(end, () => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'pn-fn-remove';
          b.setAttribute('data-fn-remove', '');
          b.setAttribute('contenteditable', 'false');
          b.setAttribute('aria-label', i18n.t('editor:footnote.remove'));
          b.title = i18n.t('editor:footnote.remove');
          b.textContent = '\u00d7';
          return b;
        }, { side: 1, key: `fn-remove-${d.pos}`, ignoreSelection: true }));
      }
    }
  }
  return DecorationSet.create(doc, decos);
}

/** The hover card on a marker: the definition's text, read-only. */
class HoverCard {
  private card: HTMLDivElement | null = null;
  private timer = 0;
  private target: HTMLElement | null = null;

  constructor(private view: EditorView) {
    view.dom.addEventListener('pointerover', this.over);
    view.dom.addEventListener('pointerout', this.out);
    window.addEventListener('scroll', this.hide, true);
  }

  private over = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const sup = (e.target as Element | null)?.closest?.('sup[data-fn-ref]') as HTMLElement | null;
    if (!sup || sup === this.target) return;
    this.hide();
    this.target = sup;
    this.timer = window.setTimeout(() => this.show(sup), 350);
  };

  private out = (e: PointerEvent) => {
    const to = e.relatedTarget as Element | null;
    if (this.target && to && this.target.contains(to)) return;
    this.hide();
  };

  private show(sup: HTMLElement) {
    if (!sup.isConnected) return;
    const pos = this.view.posAtDOM(sup, 0);
    const ref = this.view.state.doc.nodeAt(pos);
    if (!ref || ref.type.name !== REF) return;
    const def = indexFootnotes(this.view.state.doc).defs.get(ref.attrs['label'] as string);
    if (!def) return;
    const lines: string[] = [];
    def.node.forEach((block) => lines.push(block.textContent));
    const text = lines.join('\n').trim();
    if (!text) return;
    const card = document.createElement('div');
    card.className = 'pn-fn-card';
    card.dir = 'auto';
    card.setAttribute('role', 'tooltip');
    card.textContent = text;
    document.body.append(card);
    const r = sup.getBoundingClientRect();
    const w = card.offsetWidth;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    const below = r.bottom + 6 + card.offsetHeight < window.innerHeight;
    card.style.left = `${left}px`;
    card.style.top = below ? `${r.bottom + 6}px` : `${r.top - 6 - card.offsetHeight}px`;
    this.card = card;
  }

  hide = () => {
    window.clearTimeout(this.timer);
    this.card?.remove();
    this.card = null;
    this.target = null;
  };

  destroy() {
    this.hide();
    this.view.dom.removeEventListener('pointerover', this.over);
    this.view.dom.removeEventListener('pointerout', this.out);
    window.removeEventListener('scroll', this.hide, true);
  }
}

const decoKey = new PluginKey<DecorationSet>('footnoteDecorations');

export const Footnotes = Extension.create({
  // Not 'footnotes': that is the section node's name, and TipTap keys storage
  // and its duplicate-name check by extension name.
  name: 'footnoteKit',

  addExtensions() {
    return [FootnoteDocument, FootnoteReference, FootnoteSection, FootnoteDefinition];
  },

  addInputRules() {
    return [
      // `[^label]` after a word becomes a marker. A label with no definition
      // gets an empty one, and the caret stays in the text.
      new InputRule({
        find: REF_PATTERN,
        handler: ({ state, range, match }) => {
          const label = match[1]!;
          const { tr } = state;
          tr.replaceWith(range.from, range.to, state.schema.nodes[REF]!.create({ label }));
          if (!indexFootnotes(tr.doc).defs.has(label)) insertDefinition(tr, emptyDefinition(state.schema, label));
          tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(range.from) + 1));
        },
      }),
      // `[^label]: ` at the start of a top-level line opens that definition.
      new InputRule({
        find: DEF_PATTERN,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.depth !== 1 || $from.parent.type.name !== 'paragraph') return null;
          const label = match[1]!;
          const { tr } = state;
          tr.delete(range.from, range.to);
          const para = tr.doc.resolve(tr.mapping.map(range.from)).parent;
          const paraPos = tr.mapping.map(range.from) - 1;
          const bodyCount = tr.doc.childCount - (sectionOf(tr.doc) ? 1 : 0);
          if (para.content.size === 0 && bodyCount > 1) tr.delete(paraPos, paraPos + para.nodeSize);
          const existing = indexFootnotes(tr.doc).defs.get(label);
          const at = existing ? existing.pos : insertDefinition(tr, emptyDefinition(state.schema, label));
          tr.setSelection(TextSelection.create(tr.doc, endOfDefinition(tr.doc, at)));
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    return {
      // From inside a definition, back to the marker the person came from.
      Escape: ({ editor }) => {
        const def = definitionAround(editor.state);
        return def ? jumpBack(editor.view, def.pos) : false;
      },
      // A selected marker opens its definition.
      Enter: ({ editor }) => {
        const sel = editor.state.selection;
        if (sel instanceof NodeSelection && sel.node.type.name === REF) return jumpToDefinition(editor.view, sel.from);
        // An empty last line of a definition leaves it: to the next
        // definition, or after the last one to the end of the body.
        const def = definitionAround(editor.state);
        const { $from, empty } = sel;
        if (!def || !empty || $from.parent.type.name !== 'paragraph' || $from.parent.content.size !== 0) return false;
        if ($from.depth < 2 || $from.node($from.depth - 1) !== def.node) return false;
        if ($from.index($from.depth - 1) !== def.node.childCount - 1) return false;
        const { state, view } = editor;
        const tr = state.tr;
        if (def.node.childCount > 1) tr.delete($from.before(), $from.after());
        const section = sectionOf(tr.doc)!;
        const defAfter = tr.mapping.map(def.pos);
        const defNode = tr.doc.nodeAt(defAfter)!;
        const nextPos = defAfter + defNode.nodeSize;
        const target = nextPos < section.pos + section.node.nodeSize - 1
          ? Selection.near(tr.doc.resolve(nextPos + 1), 1)
          : Selection.near(tr.doc.resolve(section.pos), -1);
        tr.setSelection(target);
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      // Backspace or Delete in an empty definition removes it.
      Backspace: ({ editor }) => removeEmptyDefinition(editor),
      Delete: ({ editor }) => removeEmptyDefinition(editor),
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin<JumpState>({
        key: jumpKey,
        state: {
          init: () => ({ backTo: null }),
          apply(tr, value) {
            const meta = tr.getMeta(jumpKey) as JumpState | undefined;
            if (meta) return meta;
            if (value.backTo === null || !tr.docChanged) return value;
            const mapped = tr.mapping.mapResult(value.backTo);
            return { backTo: mapped.deleted ? null : mapped.pos };
          },
        },
      }),
      new Plugin<DecorationSet>({
        key: decoKey,
        state: {
          init: (_c, state) => decorate(state.doc, editor.isEditable),
          apply: (tr, old, _o, state) => {
            if (tr.getMeta('footnoteEditable') || (tr.docChanged && footnotesTouched(tr))) return decorate(state.doc, editor.isEditable);
            return tr.docChanged ? old.map(tr.mapping, tr.doc) : old;
          },
        },
        view(view) {
          const card = new HoverCard(view);
          let editable = view.editable;
          return {
            update(v) {
              card.hide();
              if (v.editable !== editable) {
                editable = v.editable;
                v.dispatch(v.state.tr.setMeta('footnoteEditable', true));
              }
            },
            destroy() {
              card.destroy();
            },
          };
        },
        props: {
          decorations: (state) => decoKey.getState(state),
          handleClickOn(view, _pos, node, nodePos, event, direct) {
            if (!direct || node.type.name !== REF || event.button !== 0) return false;
            return jumpToDefinition(view, nodePos);
          },
          handleDOMEvents: {
            mousedown(view, event) {
              const el = (event.target as Element | null)?.closest?.('[data-fn-back], [data-fn-remove]');
              if (!el) return false;
              event.preventDefault();
              const pos = view.posAtDOM(el, 0);
              const $pos = view.state.doc.resolve(pos);
              for (let d = $pos.depth; d > 0; d--) {
                if ($pos.node(d).type.name !== DEF) continue;
                if (el.hasAttribute('data-fn-back')) jumpBack(view, $pos.before(d));
                else if (view.editable) removeDefinition(view, $pos.before(d));
                return true;
              }
              return true;
            },
            keydown(view, event) {
              // A marker reached with Tab in a read-only note.
              if (view.editable || event.key !== 'Enter') return false;
              const sup = (event.target as Element | null)?.closest?.('sup[data-fn-ref]');
              if (!sup) return false;
              event.preventDefault();
              return jumpToDefinition(view, view.posAtDOM(sup, 0));
            },
          },
          transformCopied: (slice, view) => carryDefinitions(slice, view.state.doc),
          handlePaste: (view, _event, slice) => pasteDefinitions(view, slice),
          handleDrop(view, event, slice, moved) {
            if (moved || slice.content.lastChild?.type.name !== SECTION) return false;
            const point = view.posAtCoords({ left: event.clientX, top: event.clientY });
            return !!point && pasteDefinitions(view, slice, point.pos);
          },
          transformPastedHTML: (html) => normalizePastedFootnotes(html),
        },
        filterTransaction: (tr) => !tr.docChanged || !footnotesTouched(tr) || carriesFit(tr),
        appendTransaction(trs, old, state) {
          if (!editor.isEditable || !trs.some((t) => t.docChanged && footnotesTouched(t))) return null;
          return repairFootnotes(state, trs, old);
        },
      }),
    ];
  },
});

