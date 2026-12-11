import { ambientLabelOpacity, lerp, nodeRadius } from './geometry';
import { resolveNodeColor, truncateGraphLabel } from './theme';
import type { CanvasFrameContext, CanvasNode, DeferredHaloLabel } from './types';

// 4. Nodes + tiered, collision-free Smart Labels
export function drawNodesAndLabels(
  ctx: CanvasRenderingContext2D,
  frame: CanvasFrameContext,
  deferredHaloLabels: readonly DeferredHaloLabel[],
): void {
  const {
    width,
    height,
    zoom,
    toScreenX,
    toScreenY,
    positions,
    nodes: curNodes,
    showAllLabels: curAllLabels,
    searchMatchIds: curSearch,
    palette,
    fonts,
    hoverId,
    hoverP,
    hoverNeighbors,
    validSelected,
    selectedNeighbors,
    searchActive,
    narrowSearch,
    showSearchHalos,
    measureCached,
  } = frame;

  const visibleNodeBoxes: Array<{ id: string; x0: number; y0: number; x1: number; y1: number }> = [];
  const labelCandidates: Array<{
    node: CanvasNode;
    sx: number;
    sy: number;
    r: number;
    labelAlpha: number;
    isSel: boolean;
    isHov: boolean;
    tier: 0 | 1 | 2;
    priority: number;
  }> = [];

  for (let i = 0; i < curNodes.length; i++) {
    const node = curNodes[i]!;
    const body = positions.get(node.id);
    if (!body) continue;
    const sx = toScreenX(body.x);
    const sy = toScreenY(body.y);
    const r = Math.max(1.8, nodeRadius(node) * zoom);

    // Viewport cull (keep generous margin for labels)
    if (sx < -120 || sx > width + 120 || sy < -60 || sy > height + 60) continue;

    if (r >= 3) {
      const padNode = r + 1.5;
      visibleNodeBoxes.push({ id: node.id, x0: sx - padNode, y0: sy - padNode, x1: sx + padNode, y1: sy + padNode });
    }

    const col = resolveNodeColor(node, palette);
    const isSel = node.id === validSelected;
    const isHov = node.id === hoverId;
    const inHoverHood = hoverId !== null && (isHov || Boolean(hoverNeighbors?.has(node.id)));
    const inSelHood = validSelected !== null && (isSel || Boolean(selectedNeighbors?.has(node.id)));
    const matchesSearch = searchActive && curSearch!.has(node.id);

    const baseNodeAlpha = validSelected ? (inSelHood ? 1 : 0.78) : 1;
    const hoverNodeAlpha = inHoverHood ? 1 : 0.18;
    let nodeAlpha = hoverId ? lerp(baseNodeAlpha, hoverNodeAlpha, hoverP) : baseNodeAlpha;
    if (searchActive && !matchesSearch) nodeAlpha = 0.18;

    ctx.save();
    ctx.globalAlpha = nodeAlpha;

    // Soft layered halo for selected, hovered, or focused search match
    if (isSel || (isHov && hoverP > 0.1) || (matchesSearch && showSearchHalos)) {
      const haloCol = matchesSearch && showSearchHalos ? palette.success : col;
      ctx.beginPath();
      ctx.arc(sx, sy, r + 7, 0, Math.PI * 2);
      ctx.fillStyle = haloCol;
      ctx.globalAlpha = nodeAlpha * 0.16;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(sx, sy, r + 3.5, 0, Math.PI * 2);
      ctx.globalAlpha = nodeAlpha * 0.14;
      ctx.fill();
      ctx.globalAlpha = nodeAlpha;
    }

    // Node body
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    if (node.kind === 'missing') {
      ctx.fillStyle = palette.surface;
      ctx.fill();
      ctx.setLineDash([3, 2.5]);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = palette.muted;
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (node.kind === 'folderHub') {
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = palette.ringWhite;
      ctx.stroke();
      if (node.memberCount != null && r >= 10) {
        const countPx = Math.max(Math.round(fonts.metaPx * 0.82), Math.min(Math.round(fonts.smallPx), Math.round(r * 0.68)));
        ctx.font = `700 ${countPx}px ${fonts.sans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = palette.ringWhite;
        ctx.fillText(String(node.memberCount), sx, sy + 0.5);
      }
    } else {
      ctx.fillStyle = col;
      ctx.fill();
      if (isSel || isHov) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = palette.ringWhite;
        ctx.stroke();
      } else if (r >= 4) {
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = palette.surface;
        ctx.stroke();
      }
    }

    // Pin dot at top-right of pinned nodes
    if (body.pinned) {
      ctx.beginPath();
      ctx.arc(sx + r * 0.72, sy - r * 0.72, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = palette.warning;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = palette.surface;
      ctx.stroke();
    }

    ctx.restore();

    // Classify smart label tier and continuous zoom opacity
    if (nodeAlpha > 0.25) {
      const isTier0 = isHov || isSel || node.kind === 'folderHub' || (matchesSearch && narrowSearch);
      const isTier1 = !isTier0 && (inHoverHood || inSelHood);

      let tier: 0 | 1 | 2 | null = null;
      let labelAlpha = nodeAlpha;

      if (isTier0) {
        tier = 0;
      } else if (isTier1) {
        tier = 1;
      } else if (curAllLabels) {
        tier = 2;
      } else {
        const zoomFade = ambientLabelOpacity(node.degree, zoom, curNodes.length);
        if (zoomFade > 0.08) {
          tier = 2;
          labelAlpha = nodeAlpha * zoomFade;
        }
      }

      if (tier !== null) {
        const priority =
          (isHov ? 200_000 : 0) +
          (isSel ? 100_000 : 0) +
          (inHoverHood ? 40_000 : 0) +
          (inSelHood ? 30_000 : 0) +
          (matchesSearch ? 15_000 : 0) +
          (node.kind === 'folderHub' ? 8_000 : 0) +
          node.degree * 100 +
          (node.kind === 'missing' ? -20 : 0);
        labelCandidates.push({ node, sx, sy, r, labelAlpha, isSel, isHov, tier, priority });
      }
    }
  }

  labelCandidates.sort((a, b) => b.priority - a.priority);
  const placedBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const padX = zoom < 0.7 ? 18 : 10;
  const padY = zoom < 0.7 ? 14 : 6;
  const maxLabelChars = zoom < 0.55 ? 20 : zoom < 0.9 ? 24 : 28;
  // Viewport-scaled ambient label budget keeps galaxy views serene and uncluttered.
  const maxAmbientLabels = curAllLabels
    ? Number.POSITIVE_INFINITY
    : Math.max(10, Math.min(40, Math.round(((width * height) / 30_000) * Math.min(1.6, Math.max(0.45, zoom)))));
  let ambientPlaced = 0;

  const collidesAny = (
    box: { x0: number; y0: number; x1: number; y1: number },
  ): boolean => {
    for (let j = 0; j < placedBoxes.length; j++) {
      const p = placedBoxes[j]!;
      if (box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0) return true;
    }
    return false;
  };

  const collidesNode = (
    box: { x0: number; y0: number; x1: number; y1: number },
    ignoreId?: string,
  ): boolean => {
    if (visibleNodeBoxes.length > 400) return false;
    for (let j = 0; j < visibleNodeBoxes.length; j++) {
      const p = visibleNodeBoxes[j]!;
      if (p.id === ignoreId) continue;
      if (box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0) return true;
    }
    return false;
  };

  const drawCandidateLabel = (c: (typeof labelCandidates)[number]) => {
    const weight = c.isSel || c.isHov || c.node.kind === 'folderHub' ? 600 : 500;
    const font = `${weight} ${fonts.smallPx}px ${fonts.sans}`;
    const text = truncateGraphLabel(c.node.title, c.isHov || c.isSel ? 34 : maxLabelChars);
    const textW = measureCached(font, text);
    const halfW = textW / 2 + (c.tier === 2 && !curAllLabels ? padX / 2 : 6);
    const ly = c.sy + c.r + 13.5;
    const extraY = c.tier === 2 && !curAllLabels ? padY : 6;
    const box = { x0: c.sx - halfW, y0: ly - 11 - extraY / 2, x1: c.sx + halfW, y1: ly + 3 + extraY / 2 };

    if (!c.isHov && !c.isSel && !curAllLabels) {
      if (c.tier === 2 && ambientPlaced >= maxAmbientLabels) return;
      if (collidesAny(box)) return;
      if (c.tier === 2 && collidesNode({ x0: c.sx - textW / 2 - 2, y0: ly - 10, x1: c.sx + textW / 2 + 2, y1: ly + 2 }, c.node.id)) return;
    }
    placedBoxes.push(box);
    if (c.tier === 2) ambientPlaced += 1;

    ctx.save();
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.globalAlpha = c.labelAlpha;
    ctx.strokeStyle = palette.surface;
    ctx.strokeText(text, c.sx, ly);
    ctx.fillStyle = c.node.kind === 'missing' ? palette.muted : palette.text;
    ctx.fillText(text, c.sx, ly);
    ctx.restore();
  };

  // Pass A: Tier 0 & Tier 1 node labels first (always win priority)
  for (let i = 0; i < labelCandidates.length; i++) {
    const c = labelCandidates[i]!;
    if (c.tier <= 1) drawCandidateLabel(c);
  }

  // Pass B: Deferred folder halo labels above the rim (never cover Tier 0/1 node labels or node dots)
  if (deferredHaloLabels.length > 0) {
    const haloFont = `700 ${Math.max(9, Math.round(fonts.metaPx * 0.88 * 10) / 10)}px ${fonts.sans}`;
    for (let i = 0; i < deferredHaloLabels.length; i++) {
      const h = deferredHaloLabels[i]!;
      const halfW = measureCached(haloFont, h.text) / 2 + 6;
      const ly = Math.max(14, h.cy - h.maxR - 4);
      const box = { x0: h.cx - halfW, y0: ly - 10, x1: h.cx + halfW, y1: ly + 3 };
      if (collidesAny(box) || collidesNode(box)) continue;
      placedBoxes.push(box);
      ctx.save();
      ctx.font = haloFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = h.col;
      ctx.globalAlpha = lerp(0.62, 0.22, hoverP);
      ctx.fillText(h.text, h.cx, ly);
      ctx.restore();
    }
  }

  // Pass C: Tier 2 ambient labels (zoom-faded, collision-checked, viewport-capped)
  for (let i = 0; i < labelCandidates.length; i++) {
    const c = labelCandidates[i]!;
    if (c.tier === 2) drawCandidateLabel(c);
  }
}
