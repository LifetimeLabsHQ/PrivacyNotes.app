/**
 * Pure Canvas ('canvas') JSON document codec, presets, sanitizer, search text
 * extractor, and Markdown exporter. Zero React and zero `@xyflow/react`
 * imports so list rows, search, export, and tests read canvas items without
 * pulling xyflow onto the boot path.
 *
 * Spec: docs/internal/specs/canvas-xyflow.md (section 1.2)
 */
import { isRecord } from '../isRecord';
import { isLookColor, LOOK_COLORS, type LookColor } from '../itemStyles';
import { wholeNoteLink } from '../noteLinks';
import { HEX_COLOR_RE } from '../doodle/doodleFormat';

export type CanvasKind =
  | 'mindmap'
  | 'board'
  | 'brainstorm'
  | 'proscons'
  | 'flowchart'
  | 'decision'
  | 'orgchart'
  | 'familytree'
  | 'roadmap'
  | 'timeline'
  | 'storyboard'
  | 'moodboard';

export type CanvasNodeType =
  | 'mind'
  | 'richNote'
  | 'sticky'
  | 'checklist'
  | 'embed'
  | 'bookmark'
  | 'media'
  | 'swatch'
  | 'pill'
  | 'decision'
  | 'groupBox';

export type CanvasEdgeCurve = 'bezier' | 'step' | 'straight';
export type CanvasBgStyle = 'dots' | 'lines' | 'cross' | 'none';

export const CANVAS_KINDS: readonly CanvasKind[] = [
  'mindmap',
  'board',
  'brainstorm',
  'proscons',
  'flowchart',
  'decision',
  'orgchart',
  'familytree',
  'roadmap',
  'timeline',
  'storyboard',
  'moodboard',
];

const CANVAS_KIND_SET = new Set<string>(CANVAS_KINDS);

const CANVAS_NODE_TYPES: ReadonlySet<string> = new Set<CanvasNodeType>([
  'mind',
  'richNote',
  'sticky',
  'checklist',
  'embed',
  'bookmark',
  'media',
  'swatch',
  'pill',
  'decision',
  'groupBox',
]);

const EDGE_CURVES: ReadonlySet<string> = new Set<CanvasEdgeCurve>(['bezier', 'step', 'straight']);
const BG_STYLES: ReadonlySet<string> = new Set<CanvasBgStyle>(['dots', 'lines', 'cross', 'none']);

/** Legacy v0.949.0 canvas accent/sticky names mapped onto the canonical 12-color app palette. */
const LEGACY_COLOR_ALIASES: Readonly<Record<string, LookColor>> = {
  amber: 'yellow',
  rose: 'pink',
  slate: 'gray',
};

/** Normalize any canonical `LookColor` or legacy canvas color alias (`amber`, `rose`, `slate`). */
export function normalizeCanvasColor(raw: unknown): LookColor | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (isLookColor(trimmed)) return trimmed;
  return LEGACY_COLOR_ALIASES[trimmed];
}

export const MAX_CANVAS_NODES = 2000;
export const MAX_CANVAS_TREE_DEPTH = 64;
export const MAX_CANVAS_EDGES = 4000;
export const MAX_CANVAS_TEXT_LEN = 5000;
export const MAX_CHECKLIST_ITEMS = 100;
const MAX_CANVAS_COORD = 100_000;

const VALID_ID_CHARS_RE = /^[A-Za-z0-9_-]+$/;
function isValidCanvasId(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length >= 1 && raw.length <= 64 && VALID_ID_CHARS_RE.test(raw);
}
const PN_IMG_REF_RE = /^pn:img\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_LINK_SCHEMES = new Set(['https:', 'http:', 'mailto:', 'tel:']);

const RUNTIME_TOP_KEYS = new Set(['viewport', 'selected', 'dragging', 'measured', 'activeTool']);
const RUNTIME_NODE_KEYS = new Set(['selected', 'dragging', 'measured', 'resizing', 'positionAbsolute', 'internals']);
const RUNTIME_EDGE_KEYS = new Set(['selected', 'animated_internal']);
const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface MindTreeNode {
  id: string;
  label: string;
  side?: 'left' | 'right';
  accent?: string;
  link?: string;
  children: MindTreeNode[];
  [key: string]: unknown;
}

export interface CanvasChecklistItem {
  id: string;
  text: string;
  done: boolean;
  [key: string]: unknown;
}

export interface CanvasStoredNodeData {
  label?: string;
  title?: string;
  body?: string;
  text?: string;
  tone?: string;
  accent?: string;
  hex?: string;
  locked?: boolean;
  items?: CanvasChecklistItem[];
  noteTitle?: string;
  url?: string;
  src?: string;
  alt?: string;
  [key: string]: unknown;
}

export interface CanvasStoredNode {
  id: string;
  type: CanvasNodeType;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  parentId?: string;
  extent?: 'parent';
  data: CanvasStoredNodeData;
  [key: string]: unknown;
}

export interface CanvasStoredEdgeData {
  curve?: CanvasEdgeCurve;
  dashed?: boolean;
  animated?: boolean;
  arrow?: boolean;
  label?: string;
  accent?: string;
  [key: string]: unknown;
}

export interface CanvasStoredEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: 'smart';
  data?: CanvasStoredEdgeData;
  [key: string]: unknown;
}

export interface CanvasDoc {
  v: 1;
  kind: CanvasKind;
  bg?: CanvasBgStyle;
  snapGrid?: boolean;
  mindTree?: MindTreeNode;
  collapsedIds?: string[];
  nodes?: CanvasStoredNode[];
  edges?: CanvasStoredEdge[];
  [key: string]: unknown;
}

/**
 * Strip XML 1.0 illegal control characters (`#x00-#x08`, `#x0B`, `#x0C`,
 * `#x0E-#x1F`, `#xFFFE`, `#xFFFF`) and lone UTF-16 surrogates without using regex
 * lookbehind so Safari 16 stays safe and `DOMParser` never fails on pasted text.
 */
export function stripXmlInvalidChars(raw: string): string {
  let out = '';
  let last = 0;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < raw.length ? raw.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
        continue;
      }
      if (i > last) out += raw.slice(last, i);
      last = i + 1;
      continue;
    }
    const isIllegal =
      (code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f)) ||
      (code >= 0xdc00 && code <= 0xdfff) ||
      code === 0xfffe ||
      code === 0xffff;
    if (isIllegal) {
      if (i > last) out += raw.slice(last, i);
      last = i + 1;
    }
  }
  if (last === 0) return raw;
  if (last < raw.length) out += raw.slice(last);
  return out;
}

export type CanvasTranslate = (key: string) => string;

export function translateCanvas(t: CanvasTranslate | undefined, key: string, fallback: string): string {
  return t ? t(key) : fallback;
}

