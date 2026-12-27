import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  trace,
  rnd,
  pick,
  drawStar4,
  drawHeart,
  shakeElement,
  swallowCheckbox,
  type EffectContext,
} from './engine';
import { accents, fitRise, smoothStep } from './motion';

export function playScienceSpaceEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const fx = accents(ctx);
  const { x, y, opts, rowWidth, light } = ctx;

  if (id === 'dna') {
    const span = Math.max(28, Math.min(rowWidth - 8, 260));
    const twists = Math.max(5, Math.min(20, span / 6.5));
    const rungCols = ['#f59e0b', '#10b981', '#38bdf8', '#f472b6'] as const;
    addP({
      life: 1.02,
      draw(c, _p, t) {
        const maxW = span * smoothStep(t, 0.46);
        const alpha = smoothStep(1 - t, 0.28) * 0.96;
        c.globalAlpha = alpha;

        // Glowing color-coded A-T / C-G base-pair rungs with nucleotide junction dots
        const rungs = Math.max(5, Math.min(28, Math.round(span / 6)));
        for (let i = 1; i < rungs; i++) {
          const f = i / rungs;
          if (f * span > maxW) break;
          const px = x + 10 + f * span;
          const ph = f * twists - t * 9;
          const y1 = y + Math.sin(ph) * 9.5;
          const y2 = y - Math.sin(ph) * 9.5;
          const colA = rungCols[(i * 2) % rungCols.length]!;
          const colB = rungCols[(i * 2 + 1) % rungCols.length]!;
          c.lineWidth = 1.15 + 0.95 * Math.abs(Math.sin(ph));
          c.lineCap = 'round';
          c.strokeStyle = colA;
          c.beginPath();
          c.moveTo(px, y1);
          c.lineTo(px, y);
          c.stroke();
          c.strokeStyle = colB;
          c.beginPath();
          c.moveTo(px, y);
          c.lineTo(px, y2);
          c.stroke();
        }
        // Dual 3D-shaded sugar-phosphate backbone helices with glowing highlights
        ([['#0284c7', '#7dd3fc', 1], ['#db2777', '#fbcfe8', -1]] as const).forEach(([col, hi, sgn]) => {
          for (const [stroke, lw] of [[col, 3.1], [hi, 1.0]] as const) {
            c.strokeStyle = stroke;
            c.lineWidth = lw;
            c.lineCap = 'round';
            c.beginPath();
            for (let i = 0; i <= 40; i++) {
              const d = Math.min(maxW, (i / 40) * span);
              const px = x + 10 + d;
              const py = y + Math.sin((d / span) * twists - t * 9) * 9.5 * sgn;
              if (i === 0) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.stroke();
          }
        });
      },
    });
    return;
  }

  if (id === 'prism') {
    const span = Math.max(28, Math.min(rowWidth - 8, 260));
    const spec = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#3b82f6', '#8b5cf6'];
    fx.shine('ice', 0.11, x - 5, y, 5.4);
    fx.shine('iris', 0.39, x + 6 + span, y + 11.5, 3.7);
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const beamIn = Math.min(1, t / 0.2);
        const fan = smoothStep(t - 0.2, 0.32);
        const alpha = smoothStep(1 - t, 0.3) * 0.96;
        c.globalAlpha = alpha;

        // Incoming crisp white light ray striking the left face of the glass prism
        c.strokeStyle = light ? 'rgba(71, 85, 105, 0.8)' : '#ffffff';
        c.lineWidth = 2.4;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(x - 24, y + 4);
        c.lineTo(x - 24 + 20 * beamIn, y + 4 - 4 * beamIn);
        c.stroke();

        // Refracted vibrant 6-band rainbow fan emerging from the right face
        if (fan > 0) {
          spec.forEach((col, i) => {
            const spread = (i - 2.5) * 4.6;
            c.strokeStyle = col;
            c.lineWidth = 2.6;
            c.beginPath();
            c.moveTo(x + 5, y + (i - 2.5) * 0.85);
            c.lineTo(x + 6 + span * fan, y + spread * fan);
            c.stroke();
          });
        }

        // Translucent crystalline glass triangular prism centered over the checkbox!
        c.save();
        c.translate(x, y);
        const pg = c.createLinearGradient(-11, -11, 11, 10);
        pg.addColorStop(0, 'rgba(224, 242, 254, 0.72)');
        pg.addColorStop(0.5, 'rgba(255, 255, 255, 0.35)');
        pg.addColorStop(1, 'rgba(186, 230, 253, 0.65)');
        c.fillStyle = pg;
        c.strokeStyle = light ? '#334155' : '#e0f2fe';
        c.lineWidth = 1.4;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(0, -12.5);
        c.lineTo(12, 9.5);
        c.lineTo(-12, 9.5);
        c.closePath();
        c.fill();
        c.stroke();
        // Internal white dispersion triangle
        c.fillStyle = 'rgba(255, 255, 255, 0.52)';
        c.beginPath();
        c.moveTo(-4, 0);
        c.lineTo(6.5, -2.2);
        c.lineTo(6.5, 2.5);
        c.closePath();
        c.fill();
        c.restore();
      },
    });
    return;
  }

  if (id === 'orbit') {
    // The checkbox itself is the center of gravity: golden planetary rings & miniature planets orbit around (x, y)!
    const tilt = -0.34;
    addP({
      life: 1.08,
      draw(c, _p, t) {
        const pop = t < 0.18 ? Math.sin((t / 0.18) * Math.PI * 0.5) : 1;
        const alpha = smoothStep(1 - t, 0.24);
        c.globalAlpha = alpha;
        c.save();
        c.translate(x, y);
        c.scale(pop, pop);

        // Soft luminous gravitational aura hugging the checkbox
        const aura = c.createRadialGradient(0, 0, 4, 0, 0, 18);
        aura.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
        aura.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = aura;
        c.beginPath();
        c.arc(0, 0, 18, 0, Math.PI * 2);
        c.fill();

        // Tilted orbital track ellipses centered directly on the checkbox
        c.save();
        c.rotate(tilt);
        c.strokeStyle = light ? 'rgba(59, 130, 246, 0.34)' : 'rgba(147, 197, 253, 0.42)';
        c.lineWidth = 1;
        c.beginPath();
        c.ellipse(0, 0, 24, 9.5, 0, 0, Math.PI * 2);
        c.stroke();
        c.strokeStyle = light ? 'rgba(139, 92, 246, 0.28)' : 'rgba(196, 181, 253, 0.35)';
        c.beginPath();
        c.ellipse(0, 0, 32, 12, 0.58, 0, Math.PI * 2);
        c.stroke();

        // Glowing golden Saturn-style ring sweeping directly around the checkbox (front arc brightest!)
        c.strokeStyle = 'rgba(251, 191, 36, 0.45)';
        c.lineWidth = 2.4;
        c.beginPath();
        c.ellipse(0, 0, 14.5, 5.2, 0, Math.PI, Math.PI * 2);
        c.stroke();
        c.strokeStyle = '#f59e0b';
        c.lineWidth = 2.8;
        c.beginPath();
        c.ellipse(0, 0, 14.5, 5.2, 0, 0, Math.PI);
        c.stroke();
        c.strokeStyle = '#fef3c7';
        c.lineWidth = 1.1;
        c.beginPath();
        c.ellipse(0, 0, 13.0, 4.5, 0, 0, Math.PI);
        c.stroke();
        c.restore();

        // Orbiting planets & moon with luminous comet trails looping around the checkbox
        const bodies = [
          { rx: 24, ry: 9.5, rot: tilt, ang: t * Math.PI * 3.2 - 0.5, dir: 1, r: 4.1, col: '#2563eb', hi: '#bae6fd', ring: true },
          { rx: 32, ry: 12, rot: tilt + 0.58, ang: -t * Math.PI * 2.4 + 2.1, dir: -1, r: 3.0, col: '#ec4899', hi: '#fbcfe8', ring: false },
          { rx: 18, ry: 7.2, rot: tilt - 0.65, ang: t * Math.PI * 4.1 + 1.4, dir: 1, r: 2.1, col: '#38bdf8', hi: '#ffffff', ring: false },
        ];
        for (const b of bodies) {
          c.save();
          c.rotate(b.rot);
          for (let s = 1; s <= 11; s++) {
            const a0 = b.ang - (s / 11) * 1.05 * b.dir;
            const a1 = b.ang - ((s - 1) / 11) * 1.05 * b.dir;
            c.strokeStyle = b.col;
            c.globalAlpha = alpha * (1 - s / 12) * 0.72;
            c.lineWidth = (1 - s / 13) * 2.4;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(Math.cos(a0) * b.rx, Math.sin(a0) * b.ry);
            c.lineTo(Math.cos(a1) * b.rx, Math.sin(a1) * b.ry);
            c.stroke();
          }
          c.globalAlpha = alpha;
          const bx = Math.cos(b.ang) * b.rx;
          const by = Math.sin(b.ang) * b.ry;
          const radius = b.r * (1 + Math.sin(b.ang) * 0.24);
          const bg = c.createRadialGradient(bx - b.r * 0.3, by - b.r * 0.3, 0.3, bx, by, radius);
          bg.addColorStop(0, b.hi);
          bg.addColorStop(0.55, b.col);
          bg.addColorStop(1, '#1e1b4b');
          c.fillStyle = bg;
          c.beginPath();
          c.arc(bx, by, radius, 0, Math.PI * 2);
          c.fill();
          if (b.ring) {
            c.strokeStyle = '#fde68a';
            c.lineWidth = 1.05;
            c.beginPath();
            c.ellipse(bx, by, radius * 1.75, radius * 0.55, -0.35, 0, Math.PI * 2);
            c.stroke();
          }
          c.restore();
        }
        c.restore();
      },
    });
    // Twinkling stars around the checkbox orbit
    for (let i = 0; i < 4; i++) {
      const sx = x + rnd(-32, 32);
      const sy = y + rnd(-18, 18);
      addP({
        life: 0.72,
        delay: i * 0.08,
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.88;
          c.fillStyle = light ? '#3b82f6' : '#fef08a';
          drawStar4(c, sx, sy, 2.8 * Math.sin(t * Math.PI), 0.8);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'blackhole') {
    // High-fidelity Interstellar Gargantua singularity that physically swallows the checkbox:
    // gravitationally lensed Einstein arches, pitch-black event horizon, Doppler-beamed
    // razor photon ring, swirling layered plasma disk, spaghettified infalling starlight,
    // and final Hawking-radiation pinch collapse as the checkbox re-emerges.
    swallowCheckbox(opts.boxEl);
    addP({
      life: 1.12,
      draw(c, _p, t) {
        const open = t < 0.2 ? 1 - Math.pow(1 - t / 0.2, 2.4) : 1;
        const close = t > 0.78 ? Math.max(0, 1 - Math.pow((t - 0.78) / 0.22, 1.8)) : 1;
        const scale = open * close;
        const r = Math.max(0.2, 11.8 * scale);

        // Final pinpoint Hawking radiation evaporation flash right as the singularity collapses
        if (t > 0.82) {
          const ft = (t - 0.82) / 0.18;
          const pulse = Math.sin(ft * Math.PI);
          c.save();
          c.globalAlpha = pulse * 0.95;
          const hg = c.createRadialGradient(x, y, 0.4, x, y, Math.max(1, 16 * pulse));
          hg.addColorStop(0, '#ffffff');
          hg.addColorStop(0.4, '#bae6fd');
          hg.addColorStop(1, 'rgba(56, 189, 248, 0)');
          c.fillStyle = hg;
          c.beginPath();
          c.arc(x, y, Math.max(1, 16 * pulse), 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#ffffff';
          drawStar4(c, x, y, Math.max(0.5, 9 * pulse), 1.6);
          c.fill();
          c.restore();
        }

        if (scale <= 0.02) return;

        c.save();
        c.translate(x, y);
        c.rotate(-0.15);
        c.globalAlpha = Math.min(1, scale * 1.15);

        // 1. Subtle deep-space gravitational well shadow + warm relativistic corona
        //    (gives rich contrast on both light cream paper and dark themes)
        const corona = c.createRadialGradient(0, 0, r * 0.85, 0, 0, r * 3.1);
        corona.addColorStop(0, 'rgba(255, 237, 213, 0.55)');
        corona.addColorStop(0.28, light ? 'rgba(194, 65, 12, 0.42)' : 'rgba(249, 115, 22, 0.48)');
        corona.addColorStop(0.58, light ? 'rgba(24, 14, 18, 0.24)' : 'rgba(124, 45, 18, 0.22)');
        corona.addColorStop(1, 'rgba(0, 0, 0, 0)');
        c.fillStyle = corona;
        c.beginPath();
        c.arc(0, 0, r * 3.1, 0, Math.PI * 2);
        c.fill();

        // 2. Gravitationally lensed UPPER Einstein arch (light from the far side of the
        //    accretion disk bent sharply UP and OVER the event horizon!)
        const upperGrad = c.createLinearGradient(-r * 1.45, -r * 1.45, r * 1.45, -r * 0.2);
        upperGrad.addColorStop(0, 'rgba(255, 247, 237, 0.96)');
        upperGrad.addColorStop(0.32, '#fde047');
        upperGrad.addColorStop(0.68, '#f97316');
        upperGrad.addColorStop(1, 'rgba(154, 52, 18, 0.55)');
        c.strokeStyle = upperGrad;
        c.lineWidth = Math.max(0.8, 3.1 * scale);
        c.lineCap = 'round';
        c.beginPath();
        c.arc(0, r * 0.05, r * 1.24, Math.PI * 1.06, Math.PI * 1.94);
        c.stroke();

        // Razor-bright inner upper lensed filament
        c.strokeStyle = 'rgba(255, 251, 235, 0.92)';
        c.lineWidth = Math.max(0.5, 1.05 * scale);
        c.beginPath();
        c.arc(0, r * 0.02, r * 1.11, Math.PI * 1.12, Math.PI * 1.88);
        c.stroke();

        // 3. Gravitationally lensed LOWER warped arch (fainter bottom mirror of the disk)
        const lowerGrad = c.createLinearGradient(-r * 1.2, r * 0.8, r * 1.2, r * 0.8);
        lowerGrad.addColorStop(0, 'rgba(253, 224, 71, 0.72)');
        lowerGrad.addColorStop(0.45, 'rgba(234, 88, 12, 0.65)');
        lowerGrad.addColorStop(1, 'rgba(124, 45, 18, 0.35)');
        c.strokeStyle = lowerGrad;
        c.lineWidth = Math.max(0.6, 2.0 * scale);
        c.beginPath();
        c.arc(0, -r * 0.06, r * 1.18, Math.PI * 0.14, Math.PI * 0.86);
        c.stroke();

        // 4. Pitch-black event horizon shadow (slightly larger than the 16px checkbox
        //    so it visually engulfs the spot where the checkbox got sucked in!)
        const holeGrad = c.createRadialGradient(0, 0, r * 0.4, 0, 0, r);
        holeGrad.addColorStop(0, '#000000');
        holeGrad.addColorStop(0.88, '#020204');
        holeGrad.addColorStop(1, '#09070b');
        c.fillStyle = holeGrad;
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.fill();

        // Asymmetric Doppler-beamed razor photon ring (blazing white-gold on the approaching left side)
        const photonGrad = c.createLinearGradient(-r, 0, r, 0);
        photonGrad.addColorStop(0, '#ffffff');
        photonGrad.addColorStop(0.28, '#fef08a');
        photonGrad.addColorStop(0.68, 'rgba(251, 146, 60, 0.75)');
        photonGrad.addColorStop(1, 'rgba(154, 52, 18, 0.38)');
        c.strokeStyle = photonGrad;
        c.lineWidth = Math.max(0.5, 1.15 * scale);
        c.beginPath();
        c.arc(0, 0, r * 1.01, 0, Math.PI * 2);
        c.stroke();

        // 5. Layered relativistic accretion disk sweeping cleanly across the front equator
        //    (thin translucent plasma streams with Doppler beaming, never a thick Saturn ring!)
        const diskBands = [
          { rx: 2.75, ry: 0.31, w: 3.4, a0: 0.02, a1: Math.PI - 0.02, leftCol: 'rgba(254, 215, 170, 0.55)', midCol: 'rgba(234, 88, 12, 0.65)', rightCol: 'rgba(124, 45, 18, 0.35)' },
          { rx: 2.38, ry: 0.25, w: 2.1, a0: 0.04, a1: Math.PI - 0.04, leftCol: 'rgba(255, 251, 235, 0.92)', midCol: 'rgba(249, 115, 22, 0.88)', rightCol: 'rgba(194, 65, 12, 0.55)' },
          { rx: 1.98, ry: 0.19, w: 1.25, a0: 0.08, a1: Math.PI - 0.08, leftCol: '#ffffff', midCol: '#fde047', rightCol: 'rgba(251, 146, 60, 0.75)' },
        ];
        for (const b of diskBands) {
          const dg = c.createLinearGradient(-r * b.rx, 0, r * b.rx, 0);
          dg.addColorStop(0, 'rgba(251, 146, 60, 0)');
          dg.addColorStop(0.18, b.leftCol);
          dg.addColorStop(0.52, b.midCol);
          dg.addColorStop(0.84, b.rightCol);
          dg.addColorStop(1, 'rgba(124, 45, 18, 0)');
          c.strokeStyle = dg;
          c.lineWidth = Math.max(0.5, b.w * scale);
          c.lineCap = 'round';
          c.beginPath();
          c.ellipse(0, 0, r * b.rx, r * b.ry, 0, b.a0, b.a1);
          c.stroke();
        }

        // Fast-orbiting luminous plasma streaks whipping across the front disk
        for (let k = 0; k < 5; k++) {
          const ph = ((t * 3.8 + k * 0.21) % 1);
          const ang = ph * Math.PI;
          const arcSpan = 0.28 + (k % 2) * 0.14;
          const radX = r * (1.45 + (k % 3) * 0.42);
          const radY = r * (0.14 + (k % 3) * 0.05);
          const doppler = 1 - ph * 0.55; // brighter on approaching left side
          c.strokeStyle = ph < 0.45 ? `rgba(255, 255, 255, ${0.85 * doppler})` : `rgba(253, 224, 71, ${0.65 * doppler})`;
          c.lineWidth = Math.max(0.4, (0.95 - (k % 3) * 0.15) * scale);
          c.beginPath();
          c.ellipse(0, 0, radX, radY, 0, Math.max(0.05, ang - arcSpan * 0.5), Math.min(Math.PI - 0.05, ang + arcSpan * 0.5));
          c.stroke();
        }

        c.restore();
      },
    });

    // 26 accelerating spaghettified starlight & plasma filaments spiraling into the event horizon
    for (let i = 0; i < 26; i++) {
      const sa = (i / 26) * Math.PI * 2 + rnd(-0.12, 0.12);
      const sr = rnd(30, 56);
      const isHot = i % 3 === 0;
      addP({
        life: rnd(0.58, 0.84),
        delay: rnd(0, 0.2),
        col: isHot ? '#fffbeb' : i % 2 === 0 ? '#fde047' : '#fb923c',
        trail: [],
        update(p, _dt, t) {
          // Keplerian-style rapid acceleration as radius approaches the event horizon
          const pull = Math.pow(t, 1.85);
          const rCur = sr * (1 - pull * 0.88);
          const ang = sa + Math.pow(t, 1.35) * 6.4;
          p.x = x + Math.cos(ang) * rCur;
          p.y = y + Math.sin(ang) * rCur * 0.58;
          trace(p, p.x, p.y, 9);
        },
        draw(c, p, t) {
          const al = Math.sin(t * Math.PI) * 0.92;
          const tr = p.trail!;
          if (tr.length > 1) {
            for (let j = 1; j < tr.length; j++) {
              const f = j / tr.length;
              c.globalAlpha = al * f;
              c.strokeStyle = j === tr.length - 1 ? '#ffffff' : p.col!;
              c.lineWidth = Math.max(0.35, (0.55 + f * 1.05) * (1 - t * 0.45));
              c.lineCap = 'round';
              c.beginPath();
              c.moveTo(tr[j - 1]![0], tr[j - 1]![1]);
              c.lineTo(tr[j]![0], tr[j]![1]);
              c.stroke();
            }
          }
        },
      });
    }
    fx.sweep('copper', 0.24, 0.55, [x - 43, y + 9], [x + 4, y + 6], [x + 26, y - 8]);
    fx.arc('gold', 0.61, 0.4, x, y, 15, 14, -0.4, -4.8);
    return;
  }

  if (id === 'eventHorizon') {
    // Face-on gravitational-lensing black hole (Einstein ring): pitch-black circular
    // event horizon framed by a luminous Doppler-warm ivory/amber & sapphire-nebula
    // lensed ring over a deep-space cosmic starfield halo, swallowing the checkbox!
    swallowCheckbox(opts.boxEl);
    const bgStars = Array.from({ length: 28 }, (_, i) => {
      const ang = (i * 2.399963) % (Math.PI * 2);
      const dist = 1.48 + ((i * 19) % 13) * 0.085;
      const sz = i % 7 === 0 ? 1.55 : i % 3 === 0 ? 1.05 : 0.7;
      const col = i % 7 === 0 ? '#7dd3fc' : i % 5 === 0 ? '#fde68a' : i % 4 === 0 ? '#fda4af' : '#ffffff';
      return { ang, dist, sz, col, ph: i * 1.3 };
    });
    const lensArcs = Array.from({ length: 24 }, (_, i) => {
      const a0 = (i / 24) * Math.PI * 2;
      const rad = 1.03 + (i % 5) * 0.095 + ((i * 7) % 3) * 0.025;
      const sweep = 0.55 + (i % 4) * 0.24;
      const dir = i % 3 === 0 ? -1 : 1;
      const speed = (0.45 + (i % 5) * 0.18) * dir;
      return { a0, rad, sweep, speed, lw: 0.75 + (i % 3) * 0.55 };
    });

    addP({
      life: 1.18,
      draw(c, _p, t) {
        const open = t < 0.2 ? 1 - Math.pow(1 - t / 0.2, 2.5) : 1;
        const close = t > 0.8 ? Math.max(0, 1 - Math.pow((t - 0.8) / 0.2, 1.9)) : 1;
        const scale = open * close;
        const r = Math.max(0.2, 11.4 * scale);

        if (t > 0.84) {
          const ft = (t - 0.84) / 0.16;
          const pulse = Math.sin(ft * Math.PI);
          c.save();
          c.globalAlpha = pulse * 0.9;
          const fg = c.createRadialGradient(x, y, 0.3, x, y, Math.max(1, 14 * pulse));
          fg.addColorStop(0, '#ffffff');
          fg.addColorStop(0.45, '#fde68a');
          fg.addColorStop(1, 'rgba(56, 189, 248, 0)');
          c.fillStyle = fg;
          c.beginPath();
          c.arc(x, y, Math.max(1, 14 * pulse), 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        if (scale <= 0.02) return;

        c.save();
        c.translate(x, y);
        c.globalAlpha = Math.min(1, scale * 1.12);

        // 1. Feathered deep-space cosmos backdrop with crimson & cobalt nebula clouds
        const bgR = r * 2.55;
        const spaceG = c.createRadialGradient(0, 0, r * 0.85, 0, 0, bgR);
        spaceG.addColorStop(0, 'rgba(5, 8, 22, 0.95)');
        spaceG.addColorStop(0.45, 'rgba(10, 14, 34, 0.82)');
        spaceG.addColorStop(0.75, 'rgba(14, 18, 42, 0.38)');
        spaceG.addColorStop(1, 'rgba(14, 18, 42, 0)');
        c.fillStyle = spaceG;
        c.beginPath();
        c.arc(0, 0, bgR, 0, Math.PI * 2);
        c.fill();

        // Warm rose-crimson cosmic dust cloud (upper-right & lower-left)
        for (const [nx, ny, nr, col] of [
          [r * 0.95, -r * 0.85, r * 1.15, 'rgba(190, 58, 90, 0.34)'],
          [-r * 0.85, r * 0.72, r * 1.05, 'rgba(217, 90, 74, 0.32)'],
          [r * 1.1, r * 0.45, r * 1.15, 'rgba(59, 130, 246, 0.44)'],
        ] as const) {
          const ng = c.createRadialGradient(nx, ny, 0.5, nx, ny, Math.max(1, nr));
          ng.addColorStop(0, col);
          ng.addColorStop(1, 'rgba(0, 0, 0, 0)');
          c.fillStyle = ng;
          c.beginPath();
          c.arc(nx, ny, Math.max(1, nr), 0, Math.PI * 2);
          c.fill();
        }

        // Background starfield gently lensing tangentially around the gravity well
        for (const st of bgStars) {
          const d = r * st.dist;
          const swirl = t * 0.28 / Math.max(0.9, st.dist - 0.5);
          const sx = Math.cos(st.ang + swirl) * d;
          const sy = Math.sin(st.ang + swirl) * d;
          const fadeEdge = Math.max(0, 1 - (st.dist - 1.45) / 1.12);
          c.save();
          c.globalAlpha = Math.min(1, scale * 1.12) * fadeEdge * (0.55 + 0.45 * Math.sin(t * 10 + st.ph));
          c.fillStyle = st.col;
          c.beginPath();
          c.arc(sx, sy, st.sz * scale, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        // 2. Soft luminous gravitational Einstein-ring base glow (warm amber-cream on left/top, cool blue on bottom-right)
        const ringG = c.createLinearGradient(-r * 1.5, -r * 0.8, r * 1.4, r * 1.2);
        ringG.addColorStop(0, 'rgba(255, 251, 235, 0.92)');
        ringG.addColorStop(0.32, 'rgba(245, 158, 11, 0.78)');
        ringG.addColorStop(0.62, 'rgba(217, 70, 39, 0.65)');
        ringG.addColorStop(1, 'rgba(96, 165, 250, 0.72)');
        c.strokeStyle = ringG;
        c.lineWidth = r * 0.42;
        c.beginPath();
        c.arc(0, 0, r * 1.18, 0, Math.PI * 2);
        c.stroke();

        // 3. Swirling tangential smeared starlight lensing streaks wrapping around the void
        c.lineCap = 'round';
        for (const arc of lensArcs) {
          const ang = arc.a0 + t * arc.speed;
          const midA = ang + arc.sweep * 0.5;
          const cx = Math.cos(midA);
          const cy = Math.sin(midA);
          // Match photo's chromatic lensing distribution:
          // left/upper-left = bright ivory/champagne, bottom-left & top = fiery burnt amber/rust, lower-right = cobalt/violet blue
          let col: string;
          if (cx < -0.2 && cy < 0.4) {
            col = arc.rad < 1.18 ? 'rgba(255, 251, 235, 0.88)' : 'rgba(253, 230, 138, 0.72)';
          } else if (cx > 0.22 && cy > -0.15) {
            col = arc.rad < 1.22 ? 'rgba(147, 197, 253, 0.78)' : 'rgba(99, 102, 241, 0.68)';
          } else if (cy > 0.3) {
            col = 'rgba(234, 88, 12, 0.76)';
          } else {
            col = 'rgba(217, 119, 6, 0.72)';
          }
          c.strokeStyle = col;
          c.lineWidth = Math.max(0.4, arc.lw * scale);
          c.beginPath();
          c.arc(0, 0, r * arc.rad, ang, ang + arc.sweep);
          c.stroke();
        }

        // 4. Incandescent inner Doppler-beamed cream-white photon crescent hugging the left limb
        c.save();
        const cresG = c.createLinearGradient(-r * 1.1, -r * 0.9, r * 0.2, r * 0.9);
        cresG.addColorStop(0, 'rgba(254, 243, 199, 0.2)');
        cresG.addColorStop(0.5, 'rgba(255, 255, 255, 0.96)');
        cresG.addColorStop(1, 'rgba(253, 186, 116, 0.25)');
        c.strokeStyle = cresG;
        c.lineWidth = Math.max(0.6, 2.0 * scale);
        c.beginPath();
        c.arc(0, 0, r * 1.03, Math.PI * 0.68, Math.PI * 1.46);
        c.stroke();
        c.restore();

        // 5. Pitch-black circular Event Horizon sphere with velvety dark gravitational penumbra
        const holeG = c.createRadialGradient(0, 0, r * 0.78, 0, 0, r * 1.09);
        holeG.addColorStop(0, '#000000');
        holeG.addColorStop(0.8, '#020205');
        holeG.addColorStop(0.93, 'rgba(2, 2, 8, 0.75)');
        holeG.addColorStop(1, 'rgba(2, 2, 8, 0)');
        c.fillStyle = holeG;
        c.beginPath();
        c.arc(0, 0, r * 1.09, 0, Math.PI * 2);
        c.fill();

        c.fillStyle = '#000000';
        c.beginPath();
        c.arc(0, 0, r * 0.88, 0, Math.PI * 2);
        c.fill();

        c.restore();
      },
    });

    // Tangential starlight sparks curving tightly around the Einstein ring perimeter
    for (let i = 0; i < 10; i++) {
      const a0 = (i / 10) * Math.PI * 2;
      const rad0 = rnd(14, 22);
      const col = i % 3 === 0 ? '#fef3c7' : i % 3 === 1 ? '#fb923c' : '#93c5fd';
      addP({
        life: rnd(0.75, 1.0),
        delay: 0.08 + i * 0.03,
        draw(c, _p, t) {
          const ang = a0 + t * 2.4;
          const rr = rad0 * (1 - t * 0.22);
          const al = Math.sin(t * Math.PI) * 0.88;
          c.save();
          c.globalAlpha = al;
          c.strokeStyle = col;
          c.lineWidth = 1.1;
          c.lineCap = 'round';
          c.beginPath();
          c.arc(x, y, Math.max(1, rr), ang - 0.26, ang);
          c.stroke();
          c.restore();
        },
      });
    }
    for (const phase of [0, Math.PI]) {
      fx.arc('ice', 0.17, 0.74, x, y, 24, 23, phase, 3.8);
      fx.arc('iris', 0.48, 0.53, x, y, 17, 17, phase, -2.7);
    }
    return;
  }

  if (id === 'supernova') {
    fx.fan('rose', 0.15, x, y, -Math.PI / 2, Math.PI * 1.75, 35, 8);
    shakeElement(opts.rowEl);
    // Stage 1: gravitational core collapse pulling starlight inward (0..0.18)
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      addP({
        life: 0.17,
        update(p, _dt, t) {
          const d = 30 * (1 - t * t);
          p.x = x + Math.cos(a + t * 1.1) * d;
          p.y = y + Math.sin(a + t * 1.1) * d;
        },
        draw(c, p, t) {
          c.globalAlpha = t;
          c.fillStyle = i % 2 === 0 ? '#74c0fc' : '#e599f7';
          c.beginPath();
          c.arc(p.x!, p.y!, 2.2, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    // Stage 2: blinding star-collapse core flash + twin relativistic polar jets
    addP({
      life: 0.45,
      delay: 0.16,
      draw(c, _p, t) {
        const flash = Math.sin(Math.min(1, t * 2.4) * Math.PI);
        const alpha = 1 - t;
        c.globalAlpha = alpha;
        // Twin opposing cyan-white relativistic jets
        c.save();
        c.translate(x, y);
        c.rotate(-0.42);
        const jetLen = 58 * (1 - Math.pow(1 - t, 2.5));
        const jg = c.createLinearGradient(-jetLen, 0, jetLen, 0);
        jg.addColorStop(0, 'rgba(56, 189, 248, 0)');
        jg.addColorStop(0.42, 'rgba(125, 211, 252, 0.85)');
        jg.addColorStop(0.5, '#ffffff');
        jg.addColorStop(0.58, 'rgba(125, 211, 252, 0.85)');
        jg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = jg;
        c.beginPath();
        c.ellipse(0, 0, jetLen, 3.2 * (1 - t * 0.6), 0, 0, Math.PI * 2);
        c.fill();
        c.restore();

        // Blinding starflare cross
        c.fillStyle = '#ffffff';
        drawStar4(c, x, y, 22 * (0.4 + flash * 0.9) * (1 - t * 0.5), 3.4 * (1 - t * 0.6));
        c.fill();
      },
    });
    // Stage 3: expanding multi-layered iridescent cosmic nebula shell
    addP({
      life: 0.82,
      delay: 0.16,
      draw(c, _p, t) {
        const ease = 1 - Math.pow(1 - t, 2.6);
        const r = (8 + 54 * ease) * Math.min(1, ctx.maxRadius / 62);
        c.globalAlpha = (1 - t) * 0.94;
        const g = c.createRadialGradient(x, y, r * 0.35, x, y, r);
        g.addColorStop(0, 'rgba(255, 255, 255, 0)');
        g.addColorStop(0.45, 'rgba(250, 204, 21, 0.35)');
        g.addColorStop(0.66, 'rgba(244, 114, 182, 0.72)');
        g.addColorStop(0.82, 'rgba(139, 92, 246, 0.78)');
        g.addColorStop(0.92, 'rgba(56, 189, 248, 0.92)');
        g.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();

        // Crisp luminous inner shock rim
        c.strokeStyle = '#e0f2fe';
        c.lineWidth = 1.6 * (1 - t);
        c.beginPath();
        c.arc(x, y, r * 0.88, 0, Math.PI * 2);
        c.stroke();
      },
    });
    // Cosmic plasma filaments & sparkling star debris
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + rnd(-0.12, 0.12);
      const sp = rnd(85, 235);
      const isStar = i % 3 === 0;
      addP({
        life: rnd(0.55, 0.85),
        delay: 0.16,
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        col: pick(['#ffffff', '#7dd3fc', '#c084fc', '#f472b6', '#fde047']),
        update(p, dt) {
          p.px = p.x;
          p.py = p.y;
          p.vx! *= Math.pow(0.06, dt);
          p.vy! *= Math.pow(0.06, dt);
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = 1 - t;
          if (isStar) {
            c.fillStyle = p.col!;
            drawStar4(c, p.x!, p.y!, 3.4 * (1 - t * 0.4), 0.9);
            c.fill();
          } else {
            c.strokeStyle = p.col!;
            c.lineWidth = 2.1 * (1 - t * 0.4);
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(p.px ?? p.x!, p.py ?? p.y!);
            c.lineTo(p.x!, p.y!);
            c.stroke();
          }
        },
      });
    }
    return;
  }

  if (id === 'eclipse') {
    fx.arc('gold', 0.36, 0.51, x, y, 11, 11, -0.28, -3.17);
    // Authentic total solar eclipse: twilight sky darkening, full lunar transit,
    // feathery pearly-silver magnetic corona streamers & polar plumes, crimson
    // chromosphere prominences, and dazzling 2nd/3rd-contact Diamond Ring flares.
    addP({
      life: 1.24,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.12) * smoothStep(1 - t, 0.16);
        const sunR = 10.2;
        const moonR = 10.4;
        // Moon sweeps smoothly across the solar disk: totality peaks at t = 0.50
        const moonDx = (t - 0.5) * 28;
        const distNorm = Math.abs(moonDx) / (sunR * 2);
        const totality = Math.max(0, Math.min(1, 1 - distNorm * 2.2));
        const coronaVis = Math.pow(totality, 1.35);

        c.save();
        c.globalAlpha = env;

        // 1. Deep twilight sky vignette darkening behind the eclipse during totality
        //    so the pearly-white solar corona stands out vividly on both light & dark themes!
        const skyAlpha = (light ? 0.82 : 0.72) * (0.28 + 0.72 * totality);
        const skyR = 34;
        const skyG = c.createRadialGradient(x, y, sunR * 0.7, x, y, skyR);
        skyG.addColorStop(0, `rgba(4, 8, 22, ${skyAlpha})`);
        skyG.addColorStop(0.58, `rgba(8, 14, 36, ${skyAlpha * 0.72})`);
        skyG.addColorStop(1, 'rgba(8, 14, 36, 0)');
        c.fillStyle = skyG;
        c.beginPath();
        c.arc(x, y, skyR, 0, Math.PI * 2);
        c.fill();

        // Subtle bright twilight stars appearing during deep totality
        if (coronaVis > 0.25) {
          c.save();
          c.globalAlpha = env * (coronaVis - 0.25) * 0.9;
          c.fillStyle = '#e0f2fe';
          for (const [sx, sy, sr] of [[-21, -14, 0.8], [22, -11, 0.9], [-18, 16, 0.7], [19, 15, 0.8]] as const) {
            c.beginPath();
            c.arc(x + sx, y + sy, sr, 0, Math.PI * 2);
            c.fill();
          }
          c.restore();
        }

        // 2. Pearly-silver organic magnetic solar corona (blossoms only in totality!)
        if (coronaVis > 0.02) {
          c.save();
          c.translate(x, y);
          c.globalAlpha = env * coronaVis;

          // Soft pearlescent K-corona inner glow
          const kg = c.createRadialGradient(0, 0, sunR * 0.9, 0, 0, sunR * 2.65);
          kg.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
          kg.addColorStop(0.24, 'rgba(226, 238, 255, 0.62)');
          kg.addColorStop(0.55, 'rgba(186, 214, 248, 0.22)');
          kg.addColorStop(1, 'rgba(148, 163, 184, 0)');
          c.fillStyle = kg;
          c.beginPath();
          c.arc(0, 0, sunR * 2.65, 0, Math.PI * 2);
          c.fill();

          // Sweeping equatorial helmet streamers (curved tapered pearly plasma plumes)
          c.save();
          c.rotate(-0.24);
          for (const side of [-1, 1] as const) {
            for (let layer = 0; layer < 3; layer++) {
              const reach = (24 + layer * 4.5) * (0.85 + 0.15 * coronaVis);
              const baseSpread = 7.8 - layer * 1.6;
              const yDrift = (layer - 1) * 3.8 * side;
              const sg = c.createLinearGradient(0, 0, side * reach, yDrift);
              sg.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
              sg.addColorStop(0.42, 'rgba(219, 234, 254, 0.3)');
              sg.addColorStop(1, 'rgba(219, 234, 254, 0)');
              c.fillStyle = sg;
              c.beginPath();
              c.moveTo(0, -baseSpread);
              c.quadraticCurveTo(side * reach * 0.55, -baseSpread * 0.55 + yDrift * 0.6, side * reach, yDrift);
              c.quadraticCurveTo(side * reach * 0.55, baseSpread * 0.55 + yDrift * 0.6, 0, baseSpread);
              c.closePath();
              c.fill();
            }
          }

          // Delicate polar magnetic plumes curving gently from north & south poles
          c.strokeStyle = 'rgba(226, 240, 255, 0.42)';
          c.lineWidth = 0.7;
          c.lineCap = 'round';
          for (const pole of [-1, 1] as const) {
            for (let pIdx = -3; pIdx <= 3; pIdx++) {
              const a0 = pole * Math.PI * 0.5 + pIdx * 0.17;
              const bend = pIdx * 2.6;
              const len = 16.5 - Math.abs(pIdx) * 1.1;
              c.beginPath();
              c.moveTo(Math.cos(a0) * (sunR * 0.95), Math.sin(a0) * (sunR * 0.95));
              c.quadraticCurveTo(
                Math.cos(a0) * (sunR + 3.5) + bend * 0.45,
                Math.sin(a0) * (sunR + 3.5),
                Math.cos(a0) * len + bend,
                Math.sin(a0) * len,
              );
              c.stroke();
            }
          }
          c.restore();

          // Razor-thin rose-crimson chromosphere rim & two tiny solar prominence loops
          c.strokeStyle = 'rgba(244, 63, 94, 0.82)';
          c.lineWidth = 0.9;
          c.beginPath();
          c.arc(0, 0, sunR + 0.35, 0, Math.PI * 2);
          c.stroke();
          for (const [pa, pr] of [[-0.65, 2.1], [2.45, 1.8]] as const) {
            c.fillStyle = '#fb7185';
            c.beginPath();
            c.arc(Math.cos(pa) * (sunR + 0.5), Math.sin(pa) * (sunR + 0.5), pr * 0.65, 0, Math.PI * 2);
            c.fill();
          }
          c.restore();
        }

        // 3. Blinding solar photosphere (partially visible before & after totality)
        const sunGlow = c.createRadialGradient(x, y, sunR * 0.6, x, y, sunR * 1.65);
        sunGlow.addColorStop(0, '#ffffff');
        sunGlow.addColorStop(0.58, '#fef3c7');
        sunGlow.addColorStop(0.82, 'rgba(251, 191, 36, 0.35)');
        sunGlow.addColorStop(1, 'rgba(251, 191, 36, 0)');
        c.fillStyle = sunGlow;
        c.beginPath();
        c.arc(x, y, sunR * 1.65, 0, Math.PI * 2);
        c.fill();

        c.fillStyle = '#fffef2';
        c.beginPath();
        c.arc(x, y, sunR, 0, Math.PI * 2);
        c.fill();

        // 4. Pitch-black Lunar silhouette gliding smoothly across the Sun
        const mx = x + moonDx;
        const moonG = c.createRadialGradient(mx - 2.5, y - 2.5, 1, mx, y, moonR);
        moonG.addColorStop(0, '#0b1020');
        moonG.addColorStop(0.75, '#030612');
        moonG.addColorStop(1, '#000000');
        c.fillStyle = moonG;
        c.beginPath();
        c.arc(mx, y, moonR, 0, Math.PI * 2);
        c.fill();

        // Crisp luminous inner silver rim hugging the Moon during totality
        if (coronaVis > 0.1) {
          c.save();
          c.globalAlpha = env * coronaVis * 0.95;
          c.strokeStyle = '#ffffff';
          c.lineWidth = 0.85;
          c.beginPath();
          c.arc(x, y, sunR + 0.2, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        }

        // 5. Iconic Diamond Ring & Baily's Beads flashing at 2nd contact (t ~ 0.41, right limb)
        //    and 3rd contact (t ~ 0.59, left limb)!
        const drawDiamondRing = (cx: number, cy: number, intensity: number) => {
          if (intensity <= 0.04) return;
          c.save();
          c.globalAlpha = env * intensity;
          const dg = c.createRadialGradient(cx, cy, 0.4, cx, cy, Math.max(1, 13 * intensity));
          dg.addColorStop(0, '#ffffff');
          dg.addColorStop(0.28, 'rgba(255, 255, 255, 0.92)');
          dg.addColorStop(0.62, 'rgba(186, 230, 253, 0.42)');
          dg.addColorStop(1, 'rgba(186, 230, 253, 0)');
          c.fillStyle = dg;
          c.beginPath();
          c.arc(cx, cy, Math.max(1, 13 * intensity), 0, Math.PI * 2);
          c.fill();

          // Razor-fine optical lens diffraction cross needles
          c.strokeStyle = 'rgba(255, 255, 255, 0.95)';
          c.lineCap = 'round';
          for (const [ang, len, lw] of [
            [0, 11.5, 0.85],
            [Math.PI / 2, 11.5, 0.85],
            [Math.PI / 4, 6.2, 0.55],
            [-Math.PI / 4, 6.2, 0.55],
          ] as const) {
            c.lineWidth = lw;
            c.beginPath();
            c.moveTo(cx - Math.cos(ang) * len * intensity, cy - Math.sin(ang) * len * intensity);
            c.lineTo(cx + Math.cos(ang) * len * intensity, cy + Math.sin(ang) * len * intensity);
            c.stroke();
          }
          // Tiny sparkling Baily's bead beside the main diamond
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(cx, cy - 3.2, Math.max(0.3, 1.25 * intensity), 0, Math.PI * 2);
          c.fill();
          c.restore();
        };

        const secondContact = Math.exp(-Math.pow((t - 0.41) / 0.058, 2));
        const thirdContact = Math.exp(-Math.pow((t - 0.59) / 0.058, 2));
        drawDiamondRing(x + sunR * 0.92, y - sunR * 0.32, secondContact);
        drawDiamondRing(x - sunR * 0.92, y + sunR * 0.28, thirdContact);

        c.restore();
      },
    });
    return;
  }

  if (id === 'constellation') {
    // Recognizable glowing Dipper/celestial star-map emerging around the checkbox
    const offsets: [number, number][] = [
      [-18, -14],
      [-4, -22],
      [14, -18],
      [26, -6],
      [44, -12],
      [54, 4],
      [34, 10],
    ];
    const pts: [number, number][] = offsets.map(([ox, oy]) => [x + ox, y + oy]);
    const edges: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]];
    fx.shine('ice', 0.44, pts[3]![0], pts[3]![1], 5.2, 0.45);
    addP({
      life: 1.08,
      draw(c, _p, t) {
        const reveal = Math.min(1, t / 0.48);
        const alpha = smoothStep(1 - t, 0.28) * 0.98;
        c.globalAlpha = smoothStep(t, 0.19) * alpha;

        // Soft midnight-indigo starfield nebula aura
        const ng = c.createRadialGradient(x + 20, y - 6, 4, x + 20, y - 6, 48);
        ng.addColorStop(0, light ? 'rgba(30, 58, 138, 0.22)' : 'rgba(99, 102, 241, 0.34)');
        ng.addColorStop(1, 'rgba(30, 58, 138, 0)');
        c.fillStyle = ng;
        c.beginPath();
        c.ellipse(x + 20, y - 6, 48, 24, 0, 0, Math.PI * 2);
        c.fill();

        // Luminous constellation guide lines drawing smoothly edge by edge
        const prog = reveal * edges.length;
        c.strokeStyle = light ? 'rgba(37, 99, 235, 0.65)' : 'rgba(186, 230, 253, 0.72)';
        c.lineWidth = 1.15;
        c.setLineDash([2.5, 2]);
        for (let e = 0; e < edges.length; e++) {
          const f = Math.max(0, Math.min(1, prog - e));
          if (f <= 0) break;
          const [a, b] = edges[e]!;
          const p0 = pts[a]!;
          const p1 = pts[b]!;
          c.beginPath();
          c.moveTo(p0[0], p0[1]);
          c.lineTo(p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f);
          c.stroke();
        }
        c.setLineDash([]);

        // Twinkling multi-size celestial stars with glowing halos
        for (let i = 0; i < pts.length; i++) {
          const appear = smoothStep(prog - i + 0.52, 0.93);
          if (appear <= 0) continue;
          const [px, py] = pts[i]!;
          const tw = 0.8 + Math.sin(t * 16 + i * 1.8) * 0.25;
          const sr = (i === 3 || i === 5 ? 5.6 : 4.2) * appear * tw;
          const sg = c.createRadialGradient(px, py, 0.5, px, py, sr * 1.8);
          sg.addColorStop(0, light ? 'rgba(59, 130, 246, 0.5)' : 'rgba(254, 240, 138, 0.65)');
          sg.addColorStop(1, 'rgba(59, 130, 246, 0)');
          c.fillStyle = sg;
          c.beginPath();
          c.arc(px, py, sr * 1.8, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = light ? '#1d4ed8' : '#fef08a';
          drawStar4(c, px, py, sr, sr * 0.28);
          c.fill();
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(px, py, 1.2 * appear, 0, Math.PI * 2);
          c.fill();
        }
      },
    });
    return;
  }

  if (id === 'rocket') {
    const height = fitRise(ctx, 98, 25);
    fx.ripple('copper', 0.1, 0.36, x, y + 8, 25, 4);
    shakeElement(opts.rowEl);
    // Volumetric launchpad smoke clouds billowing outward left & right from the pad
    for (let i = 0; i < 12; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      addP({
        life: rnd(0.62, 0.92),
        delay: i * 0.032,
        x: x + rnd(-4, 4),
        y: y + 4,
        vx: side * rnd(18, 48),
        vy: rnd(-8, 12),
        r0: rnd(4.5, 8.2),
        update(p, dt) {
          p.vx! *= Math.pow(0.2, dt);
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          const rad = p.r0! * (0.55 + t * 1.15);
          c.globalAlpha = smoothStep(t, 0.09) * ((1 - t) * (0.62 - 0.2 * smoothStep(t, 0.38)));
          const sg = c.createRadialGradient(p.x!, p.y!, 0.5, p.x!, p.y!, rad);
          sg.addColorStop(0, t < 0.28 ? '#fef08a' : '#e2e8f0');
          sg.addColorStop(0.5, t < 0.28 ? '#fb923c' : '#cbd5e1');
          sg.addColorStop(1, 'rgba(148, 163, 184, 0)');
          c.fillStyle = sg;
          c.beginPath();
          c.arc(p.x!, p.y!, rad, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    // Detailed classic spacecraft lifting off with ignition vibration + soaring gravity turn
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const rumble = t < 0.16 ? Math.sin(t * 89) * (1 - t / 0.16) * 1.3 : 0;
        const lift = t < 0.14 ? (t / 0.14) * 3 : 3 + Math.pow((t - 0.14) / 0.86, 2.05) * height;
        // Bank into the row sooner when there is little room overhead.
        const bank = (98 - height) / 98;
        const rx = x + rumble + Math.pow(Math.max(0, t - 0.25), 2) * (26 + 62 * bank);
        const ry = y - 6 - lift;
        const tilt = Math.max(0, t - 0.25) * (0.32 + 1.55 * bank);
        c.globalAlpha = smoothStep(t, 0.09) * smoothStep(1 - t, 0.18);
        c.translate(rx, ry);
        c.rotate(tilt);

        // Multi-layered roaring exhaust plume with flickering Mach diamond core
        const flameLen = 14 + Math.min(1, t * 3) * 12 + Math.sin(t * 85) * 4;
        const fg = c.createLinearGradient(0, 7, 0, 7 + flameLen);
        fg.addColorStop(0, '#ffffff');
        fg.addColorStop(0.28, '#fef08a');
        fg.addColorStop(0.65, '#f97316');
        fg.addColorStop(1, 'rgba(220, 38, 38, 0)');
        c.fillStyle = fg;
        c.beginPath();
        c.moveTo(-4.2, 7.5);
        c.quadraticCurveTo(0, 7.5 + flameLen * 1.25, 4.2, 7.5);
        c.closePath();
        c.fill();
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.moveTo(-2, 7.5);
        c.lineTo(0, 7.5 + flameLen * 0.52);
        c.lineTo(2, 7.5);
        c.closePath();
        c.fill();

        // Swept crimson side fins + center fin
        c.fillStyle = '#dc2626';
        c.strokeStyle = '#7f1d1d';
        c.lineWidth = 0.8;
        for (const sgn of [-1, 1] as const) {
          c.beginPath();
          c.moveTo(sgn * 4.8, 1);
          c.quadraticCurveTo(sgn * 9.5, 4.5, sgn * 8.6, 9.2);
          c.lineTo(sgn * 4.5, 6.8);
          c.closePath();
          c.fill();
          c.stroke();
        }

        // Engine nozzle bell
        c.fillStyle = '#475569';
        c.beginPath();
        c.moveTo(-3.2, 6.8);
        c.lineTo(-4.2, 8.6);
        c.lineTo(4.2, 8.6);
        c.lineTo(3.2, 6.8);
        c.closePath();
        c.fill();

        // Shaded metallic fuselage
        const bg = c.createLinearGradient(-5.5, 0, 5.5, 0);
        bg.addColorStop(0, '#cbd5e1');
        bg.addColorStop(0.38, '#ffffff');
        bg.addColorStop(1, '#94a3b8');
        c.fillStyle = bg;
        c.strokeStyle = '#334155';
        c.lineWidth = 0.95;
        c.beginPath();
        c.moveTo(0, -14.5);
        c.quadraticCurveTo(6.2, -5.5, 5.2, 6.8);
        c.lineTo(-5.2, 6.8);
        c.quadraticCurveTo(-6.2, -5.5, 0, -14.5);
        c.closePath();
        c.fill();
        c.stroke();

        // Red nose cone cap clipped to fuselage
        c.save();
        c.clip();
        c.fillStyle = '#dc2626';
        c.fillRect(-7, -15, 14, 6.5);
        c.fillStyle = '#dc2626';
        c.fillRect(-7, 4.4, 14, 2.4);
        c.restore();

        // Glowing cyan glass porthole with metallic bezel
        c.fillStyle = '#64748b';
        c.beginPath();
        c.arc(0, -2.2, 3.1, 0, Math.PI * 2);
        c.fill();
        const wg = c.createRadialGradient(-0.8, -3, 0.3, 0, -2.2, 2.4);
        wg.addColorStop(0, '#e0f2fe');
        wg.addColorStop(0.6, '#38bdf8');
        wg.addColorStop(1, '#0284c7');
        c.fillStyle = wg;
        c.beginPath();
        c.arc(0, -2.2, 2.2, 0, Math.PI * 2);
        c.fill();
      },
    });
    return;
  }

  if (id === 'radar') {
    fx.arc('mint', 0.22, 0.47, x, y, 27, 27, 0.06, 3.45);
    addP({
      life: 1.02,
      draw(c, _p, t) {
        const pop = t < 0.16 ? t / 0.16 : 1;
        const alpha = smoothStep(1 - t, 0.24) * 0.96;
        const r = Math.max(1.5, 24 * pop);
        const ang = t * Math.PI * 2.4 - Math.PI / 2;
        c.globalAlpha = alpha;
        c.save();
        c.translate(x, y);

        // Dark phosphor CRT sonar dish with emerald bezel
        const bg = c.createRadialGradient(0, 0, Math.min(2, r * 0.25), 0, 0, r);
        bg.addColorStop(0, 'rgba(6, 78, 59, 0.82)');
        bg.addColorStop(1, 'rgba(2, 44, 34, 0.88)');
        c.fillStyle = bg;
        c.strokeStyle = '#34d399';
        c.lineWidth = 1.4;
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.fill();
        c.stroke();

        // Concentric distance rings & crosshairs
        c.strokeStyle = 'rgba(52, 211, 153, 0.35)';
        c.lineWidth = 0.75;
        for (const frac of [0.35, 0.68]) {
          c.beginPath();
          c.arc(0, 0, r * frac, 0, Math.PI * 2);
          c.stroke();
        }
        c.beginPath();
        c.moveTo(-r, 0);
        c.lineTo(r, 0);
        c.moveTo(0, -r);
        c.lineTo(0, r);
        c.stroke();

        // Layered glowing phosphor sweep wedge + bright leading scan ray
        const sweepR = Math.max(0.5, r - 0.8);
        for (let s = 0; s < 6; s++) {
          const a0 = ang - ((s + 1) / 6) * 0.95;
          const a1 = ang - (s / 6) * 0.95;
          c.fillStyle = `rgba(74, 222, 128, ${(1 - s / 6) * 0.36})`;
          c.beginPath();
          c.moveTo(0, 0);
          c.arc(0, 0, sweepR, a0, a1);
          c.closePath();
          c.fill();
        }
        c.strokeStyle = '#bbf7d0';
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(Math.cos(ang) * sweepR, Math.sin(ang) * sweepR);
        c.stroke();

        // Target sonar blips that flare bright right after the sweep beam passes them!
        [[0.3, 14], [1.9, 17], [4.0, 11]].forEach(([ba, br]) => {
          const diff = (((ang - ba!) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          const ping = 0.18 + 0.82 * Math.exp(-diff * 1.35);
          const bx = Math.cos(ba!) * br! * pop;
          const by = Math.sin(ba!) * br! * pop;
          c.fillStyle = `rgba(134, 239, 172, ${ping})`;
          c.beginPath();
          c.arc(bx, by, 1.8 + ping * 1.1, 0, Math.PI * 2);
          c.fill();
          if (ping > 0.72) {
            c.strokeStyle = `rgba(187, 247, 208, ${ping})`;
            c.lineWidth = 0.9;
            c.beginPath();
            c.arc(bx, by, 3 + (1 - ping) * 14, 0, Math.PI * 2);
            c.stroke();
          }
        });
        c.restore();
      },
    });
    return;
  }

  if (id === 'heartbeat') {
    const span = Math.max(26, Math.min(rowWidth - 8, 260));
    const ecg = (f: number) => {
      if (f > 0.18 && f < 0.22) return -Math.sin(((f - 0.18) / 0.04) * Math.PI) * 3.5; // P wave
      if (f >= 0.24 && f < 0.29) return -Math.sin(((f - 0.24) / 0.05) * Math.PI) * 16; // R peak
      if (f >= 0.29 && f < 0.33) return Math.sin(((f - 0.29) / 0.04) * Math.PI) * 7.5; // S dip
      if (f > 0.36 && f < 0.43) return -Math.sin(((f - 0.36) / 0.07) * Math.PI) * 4.5; // T wave
      if (f > 0.62 && f < 0.67) return -Math.sin(((f - 0.62) / 0.05) * Math.PI) * 14;
      if (f >= 0.67 && f < 0.71) return Math.sin(((f - 0.67) / 0.04) * Math.PI) * 6;
      return 0;
    };
    addP({
      life: 0.94,
      draw(c, _p, t) {
        const head = Math.min(1, t / 0.62);
        const tail = Math.max(0, (t - 0.28) / 0.72);
        const alpha = smoothStep(1 - t, 0.26) * 0.98;
        c.globalAlpha = smoothStep(t, 0.09) * alpha;

        // Luminous crimson monitor glow + razor-sharp white-cored ECG pulse line
        let hx = x + 10;
        let hy = y;
        for (const [col, lw] of [['rgba(239, 68, 68, 0.35)', 5.6], ['#ef4444', 2.4], ['#fecaca', 0.9]] as const) {
          c.strokeStyle = col;
          c.lineWidth = lw;
          c.lineCap = 'round';
          c.lineJoin = 'round';
          c.beginPath();
          let started = false;
          for (let i = 0; i <= 72; i++) {
            const f = i / 72;
            if (f < tail || f > head) continue;
            const px = x + 10 + span * f;
            const py = y + ecg(f);
            hx = px;
            hy = py;
            if (!started) {
              c.moveTo(px, py);
              started = true;
            } else c.lineTo(px, py);
          }
          c.stroke();
        }
        // Bright glowing monitor blip at leading edge
        if (head < 0.98) {
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(hx, hy, 2.4, 0, Math.PI * 2);
          c.fill();
        }
        // Subtle pulsing heart beat right above the checkbox
        const beat = 1 + 0.32 * Math.exp(-(((head - 0.265) / 0.07) ** 2))
          + 0.24 * Math.exp(-(((head - 0.645) / 0.07) ** 2));
        c.save();
        c.translate(x, y - 13);
        c.scale(beat, beat);
        c.fillStyle = '#ef4444';
        drawHeart(c, 0, -2.5, 4.8);
        c.fill();
        c.restore();
      },
    });
    return;
  }

  if (id === 'foam') {
    const drift = fitRise(ctx, 54, 14) / 54;
    const tints = ['#7dd3fc', '#f9a8d4', '#c4b5fd', '#a7f3d0'] as const;
    for (let i = 0; i < 18; i++) {
      const a = rnd(0, Math.PI * 2);
      const d = rnd(6, 32);
      const dx = Math.cos(a) * d * (Math.cos(a) < 0 ? Math.min(1, ctx.spaceBefore / 50) : 1);
      const r0 = rnd(4.5, 10.2);
      const tint = tints[i % tints.length]!;
      const ph = rnd(0, 6.28);
      addP({
        life: rnd(0.75, 1.12),
        delay: rnd(0, 0.14),
        draw(c, _p, t) {
          const e = 1 - Math.pow(1 - Math.min(1, t * 2.1), 2.2);
          const bx = x + dx * e + Math.sin(ph + t * 7) * 4;
          const by = y + (Math.sin(a) * d * e - t * 22) * drift;
          const r = r0 * (0.4 + 0.65 * e) * (1 + 0.23 * smoothStep(t - 0.68, 0.18));
          const alpha = 0.92 * smoothStep(t, 0.14) * (1 - smoothStep(t - 0.78, 0.22));
          c.globalAlpha = alpha;
          // Iridescent soap bubble film gradient
          const bg = c.createRadialGradient(bx - r * 0.3, by - r * 0.3, r * 0.1, bx, by, r);
          bg.addColorStop(0, 'rgba(255, 255, 255, 0.75)');
          bg.addColorStop(0.55, 'rgba(224, 242, 254, 0.16)');
          bg.addColorStop(0.85, tint + '55');
          bg.addColorStop(1, 'rgba(255, 255, 255, 0.68)');
          c.fillStyle = bg;
          c.strokeStyle = light ? '#0284c7' : '#e0f2fe';
          c.lineWidth = 1.05;
          c.beginPath();
          c.arc(bx, by, r, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          // Crisp curved window highlight + secondary bottom pink sheen
          c.fillStyle = 'rgba(255, 255, 255, 0.88)';
          c.beginPath();
          c.ellipse(bx - r * 0.34, by - r * 0.34, r * 0.24, r * 0.13, -0.7, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }
}
