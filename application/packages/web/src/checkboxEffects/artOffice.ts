import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  trace,
  rnd,
  pick,
  drawStar4,
  shakeElement,
  type EffectContext,
} from './engine';
import { accents, fitRise, smoothStep } from './motion';

export function playArtOfficeEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const fx = accents(ctx);
  const { x, y, opts, rowWidth, textStart, light, accent } = ctx;
  const paper = x + textStart;
  const line = Math.max(10, Math.min(rowWidth - textStart, 280));

  if (id === 'highlight') {
    fx.sweep('gold', 0.22, 0.48, [paper, y + 6], [paper + line * 0.6, y + 8], [paper + line, y + 5]);
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const sw = Math.min(1, t / 0.44);
        const ease = 1 - Math.pow(1 - sw, 2.2);
        const w = line * ease;
        const alpha = smoothStep(1 - t, 0.34);
        c.globalAlpha = smoothStep(t, 0.06) * alpha;

        // Slanted chisel-tip highlighter ink swath with realistic wet ink edge
        if (w > 2) {
          c.fillStyle = light ? 'rgba(250, 204, 21, 0.48)' : 'rgba(250, 204, 21, 0.34)';
          c.beginPath();
          c.moveTo(paper + 2, y - 7.5);
          c.lineTo(paper + 2 + w, y - 7.5);
          c.lineTo(paper - 2 + w, y + 7.5);
          c.lineTo(paper - 2, y + 7.5);
          c.closePath();
          c.fill();
          // Subtle brighter top wet-ink sheen
          c.fillStyle = light ? 'rgba(254, 240, 138, 0.45)' : 'rgba(254, 240, 138, 0.25)';
          c.fillRect(paper + 1, y - 6.8, Math.max(0, w - 2), 2.4);
        }

        // Angled neon-yellow highlighter pen gliding along the leading edge
        if (t < 0.62) {
          const penAlpha = t < 0.44 ? 1 : (0.62 - t) / 0.18;
          const lift = t < 0.44 ? 0 : ((t - 0.44) / 0.18) * 10;
          c.save();
          c.globalAlpha = smoothStep(t, 0.06) * penAlpha;
          c.translate(paper + w, y - lift);
          c.rotate(-0.62);
          // Felt chisel nib
          c.fillStyle = '#facc15';
          c.beginPath();
          c.moveTo(-2, 1);
          c.lineTo(4, -5);
          c.lineTo(7, -2);
          c.lineTo(1, 3);
          c.closePath();
          c.fill();
          // Black collar + chunky neon highlighter barrel
          c.fillStyle = '#1e293b';
          c.fillRect(5, -6, 4, 8);
          const bg = c.createLinearGradient(9, -7, 9, 3);
          bg.addColorStop(0, '#fef08a');
          bg.addColorStop(0.55, '#facc15');
          bg.addColorStop(1, '#ca8a04');
          c.fillStyle = bg;
          c.strokeStyle = '#854d0e';
          c.lineWidth = 0.85;
          c.beginPath();
          c.roundRect(9, -7, 22, 10, 2);
          c.fill();
          c.stroke();
          c.restore();
        }
      },
    });
    return;
  }

  if (id === 'scribble') {
    const pts: [number, number][] = [];
    const zigs = Math.max(3, Math.round(line / 10));
    for (let i = 0; i <= zigs; i++) {
      pts.push([paper + (i / zigs) * line, y + (i % 2 ? 5.2 : -5.2) + rnd(-1.4, 1.4)]);
    }
    const [tipX, tipY] = pts[pts.length - 1]!;
    fx.fan('graphite', 0.43, tipX, tipY, -0.68, 0.86, 12);
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const prog = Math.min(1, t / 0.48);
        const exact = prog * (pts.length - 1);
        const idx = Math.floor(exact);
        const frac = exact - idx;
        const alpha = smoothStep(1 - t, 0.36) * 0.94;
        c.globalAlpha = smoothStep(t, 0.065) * alpha;

        // Textured double graphite pencil scribble stroke
        const tipX = idx < pts.length - 1 ? pts[idx]![0] + (pts[idx + 1]![0] - pts[idx]![0]) * frac : pts[pts.length - 1]![0];
        const tipY = idx < pts.length - 1 ? pts[idx]![1] + (pts[idx + 1]![1] - pts[idx]![1]) * frac : pts[pts.length - 1]![1];

        c.strokeStyle = light ? '#334155' : '#e2e8f0';
        c.lineWidth = 2.1;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(pts[0]![0], pts[0]![1]);
        for (let i = 1; i <= idx; i++) c.lineTo(pts[i]![0], pts[i]![1]);
        c.lineTo(tipX, tipY);
        c.stroke();

        // Crisp yellow #2 wood pencil sketching right at the active stroke tip!
        if (t < 0.62) {
          const lift = t < 0.48 ? 0 : ((t - 0.48) / 0.14) * 12;
          c.save();
          c.globalAlpha = smoothStep(t, 0.065) * (t < 0.48 ? 1 : (0.62 - t) / 0.14);
          c.translate(tipX, tipY - lift);
          c.rotate(-0.78);
          // Graphite lead tip + shaved cedar wood cone
          c.fillStyle = '#fde68a';
          c.strokeStyle = '#92400e';
          c.lineWidth = 0.7;
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(7, -2.8);
          c.lineTo(7, 2.8);
          c.closePath();
          c.fill();
          c.stroke();
          c.fillStyle = '#1e293b';
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(2.5, -1);
          c.lineTo(2.5, 1);
          c.closePath();
          c.fill();
          // Yellow hexagonal barrel + silver ferrule + pink eraser
          c.fillStyle = '#facc15';
          c.fillRect(7, -2.8, 17, 5.6);
          c.strokeRect(7, -2.8, 17, 5.6);
          c.fillStyle = '#cbd5e1';
          c.fillRect(24, -2.8, 3.2, 5.6);
          c.fillStyle = '#f472b6';
          c.beginPath();
          c.roundRect(27.2, -2.8, 4.2, 5.6, [0, 1.8, 1.8, 0]);
          c.fill();
          c.restore();
        }
      },
    });
    return;
  }

  if (id === 'stamp') {
    const contact = 0.14;
    shakeElement(opts.rowEl, contact);
    const cx = x + Math.min(38, ctx.maxSpan - 4);
    const tilt = -0.14;
    fx.fan('rose', contact, cx - 22, y + 1, Math.PI, 1.52, 12);
    fx.fan('rose', contact, cx + 22, y - 5, 0, 1.52, 12);
    addP({
      life: 1.02,
      draw(c, p, t) {
        const fall = Math.min(1, p.age / contact);
        const slam = 1.4 - 0.4 * fall * fall;
        const alpha = smoothStep(1 - t, 0.28) * 0.94;
        const ink = light ? '#c92a2a' : '#ff6b6b';
        c.globalAlpha = alpha * smoothStep(fall, 0.72);
        c.save();
        c.translate(cx, y - 2 - 8 * (1 - fall * fall));
        c.rotate(tilt);
        c.scale(slam, slam);

        // Classic double-bordered rubber stamp frame
        c.fillStyle = light ? 'rgba(201, 42, 42, 0.08)' : 'rgba(255, 107, 107, 0.12)';
        c.strokeStyle = ink;
        c.lineWidth = 2.0;
        c.beginPath();
        c.roundRect(-24, -10.5, 48, 21, 3);
        c.fill();
        c.stroke();
        c.lineWidth = 0.85;
        c.beginPath();
        c.roundRect(-21, -7.8, 42, 15.6, 1.8);
        c.stroke();

        // Crisp stamped "DONE" block lettering
        c.fillStyle = ink;
        c.font = '900 10.5px "Arial Black", Impact, system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('DONE', 0, 0.6);
        c.restore();
      },
    });
    // Crisp micro ink splatter droplets flying off impact
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + rnd(-0.2, 0.2);
      // Start at the rotated border to leave the lettering clear.
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const edge = 1 / Math.max(Math.abs(dx) / 24, Math.abs(dy) / 10.5);
      const travel = rnd(3, 10);
      const r = rnd(0.9, 2.2);
      addP({
        life: 0.58,
        delay: contact,
        col: light ? '#c92a2a' : '#ff6b6b',
        update(p, _dt, t) {
          const s = 1 - Math.pow(1 - Math.min(1, t * 4.5), 3);
          const distance = edge + travel * s;
          p.x = cx + Math.cos(a + tilt) * distance;
          p.y = y - 2 + Math.sin(a + tilt) * distance;
        },
        draw(c, p, t) {
          c.globalAlpha = 0.88 * smoothStep(t, 0.09) * (1 - smoothStep(t - 0.48, 0.52));
          c.fillStyle = p.col!;
          c.beginPath();
          c.arc(p.x!, p.y!, r, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'wax') {
    fx.arc('gold', 0.19, 0.47, x, y, 12, 12, 2.7, 2.85);
    fx.shine('gold', 0.45, x + 9, y - 8, 5);
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const press = t < 0.16 ? 0.35 + 0.78 * (t / 0.16) : t < 0.26 ? 1.13 - 0.13 * ((t - 0.16) / 0.1) : 1;
        const r = 15 * press;
        c.globalAlpha = smoothStep(t, 0.09) * smoothStep(1 - t, 0.3) * 0.96;
        c.translate(x, y);

        // Organic melted royal-crimson wax rim with 3D specular shading
        const wg = c.createRadialGradient(-4, -4, 1, 0, 0, r * 1.15);
        wg.addColorStop(0, '#fa5252');
        wg.addColorStop(0.55, '#c92a2a');
        wg.addColorStop(1, '#7f1d1d');
        c.fillStyle = wg;
        c.strokeStyle = '#5c0b1e';
        c.lineWidth = 0.85;
        c.beginPath();
        for (let i = 0; i <= 32; i++) {
          const a = (i / 32) * Math.PI * 2;
          const w = 1 + Math.sin(a * 5 + 0.4) * 0.08 + Math.cos(a * 9) * 0.04;
          if (i === 0) c.moveTo(Math.cos(a) * r * w, Math.sin(a) * r * w);
          else c.lineTo(Math.cos(a) * r * w, Math.sin(a) * r * w);
        }
        c.closePath();
        c.fill();
        c.stroke();

        // Recessed inner wax dish + embossed antique gold ring & checkmark crest
        c.fillStyle = '#9b1c1c';
        c.beginPath();
        c.arc(0, 0, r * 0.68, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#ffd43b';
        c.lineWidth = 1.25;
        c.beginPath();
        c.arc(0, 0, r * 0.68, 0, Math.PI * 2);
        c.stroke();
        // Keep the embossed check upright as the rest of the scene mirrors.
        c.save();
        if (ctx.rtl) c.scale(-1, 1);
        const reveal = Math.min(1, Math.max(0, (t - 0.13) / 0.25));
        c.setLineDash([r * 1.1]);
        c.lineDashOffset = (1 - reveal) * r * 1.1;
        c.strokeStyle = '#ffe066';
        c.lineWidth = 1.9;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(-r * 0.28, 0.4);
        c.lineTo(-r * 0.06, r * 0.26);
        c.lineTo(r * 0.32, -r * 0.24);
        c.stroke();
        c.restore();
        // Glossy top wax shine
        c.strokeStyle = 'rgba(255, 255, 255, 0.38)';
        c.lineWidth = 1.3;
        c.beginPath();
        c.arc(0, 0, r * 0.86, -2.3, -1.2);
        c.stroke();
      },
    });
    return;
  }

  if (id === 'tape') {
    fx.sweep('rose', 0.29, 0.31, [paper + line - 6, y + 9], [paper + line + 3, y], [paper + line, y - 10], 2);
    const tone = pick([
      { bg: light ? 'rgba(139, 92, 246, 0.36)' : 'rgba(196, 181, 253, 0.36)', stripe: 'rgba(255,255,255,0.48)', dot: '#7c3aed' },
      { bg: light ? 'rgba(236, 72, 153, 0.32)' : 'rgba(249, 168, 212, 0.34)', stripe: 'rgba(255,255,255,0.48)', dot: '#db2777' },
      { bg: light ? 'rgba(20, 184, 166, 0.32)' : 'rgba(94, 234, 212, 0.34)', stripe: 'rgba(255,255,255,0.48)', dot: '#0d9488' },
    ] as const);
    addP({
      life: 0.95,
      draw(c, _p, t) {
        const sw = Math.min(1, t / 0.36);
        const w = line * (1 - Math.pow(1 - sw, 2.2));
        const alpha = smoothStep(1 - t, 0.34);
        c.globalAlpha = alpha;
        c.save();
        c.translate(paper - 2, y);
        c.rotate(-0.025);
        // Zig-zag torn-edge Japanese washi tape silhouette
        c.beginPath();
        c.moveTo(0, -7.5);
        c.lineTo(w, -7.5);
        // Torn right edge teeth
        for (let ty = -5; ty <= 5; ty += 3.5) {
          c.lineTo(w + (Math.round(ty) % 2 === 0 ? 2.4 : -0.8), ty);
        }
        c.lineTo(w, 7.5);
        c.lineTo(0, 7.5);
        // Torn left edge teeth
        for (let ty = 5; ty >= -5; ty -= 3.5) {
          c.lineTo(Math.round(ty) % 2 === 0 ? -2.2 : 0.8, ty);
        }
        c.closePath();
        c.fillStyle = tone.bg;
        c.fill();

        // Diagonal pattern stripes + cute polka dots clipped cleanly inside tape
        c.save();
        c.clip();
        c.strokeStyle = tone.stripe;
        c.lineWidth = 2.2;
        c.beginPath();
        for (let sx = -4; sx < w + 8; sx += 11) {
          c.moveTo(sx, -8);
          c.lineTo(sx - 6, 8);
        }
        c.stroke();
        c.fillStyle = tone.dot;
        c.globalAlpha = alpha * 0.45;
        for (let sx = 6; sx < w - 4; sx += 11) {
          c.beginPath();
          c.arc(sx, 0, 1.35, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
        c.restore();
      },
    });
    return;
  }

  if (id === 'chalk') {
    fx.sweep('graphite', 0.3, 0.42, [paper + line, y + 4], [paper + line - 8, y + 7], [paper, y + 6], 1.1);
    // Soft dusty chalk swipe + little white chalk stick wiping across the row
    addP({
      life: 0.88,
      draw(c, _p, t) {
        const sw = Math.min(1, t / 0.42);
        const w = line * (1 - Math.pow(1 - sw, 2));
        const alpha = smoothStep(1 - t, 0.38) * 0.92;
        c.globalAlpha = smoothStep(t, 0.07) * alpha;
        // Powdery multi-pass chalk stroke
        for (let pass = 0; pass < 3; pass++) {
          c.strokeStyle = light ? 'rgba(71, 85, 105, 0.34)' : 'rgba(241, 245, 249, 0.4)';
          c.lineWidth = 3.6 - pass * 0.8;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(paper, y + (pass - 1) * 2.2);
          c.lineTo(paper + w, y + (pass - 1) * 2.2);
          c.stroke();
        }
        // Little angled white chalk stick gliding at leading tip
        if (t < 0.56) {
          c.save();
          c.globalAlpha = smoothStep(t, 0.07) * (t < 0.42 ? 0.96 : (0.56 - t) / 0.14);
          c.translate(paper + 2 + w, y - 2);
          c.rotate(-0.65);
          c.fillStyle = '#f8fafc';
          c.strokeStyle = '#94a3b8';
          c.lineWidth = 0.8;
          c.beginPath();
          c.roundRect(0, -2.8, 15, 5.6, 1.2);
          c.fill();
          c.stroke();
          c.restore();
        }
      },
    });
    // Volumetric soft chalk dust clouds + fine floating chalk motes
    for (let i = 0; i < 20; i++) {
      const f = i / 20;
      addP({
        life: rnd(0.65, 0.98),
        delay: (1 - Math.sqrt(1 - f)) * 0.42 * 0.88,
        x: paper + line * f,
        y: y + rnd(-5, 5),
        vx: rnd(-10, 20),
        vy: rnd(-20, 8),
        r0: rnd(5.5, 11),
        update(p, dt) {
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          const rad = p.r0! * (0.55 + t * 0.95);
          c.globalAlpha = (1 - t) * (light ? 0.42 : 0.38);
          const cg = c.createRadialGradient(p.x!, p.y!, 0.5, p.x!, p.y!, rad);
          cg.addColorStop(0, light ? '#cbd5e1' : '#ffffff');
          cg.addColorStop(1, light ? 'rgba(148, 163, 184, 0)' : 'rgba(241, 245, 249, 0)');
          c.fillStyle = cg;
          c.beginPath();
          c.arc(p.x!, p.y!, rad, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'splatter') {
    const pal = pick([
      { main: '#e64980', hi: '#ffdeeb', alt: '#ffd43b' },
      { main: '#228be6', hi: '#d0ebff', alt: '#40c057' },
      { main: '#7950f2', hi: '#e5dbff', alt: '#ff922b' },
    ] as const);
    // Organic central glossy wet-paint splat over the checkbox
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const pop = Math.min(1, t / 0.14);
        const alpha = smoothStep(1 - t, 0.35) * 0.92;
        c.globalAlpha = smoothStep(t, 0.09) * alpha;
        c.save();
        c.translate(x, y);
        c.scale(pop, pop);
        c.fillStyle = pal.main;
        c.beginPath();
        for (let i = 0; i <= 28; i++) {
          const a = (i / 28) * Math.PI * 2;
          const r = 10 + Math.sin(a * 5) * 2.8 + Math.cos(a * 8 + 1) * 1.8;
          if (i === 0) c.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        c.closePath();
        c.fill();
        // Wet glossy paint highlight
        c.fillStyle = 'rgba(255, 255, 255, 0.5)';
        c.beginPath();
        c.ellipse(-3.5, -3.5, 3.2, 1.7, -0.6, 0, Math.PI * 2);
        c.fill();
        c.restore();
      },
    });
    // 20 elongated teardrop paint droplets with glossy dots
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + rnd(-0.28, 0.28);
      const d = rnd(14, 48);
      const r = rnd(2.2, 5.4);
      const str = rnd(1.3, 2.2);
      // Include peak horizontal stretch and downward drift. Keep shorter drops full size.
      const fit = Math.min(1, ctx.maxRadius / (d + r * str * 1.18 + 6));
      const col = i % 4 === 0 ? pal.alt : pal.main;
      addP({
        life: rnd(0.75, 1.05),
        col,
        r: r * fit,
        update(p, _dt, t) {
          const s = 1 - Math.pow(1 - Math.min(1, t * 4.8), 3);
          p.x = x + Math.cos(a) * d * s * fit;
          p.y = y + (Math.sin(a) * d * s + t * t * 6) * fit;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(1 - t, 0.38) * 0.94;
          c.translate(p.x!, p.y!);
          c.scale(1 + 0.18 * Math.sin(t * Math.PI), smoothStep(t, 0.11));
          c.rotate(a);
          c.fillStyle = p.col!;
          c.beginPath();
          c.ellipse(0, 0, p.r! * str, p.r! * 0.72, 0, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = 'rgba(255, 255, 255, 0.45)';
          c.beginPath();
          c.arc(-p.r! * 0.35, -p.r! * 0.22, p.r! * 0.24, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'plane') {
    const lift = fitRise(ctx, 66, 13) / 66;
    const span = Math.max(36, Math.min(rowWidth - 6, 260));
    fx.sweep('indigo', 0.02, 0.47, [x - 9, y + 5], [x + span * 0.18, y + 1], [x + span * 0.4, y - 27 * lift]);
    addP({
      life: 1.06,
      trail: [],
      update(p, _dt, t) {
        const e = 1 - Math.pow(1 - t, 1.55);
        const nx = x + span * e;
        const ny = y - (52 * Math.pow(e, 1.1) + Math.sin(t * Math.PI * 2.2) * 14) * lift;
        if (p.x !== undefined) p.ang = Math.atan2(ny - p.y!, nx - p.x);
        p.x = nx;
        p.y = ny;
        trace(p, nx, ny, 28);
      },
      draw(c, p, t) {
        const alpha = smoothStep(1 - t, 0.24);
        // Crisp curved dashed flight trail fading behind the glider
        if (p.trail!.length > 2) {
          c.save();
          c.globalAlpha = smoothStep(t, 0.1) * (alpha * 0.55);
          c.strokeStyle = accent;
          c.lineWidth = 1.4;
          c.setLineDash([3.5, 4]);
          c.lineCap = 'round';
          c.beginPath();
          p.trail!.forEach((pt, i) => (i ? c.lineTo(pt[0], pt[1]) : c.moveTo(pt[0], pt[1])));
          c.stroke();
          c.setLineDash([]);
          c.restore();
        }
        // Detailed 3D-folded origami paper airplane with shaded underside & keel fold!
        c.globalAlpha = smoothStep(t, 0.1) * alpha;
        c.translate(p.x!, p.y!);
        c.rotate(p.ang ?? -0.35);
        // Far upper wing (bright crisp paper)
        c.fillStyle = '#ffffff';
        c.strokeStyle = light ? '#475569' : '#cbd5e1';
        c.lineWidth = 0.85;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(13, 0);
        c.lineTo(-10, -8.5);
        c.lineTo(-5.5, -1.2);
        c.closePath();
        c.fill();
        c.stroke();
        // Shaded inner center keel fold
        c.fillStyle = light ? '#cbd5e1' : '#94a3b8';
        c.beginPath();
        c.moveTo(13, 0);
        c.lineTo(-5.5, -1.2);
        c.lineTo(-7.2, 4.2);
        c.closePath();
        c.fill();
        c.stroke();
        // Near lower wing
        c.fillStyle = light ? '#f1f5f9' : '#e2e8f0';
        c.beginPath();
        c.moveTo(13, 0);
        c.lineTo(-5.5, -1.2);
        c.lineTo(-11, 7.2);
        c.closePath();
        c.fill();
        c.stroke();
      },
    });
    return;
  }

  if (id === 'crane') {
    const lift = fitRise(ctx, 52, 18);
    // Faceted 3D Japanese origami crane folded from coral-crimson & ivory washi paper soaring gracefully!
    addP({
      life: 1.15,
      trail: [],
      update(p, _dt, t) {
        const e = 1 - Math.pow(1 - t, 1.45);
        p.x = x + Math.min(ctx.maxSpan - 8, 108) * e;
        p.y = y - lift * e + Math.sin(t * 14) * 5.5;
        trace(p, p.x, p.y, 10);
      },
      draw(c, p, t) {
        const alpha = smoothStep(1 - t, 0.24) * 0.98;
        // Soft delicate gold paper-wind shimmer trail
        for (let k = 1; k < p.trail!.length; k++) {
          const f = k / p.trail!.length;
          c.globalAlpha = smoothStep(t, 0.12) * (f * alpha * 0.4);
          c.strokeStyle = '#f87171';
          c.lineWidth = f * 1.6;
          c.setLineDash([2, 3]);
          c.beginPath();
          c.moveTo(p.trail![k - 1]![0], p.trail![k - 1]![1]);
          c.lineTo(p.trail![k]![0], p.trail![k]![1]);
          c.stroke();
          c.setLineDash([]);
        }
        c.globalAlpha = smoothStep(t, 0.12) * alpha;
        c.translate(p.x!, p.y!);
        c.rotate(-0.26);
        const flap = Math.sin(t * (25 - 7 * t));
        const wy = flap * 8.5;
        const rim = '#991b1b';
        // Back wing (deeper coral shadow facet)
        c.fillStyle = light ? '#b91c1c' : '#fb585e';
        c.strokeStyle = rim;
        c.lineWidth = 0.85;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(-4, 0);
        c.lineTo(4, -1);
        c.lineTo(-2, -9.5 - wy * 0.55);
        c.closePath();
        c.fill();
        c.stroke();
        // Tail spike (angled crisp fold)
        c.fillStyle = '#ef4444';
        c.beginPath();
        c.moveTo(-3.5, 2.5);
        c.lineTo(-13.5, -7.5);
        c.lineTo(-6.5, 0);
        c.closePath();
        c.fill();
        c.stroke();
        // Neck & folded crane head/beak
        c.fillStyle = '#ef4444';
        c.beginPath();
        c.moveTo(4, 2);
        c.lineTo(11.5, -6.5);
        c.lineTo(15.2, -5.2);
        c.lineTo(11.8, -3.2);
        c.lineTo(7, 2.2);
        c.closePath();
        c.fill();
        c.stroke();
        // Central folded diamond torso (light warm crimson-ivory)
        c.fillStyle = '#fca5a5';
        c.beginPath();
        c.moveTo(-6, 0.5);
        c.lineTo(6.5, 0);
        c.lineTo(3, 4.4);
        c.lineTo(-3.5, 4.2);
        c.closePath();
        c.fill();
        c.stroke();
        // Near articulated wing (bright washi coral-cream with crisp fold highlight)
        c.fillStyle = '#fef2f2';
        c.beginPath();
        c.moveTo(-5, 0.6);
        c.lineTo(5.2, 0.2);
        c.lineTo(-1.5, -2.2 + wy);
        c.closePath();
        c.fill();
        c.stroke();
      },
    });
    return;
  }

  if (id === 'kaleidoscope') {
    for (let i = 0; i < 6; i++) {
      fx.arc(i % 2 ? 'iris' : 'rose', 0.18 + i * 0.035, 0.51, x, y, 28, 28, i * Math.PI / 3, 1.24);
    }
    // Ornate 12-petal stained-glass jewel mandala with counter-rotating crystal rosettes & bright central gem!
    const slices = 12;
    const jewelPal = ['#ef4444', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];
    addP({
      life: 1.02,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.2) * smoothStep(1 - t, 0.22);
        const r = 27 * (0.45 + 0.55 * env);
        c.globalAlpha = env * 0.94;
        c.translate(x, y);
        // Outer stained-glass prism petals rotating smoothly
        c.save();
        c.rotate(t * 2.2);
        for (let i = 0; i < slices; i++) {
          c.save();
          c.rotate((i / slices) * Math.PI * 2);
          c.fillStyle = jewelPal[i % jewelPal.length]!;
          c.strokeStyle = 'rgba(255, 255, 255, 0.72)';
          c.lineWidth = 0.75;
          c.beginPath();
          c.moveTo(4, 0);
          c.lineTo(r * 0.72, -r * 0.2);
          c.lineTo(r, 0);
          c.lineTo(r * 0.72, r * 0.2);
          c.closePath();
          c.fill();
          c.stroke();
          // Tiny outer diamond jewel tip
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(r * 0.82, 0, 1.35, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
        c.restore();
        // Counter-rotating inner crystal rosette
        c.save();
        c.rotate(-t * 3.1);
        for (let i = 0; i < 6; i++) {
          c.save();
          c.rotate((i / 6) * Math.PI * 2);
          c.fillStyle = jewelPal[(i * 2 + 1) % jewelPal.length]!;
          c.strokeStyle = '#ffffff';
          c.lineWidth = 0.7;
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(r * 0.42, -r * 0.16);
          c.lineTo(r * 0.56, 0);
          c.lineTo(r * 0.42, r * 0.16);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        }
        c.restore();
        // Gleaming central white-gold star gem
        c.fillStyle = '#fffbeb';
        drawStar4(c, 0, 0, 6.2 * env, 2.2 * env);
        c.fill();
      },
    });
    return;
  }

  // Brass Vault: heavy brushed-steel & antique-brass Swiss bank-vault door spinning its wheel & flashing emerald unlock LED!
  if (id === 'vaultLock') {
    fx.arc('gold', 0.04, 0.53, x, y, 19, 19, -1.6, 5.8);
    fx.fan('gold', 0.54, x, y - 15, -Math.PI / 2, 1.3, 10);
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const pop = t < 0.14 ? 0.45 + 0.55 * (t / 0.14) : 1;
        const alpha = smoothStep(1 - t, 0.22) * 0.98;
        const spin = t < 0.52 ? (1 - Math.pow(1 - t / 0.52, 2.2)) * Math.PI * 2.8 : Math.PI * 2.8;
        const locked = t >= 0.52;
        c.globalAlpha = smoothStep(t, 0.11) * alpha;
        c.translate(x, y);
        c.scale(pop, pop);
        // Solid brushed-steel vault door body
        const sg = c.createRadialGradient(-5, -5, 2, 0, 0, 18);
        sg.addColorStop(0, '#e2e8f0');
        sg.addColorStop(0.6, '#64748b');
        sg.addColorStop(1, '#1e293b');
        c.fillStyle = sg;
        c.strokeStyle = '#0f172a';
        c.lineWidth = 1.1;
        c.beginPath();
        c.arc(0, 0, 17, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        // Heavy riveted antique-brass outer collar
        c.strokeStyle = '#d97706';
        c.lineWidth = 2.6;
        c.beginPath();
        c.arc(0, 0, 15.2, 0, Math.PI * 2);
        c.stroke();
        c.strokeStyle = '#fef08a';
        c.lineWidth = 0.75;
        c.beginPath();
        c.arc(0, 0, 16.2, -2.5, -0.4);
        c.stroke();
        // 8 metallic dial rivets & combination ticks
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          c.fillStyle = '#fde68a';
          c.beginPath();
          c.arc(Math.cos(a) * 15.2, Math.sin(a) * 15.2, 0.95, 0, Math.PI * 2);
          c.fill();
        }
        // Spinning brass 4-spoke vault captain's wheel
        c.save();
        c.rotate(spin);
        c.strokeStyle = '#f59e0b';
        c.lineWidth = 2.2;
        c.lineCap = 'round';
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2;
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(Math.cos(a) * 10.5, Math.sin(a) * 10.5);
          c.stroke();
          // Brass handle knob
          c.fillStyle = '#fde047';
          c.beginPath();
          c.arc(Math.cos(a) * 10.5, Math.sin(a) * 10.5, 1.8, 0, Math.PI * 2);
          c.fill();
        }
        c.strokeStyle = '#fbbf24';
        c.lineWidth = 1.6;
        c.beginPath();
        c.arc(0, 0, 8.2, 0, Math.PI * 2);
        c.stroke();
        c.restore();
        // Central hub cap flashing glowing emerald green when locked/unlocked!
        c.fillStyle = locked ? '#22c55e' : '#334155';
        c.strokeStyle = '#fde047';
        c.lineWidth = 1.1;
        c.beginPath();
        c.arc(0, 0, 4.2, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        if (locked) {
          const lt = (t - 0.52) / 0.48;
          c.fillStyle = '#ffffff';
          drawStar4(c, 0, 0, 6.2 * Math.sin(Math.min(1, lt * 2.2) * Math.PI), 1.6);
          c.fill();
        }
      },
    });
    return;
  }
}