function clampText(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = stripXmlInvalidChars(raw);
  if (cleaned.length <= MAX_CANVAS_TEXT_LEN) return cleaned;
  let sliced = cleaned.slice(0, MAX_CANVAS_TEXT_LEN);
  const last = sliced.charCodeAt(sliced.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) sliced = sliced.slice(0, -1);
  return sliced;
}

function optionalText(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return clampText(raw);
}

export const DEFAULT_SWATCH_HEX = '#C85A3F';

export function sanitizeCanvasHex(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return undefined;
  return trimmed.toUpperCase();
}

export function sanitizeCanvasAccent(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  const palette = normalizeCanvasColor(trimmed);
  if (palette) return palette;
  if (HEX_COLOR_RE.test(trimmed)) return trimmed.toLowerCase();
  return undefined;
}

export function sanitizeStickyTone(raw: unknown): LookColor | 'none' | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'none') return 'none';
  return normalizeCanvasColor(trimmed);
}

export function sanitizeCanvasLink(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_CANVAS_TEXT_LEN) return undefined;
  // Disallow ASCII control characters and newlines in links.
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return undefined;
  }
  if (wholeNoteLink(trimmed) !== null) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (ALLOWED_LINK_SCHEMES.has(parsed.protocol.toLowerCase())) return trimmed;
  } catch {
    // Reject relative or unparseable schemes.
  }
  return undefined;
}

/** Convenience normalization for user-entered link inputs (e.g. `example.com` -> `https://example.com`). */
export function normalizeUserCanvasLink(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const direct = sanitizeCanvasLink(trimmed);
  if (direct) return direct;
  if (!trimmed.startsWith('[[') && !/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && /^[^\s/:]+\.[^\s/]+/.test(trimmed)) {
    return sanitizeCanvasLink(`https://${trimmed}`);
  }
  return undefined;
}

export function sanitizeCanvasMediaSrc(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return PN_IMG_REF_RE.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

function copyExtras(
  src: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
  dropKeys: ReadonlySet<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    if (PROTOTYPE_KEYS.has(key) || knownKeys.has(key) || dropKeys.has(key)) continue;
    const val = src[key];
    if (val !== undefined) out[key] = val;
  }
  return out;
}

function allocUniqueId(raw: unknown, prefix: string, used: Set<string>, counter: { next: number }): string {
  if (isValidCanvasId(raw) && !used.has(raw)) {
    used.add(raw);
    return raw;
  }
  let candidate = `${prefix}_${counter.next++}`;
  while (used.has(candidate)) {
    candidate = `${prefix}_${counter.next++}`;
  }
  used.add(candidate);
  return candidate;
}

const KNOWN_MIND_KEYS = new Set(['id', 'label', 'side', 'accent', 'link', 'children']);

function sanitizeMindTree(
  raw: unknown,
  usedIds: Set<string>,
  idMap: Map<string, string>,
  counter: { next: number },
  budget: { count: number },
  depth: number,
): MindTreeNode | undefined {
  if (!isRecord(raw)) return undefined;
  if (depth > MAX_CANVAS_TREE_DEPTH || budget.count >= MAX_CANVAS_NODES) return undefined;
  budget.count += 1;

  const rawId = typeof raw.id === 'string' ? raw.id : '';
  const id = allocUniqueId(raw.id, 'm', usedIds, counter);
  if (rawId && !idMap.has(rawId)) idMap.set(rawId, id);

  const label = clampText(raw.label, depth === 0 ? 'Central Idea' : '');
  const side = raw.side === 'left' || raw.side === 'right' ? raw.side : undefined;
  const accent = sanitizeCanvasAccent(raw.accent);
  const link = sanitizeCanvasLink(raw.link);

  const children: MindTreeNode[] = [];
  if (Array.isArray(raw.children) && depth < MAX_CANVAS_TREE_DEPTH) {
    for (const child of raw.children) {
      if (budget.count >= MAX_CANVAS_NODES) break;
      const sanitized = sanitizeMindTree(child, usedIds, idMap, counter, budget, depth + 1);
      if (sanitized) children.push(sanitized);
    }
  }

  return {
    ...copyExtras(raw, KNOWN_MIND_KEYS, RUNTIME_NODE_KEYS),
    id,
    label,
    ...(side ? { side } : {}),
    ...(accent ? { accent } : {}),
    ...(link ? { link } : {}),
    children,
  };
}

const KNOWN_CHECKLIST_KEYS = new Set(['id', 'text', 'done']);

function sanitizeChecklistItems(raw: unknown): CanvasChecklistItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CanvasChecklistItem[] = [];
  const used = new Set<string>();
  const counter = { next: 1 };
  for (const item of raw) {
    if (out.length >= MAX_CHECKLIST_ITEMS) break;
    if (!isRecord(item)) continue;
    const id = allocUniqueId(item.id, 'c', used, counter);
    out.push({
      ...copyExtras(item, KNOWN_CHECKLIST_KEYS, PROTOTYPE_KEYS),
      id,
      text: clampText(item.text, ''),
      done: item.done === true,
    });
  }
  return out;
}

const KNOWN_NODE_DATA_KEYS = new Set([
  'label', 'title', 'body', 'text', 'tone', 'accent', 'hex', 'locked',
  'items', 'noteTitle', 'url', 'src', 'alt',
]);

