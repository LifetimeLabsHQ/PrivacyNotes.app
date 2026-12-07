/**
 * Deterministic two-sided balanced mind-map layout engine and pure tree
 * mutation helpers. Zero React and zero `@xyflow/react` imports.
 *
 * Spec: docs/internal/specs/canvas-xyflow.md (section 3.1 / 3.2)
 */
import { sanitizeCanvasAccent, type CanvasDoc, type CanvasStoredEdge, type CanvasStoredNode, type MindTreeNode } from './doc';

const MIND_PALETTE = ['blue', 'teal', 'green', 'yellow', 'pink', 'purple', 'orange', 'indigo'] as const;

const H_GAP = 56;
const V_GAP = 16;

interface MindLayoutNode {
  id: string;
  node: MindTreeNode;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  side: 'root' | 'left' | 'right';
  accent: string;
  collapsed: boolean;
  hiddenDescendantCount: number;
}

interface MindLayoutEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle: 'left' | 'right';
  targetHandle: 'left' | 'right';
  accent: string;
}

export interface MindLayoutResult {
  nodes: MindLayoutNode[];
  edges: MindLayoutEdge[];
}

/** Estimate rendered box dimensions with clean line-wrap height so sibling subtrees never overlap. */
function estimateMindNodeSize(node: MindTreeNode, depth: number): { width: number; height: number } {
  const isRoot = depth === 0;
  const extraPx = (!isRoot && node.children.length > 0 ? 34 : 0) + (node.link ? 24 : 0);
  const minW = (isRoot ? 156 : 112) + extraPx;
  const maxW = (isRoot ? 260 : 236) + extraPx;
  const padX = (isRoot ? 40 : 32) + extraPx;
  const padY = isRoot ? 26 : 18;
  const charW = isRoot ? 9 : 8.2;
  const lineH = isRoot ? 22 : 19;
  const minH = isRoot ? 48 : 36;

  const text = node.label.trim() || 'Idea';
  const rawLines = text.split(/\r?\n/);
  const maxCharsInLine = rawLines.reduce((m, l) => Math.max(m, l.length), 0);
  const width = Math.min(maxW, Math.max(minW, Math.round(maxCharsInLine * charW + padX)));
  const charsPerLine = Math.max(8, Math.floor((width - padX) / charW));

  let wrappedLines = 0;
  for (const line of rawLines) {
    wrappedLines += Math.max(1, Math.ceil(Math.max(1, line.length) / charsPerLine));
  }
  const height = Math.max(minH, wrappedLines * lineH + padY);
  return { width, height };
}

function countDescendants(node: MindTreeNode): number {
  let total = 0;
  for (const child of node.children) {
    total += 1 + countDescendants(child);
  }
  return total;
}

interface MeasureEntry {
  node: MindTreeNode;
  size: { width: number; height: number };
  subtreeH: number;
  collapsed: boolean;
  hiddenCount: number;
  children: MeasureEntry[];
}

function measureTree(node: MindTreeNode, collapsedIds: ReadonlySet<string>, depth: number): MeasureEntry {
  const size = estimateMindNodeSize(node, depth);
  const collapsed = depth > 0 && collapsedIds.has(node.id);
  const hiddenCount = collapsed ? countDescendants(node) : 0;
  if (collapsed || node.children.length === 0) {
    return { node, size, subtreeH: size.height, collapsed, hiddenCount, children: [] };
  }
  const children = node.children.map((c) => measureTree(c, collapsedIds, depth + 1));
  const childrenSpan =
    children.reduce((sum, c) => sum + c.subtreeH, 0) + V_GAP * (children.length - 1);
  return {
    node,
    size,
    subtreeH: Math.max(size.height, childrenSpan),
    collapsed,
    hiddenCount,
    children,
  };
}

/** Assign root children to left/right sides balancing total subtree heights while honoring explicit `side`. */
function splitRootSides(children: readonly MeasureEntry[]): {
  right: MeasureEntry[];
  left: MeasureEntry[];
} {
  const right: MeasureEntry[] = [];
  const left: MeasureEntry[] = [];
  let rightH = 0;
  let leftH = 0;

  for (const child of children) {
    if (child.node.side === 'left') {
      left.push(child);
      leftH += child.subtreeH + V_GAP;
    } else if (child.node.side === 'right') {
      right.push(child);
      rightH += child.subtreeH + V_GAP;
    } else if (rightH <= leftH) {
      right.push(child);
      rightH += child.subtreeH + V_GAP;
    } else {
      left.push(child);
      leftH += child.subtreeH + V_GAP;
    }
  }
  return { right, left };
}

/**
 * Deterministic balanced two-sided layout around root centered at `(0, 0)`.
 * Every sibling subtree occupies a disjoint vertical band so nodes never overlap.
 */
