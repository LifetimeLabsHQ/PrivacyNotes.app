import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  trace,
  rnd,
  pick,
  drawStar4,
  shakeElement,
  pulseSporeCheckbox,
  recoilCheckbox,
  beamOutCheckbox,
  type EffectContext,
} from './engine';
import { accents, fitRise, smoothStep } from './motion';

export function playSciFiFantasyEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const fx = accents(ctx);
  const { x, y, opts, rowWidth, light } = ctx;

  // Star Wars (Jedi / Darth Vader): detailed ridged chrome/black hilt igniting a blazing plasma lightsaber with emitter flare!
  if (id === 'lightsaber') {
    const bladePal = [
      { glow: '#22c55e', aura: 'rgba(34, 197, 94, 0.35)' },
      { glow: '#38bdf8', aura: 'rgba(56, 189, 248, 0.35)' },
      { glow: '#ef4444', aura: 'rgba(239, 68, 68, 0.38)' },
    ] as const;
    const blade = pick(bladePal);
    const span = Math.max(28, Math.min(rowWidth - 10, 260));
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const extend = t < 0.22 ? t / 0.22 : 1 - smoothStep(t - 0.7, 0.3);
        const len = Math.max(2, span * (1 - Math.pow(1 - extend, 2.2)));
        const hum = 1 + Math.sin(t * 75) * 0.08;
        const alpha = smoothStep(1 - t, 0.14);
        c.globalAlpha = smoothStep(t, 0.08) * alpha;
        c.lineCap = 'round';
        // Wide soft plasma aura
        c.strokeStyle = blade.aura;
        c.lineWidth = 12 * hum;
        c.beginPath();
        c.moveTo(x + 15, y);
        c.lineTo(x + 15 + len, y);
        c.stroke();
        // Saturated outer lightsaber plasma sheath
        c.strokeStyle = blade.glow;
        c.lineWidth = 6.2 * hum;
        c.beginPath();
        c.moveTo(x + 15, y);
        c.lineTo(x + 15 + len, y);
        c.stroke();
        // Blazing white-hot kyber core
        c.strokeStyle = '#ffffff';
        c.lineWidth = 2.6;
        c.beginPath();
        c.moveTo(x + 15, y);
        c.lineTo(x + 15 + len, y);
        c.stroke();
        // Ignition star flare right at the emitter
        if (t < 0.45) {
          const fl = Math.sin((t / 0.45) * Math.PI);
          c.fillStyle = '#ffffff';
          drawStar4(c, x + 15.5, y, 8.5 * fl, 2.2 * fl);
          c.fill();
        }
        // Detailed metallic chrome & black ridged lightsaber hilt with red activation button
        const hg = c.createLinearGradient(0, y - 4, 0, y + 4);
        hg.addColorStop(0, '#f8fafc');
        hg.addColorStop(0.5, '#94a3b8');
        hg.addColorStop(1, '#334155');
        c.fillStyle = hg;
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.8;
        c.beginPath();
        c.roundRect(x - 4, y - 3.4, 17, 6.8, 1.2);
        c.fill();
        c.stroke();
        // Dark ribbed handgrip grooves
        c.fillStyle = '#0f172a';
        c.fillRect(x - 1.8, y - 3.4, 2.2, 6.8);
        c.fillRect(x + 2, y - 3.4, 2.2, 6.8);
        c.fillRect(x + 5.8, y - 3.4, 2.2, 6.8);
        // Red activation switch stud + flared chrome emitter shroud
        c.fillStyle = '#ef4444';
        c.beginPath();
        c.arc(x + 9.6, y - 3.6, 1.35, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#cbd5e1';
        c.strokeStyle = '#1e293b';
        c.fillRect(x + 12.2, y - 4.3, 3.2, 8.6);
        c.strokeRect(x + 12.2, y - 4.3, 3.2, 8.6);
      },
    });
    return;
  }

  // Star Wars (Death Star): detailed Death Star sphere + 8 converging emerald beams + orbital superlaser blast
  if (id === 'deathStar') {
    shakeElement(opts.rowEl);
    const dsX = x + 6;
    const dsY = y - 10;
    const dishX = dsX + 5.5;
    const dishY = dsY - 4.2;
    const focusX = dsX + 24;
    const focusY = y;
    const targetX = x + Math.max(46, Math.min(rowWidth, 260));
    const green = light ? '#16a34a' : '#4ade80';
    fx.ripple('mint', 0.47, 0.34, targetX, y, 17, 17);
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const pop = t < 0.14 ? t / 0.14 : 1;
        const charge = Math.min(1, t / 0.34);
        const alpha = smoothStep(1 - t, 0.22);
        c.globalAlpha = alpha;

        // Detailed spherical Death Star hull with equatorial trench & superlaser dish
        c.save();
        c.translate(dsX, dsY);
        c.scale(pop, pop);
        const sg = c.createRadialGradient(-4.5, -4.5, 1.5, 0, 0, 14);
        sg.addColorStop(0, '#e2e8f0');
        sg.addColorStop(0.52, '#94a3b8');
        sg.addColorStop(0.88, '#475569');
        sg.addColorStop(1, '#1e293b');
        c.fillStyle = sg;
        c.strokeStyle = '#334155';
        c.lineWidth = 0.85;
        c.beginPath();
        c.arc(0, 0, 13.2, 0, Math.PI * 2);
        c.fill();
        c.stroke();

        // Equatorial trench + subtle hull paneling lines clipped to sphere
        c.save();
        c.beginPath();
        c.arc(0, 0, 13.1, 0, Math.PI * 2);
        c.clip();
        c.fillStyle = '#1e293b';
        c.fillRect(-14, -0.9, 28, 1.8);
        c.strokeStyle = 'rgba(30, 41, 59, 0.35)';
        c.lineWidth = 0.7;
        for (const py of [-7, -3.5, 4, 8]) {
          c.beginPath();
          c.moveTo(-14, py);
          c.lineTo(14, py);
          c.stroke();
        }
        c.restore();

        // Concave superlaser focus dish on upper-right hemisphere
        const dg = c.createRadialGradient(5.5, -4.2, 0.4, 5.5, -4.2, 4.4);
        dg.addColorStop(0, t > 0.18 ? '#86efac' : '#334155');
        dg.addColorStop(0.6, '#475569');
        dg.addColorStop(1, '#1e293b');
        c.fillStyle = dg;
        c.strokeStyle = '#64748b';
        c.lineWidth = 0.7;
        c.beginPath();
        c.ellipse(5.5, -4.2, 3.8, 4.3, -0.22, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.restore();

        // 8 green tributary laser beams converging from the concave dish rim to the focal point
        c.lineCap = 'round';
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2;
          const bx = dishX + Math.cos(ang) * 3.4;
          const by = dishY + Math.sin(ang) * 3.8;
          c.strokeStyle = green;
          c.lineWidth = 1.25;
          c.beginPath();
          c.moveTo(bx, by);
          c.lineTo(bx + (focusX - bx) * charge, by + (focusY - by) * charge);
          c.stroke();
        }

        // Intense glowing convergence node + combined superlaser beam blasting across the row
        if (t > 0.26) {
          const fire = Math.min(1, (t - 0.26) / 0.2);
          const decay = 1 - Math.max(0, t - 0.66) * 2.2;
          const beamEnd = focusX + (targetX - focusX) * fire;
          // Outer neon-green plasma glow
          c.strokeStyle = 'rgba(34, 197, 94, 0.45)';
          c.lineWidth = 11 * Math.max(0.15, decay);
          c.beginPath();
          c.moveTo(focusX, focusY);
          c.lineTo(beamEnd, focusY);
          c.stroke();

          c.strokeStyle = green;
          c.lineWidth = 5.4 * Math.max(0.15, decay);
          c.stroke();

          // Blinding white-hot laser core
          c.strokeStyle = '#f0fdf4';
          c.lineWidth = 2.1 * Math.max(0.15, decay);
          c.stroke();

          // Focal energy flare + end-of-beam impact flash
          c.fillStyle = '#ffffff';
          drawStar4(c, focusX, focusY, 7.5 * Math.max(0.2, decay), 2);
          c.fill();
          if (fire > 0.85) {
            const imp = Math.sin(Math.min(1, (t - 0.42) / 0.42) * Math.PI);
            const ig = c.createRadialGradient(beamEnd, focusY, 1, beamEnd, focusY, 18 * imp + 2);
            ig.addColorStop(0, '#ffffff');
            ig.addColorStop(0.45, 'rgba(74, 222, 128, 0.85)');
            ig.addColorStop(1, 'rgba(34, 197, 94, 0)');
            c.fillStyle = ig;
            c.beginPath();
            c.arc(beamEnd, focusY, 18 * imp + 2, 0, Math.PI * 2);
            c.fill();
          }
        }
      },
    });
    return;
  }

  // Star Wars: Imperial TIE Fighter banking across the row firing twin glowing neon-green laser bolts
  if (id === 'tieFlyby') {
    const span = Math.max(36, Math.min(rowWidth - 6, 260));
    addP({
      life: 0.98,
      draw(c, _p, t) {
        const sx = x - 8 + span * t;
        const sy = y - 6 - Math.sin(t * Math.PI) * (11 + 7 * t);
        const bank = Math.cos(t * Math.PI) * -0.18;
        const alpha = smoothStep(1 - t, 0.16);
        c.globalAlpha = smoothStep(t, 0.12) * alpha;

        // Twin glowing green turbo-laser bolt pairs racing ahead of the TIE fighter
        const boltLead = (t * 2.1) % 0.65;
        const bx = sx + 14 + boltLead * 56;
        if (bx < x + span + 28) {
          c.save();
          c.translate(bx, sy);
          c.rotate(bank * 0.4);
          for (const dy of [-2.4, 2.4]) {
            c.strokeStyle = 'rgba(34, 197, 94, 0.45)';
            c.lineWidth = 4.2;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(0, dy);
            c.lineTo(16, dy);
            c.stroke();
            c.strokeStyle = '#4ade80';
            c.lineWidth = 2;
            c.stroke();
            c.strokeStyle = '#f0fdf4';
            c.lineWidth = 0.9;
            c.stroke();
          }
          c.restore();
        }

        // Subtle twin ion engine exhaust glow behind the cockpit pod
        const ionG = c.createLinearGradient(sx - 18, sy, sx - 2, sy);
        ionG.addColorStop(0, 'rgba(56, 189, 248, 0)');
        ionG.addColorStop(1, 'rgba(125, 211, 252, 0.65)');
        c.strokeStyle = ionG;
        c.lineWidth = 2.6;
        c.beginPath();
        c.moveTo(sx - 18, sy - 1.2);
        c.lineTo(sx - 4, sy - 1.2);
        c.moveTo(sx - 18, sy + 1.2);
        c.lineTo(sx - 4, sy + 1.2);
        c.stroke();

        // Detailed angled 3/4 Imperial TIE Fighter silhouette
        c.save();
        c.translate(sx, sy);
        c.rotate(bank);
        const drawSolarWing = (ox: number, oy: number, sc: number) => {
          c.save();
          c.translate(ox, oy);
          c.scale(sc, sc);
          // Hexagonal black solar panel with silver metallic frame & structural spokes
          c.fillStyle = '#0f172a';
          c.strokeStyle = light ? '#475569' : '#cbd5e1';
          c.lineWidth = 1.3;
          c.beginPath();
          c.moveTo(-4.5, -10.5);
          c.lineTo(4.5, -10.5);
          c.lineTo(7.2, 0);
          c.lineTo(4.5, 10.5);
          c.lineTo(-4.5, 10.5);
          c.lineTo(-7.2, 0);
          c.closePath();
          c.fill();
          c.stroke();
          // Radiating silver solar-panel ribs
          c.strokeStyle = light ? '#64748b' : '#94a3b8';
          c.lineWidth = 0.75;
          c.beginPath();
          c.moveTo(-4.5, -10.5);
          c.lineTo(4.5, 10.5);
          c.moveTo(4.5, -10.5);
          c.lineTo(-4.5, 10.5);
          c.moveTo(-7.2, 0);
          c.lineTo(7.2, 0);
          c.stroke();
          c.restore();
        };

        // Far wing (behind cockpit)
        drawSolarWing(3.5, -3.5, 0.86);

        // Central wing strut + spherical Imperial cockpit pod + iconic spoked viewport
        c.strokeStyle = '#94a3b8';
        c.lineWidth = 2.6;
        c.beginPath();
        c.moveTo(-4.5, 2.2);
        c.lineTo(3.5, -3.2);
        c.stroke();

        const cg = c.createRadialGradient(-1, -1.5, 0.5, 0, 0, 5.2);
        cg.addColorStop(0, '#e2e8f0');
        cg.addColorStop(0.55, '#94a3b8');
        cg.addColorStop(1, '#334155');
        c.fillStyle = cg;
        c.strokeStyle = '#1e293b';
        c.lineWidth = 0.85;
        c.beginPath();
        c.arc(0, 0, 4.8, 0, Math.PI * 2);
        c.fill();
        c.stroke();

        // Dark octagonal cockpit viewport facing forward-right
        c.fillStyle = '#09090b';
        c.beginPath();
        c.arc(2.1, 0, 2.3, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#cbd5e1';
        c.lineWidth = 0.5;
        for (let k = 0; k < 4; k++) {
          const a = (k * Math.PI) / 4;
          c.beginPath();
          c.moveTo(2.1 - Math.cos(a) * 2.2, -Math.sin(a) * 2.2);
          c.lineTo(2.1 + Math.cos(a) * 2.2, Math.sin(a) * 2.2);
          c.stroke();
        }

        // Near wing (in front of cockpit)
        drawSolarWing(-4.5, 2.8, 1.0);
        c.restore();
      },
    });
    return;
  }

  if (id === 'warp') {
    const fit = Math.min(1, ctx.maxRadius / 39);
    fx.ripple('indigo', 0.035, 0.46, x, y, 39 * fit, 39 * fit);
    fx.ripple('ice', 0.12, 0.42, x, y, 29 * fit, 29 * fit);
    // Deep hyperspace portal glow + central blue-white flash
    addP({
      life: 0.68,
      draw(c, _p, t) {
        const env = Math.sin(t * Math.PI);
        c.globalAlpha = env * 0.72;
        const r = 18 + t * 28;
        const g = c.createRadialGradient(x, y, 1, x, y, r);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.28, 'rgba(56, 189, 248, 0.75)');
        g.addColorStop(0.65, 'rgba(30, 58, 138, 0.45)');
        g.addColorStop(1, 'rgba(30, 58, 138, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      },
    });
    // 28 stretched hyperspace star-streaks accelerating radially with crisp white tips
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2 + rnd(-0.08, 0.08);
      const s0 = rnd(6, 14);
      const reach = rnd(38, 86);
      const col = i % 3 === 0 ? '#38bdf8' : i % 3 === 1 ? '#818cf8' : (light ? '#1d4ed8' : '#e0f2fe');
      addP({
        life: rnd(0.48, 0.68),
        delay: rnd(0, 0.08),
        col,
        draw(c, p, t) {
          const r1 = s0 + reach * Math.pow(t, 2.0);
          const r2 = s0 + reach * Math.pow(t, 0.68);
          const env = Math.sin(t * Math.PI);
          c.globalAlpha = env;
          const x1 = x + Math.cos(a) * r1;
          const y1 = y + Math.sin(a) * r1;
          const x2 = x + Math.cos(a) * r2;
          const y2 = y + Math.sin(a) * r2;
          const lg = c.createLinearGradient(x1, y1, x2, y2);
          lg.addColorStop(0, 'rgba(56, 189, 248, 0)');
          lg.addColorStop(0.65, p.col!);
          lg.addColorStop(1, '#ffffff');
          c.strokeStyle = lg;
          c.lineWidth = 1.4 + t * 1.4;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(x1, y1);
          c.lineTo(x2, y2);
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'ufo') {
    // Classic chrome flying saucer hovering over checkbox with blinking rim lights, glass dome alien & shimmering green tractor beam!
    const uy = y - fitRise(ctx, 28, 13);
    addP({
      life: 1.05,
      draw(c, _p, t) {
        let ux = x;
        let tilt = 0;
        if (t < 0.16) {
          const f = 1 - t / 0.16;
          ux = x - Math.min(52, Math.max(0, ctx.spaceBefore - 16)) * f * f;
          tilt = 0.18 * f;
        } else if (t > 0.8) {
          const f = (t - 0.8) / 0.2;
          ux = x + 78 * f * f;
          tilt = -0.22 * f;
        }
        const bob = Math.sin(t * 14) * 1.8 - 8 * (1 - smoothStep(t, 0.26)) - 10 * smoothStep(t - 0.76, 0.24);
        const cy = Math.max(y - ctx.spaceAbove + 10, uy + bob);
        c.globalAlpha = smoothStep(t, 0.15) * smoothStep(1 - t, 0.14);
        // Shimmering neon-emerald conical tractor beam with levitating rings
        if (t >= 0.15 && t <= 0.8) {
          const bm = Math.sin(((t - 0.15) / 0.65) * Math.PI);
          const bg = c.createLinearGradient(ux, cy + 3, ux, y + 7);
          bg.addColorStop(0, `rgba(74, 222, 128, ${0.65 * bm})`);
          bg.addColorStop(1, `rgba(34, 197, 94, ${0.14 * bm})`);
          c.fillStyle = bg;
          c.beginPath();
          c.moveTo(ux - 5.5, cy + 3);
          c.lineTo(ux + 5.5, cy + 3);
          c.lineTo(ux + 16, y + 7);
          c.lineTo(ux - 16, y + 7);
          c.closePath();
          c.fill();
          // Rising levitation rings inside the tractor beam
          for (let r = 0; r < 3; r++) {
            const rf = (t * 2.8 + r * 0.33) % 1;
            const ry = y + 5 - rf * (y + 2 - cy);
            const rw = 13 * (1 - rf * 0.62);
            c.strokeStyle = `rgba(187, 247, 208, ${Math.sin(rf * Math.PI) * bm * 0.9})`;
            c.lineWidth = 1.2;
            c.beginPath();
            c.ellipse(ux, ry, rw, 2.2, 0, 0, Math.PI * 2);
            c.stroke();
          }
        }
        c.save();
        c.translate(ux, cy);
        c.rotate(tilt);
        // Glossy cyan glass cockpit dome + tiny green alien silhouette inside
        const dg = c.createRadialGradient(-2, -6, 0.8, 0, -3, 8);
        dg.addColorStop(0, '#e0f2fe');
        dg.addColorStop(0.6, '#38bdf8');
        dg.addColorStop(1, '#0284c7');
        c.fillStyle = dg;
        c.strokeStyle = '#0369a1';
        c.lineWidth = 0.8;
        c.beginPath();
        c.arc(0, -1.5, 7.2, Math.PI, 0);
        c.closePath();
        c.fill();
        c.stroke();
        // Tiny lime-green alien head peeking out
        c.fillStyle = '#4ade80';
        c.beginPath();
        c.ellipse(0, -3.4, 2.2, 2.7, 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#0f172a';
        c.beginPath();
        c.ellipse(-0.9, -3.5, 0.65, 0.95, -0.25, 0, Math.PI * 2);
        c.ellipse(0.9, -3.5, 0.65, 0.95, 0.25, 0, Math.PI * 2);
        c.fill();
        // Brushed metallic saucer hull
        const hg = c.createLinearGradient(0, -4, 0, 5.5);
        hg.addColorStop(0, '#f8fafc');
        hg.addColorStop(0.5, '#94a3b8');
        hg.addColorStop(1, '#334155');
        c.fillStyle = hg;
        c.strokeStyle = '#1e293b';
        c.lineWidth = 0.9;
        c.beginPath();
        c.ellipse(0, 0.5, 15.5, 4.8, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        // Blinking rainbow rim lights chasing around the saucer edge
        const lightCols = ['#ef4444', '#fde047', '#4ade80', '#38bdf8'];
        const phase = Math.floor(t * 10);
        for (let k = -2; k <= 2; k++) {
          const lx = k * 5.2;
          const ly = 0.8 + (1 - Math.abs(k) * 0.25) * 1.4;
          c.fillStyle = lightCols[(k + 2 + phase) % lightCols.length]!;
          c.beginPath();
          c.arc(lx, ly, 1.35, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
      },
    });
    return;
  }

  // Stranger Things (Upside Down): glowing jagged crimson dimensional rift centered on the checkbox + dark-red lightning + pale floating ash spores
  if (id === 'upsideDown') {
    // High-fidelity Stranger Things Upside Down emitter: the checkbox mutates into a
    // pulsing, vine-wrapped organic spore pod with a dark crimson split-petal mouth that
    // contracts and puffs haunting floating Upside Down ash & glowing spores across the row.
    pulseSporeCheckbox(opts.boxEl);
    const span = Math.max(36, Math.min(rowWidth, 210));

    addP({
      life: 1.22,
      draw(c, _p, t) {
        const emerge = t < 0.16 ? 1 - Math.pow(1 - t / 0.16, 2.2) : 1;
        const retract = smoothStep(1 - t, 0.24);
        const env = emerge * retract;
        // Organic breathing contractions synced with the two spore puffs (t ~ 0.24 & t ~ 0.50)
        const breath = 1 + Math.sin(t * Math.PI * 6) * 0.09;
        const puff1 = t > 0.18 && t < 0.4 ? Math.sin(((t - 0.18) / 0.22) * Math.PI) : 0;
        const puff2 = t > 0.44 && t < 0.66 ? Math.sin(((t - 0.44) / 0.22) * Math.PI) : 0;
        const puff = Math.max(puff1, puff2);

        c.save();
        c.translate(x, y);
        c.globalAlpha = env;

        // 1. Eerie cold-indigo & deep-crimson Upside Down miasma mist around the mutated checkbox
        const mistR = Math.max(1, (22 + 7 * puff) * env);
        const mist = c.createRadialGradient(0, 0, 2, 0, 0, mistR);
        mist.addColorStop(0, `rgba(153, 27, 27, ${0.42 + 0.22 * puff})`);
        mist.addColorStop(0.5, light ? 'rgba(30, 27, 75, 0.24)' : 'rgba(49, 46, 129, 0.34)');
        mist.addColorStop(1, 'rgba(15, 23, 42, 0)');
        c.fillStyle = mist;
        c.beginPath();
        c.arc(0, 0, mistR, 0, Math.PI * 2);
        c.fill();

        // 2. Creeping dark Upside Down vines & root-tendrils spreading out from the checkbox edges
        const vines: [number, number, number, number, number][] = [
          // [startAng, midAng, len, waveDir, width]
          [-2.6, -2.3, 14.5, 1, 1.5],
          [-0.75, -0.45, 16.5, -1, 1.65],
          [0.45, 0.72, 15.0, 1, 1.45],
          [2.15, 2.45, 14.0, -1, 1.5],
          [-1.65, -1.45, 12.0, 1, 1.15],
          [1.35, 1.6, 12.5, -1, 1.2],
        ];
        c.lineCap = 'round';
        for (const [sa, ma, len, dir, w] of vines) {
          const reach = len * env * (0.92 + 0.08 * Math.cos(t * 12 + ma));
          const wriggle = Math.sin(t * 10 + sa * 2) * 1.4 * dir;
          const mx = Math.cos(ma) * reach * 0.56 + wriggle;
          const my = Math.sin(ma) * reach * 0.56 - wriggle * 0.5;
          const ex = Math.cos(sa) * reach;
          const ey = Math.sin(sa) * reach;
          c.strokeStyle = '#1f1018';
          c.lineWidth = w * env;
          c.beginPath();
          c.moveTo(Math.cos(sa) * 4, Math.sin(sa) * 4);
          c.quadraticCurveTo(mx, my, ex, ey);
          c.stroke();

          // Subtle pulsing crimson bio-vein inside each vine
          c.strokeStyle = `rgba(185, 28, 28, ${0.55 + 0.35 * puff})`;
          c.lineWidth = Math.max(0.35, w * 0.36 * env);
          c.stroke();
        }

        // 3. Deformed, asymmetric organic spore pod encasing the 16px checkbox (r ~ 6.6..7.8)
        c.save();
        c.scale(breath * (1 + puff * 0.12), (2 - breath) * (1 - puff * 0.08));
        const podR = 6.9 * env;
        const lobes = 10;
        const podGrad = c.createRadialGradient(-2, -2, 1, 0, 0, Math.max(1, podR * 1.35));
        podGrad.addColorStop(0, '#451a2b');
        podGrad.addColorStop(0.55, '#271324');
        podGrad.addColorStop(0.92, '#140c18');
        podGrad.addColorStop(1, '#09060c');
        c.fillStyle = podGrad;
        c.strokeStyle = '#7f1d1d';
        c.lineWidth = 0.95;
        c.beginPath();
        for (let i = 0; i <= lobes; i++) {
          const a = (i / lobes) * Math.PI * 2;
          const wobble = 1 + Math.sin(a * 3 + t * 7) * 0.14 + Math.cos(a * 2 - t * 5) * 0.08;
          const px = Math.cos(a) * podR * wobble;
          const py = Math.sin(a) * podR * wobble;
          if (i === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        c.closePath();
        c.fill();
        c.stroke();

        // Dark organic membrane ridges converging toward the pulsing central spore mouth
        c.strokeStyle = 'rgba(220, 38, 38, 0.45)';
        c.lineWidth = 0.7;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + 0.35;
          c.beginPath();
          c.moveTo(Math.cos(a) * podR * 0.9, Math.sin(a) * podR * 0.9);
          c.quadraticCurveTo(
            Math.cos(a + 0.25) * podR * 0.5,
            Math.sin(a + 0.25) * podR * 0.5,
            Math.cos(a) * (1.8 + 1.6 * puff),
            Math.sin(a) * (1.8 + 1.6 * puff),
          );
          c.stroke();
        }

        // Split-petal pulsing crimson-obsidian spore aperture at the center!
        const mouthR = Math.max(0.4, (2.1 + 2.3 * puff) * env);
        const mg = c.createRadialGradient(0, 0, 0.3, 0, 0, mouthR * 1.4);
        mg.addColorStop(0, puff > 0.2 ? '#fca5a5' : '#7f1d1d');
        mg.addColorStop(0.55, '#dc2626');
        mg.addColorStop(1, '#1a060e');
        c.fillStyle = mg;
        c.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2 + t * 0.8;
          const rr = i % 2 === 0 ? mouthR * 1.25 : mouthR * 0.62;
          const px = Math.cos(a) * rr;
          const py = Math.sin(a) * rr;
          if (i === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        c.closePath();
        c.fill();

        // Brief misty spore-puff cloud venting straight out of the aperture on each contraction
        if (puff > 0.05) {
          const puffR = Math.max(1, 5 + puff * 11);
          const pg = c.createRadialGradient(0, 0, 0.5, 0, 0, puffR);
          pg.addColorStop(0, `rgba(226, 232, 240, ${0.55 * puff})`);
          pg.addColorStop(0.55, `rgba(148, 163, 184, ${0.28 * puff})`);
          pg.addColorStop(1, 'rgba(148, 163, 184, 0)');
          c.fillStyle = pg;
          c.beginPath();
          c.arc(0, 0, puffR, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
        c.restore();
      },
    });

    // 26 haunting Upside Down floating spores, pale ash flakes & glowing crimson motes
    // emitted directly from the deformed checkbox pod and drifting lazily across the text!
    for (let i = 0; i < 26; i++) {
      const wave2 = i >= 13;
      const isEmber = i % 6 === 0;
      const isBioGlow = i % 4 === 1;
      const launchAng = rnd(-2.45, 0.55);
      const burstSp = rnd(28, 72);
      const driftX = rnd(14, Math.min(54, span * 0.65));
      addP({
        life: rnd(0.95, 1.38),
        delay: (wave2 ? 0.51 : 0.19) + rnd(0, 0.09),
        x: x + rnd(-2, 2),
        y: y + rnd(-2, 2),
        vx: Math.cos(launchAng) * burstSp + driftX * 0.45,
        vy: Math.sin(launchAng) * burstSp - rnd(6, 18),
        r: rnd(1.0, 2.3),
        rot: rnd(0, 6.28),
        ph: rnd(0, 6.28),
        update(p, dt, t) {
          // Rapid initial puff deceleration into weightless Upside Down floating suspension!
          p.vx! *= Math.pow(0.16, dt);
          p.vy! *= Math.pow(0.22, dt);
          p.x! += (p.vx! + 10 + Math.sin(p.ph! + t * 5.2) * 9) * dt;
          p.y! += (p.vy! - 6 + Math.cos(p.ph! + t * 4.4) * 5) * dt;
          p.rot! += 1.4 * dt;
        },
        draw(c, p, t) {
          const al = Math.sin(t * Math.PI) * (isEmber ? 0.92 : 0.85);
          c.save();
          c.translate(p.x!, p.y!);
          // Soft atmospheric spore halo
          if (isEmber || isBioGlow) {
            const hr = Math.max(0.6, p.r! * 2.5);
            const hg = c.createRadialGradient(0, 0, 0.2, 0, 0, hr);
            hg.addColorStop(0, isEmber ? `rgba(239, 68, 68, ${al * 0.7})` : `rgba(147, 197, 253, ${al * 0.5})`);
            hg.addColorStop(1, 'rgba(0, 0, 0, 0)');
            c.fillStyle = hg;
            c.beginPath();
            c.arc(0, 0, hr, 0, Math.PI * 2);
            c.fill();
          }
          c.globalAlpha = al;
          c.rotate(p.rot!);
          // Irregular wispy Upside Down ash/spore flake (softly organic, not uniform flat dots)
          c.fillStyle = isEmber
            ? '#f87171'
            : isBioGlow
              ? light ? '#475569' : '#cbd5e1'
              : light ? '#64748b' : '#e2e8f0';
          c.beginPath();
          c.moveTo(-p.r! * 1.2, 0);
          c.quadraticCurveTo(0, -p.r! * 0.9, p.r! * 1.15, -p.r! * 0.15);
          c.quadraticCurveTo(p.r! * 0.2, p.r! * 0.85, -p.r! * 1.2, 0);
          c.closePath();
          c.fill();
          c.restore();
        },
      });
    }
    return;
  }

  // Harry Potter: gleaming engraved 3D Golden Snitch with fluttering filigree feathered silver wings & golden dust ribbon!
  if (id === 'snitch') {
    const lift = fitRise(ctx, 74, 10) / 74;
    const swing = Math.min(32, Math.max(0, ctx.spaceBefore - 13));
    addP({
      life: 1.12,
      trail: [],
      update(p, _dt, t) {
        // Zip left, dart right, shoot skyward!
        const turn = Math.min(t, 0.62);
        const climb = Math.max(0, (t - 0.62) / 0.38);
        const sx = x + Math.sin(turn * 13) * swing + turn * 24 + 58 * climb ** 1.9;
        const sy = y - (16 - Math.cos(turn * 16) * 10 + 48 * climb ** 1.7) * lift;
        p.x = sx;
        p.y = sy;
        trace(p, sx, sy, 14);
      },
      draw(c, p, t) {
        const alpha = smoothStep(1 - t, 0.18);
        // Shimmering golden magic ribbon & sparkles behind the darting Snitch
        for (let idx = 1; idx < p.trail!.length; idx++) {
          const f = idx / p.trail!.length;
          c.globalAlpha = smoothStep(t, 0.091) * (f * alpha * 0.55);
          c.strokeStyle = '#fde047';
          c.lineWidth = f * 2.2;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(p.trail![idx - 1]![0], p.trail![idx - 1]![1]);
          c.lineTo(p.trail![idx]![0], p.trail![idx]![1]);
          c.stroke();
          if (idx % 3 === 0) {
            c.fillStyle = '#fff9db';
            drawStar4(c, p.trail![idx]![0], p.trail![idx]![1], 2.8 * f, 0.8 * f);
            c.fill();
          }
        }
        c.globalAlpha = smoothStep(t, 0.091) * alpha;
        c.translate(p.x!, p.y!);
        // Golden halo around the Snitch
        const hg = c.createRadialGradient(0, 0, 1, 0, 0, 14);
        hg.addColorStop(0, 'rgba(254, 240, 138, 0.55)');
        hg.addColorStop(1, 'rgba(250, 204, 21, 0)');
        c.fillStyle = hg;
        c.beginPath();
        c.arc(0, 0, 14, 0, Math.PI * 2);
        c.fill();
        const flap = Math.sin(t * 88) * 0.58;
        // Delicate long feathered filigree silver-gold wings
        [-1, 1].forEach((s) => {
          c.save();
          c.scale(s, 1);
          c.rotate(-0.24 + flap);
          c.fillStyle = 'rgba(248, 250, 252, 0.92)';
          c.strokeStyle = '#64748b';
          c.lineWidth = 0.85;
          c.beginPath();
          c.moveTo(4.2, -0.5);
          c.quadraticCurveTo(13, -9.5, 21, -4.5);
          c.quadraticCurveTo(17, -1, 18.5, -0.5);
          c.quadraticCurveTo(13, 1.5, 14.5, 2.2);
          c.quadraticCurveTo(9, 2.4, 4.2, 1.2);
          c.closePath();
          c.fill();
          c.stroke();
          // Feather quill rib
          c.strokeStyle = '#cbd5e1';
          c.lineWidth = 0.7;
          c.beginPath();
          c.moveTo(4.5, 0);
          c.quadraticCurveTo(12, -4.5, 19.5, -4);
          c.stroke();
          c.restore();
        });
        // Gleaming 3D engraved metallic golden Snitch sphere
        const g = c.createRadialGradient(-1.8, -1.8, 0.5, 0, 0, 5.8);
        g.addColorStop(0, '#fffbeb');
        g.addColorStop(0.45, '#facc15');
        g.addColorStop(1, '#b45309');
        c.fillStyle = g;
        c.strokeStyle = '#78350f';
        c.lineWidth = 0.85;
        c.beginPath();
        c.arc(0, 0, 5.6, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        // Delicate curved engraving bands on the Snitch sphere
        c.strokeStyle = 'rgba(120, 53, 15, 0.55)';
        c.lineWidth = 0.65;
        c.beginPath();
        c.arc(0, 0, 3.6, -0.6, 0.9);
        c.stroke();
      },
    });
    return;
  }

  // Harry Potter (Patronus): luminous silvery-blue protective mist ribbons + ethereal leaping stag silhouette
  if (id === 'patronus') {
    const lift = fitRise(ctx, 18.5, 28) / 18.5;
    const col = light ? '#0284c7' : '#bae6fd';
    const hi = light ? '#075985' : '#ffffff';
    // Glowing silver-blue protective charm aura + leaping ethereal stag
    addP({
      life: 1.08,
      draw(c, _p, t) {
        const env = Math.sin(t * Math.PI);
        const sx = x + 6 + t * Math.max(32, Math.min(rowWidth - 6, 180));
        const stride = Math.sin(t * Math.PI * 3) ** 2;
        const sy = y - 12 - (env * 14 + stride * 4.5) * lift;
        c.globalAlpha = env * 0.96;

        // Luminous ethereal glow around the stag
        const glow = c.createRadialGradient(sx, sy, 2, sx, sy, 26);
        glow.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
        glow.addColorStop(0.45, 'rgba(125, 211, 252, 0.55)');
        glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = glow;
        c.beginPath();
        c.arc(sx, sy, 26, 0, Math.PI * 2);
        c.fill();

        // Stylized leaping silvery-white Patronus stag silhouette with antlers
        c.save();
        c.translate(sx, sy);
        c.rotate(-0.12 + Math.cos(t * Math.PI) * 0.14);
        c.fillStyle = hi;
        c.strokeStyle = col;
        c.lineWidth = 1.1;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        // Slender leaping body & neck
        c.beginPath();
        c.moveTo(-10, 2);
        c.quadraticCurveTo(-2, -3, 5, -2.5);
        c.lineTo(8.5, -8.5);
        c.lineTo(12.2, -7.8);
        c.lineTo(10, -5);
        c.lineTo(7.2, 1.5);
        c.quadraticCurveTo(0, 3.5, -10, 2);
        c.closePath();
        c.fill();
        c.stroke();
        // Extend at the crest of each bound and gather on the descent.
        c.strokeStyle = hi;
        c.lineWidth = 1.6;
        c.beginPath();
        c.moveTo(5.5, 1);
        c.lineTo(8, 4);
        c.lineTo(6 + 7 * stride, 8 - 4 * stride);
        c.moveTo(4, 1.2);
        c.lineTo(5.5, 5);
        c.lineTo(3 + 6 * stride, 9 - 2 * stride);
        c.moveTo(-7.5, 2);
        c.lineTo(-10, 5);
        c.lineTo(-8 - 7 * stride, 9 - 4 * stride);
        c.moveTo(-6, 2.2);
        c.lineTo(-7, 5.5);
        c.lineTo(-5 - 6 * stride, 9 - 2 * stride);
        c.stroke();
        // Glowing branching antlers
        c.strokeStyle = col;
        c.lineWidth = 1.15;
        c.beginPath();
        c.moveTo(8.5, -8.5);
        c.lineTo(6.2, -14.5);
        c.moveTo(7.4, -11.5);
        c.lineTo(9.8, -13.5);
        c.moveTo(7.0, -12.8);
        c.lineTo(4.2, -13.5);
        c.stroke();
        c.restore();
      },
    });
    // Swirling silver-blue Patronus mist wisps trailing behind the stag
    for (let i = 0; i < 4; i++) {
      const a0 = (i / 4) * Math.PI * 2;
      addP({
        life: 0.98,
        trail: [],
        update(p, _dt, t) {
          const r = 7 + Math.sin(t * Math.PI) * 18;
          const a = a0 + t * 5.2;
          p.x = x + t * 52 + Math.cos(a) * r;
          p.y = y - 8 + Math.sin(a) * r * 0.65;
          trace(p, p.x, p.y, 14);
        },
        draw(c, p, t) {
          const al = Math.sin(t * Math.PI);
          for (let k = 1; k < p.trail!.length; k++) {
            const f = k / p.trail!.length;
            c.globalAlpha = f * al * 0.65;
            c.strokeStyle = k > p.trail!.length - 4 ? hi : col;
            c.lineWidth = f * 3.8;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(p.trail![k - 1]![0], p.trail![k - 1]![1]);
            c.lineTo(p.trail![k]![0], p.trail![k]![1]);
            c.stroke();
          }
        },
      });
    }
    return;
  }

  // Harry Potter (Marauder's Map): antique parchment scroll banner + detailed inked shoe prints marching across the row
  if (id === 'footsteps') {
    const span = Math.max(26, Math.min(rowWidth - 8, 260));
    const steps = Math.max(6, Math.min(9, Math.round(span / 18)));
    const ink = light ? '#5c3d28' : '#e6cfa8';
    // Antique curled parchment banner ribbon floating ahead of the footsteps
    addP({
      life: 1.08,
      draw(c, _p, t) {
        const prog = Math.min(1, t / 0.72);
        const bx = x + Math.min(ctx.maxSpan - 14, 32 + prog * Math.max(0, span - 36));
        const by = y - 17;
        const alpha = smoothStep(1 - t, 0.28) * 0.94;
        c.globalAlpha = smoothStep(t, 0.16) * alpha;
        c.save();
        c.translate(bx, by);
        c.fillStyle = '#f5e6c8';
        c.strokeStyle = '#7c5333';
        c.lineWidth = 0.9;
        c.beginPath();
        c.moveTo(-31, -6.5);
        c.quadraticCurveTo(0, -9, 31, -6.5);
        c.lineTo(28, 0);
        c.lineTo(31, 6.5);
        c.quadraticCurveTo(0, 5, -31, 6.5);
        c.lineTo(-28, 0);
        c.closePath();
        c.fill();
        c.stroke();
        c.fillStyle = '#5c3d28';
        c.font = 'italic 700 9.5px Georgia, serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('MANAGED', 0, -0.6, 52);
        c.restore();
      },
    });
    for (let i = 0; i < steps; i++) {
      const px = x + 14 + (i / (steps - 1)) * (span - 14);
      const isLeft = i % 2 === 0;
      const py = y + (isLeft ? -4.2 : 4.2);
      addP({
        life: 0.74,
        delay: 0.72 * 1.08 * i / (steps - 1),
        draw(c, _p, t) {
          const appear = Math.min(1, t / 0.14);
          const alpha = t < 0.55 ? 0.9 * appear : ((1 - t) / 0.45) * 0.9;
          c.globalAlpha = alpha;
          c.save();
          c.translate(px, py);
          c.rotate((isLeft ? -1 : 1) * (0.1 + 0.17 * (1 - appear)));
          c.fillStyle = ink;
          // Separate rounded boot heel
          c.beginPath();
          c.roundRect(-5.2, -1.7, 3.2, 3.4, 1.3);
          c.fill();
          // Curved arched boot sole tapering toward toe
          c.beginPath();
          c.moveTo(-1.0, -1.5);
          c.bezierCurveTo(1.8, -2.5, 5.2, -2.0, 5.8, 0);
          c.bezierCurveTo(5.2, 2.0, 1.8, 2.4, -1.0, 1.5);
          c.closePath();
          c.fill();
          c.restore();
        },
      });
    }
    return;
  }

  if (id === 'runes') {
    fx.arc('iris', 0.1, 0.73, x, y, 25, 25, -1.57, 5.28);
    fx.arc('gold', 0.24, 0.66, x, y, 25, 25, -1.57, -4.24);
    // Mystical Doctor-Strange / Eldritch rotating double rune mandala with glowing violet-gold sacred geometry!
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.16) * smoothStep(1 - t, 0.22);
        const r = 21 * (0.65 + 0.35 * Math.min(1, t / 0.22));
        c.globalAlpha = env * 0.96;
        c.translate(x, y);
        // Mystical radial arcane glow
        const ag = c.createRadialGradient(0, 0, 2, 0, 0, r * 1.35);
        ag.addColorStop(0, 'rgba(168, 85, 247, 0.38)');
        ag.addColorStop(0.65, 'rgba(245, 158, 11, 0.24)');
        ag.addColorStop(1, 'rgba(168, 85, 247, 0)');
        c.fillStyle = ag;
        c.beginPath();
        c.arc(0, 0, r * 1.35, 0, Math.PI * 2);
        c.fill();

        const pri = light ? '#7c3aed' : '#c084fc';
        const gold = '#f59e0b';
        // Outer rotating double ring with arcane rune ticks around the rim
        c.save();
        c.rotate(t * 2.1);
        c.strokeStyle = pri;
        c.lineWidth = 1.6;
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.stroke();
        c.strokeStyle = gold;
        c.lineWidth = 1.0;
        c.beginPath();
        c.arc(0, 0, r * 0.82, 0, Math.PI * 2);
        c.stroke();
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          c.strokeStyle = i % 2 === 0 ? gold : pri;
          c.lineWidth = 1.25;
          c.beginPath();
          c.moveTo(Math.cos(a) * r * 0.84, Math.sin(a) * r * 0.84);
          c.lineTo(Math.cos(a) * r * 0.98, Math.sin(a) * r * 0.98);
          c.stroke();
        }
        // Sacred hexagram inside
        c.strokeStyle = pri;
        c.lineWidth = 1.3;
        for (const offset of [0, Math.PI]) {
          c.beginPath();
          for (let k = 0; k < 3; k++) {
            const a = offset + (k / 3) * Math.PI * 2;
            const px = Math.cos(a) * r * 0.8;
            const py = Math.sin(a) * r * 0.8;
            if (k === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.closePath();
          c.stroke();
        }
        c.restore();

        // Counter-rotating inner golden diamond square
        c.save();
        c.rotate(-t * 3.0);
        c.strokeStyle = '#fde047';
        c.lineWidth = 1.1;
        c.strokeRect(-r * 0.36, -r * 0.36, r * 0.72, r * 0.72);
        c.restore();
      },
    });
    // Rising arcane violet-gold sparks
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      addP({
        life: rnd(0.55, 0.88),
        delay: rnd(0, 0.16),
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI);
          c.fillStyle = i % 2 === 0 ? '#fde047' : '#c084fc';
          drawStar4(c, x + Math.cos(a + t) * (15 + t * 10), y + Math.sin(a + t) * (15 + t * 10) - t * 8, 3.2, 0.9);
          c.fill();
        },
      });
    }
    return;
  }

  // Friendly ghost: glowing translucent cheerful ghost waving with rosy cheeks & soft ectoplasm halo
  if (id === 'ghost') {
    const lift = fitRise(ctx, 54, 23);
    addP({
      life: 1.15,
      draw(c, _p, t) {
        const gx = x + Math.sin(t * 8.5) * 11;
        const gy = y - 6 - t * lift - Math.sin(t * 12) * 3.5;
        const tilt = Math.cos(t * 8.5 - 0.38) * 0.17;
        const alpha = smoothStep(1 - t, 0.24) * 0.96;
        c.globalAlpha = smoothStep(t, 0.19) * alpha;
        c.save();
        c.translate(gx, gy);
        c.rotate(tilt);

        // Soft glowing ethereal aura behind ghost
        const halo = c.createRadialGradient(0, 0, 2, 0, 0, 18);
        halo.addColorStop(0, light ? 'rgba(147, 197, 253, 0.45)' : 'rgba(224, 242, 254, 0.48)');
        halo.addColorStop(1, 'rgba(147, 197, 253, 0)');
        c.fillStyle = halo;
        c.beginPath();
        c.arc(0, 0, 18, 0, Math.PI * 2);
        c.fill();

        // Translucent pearlescent ghost sheet with wavy floating bottom hem
        const gg = c.createRadialGradient(-3, -6, 1, 0, 0, 14);
        gg.addColorStop(0, '#ffffff');
        gg.addColorStop(0.65, '#f1f5f9');
        gg.addColorStop(1, '#cbd5e1');
        c.fillStyle = gg;
        c.strokeStyle = light ? '#475569' : '#e2e8f0';
        c.lineWidth = 1.3;
        const wave = Math.sin(t * 18) * 1.4;
        c.beginPath();
        c.arc(0, -4, 9.6, Math.PI, 0);
        // Tiny waving right arm
        c.quadraticCurveTo(13, -1 + wave, 11, 2.5);
        c.lineTo(9.4, 8.2);
        c.quadraticCurveTo(6, 5.2 + wave * 0.5, 3, 8.6);
        c.quadraticCurveTo(0, 5.2 - wave * 0.5, -3, 8.6);
        c.quadraticCurveTo(-6, 5.2 + wave * 0.5, -9.4, 8.2);
        c.lineTo(-11, 2.5);
        c.quadraticCurveTo(-13, -1 - wave, -9.6, -4);
        c.closePath();
        c.fill();
        c.stroke();

        // Cheerful glossy eyes, tiny rosy cheeks & happy smile
        c.fillStyle = '#0f172a';
        c.beginPath();
        c.ellipse(-3.1, -4.4, 1.45, 1.9, 0, 0, Math.PI * 2);
        c.ellipse(3.1, -4.4, 1.45, 1.9, 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(-3.5, -5.0, 0.55, 0, Math.PI * 2);
        c.arc(2.7, -5.0, 0.55, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = 'rgba(244, 114, 182, 0.55)';
        c.beginPath();
        c.ellipse(-5.4, -2.0, 1.8, 1.1, 0, 0, Math.PI * 2);
        c.ellipse(5.4, -2.0, 1.8, 1.1, 0, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#334155';
        c.lineWidth = 1.3;
        c.lineCap = 'round';
        c.beginPath();
        c.arc(0, -1.8, 2.0, 0.2, Math.PI - 0.2);
        c.stroke();
        c.restore();
      },
    });
    return;
  }

  // Tarot flip: ornate gilded obsidian tarot card flipping 180deg in 3D over the checkbox to reveal an illuminated Sun card!
  if (id === 'tarot') {
    fx.shine('gold', 0.38, x + 10, y - 30, 5.3, 0.4);
    addP({
      life: 1.08,
      draw(c, _p, t) {
        const flip = Math.cos(smoothStep(t, 0.57) * Math.PI);
        const sx = Math.hypot(0.075, flip);
        const revealed = flip <= 0;
        const alpha = smoothStep(1 - t, 0.22) * 0.98;
        const cy = y - 10 - Math.sin(t * Math.PI) * 8;
        c.globalAlpha = smoothStep(t, 0.13) * alpha;

        // Warm mystical gold halo once The Sun face is revealed!
        if (revealed) {
          const halo = c.createRadialGradient(x, cy, 2, x, cy, 24);
          halo.addColorStop(0, 'rgba(250, 204, 21, ' + (0.55 * smoothStep(-flip, 0.75)) + ')');
          halo.addColorStop(1, 'rgba(250, 204, 21, 0)');
          c.fillStyle = halo;
          c.beginPath();
          c.arc(x, cy, 24, 0, Math.PI * 2);
          c.fill();
        }

        c.save();
        c.translate(x, cy);
        c.scale(sx, 1);

        // Ornate card body: midnight indigo back vs warm ivory-gold illuminated Sun front
        const bg = c.createLinearGradient(0, -15, 0, 15);
        if (!revealed) {
          bg.addColorStop(0, '#1e1b4b');
          bg.addColorStop(1, '#09090b');
        } else {
          bg.addColorStop(0, '#312e81');
          bg.addColorStop(0.5, '#1e1b4b');
          bg.addColorStop(1, '#451a03');
        }
        c.fillStyle = bg;
        c.strokeStyle = '#facc15';
        c.lineWidth = 1.6;
        c.beginPath();
        c.roundRect(-10.5, -15.5, 21, 31, 2.6);
        c.fill();
        c.stroke();

        // Inner gilded filigree border + corner dots
        c.strokeStyle = '#fde047';
        c.lineWidth = 0.75;
        c.strokeRect(-8, -13, 16, 26);
        c.fillStyle = '#fde047';
        for (const [cx0, cy0] of [[-6.8, -11.8], [6.8, -11.8], [-6.8, 11.8], [6.8, 11.8]] as const) {
          c.beginPath();
          c.arc(cx0, cy0, 0.8, 0, Math.PI * 2);
          c.fill();
        }

        if (!revealed) {
          // Mystical crescent moon + twinkling stars on card back
          c.fillStyle = '#fde047';
          c.beginPath();
          c.arc(0, 0, 4.6, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#1e1b4b';
          c.beginPath();
          c.arc(2.1, -0.6, 3.8, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#fef08a';
          drawStar4(c, 3.5, -6.8, 2.2, 0.6);
          c.fill();
          drawStar4(c, -3.5, 6.8, 2.0, 0.6);
          c.fill();
        } else {
          // Radiant 12-ray golden Sun face (The Sun XIX)
          c.strokeStyle = '#facc15';
          c.lineWidth = 1.1;
          for (let r = 0; r < 12; r++) {
            const a = (r / 12) * Math.PI * 2 + t * 0.6;
            const rOut = r % 2 === 0 ? 7.6 : 5.8;
            c.beginPath();
            c.moveTo(Math.cos(a) * 3.6, Math.sin(a) * 3.6 - 1);
            c.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut - 1);
            c.stroke();
          }
          const sunG = c.createRadialGradient(-1, -2, 0.5, 0, -1, 4.2);
          sunG.addColorStop(0, '#fffbeb');
          sunG.addColorStop(0.55, '#facc15');
          sunG.addColorStop(1, '#d97706');
          c.fillStyle = sunG;
          c.beginPath();
          c.arc(0, -1, 4.0, 0, Math.PI * 2);
          c.fill();
          // Roman numeral XIX bar at bottom
          c.fillStyle = '#fde047';
          c.font = '700 4.6px Georgia, serif';
          c.textAlign = 'center';
          c.fillText('XIX', 0, 10.6);
        }
        c.restore();
      },
    });
    return;
  }

  // Back to the Future: DMC-12 DeLorean Time Machine (Mr. Fusion, rear vents, flux bands, turbine wheels) hitting 88 MPH!
  if (id === 'delorean88') {
    const span = Math.max(44, Math.min(rowWidth - 6, 260));
    addP({
      life: 1.2,
      draw(c, _p, t) {
        // Accelerate smoothly to 88 MPH, flash into time at t = 0.56, leave blazing twin fire trails
        const jumpT = 0.56;
        const carProg = Math.min(1, t / jumpT);
        const carX = x + 12 + (span - 12) * Math.pow(carProg, 1.25);
        const fireFade = smoothStep(t, 0.105) * smoothStep(1 - t, 0.28);
        c.globalAlpha = fireFade;

        // Twin blazing flaming tire tracks laid down behind the rear wheels
        const trackEnd = Math.min(x + span, carX - 10);
        if (trackEnd > x + 6) {
          for (const dy of [4.2, 7.4]) {
            // Outer fiery orange heat bloom
            const outerG = c.createLinearGradient(x, y + dy, trackEnd, y + dy);
            outerG.addColorStop(0, 'rgba(220, 38, 38, 0.15)');
            outerG.addColorStop(0.35, 'rgba(249, 115, 22, 0.85)');
            outerG.addColorStop(0.85, '#facc15');
            outerG.addColorStop(1, '#ffffff');
            c.strokeStyle = outerG;
            c.lineWidth = 3.2;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(x + 4, y + dy);
            c.lineTo(trackEnd, y + dy);
            c.stroke();

            // White-hot inner fire core
            c.strokeStyle = 'rgba(255, 251, 235, 0.85)';
            c.lineWidth = 1.1;
            c.stroke();

            // Organic dancing multi-toned flame licks along the burning tire tracks
            const count = Math.floor((trackEnd - x - 4) / 7);
            for (let k = 0; k < count; k++) {
              const fx = x + 8 + k * 7;
              const sway = Math.sin(t * 32 + k * 1.7 + dy) * 1.8;
              const fh = 4.2 + Math.abs(Math.sin(t * 26 + k * 2.3 + dy)) * 4.2;
              c.fillStyle = k % 2 === 0 ? 'rgba(249, 115, 22, 0.85)' : 'rgba(250, 204, 21, 0.9)';
              c.beginPath();
              c.moveTo(fx - 2.2, y + dy);
              c.quadraticCurveTo(fx + sway * 0.5, y + dy - fh, fx + 2.2, y + dy);
              c.closePath();
              c.fill();
            }
          }
        }

        // Authentic brushed-stainless DeLorean DMC-12 Time Machine in side profile until 88 MPH flash!
        if (t < jumpT) {
          const charge = Math.max(0, (t - 0.15) / (jumpT - 0.15));
          c.save();
          c.globalAlpha = fireFade * (1 - smoothStep(t - jumpT + 0.1, 0.1));
          c.translate(carX, y);

          // Ground shadow underneath the DeLorean
          c.fillStyle = 'rgba(15, 23, 42, 0.25)';
          c.beginPath();
          c.ellipse(0, 7.6, 20, 2, 0, 0, Math.PI * 2);
          c.fill();

          // White "Mr. Fusion" reactor cylinder perched on the rear deck
          c.fillStyle = '#f8fafc';
          c.strokeStyle = '#475569';
          c.lineWidth = 0.7;
          c.beginPath();
          c.moveTo(-11.5, -6.2);
          c.lineTo(-10.6, -11.4);
          c.lineTo(-7.8, -11.4);
          c.lineTo(-7.0, -6.2);
          c.closePath();
          c.fill();
          c.stroke();
          // Black base collar of Mr. Fusion
          c.fillStyle = '#1e293b';
          c.fillRect(-11.6, -7.2, 4.8, 1.5);

          // Iconic twin angled black rear nuclear thruster exhaust vents!
          c.fillStyle = '#1e293b';
          c.strokeStyle = '#0f172a';
          c.lineWidth = 0.75;
          c.beginPath();
          c.moveTo(-21.2, -0.8);
          c.lineTo(-19.5, -8.2);
          c.lineTo(-13.2, -6.6);
          c.lineTo(-11.8, -2.5);
          c.closePath();
          c.fill();
          c.stroke();
          // Horizontal exhaust louvers on the black rear vents
          c.strokeStyle = '#475569';
          c.lineWidth = 0.6;
          for (const vy of [-6.4, -4.6, -2.8]) {
            c.beginPath();
            c.moveTo(-20.0, vy);
            c.lineTo(-14.2, vy + 0.8);
            c.stroke();
          }

          // Low angular Giugiaro brushed-stainless steel DMC-12 wedge body
          const metalG = c.createLinearGradient(0, -7, 0, 5);
          metalG.addColorStop(0, '#f1f5f9');
          metalG.addColorStop(0.45, '#cbd5e1');
          metalG.addColorStop(0.75, '#94a3b8');
          metalG.addColorStop(1, '#64748b');
          c.fillStyle = metalG;
          c.strokeStyle = '#334155';
          c.lineWidth = 0.85;
          c.beginPath();
          c.moveTo(-20.5, 4.2); // rear lower bumper
          c.lineTo(-21.2, -0.8); // rear tail fascia
          c.lineTo(-11.8, -2.5); // rear deck
          c.lineTo(-6.2, -7.2); // rear roof pillar
          c.lineTo(2.4, -7.2); // flat gullwing roofline
          c.lineTo(10.8, -2.3); // sharply raked windshield
          c.lineTo(20.6, -0.6); // long sleek wedge hood
          c.lineTo(21.4, 2.2); // front bumper nose
          c.lineTo(19.6, 4.4); // front chin spoiler
          c.closePath();
          c.fill();
          c.stroke();

          // Dark raked cabin glass & side window (gullwing door silhouette)
          c.fillStyle = '#1e293b';
          c.beginPath();
          c.moveTo(-3.4, -6.1);
          c.lineTo(2.0, -6.1);
          c.lineTo(9.4, -2.1);
          c.lineTo(-2.4, -2.1);
          c.closePath();
          c.fill();
          // Crisp windshield reflection streak
          c.strokeStyle = 'rgba(224, 242, 254, 0.55)';
          c.lineWidth = 0.8;
          c.beginPath();
          c.moveTo(2.6, -5.6);
          c.lineTo(7.8, -2.6);
          c.stroke();

          // Signature black DeLorean body side trim molding + lower dark rocker panel
          c.fillStyle = '#1e293b';
          c.fillRect(-19.5, 1.0, 39.2, 1.15);
          c.fillStyle = '#334155';
          c.fillRect(-19.8, 3.4, 39.0, 1.2);

          // Rear amber taillight + glowing front headlights
          c.fillStyle = '#ef4444';
          c.fillRect(-21.2, -0.5, 1.8, 1.8);
          c.fillStyle = '#fef9c3';
          c.fillRect(19.8, -0.1, 1.8, 1.6);

          // Glowing cyan-blue flux capacitor band wrapping around the rear quarter & front nose!
          c.strokeStyle = '#38bdf8';
          c.lineWidth = 1.5;
          c.beginPath();
          c.moveTo(-17.8, 3.8);
          c.lineTo(-10.8, 3.8);
          c.quadraticCurveTo(-8.8, -1.8, -5.2, -2.0);
          c.lineTo(-4.0, -5.8);
          c.stroke();
          // Glowing cyan flux headlight aura as speed approaches 88 MPH
          if (charge > 0.2) {
            const glow = c.createRadialGradient(21, 0.8, 0.5, 21, 0.8, 8 * charge);
            glow.addColorStop(0, '#ffffff');
            glow.addColorStop(0.5, 'rgba(56, 189, 248, 0.8)');
            glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
            c.fillStyle = glow;
            c.beginPath();
            c.arc(21, 0.8, 8 * charge, 0, Math.PI * 2);
            c.fill();
          }

          // Iconic spoked DeLorean turbine alloy wheels (rear slightly larger than front!)
          for (const [wx, wr] of [[-12.2, 4.1], [12.4, 3.7]] as const) {
            c.fillStyle = '#0f172a';
            c.beginPath();
            c.arc(wx, 4.1, wr, 0, Math.PI * 2);
            c.fill();
            c.fillStyle = '#cbd5e1';
            c.beginPath();
            c.arc(wx, 4.1, wr * 0.62, 0, Math.PI * 2);
            c.fill();
            // Spinning spokes
            c.strokeStyle = '#475569';
            c.lineWidth = 0.6;
            for (let s = 0; s < 4; s++) {
              const sa = (s * Math.PI) / 4 + t * 42;
              c.beginPath();
              c.moveTo(wx - Math.cos(sa) * wr * 0.58, 4.1 - Math.sin(sa) * wr * 0.58);
              c.lineTo(wx + Math.cos(sa) * wr * 0.58, 4.1 + Math.sin(sa) * wr * 0.58);
              c.stroke();
            }
          }

          // Crackling electric-blue flux arcs dancing around the stainless chassis!
          if (charge > 0.15) {
            c.strokeStyle = '#7dd3fc';
            c.lineWidth = 1.15;
            for (let a = 0; a < 3; a++) {
              const ox = -14 + a * 14 + Math.sin(t * 45 + a) * 3;
              const oy = -6 + (a % 2) * 3;
              c.beginPath();
              c.moveTo(ox, oy);
              c.lineTo(ox + 4, oy - 3.5);
              c.lineTo(ox + 8, oy + 1.5);
              c.stroke();
            }
          }
          c.restore();
        }
        if (t > jumpT - 0.08 && t < jumpT + 0.22) {
          // 88 MPH blazing blue-white temporal jump flash + ring!
          const ft = Math.max(0, (t - jumpT) / 0.22);
          const fx = x + span;
          c.save();
          c.globalAlpha = smoothStep(t - jumpT + 0.08, 0.08) * (1 - ft);
          const fg = c.createRadialGradient(fx, y, 1, fx, y, 26 * ft + 6);
          fg.addColorStop(0, '#ffffff');
          fg.addColorStop(0.4, 'rgba(56, 189, 248, 0.92)');
          fg.addColorStop(1, 'rgba(56, 189, 248, 0)');
          c.fillStyle = fg;
          c.beginPath();
          c.arc(fx, y, 26 * ft + 6, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#ffffff';
          drawStar4(c, fx, y, 20 * (1 - ft * 0.5), 3);
          c.fill();
          c.restore();
        }
      },
    });
    return;
  }

  // Ghostbusters: crackling proton stream ensnares glowing green Slimer ghost & yanks it into a snapping trap
  if (id === 'protonTrap') {
    const span = Math.max(36, Math.min(rowWidth - 6, 200));
    const trapX = x + span * 0.78;
    const trapY = y + 7;
    addP({
      life: 1.2,
      draw(c, _p, t) {
        const alpha = smoothStep(t, 0.12) * (1 - smoothStep(t - 0.82, 0.18));
        c.globalAlpha = alpha;

        // Ghost wriggles above trap (0..0.38), then stretches & gets yanked into the containment beam (0.38..0.72)
        const pull = t < 0.38 ? 0 : Math.min(1, (t - 0.38) / 0.34);
        const pullEase = smoothStep(pull * pull, 1);
        const gx = trapX + Math.sin(t * 24) * (1 - pullEase) * 5.5;
        const gy = (y - 16) * (1 - pullEase) + (trapY - 3) * pullEase + Math.cos(t * 16) * (1 - pullEase) * 2.2;

        // Twin-door yellow/black Ghostbusters containment trap with hinged doors & light cone
        const trapOpen = t > 0.22 && t < 0.74;
        const doorAngle =
          t < 0.22 ? 0
            : t < 0.3 ? ((t - 0.22) / 0.08) * 1.15
              : t < 0.68 ? 1.15
                : t < 0.76 ? (1 - (t - 0.68) / 0.08) * 1.15
                  : 0;

        c.save();
        c.translate(trapX, trapY);

        // Conical containment light beam + rising capture rings while trap is open
        if (trapOpen) {
          const conePulse = Math.sin(doorAngle) * (0.84 + Math.sin(t * 21) * 0.16);
          const coneG = c.createLinearGradient(0, -3, 0, -27);
          coneG.addColorStop(0, `rgba(255, 255, 255, ${0.85 * conePulse})`);
          coneG.addColorStop(0.35, `rgba(56, 189, 248, ${0.52 * conePulse})`);
          coneG.addColorStop(0.75, `rgba(250, 204, 21, ${0.26 * conePulse})`);
          coneG.addColorStop(1, 'rgba(74, 222, 128, 0)');
          c.fillStyle = coneG;
          c.beginPath();
          c.moveTo(-6.5, -3.5);
          c.lineTo(-15.5, -27);
          c.lineTo(15.5, -27);
          c.lineTo(6.5, -3.5);
          c.closePath();
          c.fill();
        }

        // Metallic trap chassis
        c.fillStyle = '#1e293b';
        c.strokeStyle = '#0f172a';
        c.lineWidth = 1;
        c.beginPath();
        c.roundRect(-11, -3.5, 22, 6.5, 1.5);
        c.fill();
        c.stroke();

        // Yellow-and-black diagonal hazard stripes clipped to chassis
        c.save();
        c.beginPath();
        c.roundRect(-10.2, -2.8, 20.4, 5.1, 1);
        c.clip();
        c.fillStyle = '#facc15';
        for (let s = -14; s <= 14; s += 5.2) {
          c.beginPath();
          c.moveTo(s, -3);
          c.lineTo(s + 2.5, -3);
          c.lineTo(s + 0.3, 3);
          c.lineTo(s - 2.2, 3);
          c.closePath();
          c.fill();
        }
        c.restore();

        // Hinged twin trap doors swinging open
        for (const sgn of [-1, 1] as const) {
          c.save();
          c.translate(sgn * 7.5, -3.5);
          c.rotate(sgn * doorAngle);
          c.fillStyle = '#334155';
          c.strokeStyle = '#facc15';
          c.lineWidth = 0.85;
          c.fillRect(sgn === -1 ? 0 : -7.5, -1.6, 7.5, 1.8);
          c.strokeRect(sgn === -1 ? 0 : -7.5, -1.6, 7.5, 1.8);
          c.restore();
        }

        // Status LED (blinking amber while trapping, bright green once caught!)
        if (t >= 0.74) {
          c.fillStyle = '#4ade80';
          c.beginPath();
          c.arc(7.5, 0, 1.7, 0, Math.PI * 2);
          c.fill();
          // Steam puff after doors slam shut
          const st = (t - 0.74) / 0.26;
          c.globalAlpha = alpha * (1 - st) * 0.6;
          c.fillStyle = '#e2e8f0';
          for (const sx of [-6, 0, 6]) {
            c.beginPath();
            c.arc(sx * (1 + st * 0.9), -5 - st * 8, 2.4 + st * 2.5, 0, Math.PI * 2);
            c.fill();
          }
          c.globalAlpha = alpha;
        }
        c.restore();

        // Crackling orange plasma + electric blue writhing proton stream from checkbox to ghost
        if (t < 0.7) {
          c.globalAlpha = alpha * (1 - smoothStep(t - 0.61, 0.09));
          for (const [col, w, freq, amp] of [
            ['rgba(249, 115, 22, 0.38)', 5.2, 16, 4.5],
            ['#f97316', 2.4, 20, 4.8],
            ['#fef08a', 1.1, 20, 4.8],
            ['#38bdf8', 1.35, 34, 6.2],
          ] as const) {
            c.strokeStyle = col;
            c.lineWidth = w;
            c.lineCap = 'round';
            c.beginPath();
            for (let i = 0; i <= 16; i++) {
              const f = i / 16;
              const px = x + (gx - x) * f;
              const py = y + (gy - y) * f + Math.sin(f * Math.PI) * Math.sin(f * 11 - t * freq) * amp;
              if (i === 0) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.stroke();
          }
        }

        // Glowing translucent neon-green Slimer-style ghost wriggling & stretching into the trap
        if (pull < 0.97) {
          const sx = 1 - pullEase * 0.78;
          const sy = 1 + Math.sin(pull * Math.PI) * 0.45 - pullEase * 0.65;
          c.save();
          c.globalAlpha = alpha * (1 - smoothStep(pull - 0.72, 0.25));
          c.translate(gx, gy);
          c.scale(sx, Math.max(0.15, sy));

          // Ectoplasm outer glow
          const glow = c.createRadialGradient(0, 0, 2, 0, 0, 12);
          glow.addColorStop(0, 'rgba(134, 239, 172, 0.62)');
          glow.addColorStop(1, 'rgba(74, 222, 128, 0)');
          c.fillStyle = glow;
          c.beginPath();
          c.arc(0, 0, 12, 0, Math.PI * 2);
          c.fill();

          // Chubby glowing green spook body
          const gg = c.createRadialGradient(-2, -3, 1, 0, 0, 9);
          gg.addColorStop(0, '#bbf7d0');
          gg.addColorStop(0.55, '#4ade80');
          gg.addColorStop(1, '#16a34a');
          c.fillStyle = gg;
          c.strokeStyle = '#14532d';
          c.lineWidth = 0.9;
          c.beginPath();
          c.arc(0, -1.5, 7.2, Math.PI, 0);
          c.lineTo(7.4, 5.2);
          c.quadraticCurveTo(3.5, 2.4, 0, 5.4);
          c.quadraticCurveTo(-3.5, 2.4, -7.4, 5.2);
          c.closePath();
          c.fill();
          c.stroke();

          // Goofy glowing eyes & open shocked mouth
          c.fillStyle = '#fef08a';
          c.beginPath();
          c.arc(-2.4, -2.4, 1.5, 0, Math.PI * 2);
          c.arc(2.4, -2.4, 1.5, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#14532d';
          c.beginPath();
          c.arc(-2.2, -2.4, 0.75, 0, Math.PI * 2);
          c.arc(2.2, -2.4, 0.75, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#881337';
          c.beginPath();
          c.ellipse(0, 1.1, 2.4, 1.5, 0, 0, Math.PI * 2);
          c.fill();

          // Snare spark ring wrapping around the ghost
          if (t < 0.66) {
            c.strokeStyle = '#fb923c';
            c.lineWidth = 1.2;
            c.beginPath();
            c.ellipse(0, 0, 8.2, 3.2, Math.sin(t * 24) * 0.4, 0, Math.PI * 2);
            c.stroke();
          }
          c.restore();
        }
      },
    });
    return;
  }

  // Lord of the Rings: The One Ring - heavy 3D sculpted 24k gold band with visible inner
  // wall, mirror specular rims, and fiery flowing Tengwar calligraphy igniting across both faces!
  if (id === 'oneRing') {
    const drawTengwarArc = (
      c: CanvasRenderingContext2D,
      rx: number,
      ry: number,
      yOff: number,
      aStart: number,
      aEnd: number,
      reveal: number,
      phaseShift: number,
    ) => {
      const glyphs = 9;
      const limit = aStart + (aEnd - aStart) * reveal;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      for (let i = 0; i < glyphs; i++) {
        const f = (i + 0.5) / glyphs;
        const a = aStart + f * (aEnd - aStart);
        if (a > limit) break;
        const gx = Math.cos(a) * rx;
        const gy = yOff + Math.sin(a) * ry;
        const tang = Math.atan2(Math.cos(a) * ry, -Math.sin(a) * rx);
        const h = 2.15 + ((i + Math.floor(phaseShift)) % 3) * 0.45;
        c.save();
        c.translate(gx, gy);
        c.rotate(tang);
        // Flowing calligraphic Tengwar stem + curved loop + accent dot
        c.beginPath();
        c.moveTo(-1.3, h * 0.55);
        c.quadraticCurveTo(-0.5, -h * 0.9, 0.35, -h * 0.55);
        c.quadraticCurveTo(1.25, -h * 0.15, 0.4, h * 0.5);
        c.quadraticCurveTo(1.1, h * 0.72, 1.55, 0.1);
        c.stroke();
        // Tiny Tengwar tehta diacritic flick above/below alternating glyphs
        if (i % 2 === 0) {
          c.beginPath();
          c.arc(0.1, -h * 0.85, 0.38, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
      }
    };

    addP({
      life: 1.28,
      draw(c, _p, t) {
        const rise = 1 - Math.pow(1 - Math.min(1, t / 0.32), 2.3);
        const alpha = smoothStep(1 - t, 0.2);
        const tiltWave = Math.sin(t * 3.4) * 0.14;
        const rx = 14.2;
        const ry = 7.4 + Math.sin(t * 3.1) * 1.4;
        const bandH = 6.2; // heavy 3D cylindrical band thickness!
        const ringY = y - 13 * rise - Math.sin(t * Math.PI) * 3;
        const fireHeat =
          t < 0.16 ? 0 : t < 0.76 ? Math.min(1, (t - 0.16) / 0.22) : Math.max(0, (1 - t) / 0.24);
        const scriptReveal = Math.max(0, Math.min(1, (t - 0.16) / 0.42));

        c.save();
        c.globalAlpha = smoothStep(t, 0.135) * alpha;

        // 1. Warm Mount Doom fiery furnace aura behind the Ring
        const auraR = Math.max(2, 24 + 5 * fireHeat);
        const glow = c.createRadialGradient(x, ringY, 4, x, ringY, auraR);
        glow.addColorStop(0, `rgba(255, 237, 213, ${0.35 * fireHeat})`);
        glow.addColorStop(0.45, `rgba(234, 88, 12, ${0.34 * fireHeat})`);
        glow.addColorStop(0.78, `rgba(154, 52, 18, ${0.14 * fireHeat})`);
        glow.addColorStop(1, 'rgba(154, 52, 18, 0)');
        c.fillStyle = glow;
        c.beginPath();
        c.arc(x, ringY, auraR, 0, Math.PI * 2);
        c.fill();

        c.translate(x, ringY);
        c.rotate(-0.24 + tiltWave);

        // 2. INNER CURVED GOLD WALL (upper half of the cylindrical band visible inside the Ring)
        const innerGrad = c.createLinearGradient(-rx, -ry, rx, -ry);
        innerGrad.addColorStop(0, '#3b1804');
        innerGrad.addColorStop(0.24, '#92400e');
        innerGrad.addColorStop(0.48, '#d97706');
        innerGrad.addColorStop(0.68, '#fef08a');
        innerGrad.addColorStop(0.86, '#78350f');
        innerGrad.addColorStop(1, '#291002');
        c.fillStyle = innerGrad;
        c.beginPath();
        c.ellipse(0, -bandH * 0.46, rx, ry, 0, Math.PI, Math.PI * 2);
        c.ellipse(0, bandH * 0.46, rx, ry, 0, Math.PI * 2, Math.PI, true);
        c.closePath();
        c.fill();

        // Dark depth rim shadow along the inner curve
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.85;
        c.beginPath();
        c.ellipse(0, -bandH * 0.46, rx, ry, 0, Math.PI, Math.PI * 2);
        c.stroke();

        // Fiery Tengwar script glowing along the shadowed INNER gold wall!
        if (fireHeat > 0.02) {
          c.save();
          c.globalAlpha = alpha * fireHeat * 0.92;
          c.strokeStyle = '#ff6b00';
          c.fillStyle = '#ff6b00';
          c.lineWidth = 1.45;
          drawTengwarArc(c, rx * 0.92, ry * 0.9, -0.3, Math.PI * 1.12, Math.PI * 1.88, scriptReveal, 0);
          c.strokeStyle = '#fef08a';
          c.fillStyle = '#fef08a';
          c.lineWidth = 0.65;
          drawTengwarArc(c, rx * 0.92, ry * 0.9, -0.3, Math.PI * 1.12, Math.PI * 1.88, scriptReveal, 0);
          c.restore();
        }

        // 3. OUTER SCULPTED 3D GOLD FACE (lower curved front cylinder of the Ring)
        const sheenShift = Math.sin(t * 4.5) * 0.14;
        const outerGrad = c.createLinearGradient(-rx, 0, rx, 0);
        outerGrad.addColorStop(0, '#451a03');
        outerGrad.addColorStop(Math.max(0.08, 0.22 + sheenShift), '#b45309');
        outerGrad.addColorStop(Math.max(0.2, 0.42 + sheenShift), '#facc15');
        outerGrad.addColorStop(Math.min(0.76, 0.54 + sheenShift), '#fffbeb');
        outerGrad.addColorStop(Math.min(0.88, 0.72 + sheenShift), '#d97706');
        outerGrad.addColorStop(1, '#3b1804');
        c.fillStyle = outerGrad;
        c.beginPath();
        c.ellipse(0, -bandH * 0.46, rx, ry, 0, 0, Math.PI);
        c.ellipse(0, bandH * 0.46, rx, ry, 0, Math.PI, 0, true);
        c.closePath();
        c.fill();

        // Rolled top & bottom polished gold bevel edges
        c.strokeStyle = '#fef9c3';
        c.lineWidth = 1.15;
        c.beginPath();
        c.ellipse(0, -bandH * 0.46, rx, ry, 0, 0.05, Math.PI - 0.05);
        c.stroke();

        c.strokeStyle = '#78350f';
        c.lineWidth = 1.05;
        c.beginPath();
        c.ellipse(0, bandH * 0.46, rx, ry, 0, 0, Math.PI);
        c.stroke();

        // Warm dark-bronze inner bezel line for extra metallic depth
        c.strokeStyle = 'rgba(254, 240, 138, 0.55)';
        c.lineWidth = 0.75;
        c.beginPath();
        c.ellipse(0, -bandH * 0.46, rx, ry, 0, Math.PI + 0.08, Math.PI * 2 - 0.08);
        c.stroke();

        // 4. Blazing fiery Tengwar inscription etched across the front outer gold face!
        if (fireHeat > 0.02) {
          c.save();
          c.globalAlpha = alpha * fireHeat;
          // Outer fiery orange ember glow behind the letters
          c.strokeStyle = '#ea580c';
          c.fillStyle = '#ea580c';
          c.lineWidth = 1.85;
          drawTengwarArc(c, rx * 0.96, ry * 0.95, 0.4, Math.PI * 0.1, Math.PI * 0.9, scriptReveal, 2);
          // White-gold incandescent calligraphy core
          c.strokeStyle = '#fffbeb';
          c.fillStyle = '#fffbeb';
          c.lineWidth = 0.78;
          drawTengwarArc(c, rx * 0.96, ry * 0.95, 0.4, Math.PI * 0.1, Math.PI * 0.9, scriptReveal, 2);
          c.restore();
        }

        // 5. Razor-sharp metallic diamond glint sweeping along the upper-left gold rim
        const glintAng = Math.PI * 1.1 + smoothStep(t - 0.12, 0.65) * 1.83;
        const glX = Math.cos(glintAng) * rx;
        const glY = -bandH * 0.46 + Math.sin(glintAng) * ry;
        const glSize = Math.max(0.4, 5.2 * Math.sin(t * Math.PI));
        c.fillStyle = '#ffffff';
        drawStar4(c, glX, glY, glSize, glSize * 0.24);
        c.fill();
        c.restore();
      },
    });

    // Delicate rising Mount Doom volcanic ember sparks orbiting the Ring
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      addP({
        life: rnd(0.75, 1.02),
        delay: 0.14 + i * 0.045,
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.92;
          c.fillStyle = i % 3 === 0 ? '#fffbeb' : i % 2 === 0 ? '#fb923c' : '#fde047';
          const px = x + Math.cos(a + t * 2.2) * (15 + t * 10);
          const py = y - 10 + Math.sin(a + t * 2.2) * 7 - t * 18;
          c.beginPath();
          c.arc(px, py, Math.max(0.4, 1.45 * (1 - t * 0.4)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Lord of the Rings: Barad-dûr (Eye of Sauron) - the checkbox becomes the blazing lidless
  // Eye framed between the twin obsidian horns of the Dark Tower, crackling with flame lightning
  // and unleashing a searing crimson-gold gaze beam that scorches across the task text!
  if (id === 'eyeOfSauron') {
    const span = Math.max(30, Math.min(rowWidth - 6, 260));
    const eyeY = y - 1.5;

    // Seismic Mordor rumble right as Sauron's gaze locks onto and scorches the text!
    addP({
      life: 0.34,
      draw() {},
      onEnd() {
        shakeElement(opts.rowEl);
      },
    });

    addP({
      life: 1.32,
      draw(c, _p, t) {
        const rise = t < 0.2 ? 1 - Math.pow(1 - t / 0.2, 2.2) : 1;
        const fade = smoothStep(1 - t, 0.2);
        const env = rise * fade;
        const gazeProg = t < 0.3 ? 0 : Math.min(1, (t - 0.3) / 0.28);
        const gazeEase = 1 - Math.pow(1 - gazeProg, 2.2);
        const gazeFade = t < 0.76 ? 1 : Math.max(0, 1 - (t - 0.76) / 0.24);
        const flicker = 0.9 + Math.sin(t * 29) * 0.1;

        c.save();
        c.globalAlpha = env;

        // 1. Dark smoky Mordor sky shroud behind the Eye (gives dramatic contrast on light & dark themes)
        const shroudR = Math.max(2, 26 * env);
        const sg = c.createRadialGradient(x, eyeY, 4, x, eyeY, shroudR);
        sg.addColorStop(0, `rgba(234, 88, 12, ${0.58 * flicker})`);
        sg.addColorStop(0.42, light ? 'rgba(41, 14, 10, 0.42)' : 'rgba(127, 29, 29, 0.45)');
        sg.addColorStop(0.78, light ? 'rgba(24, 14, 14, 0.16)' : 'rgba(15, 7, 7, 0.22)');
        sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        c.fillStyle = sg;
        c.beginPath();
        c.arc(x, eyeY, shroudR, 0, Math.PI * 2);
        c.fill();

        // 2. Searing crimson-gold gaze beam sweeping across the task text (auto-mirrors in Arabic RTL!)
        if (gazeProg > 0.01 && gazeFade > 0.01) {
          const beamStart = x + 6;
          const beamEnd = beamStart + span * gazeEase;
          const beamAlpha = gazeFade * (0.85 + 0.15 * flicker);

          // Wide fiery searchlight cone sweeping out from the Eye
          c.save();
          c.globalAlpha = env * beamAlpha;
          const coneGrad = c.createLinearGradient(beamStart, eyeY, beamEnd, y);
          coneGrad.addColorStop(0, 'rgba(254, 240, 138, 0.88)');
          coneGrad.addColorStop(0.35, 'rgba(249, 115, 22, 0.56)');
          coneGrad.addColorStop(0.82, 'rgba(220, 38, 38, 0.36)');
          coneGrad.addColorStop(1, 'rgba(185, 28, 28, 0)');
          c.fillStyle = coneGrad;
          c.beginPath();
          c.moveTo(beamStart, eyeY - 2.2);
          c.lineTo(beamEnd, y - 8.5 * gazeEase);
          c.lineTo(beamEnd, y + 8.5 * gazeEase);
          c.lineTo(beamStart, eyeY + 2.2);
          c.closePath();
          c.fill();

          // Concentrated searing red-gold laser-gaze core charring the text line
          const coreGrad = c.createLinearGradient(beamStart, y, beamEnd, y);
          coreGrad.addColorStop(0, '#fffbeb');
          coreGrad.addColorStop(0.3, '#fde047');
          coreGrad.addColorStop(0.75, '#ef4444');
          coreGrad.addColorStop(1, 'rgba(220, 38, 38, 0)');
          c.strokeStyle = coreGrad;
          c.lineWidth = Math.max(0.8, 3.2 * gazeFade * flicker);
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(beamStart, eyeY);
          c.lineTo(beamEnd, y);
          c.stroke();

          // Scorching fiery flare burning at the advancing tip of the gaze
          const tipR = Math.max(1, 11 * gazeFade * flicker);
          const tg = c.createRadialGradient(beamEnd, y, 0.5, beamEnd, y, tipR);
          tg.addColorStop(0, '#ffffff');
          tg.addColorStop(0.35, '#fde047');
          tg.addColorStop(0.75, 'rgba(220, 38, 38, 0.65)');
          tg.addColorStop(1, 'rgba(220, 38, 38, 0)');
          c.fillStyle = tg;
          c.beginPath();
          c.arc(beamEnd, y, tipR, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        // 3. Twin jagged obsidian-iron horns of Barad-dûr framing the left & right of the checkbox
        const baseY = y + 8.5;
        const hornTipY = y - 14.5 * rise;
        for (const side of [-1, 1] as const) {
          c.save();
          // Outer obsidian tower spire body
          const hg = c.createLinearGradient(x + side * 14, y, x + side * 7, y);
          hg.addColorStop(0, '#09090b');
          hg.addColorStop(0.55, '#27272a');
          hg.addColorStop(0.88, '#7c2d12');
          hg.addColorStop(1, '#f97316'); // blazing fire-lit inner edge facing the Eye!
          c.fillStyle = hg;
          c.strokeStyle = '#09090b';
          c.lineWidth = 0.75;
          c.beginPath();
          c.moveTo(x + side * 13.5 * rise, baseY);
          c.quadraticCurveTo(x + side * 12.8 * rise, y - 3, x + side * 9.8 * rise, hornTipY);
          c.quadraticCurveTo(x + side * 8.2 * rise, y - 2, x + side * 7.6 * rise, baseY);
          c.closePath();
          c.fill();
          c.stroke();

          // Horizontal armored iron ridges on the Dark Tower horns (matching Barad-dûr's silhouette)
          c.strokeStyle = 'rgba(251, 146, 60, 0.32)';
          c.lineWidth = 0.55;
          for (let r = 1; r <= 4; r++) {
            const rf = r / 5;
            const ryPos = baseY - (baseY - hornTipY) * rf;
            const innerX = x + side * (7.8 + rf * 1.9) * rise;
            const outerX = x + side * (13.1 - rf * 2.8) * rise;
            c.beginPath();
            c.moveTo(innerX, ryPos);
            c.lineTo(outerX, ryPos + 0.8);
            c.stroke();
          }
          c.restore();
        }

        // 4. Crackling golden-orange flame lightning arcing between the Eye and both tower horns!
        c.save();
        c.lineCap = 'round';
        for (const side of [-1, 1] as const) {
          const sx = x + side * 5.2 * env;
          const ex = x + side * 9.6 * env;
          for (let bolt = 0; bolt < 2; bolt++) {
            const yOff = (bolt === 0 ? -2.8 : 2.6) * env;
            c.strokeStyle = bolt === 0 ? '#fef08a' : '#fb923c';
            c.lineWidth = bolt === 0 ? 0.95 : 0.75;
            c.beginPath();
            c.moveTo(sx, eyeY + yOff * 0.5);
            c.lineTo(
              (sx + ex) * 0.5,
              eyeY + yOff + Math.sin(t * 48 + bolt * 3 + side) * 2.4,
            );
            c.lineTo(ex, eyeY + yOff * 1.25);
            c.stroke();
          }
        }
        c.restore();

        // 5. The Blazing Lidless Eye of Sauron directly over the checkbox!
        c.save();
        c.translate(x, eyeY);

        // 16 flickering jagged flame tongues radiating around the almond-shaped Eye
        const eyeRx = 7.4 * env;
        const eyeRy = 5.4 * env;
        c.fillStyle = '#dc2626';
        c.beginPath();
        const flamePts = 28;
        for (let i = 0; i <= flamePts; i++) {
          const a = (i / flamePts) * Math.PI * 2;
          const tongue = 1 + (i % 2 === 0 ? 0.34 : 0.08) * (0.65 + 0.35 * Math.sin(t * 42 + i * 2.1));
          const px = Math.cos(a) * eyeRx * tongue * 1.24;
          const py = Math.sin(a) * eyeRy * tongue * 1.18;
          if (i === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        c.closePath();
        c.fill();

        // Roaring molten-amber flaming iris
        const irisGrad = c.createRadialGradient(0, 0, 1, 0, 0, Math.max(1, eyeRx * 1.15));
        irisGrad.addColorStop(0, '#fffbeb');
        irisGrad.addColorStop(0.32, '#fde047');
        irisGrad.addColorStop(0.68, '#f97316');
        irisGrad.addColorStop(1, '#b91c1c');
        c.fillStyle = irisGrad;
        c.beginPath();
        c.moveTo(-eyeRx * 1.18, 0);
        c.quadraticCurveTo(0, -eyeRy * 1.42, eyeRx * 1.18, 0);
        c.quadraticCurveTo(0, eyeRy * 1.42, -eyeRx * 1.18, 0);
        c.closePath();
        c.fill();

        // Pitch-black vertical slit pupil swiveling toward the text and narrowing as it locks on!
        const lockShift = gazeProg > 0 ? Math.min(1, gazeProg * 1.4) * 2.1 * env : Math.sin(t * 10) * 0.6;
        const slitW = Math.max(0.55, (1.65 - 0.55 * Math.min(1, gazeProg * 1.5)) * env);
        const slitH = Math.max(1.2, eyeRy * 0.98);
        c.fillStyle = '#030303';
        c.strokeStyle = '#fef08a';
        c.lineWidth = 0.65;
        c.beginPath();
        c.moveTo(lockShift, -slitH);
        c.quadraticCurveTo(lockShift + slitW * 1.5, 0, lockShift, slitH);
        c.quadraticCurveTo(lockShift - slitW * 1.5, 0, lockShift, -slitH);
        c.closePath();
        c.fill();
        c.stroke();

        c.restore();
        c.restore();
      },
    });

    // 18 scorching embers, ash flecks & tiny Mordor flames igniting along the scorched text!
    for (let i = 0; i < 18; i++) {
      const f = i / 17;
      const isAsh = i % 4 === 0;
      const sx = x + 10 + f * Math.max(18, span - 6);
      addP({
        life: rnd(0.46, 0.78),
        delay: 1.32 * (0.3 + f * 0.28) + rnd(0, 0.04),
        x: sx,
        y: y + rnd(-4, 4),
        vx: rnd(-6, 12),
        vy: rnd(-34, -14),
        ph: rnd(0, 6.28),
        update(p, dt, t) {
          p.x! += (p.vx! + Math.sin(p.ph! + t * 11) * 8) * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * (isAsh ? 0.68 : 0.96);
          c.fillStyle = isAsh ? '#292524' : i % 3 === 0 ? '#fef08a' : i % 2 === 0 ? '#f97316' : '#dc2626';
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.4, (isAsh ? 1.9 : 1.5) * (1 - t * 0.45)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Dune: Shai-Hulud Sandworm breaching out of the checkbox, surging left-to-right across
  // the text in segmented armored waves with crysknife-toothed maw & blue Spice Melange spray,
  // then diving cleanly back beneath the desert sand!
  if (id === 'sandworm') {
    shakeElement(opts.rowEl);
    const span = Math.max(36, Math.min(rowWidth, 240));
    const sandY = y + 5.5;
    const segCount = 13;

    fx.ripple('gold', 0.07, 0.44, x + 5, sandY, 19, 4);
    fx.ripple('copper', 0.84, 0.34, x + span, sandY, 22, 5);
    addP({
      life: 1.24,
      draw(c, _p, t) {
        const alpha = smoothStep(1 - t, 0.16);
        c.save();
        c.globalAlpha = alpha;

        // 1. Seismic desert sand ripples at emergence (checkbox) and dive-in (end of text)
        c.strokeStyle = light ? 'rgba(180, 125, 55, 0.65)' : 'rgba(251, 191, 36, 0.52)';
        c.lineWidth = 1.25;
        if (t < 0.58) {
          const rt = t / 0.58;
          c.globalAlpha = alpha * (1 - rt);
          c.beginPath();
          c.ellipse(x, sandY, 6 + 18 * rt, 2 + 4.5 * rt, 0, 0, Math.PI * 2);
          c.stroke();
        }
        if (t > 0.56) {
          const rt = (t - 0.56) / 0.44;
          c.globalAlpha = alpha * (1 - rt);
          c.beginPath();
          c.ellipse(x + span, sandY, 6 + 18 * rt, 2 + 4.5 * rt, 0, 0, Math.PI * 2);
          c.stroke();
        }

        // 2. Segmented armored Shai-Hulud breaching out of the checkbox and plunging at x + span
        c.globalAlpha = alpha;
        c.save();
        // Clip strictly above the sand line so the worm emerges from and dives back beneath the sand!
        c.beginPath();
        c.rect(x - 36, y - 56, span + 72, 56 + 6);
        c.clip();

        // Head progress runs from -0.05 (just below checkbox) to 1.38 (tail submerged at x + span)
        const headU = -0.05 + t * 1.44;
        const bodySpanU = 0.42; // body length as fraction of travel path
        const arcH = Math.min(18, Math.max(11, span * 0.18));

        const posAt = (u: number): [number, number] => {
          const px = x + u * span;
          // Smooth breaching arch above sandY for u in [0, 1], diving below sandY outside [0, 1]
          const arch = Math.sin(u * Math.PI);
          const slither = Math.sin(u * 12 - t * 9) * 1.6 * Math.max(0, arch);
          const py = sandY + 4 - arch * (arcH + 4) + slither;
          return [px, py];
        };

        // Draw tail -> head so front armored rings & maw cleanly overlap trailing segments
        for (let s = segCount; s >= 0; s--) {
          const frac = s / segCount; // 0 = head, 1 = tail
          const u = headU - frac * bodySpanU;
          if (u < -0.18 || u > 1.18) continue;
          const [sx, sy] = posAt(u);
          const [nx, ny] = posAt(u + 0.03);
          const ang = Math.atan2(ny - sy, nx - sx);
          const rSeg = Math.max(2.4, 8.2 * (1 - frac * 0.46));

          c.save();
          c.translate(sx, sy);
          c.rotate(ang);

          if (s === 0) {
            // Iconic circular Sandworm Maw angled slightly forward along travel direction
            c.fillStyle = '#9c714e';
            c.strokeStyle = '#4a2e1b';
            c.lineWidth = 1.0;
            c.beginPath();
            c.ellipse(0, 0, rSeg * 0.72, rSeg * 1.06, 0, 0, Math.PI * 2);
            c.fill();
            c.stroke();

            // Dark cavernous throat
            c.fillStyle = '#1c1008';
            c.beginPath();
            c.ellipse(1.1, 0, rSeg * 0.5, rSeg * 0.78, 0, 0, Math.PI * 2);
            c.fill();

            // Ring of gleaming white crysknife teeth pointing inward
            c.fillStyle = '#f5ebe0';
            const teeth = 10;
            for (let k = 0; k < teeth; k++) {
              const ta = (k / teeth) * Math.PI * 2;
              const ox = 1.1 + Math.cos(ta) * rSeg * 0.5;
              const oy = Math.sin(ta) * rSeg * 0.76;
              const ix = 1.1 + Math.cos(ta) * rSeg * 0.2;
              const iy = Math.sin(ta) * rSeg * 0.3;
              c.beginPath();
              c.moveTo(ox - Math.sin(ta) * 0.9, oy + Math.cos(ta) * 1.1);
              c.lineTo(ix, iy);
              c.lineTo(ox + Math.sin(ta) * 0.9, oy - Math.cos(ta) * 1.1);
              c.closePath();
              c.fill();
            }
          } else {
            // Shaded curved armored chitinous dorsal ring segment
            const sg = c.createLinearGradient(0, -rSeg, 0, rSeg);
            sg.addColorStop(0, s % 2 === 0 ? '#d4b08c' : '#b08968');
            sg.addColorStop(0.55, s % 2 === 0 ? '#9c714e' : '#7f5539');
            sg.addColorStop(1, '#4a2e1b');
            c.fillStyle = sg;
            c.strokeStyle = '#5c3d28';
            c.lineWidth = 0.85;
            c.beginPath();
            c.ellipse(0, 0, rSeg * 0.62, rSeg, 0, 0, Math.PI * 2);
            c.fill();
            c.stroke();
          }
          c.restore();
        }
        c.restore();

        // Sand crest disturbance puffs hugging the breach & dive points
        const crestPts: [number, number][] = [];
        if (t < 0.52) crestPts.push([x, 1 - t / 0.52]);
        if (t > 0.48) crestPts.push([x + span, Math.sin(((t - 0.48) / 0.52) * Math.PI)]);
        for (const [cx0, strength] of crestPts) {
          c.globalAlpha = alpha * strength * 0.85;
          c.fillStyle = light ? '#c8a97e' : '#e6ccb2';
          c.beginPath();
          c.ellipse(cx0, sandY + 1, Math.max(1, 9 * strength), Math.max(0.6, 2.8 * strength), 0, Math.PI, Math.PI * 2);
          c.fill();
        }

        c.restore();
      },
    });

    // Billowing Arrakis sand spray + shimmering electric-blue Spice Melange motes along the path!
    for (let i = 0; i < 16; i++) {
      const isSpice = i % 3 === 0;
      const uSpawn = (i / 15) * 0.96;
      const sx = x + uSpawn * span;
      const sy = sandY - Math.sin(uSpawn * Math.PI) * 5;
      addP({
        life: rnd(0.55, 0.82),
        delay: 0.04 + uSpawn * 0.56,
        x: sx + rnd(-3, 3),
        y: sy,
        vx: rnd(6, 28),
        vy: rnd(-38, -14),
        update(p, dt) {
          p.vy! += (isSpice ? 24 : 95) * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * (isSpice ? 0.95 : 0.82);
          c.fillStyle = isSpice ? '#38bdf8' : light ? '#b08968' : '#e6ccb2';
          if (isSpice) {
            drawStar4(c, p.x!, p.y!, Math.max(0.5, 2.5 * Math.sin(t * Math.PI)), 0.7);
            c.fill();
          } else {
            c.beginPath();
            c.arc(p.x!, p.y!, Math.max(0.5, 2.6 * (1 - t * 0.35)), 0, Math.PI * 2);
            c.fill();
          }
        },
      });
    }
    return;
  }

  // Hitchhiker's Guide to the Galaxy: Friendly "DON'T PANIC" + cosmic 42 & starfield!
  if (id === 'dontPanic') {
    const cx = x + Math.max(56, Math.min(rowWidth * 0.52, 92));
    fx.sweep('ice', 0.13, 0.48, [cx - 37, y + 7], [cx, y + 8], [cx + 30, y + 7]);
    fx.shine('gold', 0.44, cx + 37, y - 12, 4.5);
    addP({
      life: 1.12,
      draw(c, _p, t) {
        const flip = Math.cos(Math.min(1, t / 0.22) * Math.PI * 0.5);
        const sc = 0.75 + 0.25 * (1 - flip);
        const alpha = smoothStep(1 - t, 0.24);
        c.globalAlpha = smoothStep(t, 0.12) * alpha;

        c.save();
        c.translate(cx, y - 5 - Math.sin(t * Math.PI) * 4);
        c.scale(sc, sc);

        // Deep cosmic Guide cover pill
        c.fillStyle = '#0f172a';
        c.strokeStyle = '#f59e0b';
        c.lineWidth = 1.5;
        c.beginPath();
        c.roundRect(-45, -12, 90, 22, 6);
        c.fill();
        c.stroke();

        // Friendly large warm-yellow "DON'T PANIC" letters
        c.font = '800 10.5px "Trebuchet MS", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = '#facc15';
        c.fillText("DON'T PANIC", -8, -0.5, 64);

        // Mini glowing "42" badge at the end
        c.fillStyle = '#16416b';
        c.beginPath();
        c.roundRect(26, -7.5, 15, 14, 3);
        c.fill();
        c.fillStyle = '#9beaff';
        c.font = '800 8.5px monospace';
        c.fillText('42', 33.5, -0.5, 12);
        c.restore();
      },
    });
    // Orbiting starry cosmic sparkles
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      addP({
        life: 0.8,
        delay: 0.08 + i * 0.05,
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.95;
          c.fillStyle = i % 2 === 0 ? '#fde047' : '#7dd3fc';
          const px = cx + Math.cos(a + t * 2.5) * (46 + 8 * t);
          const py = y - 5 + Math.sin(a + t * 2.5) * 14;
          drawStar4(c, px, py, 3.2 * Math.sin(t * Math.PI), 1.0);
          c.fill();
        },
      });
    }
    return;
  }

  // Predator laser lock: 3 crimson targeting beams converging into the iconic triangular sight + alien glyphs + shoulder plasma bolt!
  if (id === 'predatorLock') {
    const span = Math.min(rowWidth, 235);
    const boltEnd = Math.max(20, span - 14);
    const targetX = x + Math.min(span * 0.42, 66);
    const targetY = y;
    let fired = false;

    addP({
      life: 1.08,
      draw(c, _p, t) {
        if (!fired && t >= 0.6) {
          fired = true;
          shakeElement(opts.rowEl);
          recoilCheckbox(opts.boxEl);
        }
        const converge = Math.min(1, t / 0.42);
        const ease = 1 - Math.pow(1 - converge, 2.6);
        const alpha = smoothStep(1 - t, 0.2);

        // Spread shrinks from wide sweep into crisp distinct equilateral triangle over the task row
        const triR = 6.2 + (1 - ease) * 18;
        const rot = (1 - ease) * 1.15;
        const jitter = t > 0.42 && t < 0.62 ? Math.sin((t - 0.42) * 46) * (1 - smoothStep(t - 0.42, 0.2)) * 0.32 : 0;
        const pts: [number, number][] = [];
        for (let i = 0; i < 3; i++) {
          const a = -Math.PI / 2 + rot + (i * Math.PI * 2) / 3;
          pts.push([targetX + jitter + Math.cos(a) * triR, targetY + Math.sin(a) * triR]);
        }

        c.save();
        c.globalAlpha = smoothStep(t, 0.105) * alpha;

        // Faint crimson converging laser sight rays from upper-left origin
        if (t < 0.68) {
          c.strokeStyle = 'rgba(239, 68, 68, 0.24)';
          c.lineWidth = 0.85;
          for (const [px, py] of pts) {
            c.beginPath();
            c.moveTo(x - 8, y - 16);
            c.lineTo(px, py);
            c.stroke();
          }
        }

        // Crisp tactical reticle triangle once locked
        if (t > 0.34 && t < 0.76) {
          const lockPulse = 1 + Math.sin((t - 0.34) * 36) * 0.06;
          c.strokeStyle = 'rgba(239, 68, 68, 0.62)';
          c.lineWidth = 0.95;
          c.beginPath();
          c.moveTo(pts[0]![0], pts[0]![1]);
          c.lineTo(pts[1]![0], pts[1]![1]);
          c.lineTo(pts[2]![0], pts[2]![1]);
          c.closePath();
          c.stroke();

          // Glowing alien Yautja segmented HUD countdown glyphs floating beside the lock
          c.strokeStyle = '#ef4444';
          c.lineWidth = 1.3;
          c.lineCap = 'round';
          for (let g = 0; g < 3; g++) {
            const gx = targetX + 16 + g * 6.5;
            const gy = y - 11;
            c.globalAlpha = smoothStep(t, 0.105) * (alpha * (0.45 + 0.55 * Math.abs(Math.sin(t * 22 + g * 1.4))));
            c.beginPath();
            c.moveTo(gx, gy - 3);
            c.lineTo(gx + 3.2, gy);
            c.lineTo(gx, gy + 3);
            if (g !== 1) {
              c.moveTo(gx - 1, gy);
              c.lineTo(gx + 3.5, gy - 2.5);
            }
            c.stroke();
          }
          c.globalAlpha = smoothStep(t, 0.105) * alpha;

          // Subtle outer targeting brackets
          c.strokeStyle = 'rgba(239, 68, 68, 0.68)';
          c.lineWidth = 1.0;
          const br = 12.2 * lockPulse;
          c.beginPath();
          c.arc(targetX, targetY, br, -0.45, 0.45);
          c.stroke();
          c.beginPath();
          c.arc(targetX, targetY, br, Math.PI - 0.45, Math.PI + 0.45);
          c.stroke();
        }

        // Three razor-distinct blazing crimson laser dots with crisp white pinpoint cores
        if (t < 0.72) {
          for (const [px, py] of pts) {
            const dg = c.createRadialGradient(px, py, 0.25, px, py, 3.4);
            dg.addColorStop(0, '#ffffff');
            dg.addColorStop(0.42, '#ef4444');
            dg.addColorStop(1, 'rgba(239, 68, 68, 0)');
            c.fillStyle = dg;
            c.beginPath();
            c.arc(px, py, 3.4, 0, Math.PI * 2);
            c.fill();
          }
        }

        // Shoulder plasma-caster cyan-white bolt blasting cleanly across the task text!
        if (t >= 0.56) {
          const bt = Math.min(1, (t - 0.56) / 0.24);
          const boltX = x + bt * boltEnd;
          const boltAlpha = smoothStep(1 - t, 0.14);
          c.save();
          c.globalAlpha = boltAlpha;
          const tailX = Math.max(x, boltX - 54);
          // Outer electric cyan glow + white-hot core
          const pg = c.createLinearGradient(tailX, y, boltX, y);
          pg.addColorStop(0, 'rgba(56, 189, 248, 0)');
          pg.addColorStop(0.55, '#38bdf8');
          pg.addColorStop(1, '#ffffff');
          c.strokeStyle = pg;
          c.lineWidth = 5.4;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(tailX, y);
          c.lineTo(boltX, y);
          c.stroke();
          c.strokeStyle = '#ffffff';
          c.lineWidth = 2.0;
          c.beginPath();
          c.moveTo(Math.max(tailX, boltX - 24), y);
          c.lineTo(boltX, y);
          c.stroke();
          // Impact plasma bloom at the end of the text
          if (bt > 0.72) {
            const it = Math.min(1, (t - 0.72) / 0.3);
            const ir = Math.max(0.5, 4 + it * 12);
            c.globalAlpha = (1 - it) * 0.95;
            const ig = c.createRadialGradient(x + boltEnd, y, 0.5, x + boltEnd, y, ir);
            ig.addColorStop(0, '#ffffff');
            ig.addColorStop(0.42, '#38bdf8');
            ig.addColorStop(1, 'rgba(56, 189, 248, 0)');
            c.fillStyle = ig;
            c.beginPath();
            c.arc(x + boltEnd, y, ir, 0, Math.PI * 2);
            c.fill();
          }
          c.restore();
        }
        c.restore();
      },
    });
    return;
  }

  // Men in Black neuralyzer: sleek brushed-chrome wand rising at checkbox + charging red LED + blinding memory-wipe flash across task text!
  if (id === 'mibNeuralyzer') {
    const span = Math.min(rowWidth, 240);
    let flashed = false;

    fx.sweep('rose', 0.39, 0.36, [x, y - 7], [x + span / 2, y - 10], [x + span, y - 7]);
    addP({
      life: 1.06,
      draw(c, _p, t) {
        if (!flashed && t >= 0.38) {
          flashed = true;
          recoilCheckbox(opts.boxEl);
        }
        const pop = Math.min(1, t / 0.16);
        const alpha = smoothStep(1 - t, 0.22);

        c.save();
        c.globalAlpha = alpha;

        // Sleek vertical brushed-chrome Neuralyzer wand rising right on the checkbox
        c.save();
        c.translate(x, y + 6 - pop * 6);
        c.scale(pop, pop);

        // Chrome body with cylindrical metallic specular gradient
        const cg = c.createLinearGradient(-3.6, 0, 3.6, 0);
        cg.addColorStop(0, '#475569');
        cg.addColorStop(0.32, '#f8fafc');
        cg.addColorStop(0.65, '#94a3b8');
        cg.addColorStop(1, '#1e293b');
        c.fillStyle = cg;
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.85;
        c.beginPath();
        c.roundRect(-3.6, -15, 7.2, 24, 2.2);
        c.fill();
        c.stroke();

        // Dark tactical lower grip sleeve & collar rings
        c.fillStyle = '#0f172a';
        c.fillRect(-3.4, -1.5, 6.8, 9.2);
        c.fillStyle = '#cbd5e1';
        c.fillRect(-3.8, -5.2, 7.6, 1.8);
        c.fillRect(-3.8, -11.5, 7.6, 1.4);

        // Glowing crimson charge LED at the emitter window
        const blink = t < 0.38 ? 0.32 + 0.68 * smoothStep(t, 0.38) : Math.max(0, 1 - (t - 0.38) * 3);
        const ledG = c.createRadialGradient(0, -8.3, 0.3, 0, -8.3, 4.5);
        ledG.addColorStop(0, '#ffffff');
        ledG.addColorStop(0.4, '#ef4444');
        ledG.addColorStop(1, 'rgba(239, 68, 68, 0)');
        c.globalAlpha = alpha * blink;
        c.fillStyle = ledG;
        c.beginPath();
        c.arc(0, -8.3, 4.5, 0, Math.PI * 2);
        c.fill();
        c.restore();

        // Blinding anamorphic memory-wipe flash sweeping cleanly across the task text (no hard box edges!)
        if (t >= 0.36) {
          const ft = Math.min(1, (t - 0.36) / 0.56);
          const flashPeak = ft < 0.18 ? ft / 0.18 : Math.pow(Math.max(0, 1 - (ft - 0.18) / 0.82), 1.8);
          const wipeX = x + Math.min(1, ft * 1.45) * Math.max(16, span - 14);
          const emitY = y - 8;

          c.save();
          // Incandescent red-to-white flash halo radiating right from the emitter tip
          c.globalAlpha = flashPeak * 0.95;
          const haloR = 11 + flashPeak * 10;
          const fg = c.createRadialGradient(x, emitY, 1, x, emitY, haloR);
          fg.addColorStop(0, '#ffffff');
          fg.addColorStop(0.32, '#fee2e2');
          fg.addColorStop(0.62, 'rgba(239, 68, 68, 0.42)');
          fg.addColorStop(1, 'rgba(239, 68, 68, 0)');
          c.fillStyle = fg;
          c.beginPath();
          c.arc(x, emitY, haloR, 0, Math.PI * 2);
          c.fill();

          // Crisp 4-point lens flare starburst right at the emitter
          c.fillStyle = '#ffffff';
          drawStar4(c, x, emitY, Math.max(0.5, 13 * flashPeak), 2.2 * flashPeak);
          c.fill();

          // Sleek tapered horizontal anamorphic light flare sweeping across the task text
          const flareLen = Math.max(12, wipeX - x + 12);
          const bg = c.createLinearGradient(x - 6, emitY, x + flareLen, emitY);
          bg.addColorStop(0, 'rgba(255, 255, 255, 0)');
          bg.addColorStop(0.18, '#ffffff');
          bg.addColorStop(0.65, light ? 'rgba(248, 113, 113, 0.85)' : 'rgba(224, 242, 254, 0.9)');
          bg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          c.fillStyle = bg;
          c.beginPath();
          c.moveTo(x - 6, emitY);
          c.quadraticCurveTo(x + flareLen * 0.35, emitY - 4.0 * flashPeak, x + flareLen, emitY);
          c.quadraticCurveTo(x + flareLen * 0.35, emitY + 4.0 * flashPeak, x - 6, emitY);
          c.closePath();
          c.fill();

          // Soft feathered elliptical neural-wipe pulse gliding smoothly across the row
          const pulseAlpha = Math.sin(Math.min(1, ft * 1.25) * Math.PI) * 0.78;
          c.globalAlpha = pulseAlpha;
          const wg = c.createRadialGradient(wipeX, y, 0.5, wipeX, y, 14);
          wg.addColorStop(0, '#ffffff');
          wg.addColorStop(0.45, light ? 'rgba(248, 113, 113, 0.45)' : 'rgba(186, 230, 253, 0.58)');
          wg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          c.fillStyle = wg;
          c.beginPath();
          c.ellipse(wipeX, y, 14, 11, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        c.restore();
      },
    });
    return;
  }

  // Star Trek transporter: golden-cyan Heisenberg shimmer columns beaming the checkbox out & cascading across the task text!
  if (id === 'starTrekBeam') {
    beamOutCheckbox(opts.boxEl);
    const span = Math.max(46, Math.min(rowWidth, 230));
    const gold = light ? '#d97706' : '#fde047';
    const cyan = light ? '#0284c7' : '#38bdf8';

    // Vertical luminous transporter containment beam on the checkbox + gentle shimmer wash across the row
    addP({
      life: 1.1,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.36) * smoothStep(1 - t, 0.42);
        const flicker = 0.85 + 0.15 * Math.sin(t * 26);
        c.save();

        // Main vertical transporter column enveloping the checkbox (softly feathered top & bottom!)
        const colW = 13 + Math.sin(t * 18) * 1.6;
        const cg = c.createRadialGradient(x, y, 2, x, y, 25);
        cg.addColorStop(0, light ? 'rgba(254, 249, 195, 0.82)' : 'rgba(255, 255, 255, 0.75)');
        cg.addColorStop(0.48, light ? 'rgba(217, 119, 6, 0.34)' : 'rgba(253, 224, 71, 0.38)');
        cg.addColorStop(0.78, light ? 'rgba(2, 132, 199, 0.24)' : 'rgba(56, 189, 248, 0.28)');
        cg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.globalAlpha = env * flicker;
        c.fillStyle = cg;
        c.beginPath();
        c.ellipse(x, y, colW, 25, 0, 0, Math.PI * 2);
        c.fill();

        // Horizontal transporter scan-band rings sweeping up and down the column
        for (let b = 0; b < 3; b++) {
          const by = y + Math.sin(t * 10 + b * 2.1) * 16;
          c.globalAlpha = env * 0.78;
          c.strokeStyle = b % 2 === 0 ? gold : cyan;
          c.lineWidth = 1.15;
          c.beginPath();
          c.ellipse(x, by, 9.2, 2.4, 0, 0, Math.PI * 2);
          c.stroke();
        }

        // Secondary feathered golden-cyan transporter shimmer gliding smoothly across the task text
        const sweepX = x + t * span;
        c.globalAlpha = env * 0.52;
        const sg = c.createRadialGradient(sweepX, y, 1, sweepX, y, 18);
        sg.addColorStop(0, '#ffffff');
        sg.addColorStop(0.45, gold);
        sg.addColorStop(0.8, 'rgba(56, 189, 248, 0.25)');
        sg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = sg;
        c.beginPath();
        c.ellipse(sweepX, y, 18, 13, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
      },
    });

    // 28 glittering vertical Heisenberg phase sparkles rising/falling around checkbox and across task text
    for (let i = 0; i < 28; i++) {
      const onBox = i < 16;
      const ox = onBox ? rnd(-10, 10) : 12 + ((i - 16) / 11) * Math.max(18, span - 14);
      const dir = i % 2 === 0 ? -1 : 1;
      const col = i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? gold : cyan;
      addP({
        life: rnd(0.68, 1.02),
        delay: onBox ? rnd(0, 0.16) : ((i - 16) / 12) * 0.56,
        x: x + ox,
        y: y + rnd(-11, 11),
        vy: dir * rnd(8, 18),
        col,
        ph: rnd(0, Math.PI * 2),
        update(p, dt) {
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          const twinkle = Math.sin(t * Math.PI) * (0.45 + 0.55 * Math.abs(Math.sin(t * 28 + p.ph!)));
          c.globalAlpha = twinkle;
          c.fillStyle = p.col!;
          // Elongated vertical transporter fleck + tiny cross glint
          c.fillRect(p.x! - 0.85, p.y! - 3.0, 1.7, 6.0);
          c.fillRect(p.x! - 2.2, p.y! - 0.55, 4.4, 1.1);
        },
      });
    }
    return;
  }

  // Doctor Who TARDIS: detailed 3D-spinning blue Police Box pulsing in/out over the checkbox + time-vortex energy across task text!
  if (id === 'tardis') {
    beamOutCheckbox(opts.boxEl);
    const span = Math.max(48, Math.min(rowWidth, 230));

    addP({
      life: 1.16,
      draw(c, _p, t) {
        // Iconic wheeze-groan materialization fade pulse (3 swells before settling & departing)
        const pulse = Math.sin(t * Math.PI) * (0.64 + 0.36 * Math.sin(t * Math.PI * 5 - 0.4));
        const alpha = Math.max(0.08, Math.min(1, pulse * 1.45)) * smoothStep(1 - t, 0.16);

        c.save();
        // Swirling electric cobalt & violet time-vortex ribbons corkscrewing across the task text
        c.save();
        c.globalAlpha = Math.sin(t * Math.PI) * 0.72;
        for (const ribbon of [
          { col: '#38bdf8', ph: 0, amp: 8.5, lw: 1.8 },
          { col: '#818cf8', ph: 2.1, amp: 6.5, lw: 1.4 },
          { col: '#e0f2fe', ph: 4.2, amp: 4.5, lw: 0.9 },
        ]) {
          c.strokeStyle = ribbon.col;
          c.lineWidth = ribbon.lw;
          c.lineCap = 'round';
          c.beginPath();
          const steps = 30;
          for (let i = 0; i <= steps; i++) {
            const f = i / steps;
            const vx = x + 6 + f * span;
            const vy = y + Math.sin(f * Math.PI * 3.5 - t * 14 + ribbon.ph) * ribbon.amp * Math.sin(f * Math.PI);
            if (i === 0) c.moveTo(vx, vy);
            else c.lineTo(vx, vy);
          }
          c.stroke();
        }
        c.restore();

        // 3D spinning TARDIS Police Box right over the checkbox
        const ang = t * Math.PI * 2.2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const boxW = 13.5;
        const boxH = 22;
        const frontW = Math.abs(cosA) * boxW;
        const sideW = Math.abs(sinA) * boxW;
        const totalW = frontW + sideW;
        const leftX = -totalW / 2;
        const tilt = Math.sin(t * Math.PI * 2) * 0.1;

        c.globalAlpha = alpha;
        c.translate(x, y - 4 - Math.sin(t * Math.PI) * 4);
        c.rotate(tilt);

        // Luminous blue time-vortex glow behind the TARDIS
        const vg = c.createRadialGradient(0, 0, 2, 0, 0, 20);
        vg.addColorStop(0, 'rgba(56, 189, 248, 0.55)');
        vg.addColorStop(1, 'rgba(30, 58, 138, 0)');
        c.fillStyle = vg;
        c.beginPath();
        c.arc(0, 0, 20, 0, Math.PI * 2);
        c.fill();

        const drawFace = (fx: number, fw: number, shade: string, border: string) => {
          if (fw < 0.7) return;
          c.fillStyle = shade;
          c.strokeStyle = border;
          c.lineWidth = 0.7;
          c.fillRect(fx, -boxH / 2, fw, boxH);
          c.strokeRect(fx, -boxH / 2, fw, boxH);

          // Black "POLICE BOX" header sign bar
          c.fillStyle = '#0f172a';
          c.fillRect(fx + fw * 0.06, -boxH / 2 + 1.4, fw * 0.88, 2.4);
          c.fillStyle = '#f8fafc';
          c.fillRect(fx + fw * 0.16, -boxH / 2 + 2.2, fw * 0.68, 0.8);

          // Twin glowing 6-pane white windows
          const winW = fw * 0.34;
          const winH = 5.4;
          for (const wx of [fx + fw * 0.12, fx + fw * 0.54]) {
            c.fillStyle = '#fef9c3';
            c.fillRect(wx, -boxH / 2 + 5.2, winW, winH);
            c.strokeStyle = '#1e3a8a';
            c.lineWidth = 0.5;
            c.strokeRect(wx, -boxH / 2 + 5.2, winW, winH);
            c.beginPath();
            c.moveTo(wx, -boxH / 2 + 7.9);
            c.lineTo(wx + winW, -boxH / 2 + 7.9);
            c.moveTo(wx + winW * 0.5, -boxH / 2 + 5.2);
            c.lineTo(wx + winW * 0.5, -boxH / 2 + 10.6);
            c.stroke();
          }

          // Recessed lower door panels + little white Pull-to-Open sign on left
          c.strokeStyle = 'rgba(15, 23, 42, 0.45)';
          c.lineWidth = 0.55;
          c.strokeRect(fx + fw * 0.14, 1.2, fw * 0.3, 4.2);
          c.strokeRect(fx + fw * 0.56, 1.2, fw * 0.3, 4.2);
          c.fillStyle = '#f1f5f9';
          c.fillRect(fx + fw * 0.17, 1.8, fw * 0.24, 3.0);
        };

        // Draw front & side panel in correct 3D face order
        if (cosA * sinA >= 0) {
          drawFace(leftX, frontW, '#1d4ed8', '#172554');
          drawFace(leftX + frontW, sideW, '#1e3a8a', '#0f172a');
        } else {
          drawFace(leftX, sideW, '#1e3a8a', '#0f172a');
          drawFace(leftX + sideW, frontW, '#1d4ed8', '#172554');
        }

        // Stepped Police Box roof + base plinth
        c.fillStyle = '#1e40af';
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.7;
        c.fillRect(-totalW / 2 - 1, boxH / 2 - 1.2, totalW + 2, 2.2);
        c.beginPath();
        c.moveTo(-totalW / 2 - 0.8, -boxH / 2);
        c.lineTo(totalW / 2 + 0.8, -boxH / 2);
        c.lineTo(totalW * 0.34, -boxH / 2 - 3.2);
        c.lineTo(-totalW * 0.34, -boxH / 2 - 3.2);
        c.closePath();
        c.fill();
        c.stroke();

        // Pulsing top lantern beacon!
        const lampPulse = 0.62 + 0.38 * Math.cos(t * Math.PI * 5 - 0.4);
        const lg = c.createRadialGradient(0, -boxH / 2 - 5.2, 0.5, 0, -boxH / 2 - 5.2, 7.5 * lampPulse);
        lg.addColorStop(0, '#ffffff');
        lg.addColorStop(0.45, '#7dd3fc');
        lg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = lg;
        c.beginPath();
        c.arc(0, -boxH / 2 - 5.2, 7.5 * lampPulse, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#ffffff';
        c.fillRect(-1.3, -boxH / 2 - 6.8, 2.6, 3.4);
        c.restore();
      },
    });
    return;
  }
}