function sanitizeNodeData(raw: unknown): CanvasStoredNodeData {
  if (!isRecord(raw)) return {};
  const label = optionalText(raw.label);
  const title = optionalText(raw.title);
  const body = optionalText(raw.body);
  const text = optionalText(raw.text);
  const tone = sanitizeStickyTone(raw.tone);
  const accent = sanitizeCanvasAccent(raw.accent);
  const hex = sanitizeCanvasHex(raw.hex);
  const locked = raw.locked === true ? true : undefined;
  const items = sanitizeChecklistItems(raw.items);
  const noteTitle = optionalText(raw.noteTitle);
  const url = sanitizeCanvasLink(raw.url);
  const src = sanitizeCanvasMediaSrc(raw.src);
  const alt = optionalText(raw.alt);

  return {
    ...copyExtras(raw, KNOWN_NODE_DATA_KEYS, PROTOTYPE_KEYS),
    ...(label !== undefined ? { label } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(tone ? { tone } : {}),
    ...(accent ? { accent } : {}),
    ...(hex ? { hex } : {}),
    ...(locked ? { locked } : {}),
    ...(items ? { items } : {}),
    ...(noteTitle !== undefined ? { noteTitle } : {}),
    ...(url ? { url } : {}),
    ...(src ? { src } : {}),
    ...(alt !== undefined ? { alt } : {}),
  };
}

const KNOWN_NODE_KEYS = new Set(['id', 'type', 'position', 'width', 'height', 'parentId', 'extent', 'data']);
const KNOWN_EDGE_DATA_KEYS = new Set(['curve', 'dashed', 'animated', 'arrow', 'label', 'accent']);
const KNOWN_EDGE_KEYS = new Set(['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'type', 'data']);
const KNOWN_TOP_KEYS = new Set(['v', 'kind', 'bg', 'snapGrid', 'mindTree', 'collapsedIds', 'nodes', 'edges']);

function finiteNum(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
}

function clampCoord(raw: unknown): number {
  const n = finiteNum(raw) ?? 0;
  const clamped = Math.max(-MAX_CANVAS_COORD, Math.min(MAX_CANVAS_COORD, n));
  return Math.round(clamped * 100) / 100;
}

function positiveSize(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.min(20_000, Math.round(raw)) : undefined;
}

function sanitizeHandle(raw: unknown): string | null | undefined {
  if (raw === null) return null;
  if (!isValidCanvasId(raw)) return undefined;
  return raw;
}

/**
 * Parse and sanitize a stored Canvas JSON document.
 * Returns `null` on invalid JSON or unknown major version; a `null` parse
 * must NEVER be overwritten on save.
 */
export function parseCanvas(raw: string): CanvasDoc | null {
  if (!raw || !raw.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== 1) return null;
  if (typeof parsed.kind !== 'string' || !CANVAS_KIND_SET.has(parsed.kind)) return null;
  const kind = parsed.kind as CanvasKind;

  const bg = typeof parsed.bg === 'string' && BG_STYLES.has(parsed.bg) ? (parsed.bg as CanvasBgStyle) : undefined;
  const snapGrid = typeof parsed.snapGrid === 'boolean' ? parsed.snapGrid : undefined;

  const extras = copyExtras(parsed, KNOWN_TOP_KEYS, RUNTIME_TOP_KEYS);

  if (kind === 'mindmap') {
    const usedIds = new Set<string>();
    const idMap = new Map<string, string>();
    const counter = { next: 1 };
    const budget = { count: 0 };
    const mindTree = sanitizeMindTree(parsed.mindTree, usedIds, idMap, counter, budget, 0) ?? {
      id: 'root',
      label: 'Central Idea',
      children: [],
    };
    const collapsedIds: string[] = [];
    if (Array.isArray(parsed.collapsedIds)) {
      const seenCollapsed = new Set<string>();
      for (const cid of parsed.collapsedIds) {
        if (typeof cid !== 'string') continue;
        const mapped = idMap.get(cid) ?? (usedIds.has(cid) ? cid : undefined);
        if (mapped && !seenCollapsed.has(mapped)) {
          seenCollapsed.add(mapped);
          collapsedIds.push(mapped);
        }
      }
    }
    return {
      ...extras,
      v: 1,
      kind,
      ...(bg ? { bg } : {}),
      ...(snapGrid !== undefined ? { snapGrid } : {}),
      mindTree,
      ...(collapsedIds.length ? { collapsedIds } : {}),
    };
  }

  const usedNodeIds = new Set<string>();
  const nodeIdMap = new Map<string, string>();
  const nodeCounter = { next: 1 };
  const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes.slice(0, MAX_CANVAS_NODES) : [];

  // Two pass sanitization for nodes so parentId remapping works even if a child precedes its parent.
  const intermediate: Array<{ raw: Record<string, unknown>; id: string; rawParentId?: string }> = [];
  for (const item of rawNodes) {
    if (!isRecord(item)) continue;
    const rawId = typeof item.id === 'string' ? item.id : '';
    const id = allocUniqueId(item.id, 'n', usedNodeIds, nodeCounter);
    if (rawId && !nodeIdMap.has(rawId)) nodeIdMap.set(rawId, id);
    intermediate.push({
      raw: item,
      id,
      rawParentId: typeof item.parentId === 'string' ? item.parentId : undefined,
    });
  }

  const rawNodesSanitized: CanvasStoredNode[] = intermediate.map(({ raw: item, id, rawParentId }) => {
    const type: CanvasNodeType =
      typeof item.type === 'string' && CANVAS_NODE_TYPES.has(item.type) ? (item.type as CanvasNodeType) : 'richNote';
    const posRaw = isRecord(item.position) ? item.position : {};
    const position = {
      x: clampCoord(posRaw.x),
      y: clampCoord(posRaw.y),
    };
    const width = positiveSize(item.width);
    const height = positiveSize(item.height);
    const parentMapped = rawParentId ? (nodeIdMap.get(rawParentId) ?? (usedNodeIds.has(rawParentId) ? rawParentId : undefined)) : undefined;
    const parentId = parentMapped && parentMapped !== id ? parentMapped : undefined;
    const extent = parentId && item.extent === 'parent' ? ('parent' as const) : undefined;
    return {
      ...copyExtras(item, KNOWN_NODE_KEYS, RUNTIME_NODE_KEYS),
      id,
      type,
      position,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(parentId ? { parentId } : {}),
      ...(extent ? { extent } : {}),
      data: sanitizeNodeData(item.data),
    };
  });

  // Break multi-node parentId cycles and topologically order parents before children (React Flow subflow invariant).
  const sanitizedById = new Map(rawNodesSanitized.map((n) => [n.id, n]));
  const visitState = new Map<string, 1 | 2>();
  const nodes: CanvasStoredNode[] = [];
  const visitNode = (node: CanvasStoredNode) => {
    const st = visitState.get(node.id);
    if (st === 2) return;
    visitState.set(node.id, 1);
    if (node.parentId) {
      const parent = sanitizedById.get(node.parentId);
      if (!parent || visitState.get(parent.id) === 1) {
        delete node.parentId;
        delete node.extent;
      } else {
        visitNode(parent);
      }
    }
    visitState.set(node.id, 2);
    nodes.push(node);
  };
  for (const n of rawNodesSanitized) visitNode(n);

  const usedEdgeIds = new Set<string>();
  const edgeCounter = { next: 1 };
  const rawEdges = Array.isArray(parsed.edges) ? parsed.edges.slice(0, MAX_CANVAS_EDGES) : [];
  const edges: CanvasStoredEdge[] = [];
  for (const item of rawEdges) {
    if (!isRecord(item)) continue;
    const rawSource = typeof item.source === 'string' ? item.source : '';
    const rawTarget = typeof item.target === 'string' ? item.target : '';
    const source = nodeIdMap.get(rawSource) ?? (usedNodeIds.has(rawSource) ? rawSource : '');
    const target = nodeIdMap.get(rawTarget) ?? (usedNodeIds.has(rawTarget) ? rawTarget : '');
    if (!source || !target) continue;

    const id = allocUniqueId(item.id, 'e', usedEdgeIds, edgeCounter);
    const rawData = isRecord(item.data) ? item.data : undefined;
    const data: CanvasStoredEdgeData | undefined = rawData
      ? {
          ...copyExtras(rawData, KNOWN_EDGE_DATA_KEYS, PROTOTYPE_KEYS),
          ...(typeof rawData.curve === 'string' && EDGE_CURVES.has(rawData.curve)
            ? { curve: rawData.curve as CanvasEdgeCurve }
            : {}),
          ...(typeof rawData.dashed === 'boolean' ? { dashed: rawData.dashed } : {}),
          ...(typeof rawData.animated === 'boolean' ? { animated: rawData.animated } : {}),
          ...(typeof rawData.arrow === 'boolean' ? { arrow: rawData.arrow } : {}),
          ...(typeof rawData.label === 'string' ? { label: clampText(rawData.label) } : {}),
          ...(sanitizeCanvasAccent(rawData.accent) ? { accent: sanitizeCanvasAccent(rawData.accent) } : {}),
        }
      : undefined;

    const sourceHandle = sanitizeHandle(item.sourceHandle);
    const targetHandle = sanitizeHandle(item.targetHandle);

    edges.push({
      ...copyExtras(item, KNOWN_EDGE_KEYS, RUNTIME_EDGE_KEYS),
      id,
      source,
      target,
      ...(sourceHandle !== undefined ? { sourceHandle } : {}),
      ...(targetHandle !== undefined ? { targetHandle } : {}),
      type: 'smart',
      ...(data && Object.keys(data).length > 0 ? { data } : {}),
    });
  }

  return {
    ...extras,
    v: 1,
    kind,
    ...(bg ? { bg } : {}),
    ...(snapGrid !== undefined ? { snapGrid } : {}),
    nodes,
    edges,
  };
}

/** Serialize a Canvas document cleanly, stripping runtime-only fields. */
export function serializeCanvas(doc: CanvasDoc): string {
  const extras = copyExtras(doc as Record<string, unknown>, KNOWN_TOP_KEYS, RUNTIME_TOP_KEYS);
  if (doc.kind === 'mindmap') {
    const clean: CanvasDoc = {
      ...extras,
      v: 1,
      kind: 'mindmap',
      ...(doc.bg ? { bg: doc.bg } : {}),
      ...(doc.snapGrid !== undefined ? { snapGrid: doc.snapGrid } : {}),
      mindTree: doc.mindTree ?? { id: 'root', label: 'Central Idea', children: [] },
      ...(doc.collapsedIds?.length ? { collapsedIds: doc.collapsedIds } : {}),
    };
    return JSON.stringify(clean);
  }
  const nodes = (doc.nodes ?? []).map((n) => {
    const nodeExtras = copyExtras(n as Record<string, unknown>, KNOWN_NODE_KEYS, RUNTIME_NODE_KEYS);
    return {
      ...nodeExtras,
      id: n.id,
      type: n.type,
      position: {
        x: Math.round(n.position.x * 100) / 100,
        y: Math.round(n.position.y * 100) / 100,
      },
      ...(n.width !== undefined ? { width: Math.round(n.width) } : {}),
      ...(n.height !== undefined ? { height: Math.round(n.height) } : {}),
      ...(n.parentId ? { parentId: n.parentId } : {}),
      ...(n.parentId && n.extent ? { extent: n.extent } : {}),
      data: n.data,
    };
  });
  const edges = (doc.edges ?? []).map((e) => {
    const edgeExtras = copyExtras(e as Record<string, unknown>, KNOWN_EDGE_KEYS, RUNTIME_EDGE_KEYS);
    return {
      ...edgeExtras,
      id: e.id,
      source: e.source,
      target: e.target,
      ...(e.sourceHandle !== undefined ? { sourceHandle: e.sourceHandle } : {}),
      ...(e.targetHandle !== undefined ? { targetHandle: e.targetHandle } : {}),
      type: 'smart' as const,
      ...(e.data && Object.keys(e.data).length > 0 ? { data: e.data } : {}),
    };
  });
  const clean: CanvasDoc = {
    ...extras,
    v: 1,
    kind: doc.kind,
    ...(doc.bg ? { bg: doc.bg } : {}),
    ...(doc.snapGrid !== undefined ? { snapGrid: doc.snapGrid } : {}),
    nodes,
    edges,
  };
  return JSON.stringify(clean);
}

/** Deterministic clean starter presets for all 12 Canvas kinds. */
export function createCanvasPreset(kind: CanvasKind, t?: CanvasTranslate): CanvasDoc {
  const tr = (key: string, fallback: string) => translateCanvas(t, key, fallback);
  switch (kind) {
    case 'mindmap':
      return {
        v: 1,
        kind: 'mindmap',
        bg: 'dots',
        mindTree: {
          id: 'root',
          label: tr('notes:canvas.preset.mindRoot', 'Central Idea'),
          children: [
            { id: 'b1', label: tr('notes:canvas.preset.mindTheme', 'Key theme'), side: 'right', accent: 'blue', children: [] },
            { id: 'b2', label: tr('notes:canvas.preset.mindNext', 'Next step'), side: 'left', accent: 'teal', children: [] },
          ],
        },
      };
    case 'board':
      return {
        v: 1,
        kind: 'board',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          {
            id: 'n1',
            type: 'richNote',
            position: { x: 80, y: 80 },
            width: 240,
            height: 140,
            data: {
              title: tr('notes:canvas.tools.richNote', 'Note card'),
              body: tr('notes:canvas.preset.boardBody', 'Double-click to edit or right-click to add cards.'),
            },
          },
          {
            id: 'n2',
            type: 'sticky',
            position: { x: 370, y: 80 },
            width: 190,
            height: 140,
            data: { text: tr('notes:canvas.preset.boardSticky', 'Quick idea'), tone: 'yellow' },
          },
        ],
        edges: [],
      };
    case 'brainstorm':
      return {
        v: 1,
        kind: 'brainstorm',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          { id: 'g_ideas', type: 'groupBox', position: { x: 40, y: 40 }, width: 240, height: 300, data: { label: tr('notes:canvas.preset.brainstormIdeas', 'Ideas'), accent: 'blue' } },
          { id: 'bs_1', type: 'sticky', parentId: 'g_ideas', extent: 'parent', position: { x: 20, y: 52 }, width: 200, height: 100, data: { text: tr('notes:canvas.preset.brainstormAngle', 'Big bold angle'), tone: 'blue' } },
          { id: 'bs_2', type: 'sticky', parentId: 'g_ideas', extent: 'parent', position: { x: 20, y: 172 }, width: 200, height: 100, data: { text: tr('notes:canvas.preset.brainstormSimplify', 'What if we simplify?'), tone: 'yellow' } },
          { id: 'g_questions', type: 'groupBox', position: { x: 310, y: 40 }, width: 240, height: 300, data: { label: tr('notes:canvas.preset.brainstormQuestions', 'Questions'), accent: 'yellow' } },
          { id: 'bs_3', type: 'sticky', parentId: 'g_questions', extent: 'parent', position: { x: 20, y: 52 }, width: 200, height: 100, data: { text: tr('notes:canvas.preset.brainstormFirst', 'Who needs this first?'), tone: 'pink' } },
          { id: 'bs_4', type: 'sticky', parentId: 'g_questions', extent: 'parent', position: { x: 20, y: 172 }, width: 200, height: 100, data: { text: tr('notes:canvas.preset.brainstormCut', 'What can we cut?'), tone: 'yellow' } },
          { id: 'g_wins', type: 'groupBox', position: { x: 580, y: 40 }, width: 240, height: 300, data: { label: tr('notes:canvas.preset.brainstormWins', 'Quick wins'), accent: 'green' } },
          { id: 'bs_5', type: 'sticky', parentId: 'g_wins', extent: 'parent', position: { x: 20, y: 52 }, width: 200, height: 100, data: { text: tr('notes:canvas.preset.brainstormShip', 'Ship small improvement'), tone: 'green' } },
          { id: 'bs_6', type: 'sticky', parentId: 'g_wins', extent: 'parent', position: { x: 20, y: 172 }, width: 200, height: 100, data: { text: tr('notes:canvas.preset.brainstormDraft', 'Share draft notes'), tone: 'green' } },
        ],
        edges: [],
      };
    case 'moodboard':
      return {
        v: 1,
        kind: 'moodboard',
        bg: 'dots',
        snapGrid: false,
        nodes: [
          {
            id: 'm_hero',
            type: 'media',
            position: { x: 40, y: 40 },
            width: 280,
            height: 220,
            data: { alt: tr('notes:canvas.preset.moodHero', 'Hero image') },
          },
          {
            id: 'm_detail',
            type: 'media',
            position: { x: 344, y: 40 },
            width: 220,
            height: 156,
            data: { alt: tr('notes:canvas.preset.moodDetail', 'Texture & detail') },
          },
          {
            id: 'm_sw1',
            type: 'swatch',
            position: { x: 588, y: 40 },
            width: 140,
            height: 132,
            data: { label: tr('notes:canvas.preset.moodTerracotta', 'Terracotta'), hex: '#C85A3F' },
          },
          {
            id: 'm_sw2',
            type: 'swatch',
            position: { x: 748, y: 40 },
            width: 140,
            height: 132,
            data: { label: tr('notes:canvas.preset.moodSand', 'Warm Sand'), hex: '#E6CFA8' },
          },
          {
            id: 'm_sw3',
            type: 'swatch',
            position: { x: 588, y: 192 },
            width: 140,
            height: 132,
            data: { label: tr('notes:canvas.preset.moodSlate', 'Deep Slate'), hex: '#2F4858' },
          },
          {
            id: 'm_st1',
            type: 'sticky',
            position: { x: 344, y: 216 },
            width: 220,
            height: 132,
            data: { text: tr('notes:canvas.preset.moodVibe', 'Warm, tactile, calm lighting'), tone: 'yellow' },
          },
          {
            id: 'm_st2',
            type: 'sticky',
            position: { x: 40, y: 280 },
            width: 280,
            height: 96,
            data: { text: tr('notes:canvas.preset.moodHint', 'Drop photos, hex swatches, and quick notes anywhere.'), tone: 'blue' },
          },
        ],
        edges: [],
      };
    case 'proscons':
      return {
        v: 1,
        kind: 'proscons',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          {
            id: 'g_pros',
            type: 'groupBox',
            position: { x: 40, y: 40 },
            width: 280,
            height: 260,
            data: { label: tr('notes:canvas.preset.prosTitle', 'Pros'), accent: 'green' },
          },
          {
            id: 'p1',
            type: 'sticky',
            parentId: 'g_pros',
            extent: 'parent',
            position: { x: 24, y: 56 },
            width: 232,
            height: 100,
            data: { text: tr('notes:canvas.preset.prosItem', 'Clear upside'), tone: 'green' },
          },
          {
            id: 'g_cons',
            type: 'groupBox',
            position: { x: 360, y: 40 },
            width: 280,
            height: 260,
            data: { label: tr('notes:canvas.preset.consTitle', 'Cons'), accent: 'pink' },
          },
          {
            id: 'c1',
            type: 'sticky',
            parentId: 'g_cons',
            extent: 'parent',
            position: { x: 24, y: 56 },
            width: 232,
            height: 100,
            data: { text: tr('notes:canvas.preset.consItem', 'Main trade-off'), tone: 'pink' },
          },
        ],
        edges: [],
      };
    case 'flowchart':
      return {
        v: 1,
        kind: 'flowchart',
        bg: 'lines',
        snapGrid: true,
        nodes: [
          { id: 'start', type: 'pill', position: { x: 220, y: 40 }, width: 140, height: 48, data: { label: tr('notes:canvas.preset.flowStart', 'Begin'), accent: 'blue' } },
          { id: 'step1', type: 'richNote', position: { x: 185, y: 140 }, width: 210, height: 96, data: { title: tr('notes:canvas.preset.flowProcess', 'Process'), body: tr('notes:canvas.preset.flowAction', 'Core action') } },
          { id: 'check', type: 'decision', position: { x: 195, y: 290 }, width: 190, height: 96, data: { label: tr('notes:canvas.preset.flowReady', 'Ready?'), accent: 'yellow' } },
          { id: 'done', type: 'pill', position: { x: 220, y: 450 }, width: 140, height: 48, data: { label: tr('common:actions.done', 'Done'), accent: 'green' } },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'step1', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true } },
          { id: 'e2', source: 'step1', target: 'check', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true } },
          { id: 'e3', source: 'check', target: 'done', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true, label: tr('trackers:custom.yes', 'Yes') } },
        ],
      };
    case 'decision':
      return {
        v: 1,
        kind: 'decision',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          { id: 'q1', type: 'decision', position: { x: 220, y: 40 }, width: 200, height: 96, data: { label: tr('notes:canvas.preset.decisionChoice', 'Key choice?'), accent: 'yellow' } },
          { id: 'optA', type: 'richNote', position: { x: 60, y: 200 }, width: 210, height: 104, data: { title: tr('notes:canvas.preset.decisionOptA', 'Option A'), body: tr('notes:canvas.preset.decisionFast', 'Fast path'), accent: 'blue' } },
          { id: 'optB', type: 'richNote', position: { x: 370, y: 200 }, width: 210, height: 104, data: { title: tr('notes:canvas.preset.decisionOptB', 'Option B'), body: tr('notes:canvas.preset.decisionSafe', 'Safe path'), accent: 'teal' } },
          { id: 'outA', type: 'pill', position: { x: 95, y: 360 }, width: 140, height: 48, data: { label: tr('notes:canvas.preset.decisionOutA', 'Outcome A'), accent: 'green' } },
        ],
        edges: [
          { id: 'e1', source: 'q1', target: 'optA', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'bezier', arrow: true, label: tr('notes:canvas.preset.decisionPathA', 'Path A') } },
          { id: 'e2', source: 'q1', target: 'optB', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'bezier', arrow: true, label: tr('notes:canvas.preset.decisionPathB', 'Path B') } },
          { id: 'e3', source: 'optA', target: 'outA', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'bezier', arrow: true } },
        ],
      };
    case 'orgchart':
      return {
        v: 1,
        kind: 'orgchart',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          { id: 'lead', type: 'richNote', position: { x: 210, y: 40 }, width: 200, height: 92, data: { title: tr('notes:canvas.preset.orgLead', 'Lead'), body: tr('notes:canvas.preset.orgRole', 'Role or owner'), accent: 'blue' } },
          { id: 't1', type: 'richNote', position: { x: 60, y: 190 }, width: 200, height: 92, data: { title: tr('notes:canvas.preset.orgTeamA', 'Team A'), body: tr('notes:canvas.preset.orgFocus', 'Focus area'), accent: 'teal' } },
          { id: 't2', type: 'richNote', position: { x: 360, y: 190 }, width: 200, height: 92, data: { title: tr('notes:canvas.preset.orgTeamB', 'Team B'), body: tr('notes:canvas.preset.orgFocus', 'Focus area'), accent: 'purple' } },
        ],
        edges: [
          { id: 'e1', source: 'lead', target: 't1', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true } },
          { id: 'e2', source: 'lead', target: 't2', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true } },
        ],
      };
    case 'familytree':
      return {
        v: 1,
        kind: 'familytree',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          { id: 'ft_gp', type: 'richNote', position: { x: 210, y: 40 }, width: 210, height: 92, data: { title: tr('notes:canvas.preset.familyGrandparents', 'Grandparents'), body: tr('notes:canvas.preset.familyGen1', 'Generation 1'), accent: 'yellow' } },
          { id: 'ft_p1', type: 'richNote', position: { x: 50, y: 190 }, width: 200, height: 92, data: { title: tr('notes:canvas.preset.familyParent1', 'Parent 1'), body: tr('notes:canvas.preset.familyGen2', 'Generation 2'), accent: 'teal' } },
          { id: 'ft_p2', type: 'richNote', position: { x: 380, y: 190 }, width: 200, height: 92, data: { title: tr('notes:canvas.preset.familyParent2', 'Parent 2'), body: tr('notes:canvas.preset.familyGen2', 'Generation 2'), accent: 'blue' } },
          { id: 'ft_c1', type: 'richNote', position: { x: 50, y: 340 }, width: 200, height: 92, data: { title: tr('notes:canvas.preset.familyChild1', 'Child 1'), body: tr('notes:canvas.preset.familyGen3', 'Generation 3'), accent: 'green' } },
          { id: 'ft_c2', type: 'richNote', position: { x: 380, y: 340 }, width: 200, height: 92, data: { title: tr('notes:canvas.preset.familyChild2', 'Child 2'), body: tr('notes:canvas.preset.familyGen3', 'Generation 3'), accent: 'purple' } },
        ],
        edges: [
          { id: 'fe1', source: 'ft_gp', target: 'ft_p1', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true } },
          { id: 'fe2', source: 'ft_gp', target: 'ft_p2', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true } },
          { id: 'fe3', source: 'ft_p1', target: 'ft_c1', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true } },
          { id: 'fe4', source: 'ft_p2', target: 'ft_c2', sourceHandle: 'bottom', targetHandle: 'top', type: 'smart', data: { curve: 'step', arrow: true } },
        ],
      };
    case 'roadmap':
      return {
        v: 1,
        kind: 'roadmap',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          { id: 'now', type: 'groupBox', position: { x: 40, y: 40 }, width: 240, height: 240, data: { label: tr('shell:calendar.now', 'Now'), accent: 'blue' } },
          {
            id: 'now1',
            type: 'checklist',
            parentId: 'now',
            extent: 'parent',
            position: { x: 20, y: 54 },
            width: 200,
            height: 140,
            data: { title: tr('notes:canvas.preset.roadmapMilestone', 'Milestone 1'), items: [{ id: 'c1', text: tr('notes:canvas.preset.roadmapScope', 'Define scope'), done: false }] },
          },
          { id: 'next', type: 'groupBox', position: { x: 310, y: 40 }, width: 240, height: 240, data: { label: tr('common:actions.next', 'Next'), accent: 'teal' } },
          { id: 'later', type: 'groupBox', position: { x: 580, y: 40 }, width: 240, height: 240, data: { label: tr('notes:canvas.preset.roadmapLater', 'Later'), accent: 'gray' } },
        ],
        edges: [],
      };
    case 'timeline':
      return {
        v: 1,
        kind: 'timeline',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          { id: 'tl_1', type: 'richNote', position: { x: 40, y: 120 }, width: 200, height: 112, data: { title: tr('notes:canvas.preset.timelineKickoff', 'Kickoff'), body: tr('notes:canvas.preset.timelineResearch', 'Goals and research'), accent: 'blue' } },
          { id: 'tl_2', type: 'richNote', position: { x: 340, y: 120 }, width: 200, height: 112, data: { title: tr('notes:canvas.preset.roadmapMilestone', 'Milestone 1'), body: tr('notes:canvas.preset.timelinePrototype', 'Core prototype'), accent: 'teal' } },
          { id: 'tl_3', type: 'richNote', position: { x: 640, y: 120 }, width: 200, height: 112, data: { title: tr('notes:canvas.preset.timelineBeta', 'Beta test'), body: tr('notes:canvas.preset.timelineFeedback', 'Feedback and polish'), accent: 'yellow' } },
          { id: 'tl_4', type: 'richNote', position: { x: 940, y: 120 }, width: 200, height: 112, data: { title: tr('notes:canvas.preset.timelineLaunch', 'Launch'), body: tr('notes:canvas.preset.timelineRelease', 'Release day'), accent: 'green' } },
        ],
        edges: [
          { id: 'tle1', source: 'tl_1', target: 'tl_2', sourceHandle: 'right', targetHandle: 'left', type: 'smart', data: { curve: 'straight', arrow: true, label: tr('notes:canvas.preset.timelineW1', 'Week 1') } },
          { id: 'tle2', source: 'tl_2', target: 'tl_3', sourceHandle: 'right', targetHandle: 'left', type: 'smart', data: { curve: 'straight', arrow: true, label: tr('notes:canvas.preset.timelineW4', 'Week 4') } },
          { id: 'tle3', source: 'tl_3', target: 'tl_4', sourceHandle: 'right', targetHandle: 'left', type: 'smart', data: { curve: 'straight', arrow: true, label: tr('notes:canvas.preset.timelineW8', 'Week 8') } },
        ],
      };
    case 'storyboard':
      return {
        v: 1,
        kind: 'storyboard',
        bg: 'dots',
        snapGrid: true,
        nodes: [
          { id: 's1', type: 'richNote', position: { x: 40, y: 80 }, width: 210, height: 140, data: { title: tr('notes:canvas.preset.storyScene1', 'Scene 1'), body: tr('notes:canvas.preset.storyOpening', 'Opening moment'), accent: 'blue' } },
          { id: 's2', type: 'richNote', position: { x: 300, y: 80 }, width: 210, height: 140, data: { title: tr('notes:canvas.preset.storyScene2', 'Scene 2'), body: tr('notes:canvas.preset.storyTurn', 'Key turn'), accent: 'yellow' } },
          { id: 's3', type: 'richNote', position: { x: 560, y: 80 }, width: 210, height: 140, data: { title: tr('notes:canvas.preset.storyScene3', 'Scene 3'), body: tr('notes:canvas.preset.storyResolution', 'Resolution'), accent: 'green' } },
        ],
        edges: [
          { id: 'e1', source: 's1', target: 's2', sourceHandle: 'right', targetHandle: 'left', type: 'smart', data: { curve: 'straight', arrow: true } },
          { id: 'e2', source: 's2', target: 's3', sourceHandle: 'right', targetHandle: 'left', type: 'smart', data: { curve: 'straight', arrow: true } },
        ],
      };
  }
}

