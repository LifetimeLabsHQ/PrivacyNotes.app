import { isLookColor } from '../../itemStyles';
import { lerp, nodeRadius } from './geometry';
import type { CanvasEdge, CanvasFrameContext, DeferredHaloLabel, LinkDragState } from './types';

function curveControlPoint(ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  const offset = Math.min(14, Math.max(6, len * 0.12));
  return {
    mx: (ax + bx) / 2 - (dy / len) * offset,
    my: (ay + by) / 2 + (dx / len) * offset,
  };
}

// 1. Folder territory halos (draw discs now; defer halo labels until after Tier 0/1 node labels)
export function drawFolderHalos(
  ctx: CanvasRenderingContext2D,
  frame: CanvasFrameContext,
): DeferredHaloLabel[] {
  const {
    width,
    height,
    zoom,
    toScreenX,
    toScreenY,
    positions,
    nodes: curNodes,
    showFolderHalos: curHalos,
    folderLabels: curFolders,
    palette,
    hoverP,
  } = frame;

  const deferredHaloLabels: DeferredHaloLabel[] = [];
  if (curHalos && (curNodes.length <= 450 || zoom >= 0.45)) {
    const groups = new Map<string, { sx: number; sy: number }[]>();
    for (let i = 0; i < curNodes.length; i++) {
      const n = curNodes[i]!;
      if (!n.folderId || n.kind === 'missing' || n.kind === 'folderHub') continue;
      const b = positions.get(n.id);
      if (!b) continue;
      let arr = groups.get(n.folderId);
      if (!arr) { arr = []; groups.set(n.folderId, arr); }
      arr.push({ sx: toScreenX(b.x), sy: toScreenY(b.y) });
    }

    const maxAllowedHaloR = Math.min(width, height) * 0.32;
    groups.forEach((pts, folderId) => {
      if (pts.length < 2) return;
      let cx = 0;
      let cy = 0;
      for (const p of pts) { cx += p.sx; cy += p.sy; }
      cx /= pts.length;
      cy /= pts.length;
      let maxR = 44 * Math.min(1.4, Math.max(0.7, zoom));
      for (const p of pts) {
        const d = Math.hypot(p.sx - cx, p.sy - cy) + 26 * Math.min(1.3, Math.max(0.75, zoom));
        if (d > maxR) maxR = d;
      }
      if (maxR > maxAllowedHaloR) return;
      if (cx + maxR < -20 || cx - maxR > width + 20 || cy + maxR < -20 || cy - maxR > height + 20) return;

      const meta = curFolders?.get(folderId);
      const col = meta?.colorKey && isLookColor(meta.colorKey)
        ? palette.labels[meta.colorKey]
        : palette.accent;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.globalAlpha = lerp(0.032, 0.012, hoverP);
      ctx.fill();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.globalAlpha = lerp(0.14, 0.04, hoverP);
      ctx.stroke();
      ctx.restore();

      if (meta?.label && maxR > 26) {
        deferredHaloLabels.push({ text: meta.label.toUpperCase(), cx, cy, maxR, col });
      }
    });
  }
  return deferredHaloLabels;
}

