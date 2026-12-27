import { DOMParser as PMDOMParser, DOMSerializer, Fragment, Slice, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model';
import { dropPoint } from '@tiptap/pm/transform';
import type { Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import i18n from './i18n';
import { getUploadContext } from './image/upload';
import { sanitizePastedHtml } from './EncryptedImage';
import { DEF, REF, SECTION, SECTION_ATTRS, definitionsOf, indexFootnotes, sectionOf } from './footnoteIndex';

// Larger copies use the normal section.
const MAX_DEPTH = 16;
const MAX_CARRIES = 256;
const MAX_BYTES = 256 * 1024;

type Definitions = Map<string, ProseMirrorNode>;
type Marker = (node: ProseMirrorNode, label: string) => ProseMirrorNode;

function mapMarkers(content: Fragment, map: Marker): Fragment {
  const children: ProseMirrorNode[] = [];
  let changed = false;
  content.forEach((node) => {
    const child = node.type.name === REF ? map(node, node.attrs['label'] as string)
      : node.isLeaf ? node : node.copy(mapMarkers(node.content, map));
    changed ||= child !== node;
    children.push(child);
  });
  return changed ? Fragment.fromArray(children) : content;
}

function section(schema: Schema, defs: Definitions): ProseMirrorNode {
  return schema.nodes[SECTION]!.create(SECTION_ATTRS, [...defs.values()]);
}

/** A shared source travels once. A full section already carries even unused sources. */
export function carryDefinitions(slice: Slice, doc: ProseMirrorNode): Slice {
  const stored = sectionOf(doc);
  const last = slice.content.lastChild;
  if (!stored || last?.eq(stored.node)) return slice;
  const selected = last?.type.name === SECTION ? last : null;
  const { defs } = indexFootnotes(doc);
  const seen: Definitions = new Map();
  let bytes = 0;
  let flat = false;
  const encoder = new TextEncoder();
  const attach = (content: Fragment, depth: number): Fragment => mapMarkers(content, (node, label) => {
    const def = defs.get(label)?.node;
    if (!def || seen.has(label) || flat) return node;
    seen.set(label, def);
    if (depth >= MAX_DEPTH || seen.size > MAX_CARRIES) {
      flat = true;
      return node;
    }
    const nested = attach(def.content, depth + 1);
    if (flat) return node;
    const carry = carryHtml(def.copy(nested));
    bytes += encoder.encode(carry).length;
    if (bytes > MAX_BYTES) {
      flat = true;
      return node;
    }
    return node.type.create({ label, carry }, null, node.marks);
  });
  if (!selected) {
    const content = attach(slice.content, 0);
    if (!flat) return content === slice.content ? slice : new Slice(content, slice.openStart, slice.openEnd);
  } else {
    selected.forEach((def) => seen.set(def.attrs['label'] as string, def));
  }

  // A Map iterator visits entries appended during traversal, including shared
  // dependencies, without recursing through the definition graph.
  const collect = (fragment: Fragment) => fragment.descendants((node) => {
    if (node.type.name !== REF) return;
    const label = node.attrs['label'] as string;
    const def = defs.get(label);
    if (def && !seen.has(label)) seen.set(label, def.node);
  });
  collect(slice.content);
  for (const def of seen.values()) collect(def.content);
  const rest = selected ? slice.content.cut(0, slice.content.size - selected.nodeSize) : slice.content;
  const body = rest.firstChild?.isInline
    ? Fragment.from(doc.type.schema.nodes.paragraph!.create(null, [...rest.content])) : rest;
  return new Slice(body.append(Fragment.from(section(doc.type.schema, seen))), slice.openStart, 0);
}

/** The schema's own parser: the view caches it, from the same module as the nodes. */
function parserOf(schema: Schema): PMDOMParser {
  return (schema.cached['domParser'] as PMDOMParser | undefined) ?? PMDOMParser.fromSchema(schema);
}

/** A definition's content as HTML. Built in a detached document. */
function carryHtml(def: ProseMirrorNode): string {
  const doc = document.implementation.createHTMLDocument('');
  const holder = doc.createElement('div');
  const serializer = (def.type.schema.cached['domSerializer'] as DOMSerializer | undefined) ?? DOMSerializer.fromSchema(def.type.schema);
  holder.append(serializer.serializeFragment(def.content, { document: doc }));
  return holder.innerHTML;
}

/**
 * The definition a marker carries, as a node, or null. The HTML is never data
 * a node is built from: it goes through the paste's picture step (only the
 * app's own pictures stay) and is parsed in a detached document, which loads
 * and runs nothing, by the schema's own rules.
 */
function carriedNode(html: unknown, schema: Schema, label: string): ProseMirrorNode | null {
  if (typeof html !== 'string') return null;
  try {
    const holder = document.implementation.createHTMLDocument('').createElement('div');
    holder.innerHTML = sanitizePastedHtml(html, { store: false });
    const node = parserOf(schema).parse(holder, { topNode: schema.nodes[DEF]!.create({ label }) });
    node.check();
    return node;
  } catch {
    return null;
  }
}

/** Older copies can repeat the same HTML on many markers. Read each label once. */
function readCarries(content: Fragment, schema: Schema): Definitions | null {
  const defs: Definitions = new Map();
  let left = MAX_BYTES;
  let count = 0;
  let refused = false;
  const encoder = new TextEncoder();
  const read = (fragment: Fragment, depth: number) => {
    fragment.descendants((node) => {
      if (refused) return false;
      const html: unknown = node.attrs['carry'];
      if (node.type.name !== REF || typeof html !== 'string' || !html) return;
      const label = node.attrs['label'] as string;
      if (defs.has(label)) return;
      if (depth >= MAX_DEPTH || ++count > MAX_CARRIES || html.length > left || (left -= encoder.encode(html).length) < 0) {
        refused = true;
        return false;
      }
      const def = carriedNode(html, schema, label);
      if (!def) return;
      defs.set(label, def);
      read(def.content, depth + 1);
    });
  };
  read(content, 0);
  return refused ? null : defs;
}

export function carriedSection(content: Fragment, schema: Schema): ProseMirrorNode | null {
  if (content.lastChild?.type.name === SECTION) return null;
  const defs = readCarries(content, schema);
  return defs?.size ? section(schema, defs) : null;
}

function marker(node: ProseMirrorNode, label: string): ProseMirrorNode {
  return node.attrs['carry'] || node.attrs['label'] !== label ? node.type.create({ label }, null, node.marks) : node;
}

/** Equal text only binds when every referenced definition can bind too. */
function adoption(doc: ProseMirrorNode, incoming: Definitions) {
  const { defs } = indexFootnotes(doc);
  const parents = new Map<string, string[]>();
  const changed = new Set<string>();
  const used = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === REF || node.type.name === DEF) used.add(node.attrs['label'] as string);
  });
  for (const [label, def] of incoming) {
    const clean = mapMarkers(def.content, (node, child) => {
      if (!incoming.has(child)) used.add(child);
      const list = parents.get(child) ?? [];
      list.push(label);
      parents.set(child, list);
      return marker(node, child);
    });
    const existing = defs.get(label);
    if (existing && !existing.node.content.eq(clean)) changed.add(label);
  }
  for (const label of changed) {
    for (const parent of parents.get(label) ?? []) if (defs.has(parent)) changed.add(parent);
  }
  const names = new Map<string, string>();
  let next = 1;
  for (const label of used) if (/^\d{1,9}$/.test(label)) next = Math.max(next, Number(label) + 1);
  for (const label of incoming.keys()) {
    if (changed.has(label)) {
      while (used.has(String(next)) || incoming.has(String(next))) next++;
      names.set(label, String(next++));
    }
  }
  const bind: Marker = (node, label) => marker(node, names.get(label) ?? label);
  const add: Definitions = new Map();
  for (const [label, def] of incoming) {
    if (defs.has(label) && !changed.has(label)) continue;
    const name = names.get(label) ?? label;
    add.set(name, def.type.create({ label: name }, [...mapMarkers(def.content, bind).content]));
  }
  return { bind, add };
}