type CanvasSummary = {
  kind: CanvasKind;
  count: number;
  unit: 'nodes' | 'cards' | 'steps' | 'phases';
};

const MAX_SUMMARY_CACHE = 256;
const summaryCache = new Map<string, CanvasSummary | null>();

/** Wipe cached decrypted canvas summaries when vault locks or signs out. */
export function clearCanvasSummaryCache(): void {
  summaryCache.clear();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pn-security-clear', clearCanvasSummaryCache);
}

function countMindNodes(node: MindTreeNode): number {
  let total = 1;
  for (const child of node.children) total += countMindNodes(child);
  return total;
}

function canvasSummaryKey(body: string): string {
  // Compact 128-bit fingerprint + UTF-16 length so summaryCache never retains decrypted Canvas JSON plaintext.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  const n = body.length;
  for (let i = 0; i < n; i++) {
    const c = body.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + (i & 0xff)), 0x85ebca6b);
    const rc = body.charCodeAt(n - 1 - i);
    h3 = Math.imul(h3 ^ rc, 0xc2b2ae35);
    h4 = Math.imul(h4 ^ ((c << 5) - c + i), 0x27d4eb2f);
  }
  return `${n}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}:${(h3 >>> 0).toString(36)}:${(h4 >>> 0).toString(36)}`;
}