export function layoutMindTree(
  root: MindTreeNode,
  collapsedIds: ReadonlySet<string> = new Set(),
): MindLayoutResult {
  const rootMeasure = measureTree(root, collapsedIds, 0);
  const nodes: MindLayoutNode[] = [];
  const edges: MindLayoutEdge[] = [];

  const rootAccent = sanitizeCanvasAccent(root.accent) ?? '';
  const rootX = -rootMeasure.size.width / 2;
  const rootY = -rootMeasure.size.height / 2;
  nodes.push({
    id: root.id,
    node: root,
    x: rootX,
    y: rootY,
    width: rootMeasure.size.width,
    height: rootMeasure.size.height,
    depth: 0,
    side: 'root',
    accent: rootAccent,
    collapsed: false,
    hiddenDescendantCount: 0,
  });

  const placeSubtree = (
    entry: MeasureEntry,
    parentId: string,
    parentEdgeX: number,
    bandTop: number,
    side: 'left' | 'right',
    depth: number,
    inheritedAccent: string,
  ) => {
    const accent = sanitizeCanvasAccent(entry.node.accent) ?? inheritedAccent;
    const x = side === 'right' ? parentEdgeX + H_GAP : parentEdgeX - H_GAP - entry.size.width;
    const y = bandTop + (entry.subtreeH - entry.size.height) / 2;

    nodes.push({
      id: entry.node.id,
      node: entry.node,
      x,
      y,
      width: entry.size.width,
      height: entry.size.height,
      depth,
      side,
      accent,
      collapsed: entry.collapsed,
      hiddenDescendantCount: entry.hiddenCount,
    });

    edges.push({
      id: `e_${parentId}_${entry.node.id}`,
      source: parentId,
      target: entry.node.id,
      sourceHandle: side,
      targetHandle: side === 'right' ? 'left' : 'right',
      accent,
    });

    if (entry.children.length === 0) return;

    const totalChildrenH =
      entry.children.reduce((s, c) => s + c.subtreeH, 0) + V_GAP * (entry.children.length - 1);
    let cursorY = bandTop + (entry.subtreeH - totalChildrenH) / 2;
    const nextEdgeX = side === 'right' ? x + entry.size.width : x;

    for (const child of entry.children) {
      placeSubtree(child, entry.node.id, nextEdgeX, cursorY, side, depth + 1, accent);
      cursorY += child.subtreeH + V_GAP;
    }
  };

  const { right, left } = splitRootSides(rootMeasure.children);

  let paletteIdx = 0;
  const branchAccent = (m: MeasureEntry) => sanitizeCanvasAccent(m.node.accent) ?? MIND_PALETTE[paletteIdx++ % MIND_PALETTE.length]!;

  if (right.length > 0) {
    const totalH = right.reduce((s, c) => s + c.subtreeH, 0) + V_GAP * (right.length - 1);
    let cursorY = -totalH / 2;
    for (const child of right) {
      placeSubtree(child, root.id, rootX + rootMeasure.size.width, cursorY, 'right', 1, branchAccent(child));
      cursorY += child.subtreeH + V_GAP;
    }
  }

  if (left.length > 0) {
    const totalH = left.reduce((s, c) => s + c.subtreeH, 0) + V_GAP * (left.length - 1);
    let cursorY = -totalH / 2;
    for (const child of left) {
      placeSubtree(child, root.id, rootX, cursorY, 'left', 1, branchAccent(child));
      cursorY += child.subtreeH + V_GAP;
    }
  }

  return { nodes, edges };
}

export function mindTreeStats(root: MindTreeNode, targetId?: string): { count: number; targetDepth: number } {
  let count = 0;
  let targetDepth = -1;
  const walk = (n: MindTreeNode, depth: number) => {
    count += 1;
    if (n.id === targetId) targetDepth = depth;
    for (const c of n.children) walk(c, depth + 1);
  };
  walk(root, 0);
  return { count, targetDepth };
}

export function findMindNode(root: MindTreeNode, id: string): MindTreeNode | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const hit = findMindNode(child, id);
    if (hit) return hit;
  }
  return null;
}

function findMindParent(root: MindTreeNode, targetId: string): MindTreeNode | null {
  for (const child of root.children) {
    if (child.id === targetId) return root;
    const hit = findMindParent(child, targetId);
    if (hit) return hit;
  }
  return null;
}