// 2. Edges: batch background link/smart edges into two strokes; draw highlighted edges on top.
export function drawEdges(ctx: CanvasRenderingContext2D, frame: CanvasFrameContext): void {
  const {
    width,
    height,
    dark,
    zoom,
    toScreenX,
    toScreenY,
    positions,
    edges: curEdges,
    showArrows: curArrows,
    searchMatchIds: curSearch,
    byId,
    biLinks,
    palette,
    hoverId,
    hoverP,
    validSelected,
    activeSpotId,
    searchActive,
  } = frame;

  const pad = 40;
  const idleLinkAlpha = dark ? 0.44 : 0.38;
  const bgLinkAlpha = hoverId
    ? lerp(validSelected ? 0.32 : idleLinkAlpha, 0.1, hoverP)
    : (validSelected ? 0.32 : idleLinkAlpha);
  const bgSmartAlpha = hoverId
    ? lerp(validSelected ? 0.34 : 0.44, 0.1, hoverP)
    : (validSelected ? 0.34 : 0.44);

  const highlightedEdges: Array<{
    e: CanvasEdge;
    ax: number;
    ay: number;
    bx: number;
    by: number;
    bi: boolean;
    alpha: number;
    strokeColor: string;
    spotActive: boolean;
  }> = [];
  const bgArrowTips: Array<{ ax: number; ay: number; bx: number; by: number; fromX: number; fromY: number; targetId: string }> = [];

  let hasBgLink = false;
  let hasBgSmart = false;
  const bgLinkPath = new Path2D();
  const bgSmartPath = new Path2D();

  for (let i = 0; i < curEdges.length; i++) {
    const e = curEdges[i]!;
    const ba = positions.get(e.source);
    const bb = positions.get(e.target);
    if (!ba || !bb) continue;
    const ax = toScreenX(ba.x);
    const ay = toScreenY(ba.y);
    const bx = toScreenX(bb.x);
    const by = toScreenY(bb.y);

    if (
      (ax < -pad && bx < -pad) ||
      (ax > width + pad && bx > width + pad) ||
      (ay < -pad && by < -pad) ||
      (ay > height + pad && by > height + pad)
    ) {
      continue;
    }

    const hoverActive = hoverId !== null && (e.source === hoverId || e.target === hoverId);
    const selActive = validSelected !== null && (e.source === validSelected || e.target === validSelected);
    const spotActive = activeSpotId !== null && (e.source === activeSpotId || e.target === activeSpotId);
    const searchDim = searchActive && !(curSearch!.has(e.source) && curSearch!.has(e.target));
    const bi = e.kind === 'link' && biLinks.has(e.key);

    if (!spotActive && !hoverActive && !selActive && !searchDim) {
      if (e.kind === 'smart') {
        bgSmartPath.moveTo(ax, ay);
        bgSmartPath.lineTo(bx, by);
        hasBgSmart = true;
      } else {
        bgLinkPath.moveTo(ax, ay);
        let fromX = ax;
        let fromY = ay;
        if (bi) {
          const cp = curveControlPoint(ax, ay, bx, by);
          bgLinkPath.quadraticCurveTo(cp.mx, cp.my, bx, by);
          fromX = cp.mx;
          fromY = cp.my;
        } else {
          bgLinkPath.lineTo(bx, by);
        }
        hasBgLink = true;
        if (curArrows && bgLinkAlpha > 0.18) {
          bgArrowTips.push({ ax, ay, bx, by, fromX, fromY, targetId: e.target });
        }
      }
      continue;
    }

    const baseAlpha = e.kind === 'smart'
      ? (selActive ? 0.94 : validSelected ? 0.34 : 0.44)
      : (selActive ? 0.95 : validSelected ? 0.32 : idleLinkAlpha);
    const hoverAlpha = e.kind === 'smart'
      ? (hoverActive ? 0.96 : 0.1)
      : (hoverActive ? 0.96 : 0.1);
    let alpha = hoverId ? lerp(baseAlpha, hoverAlpha, hoverP) : baseAlpha;
    if (searchDim) alpha = Math.min(alpha, 0.12);

    const isIncoming = activeSpotId !== null && e.target === activeSpotId;
    const strokeColor = e.kind === 'smart'
      ? palette.success
      : spotActive
        ? (isIncoming ? palette.warning : palette.accent)
        : palette.muted;

    highlightedEdges.push({ e, ax, ay, bx, by, bi, alpha, strokeColor, spotActive });
  }

  if (hasBgLink) {
    ctx.save();
    ctx.strokeStyle = palette.muted;
    ctx.globalAlpha = bgLinkAlpha;
    ctx.lineWidth = 1.3;
    ctx.stroke(bgLinkPath);
    if (bgArrowTips.length > 0) {
      const headLen = Math.min(7, Math.max(4.5, 5.5 * Math.sqrt(zoom)));
      ctx.fillStyle = palette.muted;
      ctx.globalAlpha = Math.min(0.68, bgLinkAlpha + 0.14);
      ctx.beginPath();
      for (let i = 0; i < bgArrowTips.length; i++) {
        const tip = bgArrowTips[i]!;
        const targetNode = byId.get(tip.targetId);
        if (!targetNode) continue;
        const targetOffset = nodeRadius(targetNode) * zoom + 4.5;
        const dx = tip.bx - tip.fromX;
        const dy = tip.by - tip.fromY;
        const len = Math.hypot(dx, dy);
        if (len <= targetOffset + 6) continue;
        const ang = Math.atan2(dy, dx);
        const tipX = tip.bx - Math.cos(ang) * targetOffset;
        const tipY = tip.by - Math.sin(ang) * targetOffset;
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - Math.cos(ang - 0.45) * headLen, tipY - Math.sin(ang - 0.45) * headLen);
        ctx.lineTo(tipX - Math.cos(ang + 0.45) * headLen, tipY - Math.sin(ang + 0.45) * headLen);
        ctx.closePath();
      }
      ctx.fill();
    }
    ctx.restore();
  }

  if (hasBgSmart) {
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = palette.success;
    ctx.globalAlpha = bgSmartAlpha;
    ctx.lineWidth = 1.35;
    ctx.stroke(bgSmartPath);
    ctx.restore();
  }

  for (let i = 0; i < highlightedEdges.length; i++) {
    const { e, ax, ay, bx, by, bi, alpha, strokeColor, spotActive } = highlightedEdges[i]!;
    ctx.save();
    ctx.beginPath();
    if (e.kind === 'smart') ctx.setLineDash([4, 4]);
    ctx.strokeStyle = strokeColor;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = spotActive ? (e.kind === 'smart' ? 2.1 : 2.15) : (e.kind === 'smart' ? 1.35 : 1.3);
    ctx.moveTo(ax, ay);
    let fromX = ax;
    let fromY = ay;
    if (bi) {
      const cp = curveControlPoint(ax, ay, bx, by);
      ctx.quadraticCurveTo(cp.mx, cp.my, bx, by);
      fromX = cp.mx;
      fromY = cp.my;
    } else {
      ctx.lineTo(bx, by);
    }
    ctx.stroke();

    if (curArrows && e.kind === 'link' && alpha > 0.18) {
      const targetNode = byId.get(e.target);
      if (targetNode) {
        const dx = bx - fromX;
        const dy = by - fromY;
        const len = Math.hypot(dx, dy);
        const targetOffset = nodeRadius(targetNode) * zoom + 4.5;
        if (len > targetOffset + 6) {
          const ang = Math.atan2(dy, dx);
          const tipX = bx - Math.cos(ang) * targetOffset;
          const tipY = by - Math.sin(ang) * targetOffset;
          const headLen = Math.min(7.5, Math.max(4.5, 5.8 * Math.sqrt(zoom)));
          ctx.setLineDash([]);
          ctx.fillStyle = strokeColor;
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(tipX - Math.cos(ang - 0.45) * headLen, tipY - Math.sin(ang - 0.45) * headLen);
          ctx.lineTo(tipX - Math.cos(ang + 0.45) * headLen, tipY - Math.sin(ang + 0.45) * headLen);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }
}

// 3. Alt/Option + Drag live link tether
export function drawLinkTether(
  ctx: CanvasRenderingContext2D,
  frame: CanvasFrameContext,
  linkDrag: LinkDragState | null,
): void {
  if (!linkDrag || !linkDrag.moved) return;
  const { zoom, toScreenX, toScreenY, positions, byId, palette } = frame;
  const srcBody = positions.get(linkDrag.sourceId);
  if (!srcBody) return;
  const sx = toScreenX(srcBody.x);
  const sy = toScreenY(srcBody.y);
  let tx = linkDrag.x;
  let ty = linkDrag.y;
  if (linkDrag.targetId) {
    const tb = positions.get(linkDrag.targetId);
    if (tb) {
      tx = toScreenX(tb.x);
      ty = toScreenY(tb.y);
    }
  }
  ctx.save();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2.2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  if (linkDrag.targetId) {
    const targetNode = byId.get(linkDrag.targetId);
    const tr = (targetNode ? nodeRadius(targetNode) : 8) * zoom + 6;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(tx, ty, tr, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