function readCachedSummary(body: string): CanvasSummary | null {
  const key = body.length <= 200_000 ? canvasSummaryKey(body) : null;
  if (key && summaryCache.has(key)) return summaryCache.get(key) ?? null;
  const doc = parseCanvas(body);
  let computed: CanvasSummary | null = null;
  if (doc) {
    if (doc.kind === 'mindmap') {
      computed = {
        kind: 'mindmap',
        count: doc.mindTree ? countMindNodes(doc.mindTree) : 0,
        unit: 'nodes',
      };
    } else {
      const nodes = doc.nodes ?? [];
      if (doc.kind === 'flowchart' || doc.kind === 'decision' || doc.kind === 'timeline' || doc.kind === 'storyboard') {
        computed = { kind: doc.kind, count: nodes.length, unit: 'steps' };
      } else if (doc.kind === 'roadmap') {
        const groups = nodes.filter((n) => n.type === 'groupBox').length;
        computed = { kind: 'roadmap', count: groups > 0 ? groups : nodes.length, unit: 'phases' };
      } else if (doc.kind === 'orgchart' || doc.kind === 'familytree') {
        computed = { kind: doc.kind, count: nodes.length, unit: 'nodes' };
      } else {
        computed = { kind: doc.kind, count: nodes.length, unit: 'cards' };
      }
    }
  }
  if (key) {
    if (summaryCache.size >= MAX_SUMMARY_CACHE) {
      const oldest = summaryCache.keys().next().value;
      if (oldest !== undefined) summaryCache.delete(oldest);
    }
    summaryCache.set(key, computed);
  }
  return computed;
}