export function updateMindNode(
  root: MindTreeNode,
  id: string,
  patch: Partial<Pick<MindTreeNode, 'label' | 'accent' | 'link' | 'side'>>,
): MindTreeNode {
  const apply = (n: MindTreeNode): MindTreeNode => {
    if (n.id === id) {
      const next: MindTreeNode = { ...n, ...patch };
      if ('accent' in patch && !patch.accent) delete next.accent;
      if ('link' in patch && !patch.link) delete next.link;
      if ('side' in patch && !patch.side) delete next.side;
      return next;
    }
    let changed = false;
    const children = n.children.map((c) => {
      const nc = apply(c);
      if (nc !== c) changed = true;
      return nc;
    });
    return changed ? { ...n, children } : n;
  };
  return apply(root);
}

/**
 * Recolor a mind-map branch cleanly: updates `id`'s accent and clears redundant
 * descendant accents that matched `prevEffectiveAccent` so whole-branch color
 * changes cascade across subtrees while deliberate child overrides stay intact.
 */
export function setMindBranchAccent(
  root: MindTreeNode,
  id: string,
  accent: string | undefined,
  prevEffectiveAccent?: string,
): MindTreeNode {
  const prevNorm = prevEffectiveAccent ? sanitizeCanvasAccent(prevEffectiveAccent) : undefined;
  const nextNorm = accent ? sanitizeCanvasAccent(accent) : undefined;
  const clearMatching = (node: MindTreeNode): MindTreeNode => {
    const nodeNorm = node.accent ? sanitizeCanvasAccent(node.accent) : undefined;
    const dropOwn = Boolean(prevNorm && nodeNorm && nodeNorm === prevNorm);
    let childrenChanged = false;
    const children = node.children.map((c) => {
      const nc = clearMatching(c);
      if (nc !== c) childrenChanged = true;
      return nc;
    });
    if (!dropOwn && !childrenChanged) return node;
    const copy: MindTreeNode = { ...node, children };
    if (dropOwn) delete copy.accent;
    return copy;
  };
  const apply = (node: MindTreeNode): MindTreeNode => {
    if (node.id === id) {
      const next: MindTreeNode = { ...node, children: node.children.map(clearMatching) };
      if (nextNorm) next.accent = nextNorm;
      else delete next.accent;
      return next;
    }
    let changed = false;
    const children = node.children.map((c) => {
      const nc = apply(c);
      if (nc !== c) changed = true;
      return nc;
    });
    return changed ? { ...node, children } : node;
  };
  return apply(root);
}

export function addMindChild(
  root: MindTreeNode,
  parentId: string,
  newId: string,
  label = 'New idea',
): MindTreeNode {
  const child: MindTreeNode = { id: newId, label, children: [] };
  if (parentId === root.id) {
    // Balance left vs right cleanly on root additions.
    const leftCount = root.children.filter((c) => c.side === 'left').length;
    const rightCount = root.children.filter((c) => c.side !== 'left').length;
    child.side = rightCount <= leftCount ? 'right' : 'left';
    return { ...root, children: [...root.children, child] };
  }
  const walk = (n: MindTreeNode): MindTreeNode => {
    if (n.id === parentId) return { ...n, children: [...n.children, child] };
    let changed = false;
    const children = n.children.map((c) => {
      const nc = walk(c);
      if (nc !== c) changed = true;
      return nc;
    });
    return changed ? { ...n, children } : n;
  };
  return walk(root);
}

export function addMindSibling(
  root: MindTreeNode,
  siblingId: string,
  newId: string,
  label = 'New idea',
): MindTreeNode {
  if (siblingId === root.id) return addMindChild(root, root.id, newId, label);
  const parent = findMindParent(root, siblingId);
  if (!parent) return root;

  const insert = (n: MindTreeNode): MindTreeNode => {
    if (n.id === parent.id) {
      const idx = n.children.findIndex((c) => c.id === siblingId);
      const ref = n.children[idx];
      const nextNode: MindTreeNode = {
        id: newId,
        label,
        ...(parent.id === root.id && ref?.side ? { side: ref.side } : {}),
        children: [],
      };
      const children = [...n.children];
      children.splice(idx + 1, 0, nextNode);
      return { ...n, children };
    }
    let changed = false;
    const children = n.children.map((c) => {
      const nc = insert(c);
      if (nc !== c) changed = true;
      return nc;
    });
    return changed ? { ...n, children } : n;
  };
  return insert(root);
}

export function deleteMindNode(
  root: MindTreeNode,
  targetId: string,
): { tree: MindTreeNode; focusId: string } {
  if (targetId === root.id) return { tree: root, focusId: root.id };
  let focusId = root.id;
  const remove = (n: MindTreeNode): MindTreeNode => {
    const idx = n.children.findIndex((c) => c.id === targetId);
    if (idx >= 0) {
      const siblingAfter = n.children[idx + 1];
      const siblingBefore = n.children[idx - 1];
      focusId = siblingAfter?.id ?? siblingBefore?.id ?? n.id;
      return { ...n, children: n.children.filter((c) => c.id !== targetId) };
    }
    let changed = false;
    const children = n.children.map((c) => {
      const nc = remove(c);
      if (nc !== c) changed = true;
      return nc;
    });
    return changed ? { ...n, children } : n;
  };
  return { tree: remove(root), focusId };
}

