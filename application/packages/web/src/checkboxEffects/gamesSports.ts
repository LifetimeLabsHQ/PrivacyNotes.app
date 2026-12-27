import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  trace,
  rnd,
  drawStar4,
  drawHeart,
  shakeElement,
  pulseGoldCheckbox,
  recoilCheckbox,
  rainbowPulseCheckbox,
  type EffectContext,
} from './engine';
import { accents, fitRise, smoothStep } from './motion';

export function playGamesSportsEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const fx = accents(ctx);
  const { x, y, rim, opts, rowWidth, textStart, maxSpan, light } = ctx;

  if (id === 'pac') {
    const span = Math.max(30, Math.min(rowWidth - 8, 260));
    const dots = Math.max(6, Math.round(span / 20));
    fx.pixels('gold', 0.57, x + span * 0.7, y - 7, 3, -10);
    fx.pixels('gold', 0.69, x + span * 0.82, y - 6, 6, -8);
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const px = x + 6 + span * t;
        const alpha = smoothStep(1 - t, 0.16);
        c.globalAlpha = smoothStep(t, 0.11) * alpha;
        // Classic neon-blue arcade maze corridor walls above & below row
        c.strokeStyle = 'rgba(37, 99, 235, 0.58)';
        c.lineWidth = 1.8;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(x + 6, y - 10.5);
        c.lineTo(x + span + 8, y - 10.5);
        c.moveTo(x + 6, y + 10.5);
        c.lineTo(x + span + 8, y + 10.5);
        c.stroke();
        // Glowing cream pellets disappearing right into Pac-Man's mouth
        for (let i = 1; i <= dots; i++) {
          const dx = x + 6 + (i / dots) * span;
          if (dx > px + 4) {
            const isPower = i === dots;
            c.fillStyle = isPower ? '#fef08a' : (light ? '#f59f00' : '#fff3bf');
            c.beginPath();
            c.arc(dx, y, isPower ? 3.4 : 2.1, 0, Math.PI * 2);
            c.fill();
          }
        }
        // Cute frightened blue arcade ghost fleeing just ahead of Pac-Man!
        const gx = x + 28 + span * Math.min(1, t * 0.94);
        const remaining = x + span + 14 - gx;
        if (remaining > 0) {
          c.save();
          c.globalAlpha *= smoothStep(remaining, Math.min(16, span * 0.35));
          c.translate(gx, y);
          c.fillStyle = '#2563eb';
          c.strokeStyle = '#1e3a8a';
          c.lineWidth = 0.8;
          c.beginPath();
          c.arc(0, -1.5, 6.2, Math.PI, 0);
          c.lineTo(6.2, 5.8);
          c.lineTo(3.2, 3.6);
          c.lineTo(0, 5.8);
          c.lineTo(-3.2, 3.6);
          c.lineTo(-6.2, 5.8);
          c.closePath();
          c.fill();
          c.stroke();
          // Scared white eyes + wavy pink mouth
          c.fillStyle = '#ffffff';
          c.fillRect(-3, -2.8, 1.8, 1.8);
          c.fillRect(1.2, -2.8, 1.8, 1.8);
          c.strokeStyle = '#fda4af';
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(-3.5, 1.6);
          c.lineTo(-1.8, 0.5);
          c.lineTo(0, 1.6);
          c.lineTo(1.8, 0.5);
          c.lineTo(3.5, 1.6);
          c.stroke();
          c.restore();
        }
        // Glossy 3D-shaded yellow Pac-Man chomping briskly with eye
        const m = 0.08 + 0.68 * Math.abs(Math.sin(t * 36));
        const pg = c.createRadialGradient(px - 2.5, y - 2.5, 1, px, y, 9.2);
        pg.addColorStop(0, '#fef08a');
        pg.addColorStop(0.55, '#facc15');
        pg.addColorStop(1, '#d97706');
        c.fillStyle = pg;
        c.strokeStyle = '#92400e';
        c.lineWidth = 0.9;
        c.beginPath();
        c.moveTo(px, y);
        c.arc(px, y, 8.6, m, Math.PI * 2 - m);
        c.closePath();
        c.fill();
        c.stroke();
        c.fillStyle = '#18181b';
        c.beginPath();
        c.arc(px + 1.2, y - 4.2, 1.15, 0, Math.PI * 2);
        c.fill();
      },
    });
    return;
  }

  if (id === 'coin') {
    const height = fitRise(ctx, 44, 14);
    const scoreRise = fitRise(ctx, 40, 10);
    fx.shine('gold', 0.21, x - 6, y - height - 6, 5.2, 0.27);
    addP({
      life: 0.84,
      draw(c, _p, t) {
        const lift = Math.min(1, t / 0.82);
        const arc = 4 * lift * (1 - lift);
        const cy = y - height * arc;
        const spin = Math.cos(lift * Math.PI * 4);
        const rx = Math.max(1.8, Math.abs(spin) * 8.6);
        c.globalAlpha = smoothStep(t, 0.082) * smoothStep(1 - t, 0.22);

        // 3D coin rim edge thickness behind face
        c.fillStyle = '#b45309';
        c.beginPath();
        c.ellipse(x + (spin * 1.4), cy, rx, 9.2, 0, 0, Math.PI * 2);
        c.fill();

        // Gleaming brushed gold face
        const cg = c.createLinearGradient(x - rx, cy - 9, x + rx, cy + 9);
        cg.addColorStop(0, '#fff9db');
        cg.addColorStop(0.4, '#ffd43b');
        cg.addColorStop(0.85, '#f59f00');
        cg.addColorStop(1, '#d97706');
        c.fillStyle = cg;
        c.strokeStyle = '#92400e';
        c.lineWidth = 1;
        c.beginPath();
        c.ellipse(x, cy, rx, 9.2, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();

        // Embossed inner ridge & classic vertical slot bar when facing forward
        if (rx > 3.5) {
          c.strokeStyle = '#fff3bf';
          c.lineWidth = 0.85;
          c.beginPath();
          c.ellipse(x, cy, rx * 0.72, 6.8, 0, 0, Math.PI * 2);
          c.stroke();
          c.fillStyle = '#d97706';
          c.fillRect(x - rx * 0.16, cy - 4.2, rx * 0.32, 8.4);
        }

        // Bright star glint at the peak of the flip
        if (t > 0.3 && t < 0.65) {
          const gt = Math.sin(((t - 0.3) / 0.35) * Math.PI);
          c.fillStyle = '#ffffff';
          drawStar4(c, x + 7, cy - 8, 5.2 * gt, 1.3);
          c.fill();
        }
      },
    });
    addP({
      life: 0.76,
      delay: 0.16,
      draw(c, _p, t) {
        c.globalAlpha = smoothStep(t, 0.082) * smoothStep(1 - t, 0.4);
        c.font = '900 10px ui-monospace, "Arial Black", monospace';
        // The RTL canvas swaps explicit sides. An inherited "start" can put the score over the coin.
        c.direction = 'ltr';
        c.textAlign = 'left';
        c.lineWidth = 2.4;
        c.strokeStyle = '#451a03';
        const scoreY = y - scoreRise * (0.55 + 0.45 * t);
        c.strokeText('+100', x + 13, scoreY);
        c.fillStyle = '#fef08a';
        c.fillText('+100', x + 13, scoreY);
      },
    });
    return;
  }

  if (id === 'pinball') {
    // 3 glowing retro arcade pinball mushroom bumpers + shiny chrome steel ball ricocheting between them!
    const span = Math.min(maxSpan, 148, Math.max(74, rowWidth));
    const bumpers = [
      { bx: x + span * 0.25, by: y - 16, col: '#ef4444', hi: '#fecaca' },
      { bx: x + span * 0.52, by: y + 8, col: '#3b82f6', hi: '#bfdbfe' },
      { bx: x + span * 0.78, by: y - 14, col: '#f59e0b', hi: '#fef08a' },
    ];
    const path: [number, number][] = [
      [x, y],
      [bumpers[0]!.bx - 5, bumpers[0]!.by + 6],
      [bumpers[1]!.bx - 6, bumpers[1]!.by - 5],
      [bumpers[2]!.bx - 6, bumpers[2]!.by + 5],
      [x + span, y + 6],
    ];
    const segmentsPerLife = (path.length - 1) * 1.12;
    bumpers.forEach(({ bx, by }, i) => {
      const contact = ((i + 1) * 1.05) / segmentsPerLife;
      fx.fan(i === 1 ? 'ice' : 'gold', contact, bx, by, i === 1 ? 1.4 : -1.3, 1.7, 15);
    });
    addP({
      life: 1.05,
      trail: [],
      update(p, _dt, t) {
        const segs = path.length - 1;
        const prog = Math.min(segs, t * segmentsPerLife);
        const idx = Math.min(segs - 1, Math.floor(prog));
        const f = prog - idx;
        p.x = path[idx]![0] + (path[idx + 1]![0] - path[idx]![0]) * f;
        p.y = path[idx]![1] + (path[idx + 1]![1] - path[idx]![1]) * f;
        trace(p, p.x, p.y, 10);
      },
      draw(c, p, t) {
        const alpha = smoothStep(1 - t, 0.22);
        c.globalAlpha = smoothStep(t, 0.105) * alpha;
        // Draw glowing neon bumpers that pop & flash right as the steel ball bounces off each one
        for (const [i, b] of bumpers.entries()) {
          const sinceHit = t - (i + 1) / segmentsPerLife;
          const flash = smoothStep(sinceHit, 0.036) * (1 - smoothStep(sinceHit - 0.036, 0.13));
          const sc = 1 + flash * 0.35;
          c.save();
          c.translate(b.bx, b.by);
          c.scale(sc, sc);
          if (flash > 0.05) {
            c.strokeStyle = b.hi;
            c.lineWidth = 2 * flash;
            c.beginPath();
            c.arc(0, 0, 8 + (1 - flash) * 10, 0, Math.PI * 2);
            c.stroke();
          }
          c.fillStyle = b.col;
          c.strokeStyle = '#ffffff';
          c.lineWidth = 1.4;
          c.beginPath();
          c.arc(0, 0, 7.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = flash > 0.2 ? '#ffffff' : b.hi;
          c.beginPath();
          c.arc(0, 0, 3.4, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
        // Luminous neon speed trail behind the chrome pinball
        for (let k = 1; k < p.trail!.length; k++) {
          const f = k / p.trail!.length;
          c.globalAlpha = smoothStep(t, 0.105) * (f * alpha * 0.55);
          c.strokeStyle = '#7dd3fc';
          c.lineWidth = f * 3.8;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(p.trail![k - 1]![0], p.trail![k - 1]![1]);
          c.lineTo(p.trail![k]![0], p.trail![k]![1]);
          c.stroke();
        }
        // Polished chrome steel pinball
        c.globalAlpha = smoothStep(t, 0.105) * alpha;
        const sg = c.createRadialGradient(p.x! - 1.5, p.y! - 1.5, 0.4, p.x!, p.y!, 4.5);
        sg.addColorStop(0, '#ffffff');
        sg.addColorStop(0.5, '#cbd5e1');
        sg.addColorStop(1, '#334155');
        c.fillStyle = sg;
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.7;
        c.beginPath();
        c.arc(p.x!, p.y!, 4.2, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      },
    });
    return;
  }

  if (id === 'dice') {
    const pipLayouts: [number, number][][] = [
      [[0, 0]],
      [[-3.2, -3.2], [3.2, 3.2]],
      [[-3.2, -3.2], [0, 0], [3.2, 3.2]],
      [[-3.2, -3.2], [3.2, -3.2], [-3.2, 3.2], [3.2, 3.2]],
      [[-3.2, -3.2], [3.2, -3.2], [0, 0], [-3.2, 3.2], [3.2, 3.2]],
      [[-3.2, -3.4], [3.2, -3.4], [-3.2, 0], [3.2, 0], [-3.2, 3.4], [3.2, 3.4]],
    ];
    // Twin shaded casino dice (ivory + ruby) bouncing and rolling to double sixes!
    const pair = [
      { tx: 18, ty: -4, arc: fitRise(ctx, 28, 15), delay: 0, bg: '#ffffff', rim: '#475569', pip: '#18181b', tilt: -0.14 },
      { tx: 37, ty: 2, arc: fitRise(ctx, 34, 10), delay: 0.06, bg: '#dc2626', rim: '#7f1d1d', pip: '#ffffff', tilt: 0.18 },
    ] as const;
    for (const d of pair) {
      fx.ripple('graphite', d.delay + 0.56, 0.28, x + d.tx, y + d.ty + 8, 12, 2.7);
      addP({
        life: 0.96,
        delay: d.delay,
        draw(c, _p, t) {
          // Two-hop realistic tumble + crisp settle bounce
          const landT = 0.62;
          const f = Math.min(1, t / landT);
          const bounce =
            t < 0.44 ? Math.sin((t / 0.44) * Math.PI) * d.arc
              : t < landT ? Math.sin(((t - 0.44) / (landT - 0.44)) * Math.PI) * (d.arc * 0.28)
                : 0;
          const dx = x + d.tx * f;
          const dy = y + d.ty - bounce;
          const rot = d.tilt + Math.PI * 4 * (1 - (1 - f) ** 1.4);
          const faceIdx = t < landT ? Math.floor(f * 12) % 6 : 5;
          const alpha = smoothStep(1 - t, 0.22);
          c.globalAlpha = smoothStep(t, 0.085) * alpha;
          // Soft shadow on the row below the airborne die
          c.fillStyle = 'rgba(15, 23, 42, 0.22)';
          c.beginPath();
          c.ellipse(dx, y + d.ty + 7.5, Math.max(3, 7 - bounce * 0.12), 1.8, 0, 0, Math.PI * 2);
          c.fill();

          c.save();
          c.translate(dx, dy);
          c.rotate(rot);
          c.fillStyle = d.bg;
          c.strokeStyle = d.rim;
          c.lineWidth = 1.15;
          c.beginPath();
          c.roundRect(-7, -7, 14, 14, 3);
          c.fill();
          c.stroke();
          // Subtle inner bevel highlight
          c.strokeStyle = 'rgba(255,255,255,0.45)';
          c.lineWidth = 0.7;
          c.beginPath();
          c.roundRect(-5.8, -5.8, 11.6, 11.6, 2);
          c.stroke();
          c.fillStyle = d.pip;
          for (const [px, py] of pipLayouts[faceIdx]!) {
            c.beginPath();
            c.arc(px, py, 1.35, 0, Math.PI * 2);
            c.fill();
          }
          c.restore();
        },
      });
    }
    return;
  }

  if (id === 'levelup') {
    const height = fitRise(ctx, 44, 0);
    for (const side of [-1, 1]) {
      fx.pixels('gold', 0.16, x + side * 13, y - 3, side * 4, -24);
    }
    // RPG golden pillar of light + ascending green/gold upgrade chevrons + bold embossed LVL UP! banner!
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const env = Math.sin(Math.min(1, t / 0.9) * Math.PI);
        // Radiant vertical golden pillar rising from checkbox
        c.globalAlpha = env * 0.52;
        const pg = c.createLinearGradient(x, y + 6, x, y - height);
        pg.addColorStop(0, 'rgba(250, 204, 21, 0.9)');
        pg.addColorStop(0.55, 'rgba(254, 240, 138, 0.55)');
        pg.addColorStop(1, 'rgba(254, 240, 138, 0)');
        c.fillStyle = pg;
        c.fillRect(x - 14, y - height, 28, height + 6);
        // 3 rising golden upward chevrons
        for (let k = 0; k < 3; k++) {
          const ct = (t * 1.8 + k * 0.33) % 1;
          const cy = y + 2 - ct * height * (32 / 44);
          c.globalAlpha = Math.sin(ct * Math.PI) * env * 0.9;
          c.strokeStyle = k % 2 === 0 ? '#fde047' : '#4ade80';
          c.lineWidth = 2.2;
          c.lineCap = 'round';
          c.lineJoin = 'round';
          c.beginPath();
          c.moveTo(x - 8, cy + 4);
          c.lineTo(x, cy - 2);
          c.lineTo(x + 8, cy + 4);
          c.stroke();
        }
        // Bold golden-outlined LVL UP! banner floating above
        const pop = t < 0.16 ? 0.55 + 0.6 * (t / 0.16) : t < 0.28 ? 1.15 - 0.15 * ((t - 0.16) / 0.12) : 1;
        c.globalAlpha = smoothStep(t, 0.096) * smoothStep(1 - t, 0.28);
        c.save();
        c.translate(x + 8, y - height * (0.5 + t * 14 / 44));
        c.scale(pop, pop);
        c.font = '900 11px system-ui, -apple-system, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.strokeStyle = '#78350f';
        c.lineWidth = 3.2;
        c.lineJoin = 'round';
        c.strokeText('LVL UP!', 0, 0);
        const tg = c.createLinearGradient(0, -6, 0, 6);
        tg.addColorStop(0, '#fffbeb');
        tg.addColorStop(0.5, '#fde047');
        tg.addColorStop(1, '#f59e0b');
        c.fillStyle = tg;
        c.fillText('LVL UP!', 0, 0);
        c.restore();
      },
    });
    // Rising golden diamond sparkles
    for (let i = 0; i < 8; i++) {
      const ox = rnd(-16, 16);
      addP({
        life: rnd(0.55, 0.85),
        delay: i * 0.04,
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI);
          c.fillStyle = i % 2 === 0 ? '#fde047' : '#ffffff';
          drawStar4(c, x + ox, y + 4 - t * height, 3.6, 1);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'pixel') {
    // 20 chunky retro 8-bit beveled pixel blocks exploding in stepped arcade motion
    const pixPal = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#38bdf8', '#a855f7'];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + rnd(-0.22, 0.22);
      const sp = rnd(58, 128);
      const sz = i % 3 === 0 ? 6 : 4;
      const col = pixPal[i % pixPal.length]!;
      addP({
        life: rnd(0.55, 0.85),
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 34,
        sz,
        col,
        update(p, dt) {
          p.vy! += 220 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.min(1, Math.ceil(t * 20) / 4) * Math.ceil((1 - t) * 5) / 5;
          const px = Math.round(p.x! / 2) * 2;
          const py = Math.round(p.y! / 2) * 2;
          const s = p.sz!;
          c.fillStyle = p.col!;
          c.fillRect(px, py, s, s);
          // Crisp retro top-left highlight & dark bottom-right bevel
          c.fillStyle = 'rgba(255, 255, 255, 0.45)';
          c.fillRect(px, py, s, 1.5);
          c.fillStyle = 'rgba(15, 23, 42, 0.4)';
          c.fillRect(px, py + s - 1.5, s, 1.5);
        },
      });
    }
    // Bold shadowed arcade 1UP! floating badge
    addP({
      life: 0.82,
      draw(c, _p, t) {
        const sc = t < 0.16 ? 0.6 + 0.55 * (t / 0.16) : t < 0.28 ? 1.15 - 0.15 * ((t - 0.16) / 0.12) : 1;
        c.globalAlpha = smoothStep(t, 0.13) * smoothStep(1 - t, 0.32);
        const py = Math.round((y - 14 - 20 * t) / 2) * 2;
        c.translate(Math.round(x), py);
        c.scale(sc, sc);
        c.font = '900 11px ui-monospace, monospace';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.strokeStyle = '#052e16';
        c.lineWidth = 3;
        c.lineJoin = 'round';
        c.strokeText('1UP!', 0, 0);
        c.fillStyle = '#4ade80';
        c.fillText('1UP!', 0, 0);
      },
    });
    return;
  }

  if (id === 'bowling') {
    function drawPin(c: CanvasRenderingContext2D, stripeHeight: number) {
      c.fillStyle = '#ffffff';
      c.strokeStyle = '#64748b';
      c.lineWidth = 0.85;
      c.beginPath();
      c.moveTo(-1.8, -6);
      c.quadraticCurveTo(0, -7.2, 1.8, -6);
      c.quadraticCurveTo(1.5, -2.5, 2.8, 1);
      c.quadraticCurveTo(3, 4.5, 2, 5.5);
      c.lineTo(-2, 5.5);
      c.quadraticCurveTo(-3, 4.5, -2.8, 1);
      c.quadraticCurveTo(-1.5, -2.5, -1.8, -6);
      c.closePath();
      c.fill();
      c.stroke();
      c.fillStyle = '#e03131';
      c.fillRect(-1.7, -3.2, 3.4, stripeHeight);
    }

    const pinX = x + Math.min(Math.max(rowWidth - 10, 44), 180);
    const pinCoords: [number, number][] = [
      [pinX - 3, y],
      [pinX + 3, y - 4],
      [pinX + 3, y + 4],
      [pinX + 8, y - 6],
      [pinX + 8, y + 6],
    ];
    // Standing triangle of pins waiting at the lane end until impact
    fx.sweep('indigo', 0, 0.37, [x + 6, y + 4], [(x + pinX) / 2, y + 9], [pinX, y + 4]);
    addP({
      life: 0.41,
      draw(c, _p, t) {
        c.globalAlpha = smoothStep(t, 0.24) * (1 - smoothStep(t - 0.85, 0.15));
        // Subtle polished alley guide lines
        c.strokeStyle = light ? 'rgba(180, 125, 65, 0.35)' : 'rgba(251, 191, 36, 0.25)';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(x + 8, y + 6.5);
        c.lineTo(pinX + 12, y + 6.5);
        c.stroke();
        pinCoords.forEach(([px, py]) => {
          c.save();
          c.translate(px, py);
          drawPin(c, 1.4);
          c.restore();
        });
      },
    });
    // Glossy 3D cobalt-marbled bowling ball rolling cleanly into the pocket
    addP({
      life: 0.36,
      draw(c, _p, t) {
        const bx = x + 6 + (pinX - x - 6) * t;
        c.globalAlpha = smoothStep(t, 0.17) * smoothStep(1 - t, 0.12);
        // Ground shadow
        c.fillStyle = 'rgba(15, 23, 42, 0.25)';
        c.beginPath();
        c.ellipse(bx, y + 7.5, 6.5, 2, 0, 0, Math.PI * 2);
        c.fill();
        c.save();
        c.translate(bx, y);
        const bg = c.createRadialGradient(-2.5, -2.5, 1, 0, 0, 8.2);
        bg.addColorStop(0, '#60a5fa');
        bg.addColorStop(0.45, '#1e3a8a');
        bg.addColorStop(1, '#090d16');
        c.fillStyle = bg;
        c.beginPath();
        c.arc(0, 0, 8, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.8;
        c.stroke();
        // Rotating 3 finger holes
        c.rotate(t * 16);
        c.fillStyle = '#020617';
        c.beginPath();
        c.arc(-2.1, -2.1, 1.15, 0, Math.PI * 2);
        c.arc(2.1, -2.1, 1.15, 0, Math.PI * 2);
        c.arc(0, 1.8, 1.25, 0, Math.PI * 2);
        c.fill();
        c.restore();
        // Glossy specular dome highlight
        c.fillStyle = 'rgba(255, 255, 255, 0.45)';
        c.beginPath();
        c.ellipse(bx - 2.6, y - 3, 2.3, 1.3, -0.5, 0, Math.PI * 2);
        c.fill();
      },
      onEnd() {
        shakeElement(opts.rowEl);
        // Launch each pin from its standing position.
        for (const [px, py] of pinCoords) {
          const a = rnd(-1.5, 0.75);
          const sp = rnd(75, 160);
          addP({
            life: 0.66,
            x: px,
            y: py,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp - 52,
            rot: rnd(-0.3, 0.3),
            spin: rnd(-16, 16),
            update(p, dt) {
              p.vy! += 250 * dt;
              p.x! += p.vx! * dt;
              p.y! += p.vy! * dt;
              p.rot! += p.spin! * dt;
            },
            draw(c, p, t) {
              c.globalAlpha = smoothStep(1 - t, 0.32);
              c.translate(p.x!, p.y!);
              c.rotate(p.rot!);
              drawPin(c, 1.5);
            },
          });
        }
        addP({
          life: 0.65,
          draw(c, _p, t) {
            const sc = t < 0.2 ? 0.5 + 0.7 * (t / 0.2) : t < 0.32 ? 1.2 - 0.2 * ((t - 0.2) / 0.12) : 1;
            c.globalAlpha = smoothStep(t, 0.11) * smoothStep(1 - t, 0.35);
            c.translate(pinX, y - 15 - t * 8);
            c.scale(sc, sc);
            c.font = '900 10px system-ui, -apple-system, sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.strokeStyle = '#7f1d1d';
            c.lineWidth = 2.6;
            c.lineJoin = 'round';
            c.strokeText('STRIKE!', 0, 0);
            c.fillStyle = '#ffd43b';
            c.fillText('STRIKE!', 0, 0);
          },
        });
      },
    });
    return;
  }

  if (id === 'bullseye') {
    // Classic red/white/gold archery target behind checkbox + feathered arrow skewering dead center!
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const hit = Math.min(1, t / 0.22);
        const alpha = smoothStep(1 - t, 0.24);
        const targetPop = t < 0.14 ? t / 0.14 : 1;
        c.globalAlpha = smoothStep(t, 0.12) * alpha;
        // Concentric Olympic archery target centered on checkbox
        c.save();
        c.translate(x, y);
        c.scale(targetPop, targetPop);
        const rings: [number, string][] = [
          [14, '#ffffff'],
          [11.5, '#ef4444'],
          [8.2, '#ffffff'],
          [5, '#ef4444'],
          [2.4, '#facc15'],
        ];
        rings.forEach(([r, col]) => {
          c.fillStyle = col;
          c.beginPath();
          c.arc(0, 0, r, 0, Math.PI * 2);
          c.fill();
        });
        c.strokeStyle = '#1e293b';
        c.lineWidth = 0.9;
        c.beginPath();
        c.arc(0, 0, 14, 0, Math.PI * 2);
        c.stroke();
        c.restore();
        // Expanding golden impact ring once arrow strikes
        if (t > 0.22) {
          const rt = (t - 0.22) / 0.78;
          c.save();
          c.globalAlpha = (1 - rt) * 0.85;
          c.strokeStyle = '#f59e0b';
          c.lineWidth = 2.2 * (1 - rt);
          c.beginPath();
          c.arc(x, y, 14 + rt * 16, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        }
        // Feathered wooden arrow streaking in from upper-left and quivering on impact
        const dist = 54 * (1 - hit);
        const wobble = t > 0.22 ? Math.sin((t - 0.22) * 46) * 0.19 * Math.exp(-8 * (t - 0.22)) : 0;
        c.save();
        c.translate(x - dist * 0.86, y - dist * 0.52);
        c.rotate(0.54 + wobble);
        // Steel arrowhead buried into center
        c.fillStyle = '#94a3b8';
        c.beginPath();
        c.moveTo(2, 0);
        c.lineTo(-4.5, -2.8);
        c.lineTo(-3, 0);
        c.lineTo(-4.5, 2.8);
        c.closePath();
        c.fill();
        // Warm wooden shaft
        c.strokeStyle = '#92400e';
        c.lineWidth = 2.3;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-25, 0);
        c.lineTo(-2, 0);
        c.stroke();
        // Crisp crimson-and-white feathered fletching
        c.fillStyle = '#dc2626';
        c.beginPath();
        c.moveTo(-18, -0.8);
        c.lineTo(-26, -5.5);
        c.lineTo(-28, -4.5);
        c.lineTo(-22, -0.8);
        c.closePath();
        c.fill();
        c.beginPath();
        c.moveTo(-18, 0.8);
        c.lineTo(-26, 5.5);
        c.lineTo(-28, 4.5);
        c.lineTo(-22, 0.8);
        c.closePath();
        c.fill();
        c.restore();
      },
    });
    return;
  }

  if (id === 'trophy') {
    const size = Math.min(1, Math.max(0.5, (ctx.spaceAbove - rim - 2) / 36));
    const baseSeatY = y - rim - 2;
    fx.shine('gold', 0.31, x - 11 * size, baseSeatY - 27 * size, 6 * size);
    fx.shine('gold', 0.51, x + 10 * size, baseSeatY - 28 * size, 4.4 * size);
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const pop = t < 0.2 ? 0.35 + 0.78 * (t / 0.2) : t < 0.32 ? 1.13 - 0.13 * ((t - 0.2) / 0.12) : 1;
        const alpha = smoothStep(1 - t, 0.26);
        const ty = baseSeatY - size * (14 * Math.sin(Math.min(1, t / 0.42) * Math.PI * 0.5) + t * 4);
        c.globalAlpha = smoothStep(t, 0.09) * alpha;
        c.translate(x, ty);
        c.scale(pop * size, pop * size);

        // Radiant golden victory sunburst behind cup
        const halo = c.createRadialGradient(0, -4, 1, 0, -4, 20);
        halo.addColorStop(0, 'rgba(255, 224, 102, 0.52)');
        halo.addColorStop(1, 'rgba(255, 224, 102, 0)');
        c.fillStyle = halo;
        c.beginPath();
        c.arc(0, -4, 20, 0, Math.PI * 2);
        c.fill();

        // Ornate curved championship handles
        c.strokeStyle = '#d97706';
        c.lineWidth = 2.0;
        c.beginPath();
        c.arc(-8.5, -5, 4.2, Math.PI * 0.52, Math.PI * 1.48);
        c.stroke();
        c.beginPath();
        c.arc(8.5, -5, 4.2, -Math.PI * 0.48, Math.PI * 0.48);
        c.stroke();

        // Brushed metallic gold chalice cup
        const cupG = c.createLinearGradient(-9, -10, 9, 4);
        cupG.addColorStop(0, '#fff3bf');
        cupG.addColorStop(0.32, '#ffd43b');
        cupG.addColorStop(0.7, '#f59f00');
        cupG.addColorStop(1, '#c95a00');
        c.fillStyle = cupG;
        c.strokeStyle = '#9c3608';
        c.lineWidth = 0.95;
        c.beginPath();
        c.moveTo(-9, -10.5);
        c.lineTo(9, -10.5);
        c.bezierCurveTo(8.8, -1, 5, 3.2, 0, 4.2);
        c.bezierCurveTo(-5, 3.2, -8.8, -1, -9, -10.5);
        c.closePath();
        c.fill();
        c.stroke();

        // Rim lip + specular vertical highlight
        c.fillStyle = '#fff9db';
        c.fillRect(-9.4, -11.5, 18.8, 2.0);
        c.strokeRect(-9.4, -11.5, 18.8, 2.0);
        c.fillStyle = 'rgba(255, 255, 255, 0.52)';
        c.beginPath();
        c.ellipse(-4, -5.2, 1.5, 4.2, -0.1, 0, Math.PI * 2);
        c.fill();

        // Engraved center star emblem
        c.fillStyle = '#fff9db';
        drawStar4(c, 0, -4.5, 3.2, 1.1);
        c.fill();

        // Fluted stem + dark mahogany plinth with gold nameplate
        c.fillStyle = '#f59f00';
        c.fillRect(-2, 4, 4, 4.6);
        c.fillStyle = '#5c2d16';
        c.strokeStyle = '#2d160a';
        c.lineWidth = 0.85;
        c.beginPath();
        c.roundRect(-7.5, 8.2, 15, 4.4, 1.2);
        c.fill();
        c.stroke();
        c.fillStyle = '#ffd43b';
        c.fillRect(-4.2, 9.6, 8.4, 1.8);
      },
    });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      addP({
        life: 0.62,
        delay: 0.14 + i * 0.02,
        draw(c, _p, t) {
          c.globalAlpha = 1 - t;
          c.fillStyle = i % 2 === 0 ? '#ffd43b' : '#ffffff';
          drawStar4(c, x + Math.cos(a) * (12 + 22 * t), baseSeatY - 14 + Math.sin(a) * (12 + 22 * t), 3.8 * (1 - t * 0.35), 1.0);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'boomerang') {
    const reach = Math.max(32, Math.min(rowWidth - 6, 220));
    fx.arc('copper', 0.28, 0.46, x + reach - 19, y, 25, 25, -1.4, 2.8);
    addP({
      life: 1.0,
      trail: [],
      update(p, _dt, t) {
        const ang = t * Math.PI * 2;
        p.x = x + Math.sin(t * Math.PI) * reach;
        p.y = y - Math.sin(ang) * 20;
        trace(p, p.x, p.y, 12);
      },
      draw(c, p, t) {
        const alpha = smoothStep(1 - t, 0.16) * 0.98;
        // Smooth whoosh wind trail looping out and back
        for (let k = 1; k < p.trail!.length; k++) {
          const f = k / p.trail!.length;
          c.globalAlpha = smoothStep(t, 0.09) * (f * alpha * 0.35);
          c.strokeStyle = '#fb923c';
          c.lineWidth = f * 3;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(p.trail![k - 1]![0], p.trail![k - 1]![1]);
          c.lineTo(p.trail![k]![0], p.trail![k]![1]);
          c.stroke();
        }
        // Detailed painted Australian wood boomerang spinning smoothly
        c.globalAlpha = smoothStep(t, 0.09) * alpha;
        c.translate(p.x!, p.y!);
        c.rotate(t * 26);
        // Sculpted curved wing silhouette
        c.fillStyle = '#c2410c';
        c.strokeStyle = '#431407';
        c.lineWidth = 0.9;
        c.beginPath();
        c.moveTo(-10, 5.5);
        c.quadraticCurveTo(-1, -9.5, 10, 5.5);
        c.quadraticCurveTo(10.5, 7.6, 8, 7.2);
        c.quadraticCurveTo(0, -3.5, -8, 7.2);
        c.quadraticCurveTo(-10.5, 7.6, -10, 5.5);
        c.closePath();
        c.fill();
        c.stroke();
        // Painted ochre & white tribal wing bands
        c.strokeStyle = '#fde047';
        c.lineWidth = 1.6;
        c.beginPath();
        c.moveTo(-7.2, 2.5);
        c.lineTo(-4.8, 4.4);
        c.moveTo(7.2, 2.5);
        c.lineTo(4.8, 4.4);
        c.stroke();
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(0, -1.5, 1.2, 0, Math.PI * 2);
        c.fill();
      },
    });
    return;
  }

  // Zelda (Master Sword / Hyrule): three 3D beveled metallic gold triangles converge into the Triforce with radiant sunburst!
  if (id === 'triforce') {
    fx.shine('gold', 0.39, x, y - 15, 6.2, 0.48);
    // High-fidelity Zelda Triforce framing the checkbox: Power (top), Wisdom (bottom-left),
    // and Courage (bottom-right) spiral in with 3D metallic flips and lock cleanly AROUND
    // the checkbox so the checked box sits inside the glowing heart of the Triforce!
    pulseGoldCheckbox(opts.boxEl);
    const s = 11.2;
    const h = s * 0.866;
    const drawSacredTri = (
      c: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      flipX: number,
      glintBoost: number,
    ) => {
      c.save();
      c.translate(cx, cy);
      c.scale(Math.max(0.18, Math.abs(flipX)), 1);
      const topY = -h * 0.56;
      const botY = h * 0.44;
      // Rich 3D beveled metallic gold triangle (3 faceted inner sub-triangles)
      const g = c.createLinearGradient(-s * 0.5, topY, s * 0.5, botY);
      g.addColorStop(0, '#fffbeb');
      g.addColorStop(0.38, '#fde047');
      g.addColorStop(0.72, '#eab308');
      g.addColorStop(1, '#b45309');
      c.fillStyle = g;
      c.strokeStyle = '#78350f';
      c.lineWidth = 0.95;
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(0, topY);
      c.lineTo(s * 0.5, botY);
      c.lineTo(-s * 0.5, botY);
      c.closePath();
      c.fill();
      c.stroke();

      // Inner pyramidal bevel facets meeting at the triangle center
      c.fillStyle = `rgba(255, 255, 255, ${0.34 + 0.45 * glintBoost})`;
      c.beginPath();
      c.moveTo(0, topY + 0.7);
      c.lineTo(0, 0.3);
      c.lineTo(-s * 0.44, botY - 0.5);
      c.closePath();
      c.fill();

      c.fillStyle = 'rgba(146, 64, 14, 0.28)';
      c.beginPath();
      c.moveTo(0, 0.3);
      c.lineTo(s * 0.44, botY - 0.5);
      c.lineTo(-s * 0.44, botY - 0.5);
      c.closePath();
      c.fill();
      c.restore();
    };

    // Final locked offsets frame the 16px checkbox (x ± 5.3, y ± 5.3) right in the sacred center!
    const targets: readonly [number, number, number][] = [
      // [dx, dy, spiralStartAngle]
      [0, -10.8, -Math.PI * 0.5], // Power perched cleanly above the top rim
      [-8.6, 5.4, Math.PI * 0.83], // Wisdom framing the lower-left corner
      [8.6, 5.4, Math.PI * 0.17], // Courage framing the lower-right corner
    ];

    addP({
      life: 1.18,
      draw(c, _p, t) {
        const join = Math.min(1, t / 0.36);
        const ease = 1 - Math.pow(1 - join, 2.8);
        const exit = t > 0.78 ? (t - 0.78) / 0.22 : 0;
        const alpha = 1 - exit;

        c.save();
        c.globalAlpha = smoothStep(t, 0.12) * alpha;

        // Sacred golden radiance & shockwave ring expanding straight from the checkbox on lock-in!
        if (t > 0.32) {
          const lt = Math.min(1, (t - 0.32) / 0.22);
          const auraR = Math.max(1, 28 * lt);
          const ag = c.createRadialGradient(x, y, 2, x, y, auraR);
          ag.addColorStop(0, 'rgba(255, 251, 235, 0.85)');
          ag.addColorStop(0.42, 'rgba(250, 204, 21, 0.42)');
          ag.addColorStop(1, 'rgba(250, 204, 21, 0)');
          c.fillStyle = ag;
          c.beginPath();
          c.arc(x, y, auraR, 0, Math.PI * 2);
          c.fill();

          // Expanding sacred light ring
          const ringT = Math.min(1, (t - 0.32) / 0.42);
          if (ringT < 1) {
            c.save();
            c.globalAlpha = alpha * (1 - ringT) * 0.85;
            c.strokeStyle = '#fde047';
            c.lineWidth = Math.max(0.5, 1.8 * (1 - ringT));
            c.beginPath();
            c.arc(x, y, Math.max(1, 7 + 21 * ringT), 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }

          // Subtle rotating divine rays emanating from behind the checkbox
          c.save();
          c.translate(x, y);
          c.rotate(t * 1.15);
          c.globalAlpha = alpha * lt * 0.28;
          c.fillStyle = '#fde047';
          for (let r = 0; r < 9; r++) {
            c.rotate((Math.PI * 2) / 9);
            c.beginPath();
            c.moveTo(0, 0);
            c.lineTo(-1.9, -24 * lt);
            c.lineTo(1.9, -24 * lt);
            c.closePath();
            c.fill();
          }
          c.restore();

          // Delicate golden triangle resonance lines linking the 3 pieces around the checkbox
          c.save();
          c.globalAlpha = alpha * lt * 0.65;
          c.strokeStyle = '#fef08a';
          c.lineWidth = 0.85;
          c.beginPath();
          c.moveTo(x + targets[0]![0], y + targets[0]![1]);
          c.lineTo(x + targets[1]![0], y + targets[1]![1]);
          c.lineTo(x + targets[2]![0], y + targets[2]![1]);
          c.closePath();
          c.stroke();
          c.restore();
        }

        // Draw the 3 sacred triangles spiraling in & locking cleanly around the checkbox
        targets.forEach(([dx, dy, startAng], idx) => {
          const orbitR = (1 - ease) * 20 + exit * 7;
          const swirl = (1 - ease) * 1.65;
          const a = startAng + swirl;
          const px = x + dx * (1 + exit * 0.35) + Math.cos(a) * orbitR;
          const py = y + dy * (1 + exit * 0.35) + Math.sin(a) * orbitR;
          // 3D metallic spin during entry, settling completely face-forward once locked
          const flipX = join < 1 ? Math.cos((1 - ease) * Math.PI * 2) : 1;
          // Sequential heroic shimmer: Power -> Wisdom -> Courage after lock-in!
          const beat = t > 0.36 ? Math.max(0, 1 - Math.abs(t - (0.44 + idx * 0.1)) * 12) : 0;
          drawSacredTri(c, px, py, flipX, beat);
        });

        c.restore();
      },
    });

    // Golden sacred sparkles radiating outward right as the 3 pieces lock around the checkbox
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 - Math.PI / 6;
      addP({
        life: 0.56,
        delay: 0.34 + (i % 3) * 0.03,
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.95;
          c.fillStyle = i % 2 === 0 ? '#ffffff' : '#facc15';
          const dist = 12 + 18 * t;
          drawStar4(c, x + Math.cos(a) * dist, y + Math.sin(a) * dist, Math.max(0.4, 3.6 * (1 - t * 0.4)), 0.9);
          c.fill();
        },
      });
    }
    return;
  }

  // Zelda (Hyrule / Kokiri): jewel-cut 3D faceted emerald, sapphire, ruby, violet & gold Rupees bursting with star glints!
  if (id === 'rupee') {
    const rupeeCols: [string, string, string, string][] = [
      ['#16a34a', '#4ade80', '#bbf7d0', '#14532d'],
      ['#2563eb', '#60a5fa', '#dbeafe', '#1e3a8a'],
      ['#dc2626', '#f87171', '#fee2e2', '#7f1d1d'],
      ['#7c3aed', '#a78bfa', '#ede9fe', '#4c1d95'],
      ['#d97706', '#facc15', '#fef9c3', '#78350f'],
    ];
    // Narrow the fan toward the label before launch. Allow for rotation and the fastest, longest flight.
    const maxSpeed = 132;
    const maxLife = 1.12;
    const jitter = 0.08;
    const halfArc = Math.PI * 0.34;
    const room = Math.max(0, ctx.spaceBefore - 12);
    const start = Math.min(halfArc, Math.asin(Math.min(1, room / (maxSpeed * maxLife))) - jitter);
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 - start + (i / 6) * (start + halfArc) + rnd(-jitter, jitter);
      const sp = rnd(72, maxSpeed);
      const [dark, mid, hi, rim] = rupeeCols[i % rupeeCols.length]!;
      addP({
        life: rnd(0.92, maxLife),
        delay: Math.abs(i - 3) * 0.024,
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 28,
        rot: rnd(-0.4, 0.4),
        spin: rnd(-4.5, 4.5),
        sz: rnd(8.5, 11.2),
        update(p, dt) {
          p.y! += (p.vy! + 107.5 * dt) * dt;
          p.vy! += 215 * dt;
          p.x! += p.vx! * dt;
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.085) * smoothStep(1 - t, 0.26) * 0.98;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          const h = p.sz!;
          const w = h * 0.54;
          // Outer jewel-cut hexagon
          const gg = c.createLinearGradient(-w, -h, w, h);
          gg.addColorStop(0, hi);
          gg.addColorStop(0.45, mid);
          gg.addColorStop(1, dark);
          c.fillStyle = gg;
          c.strokeStyle = rim;
          c.lineWidth = 0.9;
          c.lineJoin = 'round';
          c.beginPath();
          c.moveTo(0, -h);
          c.lineTo(w, -h * 0.42);
          c.lineTo(w, h * 0.42);
          c.lineTo(0, h);
          c.lineTo(-w, h * 0.42);
          c.lineTo(-w, -h * 0.42);
          c.closePath();
          c.fill();
          c.stroke();
          // Crisp table facet + facet connecting ribs
          c.fillStyle = hi;
          c.globalAlpha *= 0.85;
          c.beginPath();
          c.moveTo(0, -h * 0.56);
          c.lineTo(w * 0.48, -h * 0.22);
          c.lineTo(w * 0.48, h * 0.22);
          c.lineTo(0, h * 0.56);
          c.lineTo(-w * 0.48, h * 0.22);
          c.lineTo(-w * 0.48, -h * 0.22);
          c.closePath();
          c.fill();
          // Specular diamond glint on upper facet
          if (Math.sin(t * 16 + i * 2) > 0.35) {
            c.fillStyle = '#ffffff';
            drawStar4(c, -w * 0.3, -h * 0.35, 3.8, 1);
            c.fill();
          }
        },
      });
    }
    return;
  }

  // Zelda / Note Boy: ornate gold-beveled RPG Heart Container filling with glossy ruby health + full-heart sparkles!
  if (id === 'heartContainer') {
    fx.pixels('rose', 0.43, x - 8, y - 18, -11, -9);
    fx.pixels('rose', 0.51, x + 8, y - 18, 10, -13);
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const pop = t < 0.16 ? 1.15 * smoothStep(t, 0.16) : t < 0.26 ? 1.15 - 0.15 * ((t - 0.16) / 0.1) : 1;
        const fill = Math.min(1, Math.max(0, (t - 0.1) / 0.34));
        const pulse = fill >= 1 ? 1 + Math.sin((t - 0.44) * 20) * 0.06 : 1;
        const alpha = smoothStep(1 - t, 0.24);
        const cy = y - 14 - t * 6;
        c.globalAlpha = alpha;
        c.translate(x, cy);
        c.scale(pop * pulse, pop * pulse);
        // Warm ruby aura once filled
        if (fill > 0.6) {
          const rg = c.createRadialGradient(0, 0, 2, 0, 0, 20);
          rg.addColorStop(0, 'rgba(239, 68, 68, 0.45)');
          rg.addColorStop(1, 'rgba(239, 68, 68, 0)');
          c.fillStyle = rg;
          c.beginPath();
          c.arc(0, 0, 20, 0, Math.PI * 2);
          c.fill();
        }
        // Dark socket backdrop
        drawHeart(c, 0, -7, 12.5);
        c.fillStyle = 'rgba(30, 41, 59, 0.35)';
        c.fill();
        // Rising glossy ruby crimson health fill clipped inside the heart
        c.save();
        drawHeart(c, 0, -7, 12.5);
        c.clip();
        const hg = c.createRadialGradient(-3, -3, 1, 0, 2, 14);
        hg.addColorStop(0, '#ff8787');
        hg.addColorStop(0.5, '#ef4444');
        hg.addColorStop(1, '#991b1b');
        c.fillStyle = hg;
        c.fillRect(-15, 11 - fill * 22, 30, 24);
        // Glossy specular dome highlight on upper-left lobe
        if (fill > 0.5) {
          c.fillStyle = 'rgba(255, 255, 255, 0.55)';
          c.beginPath();
          c.ellipse(-4.5, -3.2, 2.8, 1.5, -0.5, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
        // Double metallic gold filigree container rim
        drawHeart(c, 0, -7, 12.5);
        c.strokeStyle = '#92400e';
        c.lineWidth = 3.2;
        c.stroke();
        c.strokeStyle = '#fde047';
        c.lineWidth = 1.6;
        c.stroke();
      },
    });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      addP({
        life: 0.52,
        delay: 0.38,
        draw(c, _p, t) {
          c.globalAlpha = 1 - t;
          c.fillStyle = i % 2 === 0 ? '#fde047' : '#ff6b6b';
          drawStar4(c, x + Math.cos(a) * (12 + 16 * t), y - 16 + Math.sin(a) * (12 + 16 * t), 3.8, 1.1);
          c.fill();
        },
      });
    }
    return;
  }

  // Zelda (Kokiri Forest): glowing cyan Navi fairy with 4 veined iridescent wings, spiral stardust & crisp "HEY!" callout!
  if (id === 'fairy') {
    const lift = fitRise(ctx, 46, 18) / 46;
    addP({
      life: 1.15,
      trail: [],
      update(p, _dt, t) {
        const a = t * Math.PI * 2.2;
        const fx = x + Math.sin(a) * (24 - 8 * t) + t * 24;
        const fy = y - (20 - Math.cos(a * 1.5) * 12 + t * 14) * lift;
        p.x = fx;
        p.y = fy;
        trace(p, fx, fy, 16);
      },
      draw(c, p, t) {
        const alpha = smoothStep(1 - t, 0.22);
        // Sparkling blue-and-gold fairy dust spiral trail
        p.trail!.forEach((pt, idx) => {
          const f = idx / p.trail!.length;
          c.globalAlpha = smoothStep(t, 0.14) * (f * alpha * 0.82);
          c.fillStyle = idx % 2 === 0 ? '#fde047' : '#38bdf8';
          drawStar4(c, pt[0] + Math.sin(idx * 3) * 3, pt[1] + Math.cos(idx * 2) * 3, 2.8 * f, 0.8 * f);
          c.fill();
        });
        c.globalAlpha = smoothStep(t, 0.14) * alpha;
        c.save();
        c.translate(p.x!, p.y!);
        const flap = 0.3 + 0.7 * Math.abs(Math.sin(t * 48));
        // 4 delicate veined iridescent fairy wings
        c.fillStyle = 'rgba(224, 242, 254, 0.86)';
        c.strokeStyle = '#0284c7';
        c.lineWidth = 0.85;
        [-1, 1].forEach((side) => {
          c.save();
          c.scale(side * flap, 1);
          c.beginPath();
          c.ellipse(7.5, -4, 6.5, 3.1, -0.38, 0, Math.PI * 2);
          c.ellipse(5.5, 2.8, 4.6, 2.3, 0.35, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        });
        // Luminous glowing cyan-white Navi orb core
        const g = c.createRadialGradient(0, 0, 0.5, 0, 0, 11);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.38, '#7dd3fc');
        g.addColorStop(0.7, '#0284c7');
        g.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, 0, 11, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(0, 0, 4.2, 0, Math.PI * 2);
        c.fill();
        c.restore();
        // Playful crisp "HEY!" mini callout right beside Navi
        if (t > 0.14 && t < 0.84) {
          const ht = Math.sin(((t - 0.14) / 0.7) * Math.PI);
          c.save();
          c.globalAlpha = alpha * ht;
          c.font = '800 8.5px system-ui, -apple-system, sans-serif';
          c.strokeStyle = '#0c4a6e';
          c.lineWidth = 2.4;
          c.lineJoin = 'round';
          c.strokeText('HEY!', p.x! + 12, p.y! - 10);
          c.fillStyle = '#e0f2fe';
          c.fillText('HEY!', p.x! + 12, p.y! - 10);
          c.restore();
        }
      },
    });
    return;
  }

  // Zelda (Breath of the Wild): glowing Sheikah Shrine cyan-amber constellation pedestal, eye glyph & rising spirit beam!
  if (id === 'shrineBeam') {
    for (const side of [-1, 1]) {
      fx.sweep('ice', 0.15, 0.61, [x + side * 14, y], [x + side * 7, y - 16], [x + side * 8, y - 49], 1.8);
    }
    const cyan = light ? '#0284c7' : '#38bdf8';
    const brightCyan = '#7dd3fc';
    const amber = '#f59e0b';
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.16) * smoothStep(1 - t, 0.22);
        c.globalAlpha = env * 0.96;
        // Luminous cyan vertical shrine pillar of light rising from checkbox
        const bg = c.createLinearGradient(x, y + 6, x, y - 48);
        bg.addColorStop(0, 'rgba(56, 189, 248, 0.65)');
        bg.addColorStop(0.5, 'rgba(125, 211, 252, 0.35)');
        bg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = bg;
        c.fillRect(x - 13, y - 48, 26, 54);
        c.save();
        c.translate(x, y);
        // Outer glowing Sheikah ring
        c.strokeStyle = cyan;
        c.lineWidth = 1.9;
        c.beginPath();
        c.arc(0, 0, 16.5 + 4 * env, 0, Math.PI * 2);
        c.stroke();
        // Rotating Sheikah broken geometric amber & cyan constellation arcs
        c.rotate(t * 2.4);
        c.lineWidth = 2.4;
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2;
          c.strokeStyle = i % 2 === 0 ? brightCyan : amber;
          c.beginPath();
          c.arc(0, 0, 12.2, a, a + 0.95);
          c.stroke();
        }
        c.restore();
        // Crisp glowing Sheikah Eye symbol floating inside the beam above checkbox
        c.save();
        c.translate(x, y - 24);
        c.strokeStyle = brightCyan;
        c.lineWidth = 1.4;
        c.beginPath();
        c.moveTo(-8, 0);
        c.quadraticCurveTo(0, -6.5, 8, 0);
        c.quadraticCurveTo(0, 6.5, -8, 0);
        c.stroke();
        c.fillStyle = amber;
        c.beginPath();
        c.arc(0, 0, 2.3, 0, Math.PI * 2);
        c.fill();
        // 3 eyelashes above + teardrop below
        c.beginPath();
        c.moveTo(-4, -4.5);
        c.lineTo(-6, -8);
        c.moveTo(0, -5.5);
        c.lineTo(0, -9);
        c.moveTo(4, -4.5);
        c.lineTo(6, -8);
        c.stroke();
        c.fillStyle = brightCyan;
        c.beginPath();
        c.arc(0, 6.2, 1.35, 0, Math.PI * 2);
        c.fill();
        c.restore();
      },
    });
    // Rising Sheikah luminous square spirit motes
    for (let i = 0; i < 14; i++) {
      const ox = rnd(-14, 14);
      addP({
        life: rnd(0.6, 0.92),
        delay: rnd(0, 0.25),
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI);
          c.fillStyle = i % 3 === 0 ? amber : brightCyan;
          c.fillRect(x + ox - 1.2, y + 4 - t * 48, 2.4, 5.5);
        },
      });
    }
    return;
  }

  // Zelda Master Sword: rises heroically from its stone pedestal with royal-blue winged guard
  // & golden Triforce emblem, then fires a dazzling cyan-gold crescent Sword Beam across the task!
  if (id === 'masterSword') {
    pulseGoldCheckbox(opts.boxEl);
    const span = Math.max(46, Math.min(rowWidth, 235));
    let beamed = false;

    fx.shine('ice', 0.3, x, y - 29, 6, 0.35);
    fx.arc('ice', 0.72, 0.41, x + span - 3, y, 8, 14, -1.5, 3);
    addP({
      life: 1.24,
      draw(c, _p, t) {
        if (!beamed && t >= 0.42) {
          beamed = true;
          shakeElement(opts.rowEl);
        }
        const drawU = Math.min(1, t / 0.34);
        const drawEase = 1 - Math.pow(1 - drawU, 2.4);
        const alpha = smoothStep(1 - t, 0.2);

        c.save();
        c.globalAlpha = smoothStep(t, 0.115) * alpha;

        // 1. Master Sword rising cleanly above the checkbox with sacred cyan aura
        const liftY = y + 4 - drawEase * 10;
        const glow = t >= 0.3 && t < 0.72 ? Math.sin(((t - 0.3) / 0.42) * Math.PI) : 0;

        if (glow > 0.05) {
          const ag = c.createRadialGradient(x, liftY - 6, 1, x, liftY - 6, 18 * glow);
          ag.addColorStop(0, 'rgba(224, 242, 254, 0.9)');
          ag.addColorStop(0.5, 'rgba(56, 189, 248, 0.45)');
          ag.addColorStop(1, 'rgba(56, 189, 248, 0)');
          c.fillStyle = ag;
          c.beginPath();
          c.arc(x, liftY - 6, 18 * glow, 0, Math.PI * 2);
          c.fill();
        }

        c.save();
        c.translate(x, liftY);
        const tilt = t >= 0.38 ? Math.sin(Math.min(1, (t - 0.38) / 0.16) * Math.PI) * 0.24 : 0;
        c.rotate(tilt);

        // Gleaming silver-steel double-edged Master Sword blade
        const bg = c.createLinearGradient(-2.6, -24, 2.6, -2);
        bg.addColorStop(0, '#f8fafc');
        bg.addColorStop(0.45, '#e2e8f0');
        bg.addColorStop(0.52, '#ffffff');
        bg.addColorStop(1, '#94a3b8');
        c.fillStyle = bg;
        c.strokeStyle = '#334155';
        c.lineWidth = 0.65;
        c.beginPath();
        c.moveTo(0, -25.5);
        c.lineTo(2.4, -20.5);
        c.lineTo(2.1, -3.5);
        c.lineTo(-2.1, -3.5);
        c.lineTo(-2.4, -20.5);
        c.closePath();
        c.fill();
        c.stroke();

        // Central blade ridge + tiny golden Triforce mark at ricasso
        c.strokeStyle = '#cbd5e1';
        c.lineWidth = 0.6;
        c.beginPath();
        c.moveTo(0, -24);
        c.lineTo(0, -4);
        c.stroke();
        c.fillStyle = '#facc15';
        c.beginPath();
        c.moveTo(0, -7.8);
        c.lineTo(1.3, -5.6);
        c.lineTo(-1.3, -5.6);
        c.closePath();
        c.fill();

        // Iconic royal-blue winged crossguard
        c.fillStyle = '#2563eb';
        c.strokeStyle = '#1e3a8a';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(-8.5, -5.2);
        c.quadraticCurveTo(-4.5, -1.6, 0, -2.2);
        c.quadraticCurveTo(4.5, -1.6, 8.5, -5.2);
        c.lineTo(6.6, -1.6);
        c.quadraticCurveTo(0, 0.8, -6.6, -1.6);
        c.closePath();
        c.fill();
        c.stroke();

        // Golden diamond gem at center of guard + green-wrapped hilt & gold pommel
        c.fillStyle = '#facc15';
        c.beginPath();
        c.moveTo(0, -4.4);
        c.lineTo(1.7, -2.5);
        c.lineTo(0, -0.7);
        c.lineTo(-1.7, -2.5);
        c.closePath();
        c.fill();
        c.fillStyle = '#15803d';
        c.fillRect(-1.25, -0.6, 2.5, 5.2);
        c.fillStyle = '#eab308';
        c.beginPath();
        c.arc(0, 5.4, 1.85, 0, Math.PI * 2);
        c.fill();
        c.restore();

        // 2. Sweeping Skyward cyan-gold crescent Sword Beam slicing across the task text!
        if (t >= 0.4) {
          const bt = Math.min(1, (t - 0.4) / 0.44);
          const bease = 1 - Math.pow(1 - bt, 1.8);
          const bx = x + 12 + bease * Math.max(24, span - 14);
          const bAlpha = Math.sin(bt * Math.PI);
          c.save();
          c.globalAlpha = alpha * bAlpha;
          // Luminous energy trail behind the crescent wave
          const tg = c.createLinearGradient(bx - 28, y, bx + 4, y);
          tg.addColorStop(0, 'rgba(56, 189, 248, 0)');
          tg.addColorStop(0.7, 'rgba(125, 211, 252, 0.55)');
          tg.addColorStop(1, 'rgba(255, 255, 255, 0.92)');
          c.fillStyle = tg;
          c.beginPath();
          c.moveTo(bx - 28, y - 5.5);
          c.lineTo(bx + 2, y - 9.5);
          c.quadraticCurveTo(bx + 9, y, bx + 2, y + 9.5);
          c.lineTo(bx - 28, y + 5.5);
          c.closePath();
          c.fill();

          // Sharp cyan-and-white crescent blade beam leading edge
          c.fillStyle = '#ffffff';
          c.strokeStyle = '#38bdf8';
          c.lineWidth = 1.4;
          c.beginPath();
          c.moveTo(bx - 1, y - 10.5);
          c.quadraticCurveTo(bx + 9.5, y, bx - 1, y + 10.5);
          c.quadraticCurveTo(bx + 4.2, y, bx - 1, y - 10.5);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        }
        c.restore();
      },
    });

    // Sacred gold & cyan sparkles trailing behind the Sword Beam
    for (let i = 0; i < 9; i++) {
      addP({
        life: rnd(0.4, 0.62),
        delay: 0.42 + i * 0.036,
        x: x + 16 + (i / 8) * Math.max(22, span - 18),
        y: y + rnd(-8, 8),
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.95;
          c.fillStyle = i % 2 === 0 ? '#7dd3fc' : '#fef08a';
          drawStar4(c, p.x!, p.y! - t * 6, Math.max(0.4, 3.2 * Math.sin(t * Math.PI)), 0.75);
          c.fill();
        },
      });
    }
    return;
  }

  // Zelda Korok ("Yahaha!"): bigger, authentic forest Korok popping out right after the task
  // text with a jagged 3-lobed leaf mask, twig ears, shaking leaf maraca, golden Korok Seed &
  // emerald/gold leaves fluttering back from end -> start!
  if (id === 'korokLeaf') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(textStart + 10, Math.min(rowWidth, 225));
    const kx = x + span + 2;

    fx.ripple('mint', 0.34, 0.38, kx, y + 6, 16, 3);
    addP({
      life: 1.32,
      draw(c, _p, t) {
        const pop = t < 0.18 ? 1 - Math.pow(1 - t / 0.18, 2.4) : 1;
        const hop = Math.abs(Math.sin(t * Math.PI * 3.4)) * 5 * (1 - smoothStep(t - 0.48, 0.28));
        const alpha = smoothStep(1 - t, 0.2);
        const ky = y - 1 - hop;

        c.save();
        c.globalAlpha = alpha;

        // Golden-green magical discovery ring burst as Korok pops out at the end of the text
        if (t < 0.44) {
          const rt = t / 0.44;
          c.save();
          c.globalAlpha = alpha * (1 - rt) * 0.85;
          c.strokeStyle = '#facc15';
          c.lineWidth = Math.max(0.5, 2.0 * (1 - rt));
          c.beginPath();
          c.arc(kx, ky + 1, 7 + rt * 22, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        }

        c.save();
        c.translate(kx, ky);
        c.scale(pop * 1.28, pop * 1.28);
        c.rotate(Math.sin(t * 13) * 0.1);

        // Little wooden branch ears/twigs poking out behind the mask
        c.strokeStyle = '#78350f';
        c.lineWidth = 1.65;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-3.4, -4.5);
        c.lineTo(-6.2, -9.2);
        c.moveTo(3.4, -4.5);
        c.lineTo(6.0, -9.0);
        c.moveTo(6.0, -9.0);
        c.lineTo(7.8, -7.8);
        c.stroke();

        // Plump wooden bark Korok stump body & cute stubby feet
        const bodyG = c.createRadialGradient(-1.5, 2.5, 1, 0, 4.2, 6.8);
        bodyG.addColorStop(0, '#d97706');
        bodyG.addColorStop(0.6, '#92400e');
        bodyG.addColorStop(1, '#451a03');
        c.fillStyle = bodyG;
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.7;
        c.beginPath();
        c.ellipse(0, 4.2, 5.2, 5.4, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        // Stubby little wooden feet
        c.fillStyle = '#78350f';
        c.beginPath();
        c.ellipse(-2.4, 8.8, 1.8, 1.1, 0, 0, Math.PI * 2);
        c.ellipse(2.4, 8.8, 1.8, 1.1, 0, 0, Math.PI * 2);
        c.fill();

        // Cheering wooden arms waving a tiny green Korok leaf maraca!
        const wave = Math.sin(t * 22) * 1.6;
        c.strokeStyle = '#78350f';
        c.lineWidth = 1.7;
        c.beginPath();
        c.moveTo(-4.4, 2.8);
        c.lineTo(-8.4, -0.6 - wave);
        c.moveTo(4.4, 2.8);
        c.lineTo(8.2, -0.6 + wave);
        c.stroke();
        // Tiny waving Korok leaf rattle in left hand
        c.fillStyle = '#4ade80';
        c.strokeStyle = '#15803d';
        c.lineWidth = 0.55;
        c.beginPath();
        c.ellipse(-9.8, -1.8 - wave, 2.6, 1.6, -0.5, 0, Math.PI * 2);
        c.fill();
        c.stroke();

        // Iconic jagged 3-lobed BotW Korok maple-leaf mask with central stem & veins!
        const lg = c.createLinearGradient(-7, -11, 7, 5);
        lg.addColorStop(0, '#bef264');
        lg.addColorStop(0.45, '#22c55e');
        lg.addColorStop(1, '#15803d');
        c.fillStyle = lg;
        c.strokeStyle = '#14532d';
        c.lineWidth = 0.75;
        c.beginPath();
        c.moveTo(0, -11.4);
        c.lineTo(2.4, -7.8);
        c.lineTo(7.4, -6.2);
        c.lineTo(5.6, -2.0);
        c.lineTo(7.2, 1.6);
        c.quadraticCurveTo(3.6, 4.8, 0, 5.4);
        c.quadraticCurveTo(-3.6, 4.8, -7.2, 1.6);
        c.lineTo(-5.6, -2.0);
        c.lineTo(-7.4, -6.2);
        c.lineTo(-2.4, -7.8);
        c.closePath();
        c.fill();
        c.stroke();
        // Subtle central leaf vein
        c.strokeStyle = 'rgba(20, 83, 45, 0.35)';
        c.lineWidth = 0.6;
        c.beginPath();
        c.moveTo(0, -9.8);
        c.lineTo(0, 4.2);
        c.stroke();
        // Cute asymmetrical carved Korok eye holes & tiny oval mouth
        c.fillStyle = '#1c1917';
        c.beginPath();
        c.ellipse(-2.3, -2.0, 1.05, 1.35, -0.15, 0, Math.PI * 2);
        c.ellipse(2.3, -2.2, 1.15, 1.1, 0.15, 0, Math.PI * 2);
        c.ellipse(0, 1.0, 0.85, 0.75, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();

        // Gleaming golden Korok Seed floating just above/left of the Korok!
        if (t >= 0.2) {
          const st = Math.min(1, (t - 0.2) / 0.24);
          const sx = kx - 15 - st * 3;
          const sy = ky - 8 - Math.sin(t * 8) * 2.4;
          c.save();
          c.globalAlpha = alpha * st;
          c.translate(sx, sy);
          const sg = c.createRadialGradient(-0.8, -1, 0.4, 0, 0, 5.8);
          sg.addColorStop(0, '#fef9c3');
          sg.addColorStop(0.55, '#facc15');
          sg.addColorStop(1, '#b45309');
          c.fillStyle = sg;
          c.strokeStyle = '#78350f';
          c.lineWidth = 0.65;
          c.beginPath();
          c.ellipse(0, 1.6, 4.0, 2.4, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.beginPath();
          c.ellipse(0, -0.7, 2.8, 1.8, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.beginPath();
          c.moveTo(0, -4.0);
          c.lineTo(1.7, -2.0);
          c.lineTo(-1.7, -2.0);
          c.closePath();
          c.fill();
          c.fillStyle = '#ffffff';
          drawStar4(c, -2.8, -2.8, 2.8 * Math.abs(Math.sin(t * 10)), 0.65);
          c.fill();
          c.restore();
        }
        c.restore();
      },
    });

    // Fluttering emerald & golden forest leaves swirling from end -> start across the task text!
    for (let i = 0; i < 12; i++) {
      const col = i % 3 === 0 ? '#facc15' : i % 2 === 0 ? '#4ade80' : '#16a34a';
      addP({
        life: rnd(0.75, 1.1),
        delay: 0.05 + i * 0.038,
        x: kx + rnd(-6, 4),
        y: y + rnd(-7, 5),
        vx: -rnd(28, Math.min(88, span * 0.9)),
        vy: rnd(-26, 8),
        rot: rnd(0, Math.PI * 2),
        spin: rnd(-6, 6),
        ph: rnd(0, Math.PI * 2),
        update(p, dt) {
          p.x! += p.vx! * dt;
          p.y! += (p.vy! + Math.sin(p.age * 9 + p.ph!) * 16) * dt;
          p.vx! *= Math.pow(0.42, dt);
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          c.save();
          c.globalAlpha = Math.sin(t * Math.PI) * 0.94;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          c.fillStyle = col;
          c.beginPath();
          c.moveTo(-4.0, 0);
          c.quadraticCurveTo(0, -2.8, 4.0, 0);
          c.quadraticCurveTo(0, 2.8, -4.0, 0);
          c.closePath();
          c.fill();
          c.restore();
        },
      });
    }
    return;
  }

  // Zelda Majora's Mask: iconic heart-shaped tribal mask with piercing glowing amber-crimson eyes,
  // colorful perimeter spikes & swirling dark violet-magenta Termina magic wisps!
  if (id === 'majoraMask') {
    fx.arc('iris', 0.19, 0.75, x, y - 3, 22, 20, 2.8, 3.55);
    fx.arc('rose', 0.31, 0.67, x, y - 3, 22, 20, 2.6, -2.48);
    shakeElement(opts.rowEl);
    addP({
      life: 1.24,
      draw(c, _p, t) {
        const pop = t < 0.18 ? 1 - Math.pow(1 - t / 0.18, 2.3) : 1;
        const alpha = smoothStep(1 - t, 0.22);
        const hover = Math.sin(t * 9) * 2.2;
        const mx = x;
        const my = y - 3 + hover;

        c.save();
        c.globalAlpha = smoothStep(t, 0.14) * alpha;
        c.translate(mx, my);

        // Swirling eerie violet-magenta Termina dark-magic halo
        const ag = c.createRadialGradient(0, 0, 3, 0, 0, 23);
        ag.addColorStop(0, 'rgba(192, 38, 211, 0.55)');
        ag.addColorStop(0.55, 'rgba(88, 28, 135, 0.32)');
        ag.addColorStop(1, 'rgba(88, 28, 135, 0)');
        c.fillStyle = ag;
        c.beginPath();
        c.arc(0, 0, 23, 0, Math.PI * 2);
        c.fill();

        c.scale(pop, pop);
        c.rotate(Math.sin(t * 7) * 0.08);

        // Iconic colorful perimeter horns / spikes radiating around Majora's Mask
        const spikes: readonly [number, number, string][] = [
          [-10.5, -7.8, '#22c55e'],
          [-12.2, -1.8, '#eab308'],
          [-10.2, 4.2, '#3b82f6'],
          [-6.2, 8.8, '#ef4444'],
          [10.5, -7.8, '#22c55e'],
          [12.2, -1.8, '#eab308'],
          [10.2, 4.2, '#3b82f6'],
          [6.2, 8.8, '#ef4444'],
          [-5.2, -10.8, '#ef4444'],
          [5.2, -10.8, '#ef4444'],
        ];
        for (const [sx, sy, scol] of spikes) {
          c.fillStyle = scol;
          c.strokeStyle = '#1e1b4b';
          c.lineWidth = 0.6;
          c.beginPath();
          c.moveTo(sx * 0.55, sy * 0.55 - 1.5);
          c.lineTo(sx, sy);
          c.lineTo(sx * 0.55, sy * 0.55 + 1.5);
          c.closePath();
          c.fill();
          c.stroke();
        }

        // Heart-shaped deep purple & crimson ceremonial mask base
        const mg = c.createLinearGradient(0, -10, 0, 10);
        mg.addColorStop(0, '#581c87');
        mg.addColorStop(0.5, '#7e22ce');
        mg.addColorStop(1, '#991b1b');
        c.fillStyle = mg;
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.85;
        c.beginPath();
        c.moveTo(0, -5.8);
        c.bezierCurveTo(-4.8, -11.2, -11.5, -5.5, -9.2, 1.5);
        c.bezierCurveTo(-7.2, 7.2, -2.5, 9.8, 0, 11.2);
        c.bezierCurveTo(2.5, 9.8, 7.2, 7.2, 9.2, 1.5);
        c.bezierCurveTo(11.5, -5.5, 4.8, -11.2, 0, -5.8);
        c.closePath();
        c.fill();
        c.stroke();

        // Symmetrical teal/gold tribal cheek markings
        c.strokeStyle = '#2dd4bf';
        c.lineWidth = 0.8;
        c.beginPath();
        c.moveTo(-6.2, 3.2);
        c.lineTo(-2.4, 6.2);
        c.moveTo(6.2, 3.2);
        c.lineTo(2.4, 6.2);
        c.stroke();

        // Piercing wide glowing golden-amber & crimson Majora eyes pulsing intensely!
        const eyePulse = 0.85 + 0.15 * Math.sin(t * 22);
        for (const side of [-1, 1] as const) {
          c.save();
          c.translate(side * 3.8, -1.2);
          c.fillStyle = '#facc15';
          c.strokeStyle = '#0f172a';
          c.lineWidth = 0.65;
          c.beginPath();
          c.ellipse(0, 0, 3.1 * eyePulse, 2.8 * eyePulse, side * -0.15, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          // Outer red iris ring + pinpoint dark pupil
          c.strokeStyle = '#ef4444';
          c.lineWidth = 0.9;
          c.beginPath();
          c.arc(0, 0, 1.75, 0, Math.PI * 2);
          c.stroke();
          c.fillStyle = '#09090b';
          c.beginPath();
          c.arc(0, 0, 0.85, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
        c.restore();
      },
    });

    // Swirling dark violet & electric-cyan Termina spectral wisps orbiting the mask
    for (let i = 0; i < 10; i++) {
      const a0 = (i / 10) * Math.PI * 2;
      const col = i % 3 === 0 ? '#e879f9' : i % 2 === 0 ? '#38bdf8' : '#facc15';
      addP({
        life: rnd(0.7, 1.05),
        delay: 0.06 + i * 0.035,
        draw(c, _p, t) {
          const ang = a0 + t * 3.4;
          const dist = 10 + t * 14;
          c.globalAlpha = Math.sin(t * Math.PI) * 0.9;
          c.fillStyle = col;
          c.beginPath();
          c.arc(x + Math.cos(ang) * dist, y - 3 + Math.sin(ang) * dist * 0.72, Math.max(0.4, 1.8 * (1 - t * 0.4)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Zelda Ocarina of Time: cobalt-blue Ocarina right after the task text playing a glowing
  // golden 5-line musical staff sweeping end -> start with yellow C-arrows & blue A-note orbs!
  if (id === 'ocarinaNotes') {
    const span = Math.max(textStart + 10, Math.min(rowWidth, 225));
    const ox = x + span + 2;
    const staffStart = ox - 12;
    const staffLen = Math.max(20, staffStart - (x + textStart * 0.5));
    const notes: readonly { f: number; line: number; kind: 'left' | 'up' | 'right' | 'down' | 'a' }[] = [
      { f: 0.14, line: -1, kind: 'left' },
      { f: 0.31, line: -2, kind: 'up' },
      { f: 0.48, line: 0, kind: 'right' },
      { f: 0.65, line: -1, kind: 'left' },
      { f: 0.82, line: -2, kind: 'up' },
      { f: 0.96, line: 1, kind: 'a' },
    ];

    for (const note of notes) {
      const arrival = 0.64 * 1.28 * (1 - (1 - note.f) ** (1 / 1.8));
      fx.shine('gold', arrival, staffStart - note.f * staffLen, y + note.line * 3.1 - 6, 3, 0.21);
    }
    addP({
      life: 1.28,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.1) * smoothStep(1 - t, 0.18);
        const staffProg = Math.min(1, t / 0.64);
        const staffEase = 1 - Math.pow(1 - staffProg, 1.8);

        c.save();
        c.globalAlpha = env;

        // 1. Iconic cobalt-blue Ocarina of Time perched at the end of the text facing left!
        c.save();
        c.translate(ox, y);
        c.scale(-1, 1);
        c.rotate(-0.22 + Math.sin(t * 10) * 0.06);
        const og = c.createRadialGradient(-2.5, -2.5, 0.8, 0, 0, 9.5);
        og.addColorStop(0, '#60a5fa');
        og.addColorStop(0.55, '#2563eb');
        og.addColorStop(1, '#1e3a8a');
        c.fillStyle = og;
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.75;
        c.beginPath();
        c.moveTo(-8.2, 1.5);
        c.bezierCurveTo(-8.2, -5.8, 2.2, -7.2, 6.2, -3.5);
        c.quadraticCurveTo(9.8, -1.5, 9.5, 1.0);
        c.quadraticCurveTo(5.8, 2.6, 2.5, 5.2);
        c.bezierCurveTo(-2.5, 7.2, -8.2, 5.2, -8.2, 1.5);
        c.closePath();
        c.fill();
        c.stroke();
        // Metallic silver mouthpiece collar + finger holes
        c.strokeStyle = '#e2e8f0';
        c.lineWidth = 1.6;
        c.beginPath();
        c.moveTo(4.2, -3.8);
        c.lineTo(5.6, 1.6);
        c.stroke();
        c.fillStyle = '#0f172a';
        for (const [hx, hy] of [[-4.2, -1.2], [-1.8, -2.2], [-0.5, 0.5], [-3.2, 1.8]] as const) {
          c.beginPath();
          c.arc(hx, hy, 0.85, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();

        // 2. Flowing golden 5-line musical staff sweeping from end -> start across the task text
        c.strokeStyle = light ? 'rgba(180, 83, 9, 0.55)' : 'rgba(253, 224, 71, 0.55)';
        c.lineWidth = 0.65;
        for (let l = -2; l <= 2; l++) {
          const ly = y + l * 3.1;
          c.beginPath();
          c.moveTo(staffStart, ly);
          c.lineTo(staffStart - staffLen * staffEase, ly);
          c.stroke();
        }

        // 3. Glowing yellow C-button arrows & blue A-button note orbs lighting up end -> start!
        for (const n of notes) {
          if (staffEase < n.f) continue;
          const nt = Math.min(1, (staffEase - n.f) / 0.14);
          const nx = staffStart - n.f * staffLen;
          const ny = y + n.line * 3.1;
          const sc = 0.5 + 0.5 * Math.sin(nt * Math.PI * 0.5) + (nt < 1 ? Math.sin(nt * Math.PI) * 0.25 : 0);
          c.save();
          c.translate(nx, ny);
          c.scale(sc, sc);
          const isA = n.kind === 'a';
          // Warm glowing halo around each played note
          const ng = c.createRadialGradient(0, 0, 0.5, 0, 0, 6.5);
          ng.addColorStop(0, isA ? 'rgba(96, 165, 250, 0.7)' : 'rgba(253, 224, 71, 0.75)');
          ng.addColorStop(1, 'rgba(253, 224, 71, 0)');
          c.fillStyle = ng;
          c.beginPath();
          c.arc(0, 0, 6.5, 0, Math.PI * 2);
          c.fill();

          // Note orb
          c.fillStyle = isA ? '#3b82f6' : '#facc15';
          c.strokeStyle = isA ? '#1e3a8a' : '#854d0e';
          c.lineWidth = 0.7;
          c.beginPath();
          c.arc(0, 0, 3.6, 0, Math.PI * 2);
          c.fill();
          c.stroke();

          // Crisp C-button directional triangle or A glyph inside the orb
          c.fillStyle = isA ? '#ffffff' : '#713f12';
          if (isA) {
            c.font = 'bold 5px system-ui, sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText('A', 0, 0.4);
          } else {
            const rot = n.kind === 'up' ? -Math.PI / 2 : n.kind === 'down' ? Math.PI / 2 : n.kind === 'left' ? Math.PI : 0;
            c.rotate(rot);
            c.beginPath();
            c.moveTo(1.9, 0);
            c.lineTo(-1.3, -1.6);
            c.lineTo(-1.3, 1.6);
            c.closePath();
            c.fill();
          }
          c.restore();
        }
        c.restore();
      },
    });

    // Shimmering pastel time-magic sparkles rising along the end -> start melody!
    for (let i = 0; i < 8; i++) {
      addP({
        life: rnd(0.5, 0.8),
        delay: 0.14 + i * 0.065,
        x: staffStart - (i / 7) * Math.max(24, staffLen - 4),
        y: y + rnd(-6, 6),
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.9;
          c.fillStyle = i % 2 === 0 ? '#7dd3fc' : '#fef08a';
          drawStar4(c, p.x!, p.y! - t * 10, Math.max(0.4, 2.8 * Math.sin(t * Math.PI)), 0.65);
          c.fill();
        },
      });
    }
    return;
  }

  // GTA Wanted stars: 5 beveled HUD stars aligned neatly in a row above the task text with soft red/blue siren glow
  if (id === 'wantedStars') {
    const drawStar5 = (c: CanvasRenderingContext2D, cx: number, cy: number, r: number) => {
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 === 0 ? r : r * 0.42;
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const px = cx + Math.cos(a) * rad;
        const py = cy + Math.sin(a) * rad;
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
    };
    const startX = x + 19;
    const stepX = 14;
    const starY = y - 11;
    const rowMidX = startX + stepX * 2;
    // Soft feathered red/blue alternating police lightbar glow behind the whole star row (circular falloff, no clip edges)
    addP({
      life: 1.12,
      draw(c, _p, t) {
        const alpha = smoothStep(1 - t, 0.22);
        const phase = Math.sin(t * 12);
        c.globalAlpha = smoothStep(t, 0.12) * alpha;
        const lg = c.createRadialGradient(rowMidX - 18, starY, 1, rowMidX - 18, starY, 22);
        lg.addColorStop(0, 'rgba(239, 68, 68, ' + (0.24 + 0.14 * phase) + ')');
        lg.addColorStop(1, 'rgba(239, 68, 68, 0)');
        c.fillStyle = lg;
        c.beginPath();
        c.arc(rowMidX - 18, starY, 22, 0, Math.PI * 2);
        c.fill();

        const rg = c.createRadialGradient(rowMidX + 18, starY, 1, rowMidX + 18, starY, 22);
        rg.addColorStop(0, 'rgba(59, 130, 246, ' + (0.24 - 0.14 * phase) + ')');
        rg.addColorStop(1, 'rgba(59, 130, 246, 0)');
        c.fillStyle = rg;
        c.beginPath();
        c.arc(rowMidX + 18, starY, 22, 0, Math.PI * 2);
        c.fill();
      },
    });
    // 5 crisp beveled GTA wanted stars snapping in cleanly left-to-right above the text
    for (let i = 0; i < 5; i++) {
      const sx = startX + i * stepX;
      addP({
        life: 0.96,
        delay: i * 0.042,
        draw(c, _p, t) {
          const pop = t < 0.16 ? 0.35 + 0.85 * (t / 0.16) : t < 0.26 ? 1.2 - 0.2 * ((t - 0.16) / 0.1) : 1;
          const alpha = smoothStep(1 - t, 0.25);
          const flash = t > 0.35 + i * 0.025 && t < 0.48 + i * 0.025;
          c.globalAlpha = smoothStep(t, 0.12) * alpha;
          c.save();
          c.translate(sx, starY);
          c.scale(pop, pop);
          // Crisp dark HUD shadow for razor legibility on any theme
          c.save();
          c.translate(0.7, 1.0);
          drawStar5(c, 0, 0, 5.8);
          c.fillStyle = 'rgba(15, 23, 42, 0.55)';
          c.fill();
          c.restore();
          // Metallic gold/white GTA star body
          drawStar5(c, 0, 0, 5.6);
          const sg = c.createLinearGradient(0, -5.5, 0, 5.5);
          if (flash) {
            sg.addColorStop(0, '#ffffff');
            sg.addColorStop(1, '#fde047');
          } else {
            sg.addColorStop(0, '#fff9db');
            sg.addColorStop(0.55, '#fcc419');
            sg.addColorStop(1, '#d97706');
          }
          c.fillStyle = sg;
          c.fill();
          c.strokeStyle = '#1e293b';
          c.lineWidth = 0.95;
          c.lineJoin = 'round';
          c.stroke();
          c.restore();
        },
      });
    }
    return;
  }

  // GTA Busted: sleek feathered cinematic ribbon, red/blue police lightbar strobe + metallic BUSTED stamp
  if (id === 'gtaBusted') {
    shakeElement(opts.rowEl);
    const span = Math.max(74, Math.min(rowWidth * 0.64, 108));
    const barLeft = x + 8;
    const cx = barLeft + span * 0.5;
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const slam = 1 + 0.45 * (1 - smoothStep(t, 0.16));
        const alpha = smoothStep(1 - t, 0.26);
        const pulse = Math.cos(t * 13);
        const phase = pulse > 0;
        c.globalAlpha = smoothStep(t, 0.125) * alpha;

        // Tight alternating red / blue police siren light blooms
        const redG = c.createRadialGradient(cx - 24, y, 1, cx - 24, y, 22);
        redG.addColorStop(0, 'rgba(239, 68, 68, ' + (0.3 + 0.22 * pulse) + ')');
        redG.addColorStop(1, 'rgba(239, 68, 68, 0)');
        c.fillStyle = redG;
        c.fillRect(cx - 48, y - 16, 48, 32);

        const blueG = c.createRadialGradient(cx + 24, y, 1, cx + 24, y, 22);
        blueG.addColorStop(0, 'rgba(59, 130, 246, ' + (0.3 - 0.22 * pulse) + ')');
        blueG.addColorStop(1, 'rgba(59, 130, 246, 0)');
        c.fillStyle = blueG;
        c.fillRect(cx, y - 16, 48, 32);

        // Feathered cinematic dark ribbon (soft edges instead of a clunky solid box)
        const barG = c.createLinearGradient(barLeft, y, barLeft + span, y);
        barG.addColorStop(0, 'rgba(11, 16, 30, 0)');
        barG.addColorStop(0.16, 'rgba(11, 16, 30, 0.86)');
        barG.addColorStop(0.84, 'rgba(11, 16, 30, 0.86)');
        barG.addColorStop(1, 'rgba(11, 16, 30, 0)');
        c.fillStyle = barG;
        c.fillRect(barLeft, y - 8, span, 16);

        // Thin feathered red/blue lightbar accents along top & bottom
        const topLine = c.createLinearGradient(barLeft, y, barLeft + span, y);
        topLine.addColorStop(0, 'rgba(0,0,0,0)');
        topLine.addColorStop(0.25, phase ? '#ef4444' : '#3b82f6');
        topLine.addColorStop(0.75, !phase ? '#ef4444' : '#3b82f6');
        topLine.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = topLine;
        c.fillRect(barLeft, y - 8, span, 1.15);
        c.fillRect(barLeft, y + 6.85, span, 1.15);

        // Crisp metallic GTA "BUSTED" typography
        c.save();
        c.translate(cx, y + 0.5);
        c.scale(slam, slam);
        c.font = '900 10.5px Impact, "Arial Black", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineWidth = 2.4;
        c.lineJoin = 'round';
        c.strokeStyle = '#050810';
        c.strokeText('BUSTED', 0, 0);
        const tg = c.createLinearGradient(0, -6, 0, 6);
        tg.addColorStop(0, '#dbeafe');
        tg.addColorStop(0.45, '#60a5fa');
        tg.addColorStop(1, '#2563eb');
        c.fillStyle = tg;
        c.fillText('BUSTED', 0, 0);
        c.restore();

        // Subtle police strobe star glints
        c.fillStyle = phase ? '#fca5a5' : '#93c5fd';
        drawStar4(c, cx + (phase ? -27 : 27), y - 6.5, 3.2, 0.8);
        c.fill();
      },
    });
    return;
  }

  // Super Mario Piranha Plant emerging straight out of the checkbox as a green warp pipe!
  if (id === 'piranhaPlant') {
    const boxTop = y - rim + 0.5;
    addP({
      life: 1.25,
      draw(c, _p, t) {
        // Rise out of pipe (0..0.28), chomp twice (0.28..0.76), duck back down (0.76..1)
        const rise =
          t < 0.28 ? 1 - Math.pow(1 - t / 0.28, 2)
            : t < 0.76 ? 1
              : 1 - smoothStep(t - 0.76, 0.24);
        const alpha = smoothStep(1 - t, 0.1);
        const stemH = 11 * rise;
        const chompPhase = 0.35 + 0.65 * Math.sin(smoothStep(t - 0.26, 0.52) * Math.PI * 2) ** 2;
        const jawAngle = 0.22 + chompPhase * 0.58;
        c.globalAlpha = smoothStep(t, 0.11) * alpha;

        // Clip plant above the pipe lip so it genuinely emerges from inside the checkbox!
        c.save();
        c.beginPath();
        c.rect(x - 24, boxTop - 36, 48, 36);
        c.clip();

        if (stemH > 0.5) {
          const headY = boxTop - stemH - 6.2;
          // Green stem
          c.fillStyle = '#2b8a3e';
          c.strokeStyle = '#1b4332';
          c.lineWidth = 1.1;
          c.fillRect(x - 2.1, headY + 4.5, 4.2, stemH + 3.5);
          c.strokeRect(x - 2.1, headY + 4.5, 4.2, stemH + 3.5);

          // Side leaves on stem
          if (rise > 0.45) {
            c.fillStyle = '#40c057';
            for (const sgn of [-1, 1]) {
              c.beginPath();
              c.ellipse(x + sgn * 5.6, boxTop - stemH * 0.48, 4.4, 2.1, sgn * -0.45, 0, Math.PI * 2);
              c.fill();
              c.stroke();
            }
          }

          // Red spotted Piranha Plant head (two chomping jaws opening upward!)
          c.save();
          c.translate(x, headY);
          for (const sgn of [-1, 1]) {
            c.save();
            c.rotate(sgn * jawAngle);
            // Red jaw half
            c.fillStyle = '#e03131';
            c.strokeStyle = '#7f1d1d';
            c.lineWidth = 1.1;
            c.beginPath();
            if (sgn === -1) {
              c.arc(0, 0, 8.2, Math.PI * 0.5, Math.PI * 1.5);
            } else {
              c.arc(0, 0, 8.2, -Math.PI * 0.5, Math.PI * 0.5);
            }
            c.closePath();
            c.fill();
            c.stroke();

            // Iconic white polka dots
            c.fillStyle = '#ffffff';
            c.beginPath();
            c.arc(sgn * 4.2, -2.6, 1.7, 0, Math.PI * 2);
            c.arc(sgn * 3.6, 3.2, 1.35, 0, Math.PI * 2);
            c.fill();

            // Thick white rim lips + triangular teeth
            c.strokeStyle = '#ffffff';
            c.lineWidth = 2.1;
            c.beginPath();
            c.moveTo(0, -7.8);
            c.lineTo(0, 7.8);
            c.stroke();
            c.fillStyle = '#ffffff';
            for (let k = -1; k <= 1; k++) {
              c.beginPath();
              c.moveTo(0, k * 3.6 - 1.3);
              c.lineTo(-sgn * 2.8, k * 3.6);
              c.lineTo(0, k * 3.6 + 1.3);
              c.closePath();
              c.fill();
            }
            c.restore();
          }
          c.restore();
        }
        c.restore();

        // Classic green warp pipe rim perched right on top of the checkbox
        const pipeGrad = c.createLinearGradient(x - 10, boxTop, x + 10, boxTop);
        pipeGrad.addColorStop(0, '#1b4332');
        pipeGrad.addColorStop(0.28, '#51cf66');
        pipeGrad.addColorStop(0.55, '#2f9e44');
        pipeGrad.addColorStop(1, '#14532d');
        c.fillStyle = pipeGrad;
        c.strokeStyle = '#0b3d1e';
        c.lineWidth = 1.1;
        c.beginPath();
        c.roundRect(x - 9.5, boxTop - 3.5, 19, 5.5, 1.5);
        c.fill();
        c.stroke();
      },
    });
    return;
  }

  // Street Fighter: Hadouken! Charging cyan-white energy orb launching across the row
  if (id === 'hadouken') {
    const span = Math.max(30, Math.min(rowWidth - 6, 260));
    fx.ripple('ice', 0.69, 0.23, x + 6 + span, y, 24, 22);
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const charge = Math.min(1, t / 0.24);
        const fly = t < 0.24 ? 0 : Math.min(1, (t - 0.24) / 0.56);
        const burst = t > 0.8 ? (t - 0.8) / 0.2 : 0;
        const bx = x + 6 + span * fly;

        if (burst > 0) {
          // Impact energy burst at end of row
          c.globalAlpha = (1 - burst) * smoothStep(burst, 0.48);
          const rg = c.createRadialGradient(x + 6 + span, y, 2, x + 6 + span, y, 24 * burst + 6);
          rg.addColorStop(0, '#ffffff');
          rg.addColorStop(0.45, '#38bdf8');
          rg.addColorStop(1, 'rgba(37, 99, 235, 0)');
          c.fillStyle = rg;
          c.beginPath();
          c.arc(x + 6 + span, y, 24 * burst + 6, 0, Math.PI * 2);
          c.fill();
        }

        c.globalAlpha = 0.96 * smoothStep(t, 0.14) * (1 - smoothStep(burst, 0.72));
        // Streaked comet aura tail during flight
        if (fly > 0.02) {
          const tailLen = Math.min(54, bx - x);
          const tg = c.createLinearGradient(bx - tailLen, y, bx, y);
          tg.addColorStop(0, 'rgba(56, 189, 248, 0)');
          tg.addColorStop(0.55, 'rgba(56, 189, 248, 0.55)');
          tg.addColorStop(1, 'rgba(224, 242, 254, 0.95)');
          c.fillStyle = tg;
          c.beginPath();
          c.moveTo(bx, y - 9);
          c.quadraticCurveTo(bx - tailLen * 0.6, y - 5, bx - tailLen, y);
          c.quadraticCurveTo(bx - tailLen * 0.6, y + 5, bx, y + 9);
          c.closePath();
          c.fill();
        }

        // Core Hadouken sphere with swirling blue-white outer glow
        const r = 4.5 + 6.5 * charge;
        const og = c.createRadialGradient(bx, y, 1, bx, y, r * 1.9);
        og.addColorStop(0, '#ffffff');
        og.addColorStop(0.4, '#7dd3fc');
        og.addColorStop(0.75, '#2563eb');
        og.addColorStop(1, 'rgba(37, 99, 235, 0)');
        c.fillStyle = og;
        c.beginPath();
        c.arc(bx, y, r * 1.9, 0, Math.PI * 2);
        c.fill();

        // Swirling chi arcs around the orb
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1.4;
        for (let k = 0; k < 2; k++) {
          const a0 = t * 18 + k * Math.PI;
          c.beginPath();
          c.arc(bx, y, r * 0.9, a0, a0 + 1.5);
          c.stroke();
        }
      },
    });
    return;
  }

  // Street Fighter: Shoryuken! Rising flaming dragon uppercut corkscrewing straight up!
  if (id === 'shoryuken') {
    const flare = Math.min(14, ctx.spaceAbove * 0.32);
    const height = Math.min(66, ctx.spaceAbove - flare);
    const twist = 15 * Math.sqrt(height / 66);
    addP({
      life: 0.9,
      draw(c, _p, t) {
        const climb = 1 - Math.pow(1 - Math.min(1, t / 0.68), 2.1);
        const alpha = smoothStep(1 - t, 0.32);
        const topY = y - height * climb;
        c.globalAlpha = smoothStep(t, 0.095) * alpha;

        // Twin rising flame helixes
        for (const [col, phase, w] of [['#f97316', 0, 3.6], ['#ffd43b', Math.PI, 2.2]] as const) {
          c.strokeStyle = col;
          c.lineWidth = w;
          c.lineCap = 'round';
          c.beginPath();
          const steps = 26;
          for (let i = 0; i <= steps; i++) {
            const f = (i / steps) * climb;
            const py = y - height * f;
            const px = x + Math.sin(f * twist - t * 10 + phase) * (10 * (1 - f * 0.45) * smoothStep(climb, 0.25));
            if (i === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.stroke();
        }

        // Blazing dragon fist flare at apex
        const fg = c.createRadialGradient(x, topY, 0, x, topY, flare);
        fg.addColorStop(0, '#ffffff');
        fg.addColorStop(0.4, '#ffd43b');
        fg.addColorStop(0.8, '#e8590c');
        fg.addColorStop(1, 'rgba(232, 89, 12, 0)');
        c.fillStyle = fg;
        c.beginPath();
        c.arc(x, topY, flare, 0, Math.PI * 2);
        c.fill();
      },
    });
    // Rising fiery embers
    for (let i = 0; i < 8; i++) {
      const dx = rnd(-14, 14);
      const lift = rnd(28, 64) * (height / 66);
      addP({
        life: 0.6,
        delay: i * 0.04,
        draw(c, _p, t) {
          c.globalAlpha = smoothStep(t, 0.095) * ((1 - t) * 0.9);
          c.fillStyle = i % 2 === 0 ? '#ffd43b' : '#ff6b6b';
          c.beginPath();
          c.arc(x + dx * (0.4 + t), y - lift * t, 2 * (1 - t * 0.5), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Street Fighter: Arcade K.O.! Radial speed-lines flash + bold gold-red "K.O.!" slam
  if (id === 'arcadeKo') {
    shakeElement(opts.rowEl);
    const cx = x + 44;
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const slam = 1 + 0.66 * (1 - smoothStep(t, 0.15)) - 0.08 * Math.sin(Math.PI * smoothStep(t - 0.1, 0.14));
        const alpha = smoothStep(1 - t, 0.28);
        c.globalAlpha = smoothStep(t, 0.14) * alpha;

        // Expanding shock ring + radial arcade speed lines
        if (t < 0.45) {
          const rt = t / 0.45;
          c.strokeStyle = 'rgba(255, 212, 59, 0.85)';
          c.lineWidth = 2.4 * (1 - rt);
          c.beginPath();
          c.arc(cx, y, 8 + 34 * rt, 0, Math.PI * 2);
          c.stroke();
        }
        c.save();
        c.translate(cx, y);
        c.strokeStyle = light ? 'rgba(224, 49, 49, 0.45)' : 'rgba(255, 212, 59, 0.55)';
        c.lineWidth = 1.4;
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + 0.12;
          c.beginPath();
          c.moveTo(Math.cos(a) * 14, Math.sin(a) * 11);
          c.lineTo(Math.cos(a) * (24 + 12 * Math.min(1, t * 3)), Math.sin(a) * (18 + 8 * Math.min(1, t * 3)));
          c.stroke();
        }

        c.scale(slam, slam);
        c.font = 'italic 900 18px Impact, "Arial Black", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineWidth = 3.8;
        c.strokeStyle = '#18181b';
        c.strokeText('K.O.!', 0, 0);
        const tg = c.createLinearGradient(0, -9, 0, 9);
        tg.addColorStop(0, '#fff3bf');
        tg.addColorStop(0.45, '#fcc419');
        tg.addColorStop(1, '#e03131');
        c.fillStyle = tg;
        c.fillText('K.O.!', 0, 0);
        c.restore();
      },
    });
    return;
  }

  // Mortal Kombat: FINISH HIM! Compact fiery arcade gold-crimson callout on feathered smoky ribbon
  if (id === 'finishHim') {
    shakeElement(opts.rowEl);
    const span = Math.max(76, Math.min(rowWidth * 0.66, 112));
    const leftEdge = x + 8;
    const cx = leftEdge + span * 0.5;
    fx.sweep('copper', 0.11, 0.43, [leftEdge, y + 9], [cx, y + 8], [leftEdge + span, y + 9], 2);
    addP({
      life: 1.02,
      draw(c, _p, t) {
        const pop = t < 0.16 ? 0.55 + 0.55 * (t / 0.16) : t < 0.26 ? 1.1 - 0.1 * ((t - 0.16) / 0.1) : 1;
        const alpha = smoothStep(1 - t, 0.25);
        const pulse = 0.85 + Math.sin(t * 22) * 0.15;
        c.globalAlpha = smoothStep(t, 0.12) * alpha;

        // Feathered smoky crimson-obsidian backing ribbon so lettering stays crisp and proportional
        const rib = c.createLinearGradient(leftEdge, y, leftEdge + span, y);
        rib.addColorStop(0, 'rgba(28, 5, 5, 0)');
        rib.addColorStop(0.18, `rgba(28, 5, 5, ${0.78 * pulse})`);
        rib.addColorStop(0.82, `rgba(28, 5, 5, ${0.78 * pulse})`);
        rib.addColorStop(1, 'rgba(28, 5, 5, 0)');
        c.fillStyle = rib;
        c.fillRect(leftEdge, y - 7.5, span, 15);

        // Fiery ember underline streak
        const lineG = c.createLinearGradient(leftEdge, y, leftEdge + span, y);
        lineG.addColorStop(0, 'rgba(249, 115, 22, 0)');
        lineG.addColorStop(0.5, '#f97316');
        lineG.addColorStop(1, 'rgba(249, 115, 22, 0)');
        c.fillStyle = lineG;
        c.fillRect(leftEdge, y + 6.5, span, 1.1);

        c.translate(cx, y + 0.2);
        c.scale(pop, pop);
        c.font = '900 10.5px Impact, "Arial Black", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineWidth = 2.4;
        c.lineJoin = 'round';
        c.strokeStyle = '#180404';
        c.strokeText('FINISH HIM!', 0, 0);
        const tg = c.createLinearGradient(0, -6, 0, 6);
        tg.addColorStop(0, '#fef08a');
        tg.addColorStop(0.48, '#f97316');
        tg.addColorStop(1, '#dc2626');
        c.fillStyle = tg;
        c.fillText('FINISH HIM!', 0, 0);
      },
    });
    for (let i = 0; i < 6; i++) {
      const ex = cx + rnd(-30, 30);
      addP({
        life: 0.62,
        delay: i * 0.05,
        draw(c, _p, t) {
          c.globalAlpha = smoothStep(t, 0.12) * ((1 - t) * 0.9);
          c.fillStyle = i % 2 === 0 ? '#facc15' : '#ef4444';
          c.beginPath();
          c.arc(ex + Math.sin(t * 9 + i) * 3, y + 4 - t * 18, 1.35 * (1 - t * 0.4), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Mortal Kombat: TOASTY! Cheeky retro side pop-in with comic speech bubble
  if (id === 'mkToasty') {
    const anchorX = x + Math.max(66, Math.min(rowWidth * 0.75, 130));
    fx.fan('gold', 0.17, anchorX + 5, y - 9, -1.1, 1.4, 11);
    addP({
      life: 1.0,
      draw(c, _p, t) {
        const slide =
          t < 0.18 ? t / 0.18
            : t < 0.76 ? 1
              : Math.max(0, 1 - (t - 0.76) / 0.24);
        const alpha = smoothStep(1 - t, 0.15);
        c.globalAlpha = smoothStep(t, 0.155) * alpha;
        const px = anchorX + (1 - slide) * 24;
        const py = y - 4 + (1 - slide) * 14;

        c.save();
        c.translate(px, py);
        // Retro arcade cameo head peeking in at a cheeky tilt
        c.save();
        c.rotate(-0.18);
        c.fillStyle = '#fbbf24';
        c.strokeStyle = '#1e293b';
        c.lineWidth = 1.2;
        c.beginPath();
        c.arc(14, 2, 7.5, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        // Hair & grin
        c.fillStyle = '#451a03';
        c.beginPath();
        c.arc(14, -1, 7.2, Math.PI * 1.05, Math.PI * 1.95);
        c.fill();
        c.fillStyle = '#1e293b';
        c.beginPath();
        c.arc(11.5, 1.5, 1.1, 0, Math.PI * 2);
        c.arc(16.2, 1.5, 1.1, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#1e293b';
        c.lineWidth = 1.1;
        c.beginPath();
        c.arc(13.8, 3.2, 3, 0.15, Math.PI - 0.15);
        c.stroke();
        c.restore();

        // Crisp slanted speech bubble: "TOASTY!"
        c.fillStyle = '#ffffff';
        c.strokeStyle = '#111827';
        c.lineWidth = 1.5;
        c.beginPath();
        c.roundRect(-48, -14, 54, 19, 6);
        c.fill();
        c.stroke();
        // Tail pointing to cameo
        c.beginPath();
        c.moveTo(4, -2);
        c.lineTo(10, 1);
        c.lineTo(4, 3);
        c.closePath();
        c.fill();
        c.stroke();

        c.font = 'italic 900 10.5px Impact, "Arial Black", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = '#dc2626';
        c.fillText('TOASTY!', -21, -4.2);
        c.restore();
      },
    });
    return;
  }

  // Mortal Kombat: Scorpion's Spear ("GET OVER HERE!") shooting out and yanking back!
  if (id === 'scorpionSpear') {
    const span = Math.max(30, Math.min(rowWidth - 6, 260));
    addP({
      life: 0.96,
      draw(c, _p, t) {
        // Shoot out rapidly (0..0.34), hook spark (0.34..0.5), yank back tautly (0.5..0.92)
        const reach =
          t < 0.34 ? t / 0.34
            : t < 0.5 ? 1
              : 1 - smoothStep(t - 0.5, 0.42);
        const alpha = smoothStep(1 - t, 0.16);
        const tipX = x + 6 + span * reach;
        c.globalAlpha = smoothStep(t, 0.07) * alpha;

        // Taut steel chain links
        const links = Math.max(2, Math.floor((tipX - x) / 8));
        c.strokeStyle = light ? '#475569' : '#cbd5e1';
        c.lineWidth = 1.5;
        for (let i = 0; i < links; i++) {
          const lx = x + 4 + ((tipX - x - 10) * i) / links;
          const wave = t < 0.34 ? Math.sin(i * 1.4 - t * 35) * 2 : 0;
          c.beginPath();
          c.ellipse(lx, y + wave, 3.8, 1.8, 0, 0, Math.PI * 2);
          c.stroke();
        }

        // Gleaming kunai spearhead
        c.save();
        c.translate(tipX, y);
        c.fillStyle = '#e2e8f0';
        c.strokeStyle = '#334155';
        c.lineWidth = 1.1;
        c.beginPath();
        c.moveTo(8, 0);
        c.lineTo(-2, -4.5);
        c.lineTo(-6, 0);
        c.lineTo(-2, 4.5);
        c.closePath();
        c.fill();
        c.stroke();
        // Scorpion yellow grip wrap
        c.fillStyle = '#facc15';
        c.fillRect(-8, -1.6, 3.5, 3.2);
        c.restore();

        // Impact spark flash at hook moment
        if (t >= 0.32 && t <= 0.56) {
          const st = (t - 0.32) / 0.24;
          c.save();
          c.globalAlpha = Math.sin(st * Math.PI);
          c.fillStyle = '#facc15';
          drawStar4(c, x + 6 + span, y, 12 * Math.sin(st * Math.PI), 3);
          c.fill();
          c.restore();
        }
      },
    });
    return;
  }

  // Mortal Kombat: Sub-Zero Ice Blast - freezing beam crystallizing sharp ice spikes that shatter!
  if (id === 'subZeroFreeze') {
    const span = Math.max(28, Math.min(rowWidth - 6, 260));
    fx.shine('ice', 0.24, x + span, y, 5.6);
    fx.sweep('ice', 0.32, 0.4, [x + span, y - 3], [x + span / 2, y - 8], [x + 8, y]);
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const beam = Math.min(1, t / 0.32);
        const shatter = t > 0.66 ? (t - 0.66) / 0.34 : 0;
        const alpha = smoothStep(1 - t, 0.28) * 0.96;
        c.globalAlpha = alpha;

        // Shooting cyan frost beam
        if (t < 0.45) {
          const headX = x + span * beam;
          const bg = c.createLinearGradient(x, y, headX, y);
          bg.addColorStop(0, 'rgba(186, 230, 253, 0.2)');
          bg.addColorStop(0.6, '#38bdf8');
          bg.addColorStop(1, '#ffffff');
          c.strokeStyle = bg;
          c.lineWidth = 5 * (1 - t);
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(headX, y);
          c.stroke();
        }

        // Crystalline ice spikes growing along the row, then shattering outward
        const spikes = 7;
        for (let i = 0; i < spikes; i++) {
          const sx = x + 12 + (span - 18) * (i / (spikes - 1));
          const appear = Math.max(0, Math.min(1, (t - 0.08 - i * 0.03) / 0.16));
          if (appear <= 0) continue;
          const h = (11 + (i % 3) * 4) * appear;
          const sgn = i % 2 === 0 ? -1 : 1;
          const flyX = shatter * (i - 3) * 8;
          const flyY = shatter * (sgn * 14 + 18 * shatter);
          c.save();
          c.translate(sx + flyX, y + flyY);
          c.rotate(shatter * (i % 2 === 0 ? 1.4 : -1.4));
          c.fillStyle = light ? 'rgba(56, 189, 248, 0.78)' : 'rgba(186, 230, 253, 0.85)';
          c.strokeStyle = '#ffffff';
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(-4, 0);
          c.lineTo(0, sgn * h);
          c.lineTo(4, 0);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        }
      },
    });
    return;
  }

  // Mortal Kombat: FATALITY! Sleek crimson slash + compact metallic blood-red stamp
  if (id === 'mkFatality') {
    shakeElement(opts.rowEl);
    const span = Math.max(72, Math.min(rowWidth * 0.62, 106));
    const leftEdge = x + 8;
    const cx = leftEdge + span * 0.5;
    addP({
      life: 1.06,
      draw(c, _p, t) {
        const alpha = smoothStep(1 - t, 0.24);
        c.globalAlpha = alpha;

        // Sharp diagonal crimson slash first (0..0.34)
        if (t < 0.34) {
          const st = Math.min(1, t / 0.18);
          c.save();
          c.globalAlpha = t < 0.18 ? 1 : (0.34 - t) / 0.16;
          c.strokeStyle = '#dc2626';
          c.lineWidth = 2.6;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(cx - 34, y + 9);
          c.lineTo(cx - 34 + 68 * st, y + 9 - 18 * st);
          c.stroke();
          c.strokeStyle = '#fecaca';
          c.lineWidth = 1;
          c.stroke();
          c.restore();
        }

        // Feathered dark obsidian ribbon + bold metallic crimson "FATALITY" lettering
        if (t > 0.12) {
          const lt = Math.min(1, (t - 0.12) / 0.14);
          const sc = 1.38 - 0.38 * lt;
          c.globalAlpha = alpha * smoothStep(lt, 0.82);
          const rib = c.createLinearGradient(leftEdge, y, leftEdge + span, y);
          rib.addColorStop(0, 'rgba(15, 4, 6, 0)');
          rib.addColorStop(0.18, 'rgba(15, 4, 6, 0.82)');
          rib.addColorStop(0.82, 'rgba(15, 4, 6, 0.82)');
          rib.addColorStop(1, 'rgba(15, 4, 6, 0)');
          c.fillStyle = rib;
          c.fillRect(leftEdge, y - 7.5, span, 15);

          c.save();
          c.translate(cx, y + 0.2);
          c.scale(sc, sc);
          c.font = '900 11px Impact, "Arial Black", system-ui, sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.lineWidth = 2.4;
          c.lineJoin = 'round';
          c.strokeStyle = '#09090b';
          c.strokeText('FATALITY', 0, 0);
          const tg = c.createLinearGradient(0, -6, 0, 6);
          tg.addColorStop(0, '#fca5a5');
          tg.addColorStop(0.45, '#dc2626');
          tg.addColorStop(1, '#7f1d1d');
          c.fillStyle = tg;
          c.fillText('FATALITY', 0, 0);
          c.restore();
        }
      },
    });
    // Subtle crimson droplets falling from the banner
    for (let i = 0; i < 5; i++) {
      const dx = cx + rnd(-24, 24);
      addP({
        life: 0.62,
        delay: 0.22 + i * 0.06,
        draw(c, _p, t) {
          c.globalAlpha = (1 - t) * 0.85;
          c.fillStyle = '#b91c1c';
          c.beginPath();
          c.ellipse(dx, y + 4 + t * 14, 1.2, 2, 0, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Mortal Kombat: Raiden Thunder Strike - electric sky bolt slamming straight onto the checkbox!
  if (id === 'raidenBolt') {
    shakeElement(opts.rowEl);
    const segs: [number, number][] = [];
    for (let i = 0; i <= 7; i++) {
      const f = i / 7;
      segs.push([x + (i === 0 || i === 7 ? 0 : rnd(-9, 9)), y - Math.min(56, ctx.spaceAbove) * (1 - f)]);
    }
    addP({
      life: 0.78,
      draw(c, _p, t) {
        const flicker = 0.82 + 0.18 * Math.cos(t * 24);
        const alpha = smoothStep(1 - t, 0.45) * flicker;
        c.globalAlpha = smoothStep(t, 0.135) * alpha;

        // Outer electric blue glow + inner blinding white core
        for (const [col, w] of [['rgba(56, 189, 248, 0.7)', 6], ['#38bdf8', 3], ['#ffffff', 1.4]] as const) {
          c.strokeStyle = col;
          c.lineWidth = w;
          c.lineJoin = 'round';
          c.lineCap = 'round';
          c.beginPath();
          segs.forEach(([px, py], idx) => {
            if (idx === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          });
          c.stroke();
        }
        // Forked side arc
        c.strokeStyle = '#7dd3fc';
        c.lineWidth = 1.4;
        c.beginPath();
        c.moveTo(segs[3]![0], segs[3]![1]);
        c.lineTo(segs[3]![0] + 12, segs[3]![1] + 9);
        c.lineTo(segs[3]![0] + 19, segs[3]![1] + 17);
        c.stroke();

        // Sizzling electric impact ring on the checkbox
        const rr = 6 + 20 * t;
        c.strokeStyle = '#38bdf8';
        c.lineWidth = 2 * (1 - t);
        c.beginPath();
        c.arc(x, y, rr, 0, Math.PI * 2);
        c.stroke();
      },
    });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + rnd(-0.2, 0.2);
      const dist = rnd(18, 34);
      addP({
        life: 0.48,
        delay: 0.04,
        draw(c, _p, t) {
          c.globalAlpha = smoothStep(t, 0.09) * (1 - t);
          c.fillStyle = i % 2 === 0 ? '#ffffff' : '#38bdf8';
          c.beginPath();
          c.arc(x + Math.cos(a) * dist * t, y + Math.sin(a) * dist * t, 1.8 * (1 - t * 0.5), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Classic Game Boy DMG-01: mini retro beige handheld popping up with olive LCD checkmark screen + 4-shade dot-matrix burst!
  if (id === 'gameboy') {
    const size = Math.max(0.54, Math.min(1, ctx.spaceAbove / 54));
    fx.pixels('mint', 0.28, x - 9, y - 29 * size, -7, -6 * size);
    fx.pixels('mint', 0.34, x + 9, y - 29 * size, 7, -6 * size);
    // High-fidelity DMG-01 Game Boy boot sequence:
    // sculpted classic console rises over the checkbox -> gray Game Pak cartridge clicks
    // down into the top slot -> red battery LED ignites -> olive LCD illuminates ->
    // classic boot checkmark drops from the top of the screen -> iconic "BA-DING!" star
    // glint & chime soundwave rings radiate out!
    addP({
      life: 1.24,
      draw(c, _p, t) {
        const pop =
          t < 0.14
            ? 0.35 + 0.72 * (1 - Math.pow(1 - t / 0.14, 2.2))
            : t < 0.22
              ? 1.07 - 0.07 * ((t - 0.14) / 0.08)
              : 1;
        const alpha = smoothStep(1 - t, 0.18);
        // Tactile cartridge click recoil right at t = 0.25..0.34
        const clickBump =
          t >= 0.24 && t <= 0.34 ? Math.sin(((t - 0.24) / 0.1) * Math.PI) * 2.1 : 0;
        const gbX = x;
        const gbY = y - size * (19 - clickBump + Math.max(0, t - 0.82) * 18);

        c.globalAlpha = smoothStep(t, 0.095) * alpha;
        c.save();
        c.translate(gbX, gbY);
        c.scale(pop * size, pop * size);

        // 1. Mini Game Pak cartridge sliding crisply into the top slot (0.08 -> 0.26)
        const cartProg = Math.max(0, Math.min(1, (t - 0.06) / 0.19));
        const cartEase = 1 - Math.pow(1 - cartProg, 2.4);
        const cartY = -15.3 - (1 - cartEase) * 12.2 * size;
        if (t > 0.05) {
          c.save();
          c.fillStyle = '#9ca3af';
          c.strokeStyle = '#4b5563';
          c.lineWidth = 0.85;
          c.beginPath();
          c.roundRect(-7.2, cartY, 14.4, 12.5, [1.4, 1.4, 0.5, 0.5]);
          c.fill();
          c.stroke();
          // Recessed top grip lines & tiny label sticker on the cartridge
          c.fillStyle = '#6b7280';
          c.fillRect(-5.6, cartY + 1.6, 11.2, 0.9);
          c.fillRect(-5.6, cartY + 3.2, 11.2, 0.9);
          c.fillStyle = '#2563eb';
          c.fillRect(-4.6, cartY + 5.1, 9.2, 5.2);
          c.restore();
        }

        // 2. Sculpted classic warm-gray DMG-01 shell with subtle 3D bevel & rounded bottom-right corner
        c.save();
        c.fillStyle = 'rgba(15, 23, 42, 0.18)';
        c.beginPath();
        c.roundRect(-11.2, -15.2, 24.2, 34.4, [2.6, 2.6, 7.6, 2.6]);
        c.fill();
        c.restore();

        const shellGrad = c.createLinearGradient(-12, -16, 12, 18);
        shellGrad.addColorStop(0, '#ebe9e1');
        shellGrad.addColorStop(0.55, '#d6d3cb');
        shellGrad.addColorStop(1, '#b8b4aa');
        c.fillStyle = shellGrad;
        c.strokeStyle = '#52525b';
        c.lineWidth = 1.05;
        c.beginPath();
        c.roundRect(-12, -16, 24, 34, [2.5, 2.5, 7.5, 2.5]);
        c.fill();
        c.stroke();

        // Top molding grooves
        c.strokeStyle = 'rgba(82, 82, 91, 0.35)';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(-11.4, -13.2);
        c.lineTo(11.4, -13.2);
        c.moveTo(-8.5, -15.6);
        c.lineTo(-8.5, -13.2);
        c.moveTo(8.5, -15.6);
        c.lineTo(8.5, -13.2);
        c.stroke();

        // 3. Dark-slate screen bezel with iconic magenta & navy racing stripes
        c.fillStyle = '#4b5563';
        c.beginPath();
        c.roundRect(-9.8, -11.8, 19.6, 14.4, [1.6, 1.6, 4.2, 1.6]);
        c.fill();
        // Signature dual stripes across top of bezel
        c.fillStyle = '#9d174d';
        c.fillRect(-8.6, -10.7, 17.2, 0.75);
        c.fillStyle = '#312e81';
        c.fillRect(-8.6, -9.6, 17.2, 0.75);

        // 4. Red battery power LED igniting right after cartridge snap!
        const ledOn = t > 0.25 ? Math.min(1, (t - 0.25) / 0.08) : 0;
        if (ledOn > 0) {
          const lg = c.createRadialGradient(-8.1, -4.6, 0.3, -8.1, -4.6, 3.2 * ledOn);
          lg.addColorStop(0, 'rgba(239, 68, 68, 0.95)');
          lg.addColorStop(1, 'rgba(239, 68, 68, 0)');
          c.fillStyle = lg;
          c.beginPath();
          c.arc(-8.1, -4.6, 3.2 * ledOn, 0, Math.PI * 2);
          c.fill();
        }
        c.fillStyle = ledOn > 0 ? '#ef4444' : '#374151';
        c.beginPath();
        c.arc(-8.1, -4.6, 0.95, 0, Math.PI * 2);
        c.fill();

        // 5. Classic olive dot-matrix LCD waking up + iconic top-to-center boot drop!
        const lcdX = -6.2;
        const lcdY = -8.4;
        const lcdW = 14.2;
        const lcdH = 9.8;
        c.fillStyle = ledOn > 0 ? '#9bbc0f' : '#6c7a38';
        c.fillRect(lcdX, lcdY, lcdW, lcdH);
        c.strokeStyle = '#306230';
        c.lineWidth = 0.6;
        c.strokeRect(lcdX, lcdY, lcdW, lcdH);

        // Subtle LCD scanline grid + classic boot-drop checkmark clipped inside the LCD
        c.save();
        c.beginPath();
        c.rect(lcdX, lcdY, lcdW, lcdH);
        c.clip();

        c.fillStyle = 'rgba(15, 56, 15, 0.08)';
        for (let sy = lcdY + 1; sy < lcdY + lcdH; sy += 2) {
          c.fillRect(lcdX, sy, lcdW, 0.6);
        }

        if (t > 0.28) {
          const dropProg = Math.min(1, (t - 0.28) / 0.26);
          const dropY = lcdY - 3.5 + dropProg * (lcdH * 0.5 + 3.5);
          // Bold dark-olive dot-matrix checkmark dropping smoothly to center!
          c.strokeStyle = '#0f380f';
          c.lineWidth = 1.9;
          c.lineCap = 'square';
          c.lineJoin = 'miter';
          c.beginPath();
          const lcdPoint = (dx: number) => lcdX + (ctx.rtl ? lcdW - dx : dx);
          c.moveTo(lcdPoint(3.4), dropY - 0.2);
          c.lineTo(lcdPoint(6.1), dropY + 2.3);
          c.lineTo(lcdPoint(10.9), dropY - 2.6);
          c.stroke();

          // Subtle diagonal glass glare sweeping across screen on "BA-DING!"
          if (t >= 0.54 && t <= 0.74) {
            const st = (t - 0.54) / 0.2;
            const gx = lcdX - 6 + st * (lcdW + 14);
            c.fillStyle = 'rgba(255, 255, 255, 0.38)';
            c.beginPath();
            c.moveTo(gx, lcdY);
            c.lineTo(gx + 3.2, lcdY);
            c.lineTo(gx - 0.6, lcdY + lcdH);
            c.lineTo(gx - 3.8, lcdY + lcdH);
            c.closePath();
            c.fill();
          }
        }
        c.restore();

        // 6. Sculpted black D-pad with subtle center dimple
        c.fillStyle = '#18181b';
        c.beginPath();
        c.roundRect(-8.8, 6.4, 6.4, 2.2, 0.5);
        c.roundRect(-6.7, 4.3, 2.2, 6.4, 0.5);
        c.fill();
        c.fillStyle = '#3f3f46';
        c.beginPath();
        c.arc(-5.6, 7.5, 0.7, 0, Math.PI * 2);
        c.fill();

        // 7. Glossy magenta-burgundy A & B buttons (angled upward left-to-right)
        for (const [bx, by] of [[3.8, 8.6], [7.9, 6.5]] as const) {
          c.fillStyle = '#831843';
          c.beginPath();
          c.arc(bx, by, 1.95, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#be185d';
          c.beginPath();
          c.arc(bx - 0.25, by - 0.25, 1.45, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = 'rgba(255, 255, 255, 0.35)';
          c.beginPath();
          c.arc(bx - 0.6, by - 0.6, 0.5, 0, Math.PI * 2);
          c.fill();
        }

        // 8. Angled Start / Select pills & bottom-right diagonal speaker grille slits
        c.save();
        c.fillStyle = '#71717a';
        for (const sx of [-2.8, 0.8]) {
          c.save();
          c.translate(sx, 13.3);
          c.rotate(-0.42);
          c.beginPath();
          c.roundRect(-1.5, -0.65, 3, 1.3, 0.6);
          c.fill();
          c.restore();
        }
        c.strokeStyle = 'rgba(82, 82, 91, 0.55)';
        c.lineWidth = 0.7;
        for (let s = 0; s < 4; s++) {
          const ox = 4.6 + s * 1.45;
          c.beginPath();
          c.moveTo(ox, 15.8);
          c.lineTo(ox + 1.5, 13.0);
          c.stroke();
        }
        c.restore();

        // 9. Iconic "BA-DING!" boot chime flash + radiating soundwave arcs when checkmark lands!
        if (t >= 0.53 && t <= 0.92) {
          const ct = (t - 0.53) / 0.39;
          const ping = Math.sin(Math.min(1, ct * 1.45) * Math.PI);
          // Bright golden-white glint right at the top-right screen corner
          c.save();
          c.globalAlpha = alpha * ping;
          c.fillStyle = '#fef08a';
          drawStar4(c, 8.2, -9.8, Math.max(0.5, 7.2 * ping), 1.8);
          c.fill();
          c.fillStyle = '#ffffff';
          drawStar4(c, 8.2, -9.8, Math.max(0.3, 4.2 * ping), 1.0);
          c.fill();

          // Concentric chime soundwave arcs pulsing off the console
          c.strokeStyle = light ? '#0f766e' : '#bef264';
          c.lineCap = 'round';
          for (let w = 0; w < 2; w++) {
            const wt = Math.max(0, Math.min(1, ct * 1.35 - w * 0.22));
            if (wt <= 0 || wt >= 1) continue;
            c.globalAlpha = alpha * (1 - wt) * 0.82;
            c.lineWidth = Math.max(0.5, 1.5 * (1 - wt));
            const rr = 14 + wt * 15;
            c.beginPath();
            c.arc(2, -4, rr, -0.78, 0.35);
            c.stroke();
            c.beginPath();
            c.arc(-2, -4, rr, Math.PI - 0.35, Math.PI + 0.78);
            c.stroke();
          }
          c.restore();
        }

        c.restore();
      },
    });
    // Two tiny crisp chime sparkle glints popping up on the "BA-DING!" beat
    for (const [ox, oy, delay] of [[-12, -33, 0.54], [14, -35, 0.59]] as const) {
      addP({
        life: 0.42,
        delay,
        draw(c, _p, t) {
          const s = Math.sin(t * Math.PI);
          c.globalAlpha = s * 0.95;
          c.fillStyle = light ? '#ca8a04' : '#fef08a';
          drawStar4(c, x + ox, y + oy - t * 6, Math.max(0.4, 4.2 * s), 1.0);
          c.fill();
        },
      });
    }
    return;
  }

  // Outrun / CyberGrid: iconic 80s synthwave striped sunset, dark mountain silhouettes & scrolling neon perspective laser grid!
  if (id === 'outrunGrid') {
    fx.shine('rose', 0.18, x + 50, y - 25, 4.2, 0.49);
    fx.shine('ice', 0.32, x + 6, y - 18, 3.4, 0.38);
    const cyan = light ? '#06b6d4' : '#2cf2ff';
    const pink = '#ec4899';
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.16) * smoothStep(1 - t, 0.22);
        c.globalAlpha = env * 0.96;
        const hx = x + 28;
        const hy = y - 6;
        // Retro striped synthwave sunset disk rising behind the horizon
        c.save();
        c.beginPath();
        c.arc(hx, hy - 2, 16 * smoothStep(t, 0.32), Math.PI, 0);
        c.closePath();
        c.clip();
        const sg = c.createLinearGradient(hx, hy - 18, hx, hy);
        sg.addColorStop(0, '#fde047');
        sg.addColorStop(0.5, '#fb923c');
        sg.addColorStop(1, '#ec4899');
        c.fillStyle = sg;
        c.fillRect(hx - 18, hy - 19, 36, 20);
        // Signature horizontal sunset cut-out stripes
        c.fillStyle = light ? 'rgba(248, 250, 252, 0.72)' : 'rgba(15, 23, 42, 0.82)';
        for (const sy of [-3.5, -6.5, -9.2, -11.6]) {
          c.fillRect(hx - 18, hy + sy, 36, 1.25);
        }
        c.restore();
        // Dark indigo synthwave mountain silhouettes along the horizon
        c.fillStyle = '#1e1b4b';
        c.strokeStyle = '#a855f7';
        c.lineWidth = 0.85;
        c.beginPath();
        c.moveTo(hx - 34, hy);
        c.lineTo(hx - 20, hy - 8);
        c.lineTo(hx - 10, hy - 2);
        c.lineTo(hx + 6, hy - 10);
        c.lineTo(hx + 18, hy - 3);
        c.lineTo(hx + 27, hy - 7);
        c.lineTo(hx + 36, hy);
        c.closePath();
        c.fill();
        c.stroke();
        // Glowing neon-cyan & hot-pink scrolling perspective highway grid
        const bg = c.createLinearGradient(hx, hy, hx, hy + 20);
        bg.addColorStop(0, 'rgba(30, 27, 75, 0.72)');
        bg.addColorStop(1, 'rgba(30, 27, 75, 0)');
        c.fillStyle = bg;
        c.beginPath();
        c.moveTo(hx - 34, hy);
        c.lineTo(hx + 36, hy);
        c.lineTo(hx + 56, hy + 20);
        c.lineTo(hx - 54, hy + 20);
        c.closePath();
        c.fill();
        c.strokeStyle = cyan;
        c.lineWidth = 1.15;
        for (let i = -4; i <= 4; i++) {
          c.beginPath();
          c.moveTo(hx + i * 7, hy);
          c.lineTo(hx + i * 15, hy + 20);
          c.stroke();
        }
        c.strokeStyle = pink;
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(hx - 35, hy);
        c.lineTo(hx + 37, hy);
        c.stroke();
        for (let k = 0; k < 5; k++) {
          const prog = (k / 5 + t * 2.2) % 1;
          const yy = hy + Math.pow(prog, 1.7) * 20;
          const hw = 35 + Math.pow(prog, 1.7) * 20;
          c.beginPath();
          c.moveTo(hx - hw, yy);
          c.lineTo(hx + hw, yy);
          c.stroke();
        }
      },
    });
    return;
  }

  // The Grid (Tron): sleek glowing cyan & neon-orange Light Cycles racing with luminous 90-degree light-walls & corner sparks!
  if (id === 'lightCycle') {
    const cyan = light ? '#0284c7' : '#00d8ff';
    const orange = '#ff6b35';
    const span = Math.max(32, Math.min(rowWidth - 6, 260));
    const paths: { col: string; hi: string; pts: [number, number][] }[] = [
      {
        col: cyan,
        hi: '#e0f2fe',
        pts: [[x, y - 1], [x + span * 0.34, y - 1], [x + span * 0.34, y - 12], [x + span * 0.72, y - 12], [x + span * 0.72, y - 2], [x + span, y - 2]],
      },
      {
        col: orange,
        hi: '#ffedd5',
        pts: [[x, y + 3], [x + span * 0.24, y + 3], [x + span * 0.24, y + 12], [x + span * 0.64, y + 12], [x + span * 0.64, y + 3], [x + span, y + 3]],
      },
    ];
    paths.forEach(({ col, hi, pts }, lane) => {
      const offsets = [0];
      for (let i = 1; i < pts.length; i++) {
        const [px, py] = pts[i - 1]!;
        offsets.push(offsets[i - 1]! + Math.hypot(pts[i]![0] - px, pts[i]![1] - py));
      }
      addP({
        life: 1.0,
        delay: lane * 0.035,
        draw(c, _p, t) {
          const segs = pts.length - 1;
          const distance = Math.min(1, t * 1.38) * offsets[segs]!;
          let segment = 0;
          while (segment < segs - 1 && distance > offsets[segment + 1]!) segment++;
          const prog = segment + (distance - offsets[segment]!) / (offsets[segment + 1]! - offsets[segment]!);
          const alpha = smoothStep(1 - t, 0.24) * 0.98;
          c.globalAlpha = alpha;
          let lx = pts[0]![0];
          let ly = pts[0]![1];
          let ang = 0;
          const traceWall = () => {
            c.beginPath();
            c.moveTo(pts[0]![0], pts[0]![1]);
            for (let i = 0; i < segs; i++) {
              const f = Math.max(0, Math.min(1, prog - i));
              if (f <= 0) break;
              const dx = pts[i + 1]![0] - pts[i]![0];
              const dy = pts[i + 1]![1] - pts[i]![1];
              lx = pts[i]![0] + dx * f;
              ly = pts[i]![1] + dy * f;
              ang = Math.atan2(dy, dx);
              c.lineTo(lx, ly);
            }
          };
          // Glowing translucent neon light-ribbon wall
          c.lineJoin = 'miter';
          c.strokeStyle = col;
          c.globalAlpha = alpha * 0.32;
          c.lineWidth = 7.5;
          traceWall();
          c.stroke();
          c.globalAlpha = alpha;
          c.strokeStyle = col;
          c.lineWidth = 3.2;
          traceWall();
          c.stroke();
          c.strokeStyle = hi;
          c.lineWidth = 1.2;
          traceWall();
          c.stroke();
          // Crisp corner turn sparks on completed 90-degree vertices
          for (let i = 1; i < pts.length - 1; i++) {
            if (prog >= i && prog - i < 0.85) {
              const cf = 1 - (prog - i) / 0.85;
              c.fillStyle = '#ffffff';
              drawStar4(c, pts[i]![0], pts[i]![1], 5.5 * cf, 1.4 * cf);
              c.fill();
            }
          }
          // Sleek futuristic Tron Light Cycle bike silhouette at the head
          c.save();
          c.translate(lx, ly);
          c.rotate(ang);
          c.fillStyle = '#0f172a';
          c.strokeStyle = col;
          c.lineWidth = 1.1;
          c.beginPath();
          c.roundRect(-6.5, -2.8, 12.5, 5.6, 2.5);
          c.fill();
          c.stroke();
          // Glowing front & rear wheel light rings + bright cockpit visor
          c.strokeStyle = hi;
          c.lineWidth = 1.1;
          c.beginPath();
          c.arc(-3.5, 0, 1.8, 0, Math.PI * 2);
          c.arc(3.5, 0, 1.8, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        },
      });
    });
    return;
  }

  // Playing cards: crisp casino Royal Flush / Four Aces fan flourishing out from the checkbox with corner pips & gold trim!
  if (id === 'cardSuit') {
    const cards = [
      { suit: '♠', rank: 'A', col: '#18181b', ang: -0.52, ox: -14, oy: -10 },
      { suit: '♥', rank: 'A', col: '#dc2626', ang: -0.18, ox: -4, oy: -16 },
      { suit: '♣', rank: 'A', col: '#18181b', ang: 0.16, ox: 7, oy: -16 },
      { suit: '♦', rank: 'A', col: '#dc2626', ang: 0.5, ox: 17, oy: -10 },
    ] as const;
    addP({
      life: 1.08,
      draw(c, _p, t) {
        const deal = smoothStep(t, 0.11);
        const alpha = smoothStep(1 - t, 0.24);
        c.globalAlpha = alpha * deal;
        cards.forEach((cd, idx) => {
          const cf = smoothStep(t - idx * 0.047, 0.22);
          c.save();
          c.translate(x + cd.ox * cf, y + cd.oy * cf - t * 6);
          c.rotate(cd.ang * cf);
          // Crisp drop shadow + ivory linen playing card
          c.fillStyle = 'rgba(15, 23, 42, 0.22)';
          c.beginPath();
          c.roundRect(-6.2, -9.2, 13.8, 19.6, 2.2);
          c.fill();
          c.fillStyle = '#ffffff';
          c.strokeStyle = '#64748b';
          c.lineWidth = 0.9;
          c.beginPath();
          c.roundRect(-6.8, -9.8, 13.6, 19.6, 2.2);
          c.fill();
          c.stroke();
          // Subtle inner gold-tinted frame
          c.strokeStyle = 'rgba(217, 119, 6, 0.28)';
          c.lineWidth = 0.6;
          c.strokeRect(-5.2, -8.2, 10.4, 16.4);
          // Top-left corner index
          c.fillStyle = cd.col;
          c.font = '800 5.5px system-ui, -apple-system, sans-serif';
          c.textAlign = 'left';
          c.textBaseline = 'top';
          c.fillText(cd.rank, -5.1, -8.4);
          // Bold center suit pip
          c.font = '700 10.5px ui-sans-serif, system-ui, sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(cd.suit, 0, 1);
          c.restore();
        });
      },
    });
    return;
  }

  // Metal Gear Solid: iconic crimson "!" alert over checkbox + Soliton radar sweep + sneaking cardboard box across the task text!
  if (id === 'mgsAlert') {
    fx.fan('copper', 0.12, x, y - 18, -Math.PI / 2, 2.28, 13, 5);
    recoilCheckbox(opts.boxEl);
    shakeElement(opts.rowEl);
    const span = Math.min(rowWidth, 230);
    const red = '#ef4444';
    const gold = '#fde047';
    const radar = light ? '#15803d' : '#4ade80';
    const alertLift = Math.min(15, Math.max(8, (y - 16) * 0.45));

    // 1. Concentric Soliton tactical radar cone + giant spring-bouncing "!" alert right over the checkbox
    addP({
      life: 1.05,
      draw(c, _p, t) {
        const env = smoothStep(1 - t, 0.22);
        // Sweeping green Soliton vision cone across the task text
        if (t < 0.62) {
          const coneEnv = Math.sin((t / 0.62) * Math.PI);
          const sweep = Math.sin(t * 14) * 0.14;
          c.save();
          c.globalAlpha = coneEnv * (light ? 0.24 : 0.3);
          const cg = c.createLinearGradient(x, y, x + span * 0.88, y);
          cg.addColorStop(0, radar);
          cg.addColorStop(1, 'rgba(74, 222, 128, 0)');
          c.fillStyle = cg;
          c.beginPath();
          c.moveTo(x + 4, y);
          c.lineTo(x + span * 0.88, y - 14 + sweep * 22);
          c.lineTo(x + span * 0.88, y + 14 + sweep * 22);
          c.closePath();
          c.fill();
          c.restore();
        }

        // Expanding tactical alert shock rings centered on the checkbox alert
        for (let r = 0; r < 2; r++) {
          const rt = Math.max(0, Math.min(1, t * 2.1 - r * 0.18));
          if (rt > 0 && rt < 1) {
            c.save();
            c.globalAlpha = (1 - rt) * 0.85;
            c.strokeStyle = r === 0 ? red : gold;
            c.lineWidth = Math.max(0.6, 2.0 * (1 - rt));
            c.beginPath();
            c.arc(x, y - alertLift, 3.5 + rt * 14, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }
        }

        // Giant iconic crimson "!" exclamation mark springing up above the checkbox
        const pop = t < 0.14 ? 0.2 + 1.12 * Math.sin((t / 0.14) * Math.PI * 0.5) : t < 0.24 ? 1.32 - ((t - 0.14) / 0.1) * 0.32 : 1;
        const jolt = t < 0.3 ? Math.sin(t * 75) * 1.1 * (1 - t / 0.3) : 0;
        c.save();
        c.globalAlpha = env;
        c.translate(x + jolt, y - alertLift);
        c.scale(pop * 0.92, pop * 0.92);

        // Bold yellow-white comic glow halo so "!" pops on both dark & light themes
        c.lineJoin = 'round';
        c.strokeStyle = light ? '#7f1d1d' : '#fef08a';
        c.lineWidth = 3.2;
        c.beginPath();
        c.moveTo(-3.4, -12.5);
        c.lineTo(3.4, -12.5);
        c.lineTo(2.1, 2.2);
        c.lineTo(-2.1, 2.2);
        c.closePath();
        c.stroke();
        c.beginPath();
        c.arc(0, 6.6, 2.4, 0, Math.PI * 2);
        c.stroke();

        // Rich crimson-to-orange vertical gradient fill
        const eg = c.createLinearGradient(0, -13, 0, 9);
        eg.addColorStop(0, '#fef08a');
        eg.addColorStop(0.28, '#f97316');
        eg.addColorStop(1, '#dc2626');
        c.fillStyle = eg;
        c.beginPath();
        c.moveTo(-3.4, -12.5);
        c.lineTo(3.4, -12.5);
        c.lineTo(2.1, 2.2);
        c.lineTo(-2.1, 2.2);
        c.closePath();
        c.fill();
        c.beginPath();
        c.arc(0, 6.6, 2.4, 0, Math.PI * 2);
        c.fill();

        // Crisp specular highlight strip inside the "!"
        c.fillStyle = 'rgba(255, 255, 255, 0.55)';
        c.fillRect(-1.5, -11, 1.3, 11.2);
        c.restore();
      },
    });

    // 2. Sneaking tactical cardboard box tip-toeing across the task text and dropping into cover!
    addP({
      life: 1.06,
      delay: 0.1,
      draw(c, _p, t) {
        const moveU = t < 0.68 ? 1 - Math.pow(1 - t / 0.68, 1.8) : 1;
        const bx = x + 16 + moveU * Math.max(24, span - 24);
        const sneaking = t < 0.68;
        const step = sneaking ? Math.abs(Math.sin(t * 28)) : 0;
        const dropOffset = sneaking ? -step * 2.4 - 1.6 : 0;
        const tilt = sneaking ? Math.sin(t * 28) * 0.08 : 0;
        const alpha = smoothStep(t, 0.12) * smoothStep(1 - t, 0.18);

        c.save();
        c.globalAlpha = alpha;
        c.translate(bx, y + 3 + dropOffset);

        // Ground shadow under cardboard box
        c.fillStyle = 'rgba(15, 23, 42, 0.22)';
        c.beginPath();
        c.ellipse(0, 4.8 - dropOffset, 8.2, 2.0, 0, 0, Math.PI * 2);
        c.fill();

        // Tiny dark tactical boots shuffling underneath while moving
        if (sneaking) {
          c.fillStyle = '#1e293b';
          const f1 = Math.sin(t * 28) * 2.5;
          c.beginPath();
          c.roundRect(-4.2 + f1, 2.8, 3.2, 2.2, 0.9);
          c.roundRect(1.0 - f1, 2.8, 3.2, 2.2, 0.9);
          c.fill();
        }

        c.rotate(tilt);
        // Corrugated cardboard box body (front face + angled side panel for crisp 3D look)
        c.fillStyle = '#c89d66';
        c.strokeStyle = '#6b4423';
        c.lineWidth = 0.9;
        c.beginPath();
        c.roundRect(-7.8, -8.5, 13, 11.8, 1);
        c.fill();
        c.stroke();

        // Shaded right side panel
        c.fillStyle = '#a87c49';
        c.beginPath();
        c.moveTo(5.2, -8.5);
        c.lineTo(8.4, -10.5);
        c.lineTo(8.4, 1.3);
        c.lineTo(5.2, 3.3);
        c.closePath();
        c.fill();
        c.stroke();

        // Top flaps + packing tape stripe
        c.fillStyle = '#ddb986';
        c.beginPath();
        c.moveTo(-7.8, -8.5);
        c.lineTo(-4.6, -10.5);
        c.lineTo(8.4, -10.5);
        c.lineTo(5.2, -8.5);
        c.closePath();
        c.fill();
        c.stroke();

        c.fillStyle = 'rgba(139, 90, 43, 0.55)';
        c.fillRect(-2.4, -8.5, 2.6, 3.2);
        // Tiny iconic red chevron stencil on box front
        c.strokeStyle = '#991b1b';
        c.lineWidth = 0.85;
        c.beginPath();
        c.moveTo(-4.2, -1.6);
        c.lineTo(-1.3, -4.1);
        c.lineTo(1.6, -1.6);
        c.stroke();
        c.restore();
      },
    });
    return;
  }

  // Super Mario Star: rainbow invincibility pulse on checkbox + glossy Starman hopping across task text with prismatic trail!
  if (id === 'marioStar') {
    rainbowPulseCheckbox(opts.boxEl);
    const span = Math.max(46, Math.min(rowWidth, 240));
    const rainbow = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#38bdf8', '#a855f7'] as const;

    const drawFiveStar = (c: CanvasRenderingContext2D, rOut: number, rIn: number) => {
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 === 0 ? rOut : rIn;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
    };

    // Rainbow invincibility aura wave + bouncing Super Starman across the task text
    addP({
      life: 1.08,
      trail: [],
      draw(c, p, t) {
        const u = Math.min(1, t / 0.88);
        const hops = 3;
        const hopPhase = (u * hops) % 1;
        const bounce = 4 * hopPhase * (1 - hopPhase);
        const sx = x + u * span;
        const sy = y - 2 - bounce * 16;
        const alpha = smoothStep(1 - t, 0.2);

        trace(p, sx, sy, 24);

        // Prismatic rainbow ribbon trailing cleanly out of the checkbox behind the Starman
        const tr = p.trail!;
        if (tr.length > 2) {
          c.save();
          c.lineCap = 'round';
          for (let band = 0; band < rainbow.length; band++) {
            const oy = (band - 2.5) * 1.55;
            c.strokeStyle = rainbow[band]!;
            for (let i = 1; i < tr.length; i++) {
              const f = i / tr.length;
              c.globalAlpha = smoothStep(t, 0.09) * (alpha * Math.pow(f, 0.85) * 0.84);
              c.lineWidth = Math.max(0.9, 2.2 * f);
              c.beginPath();
              c.moveTo(tr[i - 1]![0], tr[i - 1]![1] + oy);
              c.lineTo(tr[i]![0], tr[i]![1] + oy);
              c.stroke();
            }
          }
          c.restore();
        }

        // Bouncing glossy golden Super Starman with iconic vertical pill eyes
        const landing = 1 - smoothStep(bounce, 0.33);
        const squashX = 0.94 + bounce * 0.08 + 0.24 * landing;
        const squashY = 1 / squashX;
        const tilt = Math.sin(u * hops * Math.PI * 2) * 0.22;
        const hueCol = rainbow[Math.floor(t * 24) % rainbow.length]!;

        c.save();
        c.globalAlpha = smoothStep(t, 0.09) * alpha;
        c.translate(sx, sy);
        c.rotate(tilt);
        c.scale(squashX, squashY);

        // Soft glowing invincibility halo
        const hg = c.createRadialGradient(0, 0, 2, 0, 0, 14);
        hg.addColorStop(0, 'rgba(254, 240, 138, 0.75)');
        hg.addColorStop(0.6, `${hueCol}55`);
        hg.addColorStop(1, 'rgba(254, 240, 138, 0)');
        c.fillStyle = hg;
        c.beginPath();
        c.arc(0, 0, 14, 0, Math.PI * 2);
        c.fill();

        // Shaded 5-point Starman silhouette
        const sg = c.createLinearGradient(-8, -9, 8, 9);
        sg.addColorStop(0, '#fef9c3');
        sg.addColorStop(0.42, '#facc15');
        sg.addColorStop(0.85, '#f59e0b');
        sg.addColorStop(1, '#d97706');
        c.fillStyle = sg;
        c.strokeStyle = '#78350f';
        c.lineWidth = 1.15;
        c.lineJoin = 'round';
        drawFiveStar(c, 9.6, 4.6);
        c.fill();
        c.stroke();

        // Iconic twin tall black vertical pill eyes + white eye glints
        c.fillStyle = '#0f172a';
        c.beginPath();
        c.roundRect(-2.7, -2.8, 1.8, 4.4, 0.9);
        c.roundRect(0.9, -2.8, 1.8, 4.4, 0.9);
        c.fill();
        c.fillStyle = '#ffffff';
        c.fillRect(-2.3, -2.3, 0.7, 1.3);
        c.fillRect(1.3, -2.3, 0.7, 1.3);
        c.restore();
      },
    });

    // Glittering prismatic invincibility sparkles shedding along the text
    for (let i = 0; i < 16; i++) {
      const f = i / 15;
      const col = rainbow[i % rainbow.length]!;
      addP({
        life: rnd(0.42, 0.68),
        delay: f * 0.72,
        x: x + f * span,
        y: y - 4 - Math.abs(Math.sin(f * 3 * Math.PI)) * 12,
        vx: rnd(-18, 22),
        vy: rnd(-32, -8),
        col,
        update(p, dt) {
          p.vy! += 55 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          const s = Math.sin(t * Math.PI);
          c.globalAlpha = s * 0.95;
          c.fillStyle = p.col!;
          drawStar4(c, p.x!, p.y!, Math.max(0.4, 3.6 * s), 1.0);
          c.fill();
        },
      });
    }
    return;
  }

  // Super Mario Flagpole: leaping dash to the end of the task text where the green flagpole plants, flag slides down, +5000 pops & 8-bit fireworks burst!
  if (id === 'marioFlagpole') {
    recoilCheckbox(opts.boxEl);
    const span = Math.min(rowWidth, 230);
    const poleX = x + Math.min(span + 2, Math.max(22, maxSpan - 6));
    const baseY = y + 7;
    const poleH = Math.min(28, Math.max(18, (y - 10) * 0.75));

    fx.pixels('gold', 0.27, poleX, baseY - poleH, 6, -10);
    fx.ripple('mint', 0.71, 0.31, poleX, baseY, 13, 3);
    addP({
      life: 1.18,
      draw(c, _p, t) {
        const leapT = Math.min(1, t / 0.24);
        const rise = Math.min(1, t / 0.16);
        const slideT = Math.max(0, Math.min(1, (t - 0.24) / 0.38));
        const slideEase = 1 - Math.pow(1 - slideT, 1.7);
        const alpha = smoothStep(1 - t, 0.16);
        const curH = poleH * rise;
        const topY = baseY - curH;

        c.save();
        c.globalAlpha = smoothStep(t, 0.085) * alpha;

        // Classic parabolic jump trail leaping from checkbox across task text to grab the top of the flagpole!
        if (t < 0.32) {
          const trailAlpha = t < 0.24 ? 1 : Math.max(0, (0.32 - t) / 0.08);
          const jumpX = x + 4 + (poleX - x - 6) * leapT;
          const jumpArc = Math.sin(leapT * Math.PI) * 18;
          const jumpY = y - jumpArc - leapT * (poleH - 12);
          c.save();
          c.globalAlpha = smoothStep(t, 0.085) * (alpha * trailAlpha * 0.85);
          c.strokeStyle = '#facc15';
          c.lineWidth = 2.0;
          c.lineCap = 'round';
          c.setLineDash([3, 3.5]);
          c.beginPath();
          const steps = 14;
          for (let i = 0; i <= steps; i++) {
            const f = (i / steps) * leapT;
            const px = x + 4 + (poleX - x - 6) * f;
            const py = y - Math.sin(f * Math.PI) * 18 - f * (poleH - 12);
            if (i === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.stroke();
          c.setLineDash([]);
          // Bright pixel star at the leaping tip
          c.fillStyle = '#ef4444';
          c.strokeStyle = '#fef08a';
          c.lineWidth = 1.0;
          c.beginPath();
          c.arc(jumpX, jumpY, 3.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        }

        // Classic 8-bit green steel flagpole with light highlight edge at the end of the task text
        c.fillStyle = '#15803d';
        c.fillRect(poleX - 1.5, topY, 3, curH);
        c.fillStyle = '#4ade80';
        c.fillRect(poleX - 0.8, topY, 1.1, curH);

        // Golden brass finial orb at top of pole
        c.fillStyle = '#facc15';
        c.strokeStyle = '#854d0e';
        c.lineWidth = 0.8;
        c.beginPath();
        c.arc(poleX, topY - 1.5, 2.7, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.fillStyle = '#fef9c3';
        c.beginPath();
        c.arc(poleX - 0.8, topY - 2.3, 0.8, 0, Math.PI * 2);
        c.fill();

        // Crisp white pennant with green emblem facing back over the task text, sliding smoothly down once grabbed
        if (rise > 0.7) {
          const flagY = topY + 2 + slideEase * (poleH - 13);
          const flutter = Math.sin(t * 24) * 1.1;
          c.fillStyle = '#ffffff';
          c.strokeStyle = '#334155';
          c.lineWidth = 0.85;
          c.beginPath();
          c.moveTo(poleX - 1.5, flagY);
          c.lineTo(poleX - 13.5, flagY + 3.4 + flutter * 0.4);
          c.lineTo(poleX - 1.5, flagY + 7.2);
          c.closePath();
          c.fill();
          c.stroke();
          // Green star/emblem dot on flag
          c.fillStyle = '#16a34a';
          c.beginPath();
          c.arc(poleX - 5.5, flagY + 3.6, 1.5, 0, Math.PI * 2);
          c.fill();
        }

        // Classic brown pixel brick plinth at the end of the task text
        c.fillStyle = '#b45309';
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.85;
        c.beginPath();
        c.roundRect(poleX - 5, baseY - 4.5, 10, 5.5, 0.8);
        c.fill();
        c.stroke();
        c.strokeStyle = '#fbbf24';
        c.lineWidth = 0.5;
        c.beginPath();
        c.moveTo(poleX - 4.5, baseY - 1.8);
        c.lineTo(poleX + 4.5, baseY - 1.8);
        c.moveTo(poleX, baseY - 4.2);
        c.lineTo(poleX, baseY - 1.8);
        c.stroke();

        // Floating golden "5000" score pop beside the flagpole once the flag slides down!
        if (t > 0.46) {
          const st = Math.min(1, (t - 0.46) / 0.46);
          c.save();
          c.globalAlpha = alpha * Math.sin(st * Math.PI);
          c.font = '800 7.2px monospace';
          c.textAlign = 'right';
          c.textBaseline = 'middle';
          c.strokeStyle = '#451a03';
          c.lineWidth = 2.0;
          const scoreY = baseY - 12 - st * 14;
          c.strokeText('5000', poleX - 8, scoreY);
          c.fillStyle = '#fde047';
          c.fillText('5000', poleX - 8, scoreY);
          c.restore();
        }
        c.restore();
      },
    });

    // 3 staggered 8-bit castle fireworks bursting above the task text once the flag lands!
    const fwCols = ['#ef4444', '#facc15', '#38bdf8'] as const;
    for (let f = 0; f < 3; f++) {
      const fx = x + 14 + ((f + 0.5) / 3) * Math.max(14, poleX - x - 22);
      const fy = y - Math.min(10 + (f % 2) * 6, Math.max(6, (y - 14) * 0.45));
      const col = fwCols[f]!;
      addP({
        life: 0.48,
        delay: 0.48 + f * 0.14,
        draw(c, _p, t) {
          const ease = 1 - Math.pow(1 - t, 2.2);
          const alpha = smoothStep(1 - t, 0.4);
          c.save();
          c.globalAlpha = alpha;
          // Crisp pixelated 8-ray burst blocks
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            const dist = 2 + ease * 11;
            const px = fx + Math.cos(a) * dist;
            const py = fy + Math.sin(a) * dist;
            c.fillStyle = k % 2 === 0 ? col : '#ffffff';
            const sz = Math.max(1.2, 2.8 * (1 - t * 0.4));
            c.fillRect(px - sz / 2, py - sz / 2, sz, sz);
          }
          // Center flash
          if (t < 0.35) {
            c.fillStyle = '#fef08a';
            c.beginPath();
            c.arc(fx, fy, Math.max(0.5, 4.5 * (1 - t / 0.35)), 0, Math.PI * 2);
            c.fill();
          }
          c.restore();
        },
      });
    }
    return;
  }
}