/** Fast safe kind lookup for list rows and header filter dropdowns. */
export function canvasKindOf(body: string): CanvasKind {
  return readCachedSummary(body)?.kind ?? 'board';
}

/** Kind + item count summary for list rows and grid cards. */
export function canvasSummary(body: string): CanvasSummary {
  const hit = readCachedSummary(body);
  return hit ? { ...hit } : { kind: 'board', count: 0, unit: 'cards' };
}

function collectMindText(node: MindTreeNode, out: string[]): void {
  const label = node.label.trim();
  if (label) out.push(label);
  for (const child of node.children) collectMindText(child, out);
}

/**
 * Extract human-readable text from a Canvas body for MiniSearch indexing and
 * list previews. Never includes JSON syntax or raw media/URL scaffolding.
 */
export function canvasText(body: string): string {
  const doc = parseCanvas(body);
  if (!doc) return '';
  const out: string[] = [];
  if (doc.kind === 'mindmap') {
    if (doc.mindTree) collectMindText(doc.mindTree, out);
    return out.join('\n');
  }
  for (const n of doc.nodes ?? []) {
    const d = n.data;
    for (const s of [d.title, d.label, d.text, d.body, d.noteTitle, d.alt, d.hex]) {
      if (typeof s === 'string' && s.trim()) out.push(s.trim());
    }
    if (d.url && !d.url.startsWith('[[')) out.push(d.url);
    if (Array.isArray(d.items)) {
      for (const item of d.items) {
        if (item.text.trim()) out.push(item.text.trim());
      }
    }
  }
  for (const e of doc.edges ?? []) {
    if (e.data?.label?.trim()) out.push(e.data.label.trim());
  }
  return out.join('\n');
}