function isDescendantOf(ancestor: MindTreeNode, candidateId: string): boolean {
  if (ancestor.id === candidateId) return true;
  return ancestor.children.some((c) => isDescendantOf(c, candidateId));
}

/** Reparent `nodeId` under `newParentId`, rejecting root moves, self-drops, and cycles. */
export function reparentMindNode(
  root: MindTreeNode,
  nodeId: string,
  newParentId: string,
  dropSide?: 'left' | 'right',
): MindTreeNode {
  if (nodeId === root.id || nodeId === newParentId) return root;
  const moving = findMindNode(root, nodeId);
  const dest = findMindNode(root, newParentId);
  if (!moving || !dest) return root;
  if (isDescendantOf(moving, newParentId)) return root;

  const { tree: without } = deleteMindNode(root, nodeId);
  const cleanMoving: MindTreeNode =
    newParentId === root.id
      ? { ...moving, side: dropSide ?? moving.side ?? 'right' }
      : (() => {
          const { side: _s, ...rest } = moving;
          return rest;
        })();

  const attach = (n: MindTreeNode): MindTreeNode => {
    if (n.id === newParentId) return { ...n, children: [...n.children, cleanMoving] };
    let changed = false;
    const children = n.children.map((c) => {
      const nc = attach(c);
      if (nc !== c) changed = true;
      return nc;
    });
    return changed ? { ...n, children } : n;
  };
  return attach(without);
}

/** Spatial + hierarchical arrow-key navigation across visible mind map nodes. */
export function navigateMindNode(
  layout: MindLayoutResult,
  root: MindTreeNode,
  currentId: string,
  dir: 'up' | 'down' | 'left' | 'right',
): string | null {
  const cur = layout.nodes.find((n) => n.id === currentId);
  if (!cur) return root.id;

  if (dir === 'left' || dir === 'right') {
    if (cur.side === 'root') {
      const sideNodes = layout.nodes.filter((n) => n.depth === 1 && n.side === dir);
      if (!sideNodes.length) return null;
      return sideNodes[Math.floor(sideNodes.length / 2)]!.id;
    }
    const outward = (cur.side === 'right' && dir === 'right') || (cur.side === 'left' && dir === 'left');
    if (outward) {
      const childIds = new Set(cur.node.children.map((c) => c.id));
      const visibleChildren = layout.nodes.filter((n) => childIds.has(n.id));
      if (!visibleChildren.length) return null;
      return visibleChildren[Math.floor(visibleChildren.length / 2)]!.id;
    }
    return findMindParent(root, currentId)?.id ?? null;
  }

  // Up / down moves vertically among visible nodes at the same depth & side (or siblings first).
  const sameColumn = layout.nodes
    .filter((n) => n.side === cur.side && n.depth === cur.depth)
    .sort((a, b) => a.y - b.y);
  const idx = sameColumn.findIndex((n) => n.id === currentId);
  if (idx < 0) return null;
  const next = dir === 'up' ? sameColumn[idx - 1] : sameColumn[idx + 1];
  return next?.id ?? null;
}

/**
 * One-click conversion from a structured Mind map to a freely editable
 * Spatial Freeform board (`kind: 'board'`).
 */
export function mindTreeToSpatial(doc: CanvasDoc): CanvasDoc {
  if (doc.kind !== 'mindmap' || !doc.mindTree) return doc;
  const laidOut = layoutMindTree(doc.mindTree, new Set());

  const nodes: CanvasStoredNode[] = laidOut.nodes.map((ln) => ({
    id: ln.id,
    type: 'richNote',
    position: { x: Math.round(ln.x), y: Math.round(ln.y) },
    width: Math.max(150, ln.width),
    height: Math.max(72, ln.height),
    data: {
      title: ln.node.label,
      ...(ln.node.link ? { body: ln.node.link } : {}),
      ...(ln.accent !== 'default' ? { accent: ln.accent } : {}),
    },
  }));

  const edges: CanvasStoredEdge[] = laidOut.edges.map((le) => ({
    id: le.id,
    source: le.source,
    target: le.target,
    sourceHandle: le.sourceHandle,
    targetHandle: le.targetHandle,
    type: 'smart',
    data: {
      curve: 'bezier',
      arrow: true,
      ...(le.accent !== 'default' ? { accent: le.accent } : {}),
    },
  }));

  return {
    v: 1,
    kind: 'board',
    bg: doc.bg ?? 'dots',
    snapGrid: true,
    nodes,
    edges,
  };
}
