import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  pick,
  rnd,
  drawStar4,
  shakeElement,
  recoilCheckbox,
  type EffectContext,
} from './engine';
import { accents, fitRise, smoothStep } from './motion';

export function playMusicAudioEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const fx = accents(ctx);
  const { x, y, opts, rowWidth, maxSpan, light } = ctx;

  if (id === 'music') {
    const lift = fitRise(ctx, 18, 28);
    const span = Math.max(28, Math.min(rowWidth - 8, 220));
    // Flowing curved 5-line musical staff ribbon unfurling from the checkbox
    addP({
      life: 1.21,
      draw(c, _p, t) {
        const unfurl = Math.min(1, t / 0.36);
        const alpha = smoothStep(1 - t, 0.28) * 0.55;
        c.globalAlpha = smoothStep(t, 0.15) * alpha;
        c.strokeStyle = light ? '#4f46e5' : '#a5b4fc';
        c.lineWidth = 0.75;
        for (let line = -2; line <= 2; line++) {
          c.beginPath();
          const steps = 18;
          for (let s = 0; s <= steps; s++) {
            const f = (s / steps) * unfurl;
            const sx = x + 6 + f * span;
            const sy = y - 8 + Math.sin(f * Math.PI * 1.6 - t * 3) * 6 + line * 2.4;
            if (s === 0) c.moveTo(sx, sy);
            else c.lineTo(sx, sy);
          }
          c.stroke();
        }
      },
    });
    // Colorful beamed & flagged notes dancing along the melody wave
    const noteCols = light
      ? ['#d12b43', '#c56b03', '#238256', '#1971c2', '#7048e8', '#d6336c']
      : ['#ff8193', '#ffd277', '#71e3ac', '#78cdff', '#b7a2ff', '#ff91c7'];
    for (let i = 0; i < 6; i++) {
      const col = noteCols[i % noteCols.length]!;
      const targetX = 14 + (i / 5.5) * (span - 8);
      const ph = i * 1.1;
      const beam = i % 2 === 0;
      addP({
        life: 0.98,
        delay: i * 0.065,
        col,
        update(p, _dt, t) {
          const ease = 1 - Math.pow(1 - Math.min(1, t * 1.45), 2.2);
          p.x = x + targetX * ease + Math.sin(ph + t * 5) * 3;
          p.y = y - 10 + Math.sin((targetX / span) * Math.PI * 1.6 - t * 3) * 6 - t * lift;
        },
        draw(c, p, t) {
          const pop = smoothStep(t, 0.15) * (1 + 0.13 * Math.sin(t * 12) * (1 - t));
          c.globalAlpha = smoothStep(1 - t, 0.3) * 0.96;
          c.translate(p.x!, p.y!);
          c.scale(pop, pop);
          c.rotate(Math.sin(t * 9 + ph) * 0.14);
          c.fillStyle = p.col!;
          c.strokeStyle = p.col!;
          c.lineWidth = 1.6;
          c.lineCap = 'round';
          c.beginPath();
          c.ellipse(0, 0, 3.4, 2.3, -0.35, 0, Math.PI * 2);
          c.fill();
          c.beginPath();
          c.moveTo(2.7, -0.3);
          c.lineTo(2.7, -11.5);
          if (beam) {
            c.lineTo(10, -13.2);
            c.lineTo(10, -2.2);
            c.stroke();
            // Thick musical double-beam bar
            c.lineWidth = 2.4;
            c.beginPath();
            c.moveTo(2.7, -11.2);
            c.lineTo(10, -12.9);
            c.stroke();
            c.beginPath();
            c.ellipse(7.3, -1.8, 3.4, 2.3, -0.35, 0, Math.PI * 2);
            c.fill();
          } else {
            c.quadraticCurveTo(7.5, -10.5, 6.8, -5.2);
            c.stroke();
          }
        },
      });
    }
    return;
  }

  if (id === 'vinyl') {
    fx.arc('graphite', 0.28, 0.56, x, y - 8, 16, 16, 2.3, 3.1);
    const lc = pick(['#e03131', '#f59f00', '#3b82f6', '#d6336c']);
    addP({
      life: 1.02,
      draw(c, _p, t) {
        const pop = Math.min(1, t / 0.18);
        const r = 18.5 * pop;
        const cy = y - 10 * Math.sin(Math.min(1, t * 1.4) * Math.PI * 0.5);
        c.globalAlpha = smoothStep(1 - t, 0.24) * 0.98;
        c.save();
        c.translate(x, cy);

        // Spinning vinyl disc
        c.save();
        c.rotate((t - 0.15 * t * t) * Math.PI * 6);
        const dg = c.createRadialGradient(0, 0, r * 0.25, 0, 0, r);
        dg.addColorStop(0, '#27272a');
        dg.addColorStop(0.6, '#18181b');
        dg.addColorStop(1, '#09090b');
        c.fillStyle = dg;
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.fill();
        // Concentric vinyl micro-grooves
        c.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        c.lineWidth = 0.6;
        for (const gr of [0.52, 0.66, 0.8, 0.92]) {
          c.beginPath();
          c.arc(0, 0, r * gr, 0, Math.PI * 2);
          c.stroke();
        }
        // Vinyl glossy diagonal sheen arcs
        c.strokeStyle = 'rgba(255, 255, 255, 0.28)';
        c.lineWidth = 2.4;
        c.beginPath();
        c.arc(0, 0, r * 0.72, -0.7, 0.15);
        c.stroke();
        c.beginPath();
        c.arc(0, 0, r * 0.72, Math.PI - 0.7, Math.PI + 0.15);
        c.stroke();
        // Vintage colored center label + white rim + spindle hole
        c.fillStyle = lc;
        c.beginPath();
        c.arc(0, 0, r * 0.37, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#fef9c3';
        c.lineWidth = 0.7;
        c.beginPath();
        c.arc(0, 0, r * 0.3, 0, Math.PI * 2);
        c.stroke();
        c.fillStyle = '#f8fafc';
        c.beginPath();
        c.arc(0, 0, r * 0.09, 0, Math.PI * 2);
        c.fill();
        c.restore();

        // Sleek brushed-silver turntable tonearm dropping neatly onto the groove!
        if (pop > 0.7) {
          const armSwing = Math.min(1, (t - 0.12) / 0.22);
          c.save();
          c.translate(r + 4, -r * 0.72);
          c.rotate(0.28 + armSwing * 0.34);
          c.fillStyle = '#94a3b8';
          c.beginPath();
          c.arc(0, 0, 2.8, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = '#cbd5e1';
          c.lineWidth = 1.6;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(0, r * 0.95);
          c.lineTo(-3.5, r * 1.15);
          c.stroke();
          c.fillStyle = '#1e293b';
          c.fillRect(-5.2, r * 1.05, 3.2, 4.2);
          c.restore();
        }
        c.restore();
      },
    });
    return;
  }

  if (id === 'wave') {
    const span = Math.max(26, Math.min(rowWidth - 8, 260));
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const damp = Math.sin(t * Math.PI) * (0.86 + 0.14 * Math.cos(t * Math.PI * 8));
        c.globalAlpha = Math.min(1, damp * 1.35);
        // Subtle glowing equalizer bars pulsing underneath
        const bars = Math.max(5, Math.min(26, Math.round(span / 6)));
        for (let b = 0; b < bars; b++) {
          const f = (b + 0.5) / bars;
          const bx = x + 10 + span * f;
          const bh = (3 + Math.abs(Math.sin(f * 14 - t * 22)) * 12) * Math.sin(f * Math.PI) * damp;
          c.fillStyle = b % 2 === 0 ? 'rgba(56, 189, 248, 0.35)' : 'rgba(168, 85, 247, 0.32)';
          c.beginPath();
          c.roundRect(bx - 1.8, y - bh, 3.6, bh * 2, 1.5);
          c.fill();
        }
        // Dual phase-shifted vibrant harmonic oscilloscope waves
        const layers = [
          { col: light ? '#8633cb' : '#c084fc', lw: 3.0, amp: 11, freq: 20, speed: 24, phase: 0.8 },
          { col: light ? '#007fae' : '#38bdf8', lw: 2.5, amp: 9.5, freq: 24, speed: 30, phase: 0 },
          { col: '#ffffff', lw: 0.9, amp: 9.5, freq: 24, speed: 30, phase: 0 },
        ] as const;
        for (const l of layers) {
          c.strokeStyle = l.col;
          c.lineWidth = l.lw;
          c.lineCap = 'round';
          c.beginPath();
          for (let i = 0; i <= 72; i++) {
            const f = i / 72;
            const wx = x + 10 + span * f;
            const wy = y + Math.sin(f * l.freq - t * l.speed + l.phase) * l.amp * Math.sin(f * Math.PI) * damp;
            if (i === 0) c.moveTo(wx, wy);
            else c.lineTo(wx, wy);
          }
          c.stroke();
        }
      },
    });
    return;
  }

  if (id === 'chime') {
    const bellY = y - ctx.rim - 13;
    const aboveArcs = Math.max(0, ctx.spaceAbove - ctx.rim - 10);
    const fit = Math.min(1, ctx.maxRadius / 45, aboveArcs / (45 * Math.sin(0.65)));
    // Swinging gleaming golden brass bell ringing over the checkbox!
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const pop = Math.min(1, t / 0.16);
        const swing = Math.sin(t * 28) * 0.46 * Math.exp(-2.2 * t);
        const alpha = smoothStep(1 - t, 0.26);
        c.globalAlpha = alpha;
        c.save();
        c.translate(x, bellY);
        c.scale(pop, pop);
        c.rotate(swing);
        // Clapper ball swinging slightly out of phase
        c.fillStyle = '#b45309';
        c.beginPath();
        c.arc(Math.sin(t * 28 - 0.6) * 2.4, 9.5, 2.3, 0, Math.PI * 2);
        c.fill();
        // Top hanging ring
        c.strokeStyle = '#d97706';
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(0, -3.8, 2.4, 0, Math.PI * 2);
        c.stroke();
        // Rich shaded golden brass bell dome
        const bg = c.createLinearGradient(-8, -2, 8, 8);
        bg.addColorStop(0, '#fff3bf');
        bg.addColorStop(0.4, '#ffd43b');
        bg.addColorStop(0.8, '#f59f00');
        bg.addColorStop(1, '#b45309');
        c.fillStyle = bg;
        c.strokeStyle = '#92400e';
        c.lineWidth = 0.95;
        c.beginPath();
        c.moveTo(0, -2.5);
        c.bezierCurveTo(6.5, -2.5, 6.2, 4.5, 9.2, 8.2);
        c.lineTo(-9.2, 8.2);
        c.bezierCurveTo(-6.2, 4.5, -6.5, -2.5, 0, -2.5);
        c.closePath();
        c.fill();
        c.stroke();
        // Specular highlight arc
        c.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(-2.8, 0);
        c.quadraticCurveTo(-4.2, 3.2, -5.2, 6.2);
        c.stroke();
        c.restore();
      },
    });
    // Resonant golden chime soundwave arcs radiating left & right
    for (let r = 0; r < 3; r++) {
      addP({
        life: 0.62 + r * 0.1,
        delay: 0.05 + r * 0.108,
        draw(c, _p, t) {
          const rad = (11 + (18 + r * 8) * (1 - Math.pow(1 - t, 2.5))) * fit;
          c.globalAlpha = smoothStep(t, 0.1) * ((1 - t) * 0.88);
          c.strokeStyle = light ? '#f59f00' : '#ffe066';
          c.lineWidth = 2.1 * (1 - t * 0.5);
          c.lineCap = 'round';
          c.beginPath();
          c.arc(x, bellY + 3, rad, -0.65, 0.65);
          c.stroke();
          c.beginPath();
          c.arc(x, bellY + 3, rad, Math.PI - 0.65, Math.PI + 0.65);
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'bass') {
    shakeElement(opts.rowEl);
    // Pumping dark subwoofer speaker cone right on the checkbox + neon shockwave rings!
    addP({
      life: 0.82,
      draw(c, _p, t) {
        const thump = Math.sin(t * 16) ** 2 * (1 - t * 0.6);
        const r = 12.5 + thump * 3.8;
        const alpha = smoothStep(1 - t, 0.28) * 0.96;
        c.globalAlpha = smoothStep(t, 0.09) * alpha;
        c.save();
        c.translate(x, y);
        // Speaker outer chassis + rubber surround
        c.fillStyle = '#18181b';
        c.strokeStyle = '#a855f7';
        c.lineWidth = 1.6;
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        // Cone gradient + pulsing center dust cap
        const cg = c.createRadialGradient(0, 0, 1, 0, 0, r * 0.82);
        cg.addColorStop(0, '#52525b');
        cg.addColorStop(0.6, '#27272a');
        cg.addColorStop(1, '#09090b');
        c.fillStyle = cg;
        c.beginPath();
        c.arc(0, 0, r * 0.78, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#c084fc';
        c.beginPath();
        c.arc(0, 0, r * (0.28 + thump * 0.08), 0, Math.PI * 2);
        c.fill();
        c.restore();
      },
    });
    for (let r = 0; r < 3; r++) {
      addP({
        life: 0.46,
        delay: 0.035 + r * 0.16,
        draw(c, _p, t) {
          c.globalAlpha = smoothStep(t, 0.09) * ((1 - t) * (0.92 - r * 0.18));
          c.strokeStyle = r === 0 ? '#ec4899' : r === 1 ? '#a855f7' : '#38bdf8';
          c.lineWidth = (4.6 - r * 1.1) * (1 - t * 0.65);
          c.beginPath();
          const radius = 12 + (38 + r * 10) * (1 - (1 - t) ** 2.5);
          c.arc(x, y, radius * Math.min(1, ctx.maxRadius / 70), 0, Math.PI * 2);
          c.stroke();
        },
      });
    }
    return;
  }

  // Neon equalizer: live multi-band glowing LED spectrum analyzer dancing across the entire task text with floating peak-hold caps!
  if (id === 'neonEqualizer') {
    recoilCheckbox(opts.boxEl);
    const start = x + ctx.textStart;
    const span = Math.max(28, Math.min(rowWidth - ctx.textStart, 240));
    const bands = Math.max(5, Math.min(18, Math.round(span / 10)));
    const phases = Array.from({ length: bands }, (_, i) => i * 0.73 + rnd(0, 1.2));
    const freqs = Array.from({ length: bands }, (_, i) => 11 + (i % 5) * 3.4);
    const peaks = Array.from({ length: bands }, () => 0);
    const holdUntil = peaks.slice();
    let lastAge = 0;

    addP({
      life: 1.08,
      draw(c, p, t) {
        const env = smoothStep(t, 0.14) * smoothStep(1 - t, 0.22);
        const decay = (p.age - lastAge) * 9.6;
        lastAge = p.age;
        const baseY = y + 8;
        const barStep = span / bands;
        const barW = barStep - Math.min(2.4, barStep * 0.24);
        const maxSegs = 8;
        const segH = 2.3;
        const segGap = 1.15;

        c.save();
        c.globalAlpha = env;

        // Subtle dark reflective equalizer rail along the base so neon pops cleanly in light & dark themes
        c.fillStyle = light ? 'rgba(15, 23, 42, 0.16)' : 'rgba(15, 23, 42, 0.45)';
        c.beginPath();
        c.roundRect(start - 2, baseY - 1.2, span + 2, 3.0, 1.4);
        c.fill();

        for (let b = 0; b < bands; b++) {
          const f = (b + 0.5) / bands;
          const bx = start + b * barStep;
          const bell = 0.52 + 0.48 * Math.sin(f * Math.PI);
          const wave = 0.5 + 0.5 * Math.sin(t * freqs[b]! + phases[b]!);
          const beat = 0.65 + 0.35 * Math.abs(Math.sin(t * 16 - f * 4));
          const level = Math.max(0.12, Math.min(1, wave * beat * bell * smoothStep(t - f * 0.09, 0.11) * env));
          const lit = Math.max(1, Math.round(level * maxSegs));

          if (lit >= peaks[b]!) {
            peaks[b] = lit;
            holdUntil[b] = p.age + 0.065;
          } else if (p.age > holdUntil[b]!) {
            peaks[b] = Math.max(lit, peaks[b]! - decay);
          }

          for (let s = 0; s < lit; s++) {
            const sy = baseY - (s + 1) * (segH + segGap);
            const segCol =
              s < 2 ? '#06b6d4' : s < 4 ? '#22c55e' : s < 6 ? '#facc15' : '#ec4899';
            // Soft outer neon halo on upper segments
            if (s >= 4) {
              c.fillStyle = `${segCol}44`;
              c.fillRect(bx - 0.8, sy - 0.6, barW + 1.6, segH + 1.2);
            }
            c.fillStyle = segCol;
            c.beginPath();
            c.roundRect(bx, sy, barW, segH, 0.8);
            c.fill();
          }

          // Crisp floating white/gold peak-hold cap
          const peakY = baseY - (peaks[b]! + 0.6) * (segH + segGap);
          c.fillStyle = light ? '#0f172a' : '#ffffff';
          c.beginPath();
          c.roundRect(bx, peakY, barW, 1.5, 0.6);
          c.fill();
        }
        c.restore();
      },
    });
    return;
  }

  // Electric guitar shred: 6 metallic strings stretching across the task text plucked into vibrating standing waves with electric lightning arcs!
  if (id === 'guitarShred') {
    fx.sweep('gold', 0.02, 0.32, [x + 16, y - 13], [x + 32, y], [x + 16, y + 13], 2.3);
    recoilCheckbox(opts.boxEl);
    shakeElement(opts.rowEl);
    const span = Math.max(54, Math.min(rowWidth, 240));
    const stringCount = 6;
    const stringCols = ['#e2e8f0', '#cbd5e1', '#94a3b8', '#fbbf24', '#f59e0b', '#d97706'] as const;

    addP({
      life: 1.06,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.12) * smoothStep(1 - t, 0.22);
        const startX = x + 4;
        const endX = x + span;

        c.save();
        c.globalAlpha = env;

        // Miniature chrome pickup/bridge rail right beside the checkbox
        c.fillStyle = '#1e293b';
        c.strokeStyle = '#94a3b8';
        c.lineWidth = 0.8;
        c.beginPath();
        c.roundRect(x - 2, y - 10.5, 6.2, 21, 1.4);
        c.fill();
        c.stroke();
        // Pickup magnetic pole screws
        c.fillStyle = '#e2e8f0';
        for (let s = 0; s < stringCount; s++) {
          const sy = y - 8 + s * 3.2;
          c.beginPath();
          c.arc(x + 1.1, sy, 0.85, 0, Math.PI * 2);
          c.fill();
        }

        // 6 plucked standing-wave strings vibrating with harmonic shimmer across the task text
        for (let s = 0; s < stringCount; s++) {
          const sy0 = y - 8 + s * 3.2;
          const pluckDelay = s * 0.032;
          const st = Math.max(0, t - pluckDelay);
          const damp = st > 0 ? Math.exp(-st * 3.2) : 0;
          const freq = 34 + s * 5;
          const amp = (4.2 - s * 0.25) * damp;
          const lw = 0.75 + s * 0.16;

          c.beginPath();
          for (let i = 0; i <= 26; i++) {
            const f = i / 26;
            const sx = startX + (endX - startX) * f;
            const wy = sy0 + Math.sin(f * Math.PI * (1 + (s % 2))) * Math.sin(st * freq) * amp;
            if (i === 0) c.moveTo(sx, wy);
            else c.lineTo(sx, wy);
          }

          // Subtle electric cyan vibration aura on freshly struck strings
          if (damp > 0.22) {
            c.strokeStyle = s % 2 === 0 ? 'rgba(56, 189, 248, 0.55)' : 'rgba(236, 72, 153, 0.5)';
            c.lineWidth = lw + 2.4;
            c.stroke();
          }

          c.strokeStyle = light && s < 3 ? '#475569' : stringCols[s]!;
          c.lineWidth = lw;
          c.stroke();
        }

        // Glowing neon magenta/gold guitar pick strumming rapidly down across the strings!
        if (t < 0.34) {
          const pt = t / 0.34;
          const px = x + 16 + Math.sin(pt * Math.PI) * 8;
          const py = y - 13 + pt * 26;
          c.save();
          c.translate(px, py);
          c.rotate(0.45);
          c.fillStyle = '#ec4899';
          c.strokeStyle = '#fef08a';
          c.lineWidth = 1.0;
          c.beginPath();
          c.moveTo(0, -4.5);
          c.quadraticCurveTo(4.2, -3.5, 0, 4.5);
          c.quadraticCurveTo(-4.2, -3.5, 0, -4.5);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        }

        // Jagged branching electric power-chord lightning crackle arcing organically along the vibrating strings
        if (t > 0.12 && t < 0.74) {
          const lt = (t - 0.12) / 0.62;
          const boltAlpha = Math.sin(lt * Math.PI) * (0.81 + 0.19 * Math.sin(t * 32));
          const seed = Math.floor(t * 16);
          const jitterPts: [number, number][] = [];
          const bolts = 14;
          for (let k = 0; k <= bolts; k++) {
            const f = k / bolts;
            const lx = startX + 6 + f * Math.max(20, span - 12);
            const h = Math.sin((k + 1) * 12.9898 + seed * 78.233) * 43758.5453;
            const frac = h - Math.floor(h);
            const amp = k === 0 || k === bolts ? 0 : (frac * 2 - 1) * 8.2 * Math.sin(f * Math.PI);
            jitterPts.push([lx, y + amp]);
          }
          c.save();
          c.globalAlpha = env * boltAlpha;
          c.lineJoin = 'round';
          c.lineCap = 'round';
          // Wide soft cyan electric plasma halo + jagged core
          for (const [col, lw] of [
            ['rgba(56, 189, 248, 0.45)', 4.2],
            ['#38bdf8', 2.0],
            ['#ffffff', 0.9],
          ] as const) {
            c.strokeStyle = col;
            c.lineWidth = lw;
            c.beginPath();
            for (let k = 0; k < jitterPts.length; k++) {
              const [lx, ly] = jitterPts[k]!;
              if (k === 0) c.moveTo(lx, ly);
              else c.lineTo(lx, ly);
            }
            c.stroke();
          }
          // Tiny micro-fork sparks snapping off two mid-points
          c.strokeStyle = '#fde047';
          c.lineWidth = 1.0;
          for (const idx of [4, 9]) {
            const pt = jitterPts[idx];
            if (!pt) continue;
            c.beginPath();
            c.moveTo(pt[0], pt[1]);
            c.lineTo(pt[0] + 6, pt[1] + (idx === 4 ? -6.5 : 6.5));
            c.stroke();
          }
          c.restore();
        }
        c.restore();
      },
    });
    return;
  }

  // Retro cassette: detailed 80s audio cassette with dual rotating spools & glossy magnetic tape unspooling across the task text!
  if (id === 'retroCassette') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(24, Math.min(rowWidth - 14, 235));

    addP({
      life: 1.1,
      draw(c, _p, t) {
        const pop = Math.min(1, t / 0.16);
        const unspool = Math.min(1, t / 0.42);
        const alpha = smoothStep(1 - t, 0.22);

        c.save();
        c.globalAlpha = smoothStep(t, 0.1) * alpha;

        // Glossy unspooling dark magnetic tape ribbon billowing gracefully across the task text
        const tapeLen = Math.max(6, span * (1 - Math.pow(1 - unspool, 2.2)));
        c.strokeStyle = light ? '#3f2e26' : '#a8a29e';
        c.lineWidth = 2.6;
        c.lineCap = 'round';
        c.beginPath();
        const steps = 32;
        for (let i = 0; i <= steps; i++) {
          const f = i / steps;
          const tx = x + 10 + f * tapeLen;
          const loop = Math.sin(f * Math.PI * 2.6 - t * 6.5) * (6.5 + Math.sin(f * Math.PI) * 5.5);
          const ty = y + 3 + loop * smoothStep(f, 0.25) * smoothStep(t, 0.18);
          if (i === 0) c.moveTo(tx, ty);
          else c.lineTo(tx, ty);
        }
        c.stroke();
        // Glossy specular sheen along the unspooled magnetic tape
        c.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        c.lineWidth = 0.7;
        c.stroke();

        // Detailed 80s translucent audio cassette shell right on the checkbox
        c.save();
        c.translate(x + 2, y - 3 - Math.sin(t * Math.PI) * 3);
        c.scale(pop, pop);
        c.rotate(Math.sin(t * Math.PI * 2) * 0.05);

        // Rounded charcoal outer shell
        c.fillStyle = '#27272a';
        c.strokeStyle = '#09090b';
        c.lineWidth = 0.9;
        c.beginPath();
        c.roundRect(-14.5, -9.5, 29, 19, 2.2);
        c.fill();
        c.stroke();

        // Iconic warm cream + sunset orange/coral 80s paper label
        c.fillStyle = '#fef3c7';
        c.beginPath();
        c.roundRect(-12.2, -7.4, 24.4, 11.4, 1.1);
        c.fill();
        c.fillStyle = '#f97316';
        c.fillRect(-12.2, -7.4, 24.4, 2.6);
        c.fillStyle = '#ef4444';
        c.fillRect(-12.2, -4.8, 24.4, 1.4);

        // Dark recessed center tape window
        c.fillStyle = '#18181b';
        c.beginPath();
        c.roundRect(-9.2, -2.5, 18.4, 5.4, 2.2);
        c.fill();

        // Twin rotating 6-tooth white cassette spools!
        const spin = (1 - (1 - t) ** 2) * Math.PI * 5;
        for (const sx of [-5.6, 5.6]) {
          c.save();
          c.translate(sx, 0.2);
          c.rotate(spin * (sx < 0 ? 0.86 + t * 0.18 : 1.09 - t * 0.14));
          c.fillStyle = '#f8fafc';
          c.beginPath();
          c.arc(0, 0, 2.3, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#18181b';
          c.beginPath();
          c.arc(0, 0, 1.15, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = '#18181b';
          c.lineWidth = 0.65;
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            c.beginPath();
            c.moveTo(Math.cos(a) * 1.1, Math.sin(a) * 1.1);
            c.lineTo(Math.cos(a) * 2.2, Math.sin(a) * 2.2);
            c.stroke();
          }
          c.restore();
        }

        // Bottom trapezoid tape head bay + corner shell screws
        c.fillStyle = '#3f3f46';
        c.beginPath();
        c.moveTo(-8.2, 9.5);
        c.lineTo(-6.6, 5.8);
        c.lineTo(6.6, 5.8);
        c.lineTo(8.2, 9.5);
        c.closePath();
        c.fill();
        c.fillStyle = '#71717a';
        for (const [cx, cy] of [[-12.6, -7.8], [12.6, -7.8], [-12.6, 7.6], [12.6, 7.6]] as const) {
          c.beginPath();
          c.arc(cx, cy, 0.65, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();

        // Tiny synth sparkle notes floating above the unspooled tape
        for (let n = 0; n < 4; n++) {
          const nf = (n + 1) / 4.6;
          if (unspool > nf * 0.8) {
            const nx = x + 12 + tapeLen * nf;
            const ny = y - 9 - Math.sin(t * 10 + n * 1.5) * 4;
            c.fillStyle = n % 2 === 0 ? '#f97316' : '#ec4899';
            drawStar4(c, nx, ny, 2.6, 0.8);
            c.fill();
          }
        }
        c.restore();
      },
    });
    return;
  }

  // 80s boombox: metallic ghetto blaster at the end of the task text blasting neon bass arcs backward from end to start across the text!
  if (id === 'boombox') {
    recoilCheckbox(opts.boxEl);
    shakeElement(opts.rowEl);
    const span = Math.min(rowWidth, 235);
    // Sit cleanly after the text end when room allows, and clamp inside the viewport on edge-hugging narrow lines.
    const boxX = x + Math.min(span + 10, Math.max(24, maxSpan - 12));

    fx.fan('rose', 0.48, x - 4, y, Math.PI, 1.8, 16);
    fx.fan('ice', 0.66, x - 4, y, Math.PI, 1.4, 12);
    addP({
      life: 1.08,
      draw(c, _p, t) {
        const pop = Math.min(1, t / 0.14);
        const thump = Math.pow(Math.abs(Math.sin(t * 19)), 2.2) * (1 - t * 0.45);
        const alpha = smoothStep(1 - t, 0.22);

        c.save();
        c.globalAlpha = alpha;

        // Rhythmic neon soundwave arcs sweeping backward from the boombox across the task text toward the checkbox
        const travel = Math.max(20, boxX - 16 - x);
        for (let w = 0; w < 4; w++) {
          const wt = (t - 0.08 - w * Math.PI / 19) / 0.42;
          if (wt <= 0 || wt >= 1) continue;
          const wx = boxX - 16 - wt * travel;
          c.save();
          c.globalAlpha = alpha * Math.sin(wt * Math.PI) * 0.86;
          c.strokeStyle = w % 2 === 0 ? '#ec4899' : '#38bdf8';
          c.lineWidth = 2.2 * (1 - wt * 0.42);
          c.lineCap = 'round';
          c.beginPath();
          // Left-facing curved bass arc radiating back toward the checkbox
          c.arc(wx + 10, y - 1, 9 + wt * 8.5, Math.PI - 0.72, Math.PI + 0.72);
          c.stroke();
          c.restore();
        }

        // Detailed brushed-silver & charcoal 80s Boombox bouncing at the end of the task text on the bass thump
        c.save();
        c.translate(boxX, y - 3 - thump * 2.2);
        c.scale(pop * (1 + thump * 0.08), pop * (1 - thump * 0.05));

        // Top chrome carry handle
        c.strokeStyle = '#94a3b8';
        c.lineWidth = 1.8;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(-10.5, -8.5);
        c.lineTo(-10.5, -13);
        c.lineTo(10.5, -13);
        c.lineTo(10.5, -8.5);
        c.stroke();

        // Main metallic silver/slate chassis
        const bg = c.createLinearGradient(0, -9, 0, 9.5);
        bg.addColorStop(0, '#e2e8f0');
        bg.addColorStop(0.45, '#94a3b8');
        bg.addColorStop(1, '#334155');
        c.fillStyle = bg;
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.9;
        c.beginPath();
        c.roundRect(-16.5, -8.8, 33, 18.2, 2.0);
        c.fill();
        c.stroke();

        // Center black tuner strip + glowing red/green LED VU meter + cassette bay
        c.fillStyle = '#0f172a';
        c.fillRect(-5.6, -7.2, 11.2, 3.6);
        const vu = Math.max(1, Math.round(2 + thump * 5));
        for (let v = 0; v < 6; v++) {
          c.fillStyle = v < vu ? (v < 3 ? '#22c55e' : v < 5 ? '#facc15' : '#ef4444') : '#334155';
          c.fillRect(-4.6 + v * 1.55, -6.2, 1.1, 1.6);
        }
        c.fillStyle = '#1e293b';
        c.strokeStyle = '#64748b';
        c.lineWidth = 0.6;
        c.fillRect(-4.6, -2.0, 9.2, 8.2);
        c.strokeRect(-4.6, -2.0, 9.2, 8.2);
        c.fillStyle = '#e2e8f0';
        c.beginPath();
        c.arc(-1.8, 2.1, 1.1, 0, Math.PI * 2);
        c.arc(1.8, 2.1, 1.1, 0, Math.PI * 2);
        c.fill();

        // Twin large chrome-ringed woofers visibly pumping out with the beat!
        const coneR = 5.0 + thump * 1.3;
        for (const wx of [-10.8, 10.8]) {
          c.fillStyle = '#09090b';
          c.strokeStyle = '#f8fafc';
          c.lineWidth = 1.0;
          c.beginPath();
          c.arc(wx, 0.8, coneR, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          // Speaker grille ring & glowing center dust cap
          c.strokeStyle = '#52525b';
          c.lineWidth = 0.65;
          c.beginPath();
          c.arc(wx, 0.8, coneR * 0.65, 0, Math.PI * 2);
          c.stroke();
          c.fillStyle = '#ec4899';
          c.beginPath();
          c.arc(wx, 0.8, 1.5 + thump * 0.5, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
        c.restore();
      },
    });
    return;
  }
}