function collectMindLinks(node: MindTreeNode, out: string[]): void {
  if (node.link && wholeNoteLink(node.link) !== null) out.push(node.link);
  if (node.label.includes('[[')) out.push(node.label);
  for (const child of node.children) collectMindLinks(child, out);
}

/**
 * Extract note-link text (`[[Note]]`) from a Canvas body for Connections and
 * Graph View: covers mind-map node links, spatial NoteEmbed cards, bookmark
 * note-links, and inline note-links written inside cards or checklists.
 */
export function canvasLinkText(body: string): string {
  const doc = parseCanvas(body);
  if (!doc) return '';
  const out: string[] = [];
  if (doc.kind === 'mindmap') {
    if (doc.mindTree) collectMindLinks(doc.mindTree, out);
    return out.join('\n');
  }
  for (const n of doc.nodes ?? []) {
    const d = n.data;
    if (n.type === 'embed' && d.noteTitle) {
      const clean = d.noteTitle.trim().replace(/^\[\[+/, '').replace(/\]\]+$/, '').trim();
      if (clean) out.push(`[[${clean}]]`);
    }
    if (d.url && wholeNoteLink(d.url) !== null) out.push(d.url);
    for (const s of [d.title, d.label, d.text, d.body]) {
      if (typeof s === 'string' && s.includes('[[')) out.push(s);
    }
    if (Array.isArray(d.items)) {
      for (const item of d.items) {
        if (item.text.includes('[[')) out.push(item.text);
      }
    }
  }
  return out.join('\n');
}

