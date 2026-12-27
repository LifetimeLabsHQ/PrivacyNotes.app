import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  trace,
  rnd,
  pick,
  drawStar4,
  drawSnowflake,
  shakeElement,
  type EffectContext,
} from './engine';
import { accents, fitRise, smoothStep } from './motion';

export function playNatureEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const fx = accents(ctx);
  const { x, y, opts, rowWidth, light } = ctx;

  if (id === 'sprout') {
    // High-fidelity sculpted Oak / Broad-Crowned Acacia taking root right around the checkbox:
    // roots clasp the checkbox's top rim and wrap down its corners, a gnarled warm-shaded
    // trunk rises cleanly from the top edge (leaving the checkmark visible), sweeping limbs
    // branch into a wide painterly sunlit canopy, and tapered oak leaves drift in the breeze.
    const boxRimY = y - ctx.rim;
    const trunkH = Math.max(8, fitRise(ctx, 29, ctx.rim + 16));
    fx.sweep('mint', 0.18, 0.38, [x - 2, boxRimY], [x - 8, boxRimY - 10], [x - 17, boxRimY - 12]);
    fx.sweep('mint', 0.23, 0.4, [x + 1, boxRimY], [x + 7, boxRimY - 13], [x + 15, boxRimY - 16]);
    addP({
      life: 1.28,
      draw(c, _p, t) {
        const rootGrow = Math.min(1, t / 0.24);
        const rootEase = 1 - Math.pow(1 - rootGrow, 2.2);
        const trunkGrow = Math.max(0, Math.min(1, (t - 0.04) / 0.3));
        const trunkEase = 1 - Math.pow(1 - trunkGrow, 2.3);
        const branchGrow = Math.max(0, Math.min(1, (t - 0.16) / 0.24));
        const branchEase = 1 - Math.pow(1 - branchGrow, 2.1);
        const crownGrow = Math.max(0, Math.min(1, (t - 0.24) / 0.26));
        const crownEase =
          crownGrow < 0.74
            ? (crownGrow / 0.74) * 1.07
            : 1.07 - ((crownGrow - 0.74) / 0.26) * 0.07;
        const alpha = smoothStep(1 - t, 0.22);
        const sway = t > 0.32 ? Math.sin((t - 0.32) * 8.5) * 1.15 : 0;
        const crownY = boxRimY - trunkH * trunkEase;

        c.globalAlpha = alpha;
        c.lineCap = 'round';
        c.lineJoin = 'round';

        // 1. Roots clasping the top rim and hugging down around the checkbox's left & right corners
        c.strokeStyle = '#5c3419';
        c.lineWidth = 1.65;
        const leftReach = rootEase;
        c.beginPath();
        // Left root wrapping over top-left corner down the left edge of the checkbox
        c.moveTo(x - 1.5, boxRimY + 0.3);
        c.quadraticCurveTo(x - 5.6 * leftReach, boxRimY + 0.2, x - 5.9 * leftReach, boxRimY + 8.8 * leftReach);
        // Right root wrapping over top-right corner down the right edge of the checkbox
        c.moveTo(x + 1.5, boxRimY + 0.3);
        c.quadraticCurveTo(x + 5.6 * leftReach, boxRimY + 0.2, x + 5.9 * leftReach, boxRimY + 8.2 * leftReach);
        c.stroke();

        // Finer secondary root tendrils & mossy tufts clinging to the top rim
        if (rootEase > 0.35) {
          c.strokeStyle = '#7c4a24';
          c.lineWidth = 1.05;
          c.beginPath();
          c.moveTo(x - 3.6 * leftReach, boxRimY + 0.6);
          c.quadraticCurveTo(x - 7.8 * leftReach, boxRimY + 2.4 * leftReach, x - 7.2 * leftReach, boxRimY + 5.8 * leftReach);
          c.moveTo(x + 3.4 * leftReach, boxRimY + 0.6);
          c.quadraticCurveTo(x + 7.6 * leftReach, boxRimY + 2.2 * leftReach, x + 7.0 * leftReach, boxRimY + 5.4 * leftReach);
          c.stroke();

          // Soft moss cushion tucked right along the checkbox's top bevel
          c.fillStyle = '#15803d';
          c.beginPath();
          c.ellipse(x - 2.6, boxRimY - 0.1, 3.2 * leftReach, 1.15 * leftReach, -0.1, Math.PI, Math.PI * 2);
          c.ellipse(x + 2.8, boxRimY - 0.1, 2.9 * leftReach, 1.05 * leftReach, 0.1, Math.PI, Math.PI * 2);
          c.fill();
          c.fillStyle = '#4ade80';
          c.beginPath();
          c.ellipse(x - 1.8, boxRimY - 0.5, 2.1 * leftReach, 0.75 * leftReach, 0, Math.PI, Math.PI * 2);
          c.fill();
        }

        // 2. Sculpted organic S-curved oak/acacia trunk rising from the checkbox top rim
        if (trunkEase > 0.02) {
          const midY = boxRimY - trunkH * 0.52 * trunkEase;
          const topX = x + 0.8 * trunkEase + sway * 0.45;
          const bark = c.createLinearGradient(x - 4.5, boxRimY, x + 4.5, boxRimY);
          bark.addColorStop(0, '#3e210e');
          bark.addColorStop(0.38, '#7c4a24');
          bark.addColorStop(0.68, '#9a6134');
          bark.addColorStop(1, '#4a2811');
          c.fillStyle = bark;
          c.beginPath();
          c.moveTo(x - 4.2 * trunkEase, boxRimY + 0.6);
          c.bezierCurveTo(
            x - 2.6 * trunkEase,
            boxRimY - trunkH * 0.24 * trunkEase,
            x - 2.9 * trunkEase + sway * 0.15,
            midY,
            topX - 1.55 * trunkEase,
            crownY + 3,
          );
          c.lineTo(topX + 1.55 * trunkEase, crownY + 3);
          c.bezierCurveTo(
            x + 1.4 * trunkEase + sway * 0.15,
            midY,
            x + 2.5 * trunkEase,
            boxRimY - trunkH * 0.22 * trunkEase,
            x + 4.2 * trunkEase,
            boxRimY + 0.6,
          );
          c.closePath();
          c.fill();

          // Subtle sunlit bark highlight stroke along the left-center grain
          c.strokeStyle = 'rgba(217, 179, 130, 0.42)';
          c.lineWidth = 0.75;
          c.beginPath();
          c.moveTo(x - 1.2 * trunkEase, boxRimY - 2 * trunkEase);
          c.quadraticCurveTo(x - 1.4 * trunkEase + sway * 0.15, midY, topX - 0.4, crownY + 5);
          c.stroke();
        }

        // 3. Wide sweeping acacia/oak boughs fanning into the crown
        if (branchEase > 0.02) {
          const forkX = x + 0.5 + sway * 0.35;
          const forkY = crownY + 8.5;
          const limbs: [number, number, number, number, number][] = [
            // [ctrlDx, ctrlDy, endDx, endDy, width]
            [-7.5, -2.5, -15.5, -7.2, 2.3],
            [-3.2, -5.5, -6.5, -11.8, 1.75],
            [7.8, -2.2, 16.0, -6.6, 2.2],
            [3.8, -5.2, 7.6, -11.5, 1.65],
            [0.2, -5.8, 0.8, -12.4, 1.5],
          ];
          c.strokeStyle = '#5c3419';
          for (const [cdx, cdy, edx, edy, w] of limbs) {
            c.lineWidth = w * (0.65 + 0.35 * branchEase);
            c.beginPath();
            c.moveTo(forkX, forkY);
            c.quadraticCurveTo(
              forkX + cdx * branchEase + sway * 0.25,
              forkY + cdy * branchEase,
              forkX + edx * branchEase + sway * 0.6,
              forkY + edy * branchEase,
            );
            c.stroke();
          }
        }

        // 4. Layered, painterly broad Oak / Acacia foliage crown (sunlit top-left, deep shadowed underside)
        if (crownGrow > 0.01) {
          const cx = x + 0.6 + sway;
          const cy = crownY - 2;
          // Deep shaded underside tiers (let branches visually tuck into the crown)
          const shadowTiers: [number, number, number, number, string][] = [
            [-14.5, 2.5, 8.2, 4.4, '#14532d'],
            [14.8, 2.8, 8.0, 4.2, '#14532d'],
            [0, 1.2, 12.8, 5.4, '#166534'],
            [-7.5, -0.5, 9.6, 5.2, '#166534'],
            [8.2, -0.2, 9.4, 5.0, '#166534'],
          ];
          for (const [ox, oy, rx, ry, col] of shadowTiers) {
            c.fillStyle = col;
            c.beginPath();
            c.ellipse(cx + ox * crownEase, cy + oy * crownEase, Math.max(0.2, rx * crownEase), Math.max(0.2, ry * crownEase), 0, 0, Math.PI * 2);
            c.fill();
          }

          // Rich emerald & forest-olive mid canopy
          const midTiers: [number, number, number, number, string][] = [
            [-15.2, 0.6, 7.2, 3.8, '#15803d'],
            [15.0, 1.0, 7.0, 3.7, '#15803d'],
            [-8.4, -3.2, 8.6, 4.8, '#16a34a'],
            [8.6, -2.8, 8.4, 4.6, '#15803d'],
            [0.2, -5.6, 10.6, 5.5, '#16a34a'],
          ];
          for (const [ox, oy, rx, ry, col] of midTiers) {
            c.fillStyle = col;
            c.beginPath();
            c.ellipse(cx + ox * crownEase, cy + oy * crownEase, Math.max(0.2, rx * crownEase), Math.max(0.2, ry * crownEase), 0, 0, Math.PI * 2);
            c.fill();
          }

          // Sunlit warm sage & golden-lime upper leaf tufts catching top-left light
          const sunlitTiers: [number, number, number, number, string][] = [
            [-13.8, -1.2, 4.8, 2.5, '#22c55e'],
            [-7.8, -5.4, 5.8, 3.2, '#4ade80'],
            [-0.8, -8.2, 7.0, 3.4, '#4ade80'],
            [7.4, -5.0, 5.2, 2.8, '#22c55e'],
            [13.8, -0.8, 4.4, 2.3, '#22c55e'],
            [-3.8, -9.4, 3.8, 1.9, '#86efac'],
            [2.4, -7.8, 3.4, 1.7, '#a3e635'],
          ];
          for (const [ox, oy, rx, ry, col] of sunlitTiers) {
            c.fillStyle = col;
            c.beginPath();
            c.ellipse(cx + ox * crownEase, cy + oy * crownEase, Math.max(0.2, rx * crownEase), Math.max(0.2, ry * crownEase), -0.06, 0, Math.PI * 2);
            c.fill();
          }

          // Subtle golden sun-dappled highlights shimmering on top foliage
          if (t > 0.36 && t < 0.84) {
            const glint = Math.sin(((t - 0.36) / 0.48) * Math.PI);
            c.globalAlpha = alpha * glint * 0.75;
            c.fillStyle = '#fef08a';
            drawStar4(c, cx - 6, cy - 8.5, 2.6 * glint, 0.7);
            c.fill();
            drawStar4(c, cx + 8.5, cy - 5.2, 2.1 * glint, 0.6);
            c.fill();
          }
        }
      },
    });

    // 7 realistic tapered oak leaves tumbling gently down from the broad canopy
    for (let i = 0; i < 7; i++) {
      const ph = rnd(0, 6.28);
      const leafCol = i % 3 === 0 ? '#84cc16' : i % 2 === 0 ? '#4ade80' : '#16a34a';
      addP({
        life: rnd(0.76, 1.02),
        delay: 0.36 + i * 0.065,
        x: x + rnd(-17, 17),
        y: boxRimY - trunkH + rnd(-6, 4),
        vx: rnd(-10, 14),
        vy: rnd(12, 24),
        col: leafCol,
        update(p, dt, t) {
          p.x! += (p.vx! + Math.sin(ph + t * 8.5) * 14) * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.92;
          c.save();
          c.translate(p.x!, p.y!);
          c.rotate(Math.sin(ph + t * 8.5) * 0.9 + t * 1.4);
          c.fillStyle = p.col!;
          c.beginPath();
          c.moveTo(-3.2, 0);
          c.quadraticCurveTo(0, -2.2, 3.4, 0);
          c.quadraticCurveTo(0, 2.2, -3.2, 0);
          c.closePath();
          c.fill();
          // Tiny central leaf vein
          c.strokeStyle = 'rgba(255, 255, 255, 0.45)';
          c.lineWidth = 0.45;
          c.beginPath();
          c.moveTo(-2.4, 0);
          c.lineTo(2.4, 0);
          c.stroke();
          c.restore();
        },
      });
    }
    return;
  }

  if (id === 'butterfly') {
    const lift = fitRise(ctx, 72, 14) / 72;
    const spread = Math.min(1, ctx.spaceBefore / 70);
    // 4 detailed ornate butterflies (Monarch, Blue Morpho, Swallowtail, Lilac) with trimmed wings, spots & curled antennae!
    const species = [
      { wing: '#f97316', inner: '#fde047', trim: '#18181b', spot: '#ffffff' },
      { wing: '#2563eb', inner: '#38bdf8', trim: '#0f172a', spot: '#e0f2fe' },
      { wing: '#ec4899', inner: '#fbcfe8', trim: '#3b0764', spot: '#ffffff' },
      { wing: '#8b5cf6', inner: '#c4b5fd', trim: '#1e1b4b', spot: '#fef08a' },
    ] as const;
    for (let i = 0; i < 4; i++) {
      const sp = species[i % species.length]!;
      const dir = (i - 1.5) * 28 + rnd(-6, 6);
      const rise = rnd(48, 72) * lift;
      const ph = rnd(0, 6.28);
      addP({
        life: rnd(1.05, 1.35),
        delay: i * 0.075,
        update(p, _dt, t) {
          const dx = dir * t + Math.sin(ph + t * 8.5) * 14 * smoothStep(t, 0.25);
          const nx = x + (dx < 0 ? dx * spread : dx);
          const ny = y - rise * t;
          if (p.x !== undefined) p.ang = Math.atan2(ny - p.y!, nx - p.x);
          p.x = nx;
          p.y = ny;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.13) * smoothStep(1 - t, 0.26) * 0.98;
          c.translate(p.x!, p.y!);
          c.rotate((p.ang ?? -1.2) + Math.PI / 2);
          const flap = 0.22 + 0.78 * Math.sin(t * (20 + i) + ph) ** 2;
          [-1, 1].forEach((side) => {
            c.save();
            c.scale(side * flap, 1);
            // Forewing (teardrop monarch sweep)
            c.fillStyle = sp.wing;
            c.strokeStyle = sp.trim;
            c.lineWidth = 1.1;
            c.beginPath();
            c.moveTo(0.8, -1);
            c.bezierCurveTo(5, -7.5, 10.5, -5.5, 8.8, -0.5);
            c.bezierCurveTo(7.5, 1.5, 3, 1.8, 0.8, 0.5);
            c.closePath();
            c.fill();
            c.stroke();
            // Bright inner wing patch + tiny white margin dot
            c.fillStyle = sp.inner;
            c.beginPath();
            c.ellipse(4.8, -2.5, 2.4, 1.3, -0.35, 0, Math.PI * 2);
            c.fill();
            c.fillStyle = sp.spot;
            c.beginPath();
            c.arc(7.4, -3.2, 0.75, 0, Math.PI * 2);
            c.fill();
            // Hindwing
            c.fillStyle = sp.wing;
            c.beginPath();
            c.moveTo(0.8, 0.5);
            c.bezierCurveTo(6.2, 1.2, 6.8, 6.2, 3.2, 6.5);
            c.bezierCurveTo(1.2, 6.2, 0.6, 3.5, 0.8, 0.5);
            c.closePath();
            c.fill();
            c.stroke();
            c.restore();
          });
          // Slim dark body + curled antennae
          c.fillStyle = sp.trim;
          c.beginPath();
          c.ellipse(0, 0.8, 1.05, 4.4, 0, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = sp.trim;
          c.lineWidth = 0.65;
          c.beginPath();
          c.moveTo(-0.4, -3.2);
          c.quadraticCurveTo(-2, -5.8, -3, -5.2);
          c.moveTo(0.4, -3.2);
          c.quadraticCurveTo(2, -5.8, 3, -5.2);
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'bees') {
    const lift = fitRise(ctx, 32, 22);
    const room = Math.min(1, ctx.spaceBefore / 79);
    for (let i = 0; i < 3; i++) {
      const a0 = (i / 3) * Math.PI * 2;
      const rx = rnd(24, 38);
      const ry = rnd(14, 22);
      const driftX = (i - 1) * 24 + rnd(-6, 6);
      addP({
        life: 1.12,
        delay: i * 0.06,
        trail: [],
        update(p, _dt, t) {
          const a = a0 + t * Math.PI * 2.2;
          const spread = smoothStep(t, 0.28);
          const dx = Math.sin(a) * rx * spread + driftX * t;
          const nx = x + (dx < 0 ? dx * room : dx);
          const ny = y + Math.sin(a * 2) * ry * spread * 0.55 - t * lift;
          if (p.x !== undefined) {
            p.vx = nx - p.x;
            p.vy = ny - p.y!;
          }
          p.x = nx;
          p.y = ny;
          trace(p, nx, ny, 14);
        },
        draw(c, p, t) {
          const al = smoothStep(1 - t, 0.24);
          if (p.trail!.length > 2) {
            c.globalAlpha = smoothStep(t, 0.115) * (al * 0.5);
            c.strokeStyle = light ? '#d97706' : '#fde047';
            c.setLineDash([2, 3.5]);
            c.lineWidth = 1.1;
            c.beginPath();
            p.trail!.forEach((pt, idx) => (idx ? c.lineTo(pt[0], pt[1]) : c.moveTo(pt[0], pt[1])));
            c.stroke();
            c.setLineDash([]);
          }
          c.globalAlpha = smoothStep(t, 0.115) * al;
          c.translate(p.x!, p.y!);
          // Always keep bee upright; flip horizontally when flying left
          const facing = (p.vx ?? 1) < 0 ? -1 : 1;
          c.scale(facing, 1);
          const tilt = Math.max(-0.28, Math.min(0.28, (p.vy ?? 0) * 0.08));
          c.rotate(tilt);

          // Shimmering translucent upper wings
          const flap = Math.sin(t * 95 + i * 2) * 0.48;
          c.save();
          const wg = c.createRadialGradient(0, -5, 0.5, 0, -5, 5);
          wg.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
          wg.addColorStop(1, 'rgba(186, 230, 253, 0.78)');
          c.fillStyle = wg;
          c.strokeStyle = light ? '#64748b' : '#94a3b8';
          c.lineWidth = 0.7;
          c.rotate(-0.35 + flap);
          c.beginPath();
          c.ellipse(-1.5, -5.6, 2.8, 4.7, -0.25, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.rotate(0.55 - flap * 1.4);
          c.beginPath();
          c.ellipse(1.2, -5.1, 2.5, 4.1, 0.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();

          // Tiny stinger at tail
          c.fillStyle = '#18181b';
          c.beginPath();
          c.moveTo(-5.6, -0.8);
          c.lineTo(-8.1, 0.2);
          c.lineTo(-5.6, 1.2);
          c.closePath();
          c.fill();

          // 3D-shaded plump golden honeybee body with clipped black stripes
          c.save();
          c.beginPath();
          c.ellipse(0, 0, 6.2, 4.3, 0, 0, Math.PI * 2);
          const bg = c.createRadialGradient(-1, -1.8, 0.8, 0, 0, 6.5);
          bg.addColorStop(0, '#fef08a');
          bg.addColorStop(0.55, '#facc15');
          bg.addColorStop(1, '#ca8a04');
          c.fillStyle = bg;
          c.fill();
          c.clip();
          c.fillStyle = '#18181b';
          c.fillRect(-3.8, -5, 1.9, 10);
          c.fillRect(-0.4, -5, 2.0, 10);
          c.restore();
          c.strokeStyle = '#18181b';
          c.lineWidth = 0.9;
          c.beginPath();
          c.ellipse(0, 0, 6.2, 4.3, 0, 0, Math.PI * 2);
          c.stroke();

          // Cute round black head + rosy cheek + glossy eye + curved antennae
          c.fillStyle = '#18181b';
          c.beginPath();
          c.arc(5.5, -0.2, 2.8, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(6.4, -1.0, 0.85, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = '#18181b';
          c.lineWidth = 0.85;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(6.5, -2.4);
          c.quadraticCurveTo(7.8, -5, 9.4, -4.5);
          c.moveTo(7.1, -1.8);
          c.quadraticCurveTo(9, -3.7, 10.2, -3);
          c.stroke();
        },
      });
    }
    // Tiny golden pollen dust drifting out of the hive
    for (let i = 0; i < 8; i++) {
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(18, 42);
      addP({
        life: rnd(0.6, 0.95),
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 14,
        update(p, dt) {
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.85;
          c.fillStyle = '#facc15';
          c.beginPath();
          c.arc(p.x!, p.y!, 1.4, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'koi') {
    const span = Math.min(84, ctx.maxSpan);
    // Keep the tail and fins in view at the crest and on the turn into the water.
    const size = Math.min(1, ctx.spaceAbove / 48);
    const peak = Math.min(54, 24 + span * 0.38, ctx.spaceAbove - 21 * size);
    // Takeoff ripple & water spray at checkbox
    addP({
      life: 0.42,
      draw(c, _p, t) {
        c.globalAlpha = smoothStep(t, 0.15) * ((1 - t) * 0.75);
        c.strokeStyle = light ? '#0284c7' : '#38bdf8';
        c.lineWidth = 1.4;
        c.beginPath();
        c.ellipse(x, y + 2, 4 + 16 * t, 2 + 5.5 * t, 0, 0, Math.PI * 2);
        c.stroke();
      },
    });
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI * 0.85 + (i / 5) * Math.PI * 0.7;
      const spd = rnd(14, 28);
      addP({
        life: 0.38,
        delay: 0.02,
        draw(c, _p, t) {
          c.globalAlpha = smoothStep(t, 0.15) * ((1 - t) * 0.85);
          c.fillStyle = light ? '#38bdf8' : '#bae6fd';
          const px = x + Math.cos(a) * spd * t;
          const py = y + Math.sin(a) * spd * t + 28 * t * t;
          c.beginPath();
          c.arc(px, py, 1.8 * (1 - t * 0.4), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    // Shimmering water beads trailing behind the koi's arc
    for (let i = 0; i < 9; i++) {
      const ft = 0.1 + (i / 9) * 0.78;
      const bx = x + span * ft;
      const drift = rnd(-3, 3);
      const by = y - 4 * ft * (1 - ft) * peak;
      addP({
        life: 0.44,
        delay: ft * 0.96,
        draw(c, _p, t) {
          c.globalAlpha = smoothStep(t, 0.15) * ((1 - t) * 0.8);
          c.fillStyle = light ? '#0ea5e9' : '#7dd3fc';
          c.beginPath();
          c.arc(bx + drift * t, by + t * t * 18, 1.7 * (1 - t * 0.5), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    // Larger, sleek curved Kohaku/Sanke koi with flowing translucent fins
    addP({
      life: 0.96,
      update(p, _dt, t) {
        // The tangent of the flight arc also sets the nose on the first frame.
        p.x = x + span * t;
        p.y = y - 4 * t * (1 - t) * peak;
        p.ang = Math.atan2(4 * peak * (2 * t - 1), span);
      },
      draw(c, p, t) {
        const env = Math.sin(t * Math.PI);
        if (env <= 0.04) return;
        c.globalAlpha = Math.min(1, env * 2.2);
        c.translate(p.x!, p.y!);
        c.rotate(p.ang ?? -0.85);
        c.scale(size, size);
        const beat = t * 22 + Math.sin(t * Math.PI * 2);
        const effort = 1 - env * 0.42;
        const wag = Math.sin(beat) * 4.1 * effort;
        const wag2 = Math.sin(beat - 1.1) * 5.6 * effort;

        // Flowing translucent forked tail (caudal) fin
        c.fillStyle = 'rgba(255, 146, 43, 0.72)';
        c.beginPath();
        c.moveTo(-11, wag * 0.35);
        c.quadraticCurveTo(-18, -8 + wag2, -25, -9.5 + wag2);
        c.quadraticCurveTo(-19, wag2 * 0.6, -18, wag2 * 0.6);
        c.quadraticCurveTo(-19, wag2 * 0.6, -24.5, 9.5 + wag2);
        c.quadraticCurveTo(-18, 8 + wag2, -11, wag * 0.35);
        c.closePath();
        c.fill();

        // Sweeping translucent pectoral fins
        c.fillStyle = 'rgba(255, 245, 235, 0.82)';
        c.strokeStyle = 'rgba(255, 146, 43, 0.55)';
        c.lineWidth = 0.7;
        for (const sgn of [-1, 1]) {
          c.beginPath();
          c.moveTo(4, sgn * 3.2);
          c.quadraticCurveTo(0, sgn * 11, -7.5, sgn * (9.5 + wag * 0.25));
          c.quadraticCurveTo(-3, sgn * 5.2, -1, sgn * 3);
          c.closePath();
          c.fill();
          c.stroke();
        }

        // Curved sleek pearlescent body
        c.fillStyle = '#fffdf9';
        c.strokeStyle = light ? 'rgba(180, 83, 9, 0.32)' : 'rgba(255, 255, 255, 0.35)';
        c.lineWidth = 0.8;
        c.beginPath();
        c.moveTo(15, 0);
        c.bezierCurveTo(12, -6.2, -1, -5.8, -13, wag * 0.45);
        c.bezierCurveTo(-1, 5.8, 12, 6.2, 15, 0);
        c.closePath();
        c.fill();
        c.stroke();

        // Kohaku vermilion-orange saddle patches & subtle sumi ink spots
        c.save();
        c.clip();
        c.fillStyle = '#ea580c';
        c.beginPath();
        c.ellipse(7.5, -0.8, 5.2, 3.9, -0.15, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#f97316';
        c.beginPath();
        c.ellipse(-2.5, 0.6 + wag * 0.15, 5.4, 3.6, 0.2, 0, Math.PI * 2);
        c.fill();
        // Sumi ink accent spots
        c.fillStyle = '#1f2937';
        c.beginPath();
        c.arc(1.5, -2.5, 1.4, 0, Math.PI * 2);
        c.arc(-6.5, -1.2 + wag * 0.2, 1.15, 0, Math.PI * 2);
        c.fill();
        c.restore();

        // Delicate dorsal fin ridge & glossy eyes
        c.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        c.lineWidth = 1.4;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(4, -0.4);
        c.quadraticCurveTo(-2, -1.4 + wag * 0.2, -7.5, wag * 0.35);
        c.stroke();
        c.fillStyle = '#111827';
        c.beginPath();
        c.arc(10.8, -2.1, 1.05, 0, Math.PI * 2);
        c.moveTo(11.85, 2.1);
        c.arc(10.8, 2.1, 1.05, 0, Math.PI * 2);
        c.fill();
      },
      onEnd() {
        // Double concentric splashdown ripples + spray droplets
        for (let k = 0; k < 2; k++) {
          addP({
            life: 0.46,
            delay: k * 0.08,
            draw(c, _q, t) {
              const spread = 1 - (1 - t) ** 2;
              c.globalAlpha = smoothStep(1 - t, 1) * (k === 0 ? 0.88 : 0.55);
              c.strokeStyle = light ? '#0284c7' : '#38bdf8';
              c.lineWidth = k === 0 ? 1.8 : 1.2;
              c.beginPath();
              c.ellipse(x + span, y + 2, 5 + 22 * spread, 2.5 + 8 * spread, 0, 0, Math.PI * 2);
              c.stroke();
            },
          });
        }
        for (let i = 0; i < 7; i++) {
          const a = -Math.PI * 0.88 + (i / 6) * Math.PI * 0.76;
          const spd = rnd(14, 30);
          addP({
            life: 0.4,
            draw(c, _q, t) {
              c.globalAlpha = (1 - t) * 0.9;
              c.fillStyle = light ? '#0ea5e9' : '#bae6fd';
              c.beginPath();
              c.arc(x + span + Math.cos(a) * spd * t, y + Math.sin(a) * spd * t + 32 * t * t, 1.9 * (1 - t * 0.4), 0, Math.PI * 2);
              c.fill();
            },
          });
        }
      },
    });
    return;
  }

  if (id === 'feather') {
    const lift = fitRise(ctx, 34, 16);
    const spread = Math.min(1, ctx.spaceBefore / 60);
    const palettes = [
      { vane: light ? '#f8fafc' : '#fffbeb', tip: '#f59f00', shaft: '#d97706' },
      { vane: light ? '#e0f2fe' : '#bae6fd', tip: '#0284c7', shaft: '#0369a1' },
      { vane: light ? '#fce7f3' : '#fbcfe8', tip: '#db2777', shaft: '#9d174d' },
      { vane: light ? '#ecfdf5' : '#a7f3d0', tip: '#059669', shaft: '#047857' },
    ] as const;
    for (let i = 0; i < 4; i++) {
      const dx = (i - 1.5) * 20;
      const ph = rnd(0, 6.28);
      const pal = palettes[i % palettes.length]!;
      const sz = rnd(11, 14.5);
      addP({
        life: 1.38,
        delay: i * 0.06,
        update(p, _dt, t) {
          const up = t < 0.25 ? -Math.sin(t * 2 * Math.PI) * lift : -lift + Math.pow((t - 0.25) / 0.75, 1.35) * (lift + 26);
          const drift = dx * (1 - (1 - t) ** 3) + Math.sin(ph + t * 6.5) * 16 * smoothStep(t, 0.24);
          p.x = x + (drift < 0 ? drift * spread : drift);
          p.y = y + up;
          p.rot = Math.cos(ph + t * 6.5 - 0.32) * 0.65 - 0.15;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.15) * smoothStep(1 - t, 0.28) * 0.96;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);

          // Tapered notched feather vane with soft iridescent gradient
          const fg = c.createLinearGradient(-sz, 0, sz, 0);
          fg.addColorStop(0, pal.vane);
          fg.addColorStop(0.65, pal.vane);
          fg.addColorStop(1, pal.tip);
          c.fillStyle = fg;
          c.strokeStyle = pal.shaft;
          c.lineWidth = 0.65;
          c.beginPath();
          c.moveTo(-sz * 0.78, 0);
          c.quadraticCurveTo(-sz * 0.25, -sz * 0.34, sz * 0.18, -sz * 0.28);
          c.lineTo(sz * 0.1, -sz * 0.14); // natural feather notch
          c.lineTo(sz * 0.28, -sz * 0.26);
          c.quadraticCurveTo(sz * 0.72, -sz * 0.2, sz, 0);
          c.quadraticCurveTo(sz * 0.62, sz * 0.24, sz * 0.12, sz * 0.28);
          c.lineTo(sz * 0.04, sz * 0.14);
          c.lineTo(-sz * 0.08, sz * 0.28);
          c.quadraticCurveTo(-sz * 0.48, sz * 0.26, -sz * 0.78, 0);
          c.closePath();
          c.fill();
          c.stroke();

          // Delicate barb lines & curved central rachis quill shaft
          c.strokeStyle = 'rgba(255, 255, 255, 0.45)';
          c.lineWidth = 0.55;
          for (let b = -3; b <= 3; b++) {
            const bx = b * sz * 0.18;
            c.beginPath();
            c.moveTo(bx, 0);
            c.lineTo(bx + sz * 0.14, -sz * 0.22);
            c.moveTo(bx, 0);
            c.lineTo(bx + sz * 0.14, sz * 0.2);
            c.stroke();
          }
          c.strokeStyle = pal.shaft;
          c.lineWidth = 1.05;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(-sz * 1.08, 0.6);
          c.quadraticCurveTo(0, -0.5, sz * 0.92, 0);
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'paws') {
    const steps = Math.max(3, Math.min(9, Math.round(rowWidth / 18)));
    const col = light ? '#c2410c' : '#fdba74';
    const padHi = light ? '#fb923c' : '#fff7ed';
    for (let i = 0; i < steps; i++) {
      const frac = i / Math.max(1, steps - 1);
      const px = x + 14 + frac * Math.max(16, Math.min(rowWidth - 14, 240));
      const curveY = Math.sin(frac * Math.PI) * -5;
      const py = y + curveY + (i % 2 ? 5.2 : -5.2);
      const tilt = Math.PI / 2 + (i % 2 ? 0.12 : -0.12);
      addP({
        life: 0.92,
        delay: Math.floor(i / 2) * 0.17 + (i % 2) * 0.064,
        draw(c, _p, t) {
          const stamp = t < 0.14 ? 1.1 * smoothStep(t, 0.14) : t < 0.24 ? 1.1 - 0.1 * ((t - 0.14) / 0.1) : 1;
          const alpha = smoothStep(1 - t, 0.48) * 0.94;
          c.globalAlpha = alpha;
          c.translate(px, py);
          c.rotate(tilt);
          c.scale(stamp, stamp);

          // Tiny soft dust puff right as the paw touches down
          if (t < 0.28) {
            const dt = t / 0.28;
            c.save();
            c.globalAlpha = (1 - dt) * 0.35;
            c.strokeStyle = padHi;
            c.lineWidth = 1.1;
            c.beginPath();
            c.arc(0, 0, 5 + dt * 5, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }

          // Plush heart-shaped main metacarpal pad
          c.fillStyle = col;
          c.beginPath();
          c.moveTo(0, -1.6);
          c.bezierCurveTo(3.4, -2.2, 4.8, 1.4, 2.8, 3.6);
          c.quadraticCurveTo(0, 2.8, 0, 2.8);
          c.quadraticCurveTo(0, 2.8, -2.8, 3.6);
          c.bezierCurveTo(-4.8, 1.4, -3.4, -2.2, 0, -1.6);
          c.closePath();
          c.fill();

          // Four angled oval toe beans
          const toes: [number, number, number][] = [
            [-4.1, -1.6, -0.35],
            [-1.5, -4.1, -0.12],
            [1.5, -4.1, 0.12],
            [4.1, -1.6, 0.35],
          ];
          for (const [ox, oy, ang] of toes) {
            c.beginPath();
            c.ellipse(ox, oy, 1.35, 1.85, ang, 0, Math.PI * 2);
            c.fill();
          }
          // Cute soft specular bean highlight
          c.fillStyle = padHi;
          c.globalAlpha = alpha * 0.35;
          c.beginPath();
          c.ellipse(-0.8, 0.2, 1.1, 0.7, -0.2, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'dragonfly') {
    const lift = fitRise(ctx, 50, 23) / 50;
    const pal = [
      { body: '#0ca678', tail: '#20c997', wing: 'rgba(125, 211, 252, 0.72)', vein: '#0284c7' },
      { body: '#1c7ed6', tail: '#4dabf7', wing: 'rgba(196, 181, 253, 0.72)', vein: '#7c3aed' },
    ] as const;
    for (let i = 0; i < 2; i++) {
      const style = pal[i]!;
      const yBias = i === 0 ? -12 : 6;
      addP({
        life: 1.12,
        delay: i * 0.12,
        update(p, _dt, t) {
          // Dart out fast, hover & shimmer mid-air (0.34..0.62), then zip away upward!
          const prog =
            t < 0.34 ? (1 - Math.pow(1 - t / 0.34, 2.2)) * 0.42
              : t < 0.6 ? 0.42 + Math.sin((t - 0.34) * Math.PI / 0.26) ** 2 * 0.012
                : 0.42 + Math.pow((t - 0.6) / 0.4, 1.7) * 0.95;
          const nx = x + 6 + prog * Math.max(28, Math.min(rowWidth - 6, 220));
          const rise = Math.sin(Math.min(1, prog) * Math.PI * 0.65) * 24 + Math.max(0, prog - 0.45) * 28;
          const ny = y + yBias - rise * lift;
          if (p.x !== undefined && (t < 0.34 || t > 0.6) && nx > p.x) {
            p.ang = Math.atan2(ny - p.y!, nx - p.x);
          }
          p.x = nx;
          p.y = ny;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.125) * smoothStep(1 - t, 0.2) * 0.96;
          c.translate(p.x!, p.y!);
          c.rotate(p.ang ?? -0.18);

          // Four rapid iridescent veined wings (forewings & hindwings)
          const flutter = Math.sin(t * 105 + i * 2) * 0.28;
          for (const sgn of [-1, 1] as const) {
            for (const [wx, wLen, wWid, baseA] of [[2.2, 10.5, 2.4, 0.22], [-0.8, 8.8, 2.1, -0.22]] as const) {
              c.save();
              c.translate(wx, 0);
              c.rotate(sgn * (Math.PI / 2 - baseA + flutter));
              c.fillStyle = style.wing;
              c.strokeStyle = style.vein;
              c.lineWidth = 0.55;
              c.beginPath();
              c.ellipse(wLen * 0.52, 0, wLen * 0.52, wWid, 0, 0, Math.PI * 2);
              c.fill();
              c.stroke();
              c.restore();
            }
          }

          // Slender segmented iridescent abdomen tail
          c.strokeStyle = style.body;
          c.lineWidth = 1.9;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(-11.5, 0);
          c.lineTo(1, 0);
          c.stroke();
          c.strokeStyle = style.tail;
          c.lineWidth = 1;
          for (let s = -9.5; s <= -2; s += 2.4) {
            c.beginPath();
            c.moveTo(s, -0.8);
            c.lineTo(s, 0.8);
            c.stroke();
          }

          // Shimmering thorax + large compound dragonfly eyes
          c.fillStyle = style.body;
          c.beginPath();
          c.ellipse(2.4, 0, 3.0, 2.1, 0, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#0f172a';
          c.beginPath();
          c.arc(5.4, -1.2, 1.35, 0, Math.PI * 2);
          c.arc(5.4, 1.2, 1.35, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(5.8, -1.5, 0.45, 0, Math.PI * 2);
          c.arc(5.8, 0.9, 0.45, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'fireflies') {
    const lift = fitRise(ctx, 62, 15) / 62;
    for (let i = 0; i < 10; i++) {
      const spreadX = rnd(-16, Math.max(28, Math.min(rowWidth, 180)));
      const ph = rnd(0, 6.28);
      const rise = rnd(26, 62) * lift;
      addP({
        life: rnd(1.05, 1.45),
        delay: i * 0.045,
        dx: spreadX,
        col: light ? (i % 3 ? '#eab308' : '#84cc16') : i % 3 ? '#fef08a' : '#bef264',
        r: rnd(2.4, 3.6),
        trail: [],
        update(p, _dt, t) {
          const nx = x + p.dx! * Math.pow(t, 0.8) + Math.sin(ph + t * 6.5) * (4 + 7 * t);
          const ny = y - rise * t + Math.cos(ph * 1.3 + t * 5) * 6;
          if (p.x !== undefined) p.ang = Math.atan2(ny - p.y!, nx - p.x);
          p.x = nx;
          p.y = ny;
          trace(p, nx, ny, 8);
        },
        draw(c, p, t) {
          const env = smoothStep(t, 0.36) * smoothStep(1 - t, 0.54);
          const blink = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(ph + t * (9 + i % 4))) ** 2;
          // Faint luminous stardust trail
          for (let k = 1; k < p.trail!.length; k++) {
            const f = k / p.trail!.length;
            c.globalAlpha = f * env * blink * 0.42;
            c.strokeStyle = p.col!;
            c.lineWidth = f * 1.8;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(p.trail![k - 1]![0], p.trail![k - 1]![1]);
            c.lineTo(p.trail![k]![0], p.trail![k]![1]);
            c.stroke();
          }
          // Wide bioluminescent lantern halo
          c.globalAlpha = env * blink;
          const haloR = p.r! * (3.8 + blink * 1.4);
          const g = c.createRadialGradient(p.x!, p.y!, 0, p.x!, p.y!, haloR);
          g.addColorStop(0, '#ffffff');
          g.addColorStop(0.28, p.col!);
          g.addColorStop(0.65, light ? 'rgba(234, 179, 8, 0.25)' : 'rgba(254, 240, 138, 0.32)');
          g.addColorStop(1, 'rgba(234, 179, 8, 0)');
          c.fillStyle = g;
          c.beginPath();
          c.arc(p.x!, p.y!, haloR, 0, Math.PI * 2);
          c.fill();

          // Tiny winged firefly silhouette + bright lantern tip
          c.save();
          c.globalAlpha = env * 0.9;
          c.translate(p.x!, p.y!);
          c.rotate(p.ang ?? -0.5);
          c.fillStyle = light ? '#3f3f46' : '#18181b';
          c.beginPath();
          c.ellipse(1.5, 0, 2.3, 1.1, 0, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = 'rgba(255, 255, 255, 0.65)';
          const wf = Math.abs(Math.sin(t * 48 + i)) * 2.2;
          c.beginPath();
          c.ellipse(1, -1.6 - wf * 0.4, 2.2, 0.9, -0.4, 0, Math.PI * 2);
          c.ellipse(1, 1.6 + wf * 0.4, 2.2, 0.9, 0.4, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#fef9c3';
          c.beginPath();
          c.arc(-1.1, 0, 1.35, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
      });
    }
    return;
  }

  if (id === 'ripple') {
    const fit = Math.min(1, ctx.maxRadius / 76);
    fx.arc('ice', 0.23, 0.82, x, y, 38 * fit, 22 * fit, 3.01, 2.4);
    fx.arc('ice', 0.43, 0.67, x, y, 29 * fit, 17 * fit, 0.36, 1.83);
    // Translucent water splash crown + 4 glossy concentric shimmering pond ripples with caustic highlights
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const sp = rnd(26, 48);
      addP({
        life: 0.46,
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp * 0.55 - rnd(22, 36),
        update(p, dt) {
          p.vy! += 165 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.13) * ((1 - t) * 0.92);
          c.fillStyle = light ? '#0284c7' : '#7dd3fc';
          c.beginPath();
          c.arc(p.x!, p.y!, 2.2 * (1 - t * 0.35), 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(p.x! - 0.6, p.y! - 0.6, 0.75, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    for (let r = 0; r < 4; r++) {
      addP({
        life: 0.85 + r * 0.14,
        delay: r * 0.11,
        draw(c, _p, t) {
          const ease = 1 - Math.pow(1 - t, 2.2);
          const rx = (8 + (38 + r * 10) * ease) * fit;
          const ry = rx * 0.58;
          c.globalAlpha = smoothStep(t, 0.13) * ((1 - t) * (0.85 - r * 0.14));
          // Outer deep-cyan water crest
          c.strokeStyle = light ? '#0284c7' : '#38bdf8';
          c.lineWidth = Math.max(0.9, (2.8 - r * 0.4) * (1 - t * 0.55));
          c.beginPath();
          c.ellipse(x, y + 2, rx, ry, 0, 0, Math.PI * 2);
          c.stroke();
          // Shimmering white sunlight caustic arc along upper lip
          c.strokeStyle = 'rgba(255, 255, 255, 0.78)';
          c.lineWidth = Math.max(0.6, 1.3 * (1 - t * 0.6));
          c.beginPath();
          c.ellipse(x, y + 1.4, rx * 0.96, ry * 0.94, 0, -Math.PI * 0.82, -Math.PI * 0.18);
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'snowflake') {
    const lift = fitRise(ctx, 63, 9) / 63;
    const spread = Math.min(1, ctx.spaceBefore / 76);
    // Soft frosty breath puff at the checkbox
    addP({
      life: 0.55,
      draw(c, _p, t) {
        const r = 8 + 26 * (1 - Math.pow(1 - t, 2));
        c.globalAlpha = (1 - t) * 0.4;
        const g = c.createRadialGradient(x, y, 2, x, y, r);
        g.addColorStop(0, '#bae6fd');
        g.addColorStop(1, 'rgba(186, 230, 253, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      },
    });
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + rnd(-0.22, 0.22);
      const sp = rnd(64, 102);
      const ph = rnd(0, 6.28);
      addP({
        life: rnd(0.95, 1.3),
        delay: i * 0.025,
        x,
        y,
        vx: Math.cos(a) * sp * (Math.cos(a) < 0 ? spread : 1),
        vy: (Math.sin(a) * sp - 16) * lift,
        rot: rnd(0, 6.28),
        spin: rnd(-2.2, 2.2),
        r: rnd(5.5, 8.5),
        col: light ? pick(['#0284c7', '#0ea5e9', '#38bdf8']) : pick(['#e0f2fe', '#7dd3fc', '#ffffff']),
        update(p, dt, t) {
          p.vx! *= Math.pow(0.22, dt);
          p.vy = p.vy! * Math.pow(0.24, dt) + 26 * dt;
          p.x! += (p.vx! + Math.sin(ph + t * 7) * (6 + 14 * t) * spread) * dt;
          p.y! += p.vy! * dt;
          p.rot! += (p.spin! + Math.sin(ph + t * 7) * 0.85) * dt;
        },
        draw(c, p, t) {
          const alpha = smoothStep(1 - t, 0.35) * 0.96;
          c.globalAlpha = alpha * Math.min(1, t / 0.22);
          // Crisp icy shimmer halo behind each crystal
          const hg = c.createRadialGradient(p.x!, p.y!, 0.5, p.x!, p.y!, p.r! * 1.15);
          hg.addColorStop(0, light ? 'rgba(56, 189, 248, 0.25)' : 'rgba(224, 242, 254, 0.38)');
          hg.addColorStop(1, 'rgba(56, 189, 248, 0)');
          c.fillStyle = hg;
          c.beginPath();
          c.arc(p.x!, p.y!, p.r! * 1.15, 0, Math.PI * 2);
          c.fill();

          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          c.strokeStyle = p.col!;
          c.lineWidth = 1.05;
          drawSnowflake(c, p.r!);
        },
      });
    }
    return;
  }

  if (id === 'frost') {
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 - Math.PI / 2;
      fx.shine('ice', 0.29 + i * 0.046, x + Math.cos(a) * 34, y + Math.sin(a) * 34, 4.1);
    }
    const col = light ? '#0284c7' : '#bae6fd';
    const hi = light ? '#7dd3fc' : '#ffffff';
    // Spreading translucent glacial freeze halo + hexagonal crystal frame
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const g = Math.min(1, t / 0.34);
        const ease = 1 - Math.pow(1 - g, 2.6);
        const alpha = smoothStep(1 - t, 0.38) * 0.92;
        c.globalAlpha = alpha * 0.42;
        const rad = (12 + 38 * ease) * Math.min(1, ctx.maxRadius / 50);
        const rg = c.createRadialGradient(x, y, 2, x, y, rad);
        rg.addColorStop(0, '#ffffff');
        rg.addColorStop(0.5, '#7dd3fc');
        rg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = rg;
        c.beginPath();
        c.arc(x, y, rad, 0, Math.PI * 2);
        c.fill();

        // Crisp concentric ice crystal hexagons locking around the checkbox
        c.globalAlpha = alpha * 0.85;
        for (const hr of [10 * ease, 18 * ease]) {
          c.strokeStyle = hr < 12 ? hi : col;
          c.lineWidth = 1.2;
          c.beginPath();
          for (let k = 0; k < 6; k++) {
            const ang = (k * Math.PI) / 3 + Math.PI / 6;
            const px = x + Math.cos(ang) * hr;
            const py = y + Math.sin(ang) * hr;
            if (k === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.closePath();
          c.stroke();
        }
      },
    });
    // 8 intricate multi-branching dendritic ice ferns creeping outward
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + rnd(-0.1, 0.1);
      const len = rnd(30, 50) * Math.min(1, ctx.maxRadius / 52);
      addP({
        life: 0.9,
        delay: i * 0.015,
        draw(c, _p, t) {
          const g = Math.min(1, t / 0.36);
          const l = len * (1 - Math.pow(1 - g, 2.5));
          const alpha = smoothStep(1 - t, 0.38) * 0.94;
          c.globalAlpha = alpha;
          c.lineCap = 'round';
          // Outer ice crystal stroke + bright white core
          for (const [stroke, lw] of [[col, 2.1], [hi, 0.85]] as const) {
            c.strokeStyle = stroke;
            c.lineWidth = lw;
            c.beginPath();
            c.moveTo(x, y);
            c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
            [0.34, 0.58, 0.8].forEach((bf, bIdx) => {
              if (g > bf) {
                const bx = x + Math.cos(a) * len * bf;
                const by = y + Math.sin(a) * len * bf;
                const bl = len * (0.34 - bIdx * 0.07) * Math.min(1, (g - bf) / 0.22);
                [-0.62, 0.62].forEach((s) => {
                  c.moveTo(bx, by);
                  c.lineTo(bx + Math.cos(a + s) * bl, by + Math.sin(a + s) * bl);
                });
              }
            });
            c.stroke();
          }
        },
      });
    }
    // Diamond frost glints sparkling on crystal tips
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.3;
      const d = rnd(20, 42);
      addP({
        life: 0.55,
        delay: 0.24 + i * 0.04,
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI);
          c.fillStyle = '#ffffff';
          drawStar4(c, x + Math.cos(ang) * d, y + Math.sin(ang) * d, 3.6 * Math.sin(t * Math.PI), 0.9);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'lava') {
    const lift = Math.sqrt(fitRise(ctx, 64, 16) / 64);
    // High-fidelity miniature checkbox volcano: the checkbox transforms into a craggy
    // dark basalt volcano cone with glowing lava veins running down its slopes, and the
    // top caldera violently spews a liquid magma fountain, tapered lava arcs & ash plume!
    shakeElement(opts.rowEl, 0.19);
    const baseY = y + ctx.rim;
    const craterY = y - 11.8;

    fx.fan('copper', 0.19, x, craterY, -Math.PI / 2, 1.65, 23, 5);
    addP({
      life: 1.18,
      draw(c, _p, t) {
        const rise = t < 0.18 ? 1 - Math.pow(1 - t / 0.18, 2.2) : 1;
        const alpha = smoothStep(1 - t, 0.22);
        const heat = t < 0.65 ? 1 : Math.max(0.25, 1 - (t - 0.65) * 2.1);
        const curTopY = baseY - (baseY - craterY) * rise;
        const pulse = 0.88 + Math.sin(t * 36) * 0.12;

        c.save();
        c.globalAlpha = alpha;

        // 1. Warm under-glow cast upward from the caldera rim onto the erupting plume
        if (rise > 0.4) {
          const glowR = Math.max(1, 20 * rise * pulse);
          const cg = c.createRadialGradient(x, curTopY, 1, x, curTopY - 3, glowR);
          cg.addColorStop(0, `rgba(255, 251, 235, ${0.95 * heat})`);
          cg.addColorStop(0.35, `rgba(249, 115, 22, ${0.72 * heat})`);
          cg.addColorStop(0.75, `rgba(220, 38, 38, ${0.26 * heat})`);
          cg.addColorStop(1, 'rgba(220, 38, 38, 0)');
          c.fillStyle = cg;
          c.beginPath();
          c.arc(x, curTopY - 2, glowR, 0, Math.PI * 2);
          c.fill();
        }

        // 2. Sculpted dark basalt volcano cone enveloping the checkbox
        const coneGrad = c.createLinearGradient(x - 10, baseY, x + 10, curTopY);
        coneGrad.addColorStop(0, '#1c1917');
        coneGrad.addColorStop(0.42, '#44403c');
        coneGrad.addColorStop(0.72, '#292524');
        coneGrad.addColorStop(1, '#1c1917');
        c.fillStyle = coneGrad;
        c.strokeStyle = '#0c0a09';
        c.lineWidth = 0.85;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(x - 9.4 * rise, baseY);
        c.quadraticCurveTo(x - 6.8 * rise, baseY - 7.5 * rise, x - 3.9 * rise, curTopY);
        // Jagged caldera rim dip
        c.lineTo(x - 1.4 * rise, curTopY + 1.1 * rise);
        c.lineTo(x + 1.4 * rise, curTopY + 0.9 * rise);
        c.lineTo(x + 3.9 * rise, curTopY);
        c.quadraticCurveTo(x + 6.8 * rise, baseY - 7.5 * rise, x + 9.4 * rise, baseY);
        c.closePath();
        c.fill();
        c.stroke();

        // Lit rock ridge facet on the left-facing slope for 3D sculptural depth
        c.fillStyle = 'rgba(120, 113, 108, 0.34)';
        c.beginPath();
        c.moveTo(x - 8.2 * rise, baseY - 0.5);
        c.quadraticCurveTo(x - 5.2 * rise, baseY - 7 * rise, x - 3.2 * rise, curTopY + 0.6);
        c.lineTo(x - 0.8 * rise, curTopY + 1.4);
        c.quadraticCurveTo(x - 2.6 * rise, baseY - 6 * rise, x - 3.8 * rise, baseY - 0.5);
        c.closePath();
        c.fill();

        // 3. Incandescent lava lake brimming inside the top caldera crater
        c.fillStyle = '#f97316';
        c.beginPath();
        c.ellipse(x, curTopY + 0.4, Math.max(0.4, 3.6 * rise), Math.max(0.3, 1.25 * rise), 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#fef08a';
        c.beginPath();
        c.ellipse(x, curTopY + 0.3, Math.max(0.3, 2.4 * rise * pulse), Math.max(0.2, 0.8 * rise), 0, 0, Math.PI * 2);
        c.fill();

        // 4. Molten lava rivulets overflowing the crater lip and trickling down the slopes!
        if (t > 0.14) {
          const flow = Math.min(1, (t - 0.14) / 0.42);
          c.lineCap = 'round';
          // Outer fiery red-orange lava streams
          c.strokeStyle = `rgba(234, 88, 12, ${0.95 * heat})`;
          c.lineWidth = 1.6;
          c.beginPath();
          // Left slope lava channel
          c.moveTo(x - 1.5, curTopY + 0.6);
          c.quadraticCurveTo(
            x - 2.6 - 1.4 * flow,
            curTopY + 6.5 * flow,
            x - 4.4 * flow - 1.4,
            curTopY + 13.5 * flow,
          );
          // Right slope lava channel
          c.moveTo(x + 1.6, curTopY + 0.6);
          c.quadraticCurveTo(
            x + 3.4 * flow + 1.2,
            curTopY + 5.8 * flow,
            x + 5.2 * flow + 1.0,
            curTopY + 12.2 * flow,
          );
          // Center fissure glow
          c.moveTo(x + 0.1, curTopY + 0.8);
          c.quadraticCurveTo(x - 0.8 * flow, curTopY + 5.5 * flow, x + 0.9 * flow, curTopY + 10.2 * flow);
          c.stroke();

          // White-gold molten core along the upper lava streams
          c.strokeStyle = `rgba(254, 240, 138, ${0.9 * heat})`;
          c.lineWidth = 0.7;
          c.beginPath();
          c.moveTo(x - 1.5, curTopY + 0.6);
          c.quadraticCurveTo(x - 2.4, curTopY + 4.4 * flow, x - 3.6 * flow - 1.2, curTopY + 8.5 * flow);
          c.moveTo(x + 1.6, curTopY + 0.6);
          c.quadraticCurveTo(x + 2.8 * flow + 1.0, curTopY + 4.0 * flow, x + 3.9 * flow + 1.0, curTopY + 7.8 * flow);
          c.stroke();
        }

        // 5. Erupting vertical molten lava geyser jet surging straight out of the crater!
        if (t > 0.1 && t < 0.72) {
          const jt = (t - 0.1) / 0.62;
          const jEnv = Math.sin(jt * Math.PI);
          const jetH = 16 * jEnv * pulse;
          const jg = c.createLinearGradient(x, curTopY, x, curTopY - jetH);
          jg.addColorStop(0, '#ffffff');
          jg.addColorStop(0.35, '#fde047');
          jg.addColorStop(0.75, '#f97316');
          jg.addColorStop(1, 'rgba(220, 38, 38, 0)');
          c.fillStyle = jg;
          c.beginPath();
          c.moveTo(x - 2.6 * jEnv, curTopY + 0.5);
          c.quadraticCurveTo(x - 3.2 * jEnv, curTopY - jetH * 0.55, x, curTopY - jetH);
          c.quadraticCurveTo(x + 3.2 * jEnv, curTopY - jetH * 0.55, x + 2.6 * jEnv, curTopY + 0.5);
          c.closePath();
          c.fill();
        }

        c.restore();
      },
    });

    // 16 sculpted liquid-lava bombs & tapered magma arcs erupting out of the volcano's top crater
    for (let i = 0; i < 16; i++) {
      const a = rnd(-2.22, -0.92);
      const sp = rnd(115, 205);
      addP({
        life: rnd(0.68, 0.98),
        delay: 0.08 + rnd(0, 0.22),
        x: x + rnd(-2.4, 2.4),
        y: craterY,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp * lift,
        r: rnd(2.2, 3.8),
        trail: [],
        update(p, dt) {
          p.vy! += 330 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
          trace(p, p.x!, p.y!, 9);
        },
        draw(c, p, t) {
          const alpha = smoothStep(1 - t, 0.28) * 0.96;
          const tr = p.trail!;
          // Fiery molten ribbon trail behind each lava droplet
          for (let k = 1; k < tr.length; k++) {
            const f = k / tr.length;
            c.globalAlpha = f * alpha * 0.75;
            c.strokeStyle = t < 0.35 ? '#fb923c' : t < 0.68 ? '#ea580c' : '#991b1b';
            c.lineWidth = Math.max(0.5, p.r! * f * 0.85 * (1 - t * 0.35));
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(tr[k - 1]![0], tr[k - 1]![1]);
            c.lineTo(tr[k]![0], tr[k]![1]);
            c.stroke();
          }
          // Velocity-aligned glowing teardrop lava globule (never a flat round marble!)
          const velAng = Math.atan2(p.vy!, p.vx!);
          const rad = Math.max(0.6, p.r! * (1 - t * 0.35));
          c.save();
          c.globalAlpha = alpha;
          c.translate(p.x!, p.y!);
          c.rotate(velAng);
          const lg = c.createRadialGradient(rad * 0.2, 0, 0.2, 0, 0, rad * 1.45);
          if (t < 0.34) {
            lg.addColorStop(0, '#ffffff');
            lg.addColorStop(0.45, '#fde047');
            lg.addColorStop(1, '#f97316');
          } else if (t < 0.7) {
            lg.addColorStop(0, '#fde047');
            lg.addColorStop(0.55, '#ef4444');
            lg.addColorStop(1, '#7f1d1d');
          } else {
            lg.addColorStop(0, '#dc2626');
            lg.addColorStop(1, '#292524');
          }
          c.fillStyle = lg;
          c.beginPath();
          c.ellipse(0, 0, rad * 1.35, rad * 0.78, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
      });
    }

    // Billowing volcanic ash plume rising from the top crater (underlit warm at the base)
    for (let i = 0; i < 8; i++) {
      addP({
        life: rnd(0.72, 0.96),
        delay: 0.1 + i * 0.055,
        x: x + rnd(-3.5, 3.5),
        y: craterY - 2,
        vx: rnd(-14, 14),
        vy: rnd(-42, -24) * lift,
        r0: rnd(3.8, 6.4),
        update(p, dt) {
          p.vx! *= Math.pow(0.4, dt);
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          const rad = Math.max(0.8, p.r0! * (0.55 + t * 1.25));
          c.globalAlpha = Math.sin(t * Math.PI) * 0.38;
          const sg = c.createRadialGradient(p.x!, p.y! + rad * 0.35, 0.5, p.x!, p.y!, rad);
          sg.addColorStop(0, t < 0.45 ? '#f97316' : '#57534e');
          sg.addColorStop(0.5, '#44403c');
          sg.addColorStop(1, 'rgba(41, 37, 36, 0)');
          c.fillStyle = sg;
          c.beginPath();
          c.arc(p.x!, p.y!, rad, 0, Math.PI * 2);
          c.fill();
        },
      });
    }

    // Tiny incandescent ash embers rising on the volcanic updraft
    for (let i = 0; i < 8; i++) {
      const ph = rnd(0, 6.28);
      addP({
        life: rnd(0.65, 0.95),
        delay: 0.16 + i * 0.05,
        x: x + rnd(-5, 5),
        y: craterY - 2,
        vx: rnd(-10, 10),
        vy: rnd(-46, -28),
        update(p, dt, t) {
          p.x! += (p.vx! + Math.sin(ph + t * 10) * 10) * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.95;
          c.fillStyle = i % 2 === 0 ? '#fef08a' : '#fb923c';
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.4, 1.3 * (1 - t * 0.4)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'solar') {
    fx.arc('gold', 0.06, 0.67, x, y, 20, 20, 0.38, 3.85);
    fx.arc('copper', 0.25, 0.53, x, y, 24, 24, 1.12, -3.5);
    // Blazing molten sun core over checkbox erupting 6 magnetic prominence plasma arches!
    addP({
      life: 0.9,
      draw(c, _p, t) {
        const env = Math.sin(t * Math.PI);
        c.globalAlpha = env;
        const g = c.createRadialGradient(x, y, 1, x, y, 22);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.32, '#fde047');
        g.addColorStop(0.65, '#f97316');
        g.addColorStop(1, 'rgba(234, 88, 12, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, 22, 0, Math.PI * 2);
        c.fill();
      },
    });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rnd(-0.18, 0.18);
      const reach = rnd(28, 46);
      const sp = rnd(14, 22);
      addP({
        life: 0.78,
        delay: i * 0.035,
        draw(c, _p, t) {
          const env = Math.sin(t * Math.PI);
          c.globalAlpha = env;
          c.translate(x, y);
          c.rotate(a + t * 0.25);
          // Outer fiery crimson-orange plasma arch
          c.strokeStyle = '#ef4444';
          c.lineWidth = 6.2 * env;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(4, -4);
          c.bezierCurveTo(reach * env, -sp * env, reach * env, sp * env, 4, 4);
          c.stroke();
          // Bright amber prominence body
          c.strokeStyle = '#fb923c';
          c.lineWidth = 3.6 * env;
          c.stroke();
          // Incandescent cream-white core filament
          c.strokeStyle = '#fffbeb';
          c.lineWidth = 1.4 * env;
          c.stroke();
        },
      });
    }
    // Hot coronal sparks ejecting outward
    for (let i = 0; i < 12; i++) {
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(45, 95);
      addP({
        life: rnd(0.45, 0.72),
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        col: i % 2 ? '#fef08a' : '#fb923c',
        update(p, dt) {
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = 1 - t;
          c.fillStyle = p.col!;
          c.beginPath();
          c.arc(p.x!, p.y!, 1.8 * (1 - t * 0.4), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // SpongeBob (Bikini Bottom): glossy pink polka-dot jellyfish pulsing upward with wavy tentacles, bubbles & electric zap sparks
  if (id === 'jellyfish') {
    const lift = fitRise(ctx, 58, 24);
    for (let i = 0; i < 2; i++) {
      const ox = i === 0 ? -6 : 18;
      const sc = i === 0 ? 1.12 : 0.86;
      const ph = i * 2.3;
      addP({
        life: 1.22,
        delay: i * 0.12,
        draw(c, _p, t) {
          const pulse = Math.sin(t * 14 + ph);
          const jx = x + ox + Math.sin(t * 6 + ph) * 9;
          const jy = y - 8 - t * lift - Math.sin(t * 14 + ph - 0.6) * 3.5;
          const tilt = Math.cos(t * 6 + ph) * 0.14;
          c.globalAlpha = smoothStep(t, 0.16) * smoothStep(1 - t, 0.22) * 0.96;
          c.translate(jx, jy);
          c.rotate(tilt);
          c.scale(sc, sc);

          // Five flowing wavy hot-pink tentacles underneath the bell
          c.strokeStyle = '#f06595';
          c.lineWidth = 1.45;
          c.lineCap = 'round';
          [-5.5, -2.8, 0, 2.8, 5.5].forEach((tx, idx) => {
            const w1 = Math.sin(t * 16 + idx * 1.1 + ph) * 3.4;
            const w2 = Math.cos(t * 14 + idx * 1.1 + ph) * 2.8;
            c.beginPath();
            c.moveTo(tx, 1.5);
            c.bezierCurveTo(tx + w1, 6.5, tx - w2, 11, tx + w1 * 0.7, 16.5);
            c.stroke();
          });

          // Translucent glossy SpongeBob pink bell dome with scalloped underside skirt
          const rx = 9.4 + pulse * 1.6;
          const ry = 8.0 - pulse * 1.1;
          const bg = c.createRadialGradient(-2.5, -4, 1, 0, -2, rx);
          bg.addColorStop(0, '#ffdeeb');
          bg.addColorStop(0.45, '#f783ac');
          bg.addColorStop(1, '#d6336c');
          c.fillStyle = bg;
          c.strokeStyle = '#a61e4d';
          c.lineWidth = 1.05;
          c.beginPath();
          c.ellipse(0, 0, rx, ry, 0, Math.PI, 0);
          // Ruffled scalloped skirt rim
          for (let s = 4; s >= 0; s--) {
            const sx1 = -rx + ((s + 1) / 5) * rx * 2;
            const sx0 = -rx + (s / 5) * rx * 2;
            c.quadraticCurveTo((sx0 + sx1) * 0.5, 3.0, sx0, 0.2);
          }
          c.closePath();
          c.fill();
          c.stroke();

          // Signature dark magenta polka dots + glossy specular shine on the bell
          c.fillStyle = '#a61e4d';
          for (const [dx, dy, dr] of [[-4.2, -3.2, 1.45], [0.4, -5.2, 1.65], [4.5, -2.8, 1.3], [-1.2, -1.6, 1.05]] as const) {
            c.beginPath();
            c.arc(dx, dy, dr, 0, Math.PI * 2);
            c.fill();
          }
          c.fillStyle = 'rgba(255, 255, 255, 0.65)';
          c.beginPath();
          c.ellipse(-3.6, -5.2, 2.3, 1.1, -0.5, 0, Math.PI * 2);
          c.fill();

          // Brief electric-yellow jellyfish sting zap spark!
          if (Math.sin(t * 28 + ph) > 0.72) {
            c.strokeStyle = '#fde047';
            c.lineWidth = 1.25;
            c.beginPath();
            c.moveTo(rx + 1, -2);
            c.lineTo(rx + 5, -5);
            c.lineTo(rx + 3.5, -1);
            c.lineTo(rx + 7.5, -3.5);
            c.stroke();
          }
        },
      });
    }
    // Rising Bikini Bottom cartoon bubbles
    for (let i = 0; i < 6; i++) {
      const bx = x + rnd(-10, 26);
      addP({
        life: 0.95,
        delay: i * 0.08,
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.8;
          const by = y - t * Math.min(ctx.spaceAbove - 3, 36 + (i % 3) * 9);
          const r = 1.6 + (i % 3) * 0.7;
          c.strokeStyle = '#7dd3fc';
          c.fillStyle = 'rgba(224, 242, 254, 0.35)';
          c.lineWidth = 0.85;
          c.beginPath();
          c.arc(bx + Math.sin(t * 10 + i) * 3, by, r, 0, Math.PI * 2);
          c.fill();
          c.stroke();
        },
      });
    }
    return;
  }

  // Night bats: glowing harvest full moon halo behind the checkbox + 6 detailed flapping vampire bats swooping out
  if (id === 'bats') {
    const lift = fitRise(ctx, 170, 12) / 170;
    const spread = Math.min(1, ctx.spaceBefore / 214);
    // Glowing amber Halloween moon behind the checkbox
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const env = Math.sin(t * Math.PI);
        c.globalAlpha = env * 0.85;
        const mg = c.createRadialGradient(x, y - 6, 3, x, y - 6, 22);
        mg.addColorStop(0, '#fef08a');
        mg.addColorStop(0.55, 'rgba(250, 204, 21, 0.42)');
        mg.addColorStop(1, 'rgba(250, 204, 21, 0)');
        c.fillStyle = mg;
        c.beginPath();
        c.arc(x, y - 6, 22, 0, Math.PI * 2);
        c.fill();
      },
    });
    const col = light ? '#1e1b4b' : '#6457ac';
    const rim = light ? '#4338ca' : '#d2d4ff';
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI * 0.88 + (i / 5) * Math.PI * 0.76 + rnd(-0.12, 0.12);
      const sp = rnd(66, 122);
      const sc = rnd(0.85, 1.25);
      addP({
        life: rnd(0.92, 1.22),
        delay: i * 0.04,
        x,
        y,
        vx: Math.cos(a) * sp * (Math.cos(a) < 0 ? spread : 1),
        vy: (Math.sin(a) * sp - 18) * lift,
        ph: rnd(0, 6.28),
        update(p, dt) {
          p.x! += p.vx! * dt;
          p.y! += (p.vy! + Math.cos(p.age * 12 + p.ph!) * 19) * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.085) * smoothStep(1 - t, 0.24) * 0.96;
          c.save();
          c.translate(p.x!, p.y!);
          c.rotate(Math.sin(p.age * 12 + p.ph!) * 0.18);
          c.scale(sc, sc);
          const wy = Math.sin(t * 34 + p.ph!) * 5.2;
          c.fillStyle = col;
          c.strokeStyle = rim;
          c.lineWidth = light ? 0.7 : 1.05;
          // Scalloped bat wings + pointed ears silhouette
          c.beginPath();
          c.moveTo(0, -1.8);
          c.lineTo(-1.8, -4.4); // left ear
          c.lineTo(-2.8, -1.5);
          c.quadraticCurveTo(-7, -6.5 + wy, -12.5, -1.5 + wy);
          c.quadraticCurveTo(-8.5, 0.5 + wy * 0.5, -7.2, 3.2 + wy * 0.4);
          c.quadraticCurveTo(-4.5, 1.5, -2.5, 3.2);
          c.lineTo(0, 4.5);
          c.lineTo(2.5, 3.2);
          c.quadraticCurveTo(4.5, 1.5, 7.2, 3.2 + wy * 0.4);
          c.quadraticCurveTo(8.5, 0.5 + wy * 0.5, 12.5, -1.5 + wy);
          c.quadraticCurveTo(7, -6.5 + wy, 2.8, -1.5);
          c.lineTo(1.8, -4.4); // right ear
          c.closePath();
          c.fill();
          c.stroke();
          // Tiny glowing amber bat eyes
          c.fillStyle = '#facc15';
          c.beginPath();
          c.arc(-1.1, -0.5, 0.7, 0, Math.PI * 2);
          c.arc(1.1, -0.5, 0.7, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
      });
    }
    return;
  }

  // Honeycomb: lush glossy golden-amber hexagonal honeycomb lattice blooming cell-by-cell with dripping honey drop!
  if (id === 'honeycomb') {
    fx.shine('gold', 0.31, x + 12, y - 13, 5);
    fx.shine('gold', 0.52, x - 11, y + 4, 3.6);
    const r = 8.6;
    const dx = r * 1.56;
    const dy = r * 1.8;
    const cells: [number, number][] = [
      [0, 0],
      [dx, -dy * 0.5],
      [dx, dy * 0.5],
      [-dx, -dy * 0.5],
      [-dx, dy * 0.5],
      [0, -dy],
      [0, dy],
    ];
    cells.forEach(([ox, oy], idx) => {
      // Build clockwise from the top cell after the center opens.
      addP({
        life: 0.96,
        delay: [0, 2, 3, 6, 5, 1, 4][idx]! * 0.041,
        draw(c, _p, t) {
          const pop = t < 0.22 ? 1.1 * smoothStep(t, 0.22) : t < 0.32 ? 1.1 - 0.1 * ((t - 0.22) / 0.1) : 1;
          const alpha = smoothStep(1 - t, 0.28) * 0.96;
          c.globalAlpha = alpha;
          c.translate(x + ox, y + oy);
          c.scale(pop, pop);
          const hg = c.createRadialGradient(-2.2, -2.2, 0.8, 0, 0, r);
          hg.addColorStop(0, '#fef08a');
          hg.addColorStop(0.55, '#f59e0b');
          hg.addColorStop(1, '#b45309');
          c.fillStyle = hg;
          c.strokeStyle = '#78350f';
          c.lineWidth = 1.15;
          c.lineJoin = 'round';
          c.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            const px = Math.cos(a) * r;
            const py = Math.sin(a) * r;
            if (k === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.closePath();
          c.fill();
          c.stroke();
          // Glossy golden honey bevel shine inside upper facet
          c.fillStyle = 'rgba(255, 255, 255, 0.48)';
          c.beginPath();
          c.ellipse(-2.2, -2.8, 2.8, 1.3, -0.45, 0, Math.PI * 2);
          c.fill();
        },
      });
    });
    // Glossy teardrop honey bead dripping from the lower cell
    addP({
      life: 0.75,
      delay: 0.26,
      draw(c, _p, t) {
        const dyDrop = y + dy + 6 + t * 18;
        c.globalAlpha = smoothStep(1 - t, 0.3) * 0.96;
        c.fillStyle = '#f59e0b';
        c.strokeStyle = '#92400e';
        c.lineWidth = 0.75;
        c.beginPath();
        c.moveTo(x, dyDrop - 4.5);
        c.quadraticCurveTo(x + 3.4, dyDrop, x, dyDrop + 3.2);
        c.quadraticCurveTo(x - 3.4, dyDrop, x, dyDrop - 4.5);
        c.closePath();
        c.fill();
        c.stroke();
        c.fillStyle = '#fef9c3';
        c.beginPath();
        c.arc(x - 0.8, dyDrop + 0.4, 0.8, 0, Math.PI * 2);
        c.fill();
      },
    });
    return;
  }

  // Sailboat glide: crisp yacht with billowing sails, fluttering red pennant & sparkling turquoise sea wake
  if (id === 'sailboat') {
    const span = Math.max(28, Math.min(rowWidth - 8, 260));
    fx.sweep('ice', 0.08, 0.81, [x - 6, y + 10], [x + span * 0.32, y + 14], [x + span * 0.62, y + 7]);
    addP({
      life: 1.12,
      draw(c, _p, t) {
        const bx = x + 6 + span * t;
        const bob = Math.sin(t * 13) * 2.4;
        const by = y - 1 + bob;
        const alpha = smoothStep(1 - t, 0.18) * 0.98;
        c.globalAlpha = smoothStep(t, 0.13) * alpha;

        // Layered sparkling turquoise ocean wave wake trailing behind the hull
        const wakeStart = Math.max(x, bx - 44);
        const wg = c.createLinearGradient(wakeStart, y + 6, bx + 10, y + 6);
        wg.addColorStop(0, 'rgba(14, 165, 233, 0)');
        wg.addColorStop(0.5, '#0ea5e9');
        wg.addColorStop(1, '#bae6fd');
        c.strokeStyle = wg;
        c.lineWidth = 2.4;
        c.lineCap = 'round';
        c.beginPath();
        for (let s = 0; s <= 14; s++) {
          const f = s / 14;
          const wx = wakeStart + (bx + 10 - wakeStart) * f;
          const wy = y + 6.5 + Math.sin(f * 10 - t * 14) * 1.6;
          if (s === 0) c.moveTo(wx, wy);
          else c.lineTo(wx, wy);
        }
        c.stroke();

        c.save();
        c.translate(bx, by);
        c.rotate(Math.cos(t * 13) * 0.08);

        // Wooden mast + fluttering crimson pennant flag at the top
        c.strokeStyle = '#78350f';
        c.lineWidth = 1.4;
        c.beginPath();
        c.moveTo(0, -15.5);
        c.lineTo(0, 2);
        c.stroke();
        c.fillStyle = '#ef4444';
        c.beginPath();
        c.moveTo(0, -15.5);
        c.lineTo(-6.5, -13.5 + Math.sin(t * 28) * 1.1);
        c.lineTo(0, -12);
        c.closePath();
        c.fill();

        // Billowing sunlit mainsail (right) & curved jib (left)
        const sailG = c.createLinearGradient(-4, -14, 10, 2);
        sailG.addColorStop(0, '#ffffff');
        sailG.addColorStop(1, '#fde68a');
        c.fillStyle = sailG;
        c.strokeStyle = '#92400e';
        c.lineWidth = 0.8;
        c.beginPath();
        c.moveTo(0.8, -14.5);
        c.quadraticCurveTo(10.5, -6.5, 9.5, 1.4);
        c.lineTo(0.8, 1.4);
        c.closePath();
        c.fill();
        c.stroke();

        c.fillStyle = '#fffbeb';
        c.beginPath();
        c.moveTo(-0.8, -11.5);
        c.quadraticCurveTo(-7.5, -5, -8.5, 1.4);
        c.lineTo(-0.8, 1.4);
        c.closePath();
        c.fill();
        c.stroke();

        // Deep navy yacht hull with crisp white waterline stripe
        c.fillStyle = '#0f4c81';
        c.strokeStyle = '#082f49';
        c.lineWidth = 0.85;
        c.beginPath();
        c.moveTo(-10.5, 2.2);
        c.lineTo(11.5, 2.2);
        c.quadraticCurveTo(9, 6.8, 6.5, 6.8);
        c.lineTo(-7.5, 6.8);
        c.closePath();
        c.fill();
        c.stroke();
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1.05;
        c.beginPath();
        c.moveTo(-9.2, 4.1);
        c.lineTo(9.8, 4.1);
        c.stroke();
        c.restore();
      },
    });
    return;
  }
}