function insertDefinitions(tr: Transaction, add: Definitions): void {
  if (!add.size) return;
  const old = sectionOf(tr.doc);
  const extra = section(tr.doc.type.schema, add);
  if (!old) {
    tr.insert(tr.doc.content.size, extra);
    return;
  }
  // Number once with all incoming definitions present, so shared dependencies
  // count in the same order as the editor's decorations.
  const start = old.pos + 1;
  const end = start + old.node.content.size;
  const combined = tr.doc.copy(tr.doc.content.replaceChild(tr.doc.childCount - 1, old.node.copy(old.node.content.append(extra.content))));
  const { numbers } = indexFootnotes(combined);
  const rank = (node: ProseMirrorNode) => numbers.get(node.attrs['label'] as string) ?? Infinity;
  const pending = [...add.values()].sort((a, b) => rank(a) - rank(b));
  const groups: [number, ProseMirrorNode[]][] = [];
  let i = 0;
  for (const d of definitionsOf(tr.doc)) {
    const from = i;
    while (i < pending.length && rank(pending[i]!) < rank(d.node)) i++;
    if (i > from) groups.push([d.pos, pending.slice(from, i)]);
  }
  if (i < pending.length) groups.push([end, pending.slice(i)]);
  for (const [pos, nodes] of groups.reverse()) tr.insert(pos, nodes);
}