/** True when a valid Canvas document holds zero nodes/text content. */
export function isEmptyCanvas(body: string): boolean {
  const doc = parseCanvas(body);
  if (!doc) return false;
  if (doc.kind === 'mindmap') {
    if (!doc.mindTree) return true;
    return doc.mindTree.children.length === 0 && !doc.mindTree.label.trim();
  }
  return (doc.nodes ?? []).length === 0;
}

const PRESET_BODIES = new Set<string>(
  CANVAS_KINDS.map((k) => {
    const raw = serializeCanvas(createCanvasPreset(k));
    const parsed = parseCanvas(raw);
    return parsed ? serializeCanvas(parsed) : raw;
  }),
);

/** True when a body matches an untouched starter preset in English or active locale. */
export function isUntouchedCanvasPreset(body: string, t?: CanvasTranslate): boolean {
  const doc = parseCanvas(body);
  if (!doc) return false;
  const serialized = serializeCanvas(doc);
  if (PRESET_BODIES.has(serialized)) return true;
  if (!t) return false;
  const localizedRaw = serializeCanvas(createCanvasPreset(doc.kind, t));
  const localizedDoc = parseCanvas(localizedRaw);
  return serialized === (localizedDoc ? serializeCanvas(localizedDoc) : localizedRaw);
}

/** Flatten newlines for single-line Markdown list items and escape brackets in inline link text. */
export function markdownInlineText(raw: string, escapeBrackets = false): string {
  const single = raw.replace(/\r?\n+/g, ' ').trim();
  return escapeBrackets ? single.replace(/[\\[\]]/g, '\\$&') : single;
}

/** Format a `[text](url)` Markdown link safely for arbitrary labels and URLs. */
export function formatMarkdownLink(label: string, url: string, fallbackLabel = 'Link'): string {
  const safeLabel = markdownInlineText(label, true) || fallbackLabel;
  const safeUrl = url
    .replace(/\r?\n/g, '')
    .trim()
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
  return `[${safeLabel}](${safeUrl})`;
}

/** Export a Mind map tree as a clean indented Markdown list. */
export function mindTreeToMarkdown(
  tree: MindTreeNode,
  depth = 0,
  labels?: { untitled?: string; link?: string },
): string {
  const indent = '  '.repeat(depth);
  const rawLabel = markdownInlineText(tree.label) || labels?.untitled || 'Untitled';
  const line = tree.link
    ? tree.link.startsWith('[[')
      ? `${indent}- ${rawLabel} (${markdownInlineText(tree.link)})`
      : `${indent}- ${formatMarkdownLink(rawLabel, tree.link, labels?.link)}`
    : `${indent}- ${rawLabel}`;
  const lines = [line];
  for (const child of tree.children) {
    lines.push(mindTreeToMarkdown(child, depth + 1, labels));
  }
  return lines.join('\n');
}

/** Compute canvas-space `(x, y)` coordinates of a stored node by walking ancestor groups with cycle guard. */
export function absOrigin(
  node: CanvasStoredNode,
  nodeById: ReadonlyMap<string, CanvasStoredNode>,
): { x: number; y: number } {
  let x = node.position.x;
  let y = node.position.y;
  let parentId = node.parentId;
  const seen = new Set<string>([node.id]);
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = nodeById.get(parentId);
    if (!parent) break;
    x += parent.position.x;
    y += parent.position.y;
    parentId = parent.parentId;
  }
  return { x, y };
}

/**
 * Clone a subset of spatial nodes and their internal edges for Copy/Paste and
 * Duplicate. Expands selected groupBoxes to include children, converts orphaned
 * child coordinates to canvas space, clears locks, offsets top-level nodes, and
 * regenerates fresh safe IDs.
 */
export function cloneCanvasSubgraph(
  allNodes: readonly CanvasStoredNode[],
  allEdges: readonly CanvasStoredEdge[],
  selectedIds: readonly string[],
  offset: { x: number; y: number },
  makeNodeId: () => string,
  makeEdgeId: () => string,
): { nodes: CanvasStoredNode[]; edges: CanvasStoredEdge[] } {
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  const picked = new Set(selectedIds.filter((id) => nodeById.has(id)));
  if (picked.size === 0) return { nodes: [], edges: [] };

  // Include all descendants of selected groupBoxes.
  let addedChild = true;
  while (addedChild) {
    addedChild = false;
    for (const n of allNodes) {
      if (n.parentId && picked.has(n.parentId) && !picked.has(n.id)) {
        picked.add(n.id);
        addedChild = true;
      }
    }
  }

  const idMap = new Map<string, string>();
  for (const n of allNodes) {
    if (picked.has(n.id)) idMap.set(n.id, makeNodeId());
  }

  const clonedNodes: CanvasStoredNode[] = [];
  for (const n of allNodes) {
    const newId = idMap.get(n.id);
    if (!newId) continue;
    const parentIncluded = !!(n.parentId && idMap.has(n.parentId));
    const origin = parentIncluded ? n.position : absOrigin(n, nodeById);
    const position = parentIncluded
      ? { x: origin.x, y: origin.y }
      : {
          x: Math.round((origin.x + offset.x) * 100) / 100,
          y: Math.round((origin.y + offset.y) * 100) / 100,
        };
    const nextData: CanvasStoredNodeData = {
      ...n.data,
      locked: undefined,
      ...(Array.isArray(n.data.items)
        ? { items: n.data.items.map((it) => ({ ...it })) }
        : {}),
    };
    if (nextData.locked === undefined) delete nextData.locked;

    clonedNodes.push({
      ...n,
      id: newId,
      position,
      parentId: parentIncluded ? idMap.get(n.parentId!) : undefined,
      extent: parentIncluded ? n.extent : undefined,
      data: nextData,
    });
  }

  const clonedEdges: CanvasStoredEdge[] = [];
  for (const e of allEdges) {
    const newSource = idMap.get(e.source);
    const newTarget = idMap.get(e.target);
    if (!newSource || !newTarget) continue;
    clonedEdges.push({
      ...e,
      id: makeEdgeId(),
      source: newSource,
      target: newTarget,
      ...(e.data ? { data: { ...e.data } } : {}),
    });
  }

  return { nodes: clonedNodes, edges: clonedEdges };
}