export function pasteDefinitions(view: EditorView, slice: Slice, drop?: number): boolean {
  const last = slice.content.lastChild;
  if (!view.editable) return false;
  const full = last?.type.name === SECTION;
  const incoming = full ? new Map<string, ProseMirrorNode>() : readCarries(slice.content, view.state.schema);
  if (!incoming) {
    reportOversizeClip();
    return true;
  }
  if (full) last.forEach((def) => {
    const label = def.attrs['label'] as string;
    if (!incoming.has(label)) incoming.set(label, def);
  });
  if (!incoming.size) return false;
  const rest = full ? slice.content.cut(0, slice.content.size - last.nodeSize) : slice.content;
  const { tr } = view.state;
  if (drop === undefined && tr.selection.from === 0 && tr.selection.to === tr.doc.content.size) tr.deleteSelection();
  const { bind, add } = adoption(tr.doc, incoming);
  if (rest.size) {
    const body = new Slice(mapMarkers(rest, bind), slice.openStart, full ? Slice.maxOpen(rest).openEnd : slice.openEnd);
    if (drop === undefined) tr.replaceSelection(body);
    else {
      const pos = dropPoint(tr.doc, drop, body) ?? drop;
      tr.replaceRange(pos, pos, body);
    }
  }
  insertDefinitions(tr, add);
  view.dispatch(drop === undefined ? tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste') : tr.setMeta('uiEvent', 'drop'));
  return true;
}

function reportOversizeClip() {
  getUploadContext()?.onNotice?.(i18n.t('editor:footnote.pasteTooLarge'));
}

// A drop or direct slice insertion can skip the paste handler. Refuse that
// transaction before it could displace the current selection.
export function carriesFit(tr: Transaction): boolean {
  if (readCarries(tr.doc.content, tr.doc.type.schema)) return true;
  reportOversizeClip();
  return false;
}

/** A selection, including a drop, can carry definitions without a section. */
export function repairCarriers(tr: Transaction): void {
  const refs: { node: ProseMirrorNode; pos: number }[] = [];
  tr.doc.descendants((node, pos) => {
    if (node.type.name === REF && node.attrs['carry']) refs.push({ node, pos });
  });
  if (!refs.length) return;
  const incoming = readCarries(tr.doc.content, tr.doc.type.schema) ?? new Map<string, ProseMirrorNode>();
  const { bind, add } = adoption(tr.doc, incoming);
  for (const { node, pos } of refs) {
    tr.setNodeMarkup(pos, undefined, bind(node, node.attrs['label'] as string).attrs);
  }
  insertDefinitions(tr, add);
}
