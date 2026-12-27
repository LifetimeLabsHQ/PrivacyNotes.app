import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  trace,
  rnd,
  pick,
  drawStar4,
  shakeElement,
  recoilCheckbox,
  type EffectContext,
} from './engine';
import { accents, fitRise, smoothStep } from './motion';

function shadeSmoke(g: CanvasGradient, light: boolean): void {
  g.addColorStop(0, light ? '#64748b' : '#d1dae7');
  if (!light) g.addColorStop(0.6, '#94a3b8');
  g.addColorStop(1, light ? '#1e293b' : 'rgba(100, 116, 139, 0)');
}

export function playActionEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const fx = accents(ctx);
  const { x, y, rim, opts, rowWidth, light } = ctx;

  if (id === 'explosion') {
    shakeElement(opts.rowEl);
    // Blinding incandescent flash core
    addP({
      life: 0.24,
      draw(c, _p, t) {
        const ease = 1 - Math.pow(1 - t, 2.2);
        c.globalAlpha = smoothStep(t, 0.115) * (1 - t);
        const r = 10 + 26 * ease;
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, '#fff3bf');
        g.addColorStop(0.68, '#ff922b');
        g.addColorStop(1, 'rgba(224, 49, 49, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      },
    });
    // Twin pressure shockwave rings
    for (let ring = 0; ring < 2; ring++) {
      addP({
        life: 0.42 + ring * 0.1,
        delay: ring * 0.05,
        draw(c, _p, t) {
          c.globalAlpha = smoothStep(t, 0.115) * smoothStep(1 - t, 1) * (ring === 0 ? 0.9 : 0.55);
          c.strokeStyle = ring === 0 ? '#ffd43b' : '#ff6b6b';
          c.lineWidth = Math.max(0.8, (3.2 - ring) * (1 - t));
          c.beginPath();
          const radius = (6 + (42 + ring * 10) * (1 - (1 - t) ** 3)) * Math.min(1, ctx.maxRadius / 58);
          c.arc(x, y, radius, 0, Math.PI * 2);
          c.stroke();
        },
      });
    }
    // Billowing layered fireball puffs that cool from fiery orange into smoke
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd(-0.25, 0.25);
      const sp = rnd(26, 78);
      addP({
        life: rnd(0.55, 0.85),
        delay: rnd(0, 0.05),
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 14,
        r0: rnd(5.5, 9.5),
        update(p, dt) {
          p.vx! *= Math.pow(0.05, dt);
          p.vy = p.vy! * Math.pow(0.07, dt) - 18 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          const rad = p.r0! * (0.65 + t * 1.15);
          c.globalAlpha = smoothStep(t, 0.115) * ((1 - t) * (0.88 - 0.3 * smoothStep(t - 0.21, 0.28)));
          const g = c.createRadialGradient(p.x! - rad * 0.2, p.y! - rad * 0.2, 0.5, p.x!, p.y!, rad);
          if (t < 0.28) {
            g.addColorStop(0, '#fff3bf');
            g.addColorStop(0.55, '#ff922b');
            g.addColorStop(1, '#c92a2a');
          } else if (t < 0.56) {
            g.addColorStop(0, '#ff922b');
            g.addColorStop(0.55, '#c92a2a');
            g.addColorStop(1, '#343a40');
          } else {
            shadeSmoke(g, light);
          }
          c.fillStyle = g;
          c.beginPath();
          c.arc(p.x!, p.y!, rad, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    // Blazing shrapnel sparks streaking outward with gravity arc
    for (let i = 0; i < 18; i++) {
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(115, 245);
      addP({
        life: rnd(0.36, 0.64),
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 24,
        col: pick(['#ffffff', '#fff3bf', '#ffd43b', '#ff922b', '#fa5252']),
        update(p, dt) {
          p.px = p.x;
          p.py = p.y;
          p.vx! *= Math.pow(0.05, dt);
          p.vy = p.vy! * Math.pow(0.05, dt) + 165 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.115) * (1 - t);
          c.strokeStyle = p.col!;
          c.lineWidth = 2.1 * (1 - t * 0.45);
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(p.px ?? p.x!, p.py ?? p.y!);
          c.lineTo(p.x!, p.y!);
          c.stroke();
        },
      });
    }
    return;
  }

  // Mushroom Cloud: high-fidelity miniature comic-arcade atomic plume rising straight off
  // the checkbox with blinding thermal flash, ground shockwave dust ring, glowing rising
  // stem, Wilson condensation collar & billowing illuminated mushroom cap!
  if (id === 'mushroomCloud') {
    shakeElement(opts.rowEl);
    const groundY = y + rim + 1.6;

    fx.ripple('copper', 0.12, 0.58, x, groundY, 38, 6);
    addP({
      life: 1.38,
      draw(c, _p, t) {
        const rise = Math.min(1, t / 0.42);
        const riseEase = 1 - Math.pow(1 - rise, 2.3);
        const alpha = smoothStep(1 - t, 0.22);
        const cool = Math.max(0, Math.min(1, (t - 0.14) / 0.58));
        const stemH = 26 * riseEase;
        const capY = groundY - stemH - 4;

        c.save();
        c.globalAlpha = alpha;

        // 1. Blinding thermal flash right at detonation (0..0.28)
        if (t < 0.28) {
          const ft = t / 0.28;
          const fr = Math.max(1, 8 + 30 * (1 - Math.pow(1 - ft, 2)));
          c.save();
          c.globalAlpha = smoothStep(t, 0.11) * ((1 - ft) * 0.95);
          const fg = c.createRadialGradient(x, y - 4, 0.5, x, y - 4, fr);
          fg.addColorStop(0, '#ffffff');
          fg.addColorStop(0.38, '#fef08a');
          fg.addColorStop(0.75, '#f97316');
          fg.addColorStop(1, 'rgba(239, 68, 68, 0)');
          c.fillStyle = fg;
          c.beginPath();
          c.arc(x, y - 4, fr, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        // 2. Fast ground-hugging dust shockwave ring expanding across the checkbox line
        if (t < 0.65) {
          const st = t / 0.65;
          const sEase = 1 - Math.pow(1 - st, 2.4);
          c.save();
          c.globalAlpha = alpha * (1 - st) * 0.82;
          c.strokeStyle = cool < 0.4 ? '#fed7aa' : light ? '#94a3b8' : '#e2e8f0';
          c.lineWidth = Math.max(0.6, 2.6 * (1 - st));
          c.beginPath();
          c.ellipse(x, groundY - 0.8, Math.max(1, 8 + 34 * sEase), Math.max(0.6, 2.4 + 5.5 * sEase), 0, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        }

        // 3. Rising incandescent stem column (hot amber-orange cooling into smoky gray)
        if (stemH > 1) {
          const stemW = 5.4 + 2.4 * riseEase;
          const sg = c.createLinearGradient(x - stemW, groundY, x + stemW, capY);
          if (cool < 0.45) {
            sg.addColorStop(0, '#7c2d12');
            sg.addColorStop(0.45, '#f97316');
            sg.addColorStop(0.78, '#fde047');
            sg.addColorStop(1, '#9a3412');
          } else {
            sg.addColorStop(0, '#334155');
            sg.addColorStop(0.45, '#94a3b8');
            sg.addColorStop(0.75, '#fb923c');
            sg.addColorStop(1, '#475569');
          }
          c.fillStyle = sg;
          c.beginPath();
          c.moveTo(x - stemW * 1.5, groundY);
          c.quadraticCurveTo(x - stemW * 0.65, groundY - stemH * 0.5, x - stemW * 0.8, capY + 4);
          c.lineTo(x + stemW * 0.8, capY + 4);
          c.quadraticCurveTo(x + stemW * 0.65, groundY - stemH * 0.5, x + stemW * 1.5, groundY);
          c.closePath();
          c.fill();

          // Billowing ground base-surge dust skirt covering the full checkbox base cleanly!
          const skirtScale = 0.7 + 0.4 * riseEase;
          const skirtLobes: [number, number, number, number][] = [
            [-9.5, -1.5, 6.2, 3.6],
            [9.5, -1.5, 6.2, 3.6],
            [-4.2, -2.6, 6.4, 3.8],
            [4.2, -2.6, 6.4, 3.8],
            [0, -2.0, 7.2, 3.9],
          ];
          for (const [ox, oy, rx, ry] of skirtLobes) {
            const sx = x + ox * skirtScale;
            const sy = groundY + oy;
            const rMax = Math.max(1, rx * skirtScale);
            const dg = c.createRadialGradient(sx, sy - rMax * 0.2, 0.4, sx, sy, rMax);
            if (cool < 0.45) {
              dg.addColorStop(0, '#fed7aa');
              dg.addColorStop(0.55, '#fb923c');
              dg.addColorStop(1, '#475569');
            } else {
              dg.addColorStop(0, '#cbd5e1');
              dg.addColorStop(0.55, '#64748b');
              dg.addColorStop(1, '#334155');
            }
            c.fillStyle = dg;
            c.beginPath();
            c.ellipse(sx, sy, rMax, Math.max(0.8, ry * skirtScale), 0, 0, Math.PI * 2);
            c.fill();
          }

          // Crisp Wilson condensation collar ring encircling the mid-stem!
          if (t > 0.18) {
            const wt = Math.min(1, (t - 0.18) / 0.3);
            c.save();
            c.globalAlpha = alpha * Math.sin(Math.min(1, (t - 0.18) / 0.72) * Math.PI) * 0.88;
            c.strokeStyle = '#f8fafc';
            c.lineWidth = 2.0;
            c.beginPath();
            c.ellipse(x, groundY - stemH * 0.54, Math.max(1, 6 + 9 * wt), Math.max(0.6, 1.8 + 1.5 * wt), 0, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }
        }

        // 4. Billowing volumetric mushroom cap rolling outward with inner fiery core glow!
        const capScale = Math.max(0.15, riseEase * (1 + Math.max(0, t - 0.42) * 0.28));
        const lobes: [number, number, number, number][] = [
          [-11.5, 2.2, 7.6, 5.2],
          [11.5, 2.2, 7.6, 5.2],
          [-6.2, -2.5, 8.8, 6.2],
          [6.2, -2.5, 8.8, 6.2],
          [0, -5.2, 10.6, 7.2],
        ];
        for (const [ox, oy, rx, ry] of lobes) {
          const lx = x + ox * capScale;
          const ly = capY + oy * capScale;
          const rMax = Math.max(1, rx * capScale);
          const lg = c.createRadialGradient(lx - rMax * 0.2, ly - rMax * 0.25, 0.5, lx, ly, rMax);
          if (cool < 0.35) {
            lg.addColorStop(0, '#fffbeb');
            lg.addColorStop(0.42, '#fb923c');
            lg.addColorStop(0.82, '#dc2626');
            lg.addColorStop(1, '#7c2d12');
          } else if (cool < 0.72) {
            lg.addColorStop(0, '#fed7aa');
            lg.addColorStop(0.48, '#f97316');
            lg.addColorStop(0.82, '#64748b');
            lg.addColorStop(1, '#334155');
          } else {
            lg.addColorStop(0, '#f1f5f9');
            lg.addColorStop(0.55, '#94a3b8');
            lg.addColorStop(1, '#475569');
          }
          c.fillStyle = lg;
          c.beginPath();
          c.ellipse(lx, ly, rMax, Math.max(0.8, ry * capScale), 0, 0, Math.PI * 2);
          c.fill();
        }

        // Bright fiery under-belly illumination tucked inside the rolling mushroom cap
        if (cool < 0.85) {
          c.save();
          c.globalAlpha = alpha * (1 - cool * 0.9) * 0.85;
          const ug = c.createRadialGradient(x, capY + 2.5 * capScale, 1, x, capY + 2.5 * capScale, Math.max(2, 11 * capScale));
          ug.addColorStop(0, '#ffffff');
          ug.addColorStop(0.45, '#fde047');
          ug.addColorStop(1, 'rgba(249, 115, 22, 0)');
          c.fillStyle = ug;
          c.beginPath();
          c.ellipse(x, capY + 2.5 * capScale, Math.max(2, 11 * capScale), Math.max(1, 4.5 * capScale), 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        c.restore();
      },
    });

    // Hot embers drifting outward from the rising cap
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI * 0.9 + (i / 9) * Math.PI * 0.8;
      const sp = rnd(24, 52);
      addP({
        life: rnd(0.55, 0.85),
        delay: 0.14 + i * 0.03,
        x,
        y: y - 18,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        update(p, dt) {
          p.vx! *= Math.pow(0.18, dt);
          p.vy = p.vy! * Math.pow(0.22, dt) + 36 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = (1 - t) * 0.92;
          c.fillStyle = i % 2 === 0 ? '#fef08a' : '#f97316';
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.4, 1.5 * (1 - t * 0.4)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Chain Reaction: 4 rapid-fire action-movie demolition blasts ripping sequentially across
  // the text line, escalating in size to a grand finale fireball & shockwave at the end!
  if (id === 'chainBlast') {
    const span = Math.max(36, Math.min(rowWidth - 4, 240));
    const blasts = 4;

    for (let b = 0; b < blasts; b++) {
      const frac = b / (blasts - 1);
      const bx = x + 4 + span * frac;
      const by = y + (b % 2 === 0 ? -1.5 : 1.5);
      const scale = 0.62 + frac * 0.52;
      const delay = b * 0.11;
      fx.ripple('gold', delay, 0.32, bx, by, 15 + b * 2, 13 + b * 2);

      // Shake row on the grand finale blast!
      if (b === blasts - 1) {
        addP({
          life: Math.max(0.02, delay),
          draw() {},
          onEnd() {
            shakeElement(opts.rowEl);
          },
        });
      }

      // Flash + shockwave ring for each blast in the chain
      addP({
        life: 0.46 + b * 0.06,
        delay,
        draw(c, _p, t) {
          const ease = 1 - Math.pow(1 - t, 2.4);
          // Core fireball flash
          if (t < 0.55) {
            const ft = t / 0.55;
            const r = Math.max(1, (8 + 20 * ease) * scale);
            c.save();
            c.globalAlpha = (1 - ft) * 0.95;
            const fg = c.createRadialGradient(bx, by, 0.4, bx, by, r);
            fg.addColorStop(0, '#ffffff');
            fg.addColorStop(0.35, '#fef08a');
            fg.addColorStop(0.72, '#f97316');
            fg.addColorStop(1, 'rgba(220, 38, 38, 0)');
            c.fillStyle = fg;
            c.beginPath();
            c.arc(bx, by, r, 0, Math.PI * 2);
            c.fill();
            c.restore();
          }
          // Crisp expanding shock ring
          c.save();
          c.globalAlpha = (1 - t) * 0.82;
          c.strokeStyle = b === blasts - 1 ? '#fde047' : '#fb923c';
          c.lineWidth = Math.max(0.6, 2.4 * scale * (1 - t));
          c.beginPath();
          c.arc(bx, by, Math.max(1, (4 + 26 * ease) * scale), 0, Math.PI * 2);
          c.stroke();
          c.restore();
        },
      });

      // Layered fireball puffs cooling to smoke per charge
      const puffCount = b === blasts - 1 ? 7 : 4;
      for (let i = 0; i < puffCount; i++) {
        const a = (i / puffCount) * Math.PI * 2 + rnd(-0.3, 0.3);
        const sp = rnd(24, 62) * scale;
        addP({
          life: rnd(0.46, 0.72),
          delay: delay + rnd(0, 0.03),
          x: bx,
          y: by,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 12,
          r0: rnd(4.2, 7.2) * scale,
          update(p, dt) {
            p.vx! *= Math.pow(0.06, dt);
            p.vy = p.vy! * Math.pow(0.08, dt) - 14 * dt;
            p.x! += p.vx! * dt;
            p.y! += p.vy! * dt;
          },
          draw(c, p, t) {
            const rad = Math.max(0.8, p.r0! * (0.6 + t * 1.05));
            c.globalAlpha = (1 - t) * (0.88 - 0.32 * smoothStep(t - 0.25, 0.26));
            const g = c.createRadialGradient(p.x! - rad * 0.2, p.y! - rad * 0.2, 0.4, p.x!, p.y!, rad);
            if (t < 0.34) {
              g.addColorStop(0, '#fef08a');
              g.addColorStop(0.55, '#f97316');
              g.addColorStop(1, '#b91c1c');
            } else {
              shadeSmoke(g, light);
            }
            c.fillStyle = g;
            c.beginPath();
            c.arc(p.x!, p.y!, rad, 0, Math.PI * 2);
            c.fill();
          },
        });
      }

      // Flying fiery sparks per detonation
      for (let i = 0; i < (b === blasts - 1 ? 10 : 4); i++) {
        const a = rnd(0, Math.PI * 2);
        const sp = rnd(85, 175) * scale;
        addP({
          life: rnd(0.32, 0.52),
          delay,
          x: bx,
          y: by,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 20,
          col: i % 2 === 0 ? '#fef08a' : '#fb923c',
          update(p, dt) {
            p.px = p.x;
            p.py = p.y;
            p.vx! *= Math.pow(0.08, dt);
            p.vy = p.vy! * Math.pow(0.08, dt) + 150 * dt;
            p.x! += p.vx! * dt;
            p.y! += p.vy! * dt;
          },
          draw(c, p, t) {
            c.globalAlpha = 1 - t;
            c.strokeStyle = p.col!;
            c.lineWidth = Math.max(0.5, 1.6 * (1 - t * 0.4));
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(p.px ?? p.x!, p.py ?? p.y!);
            c.lineTo(p.x!, p.y!);
            c.stroke();
          },
        });
      }
    }
    return;
  }

  // EMP Blast: high-tech tactical electromagnetic detonation - brief vacuum pinch, blinding
  // cyan-indigo dome & double shockwave ring, jagged radial electric arcs, and digital glitch
  // scanlines sweeping across the text!
  if (id === 'empBlast') {
    fx.arc('indigo', 0.14, 0.51, x, y, 32, 32, -1.56, 4.9);
    shakeElement(opts.rowEl);
    const span = Math.max(36, Math.min(rowWidth, 230));
    const electricCyan = light ? '#0284c7' : '#38bdf8';
    const electricIndigo = light ? '#4f46e5' : '#818cf8';

    // Pre-generate 6 jagged radial lightning bolt paths
    const bolts = Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2 + rnd(-0.22, 0.22);
      const pts: [number, number][] = [];
      for (let s = 1; s <= 5; s++) {
        const r = s * 7.8;
        const j = rnd(-0.22, 0.22);
        pts.push([Math.cos(a + j) * r, Math.sin(a + j) * r]);
      }
      return pts;
    });

    addP({
      life: 1.05,
      draw(c, _p, t) {
        // Brief 0..0.12 implosion vacuum pinch before the EMP wave detonates!
        if (t < 0.12) {
          const pt = t / 0.12;
          const r = Math.max(1, 16 * (1 - pt * 0.8));
          c.save();
          c.globalAlpha = pt * 0.9;
          c.strokeStyle = electricCyan;
          c.lineWidth = 1.6;
          c.beginPath();
          c.arc(x, y, r, 0, Math.PI * 2);
          c.stroke();
          c.restore();
          return;
        }

        const bt = (t - 0.12) / 0.88;
        const ease = 1 - Math.pow(1 - bt, 2.6);
        const alpha = Math.max(0, 1 - Math.pow(bt, 1.35));

        c.save();
        // Expanding glowing translucent electromagnetic dome
        const domeR = (6 + 44 * ease) * Math.min(1, ctx.maxRadius / 50);
        c.globalAlpha = alpha * 0.85;
        const dg = c.createRadialGradient(x, y, domeR * 0.55, x, y, domeR);
        dg.addColorStop(0, 'rgba(56, 189, 248, 0)');
        dg.addColorStop(0.74, light ? 'rgba(2, 132, 199, 0.22)' : 'rgba(56, 189, 248, 0.28)');
        dg.addColorStop(0.92, electricIndigo);
        dg.addColorStop(1, 'rgba(99, 102, 241, 0)');
        c.fillStyle = dg;
        c.beginPath();
        c.arc(x, y, domeR, 0, Math.PI * 2);
        c.fill();

        // Crisp double EMP shockwave rings
        c.globalAlpha = alpha;
        c.strokeStyle = '#ffffff';
        c.lineWidth = Math.max(0.6, 2.4 * (1 - bt));
        c.beginPath();
        c.arc(x, y, domeR * 0.94, 0, Math.PI * 2);
        c.stroke();

        c.strokeStyle = electricCyan;
        c.lineWidth = Math.max(0.5, 1.6 * (1 - bt));
        c.beginPath();
        c.arc(x, y, Math.max(1, domeR * 0.68), 0, Math.PI * 2);
        c.stroke();

        // Blinding core spark flash right after pinch
        if (bt < 0.32) {
          const ft = 1 - bt / 0.32;
          c.fillStyle = '#ffffff';
          drawStar4(c, x, y, Math.max(0.5, 14 * ft), 3.2 * ft);
          c.fill();
        }

        // 6 crackling jagged EMP lightning bolts arcing outward!
        if (bt < 0.68 && Math.sin(t * 90) > -0.55) {
          const lt = 1 - bt / 0.68;
          c.lineCap = 'round';
          c.lineJoin = 'round';
          for (const pts of bolts) {
            const reach = Math.min(1, bt * 2.6);
            c.strokeStyle = electricCyan;
            c.lineWidth = Math.max(0.6, 2.2 * lt);
            c.beginPath();
            c.moveTo(x, y);
            for (const [px, py] of pts) {
              c.lineTo(x + px * reach, y + py * reach);
            }
            c.stroke();
            c.strokeStyle = '#ffffff';
            c.lineWidth = Math.max(0.35, 0.9 * lt);
            c.stroke();
          }
        }

        // Brief digital EMP glitch scanlines flickering across the task text!
        if (bt < 0.72) {
          const gt = Math.sin((bt / 0.72) * Math.PI);
          c.globalAlpha = gt * 0.78;
          for (let g = 0; g < 5; g++) {
            const gy = y - 6 + g * 3 + Math.sin(t * 34 + g * 4) * 1.15;
            const gx = x + 8 + ((g * 19 + Math.floor(t * 24) * 6) % Math.max(12, Math.floor(span * 0.6)));
            const gw = Math.min(span * 0.42, 10 + (g % 3) * 8);
            c.fillStyle = g % 2 === 0 ? electricCyan : electricIndigo;
            c.fillRect(gx, gy, gw, 1.3);
          }
        }
        c.restore();
      },
    });
    return;
  }

  // Plasma Blast: sticky sci-fi plasma orb pulsing faster-and-faster on the checkbox
  // (beep-beep-BEEP!) -> vacuum pinch -> blazing neon violet-cyan plasma detonation!
  if (id === 'plasmaBlast') {
    fx.arc('iris', 0.02, 0.37, x, y, 17, 15, 2.7, -4.2);
    fx.ripple('ice', 0.37, 0.38, x, y, 32, 32);
    // Delayed row shake right at detonation (t ~ 0.36)!
    addP({
      life: 0.38,
      draw() {},
      onEnd() {
        shakeElement(opts.rowEl);
      },
    });

    addP({
      life: 1.15,
      draw(c, _p, t) {
        // Phase 1: Blinking armed sticky plasma orb on the checkbox (0..0.36)
        if (t < 0.36) {
          const pt = t / 0.36;
          // Accelerating warning pulse frequency!
          const blink = 0.72 + 0.28 * Math.sin(Math.pow(pt, 1.5) * 17);
          const pinch = pt > 0.8 ? 1 - ((pt - 0.8) / 0.2) * 0.55 : 1;
          const r = Math.max(1, (5.2 + 1.8 * blink) * pinch);
          c.save();
          c.globalAlpha = smoothStep(pt, 0.18);
          const og = c.createRadialGradient(x, y, 0.4, x, y, r * 2.2);
          og.addColorStop(0, '#ffffff');
          og.addColorStop(0.38, '#38bdf8');
          og.addColorStop(0.72, '#a855f7');
          og.addColorStop(1, 'rgba(168, 85, 247, 0)');
          c.fillStyle = og;
          c.beginPath();
          c.arc(x, y, r * 2.2, 0, Math.PI * 2);
          c.fill();

          // Orbiting warning energy rings tightening as detonation nears
          c.strokeStyle = blink > 0.7 ? '#ffffff' : '#e879f9';
          c.lineWidth = 1.1;
          c.beginPath();
          c.arc(x, y, Math.max(0.8, (11 - pt * 6) * pinch), pt * 12, pt * 12 + Math.PI * 1.4);
          c.stroke();
          c.restore();
          return;
        }

        // Phase 2: Neon violet-cyan plasma detonation! (0.36..1.0)
        const bt = (t - 0.36) / 0.64;
        const ease = 1 - Math.pow(1 - bt, 2.5);
        const alpha = Math.max(0, 1 - Math.pow(bt, 1.35));

        c.save();
        c.globalAlpha = alpha;
        // Incandescent plasma fireball core
        const rCore = Math.max(2, 10 + 28 * ease);
        const pg = c.createRadialGradient(x, y, 1, x, y, rCore);
        pg.addColorStop(0, '#ffffff');
        pg.addColorStop(0.28, '#bae6fd');
        pg.addColorStop(0.58, '#c084fc');
        pg.addColorStop(0.86, '#7e22ce');
        pg.addColorStop(1, 'rgba(126, 34, 206, 0)');
        c.fillStyle = pg;
        c.beginPath();
        c.arc(x, y, rCore, 0, Math.PI * 2);
        c.fill();

        // Swirling plasma shockwave arcs
        c.strokeStyle = '#38bdf8';
        c.lineWidth = Math.max(0.6, 2.6 * (1 - bt));
        c.beginPath();
        c.arc(x, y, Math.max(1, 8 + 38 * ease), 0, Math.PI * 2);
        c.stroke();

        c.strokeStyle = '#f0abfc';
        c.lineWidth = Math.max(0.5, 1.8 * (1 - bt));
        for (let k = 0; k < 3; k++) {
          const a0 = bt * 7 + (k * Math.PI * 2) / 3;
          c.beginPath();
          c.arc(x, y, Math.max(1, 5 + 26 * ease), a0, a0 + 1.2);
          c.stroke();
        }
        c.restore();
      },
    });

    // Glowing neon magenta & electric-cyan plasma globules bursting outward
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + rnd(-0.18, 0.18);
      const sp = rnd(70, 165);
      addP({
        life: rnd(0.45, 0.68),
        delay: 0.36,
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        col: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? '#38bdf8' : '#e879f9',
        trail: [[x, y]],
        update(p, dt) {
          p.vx! *= Math.pow(0.08, dt);
          p.vy! *= Math.pow(0.08, dt);
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
          trace(p, p.x!, p.y!, 7);
        },
        draw(c, p, t) {
          const al = Math.max(0, 1 - Math.pow(t, 1.4));
          const tr = p.trail!;
          for (let j = 1; j < tr.length; j++) {
            const f = j / tr.length;
            c.globalAlpha = al * f;
            c.strokeStyle = p.col!;
            c.lineWidth = Math.max(0.5, (0.8 + f * 1.4) * (1 - t * 0.4));
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(tr[j - 1]![0], tr[j - 1]![1]);
            c.lineTo(tr[j]![0], tr[j]![1]);
            c.stroke();
          }
          c.globalAlpha = al;
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.4, 1.6 * (1 - t * 0.4)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Comic KABOOM!: vibrant Spider-Verse / pop-art halftone starburst with bold ink outlines,
  // radial action lines, flying comic smoke clouds, and slanted "KABOOM!" slam lettering!
  if (id === 'comicBoom') {
    shakeElement(opts.rowEl);
    const textLen = Math.max(22, (rowWidth - 9) / 1.2);
    const cx = x + 9 + textLen * 0.5;

    fx.fan('gold', 0.1, cx - 31, y - 3, -2.92, 1.75, 13);
    fx.fan('copper', 0.13, cx + 31, y - 2, -0.18, 1.83, 15);
    addP({
      life: 1.08,
      draw(c, _p, t) {
        const pop =
          t < 0.14
            ? 0.25 + 0.92 * (1 - Math.pow(1 - t / 0.14, 2.2))
            : t < 0.24
              ? 1.17 - 0.17 * ((t - 0.14) / 0.1)
              : 1;
        const alpha = smoothStep(1 - t, 0.24);

        c.save();
        c.globalAlpha = alpha;
        c.translate(cx, y);

        // Radial ink comic action speed lines
        c.strokeStyle = light ? '#18181b' : '#fde047';
        c.lineWidth = 1.25;
        c.lineCap = 'round';
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + 0.18;
          const r0 = 18 * pop;
          const r1 = (24 + (i % 2) * 7 + Math.min(1, t * 2.5) * 6) * pop;
          c.beginPath();
          c.moveTo(Math.cos(a) * r0 * 1.35, Math.sin(a) * r0 * 0.72);
          c.lineTo(Math.cos(a) * r1 * 1.35, Math.sin(a) * r1 * 0.72);
          c.stroke();
        }

        c.scale(pop, pop);

        // Outer crimson jagged 14-point comic starburst with bold black ink outline
        const drawBurst = (rxOut: number, ryOut: number, rxIn: number, ryIn: number, pts: number, rotOff: number) => {
          c.beginPath();
          for (let i = 0; i < pts * 2; i++) {
            const a = (i / (pts * 2)) * Math.PI * 2 + rotOff;
            const rx = i % 2 === 0 ? rxOut : rxIn;
            const ry = i % 2 === 0 ? ryOut : ryIn;
            const px = Math.cos(a) * rx;
            const py = Math.sin(a) * ry;
            if (i === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.closePath();
        };

        c.fillStyle = '#ef4444';
        c.strokeStyle = '#18181b';
        c.lineWidth = 1.8;
        c.lineJoin = 'round';
        drawBurst(33, 18.5, 22, 11.5, 13, -0.1);
        c.fill();
        c.stroke();

        // Inner bright golden-yellow starburst layer
        c.fillStyle = '#facc15';
        drawBurst(25, 13.5, 16.5, 8.5, 13, 0.08);
        c.fill();

        // Crisp slanted pop-art "KABOOM!" lettering (auto-upright in Arabic/RTL via rtlCtx!)
        c.rotate(-0.08);
        c.font = 'italic 900 11.5px Impact, "Arial Black", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineWidth = 3.2;
        c.lineJoin = 'round';
        c.strokeStyle = '#18181b';
        c.strokeText('KABOOM!', 0, 0.5);
        const tg = c.createLinearGradient(0, -6, 0, 6);
        tg.addColorStop(0, '#ffffff');
        tg.addColorStop(0.5, '#fef08a');
        tg.addColorStop(1, '#f97316');
        c.fillStyle = tg;
        c.fillText('KABOOM!', 0, 0.5);

        c.restore();
      },
    });

    // 8 crisp black-outlined white comic smoke puffs & halftone dots flying outward!
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.25;
      const dist = rnd(26, 44);
      addP({
        life: rnd(0.5, 0.72),
        delay: 0.06,
        draw(c, _p, t) {
          const e = 1 - Math.pow(1 - t, 2.2);
          const al = Math.max(0, 1 - Math.pow(t, 1.5));
          const px = cx + Math.cos(a) * dist * e * 1.25;
          const py = y - 2 + Math.sin(a) * dist * e * 0.72;
          c.save();
          c.globalAlpha = al;
          if (i % 2 === 0) {
            c.fillStyle = '#ffffff';
            c.strokeStyle = '#18181b';
            c.lineWidth = 1.05;
            c.beginPath();
            c.arc(px, py, Math.max(0.8, 4.2 * (1 - t * 0.45)), 0, Math.PI * 2);
            c.fill();
            c.stroke();
          } else {
            c.fillStyle = '#fde047';
            drawStar4(c, px, py, Math.max(0.5, 4.4 * al), 1.2 * al);
            c.fill();
          }
          c.restore();
        },
      });
    }
    return;
  }

  if (id === 'shockwave') {
    shakeElement(opts.rowEl);
    // White-hot seismic core flash
    addP({
      life: 0.24,
      draw(c, _p, t) {
        c.globalAlpha = smoothStep(t, 0.15) * ((1 - t) * 0.85);
        const r = 6 + t * 24;
        const g = c.createRadialGradient(x, y, 0.5, x, y, r);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.45, 'rgba(56, 189, 248, 0.7)');
        g.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      },
    });
    // 3 chromatic expanding pressure waves (electric cyan, neon violet, crisp white)
    const ringCols = light ? ['#0284c7', '#9333ea', '#d97706'] : ['#38bdf8', '#c084fc', '#fbbf24'];
    for (let r = 0; r < 3; r++) {
      addP({
        life: 0.55 + r * 0.1,
        delay: r * (0.046 + r * 0.016),
        draw(c, _p, t) {
          const ease = 1 - Math.pow(1 - t, 3);
          const rad = (7 + (36 + r * 11) * ease) * Math.min(1, ctx.maxRadius / 65);
          c.globalAlpha = smoothStep(t, 0.15) * smoothStep(1 - t, 1) * (0.95 - r * 0.18);
          c.strokeStyle = ringCols[r]!;
          c.lineWidth = (4.2 - r * 0.8) * (1 - t * 0.55);
          c.beginPath();
          c.arc(x, y, rad, 0, Math.PI * 2);
          c.stroke();
          if (r === 0) {
            c.strokeStyle = '#ffffff';
            c.lineWidth = 1.4 * (1 - t);
            c.beginPath();
            c.arc(x, y, rad, 0, Math.PI * 2);
            c.stroke();
          }
        },
      });
    }
    // 14 radial velocity speed streaks bursting outward
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + rnd(-0.08, 0.08);
      const col = i % 2 === 0 ? '#38bdf8' : '#c084fc';
      addP({
        life: 0.44,
        draw(c, _p, t) {
          const ease = 1 - Math.pow(1 - t, 3);
          const r1 = 10 + 30 * ease;
          const r2 = r1 + 13 * (1 - t);
          c.globalAlpha = smoothStep(t, 0.15) * ((1 - t) * 0.9);
          c.strokeStyle = col;
          c.lineWidth = 2.2 * (1 - t * 0.4);
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
          c.lineTo(x + Math.cos(a) * r2, y + Math.sin(a) * r2);
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'shatter') {
    fx.shine('ice', 0.03, x - 8, y - 6, 7, 0.19);
    fx.shine('ice', 0.16, x + 24, y + 12, 4.7, 0.28);
    shakeElement(opts.rowEl);
    // Brief spiderweb glass fracture lines flashing at impact (0..0.24)
    addP({
      life: 0.28,
      draw(c, _p, t) {
        c.globalAlpha = smoothStep(t, 0.105) * ((1 - t) * 0.92);
        c.strokeStyle = light ? '#0284c7' : '#ffffff';
        c.lineWidth = 1.4;
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2 + 0.2;
          const r = 18 * Math.min(1, t * 4);
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55);
          c.lineTo(x + Math.cos(a + 0.18) * r, y + Math.sin(a + 0.18) * r);
          c.stroke();
        }
      },
    });
    // 16 glistening crystalline glass shards with bevel highlights exploding outward
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + rnd(-0.22, 0.22);
      const sp = rnd(72, 165);
      const spread = Math.min(1, ctx.spaceBefore / 93);
      const rad = rnd(4.5, 8.8);
      const pts: [number, number][] = [];
      const sides = i % 2 === 0 ? 3 : 4;
      for (let k = 0; k < sides; k++) {
        const pa = (k / sides) * Math.PI * 2 + rnd(-0.32, 0.32);
        pts.push([Math.cos(pa) * rad, Math.sin(pa) * rad * rnd(0.65, 1.15)]);
      }
      addP({
        life: rnd(0.62, 0.92),
        x: x + Math.cos(a) * 3,
        y: y + Math.sin(a) * 3,
        vx: Math.cos(a) * sp * (Math.cos(a) < 0 ? spread : 1),
        vy: Math.sin(a) * sp - 28,
        rot: rnd(0, 6.28),
        spin: rnd(-12, 12),
        pts,
        col: pick(['rgba(125, 211, 252, 0.78)', 'rgba(186, 230, 253, 0.84)', 'rgba(224, 242, 254, 0.88)', 'rgba(196, 181, 253, 0.72)']),
        update(p, dt) {
          p.vx! *= Math.pow(0.18, dt);
          p.vy = p.vy! * Math.pow(0.35, dt) + 250 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.105) * smoothStep(1 - t, 0.38) * 0.96;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          c.beginPath();
          p.pts!.forEach((pt, idx) => (idx ? c.lineTo(pt[0], pt[1]) : c.moveTo(pt[0], pt[1])));
          c.closePath();
          c.fillStyle = p.col!;
          c.fill();
          c.strokeStyle = light ? '#0284c7' : '#ffffff';
          c.lineWidth = 0.85;
          c.stroke();
          // Specular glint flash as shard tumbles
          const glint = smoothStep(Math.sin(t * 22 + i) - 0.45, 0.55);
          if (glint > 0) {
            c.globalAlpha *= glint;
            c.fillStyle = 'rgba(255, 255, 255, 0.9)';
            c.fill();
          }
        },
      });
    }
    return;
  }

  if (id === 'lightning') {
    shakeElement(opts.rowEl);
    // Overhead mini thundercloud + high-voltage jagged bolt striking right into the checkbox
    const cloudY = y - Math.min(40, Math.max(0, ctx.spaceAbove - 10));
    const mkBolt = (sx: number, sy: number, ex: number, ey: number, segs: number, jitter: number): [number, number][] => {
      const pts: [number, number][] = [[sx, sy]];
      for (let s = 1; s < segs; s++) {
        const f = s / segs;
        pts.push([sx + (ex - sx) * f + rnd(-jitter, jitter), sy + (ey - sy) * f + rnd(-jitter * 0.4, jitter * 0.4)]);
      }
      pts.push([ex, ey]);
      return pts;
    };
    addP({
      life: 0.68,
      pts: mkBolt(x + 4, cloudY, x, y, 6, 7),
      ls: 0,
      update(p) {
        if (p.age - p.ls! > 0.06) {
          p.pts = mkBolt(x + 4, cloudY, x, y, 6, 7);
          p.ls = p.age;
        }
      },
      draw(c, p, t) {
        const alpha = smoothStep(1 - t, 0.28);
        const flash = 0.81 + 0.19 * Math.cos(t * 20);
        // Electric discharge corona around checkbox
        c.globalAlpha = smoothStep(t, 0.105) * (alpha * flash * 0.72);
        const g = c.createRadialGradient(x, y, 1, x, y, 22);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, 'rgba(56, 189, 248, 0.8)');
        g.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, 22, 0, Math.PI * 2);
        c.fill();
        // Storm cloud silhouette hovering above
        c.globalAlpha = smoothStep(t, 0.105) * (alpha * 0.92);
        c.fillStyle = light ? '#475569' : '#334155';
        c.beginPath();
        c.arc(x - 6, cloudY + 1, 6.5, 0, Math.PI * 2);
        c.arc(x + 2, cloudY - 2, 8, 0, Math.PI * 2);
        c.arc(x + 11, cloudY + 1, 6, 0, Math.PI * 2);
        c.fill();
        // Outer golden-cyan plasma sheath + blazing white bolt core
        c.globalAlpha = smoothStep(t, 0.105) * (alpha * flash);
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.strokeStyle = '#38bdf8';
        c.lineWidth = 6.5;
        c.beginPath();
        p.pts!.forEach((pt, idx) => (idx ? c.lineTo(pt[0], pt[1]) : c.moveTo(pt[0], pt[1])));
        c.stroke();
        c.strokeStyle = '#fde047';
        c.lineWidth = 3.2;
        c.stroke();
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1.5;
        c.stroke();
        // Forked side branch off mid-bolt
        const mid = p.pts![2]!;
        c.strokeStyle = '#7dd3fc';
        c.lineWidth = 1.8;
        c.beginPath();
        c.moveTo(mid[0], mid[1]);
        c.lineTo(mid[0] + 10, mid[1] + 7);
        c.lineTo(mid[0] + 16, mid[1] + 14);
        c.stroke();
      },
    });
    // Crackling electric sparks flying off the struck checkbox
    for (let i = 0; i < 12; i++) {
      const a = rnd(-Math.PI, 0);
      const sp = rnd(55, 115);
      addP({
        life: rnd(0.32, 0.54),
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        col: i % 2 ? '#fde047' : '#7dd3fc',
        update(p, dt) {
          p.vy! += 180 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = smoothStep(t, 0.105) * (1 - t);
          c.strokeStyle = p.col!;
          c.lineWidth = 1.6;
          c.beginPath();
          c.moveTo(p.x!, p.y!);
          c.lineTo(p.x! - p.vx! * 0.03, p.y! - p.vy! * 0.03);
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'laser') {
    const span = Math.max(24, Math.min(rowWidth - 8, 280));
    // Sweeping sci-fi plasma laser beam with glowing aura, muzzle flare & scorching tip
    fx.shine('ice', 0.21, x + span + 6, y, 7.2, 0.25);
    addP({
      life: 0.62,
      draw(c, _p, t) {
        const head = Math.min(1, t / 0.48);
        const tail = Math.max(0, (t - 0.28) / 0.72);
        const x1 = x + 6 + span * tail;
        const x2 = x + 6 + span * (1 - Math.pow(1 - head, 2.2));
        if (x2 <= x1) return;
        const alpha = smoothStep(1 - t, 0.28);
        c.globalAlpha = smoothStep(t, 0.1) * alpha;
        c.lineCap = 'round';
        // Outer electric plasma halo
        c.strokeStyle = 'rgba(14, 165, 233, 0.35)';
        c.lineWidth = 11;
        c.beginPath();
        c.moveTo(x1, y);
        c.lineTo(x2, y);
        c.stroke();
        // Mid cyan laser body
        c.strokeStyle = '#0ea5e9';
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(x1, y);
        c.lineTo(x2, y);
        c.stroke();
        // Incandescent white-hot core
        c.strokeStyle = '#ffffff';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(x1, y);
        c.lineTo(x2, y);
        c.stroke();
        // Blazing scorching impact tip with lens star flare
        const g = c.createRadialGradient(x2, y, 0.5, x2, y, 12);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.4, 'rgba(56, 189, 248, 0.85)');
        g.addColorStop(1, 'rgba(56, 189, 248, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x2, y, 12, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#ffffff';
        drawStar4(c, x2, y, 8 * alpha, 2 * alpha);
        c.fill();
      },
    });
    // Molten cyan/gold welding sparks spraying back from the sweeping cut point
    for (let i = 0; i < 20; i++) {
      const f = i / 20;
      addP({
        life: rnd(0.36, 0.62),
        delay: f * 0.24,
        x: x + 8 + span * f,
        y: y + rnd(-2, 2),
        vx: rnd(-38, 22),
        vy: rnd(-65, 42),
        col: i % 3 === 0 ? '#ffffff' : i % 2 ? '#ffd43b' : '#38bdf8',
        update(p, dt) {
          p.vy! += 180 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = 1 - t;
          c.strokeStyle = p.col!;
          c.lineWidth = 1.6;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(p.x!, p.y!);
          c.lineTo(p.x! - p.vx! * 0.032, p.y! - p.vy! * 0.032);
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'burn') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(20, Math.min(rowWidth - 10, 280));
    // Organic wildfire burn sweeping along the task line: smoldering ember char edge + layered S-curve gradient flames + drifting glowing ash
    const drawFlameLick = (
      c: CanvasRenderingContext2D,
      fx: number,
      fy: number,
      w: number,
      h: number,
      lean: number,
      bend: number,
    ) => {
      c.beginPath();
      c.moveTo(fx, fy + w * 0.55);
      // Rounded ember base curving smoothly into an undulating S-curve tip
      c.bezierCurveTo(
        fx - w * 1.15,
        fy + w * 0.2,
        fx - w * 0.95 + bend,
        fy - h * 0.45,
        fx + lean,
        fy - h,
      );
      c.bezierCurveTo(
        fx + w * 0.55 + bend * 0.7,
        fy - h * 0.42,
        fx + w * 1.12,
        fy + w * 0.18,
        fx,
        fy + w * 0.55,
      );
      c.closePath();
      c.fill();
    };

    addP({
      life: 0.92,
      draw(c, _p, t) {
        const prog = Math.min(1, Math.pow(t / 0.64, 0.92));
        const bx = x + 6 + span * prog;
        const fade = smoothStep(1 - t, 0.28);

        c.save();
        // Smoldering dark-char + incandescent orange ember ribbon trailing behind the fire front
        if (prog > 0.04) {
          c.save();
          c.globalAlpha = fade * 0.68;
          const sg = c.createLinearGradient(x + 6, y, bx, y);
          sg.addColorStop(0, 'rgba(28, 25, 23, 0)');
          sg.addColorStop(0.5, light ? 'rgba(68, 45, 32, 0.34)' : 'rgba(120, 53, 15, 0.45)');
          sg.addColorStop(0.84, 'rgba(234, 88, 12, 0.78)');
          sg.addColorStop(0.95, 'rgba(251, 191, 36, 0.95)');
          sg.addColorStop(1, 'rgba(255, 251, 235, 1)');
          c.strokeStyle = sg;
          c.lineWidth = 3.2;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(x + 6, y + 1);
          for (let i = 1; i <= 12; i++) {
            const f = i / 12;
            const px = x + 6 + (bx - x - 6) * f;
            const py = y + 1 + Math.sin(f * 16 + t * 18) * 1.3 * f;
            c.lineTo(px, py);
          }
          c.stroke();
          c.restore();
        }

        // Soft ambient heat bloom around the moving burn front
        const flameEnv = Math.sin(Math.min(1, t / 0.84) * Math.PI);
        c.globalAlpha = flameEnv;
        const halo = c.createRadialGradient(bx, y - 3, 1, bx, y - 3, 21);
        halo.addColorStop(0, 'rgba(254, 243, 199, 0.72)');
        halo.addColorStop(0.38, 'rgba(249, 115, 22, 0.38)');
        halo.addColorStop(0.72, 'rgba(220, 38, 38, 0.14)');
        halo.addColorStop(1, 'rgba(220, 38, 38, 0)');
        c.fillStyle = halo;
        c.beginPath();
        c.arc(bx, y - 3, 21, 0, Math.PI * 2);
        c.fill();

        // 4 layered organic S-curve flames with real fire gradients (deep crimson -> vivid orange -> molten gold -> white-hot heart)
        const flick1 = Math.sin(t * 27) * 3.2;
        const flick2 = Math.cos(t * 33 + 1.4) * 2.6;
        const flick3 = Math.sin(t * 41 + 2.7) * 2.0;

        // Trailing outer red-orange shoulder lick
        const gOuter = c.createLinearGradient(bx, y + 4, bx, y - 20);
        gOuter.addColorStop(0, '#991b1b');
        gOuter.addColorStop(0.45, '#ea580c');
        gOuter.addColorStop(1, 'rgba(251, 146, 60, 0.82)');
        c.fillStyle = gOuter;
        drawFlameLick(c, bx - 4.8, y + 1.5, 4.6, 13 + Math.sin(t * 24) * 2.4, -3.5 + flick2 * 0.6, -2.4 + flick1 * 0.4);
        drawFlameLick(c, bx + 4.2, y + 1.5, 3.8, 11 + Math.cos(t * 29) * 2.0, 2.2 + flick3 * 0.5, 1.8 - flick2 * 0.4);

        // Tall central undulating wildfire tongue
        const gMain = c.createLinearGradient(bx, y + 5, bx, y - 22);
        gMain.addColorStop(0, '#dc2626');
        gMain.addColorStop(0.38, '#f97316');
        gMain.addColorStop(0.76, '#facc15');
        gMain.addColorStop(1, 'rgba(254, 240, 138, 0.92)');
        c.fillStyle = gMain;
        drawFlameLick(c, bx, y + 2, 6.2, 18.5 + Math.sin(t * 31) * 3.0, -2.0 + flick1, flick2 * 0.9);

        // White-hot molten inner heart
        const gCore = c.createLinearGradient(bx, y + 4, bx, y - 12);
        gCore.addColorStop(0, '#fef08a');
        gCore.addColorStop(0.55, '#fffbeb');
        gCore.addColorStop(1, 'rgba(255, 255, 255, 0.85)');
        c.fillStyle = gCore;
        drawFlameLick(c, bx - 0.3, y + 2.2, 3.2, 10.5 + Math.cos(t * 37) * 1.8, -0.8 + flick3 * 0.6, -flick3 * 0.5);

        // Tiny detached flamelet pinching off the crest of the main flame
        const pinch = (t * 4.5) % 1;
        c.save();
        c.globalAlpha = flameEnv * (1 - pinch) * 0.85;
        c.fillStyle = pinch < 0.5 ? '#fde047' : '#f97316';
        drawFlameLick(c, bx - 1.5 + flick1 * 0.7, y - 14 - pinch * 9, 1.8 * (1 - pinch * 0.4), 5.2 * (1 - pinch * 0.3), -1.2, 0.8);
        c.restore();

        c.restore();
      },
    });

    // Rising hot sparks, glowing charred paper-ash flecks & soft radial smoke wisps
    for (let i = 0; i < 28; i++) {
      const f = i / 28;
      const kind = i % 5 === 0 ? 'smoke' : i % 3 === 0 ? 'ash' : 'spark';
      addP({
        life: kind === 'smoke' ? rnd(0.62, 0.98) : rnd(0.48, 0.88),
        delay: 0.92 * 0.64 * f ** (1 / 0.92),
        x: x + 6 + span * f,
        y: y + rnd(-2.5, 2.5),
        vx: kind === 'smoke' ? rnd(-10, 6) : rnd(-18, 12),
        vy: kind === 'smoke' ? rnd(-34, -18) : kind === 'ash' ? rnd(-42, -18) : rnd(-68, -26),
        r: kind === 'smoke' ? rnd(6, 10.5) : kind === 'ash' ? rnd(1.8, 3.0) : rnd(1.0, 2.2),
        rot: rnd(0, Math.PI * 2),
        spin: rnd(-7, 7),
        col: pick(['#fffbeb', '#fde047', '#fb923c', '#f97316', '#ef4444']),
        update(p, dt, t) {
          p.x! += (p.vx! + Math.sin(t * 13 + i * 1.3) * 12) * dt;
          p.y! += p.vy! * dt;
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          const fade = Math.max(0, 1 - t);
          if (kind === 'smoke') {
            const rad = p.r! * (0.55 + t * 0.95);
            const sg = c.createRadialGradient(p.x!, p.y!, 0, p.x!, p.y!, rad);
            const rgb = light ? '68, 64, 60' : '168, 162, 158';
            sg.addColorStop(0, `rgba(${rgb}, ${(fade * 0.24).toFixed(3)})`);
            sg.addColorStop(0.55, `rgba(${rgb}, ${(fade * 0.1).toFixed(3)})`);
            sg.addColorStop(1, `rgba(${rgb}, 0)`);
            c.fillStyle = sg;
            c.beginPath();
            c.arc(p.x!, p.y!, rad, 0, Math.PI * 2);
            c.fill();
            return;
          }
          if (kind === 'ash') {
            // Drifting charred fleck with a fading orange ember rim
            c.save();
            c.globalAlpha = fade * 0.9;
            c.translate(p.x!, p.y!);
            c.rotate(p.rot!);
            c.fillStyle = '#292524';
            c.beginPath();
            c.ellipse(0, 0, p.r!, p.r! * 0.55, 0, 0, Math.PI * 2);
            c.fill();
            if (t < 0.55) {
              c.strokeStyle = '#f97316';
              c.lineWidth = 0.7;
              c.stroke();
            }
            c.restore();
            return;
          }
          // Bright trailing spark streak
          c.save();
          c.globalAlpha = fade;
          c.fillStyle = p.col!;
          c.translate(p.x!, p.y!);
          c.rotate(Math.atan2(p.vy!, p.vx!));
          c.beginPath();
          c.ellipse(0, 0, p.r! * 1.5 * (1 - t * 0.35), Math.max(0.45, p.r! * 0.65 * (1 - t * 0.35)), 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
      });
    }
    return;
  }

  if (id === 'ricochet') {
    const span = Math.max(28, Math.min(rowWidth - 6, 260));
    const pts: [number, number][] = [
      [x, y],
      [x + span * 0.26, y - 18],
      [x + span * 0.54, y + 14],
      [x + span * 0.8, y - 16],
      [x + span, y + 4],
    ];
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i]!;
      fx.fan('rose', 0.72 * i / ((pts.length - 1) * 1.9), px, py, i % 2 ? -1.5 : 1.5, 1.9, 9);
    }
    addP({
      life: 0.72,
      draw(c, _p, t) {
        const segs = pts.length - 1;
        const prog = Math.min(segs, t * segs * 1.9);
        const alpha = smoothStep(1 - t, 0.32);
        c.globalAlpha = alpha;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        const tracePath = () => {
          c.beginPath();
          c.moveTo(pts[0]![0], pts[0]![1]);
          for (let i = 0; i < segs; i++) {
            const f = Math.max(0, Math.min(1, prog - i));
            if (f <= 0) break;
            c.lineTo(
              pts[i]![0] + (pts[i + 1]![0] - pts[i]![0]) * f,
              pts[i]![1] + (pts[i + 1]![1] - pts[i]![1]) * f,
            );
          }
        };
        // Outer neon pink-magenta glow sheath
        c.strokeStyle = 'rgba(236, 72, 153, 0.38)';
        c.lineWidth = 9;
        tracePath();
        c.stroke();
        c.strokeStyle = '#ec4899';
        c.lineWidth = 4;
        tracePath();
        c.stroke();
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1.6;
        tracePath();
        c.stroke();
        // Glowing star flash + shock ring at every wall bounce vertex as the bolt hits it!
        for (let i = 1; i < pts.length; i++) {
          if (prog >= i) {
            const bt = Math.min(1, (prog - i) * 0.85);
            const [bx, by] = pts[i]!;
            c.save();
            c.globalAlpha = alpha * (1 - bt * 0.7);
            c.strokeStyle = '#fde047';
            c.lineWidth = 1.4;
            c.beginPath();
            c.arc(bx, by, 3 + bt * 9, 0, Math.PI * 2);
            c.stroke();
            c.fillStyle = '#ffffff';
            drawStar4(c, bx, by, 7.5 * (1 - bt * 0.5), 2 * (1 - bt * 0.5));
            c.fill();
            c.restore();
          }
        }
      },
    });
    return;
  }

  if (id === 'shuriken') {
    const span = Math.max(28, Math.min(rowWidth - 6, 260));
    fx.arc('graphite', 0.015, 0.31, x + 12, y, 18, 13, 2.58, 2.23);
    addP({
      life: 0.78,
      trail: [],
      update(p, _dt, t) {
        const ease = 1 - Math.pow(1 - Math.min(1, t / 0.72), 1.6);
        p.x = x + span * ease;
        p.y = y - Math.sin(Math.min(1, t / 0.72) * Math.PI) * 14;
        trace(p, p.x, p.y, 9);
      },
      draw(c, p, t) {
        const alpha = smoothStep(1 - t, 0.22);
        // Razor silver wind-slice motion trail
        for (let i = 1; i < p.trail!.length; i++) {
          const f = i / p.trail!.length;
          c.globalAlpha = smoothStep(t, 0.12) * (f * alpha * 0.55);
          c.strokeStyle = light ? '#64748b' : '#cbd5e1';
          c.lineWidth = f * 3.5;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(p.trail![i - 1]![0], p.trail![i - 1]![1]);
          c.lineTo(p.trail![i]![0], p.trail![i]![1]);
          c.stroke();
        }
        // Impact sparks at the far end when it sticks!
        if (t > 0.68) {
          const st = (t - 0.68) / 0.32;
          c.save();
          c.globalAlpha = (1 - st) * 0.95;
          c.fillStyle = '#fde047';
          drawStar4(c, x + span, y, 11 * Math.sin(st * Math.PI), 2.5);
          c.fill();
          c.restore();
        }
        // Detailed beveled steel 4-blade ninja shuriken
        c.globalAlpha = smoothStep(t, 0.12) * alpha;
        c.translate(p.x!, p.y!);
        c.rotate(t < 0.72 ? t * 34 : 0.72 * 34 + Math.sin((t - 0.72) * 55) * 0.14);
        for (let b = 0; b < 4; b++) {
          c.save();
          c.rotate((b * Math.PI) / 2);
          // Bright metallic blade face + dark beveled shadow half
          c.fillStyle = '#e2e8f0';
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(11.5, 0);
          c.lineTo(3.5, -3.5);
          c.closePath();
          c.fill();
          c.fillStyle = '#475569';
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(11.5, 0);
          c.lineTo(3.5, 3.5);
          c.closePath();
          c.fill();
          c.strokeStyle = '#1e293b';
          c.lineWidth = 0.75;
          c.beginPath();
          c.moveTo(3.5, -3.5);
          c.lineTo(11.5, 0);
          c.lineTo(3.5, 3.5);
          c.stroke();
          c.restore();
        }
        // Center cutout ring
        c.fillStyle = light ? '#f8fafc' : '#0f172a';
        c.strokeStyle = '#94a3b8';
        c.lineWidth = 1.2;
        c.beginPath();
        c.arc(0, 0, 2.5, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      },
    });
    return;
  }

  if (id === 'parachute') {
    const height = fitRise(ctx, 54, 22);
    addP({
      life: 1.3,
      draw(c, _p, t) {
        // Brief canopy pop-open inflation (0..0.18), then smooth pendulum descent
        const inflate = t < 0.16 ? 0.35 + 0.65 * (1 - Math.pow(1 - t / 0.16, 2)) : 1;
        const py = y + 2 - (1 - t) ** 1.35 * (height + 2);
        const swing = Math.sin(t * 8.5) * (1 - t * 0.86);
        const px = x + swing * 18;
        const rot = -Math.cos(t * 8.5) * 0.26 * (1 - t * 0.86);
        const alpha = smoothStep(1 - t, 0.22) * 0.98;
        c.globalAlpha = smoothStep(t, 0.14) * alpha;
        c.translate(px, py);
        c.rotate(rot);

        // Suspension rigging lines (4 crisp cords meeting at the harness ring)
        const cw = 15.5 * inflate;
        const ch = 12 * inflate;
        c.strokeStyle = light ? '#475569' : '#cbd5e1';
        c.lineWidth = 0.85;
        for (const rx of [-cw * 0.92, -cw * 0.38, cw * 0.38, cw * 0.92]) {
          c.beginPath();
          c.moveTo(rx, -9);
          c.lineTo(0, 5.5);
          c.stroke();
        }

        // Colorful 5-gore classic dome canopy with scalloped lower edge
        const gores = [
          { x0: -cw, x1: -cw * 0.56, col: '#e03131' },
          { x0: -cw * 0.56, x1: -cw * 0.18, col: '#f8fafc' },
          { x0: -cw * 0.18, x1: cw * 0.18, col: '#2563eb' },
          { x0: cw * 0.18, x1: cw * 0.56, col: '#f8fafc' },
          { x0: cw * 0.56, x1: cw, col: '#e03131' },
        ];
        c.save();
        c.beginPath();
        c.ellipse(0, -9, cw, ch, 0, Math.PI, 0);
        // Subtle scalloped canopy bottom skirt
        const segs = 5;
        for (let s = segs - 1; s >= 0; s--) {
          const sx1 = -cw + ((s + 1) / segs) * cw * 2;
          const sx0 = -cw + (s / segs) * cw * 2;
          c.quadraticCurveTo((sx0 + sx1) * 0.5, -11.2, sx0, -8.8);
        }
        c.closePath();
        c.save();
        c.clip();
        for (const gore of gores) {
          c.fillStyle = gore.col;
          c.fillRect(gore.x0 - 0.5, -9 - ch - 2, gore.x1 - gore.x0 + 1, ch + 6);
        }
        // Subtle top sunlight highlight
        const sheen = c.createRadialGradient(-4, -9 - ch * 0.65, 1, 0, -9 - ch * 0.4, cw);
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0.45)');
        sheen.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
        c.fillStyle = sheen;
        c.fillRect(-cw - 2, -9 - ch - 2, cw * 2 + 4, ch + 6);
        c.restore();
        c.strokeStyle = '#334155';
        c.lineWidth = 0.9;
        c.stroke();
        c.restore();

        // Strapped wooden supply crate payload with little gold ribbon
        c.fillStyle = '#d97706';
        c.strokeStyle = '#78350f';
        c.lineWidth = 0.95;
        c.beginPath();
        c.roundRect(-4.2, 5.2, 8.4, 7.2, 1.2);
        c.fill();
        c.stroke();
        c.strokeStyle = '#fde68a';
        c.lineWidth = 1.1;
        c.beginPath();
        c.moveTo(0, 5.2);
        c.lineTo(0, 12.4);
        c.moveTo(-4.2, 8.8);
        c.lineTo(4.2, 8.8);
        c.stroke();
      },
    });
    return;
  }

  // 1960s Batman / Robin comic starburst: POW! / BAM! / WHAM! / BOOM!
  if (id === 'comicPow') {
    const word = pick(['POW!', 'BAM!', 'WHAM!', 'BOOM!'] as const);
    const tilt = rnd(-0.22, 0.18);
    const palette = pick([
      { outer: '#e03131', inner: '#ffd43b', text: '#1d4ed8' },
      { outer: '#1971c2', inner: '#ffe066', text: '#e03131' },
      { outer: '#f08c00', inner: '#fff3bf', text: '#c92a2a' },
    ] as const);
    const textLen = Math.max(22, (rowWidth - 9) / 1.2);
    const cx = x + 9 + textLen * 0.5;
    const cy = y;
    const drawBurst = (c: CanvasRenderingContext2D, spikes: number, rOut: number, rIn: number) => {
      c.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const a = (i * Math.PI) / spikes;
        const jitter = i % 2 === 0 ? ((i * 7) % 5) * 1.1 : 0;
        const r = (i % 2 === 0 ? rOut + jitter : rIn);
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r * 0.78;
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
    };
    fx.sweep('indigo', 0.02, 0.34, [x, y], [cx - 12, y + 6], [cx, cy], 3);
    fx.fan('gold', 0.16, cx + 14, cy - 9, -0.71, 1.26, 17);
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const pop = t < 0.16 ? 0.2 + 1.05 * (t / 0.16) : t < 0.28 ? 1.25 - 0.25 * ((t - 0.16) / 0.12) : 1;
        const alpha = smoothStep(1 - t, 0.28);
        c.globalAlpha = alpha;
        c.translate(cx, cy);
        c.rotate(tilt);
        c.scale(pop, pop);

        // Outer comic ink shadow & crimson spike burst
        c.fillStyle = '#111827';
        c.save();
        c.translate(2.5, 2.5);
        drawBurst(c, 11, 25, 13.5);
        c.fill();
        c.restore();

        c.fillStyle = palette.outer;
        c.strokeStyle = '#111827';
        c.lineWidth = 1.8;
        drawBurst(c, 11, 25, 13.5);
        c.fill();
        c.stroke();

        // Inner bright yellow burst
        c.fillStyle = palette.inner;
        drawBurst(c, 9, 17.5, 9.5);
        c.fill();
        c.stroke();

        // Bold slanted comic lettering
        c.font = 'italic 900 12.5px Impact, "Arial Black", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineWidth = 3;
        c.strokeStyle = '#111827';
        c.strokeText(word, 0, 1);
        c.fillStyle = palette.text;
        c.fillText(word, 0, 1);
      },
    });
    // Flying comic action dots & mini stars
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rnd(-0.2, 0.2);
      const dist = rnd(26, 40);
      addP({
        life: 0.55,
        delay: 0.06,
        draw(c, _p, t) {
          c.globalAlpha = (1 - t) * 0.92;
          c.fillStyle = i % 2 === 0 ? palette.outer : palette.inner;
          c.strokeStyle = '#111827';
          c.lineWidth = 0.9;
          const px = cx + Math.cos(a) * dist * (0.45 + 0.55 * t);
          const py = cy + Math.sin(a) * dist * 0.8 * (0.45 + 0.55 * t);
          c.beginPath();
          c.arc(px, py, 2.4 * (1 - t * 0.4), 0, Math.PI * 2);
          c.fill();
          c.stroke();
        },
      });
    }
    return;
  }

  // Dragon Ball: Kamehameha! Cupped ki charge with golden/cyan arcs -> massive rounded-front
  // cyan-white energy beam blasting across the text with racing shockwave rings & impact flare!
  if (id === 'kamehameha') {
    const startX = x;
    const span = Math.max(28, Math.min(rowWidth, 280));
    const endX = startX + span;
    const outerBlue = light ? '#1d4ed8' : '#2563eb';
    const midCyan = light ? '#0284c7' : '#38bdf8';

    // Delayed row shake right when the Kamehameha fires!
    fx.ripple('ice', 0.62, 0.36, endX, y, 10, 24);
    addP({
      life: 0.34,
      draw() {},
      onEnd() {
        shakeElement(opts.rowEl);
      },
    });

    addP({
      life: 1.18,
      draw(c, _p, t) {
        const charge = Math.min(1, t / 0.34);
        const fire = t < 0.32 ? 0 : Math.min(1, (t - 0.32) / 0.24);
        const fireEase = 1 - Math.pow(1 - fire, 2.4);
        const decay = t < 0.74 ? 1 : Math.max(0, 1 - (t - 0.74) / 0.26);
        const jitter = Math.sin(t * 95) * 0.65;

        // 1. Subtle golden Super Saiyan charge aura pulsing around the origin during wind-up
        if (t < 0.42) {
          const gt = t < 0.32 ? charge : Math.max(0, 1 - (t - 0.32) / 0.1);
          const goldR = Math.max(1, 10 + 13 * gt);
          c.save();
          c.globalAlpha = gt * (light ? 0.34 : 0.48);
          const gg = c.createRadialGradient(startX, y, 2, startX, y, goldR);
          gg.addColorStop(0, '#fef08a');
          gg.addColorStop(0.55, '#facc15');
          gg.addColorStop(1, 'rgba(250, 204, 21, 0)');
          c.fillStyle = gg;
          c.beginPath();
          c.arc(startX, y, goldR, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        // 2. Massive Kamehameha beam blasting across the text!
        if (fire > 0.01 && decay > 0.01) {
          const tipX = startX + span * fireEase;
          const beamHalf = (8.8 + jitter * 0.8) * (0.25 + 0.75 * decay);
          const coreHalf = Math.max(0.8, beamHalf * 0.46);
          c.save();
          c.globalAlpha = Math.min(1, decay * 1.15);

          // Outer deep electric-blue ki aura sheath with iconic rounded Kamehameha wave-front
          const auraR = Math.max(1, beamHalf * 1.55);
          const auraGrad = c.createLinearGradient(startX, y - auraR, startX, y + auraR);
          auraGrad.addColorStop(0, 'rgba(37, 99, 235, 0)');
          auraGrad.addColorStop(0.24, outerBlue);
          auraGrad.addColorStop(0.5, midCyan);
          auraGrad.addColorStop(0.76, outerBlue);
          auraGrad.addColorStop(1, 'rgba(37, 99, 235, 0)');
          c.fillStyle = auraGrad;
          c.beginPath();
          c.arc(startX, y, auraR, Math.PI * 0.5, Math.PI * 1.5);
          c.lineTo(tipX, y - auraR * 0.92);
          c.arc(tipX, y, auraR * 0.92, -Math.PI * 0.5, Math.PI * 0.5);
          c.closePath();
          c.fill();

          // Luminous cyan plasma shaft
          c.fillStyle = midCyan;
          c.beginPath();
          c.arc(startX, y, beamHalf, Math.PI * 0.5, Math.PI * 1.5);
          c.lineTo(tipX, y - beamHalf * 0.88);
          c.arc(tipX, y, beamHalf * 0.88, -Math.PI * 0.5, Math.PI * 0.5);
          c.closePath();
          c.fill();

          // Blinding pure-white energy core + rounded leading dome
          c.fillStyle = '#ffffff';
          c.beginPath();
          c.arc(startX, y, coreHalf * 1.15, Math.PI * 0.5, Math.PI * 1.5);
          c.lineTo(tipX, y - coreHalf);
          c.arc(tipX, y, coreHalf, -Math.PI * 0.5, Math.PI * 0.5);
          c.closePath();
          c.fill();

          // Racing elliptical shockwave rings rippling forward along the Kamehameha beam
          c.strokeStyle = '#e0f2fe';
          c.lineWidth = Math.max(0.6, 1.35 * decay);
          for (let r = 0; r < 3; r++) {
            const rf = ((t - 0.32) * 3.1 + r * 0.33) % 1;
            const rxPos = startX + Math.max(6, span * fireEase * rf);
            if (rxPos > tipX - 3) continue;
            c.globalAlpha = decay * (1 - rf * 0.5) * 0.85;
            c.beginPath();
            c.ellipse(rxPos, y, Math.max(0.5, 2.8 * decay), Math.max(1, beamHalf * (1.28 + rf * 0.25)), 0, 0, Math.PI * 2);
            c.stroke();
          }

          // Crackling electric ki arcs dancing along top & bottom edges of the shaft
          c.globalAlpha = decay * 0.9;
          c.strokeStyle = '#bae6fd';
          c.lineWidth = 1.05;
          c.lineCap = 'round';
          for (let side = -1; side <= 1; side += 2) {
            c.beginPath();
            const segs = Math.max(4, Math.round((tipX - startX) / 14));
            for (let s = 0; s <= segs; s++) {
              const f = s / segs;
              const px = startX + (tipX - startX) * f;
              const zig = Math.sin(s * 2.9 + t * 52 + side) * 2.8 * decay;
              const py = y + side * (beamHalf * 1.05 + zig);
              if (s === 0) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.stroke();
          }

          // Intense impact energy detonation at end of text
          if (fire > 0.78) {
            const imp = Math.sin(Math.min(1, (t - 0.5) / 0.45) * Math.PI);
            const impR = Math.max(1, 18 * imp + 4 * decay);
            c.globalAlpha = Math.min(1, imp * 0.95);
            const ig = c.createRadialGradient(endX, y, 1, endX, y, impR);
            ig.addColorStop(0, '#ffffff');
            ig.addColorStop(0.42, '#7dd3fc');
            ig.addColorStop(0.78, outerBlue);
            ig.addColorStop(1, 'rgba(37, 99, 235, 0)');
            c.fillStyle = ig;
            c.beginPath();
            c.arc(endX, y, impR, 0, Math.PI * 2);
            c.fill();
          }

          c.restore();
        }

        // 3. Cupped origin ki orb (grows intensely during charge, anchors the blast source)
        const orbR = Math.max(0.5, (2.6 + 8.2 * Math.pow(charge, 1.3)) * decay);
        c.save();
        c.globalAlpha = Math.min(1, decay * 1.1);
        const og = c.createRadialGradient(startX, y, 0.5, startX, y, orbR * 1.85);
        og.addColorStop(0, '#ffffff');
        og.addColorStop(0.38, '#bae6fd');
        og.addColorStop(0.72, outerBlue);
        og.addColorStop(1, 'rgba(37, 99, 235, 0)');
        c.fillStyle = og;
        c.beginPath();
        c.arc(startX, y, orbR * 1.85, 0, Math.PI * 2);
        c.fill();

        // Crisp 4-point star flare inside the charging sphere
        c.fillStyle = '#ffffff';
        drawStar4(c, startX, y, Math.max(0.4, orbR * 1.35), Math.max(0.2, orbR * 0.32));
        c.fill();
        c.restore();
      },
    });

    // Inward-rushing golden & cyan ki streaks during charge
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd(-0.15, 0.15);
      const dist = rnd(20, 34);
      const col = i % 3 === 0 ? '#fde047' : '#7dd3fc';
      addP({
        life: 0.34,
        delay: rnd(0, 0.06),
        draw(c, _p, t) {
          const e = Math.pow(t, 1.7);
          const r1 = dist * (1 - e);
          const r0 = Math.min(dist, r1 + 8 * (1 - t * 0.5));
          c.globalAlpha = Math.sin(t * Math.PI) * 0.9;
          c.strokeStyle = col;
          c.lineWidth = 1.4;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(startX + Math.cos(a) * r0, y + Math.sin(a) * r0);
          c.lineTo(startX + Math.cos(a) * r1, y + Math.sin(a) * r1);
          c.stroke();
        },
      });
    }

    // Blazing ki sparks whipping off along the beam & bursting from the impact point
    for (let i = 0; i < 12; i++) {
      const along = i < 6;
      const sx = along ? startX + rnd(8, Math.max(14, span * 0.85)) : endX;
      const a = along ? rnd(-0.55, 0.55) : (i / 6) * Math.PI * 2 + rnd(-0.25, 0.25);
      const sp = along ? rnd(36, 72) : rnd(28, 56);
      addP({
        life: rnd(0.36, 0.56),
        delay: along ? 0.36 + i * 0.04 : 0.5 + (i - 6) * 0.03,
        x: sx,
        y: y + rnd(-6, 6),
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        col: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? '#7dd3fc' : '#38bdf8',
        update(p, dt) {
          p.vx! *= Math.pow(0.18, dt);
          p.vy! *= Math.pow(0.18, dt);
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = (1 - t) * 0.92;
          c.fillStyle = p.col!;
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.4, 1.8 * (1 - t * 0.5)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Naruto: Rasengan! Fiercely spinning sky-blue chakra sphere with intersecting 3D orbital
  // wind bands -> corkscrew wind-wake dash across the text -> spiraling vortex detonation!
  if (id === 'rasengan') {
    const startX = x;
    const span = Math.max(28, Math.min(rowWidth, 240));
    const impactX = startX + span;
    const life = 1.14;
    const deepBlue = light ? '#0369a1' : '#0284c7';
    const brightSky = light ? '#0ea5e9' : '#38bdf8';

    // Match the shake to the end of the dash, 60% into the scene.
    addP({
      life: life * 0.6,
      draw() {},
      onEnd() {
        shakeElement(opts.rowEl);
      },
    });

    addP({
      life,
      draw(c, _p, t) {
        const form = Math.min(1, t / 0.34);
        const dash = t < 0.34 ? 0 : Math.min(1, (t - 0.34) / 0.26);
        const dashEase = Math.pow(dash, 1.45);
        const burst = t < 0.6 ? 0 : (t - 0.6) / 0.4;
        const rx = startX + span * dashEase;

        // 1. Spiraling vortex impact detonation at end of text (0.60 -> 1.0)
        if (burst > 0) {
          const be = 1 - Math.pow(1 - burst, 2.2);
          const alpha = smoothStep(burst, 0.28) * smoothStep(1 - burst, 0.85);
          c.save();
          c.translate(impactX, y);
          c.globalAlpha = alpha;

          // Blazing expanding chakra dome
          const domeR = Math.max(1, 8 + 26 * be);
          const dg = c.createRadialGradient(0, 0, 1, 0, 0, domeR);
          dg.addColorStop(0, '#ffffff');
          dg.addColorStop(0.36, '#bae6fd');
          dg.addColorStop(0.72, brightSky);
          dg.addColorStop(1, 'rgba(14, 165, 233, 0)');
          c.fillStyle = dg;
          c.beginPath();
          c.arc(0, 0, domeR, 0, Math.PI * 2);
          c.fill();

          // 6 furiously spinning logarithmic chakra spiral arms flinging outward!
          c.lineCap = 'round';
          for (let arm = 0; arm < 6; arm++) {
            const baseA = (arm / 6) * Math.PI * 2 + burst * 5.2;
            c.strokeStyle = arm % 2 === 0 ? '#ffffff' : '#7dd3fc';
            c.lineWidth = Math.max(0.5, 2.2 * (1 - burst * 0.65));
            c.beginPath();
            for (let s = 0; s <= 10; s++) {
              const f = s / 10;
              const sr = (3 + 24 * be) * f;
              const sa = baseA + f * 1.9;
              const px = Math.cos(sa) * sr;
              const py = Math.sin(sa) * sr;
              if (s === 0) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.stroke();
          }

          // Twin concentric wind shockwave rings
          c.strokeStyle = deepBlue;
          c.lineWidth = Math.max(0.5, 2.1 * (1 - burst));
          c.beginPath();
          c.arc(0, 0, Math.max(1, 9 + 27 * be), 0, Math.PI * 2);
          c.stroke();
          c.strokeStyle = '#e0f2fe';
          c.lineWidth = Math.max(0.4, 1.2 * (1 - burst));
          c.beginPath();
          c.arc(0, 0, Math.max(1, 5 + 19 * be), 0, Math.PI * 2);
          c.stroke();
          c.restore();
          if (burst >= 0.34) return;
        }

        // 2. Twin corkscrew wind-wake helices trailing behind the lunging Rasengan
        if (dash > 0.02) {
          const tailStart = Math.max(startX, rx - Math.min(span, 64));
          c.save();
          c.globalAlpha = 0.85 * (1 - smoothStep(burst, 0.31));
          c.lineCap = 'round';
          for (const [col, ph, w] of [[brightSky, 0, 2.1], ['#e0f2fe', Math.PI, 1.35]] as const) {
            c.strokeStyle = col;
            c.lineWidth = w;
            c.beginPath();
            const steps = 20;
            for (let s = 0; s <= steps; s++) {
              const f = s / steps;
              const px = tailStart + (rx - tailStart) * f;
              const amp = 7.5 * Math.sin(f * Math.PI * 0.85);
              const py = y + Math.sin(f * 14 - t * 42 + ph) * amp;
              if (s === 0) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.stroke();
          }
          c.restore();
        }

        // 3. The Rasengan sphere: luminous sky-blue chakra shell + intersecting 3D orbital swirls
        const orbR = Math.max(1, 3.5 + 7.6 * (1 - Math.pow(1 - form, 2.2)));
        c.save();
        c.translate(rx, y);
        c.globalAlpha = 0.98 * (1 - smoothStep(burst, 0.34));

        // Luminous outer chakra aura
        const aura = c.createRadialGradient(0, 0, orbR * 0.25, 0, 0, orbR * 1.9);
        aura.addColorStop(0, '#ffffff');
        aura.addColorStop(0.42, '#7dd3fc');
        aura.addColorStop(0.74, brightSky);
        aura.addColorStop(1, 'rgba(14, 165, 233, 0)');
        c.fillStyle = aura;
        c.beginPath();
        c.arc(0, 0, orbR * 1.9, 0, Math.PI * 2);
        c.fill();

        // Translucent compressed chakra core sphere
        const sg = c.createRadialGradient(-orbR * 0.25, -orbR * 0.25, 0.5, 0, 0, orbR);
        sg.addColorStop(0, '#ffffff');
        sg.addColorStop(0.55, '#bae6fd');
        sg.addColorStop(0.88, brightSky);
        sg.addColorStop(1, deepBlue);
        c.fillStyle = sg;
        c.beginPath();
        c.arc(0, 0, orbR, 0, Math.PI * 2);
        c.fill();

        // 3 intersecting 3D-tilted spinning chakra orbital bands (signature manga Rasengan look!)
        c.lineCap = 'round';
        const tilts = [0.35, -0.58, 1.28];
        tilts.forEach((tilt, idx) => {
          c.save();
          c.rotate(tilt + t * (idx % 2 === 0 ? 11 : -13));
          c.strokeStyle = idx === 0 ? '#ffffff' : '#e0f2fe';
          c.lineWidth = idx === 0 ? 1.55 : 1.15;
          const a0 = t * 18 + idx * 2.1;
          c.beginPath();
          c.ellipse(0, 0, orbR * 0.94, Math.max(0.8, orbR * 0.42), 0, a0, a0 + Math.PI * 1.35);
          c.stroke();
          c.restore();
        });

        // Outer crisp chakra rim & whipping tangential wind blades
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1.05;
        for (let k = 0; k < 3; k++) {
          const wa = t * 22 + (k * Math.PI * 2) / 3;
          c.beginPath();
          c.arc(0, 0, orbR * 1.24, wa, wa + 0.85);
          c.stroke();
        }
        c.restore();
      },
    });

    // Swirling chakra wind wisps condensing inward during formation, then flinging off impact
    for (let i = 0; i < 10; i++) {
      const a0 = (i / 10) * Math.PI * 2;
      const r0 = rnd(18, 30);
      addP({
        life: 0.36,
        delay: rnd(0, 0.06),
        draw(c, _p, t) {
          const rr = r0 * (1 - Math.pow(t, 1.5));
          const ang = a0 + t * 6.5;
          const px = startX + Math.cos(ang) * rr;
          const py = y + Math.sin(ang) * rr;
          c.globalAlpha = Math.sin(t * Math.PI) * 0.9;
          c.strokeStyle = i % 2 === 0 ? '#e0f2fe' : brightSky;
          c.lineWidth = 1.3;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(px, py);
          c.lineTo(startX + Math.cos(ang - 0.35) * (rr + 4), y + Math.sin(ang - 0.35) * (rr + 4));
          c.stroke();
        },
      });
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd(-0.2, 0.2);
      const sp = rnd(34, 66);
      addP({
        life: rnd(0.34, 0.5),
        delay: 0.6 + (i % 3) * 0.025,
        x: impactX,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        col: i % 2 === 0 ? '#ffffff' : '#38bdf8',
        update(p, dt) {
          // Slight rotational vortex curl as sparks fly off!
          const curVx = p.vx!;
          const curVy = p.vy!;
          p.vx = (curVx - curVy * 1.8 * dt) * Math.pow(0.18, dt);
          p.vy = (curVy + curVx * 1.8 * dt) * Math.pow(0.18, dt);
          p.x! += p.vx * dt;
          p.y! += p.vy * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = (1 - t) * 0.92;
          c.fillStyle = p.col!;
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.4, 1.75 * (1 - t * 0.45)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // Fighter Jet Flyby: sleek comic-arcade twin-tail jet streaking low across the text,
  // firing a golden rotary gatling tracer burst with comic spark hits, then pulling up
  // while popping celebratory decoy flares!
  if (id === 'fighterJet') {
    const span = Math.max(42, Math.min(rowWidth, 250));
    const startX = x - 10;
    const endX = x + span + 18;

    fx.sweep('ice', 0.48, 0.62, [x + span * 0.48, y - 1], [x + span, y + 1], [endX, y - 23]);
    addP({
      life: 1.15,
      trail: [],
      draw(c, p, t) {
        const prog = Math.min(1, t / 0.88);
        const alpha = smoothStep(1 - t, 0.22);
        // Low swoop across the text line, then a crisp celebratory climb at the end
        const jx = startX + (endX - startX) * prog;
        const climb = prog > 0.7 ? Math.pow((prog - 0.7) / 0.3, 2) * 24 : 0;
        const swoop = Math.sin(prog * Math.PI * 1.1) * 3.5;
        const jy = y - 6 - swoop - climb;
        const pitch = prog > 0.7 ? -((prog - 0.7) / 0.3) * 0.58 : Math.cos(prog * Math.PI * 1.1) * -0.08;

        trace(p, jx, jy, 18);

        c.save();
        c.globalAlpha = smoothStep(t, 0.105) * alpha;

        // Crisp twin wingtip white contrails
        const tr = p.trail!;
        if (tr.length > 2) {
          c.lineCap = 'round';
          for (const dy of [-5.2, 5.2]) {
            for (let i = 1; i < tr.length; i++) {
              const f = i / tr.length;
              c.globalAlpha = smoothStep(t, 0.105) * (alpha * f * (light ? 0.42 : 0.55));
              c.strokeStyle = light ? '#64748b' : '#e2e8f0';
              c.lineWidth = 0.6 + f * 1.1;
              c.beginPath();
              c.moveTo(tr[i - 1]![0] - 8, tr[i - 1]![1] + dy);
              c.lineTo(tr[i]![0] - 8, tr[i]![1] + dy);
              c.stroke();
            }
          }
        }

        // Comic-arcade twin-tail jet silhouette
        c.globalAlpha = smoothStep(t, 0.105) * alpha;
        c.translate(jx, jy);
        c.rotate(pitch);

        // Glowing blue-orange afterburner flame cone
        const flameLen = 7 + Math.sin(t * 90) * 2.5;
        const fg = c.createLinearGradient(-11, 0, -11 - flameLen, 0);
        fg.addColorStop(0, '#ffffff');
        fg.addColorStop(0.35, '#fde047');
        fg.addColorStop(0.75, '#f97316');
        fg.addColorStop(1, 'rgba(239, 68, 68, 0)');
        c.fillStyle = fg;
        c.beginPath();
        c.moveTo(-10.5, -2.1);
        c.lineTo(-10.5 - flameLen, 0);
        c.lineTo(-10.5, 2.1);
        c.closePath();
        c.fill();

        // Swept delta wings (crisp comic slate-steel with dark outline)
        const wingGrad = c.createLinearGradient(0, -10, 0, 10);
        wingGrad.addColorStop(0, '#cbd5e1');
        wingGrad.addColorStop(0.5, '#94a3b8');
        wingGrad.addColorStop(1, '#475569');
        c.fillStyle = wingGrad;
        c.strokeStyle = '#1e293b';
        c.lineWidth = 0.95;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(4, -2);
        c.lineTo(-6.5, -10.5);
        c.lineTo(-10, -9.5);
        c.lineTo(-6.5, -2);
        c.lineTo(-6.5, 2);
        c.lineTo(-10, 9.5);
        c.lineTo(-6.5, 10.5);
        c.lineTo(4, 2);
        c.closePath();
        c.fill();
        c.stroke();

        // Red wingtip accent stripes
        c.fillStyle = '#ef4444';
        c.fillRect(-8.8, -9.6, 2.2, 2.2);
        c.fillRect(-8.8, 7.4, 2.2, 2.2);

        // Sleek fuselage nose-to-nozzle
        const bodyGrad = c.createLinearGradient(-11, -3, 13, 3);
        bodyGrad.addColorStop(0, '#64748b');
        bodyGrad.addColorStop(0.55, '#e2e8f0');
        bodyGrad.addColorStop(1, '#475569');
        c.fillStyle = bodyGrad;
        c.beginPath();
        c.moveTo(13.5, 0);
        c.quadraticCurveTo(7, -3.2, -10.5, -2.5);
        c.lineTo(-11.5, 0);
        c.lineTo(-10.5, 2.5);
        c.quadraticCurveTo(7, 3.2, 13.5, 0);
        c.closePath();
        c.fill();
        c.stroke();

        // Glossy cyan bubble canopy
        const cg = c.createLinearGradient(1, -2.4, 7, 1.4);
        cg.addColorStop(0, '#e0f2fe');
        cg.addColorStop(0.5, '#38bdf8');
        cg.addColorStop(1, '#0369a1');
        c.fillStyle = cg;
        c.beginPath();
        c.ellipse(4.4, -0.3, 4.2, 1.55, 0, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.6;
        c.stroke();

        // Rapid rotary gatling muzzle flash while strafing across the text (0.06 -> 0.68)
        if (prog > 0.06 && prog < 0.68 && Math.sin(t * 140) > -0.2) {
          c.fillStyle = '#fef08a';
          drawStar4(c, 15.2, 1.1, 4.4, 1.2);
          c.fill();
          c.fillStyle = '#ffffff';
          drawStar4(c, 15.2, 1.1, 2.4, 0.7);
          c.fill();
        }
        c.restore();
      },
    });

    // Rapid golden gatling tracer rounds zipping ahead of the jet + playful comic impact sparks along the text!
    const rounds = 9;
    for (let i = 0; i < rounds; i++) {
      const f = i / (rounds - 1);
      const hitX = x + 12 + f * Math.max(16, span - 10);
      const delay = 0.05 + f * 0.52;
      addP({
        life: 0.24,
        delay,
        draw(c, _p, t) {
          if (t < 0.55) {
            const ft = t / 0.55;
            const bx = hitX - 24 * (1 - ft);
            const by = y - 5 * (1 - ft) + 1;
            c.globalAlpha = 0.96;
            c.strokeStyle = '#f97316';
            c.lineWidth = 2.2;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(bx - 7, by - 1.4);
            c.lineTo(bx, by);
            c.stroke();
            c.strokeStyle = '#fffbeb';
            c.lineWidth = 1.0;
            c.stroke();
          } else {
            // Crisp comic spark pop + tiny dust puff on the text line
            const pt = (t - 0.55) / 0.45;
            c.globalAlpha = (1 - pt) * 0.95;
            c.fillStyle = '#fde047';
            drawStar4(c, hitX, y + 1, Math.max(0.5, 5.2 * Math.sin(pt * Math.PI)), 1.3);
            c.fill();
            c.fillStyle = light ? 'rgba(148, 163, 184, 0.55)' : 'rgba(226, 232, 240, 0.45)';
            c.beginPath();
            c.arc(hitX + pt * 3, y - pt * 4, Math.max(0.5, 2.2 + pt * 2.4), 0, Math.PI * 2);
            c.fill();
          }
        },
      });
    }

    // 3 festive golden-white decoy flares popping gracefully behind the climbing jet!
    for (let i = 0; i < 3; i++) {
      const fx = x + span * (0.72 + i * 0.1);
      addP({
        life: 0.46,
        delay: 0.64 + i * 0.055,
        x: fx,
        y: y - 10 - i * 4,
        vx: rnd(-14, 6),
        vy: rnd(14, 28),
        trail: [],
        update(p, dt) {
          p.vy! += 42 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
          trace(p, p.x!, p.y!, 9);
        },
        draw(c, p, t) {
          const al = Math.max(0, 1 - t);
          const tr = p.trail!;
          for (let j = 1; j < tr.length; j++) {
            const f = j / tr.length;
            c.globalAlpha = al * f * 0.55;
            c.strokeStyle = light ? '#94a3b8' : '#e2e8f0';
            c.lineWidth = 1.6 * f;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(tr[j - 1]![0], tr[j - 1]![1]);
            c.lineTo(tr[j]![0], tr[j]![1]);
            c.stroke();
          }
          c.globalAlpha = al;
          c.fillStyle = '#fffbeb';
          drawStar4(c, p.x!, p.y!, Math.max(0.4, 3.6 * al), 1.0);
          c.fill();
        },
      });
    }
    return;
  }

  // Apache Helicopter: chunky comic Metal-Slug olive gunship hovering up from the checkbox
  // with spinning rotor blur, nosing across the text & firing two playful striped mini-rockets
  // into crisp comic smoke puffs!
  if (id === 'apacheChopper') {
    const span = Math.max(40, Math.min(rowWidth, 230));
    const endX = x + span * 0.75;

    fx.ripple('mint', 0.08, 0.42, x, y + 6, 27, 4.5);
    fx.ripple('mint', 0.17, 0.52, x + 5, y + 6, 32, 5.5);
    addP({
      life: 1.28,
      draw(c, _p, t) {
        const lift = t < 0.2 ? 1 - Math.pow(1 - t / 0.2, 2.2) : 1;
        const fly = t < 0.2 ? 0 : Math.min(1, (t - 0.2) / 0.64);
        const flyEase = fly < 0.5 ? 2 * fly * fly : 1 - Math.pow(-2 * fly + 2, 2) / 2;
        const exit = t > 0.84 ? (t - 0.84) / 0.16 : 0;
        const alpha = 1 - exit;

        const hx = x + (endX - x) * flyEase + exit * 26;
        const bob = Math.sin(t * 22) * 1.4;
        const hy = y - 13 * lift + bob - exit * 12;
        const noseTilt = fly > 0 && fly < 0.95 ? 0.14 : 0.03;

        c.save();
        c.globalAlpha = smoothStep(t, 0.12) * alpha;
        c.translate(hx, hy);
        c.rotate(noseTilt);

        // Subtle rotor downwash ring underneath while lifting off
        if (t < 0.35) {
          const wt = t / 0.35;
          c.save();
          c.globalAlpha = alpha * (1 - wt) * 0.45;
          c.strokeStyle = light ? '#64748b' : '#cbd5e1';
          c.lineWidth = 1.0;
          c.beginPath();
          c.ellipse(0, 12, Math.max(1, 6 + 14 * wt), Math.max(0.5, 2 + 3 * wt), 0, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        }

        // Tail boom & angled tail fin with spinning mini tail-rotor
        c.fillStyle = '#3f6212';
        c.strokeStyle = '#1a2e05';
        c.lineWidth = 0.95;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(-4, -1.5);
        c.lineTo(-17.5, -2.4);
        c.lineTo(-19.5, -7.2);
        c.lineTo(-16.2, -7.2);
        c.lineTo(-14.6, -0.4);
        c.lineTo(-4, 1.8);
        c.closePath();
        c.fill();
        c.stroke();

        // Spinning tail rotor cross
        c.save();
        c.translate(-17.8, -5.0);
        c.rotate(t * 48);
        c.strokeStyle = '#cbd5e1';
        c.lineWidth = 1.1;
        c.beginPath();
        c.moveTo(-3.2, 0);
        c.lineTo(3.2, 0);
        c.moveTo(0, -3.2);
        c.lineTo(0, 3.2);
        c.stroke();
        c.restore();

        // Landing skids
        c.strokeStyle = '#27272a';
        c.lineWidth = 1.1;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-5, 4.5);
        c.lineTo(-6, 7.6);
        c.moveTo(4, 4.5);
        c.lineTo(5, 7.6);
        c.moveTo(-8.5, 7.6);
        c.lineTo(8.5, 7.6);
        c.stroke();

        // Chunky olive-green Apache fuselage hull
        const hull = c.createLinearGradient(0, -5, 0, 6);
        hull.addColorStop(0, '#65a30d');
        hull.addColorStop(0.55, '#4d7c0f');
        hull.addColorStop(1, '#365314');
        c.fillStyle = hull;
        c.strokeStyle = '#1a2e05';
        c.lineWidth = 1.0;
        c.beginPath();
        c.moveTo(-7.5, -3.4);
        c.lineTo(4.5, -4.2);
        c.lineTo(12.2, 0.8);
        c.lineTo(10.5, 4.2);
        c.lineTo(-6.5, 4.2);
        c.closePath();
        c.fill();
        c.stroke();

        // Angular tinted tandem Apache cockpit canopy
        c.fillStyle = '#38bdf8';
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(1.2, -3.6);
        c.lineTo(8.6, -0.4);
        c.lineTo(7.4, 1.4);
        c.lineTo(0.8, 1.0);
        c.closePath();
        c.fill();
        c.stroke();

        // Side stub wing & rocket pod
        c.fillStyle = '#334155';
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.7;
        c.beginPath();
        c.roundRect(-2.5, 1.4, 6.2, 3.0, 0.9);
        c.fill();
        c.stroke();

        // Rotor mast + fast-spinning main rotor blur disk
        c.fillStyle = '#27272a';
        c.fillRect(-1.2, -7.8, 2.4, 3.8);
        const bladeSpin = Math.abs(Math.cos(t * 62));
        c.strokeStyle = light ? 'rgba(30, 41, 59, 0.45)' : 'rgba(226, 232, 240, 0.52)';
        c.lineWidth = 1.4;
        c.beginPath();
        c.ellipse(0, -8.2, 16.5, 1.5, 0, 0, Math.PI * 2);
        c.stroke();
        c.strokeStyle = light ? '#1e293b' : '#f8fafc';
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(-16.5 * bladeSpin, -8.2);
        c.lineTo(16.5 * bladeSpin, -8.2);
        c.stroke();

        c.restore();
      },
    });

    // Two playful striped mini-rockets launched from the pod into comic star-smoke bursts along the text!
    for (let r = 0; r < 2; r++) {
      const fireDelay = 0.3 + r * 0.24;
      const sx = x + span * (0.2 + r * 0.26);
      const sy = y - 10;
      const tx = x + span * (0.56 + r * 0.38);
      const ty = y + 1;
      addP({
        life: 0.34,
        delay: fireDelay,
        trail: [],
        update(p, _dt, t) {
          const e = Math.pow(t, 1.25);
          p.x = sx + (tx - sx) * e;
          p.y = sy + (ty - sy) * e;
          trace(p, p.x, p.y, 8);
        },
        draw(c, p) {
          const tr = p.trail!;
          for (let i = 1; i < tr.length; i++) {
            const f = i / tr.length;
            c.globalAlpha = f * 0.65;
            c.strokeStyle = light ? '#94a3b8' : '#e2e8f0';
            c.lineWidth = 1.8 * f;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(tr[i - 1]![0], tr[i - 1]![1]);
            c.lineTo(tr[i]![0], tr[i]![1]);
            c.stroke();
          }
          const ang = Math.atan2(ty - sy, tx - sx);
          c.save();
          c.globalAlpha = 1;
          c.translate(p.x!, p.y!);
          c.rotate(ang);
          // Cute white-and-red cartoon rocket
          c.fillStyle = '#f8fafc';
          c.strokeStyle = '#1e293b';
          c.lineWidth = 0.7;
          c.beginPath();
          c.roundRect(-4.5, -1.6, 7.5, 3.2, 1.2);
          c.fill();
          c.stroke();
          c.fillStyle = '#ef4444';
          c.beginPath();
          c.moveTo(3, -1.6);
          c.lineTo(5.6, 0);
          c.lineTo(3, 1.6);
          c.closePath();
          c.fill();
          c.restore();
        },
        onEnd() {
          if (r === 1) shakeElement(opts.rowEl);
          // Playful comic puff explosion with star flash!
          addP({
            life: 0.42,
            draw(c, _p2, t2) {
              const al = Math.max(0, 1 - t2);
              const pop = 1 - Math.pow(1 - Math.min(1, t2 / 0.35), 2);
              c.save();
              c.translate(tx, ty);
              c.globalAlpha = al;
              // Fluffy comic cloud puffs
              const puffs: [number, number, number][] = [
                [-5 * pop, -3 * pop, 4.4],
                [5 * pop, -2 * pop, 4.0],
                [0, -5 * pop, 4.8],
                [0, 1, 3.8],
              ];
              c.fillStyle = light ? '#f1f5f9' : '#e2e8f0';
              c.strokeStyle = light ? '#64748b' : '#475569';
              c.lineWidth = 0.75;
              for (const [px, py, pr] of puffs) {
                c.beginPath();
                c.arc(px, py, Math.max(0.5, pr * (0.6 + 0.55 * pop)), 0, Math.PI * 2);
                c.fill();
                c.stroke();
              }
              // Bright comic yellow-orange star flash in the center
              if (t2 < 0.65) {
                const st = 1 - t2 / 0.65;
                c.fillStyle = '#f97316';
                drawStar4(c, 0, -2, Math.max(0.5, 9 * st), 2.8 * st);
                c.fill();
                c.fillStyle = '#fef08a';
                drawStar4(c, 0, -2, Math.max(0.4, 5.5 * st), 1.6 * st);
                c.fill();
              }
              c.restore();
            },
          });
        },
      });
    }
    return;
  }

  // Quadcopter Drone: high-tech comic recon drone lifting out of the checkbox with 4
  // spinning rotors, sweeping a cyan holographic scanner cone across the text, locking
  // crisp green target brackets directly around the label text itself, and zipping upward!
  if (id === 'tacticalDrone') {
    const textStart = x + 11.5;
    // Strip the ~20% trailing clearance back out so the target brackets hug the actual text cleanly!
    const textLen = Math.max(20, Math.min((rowWidth - 11.5) / 1.2, 220));
    const textMid = textStart + textLen * 0.5;
    const scanEnd = textStart + textLen * 0.92;

    addP({
      life: 1.24,
      draw(c, _p, t) {
        const lift = t < 0.18 ? 1 - Math.pow(1 - t / 0.18, 2.2) : 1;
        const scan = t < 0.18 ? 0 : Math.min(1, (t - 0.18) / 0.54);
        const scanEase = scan < 0.5 ? 2 * scan * scan : 1 - Math.pow(-2 * scan + 2, 2) / 2;
        const zipOut = t > 0.78 ? Math.pow((t - 0.78) / 0.22, 1.8) : 0;
        const alpha = smoothStep(1 - t, 0.18);

        const dx = x + (scanEnd - x) * scanEase + zipOut * 20;
        const dy = y - 16 * lift + Math.sin(t * 24) * 1.1 - zipOut * 24;
        const tilt = scan > 0 && scan < 0.95 ? 0.12 : zipOut > 0 ? -0.22 : 0;

        c.save();
        c.globalAlpha = smoothStep(t, 0.1) * alpha;

        // 1. Sweeping cyan holographic scanner cone projected onto the text line
        if (t > 0.18 && t < 0.74) {
          const beamAlpha = Math.sin(Math.min(1, (t - 0.18) / 0.56) * Math.PI);
          const beamHalf = 11 + Math.sin(t * 30) * 1.5;
          const cg = c.createLinearGradient(dx, dy + 3, dx, y + 5);
          cg.addColorStop(0, `rgba(56, 189, 248, ${0.58 * beamAlpha})`);
          cg.addColorStop(1, 'rgba(56, 189, 248, 0.04)');
          c.fillStyle = cg;
          c.beginPath();
          c.moveTo(dx - 2, dy + 3);
          c.lineTo(dx + beamHalf, y + 4);
          c.lineTo(dx - beamHalf, y + 4);
          c.lineTo(dx + 2, dy + 3);
          c.closePath();
          c.fill();

          // Crisp laser scanline sliding across the text
          c.strokeStyle = `rgba(34, 211, 238, ${0.9 * beamAlpha})`;
          c.lineWidth = 1.4;
          c.beginPath();
          c.moveTo(dx - beamHalf * 0.85, y + 2);
          c.lineTo(dx + beamHalf * 0.85, y + 2);
          c.stroke();
        }

        // 2. Crisp green target-lock brackets snapping tightly around the label text itself!
        if (t > 0.56 && t < 0.96) {
          const lt = (t - 0.56) / 0.4;
          const lockPop = lt < 0.22 ? 1.18 - 0.18 * (lt / 0.22) : 1;
          const lockAlpha = smoothStep(lt, 0.23) * (1 - smoothStep(lt - 0.72, 0.28));
          const hw = (textLen * 0.5 + 1.8) * lockPop;
          const hh = 5.6 * lockPop;
          const legX = Math.min(4.6, hw * 0.32);
          const legY = 2.8;
          c.save();
          c.globalAlpha = lockAlpha;

          // Subtle HUD target-acquired green tint pulse over the locked text
          if (lt < 0.5) {
            c.globalAlpha = lockAlpha * (1 - smoothStep(lt - 0.26, 0.24));
            c.fillStyle = light ? 'rgba(22, 163, 74, 0.1)' : 'rgba(74, 222, 128, 0.12)';
            c.beginPath();
            c.roundRect(textMid - hw, y - hh, hw * 2, hh * 2, 2);
            c.fill();
          }

          c.globalAlpha = lockAlpha;
          c.strokeStyle = light ? '#16a34a' : '#4ade80';
          c.lineWidth = 1.45;
          c.lineCap = 'round';
          c.lineJoin = 'round';
          // 4 crisp HUD corner brackets hugging the label text
          for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
            c.beginPath();
            c.moveTo(textMid + sx * hw, y + sy * (hh - legY));
            c.lineTo(textMid + sx * hw, y + sy * hh);
            c.lineTo(textMid + sx * (hw - legX), y + sy * hh);
            c.stroke();
          }
          c.restore();
        }

        // 3. Crisp comic quadcopter body with 4 spinning mini-rotors & blinking LED
        c.translate(dx, dy);
        c.rotate(tilt);

        // Carbon arms
        c.strokeStyle = '#334155';
        c.lineWidth = 1.8;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-10.5, -1.2);
        c.lineTo(10.5, -1.2);
        c.moveTo(-7.2, 0.4);
        c.lineTo(7.2, 0.4);
        c.stroke();

        // 4 spinning mini-rotor blurs (2 outer, 2 inner for 3D quad perspective)
        const spin = Math.abs(Math.sin(t * 78));
        for (const [rx, ry, rw] of [[-10.5, -3.2, 5.2], [10.5, -3.2, 5.2], [-6.8, -1.8, 3.8], [6.8, -1.8, 3.8]] as const) {
          c.strokeStyle = light ? 'rgba(51, 65, 85, 0.55)' : 'rgba(226, 232, 240, 0.65)';
          c.lineWidth = 1.25;
          c.beginPath();
          c.moveTo(rx - rw * (0.45 + 0.55 * spin), ry);
          c.lineTo(rx + rw * (0.45 + 0.55 * spin), ry);
          c.stroke();
          c.fillStyle = '#0f172a';
          c.fillRect(rx - 0.7, ry, 1.4, 2.0);
        }

        // Sleek white-and-slate quadcopter chassis + gimbal camera eye
        c.fillStyle = '#f8fafc';
        c.strokeStyle = '#1e293b';
        c.lineWidth = 0.95;
        c.beginPath();
        c.roundRect(-5.4, -2.8, 10.8, 4.6, 2.0);
        c.fill();
        c.stroke();

        // Gimbal camera lens underneath
        c.fillStyle = '#0f172a';
        c.beginPath();
        c.arc(1.2, 2.4, 2.0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#38bdf8';
        c.beginPath();
        c.arc(1.6, 2.4, 0.9, 0, Math.PI * 2);
        c.fill();

        // Blinking green status LED
        c.fillStyle = Math.sin(t * 36) > 0 ? '#22c55e' : '#ef4444';
        c.beginPath();
        c.arc(-2.6, -0.5, 0.95, 0, Math.PI * 2);
        c.fill();

        c.restore();
      },
    });
    return;
  }

  // Toy Soldiers: 3 high-fidelity sculpted plastic green army men (molded helmets, boots,
  // backpacks, gear & beveled toy bases) emerging from the checkbox across the text:
  // a crawling binocular scout, a radio-calling spotter, and the squad leader planting a
  // tall crimson-and-gold victory flag with a snappy salute!
  if (id === 'toySoldiers') {
    const textLen = Math.max(36, Math.min((rowWidth - 8) / 1.12, 200));
    const groundY = y + 5.6;
    const outline = '#052e16';
    const baseCol = '#14532d';
    const bodyMid = light ? '#16a34a' : '#22c55e';
    const bodyDark = '#15803d';
    const sheen = '#86efac';

    const drawToyBase = (c: CanvasRenderingContext2D, sx: number, sy: number, w: number) => {
      c.fillStyle = baseCol;
      c.strokeStyle = outline;
      c.lineWidth = 0.7;
      c.beginPath();
      c.ellipse(sx, sy, w, 1.55, 0, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      // Glossy molded edge glint
      c.strokeStyle = 'rgba(134, 239, 172, 0.45)';
      c.lineWidth = 0.5;
      c.beginPath();
      c.ellipse(sx, sy - 0.3, w * 0.78, 0.75, 0, Math.PI, Math.PI * 2);
      c.stroke();
    };

    const drawSculptedHelmet = (c: CanvasRenderingContext2D, hx: number, hy: number) => {
      // Sculpted head + jawline
      c.fillStyle = bodyMid;
      c.strokeStyle = outline;
      c.lineWidth = 0.75;
      c.beginPath();
      c.arc(hx, hy, 2.25, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      // Molded M1 steel helmet dome with angled rear flare & front brim
      const hg = c.createLinearGradient(hx - 3, hy - 3.5, hx + 3, hy);
      hg.addColorStop(0, '#4ade80');
      hg.addColorStop(0.45, bodyMid);
      hg.addColorStop(1, bodyDark);
      c.fillStyle = hg;
      c.beginPath();
      c.moveTo(hx - 3.2, hy - 0.2);
      c.quadraticCurveTo(hx - 3.1, hy - 3.7, hx, hy - 3.8);
      c.quadraticCurveTo(hx + 3.0, hy - 3.6, hx + 3.4, hy - 0.5);
      c.quadraticCurveTo(hx, hy - 1.1, hx - 3.2, hy - 0.2);
      c.closePath();
      c.fill();
      c.stroke();
      // Specular glossy plastic reflection on helmet crown
      c.strokeStyle = sheen;
      c.lineWidth = 0.65;
      c.lineCap = 'round';
      c.beginPath();
      c.arc(hx - 0.4, hy - 1.5, 1.5, Math.PI * 1.15, Math.PI * 1.65);
      c.stroke();
    };

    addP({
      life: 1.48,
      draw(c, _p, t) {
        const alpha = smoothStep(1 - t, 0.16);
        c.save();
        c.globalAlpha = smoothStep(t, 0.085) * alpha;
        c.lineCap = 'round';
        c.lineJoin = 'round';

        // --- 1. Prone Binocular Scout emerging first to 22% of the text ---
        const s1Prog = Math.min(1, t / 0.36);
        const s1Ease = 1 - Math.pow(1 - s1Prog, 2.2);
        const s1X = x + 12 + textLen * 0.18 * s1Ease;
        const s1Hop = s1Prog < 0.28 ? Math.sin((s1Prog / 0.28) * Math.PI) * 4.5 : 0;
        const s1Y = groundY - s1Hop;
        c.save();
        drawToyBase(c, s1X, groundY, 7.6);
        // Sculpted lying boots & legs
        c.fillStyle = bodyDark;
        c.strokeStyle = outline;
        c.lineWidth = 0.75;
        c.beginPath();
        c.roundRect(s1X - 6.8, s1Y - 2.6, 5.2, 2.1, 0.9);
        c.fill();
        c.stroke();
        // Raised boot heel
        c.beginPath();
        c.roundRect(s1X - 7.4, s1Y - 4.0, 2.0, 2.8, 0.7);
        c.fill();
        c.stroke();
        // Prone jacket torso + molded backpack
        c.fillStyle = bodyMid;
        c.beginPath();
        c.roundRect(s1X - 2.4, s1Y - 4.2, 5.8, 3.1, 1.1);
        c.fill();
        c.stroke();
        c.fillStyle = bodyDark;
        c.beginPath();
        c.roundRect(s1X - 2.2, s1Y - 5.4, 3.2, 1.8, 0.6);
        c.fill();
        c.stroke();
        // Propped arms holding tiny twin-barrel binoculars!
        c.fillStyle = bodyMid;
        c.beginPath();
        c.moveTo(s1X + 2.2, s1Y - 3.6);
        c.lineTo(s1X + 5.8, s1Y - 1.2);
        c.lineTo(s1X + 6.4, s1Y - 4.6);
        c.lineTo(s1X + 4.4, s1Y - 5.0);
        c.closePath();
        c.fill();
        c.stroke();
        drawSculptedHelmet(c, s1X + 3.4, s1Y - 5.2);
        // Tiny binoculars & subtle lens glint once settled
        c.fillStyle = baseCol;
        c.fillRect(s1X + 5.0, s1Y - 6.0, 2.4, 1.6);
        c.strokeRect(s1X + 5.0, s1Y - 6.0, 2.4, 1.6);
        if (s1Prog > 0.95 && t < 0.8) {
          const gl = Math.sin(((t - 0.36) / 0.44) * Math.PI);
          c.fillStyle = '#fef08a';
          drawStar4(c, s1X + 7.6, s1Y - 5.2, Math.max(0.3, 2.8 * gl), 0.7);
          c.fill();
        }
        c.restore();

        // --- 2. Radio Spotter dashing out to 58% of the text with waving antenna & radio arcs ---
        if (t > 0.1 && textLen > 48) {
          const s2Prog = Math.min(1, (t - 0.1) / 0.4);
          const s2Ease = 1 - Math.pow(1 - s2Prog, 2.2);
          const s2X = x + 10 + textLen * 0.56 * s2Ease;
          const stride = Math.sin(s2Prog * Math.PI * 6);
          const hop = s2Prog < 1 ? Math.abs(stride) * 2.4 : 0;
          const sy = groundY - hop;
          c.save();
          c.globalAlpha = alpha * smoothStep(s2Prog, 0.18);
          drawToyBase(c, s2X, groundY, 5.2);

          // Sculpted marching trousers & boots
          c.fillStyle = bodyDark;
          c.strokeStyle = outline;
          c.lineWidth = 0.75;
          for (const [lx, rot] of [[-1.6 + stride * 1.8, -0.22 + stride * 0.25], [1.6 - stride * 1.8, 0.22 - stride * 0.25]] as const) {
            c.save();
            c.translate(s2X + lx, sy - 5.2);
            c.rotate(rot);
            c.beginPath();
            c.roundRect(-1.25, 0, 2.5, 4.8, 0.8);
            c.fill();
            c.stroke();
            c.restore();
          }

          // Molded radio backpack + whip antenna
          c.fillStyle = bodyDark;
          c.beginPath();
          c.roundRect(s2X - 4.4, sy - 10.6, 2.8, 4.4, 0.7);
          c.fill();
          c.stroke();
          c.strokeStyle = outline;
          c.lineWidth = 0.75;
          c.beginPath();
          c.moveTo(s2X - 3.4, sy - 10.6);
          c.quadraticCurveTo(s2X - 4.6, sy - 14.5, s2X - 3.6 + Math.sin(t * 28) * 1.2, sy - 17.5);
          c.stroke();

          // Chunky belted tunic torso
          c.fillStyle = bodyMid;
          c.beginPath();
          c.roundRect(s2X - 2.5, sy - 10.8, 5.0, 5.8, 1.3);
          c.fill();
          c.stroke();
          // Molded belt line
          c.fillStyle = baseCol;
          c.fillRect(s2X - 2.4, sy - 6.6, 4.8, 1.1);

          // Extended pointing/rallying arm
          c.fillStyle = bodyMid;
          c.beginPath();
          c.roundRect(s2X + 1.6, sy - 10.2, 4.4, 2.0, 0.8);
          c.fill();
          c.stroke();

          drawSculptedHelmet(c, s2X + 0.4, sy - 12.6);

          // Tiny comic radio-wave ping arcs off the whip antenna once arrived!
          if (s2Prog > 0.92 && t < 0.85) {
            const wt = ((t - 0.48) * 3.5) % 1;
            c.strokeStyle = light ? '#0284c7' : '#7dd3fc';
            c.lineWidth = 0.85;
            c.globalAlpha = alpha * (1 - wt) * 0.85;
            c.beginPath();
            c.arc(s2X - 3.4, sy - 17.2, Math.max(0.6, 2 + wt * 5.5), -Math.PI * 0.85, -Math.PI * 0.15);
            c.stroke();
          }
          c.restore();
        }

        // --- 3. Squad Leader charging to the end of the text & planting a crimson-gold victory flag! ---
        if (t > 0.16) {
          const s3Prog = Math.min(1, (t - 0.16) / 0.44);
          const s3Ease = 1 - Math.pow(1 - s3Prog, 2.3);
          const s3X = x + 10 + Math.max(24, textLen - 2) * s3Ease;
          const stride = Math.sin(s3Prog * Math.PI * 7);
          const hop = s3Prog < 1 ? Math.abs(stride) * 2.5 : 0;
          const sy = groundY - hop;
          const planted = s3Prog >= 0.96;
          const plantPop = planted ? Math.min(1, (t - 0.58) / 0.14) : 0;

          c.save();
          c.globalAlpha = alpha * smoothStep(s3Prog, 0.2);
          drawToyBase(c, s3X, groundY, 5.4);

          // Sculpted legs in heroic planted stance
          c.fillStyle = bodyDark;
          c.strokeStyle = outline;
          c.lineWidth = 0.75;
          for (const [lx, rot] of [[-1.7 + stride * 1.9, -0.24 + stride * 0.25], [1.7 - stride * 1.9, 0.24 - stride * 0.25]] as const) {
            c.save();
            c.translate(s3X + lx, sy - 5.4);
            c.rotate(rot);
            c.beginPath();
            c.roundRect(-1.3, 0, 2.6, 5.0, 0.8);
            c.fill();
            c.stroke();
            c.restore();
          }

          // Molded backpack & tunic
          c.fillStyle = bodyDark;
          c.beginPath();
          c.roundRect(s3X - 4.2, sy - 10.8, 2.4, 4.2, 0.7);
          c.fill();
          c.stroke();
          c.fillStyle = bodyMid;
          c.beginPath();
          c.roundRect(s3X - 2.6, sy - 11.0, 5.2, 5.8, 1.3);
          c.fill();
          c.stroke();
          c.fillStyle = baseCol;
          c.fillRect(s3X - 2.5, sy - 6.8, 5.0, 1.1);

          // Arm gripping flagpole (or snapping salute once planted)
          c.fillStyle = bodyMid;
          c.beginPath();
          c.roundRect(s3X + 1.4, sy - 10.6, 3.8, 1.9, 0.8);
          c.fill();
          c.stroke();

          drawSculptedHelmet(c, s3X + 0.3, sy - 12.9);

          // Tall gleaming flagpole + fluttering crimson & gold victory pennant!
          const poleX = s3X + 4.8;
          const poleTopY = groundY - 21.5 + (1 - plantPop) * 4.5;
          c.strokeStyle = light ? '#475569' : '#e2e8f0';
          c.lineWidth = 1.3;
          c.beginPath();
          c.moveTo(poleX, groundY - 0.5);
          c.lineTo(poleX, poleTopY);
          c.stroke();
          // Golden finial ball atop the pole
          c.fillStyle = '#facc15';
          c.beginPath();
          c.arc(poleX, poleTopY, 1.3, 0, Math.PI * 2);
          c.fill();

          const wave = Math.sin(t * 24) * 1.4;
          const fg = c.createLinearGradient(poleX, poleTopY, poleX + 11, poleTopY + 6);
          fg.addColorStop(0, '#ef4444');
          fg.addColorStop(1, '#f59e0b');
          c.fillStyle = fg;
          c.strokeStyle = '#7f1d1d';
          c.lineWidth = 0.75;
          c.beginPath();
          c.moveTo(poleX + 0.4, poleTopY + 0.6);
          c.quadraticCurveTo(poleX + 5.8, poleTopY - 0.8 + wave, poleX + 11.4, poleTopY + 2.4 - wave * 0.6);
          c.lineTo(poleX + 0.4, poleTopY + 6.6);
          c.closePath();
          c.fill();
          c.stroke();
          // Tiny golden star on the pennant
          c.fillStyle = '#fef08a';
          drawStar4(c, poleX + 4.0, poleTopY + 3.2, 1.9, 0.65);
          c.fill();

          // Victory sparkle burst right as the flag plants!
          if (planted && t < 0.9) {
            const st = Math.sin(Math.min(1, (t - 0.58) / 0.32) * Math.PI);
            c.fillStyle = '#fef08a';
            drawStar4(c, poleX + 5, poleTopY - 2.5, Math.max(0.4, 4.8 * st), 1.2);
            c.fill();
          }
          c.restore();
        }

        c.restore();
      },
    });
    return;
  }

  // Mini Tank: chunky Advance-Wars / Metal-Slug cartoon tank rolling out of the checkbox
  // on animated treads, elevating its cannon with a comic recoil kick, and firing a striped
  // cannonball into a bright comic star-puff at the end of the text!
  if (id === 'miniTank') {
    const span = Math.max(42, Math.min(rowWidth, 230));
    const groundY = y + 5.5;
    const stopX = x + Math.min(34, span * 0.34);
    const impactX = x + Math.max(32, span - 4);

    addP({
      life: 1.32,
      draw(c, _p, t) {
        const roll = Math.min(1, t / 0.34);
        const rollEase = 1 - Math.pow(1 - roll, 2.2);
        const alpha = smoothStep(1 - t, 0.18);
        // Comedic recoil kick right at t = 0.44 when firing!
        const recoil =
          t >= 0.44 && t <= 0.62 ? Math.sin(((t - 0.44) / 0.18) * Math.PI) * 3.8 : 0;
        const tx = x + (stopX - x) * rollEase - recoil;
        const rumble = roll < 1 ? Math.sin(t * 70) * 0.5 : 0;
        const ty = groundY + rumble;

        c.save();
        c.globalAlpha = smoothStep(t, 0.1) * alpha;
        c.translate(tx, ty);

        // Armored tread pod with animated rolling road wheels
        c.fillStyle = '#27272a';
        c.strokeStyle = '#09090b';
        c.lineWidth = 1.0;
        c.beginPath();
        c.roundRect(-10.5, -5.2, 21, 5.2, 2.6);
        c.fill();
        c.stroke();

        // 4 rolling wheels inside treads
        for (let w = 0; w < 4; w++) {
          const wx = -7.2 + w * 4.8;
          c.fillStyle = '#65a30d';
          c.beginPath();
          c.arc(wx, -2.6, 1.65, 0, Math.PI * 2);
          c.fill();
          const spokeA = t * 24 * (roll < 1 ? 1 : 0);
          c.strokeStyle = '#1a2e05';
          c.lineWidth = 0.6;
          c.beginPath();
          c.moveTo(wx - Math.cos(spokeA) * 1.2, -2.6 - Math.sin(spokeA) * 1.2);
          c.lineTo(wx + Math.cos(spokeA) * 1.2, -2.6 + Math.sin(spokeA) * 1.2);
          c.stroke();
        }

        // Chunky olive hull
        const hullGrad = c.createLinearGradient(0, -10, 0, -4);
        hullGrad.addColorStop(0, '#84cc16');
        hullGrad.addColorStop(1, '#4d7c0f');
        c.fillStyle = hullGrad;
        c.strokeStyle = '#1a2e05';
        c.lineWidth = 1.0;
        c.beginPath();
        c.roundRect(-9.2, -9.6, 18.4, 5.0, [2.2, 2.8, 0.8, 0.8]);
        c.fill();
        c.stroke();

        // Crisp white comic star emblem on the hull side
        c.fillStyle = '#fef9c3';
        drawStar4(c, -2.2, -7.1, 2.2, 0.8);
        c.fill();

        // Rounded turret + elevating cannon barrel
        const elev = t > 0.32 ? -0.18 * Math.min(1, (t - 0.32) / 0.12) : 0;
        c.save();
        c.translate(0.5, -11.4);
        c.rotate(elev);
        c.fillStyle = '#3f6212';
        c.strokeStyle = '#1a2e05';
        c.lineWidth = 0.95;
        c.beginPath();
        c.roundRect(2 - recoil * 0.6, -1.6, 11.5, 3.0, 0.8);
        c.fill();
        c.stroke();
        // Chunky muzzle brake
        c.fillStyle = '#27272a';
        c.fillRect(12.2 - recoil * 0.6, -2.1, 2.4, 4.0);

        // Bright comic muzzle blast flash at t = 0.44..0.58!
        if (t >= 0.44 && t <= 0.58) {
          const ft = 1 - (t - 0.44) / 0.14;
          c.fillStyle = '#f97316';
          drawStar4(c, 16, 0, Math.max(0.5, 7.5 * ft), 2.2 * ft);
          c.fill();
          c.fillStyle = '#fffbeb';
          drawStar4(c, 16, 0, Math.max(0.4, 4.2 * ft), 1.2 * ft);
          c.fill();
        }
        c.restore();

        // Turret dome
        c.fillStyle = '#65a30d';
        c.strokeStyle = '#1a2e05';
        c.lineWidth = 1.0;
        c.beginPath();
        c.roundRect(-5.6, -14.4, 11.2, 5.4, [3.2, 3.2, 1, 1]);
        c.fill();
        c.stroke();

        c.restore();
      },
    });

    // Striped cartoon cannon shell arcing from muzzle to end of text, then popping into a comic star burst!
    addP({
      life: 0.32,
      delay: 0.44,
      trail: [],
      update(p, _dt, t) {
        const sx = stopX + 15;
        const sy = groundY - 12.5;
        p.x = sx + (impactX - sx) * t;
        p.y = sy + (y - sy) * t - Math.sin(t * Math.PI) * 10;
        trace(p, p.x, p.y, 9);
      },
      draw(c, p) {
        const tr = p.trail!;
        for (let i = 1; i < tr.length; i++) {
          const f = i / tr.length;
          c.globalAlpha = f * 0.6;
          c.strokeStyle = light ? '#64748b' : '#cbd5e1';
          c.lineWidth = 2.0 * f;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(tr[i - 1]![0], tr[i - 1]![1]);
          c.lineTo(tr[i]![0], tr[i]![1]);
          c.stroke();
        }
        c.globalAlpha = 1;
        c.fillStyle = '#1e293b';
        c.beginPath();
        c.arc(p.x!, p.y!, 2.8, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#facc15';
        c.beginPath();
        c.arc(p.x! - 0.8, p.y! - 0.8, 0.95, 0, Math.PI * 2);
        c.fill();
      },
      onEnd() {
        shakeElement(opts.rowEl);
        addP({
          life: 0.44,
          draw(c, _p2, t2) {
            const al = smoothStep(t2, 0.19) * (1 - t2);
            const pop = 1 - Math.pow(1 - Math.min(1, t2 / 0.3), 2);
            c.save();
            c.translate(impactX, y);
            c.globalAlpha = al;
            // Expanding crisp white smoke ring
            c.strokeStyle = light ? '#64748b' : '#e2e8f0';
            c.lineWidth = Math.max(0.6, 2.2 * al);
            c.beginPath();
            c.arc(0, 0, Math.max(1, 5 + 16 * pop), 0, Math.PI * 2);
            c.stroke();
            // Fiery comic boom star
            c.fillStyle = '#f97316';
            drawStar4(c, 0, 0, Math.max(0.5, 11 * al), 3.4 * al);
            c.fill();
            c.fillStyle = '#fef08a';
            drawStar4(c, 0, 0, Math.max(0.4, 6.5 * al), 1.8 * al);
            c.fill();
            c.restore();
          },
        });
      },
    });
    return;
  }

  // Submarine Periscope: ocean wave crest over the checkbox, gleaming brass periscope rising
  // up to scan the text with a lens glint, firing a bubbly striped cartoon torpedo across the
  // text into a splashing water geyser!
  if (id === 'subPeriscope') {
    const span = Math.max(38, Math.min(rowWidth, 230));
    const waterY = y - 4.8;
    const splashX = x + Math.max(28, span - 4);

    fx.ripple('ice', 0.02, 0.54, x, waterY, 23, 4.1);
    fx.ripple('ice', 0.84, 0.42, splashX, waterY, 18, 3.4);
    addP({
      life: 1.3,
      draw(c, _p, t) {
        const rise =
          t < 0.22
            ? 1 - Math.pow(1 - t / 0.22, 2.2)
            : t < 0.78
              ? 1
              : Math.max(0, 1 - (t - 0.78) / 0.22);
        const alpha = smoothStep(1 - t, 0.12);
        const tubeH = 15.5 * rise;

        c.save();
        c.globalAlpha = alpha;

        // Clip periscope cleanly above the checkbox water line so it dives straight inside!
        c.save();
        c.beginPath();
        c.rect(x - 20, waterY - 28, 40, 28);
        c.clip();

        if (tubeH > 0.5) {
          const topY = waterY - tubeH;
          // Periscope rotates slightly as it scans left-to-right then locks onto the text
          const lookFlip = t > 0.24 && t < 0.42 ? Math.cos(((t - 0.24) / 0.18) * Math.PI) : 1;

          // Brass & steel vertical periscope stalk
          const tg = c.createLinearGradient(x - 2.5, topY, x + 2.5, topY);
          tg.addColorStop(0, '#475569');
          tg.addColorStop(0.5, '#cbd5e1');
          tg.addColorStop(1, '#334155');
          c.fillStyle = tg;
          c.strokeStyle = '#1e293b';
          c.lineWidth = 0.9;
          c.fillRect(x - 2.2, topY + 2, 4.4, tubeH + 2);
          c.strokeRect(x - 2.2, topY + 2, 4.4, tubeH + 2);

          // Angled brass periscope lens hood
          c.save();
          c.translate(x, topY + 2);
          c.scale(Math.sign(lookFlip) || 1, 1);
          c.fillStyle = '#ca8a04';
          c.strokeStyle = '#713f12';
          c.lineWidth = 0.9;
          c.beginPath();
          c.roundRect(-2.8, -3.2, 8.8, 5.4, [2.2, 1.4, 1.4, 2.2]);
          c.fill();
          c.stroke();

          // Glowing cyan glass lens + glint star right as it locks onto the text!
          c.fillStyle = '#38bdf8';
          c.beginPath();
          c.ellipse(5.8, -0.5, 1.2, 2.1, 0, 0, Math.PI * 2);
          c.fill();
          if (t > 0.36 && t < 0.62) {
            const gt = Math.sin(((t - 0.36) / 0.26) * Math.PI);
            c.fillStyle = '#ffffff';
            drawStar4(c, 6.2, -0.8, Math.max(0.4, 5.2 * gt), 1.1);
            c.fill();
          }
          c.restore();
        }
        c.restore();

        // Rippling cyan-blue ocean crest right along the checkbox top edge
        c.strokeStyle = light ? '#0284c7' : '#38bdf8';
        c.lineWidth = 1.6;
        c.lineCap = 'round';
        c.beginPath();
        for (let i = -10; i <= 10; i += 2) {
          const wx = x + i * rise;
          const wy = waterY + Math.sin(i * 0.7 + t * 18) * 1.1;
          if (i === -10) c.moveTo(wx, wy);
          else c.lineTo(wx, wy);
        }
        c.stroke();
        c.restore();
      },
    });

    // Bubbly striped cartoon torpedo streaking horizontally across the text!
    addP({
      life: 0.44,
      delay: 0.42,
      trail: [],
      update(p, _dt, t) {
        const e = Math.pow(t, 1.2);
        p.x = x + 6 + (splashX - (x + 6)) * e;
        p.y = y + 2 + Math.sin(t * 24) * 0.9;
        trace(p, p.x, p.y, 14);
      },
      draw(c, p, t) {
        const tr = p.trail!;
        // Crisp bubbly torpedo wake trail
        for (let i = 0; i < tr.length; i += 2) {
          const f = i / tr.length;
          c.globalAlpha = f * 0.85 * (1 - smoothStep(t - 0.78, 0.22));
          c.strokeStyle = light ? '#0284c7' : '#bae6fd';
          c.lineWidth = 0.85;
          c.beginPath();
          c.arc(tr[i]![0] - 5, tr[i]![1] + Math.sin(i * 2.3) * 1.4, Math.max(0.5, 1.0 + f * 1.6), 0, Math.PI * 2);
          c.stroke();
        }
        // Cute sleek steel-and-red cartoon torpedo
        c.save();
        c.globalAlpha = smoothStep(t, 0.12) * (1 - smoothStep(t - 0.83, 0.17));
        c.translate(p.x!, p.y!);
        c.fillStyle = '#475569';
        c.strokeStyle = '#0f172a';
        c.lineWidth = 0.8;
        c.beginPath();
        c.roundRect(-6.5, -2.1, 11.5, 4.2, [1.5, 3.2, 3.2, 1.5]);
        c.fill();
        c.stroke();
        // Red nose cap & tiny spinning brass propeller
        c.fillStyle = '#ef4444';
        c.beginPath();
        c.arc(3.6, 0, 2.0, -Math.PI * 0.5, Math.PI * 0.5);
        c.fill();
        c.strokeStyle = '#facc15';
        c.lineWidth = 1.2;
        const prop = Math.sin(t * 80) * 2.5;
        c.beginPath();
        c.moveTo(-7.2, -prop);
        c.lineTo(-7.2, prop);
        c.stroke();
        c.restore();
      },
      onEnd() {
        // Cartoon water-geyser splash plume at the end of the text!
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI * 0.5 + rnd(-0.62, 0.62);
          const sp = rnd(44, 84);
          addP({
            life: rnd(0.38, 0.56),
            x: splashX,
            y: y + 2,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            update(p2, dt) {
              p2.vy! += 220 * dt;
              p2.x! += p2.vx! * dt;
              p2.y! += p2.vy! * dt;
            },
            draw(c, p2, t2) {
              c.globalAlpha = smoothStep(t2, 0.15) * (1 - t2) * 0.92;
              c.fillStyle = i % 2 === 0 ? '#38bdf8' : '#e0f2fe';
              c.beginPath();
              c.arc(p2.x!, p2.y!, Math.max(0.5, 2.4 * (1 - t2 * 0.4)), 0, Math.PI * 2);
              c.fill();
            },
          });
        }
      },
    });
    return;
  }

  // Cartoon Catapult: miniature wooden medieval catapult popping up right beside the checkbox,
  // snapping its arm forward to launch a spinning comic boulder in a high arc across the text
  // into a bouncy dust-cloud & star burst!
  if (id === 'catapult') {
    const span = Math.max(40, Math.min(rowWidth, 230));
    const baseY = y + 5.6;
    const landX = x + Math.max(30, span - 6);

    fx.ripple('copper', 0.88, 0.31, landX, y + 3, 17, 3);
    addP({
      life: 1.24,
      draw(c, _p, t) {
        const pop = t < 0.16 ? 1 - Math.pow(1 - t / 0.16, 2.2) : 1;
        const alpha = smoothStep(1 - t, 0.2);
        // Pull back slightly (0.12..0.28), snap violently forward (0.28..0.38), spring wobble!
        let armAng = -2.45; // cocked back
        if (t > 0.12 && t < 0.28) {
          armAng = -2.45 - Math.sin(((t - 0.12) / 0.16) * Math.PI * 0.5) * 0.25;
        } else if (t >= 0.28 && t < 0.38) {
          const ft = (t - 0.28) / 0.1;
          armAng = -2.7 + (1 - Math.pow(1 - ft, 2)) * 1.95;
        } else if (t >= 0.38) {
          const wt = t - 0.38;
          armAng = -0.75 + Math.sin(wt * 42) * 0.22 * Math.exp(-wt * 6);
        }

        c.save();
        c.globalAlpha = alpha;
        c.translate(x, baseY);
        c.scale(pop, pop);

        // Wooden siege chassis & crossbeam
        c.fillStyle = '#92400e';
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.95;
        c.lineJoin = 'round';
        c.beginPath();
        c.roundRect(-8.5, -4.6, 17, 2.6, 0.7);
        c.fill();
        c.stroke();

        // Upright wooden stopper frame
        c.fillStyle = '#78350f';
        c.fillRect(1.8, -11.4, 2.4, 7.2);
        c.strokeRect(1.8, -11.4, 2.4, 7.2);

        // Pivoting throwing arm + spoon cup
        c.save();
        c.translate(-2.2, -4.2);
        c.rotate(armAng);
        c.fillStyle = '#b45309';
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.9;
        c.fillRect(0, -1.0, 12.2, 2.0);
        c.strokeRect(0, -1.0, 12.2, 2.0);
        // Cup holding boulder before release
        c.fillStyle = '#78350f';
        c.beginPath();
        c.arc(12.2, -1.0, 2.6, 0, Math.PI);
        c.fill();
        c.stroke();
        if (t < 0.35) {
          c.fillStyle = '#64748b';
          c.strokeStyle = '#1e293b';
          c.beginPath();
          c.arc(12.2, -2.5, 2.5, 0, Math.PI * 2);
          c.fill();
          c.stroke();
        }
        c.restore();

        // Two spoked medieval wooden wheels
        for (const wx of [-5.2, 5.2]) {
          c.fillStyle = '#b45309';
          c.strokeStyle = '#451a03';
          c.lineWidth = 0.9;
          c.beginPath();
          c.arc(wx, -2.0, 2.6, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = '#fef3c7';
          c.beginPath();
          c.arc(wx, -2.0, 0.8, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
      },
    });

    // Spinning comic boulder arcing high over the text, bouncing once, then bursting into cartoon dust!
    addP({
      life: 0.56,
      delay: 0.35,
      trail: [],
      update(p, _dt, t) {
        const sx = x + 6;
        const sy = baseY - 14;
        if (t < 0.72) {
          const f = t / 0.72;
          p.x = sx + (landX - sx) * (f * 0.86);
          p.y = sy + (y + 2 - sy) * f - Math.sin(f * Math.PI) * 26;
        } else {
          // Playful little cartoon bounce at the end!
          const bf = (t - 0.72) / 0.28;
          const bStart = sx + (landX - sx) * 0.86;
          p.x = bStart + (landX - bStart) * bf;
          p.y = y + 2 - Math.sin(bf * Math.PI) * 7.5;
        }
        trace(p, p.x, p.y, 10);
      },
      draw(c, p, t) {
        const tr = p.trail!;
        // Dotted comic flight arc trail
        c.fillStyle = light ? 'rgba(100, 116, 139, 0.55)' : 'rgba(203, 213, 225, 0.55)';
        for (let i = 0; i < tr.length - 1; i += 2) {
          c.globalAlpha = (i / tr.length) * 0.7;
          c.beginPath();
          c.arc(tr[i]![0], tr[i]![1], 1.1, 0, Math.PI * 2);
          c.fill();
        }
        c.save();
        c.globalAlpha = smoothStep(1 - t, 0.1);
        c.translate(p.x!, p.y!);
        c.rotate(t * 14);
        // Faceted comic cartoon boulder
        c.fillStyle = '#94a3b8';
        c.strokeStyle = '#1e293b';
        c.lineWidth = 0.95;
        c.beginPath();
        c.moveTo(3.4, -0.5);
        c.lineTo(1.6, -3.2);
        c.lineTo(-2.4, -2.6);
        c.lineTo(-3.4, 0.8);
        c.lineTo(-0.8, 3.2);
        c.lineTo(2.6, 2.2);
        c.closePath();
        c.fill();
        c.stroke();
        c.restore();
      },
      onEnd() {
        shakeElement(opts.rowEl);
        // Cartoon dust cloud + orbiting dizzy stars on impact!
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          addP({
            life: 0.42,
            draw(c, _p2, t2) {
              const al = smoothStep(t2, 0.16) * (1 - t2);
              c.globalAlpha = al * 0.9;
              if (i % 2 === 0) {
                c.fillStyle = '#fde047';
                drawStar4(c, landX + Math.cos(a) * (4 + 12 * t2), y - 2 + Math.sin(a) * (4 + 10 * t2), Math.max(0.4, 4.0 * al), 1.0);
                c.fill();
              } else {
                c.fillStyle = light ? '#cbd5e1' : '#e2e8f0';
                c.beginPath();
                c.arc(landX + Math.cos(a) * (4 + 11 * t2), y + Math.sin(a) * (3 + 7 * t2), Math.max(0.6, 3.6 * al), 0, Math.PI * 2);
                c.fill();
              }
            },
          });
        }
      },
    });
    return;
  }

  // Red Baron Biplane: jaunty crimson cartoon WWI biplane buzzing out of the checkbox with
  // a spinning propeller, carving a slick vertical loop-de-loop over the text trailing a
  // crisp curly white skywriting smoke ribbon!
  if (id === 'biplane') {
    const span = Math.max(46, Math.min(rowWidth, 230));
    const loopCenterX = x + span * 0.52;
    const loopCenterY = y - 16;
    const loopR = Math.min(13.5, Math.max(9.5, span * 0.16));

    const pathPos = (u: number): [number, number] => {
      if (u < 0.3) {
        // Approach from checkbox into bottom of the loop
        const f = u / 0.3;
        return [x - 4 + (loopCenterX - (x - 4)) * f, loopCenterY + loopR];
      }
      if (u < 0.72) {
        // Full 360-degree vertical loop-de-loop!
        const f = (u - 0.3) / 0.42;
        const a = Math.PI * 0.5 - f * Math.PI * 2;
        return [loopCenterX + Math.cos(a) * loopR, loopCenterY + Math.sin(a) * loopR];
      }
      // Exit buzz cleanly past the end of the text
      const f = (u - 0.72) / 0.28;
      return [loopCenterX + (x + span + 14 - loopCenterX) * f, loopCenterY + loopR - f * 7];
    };

    addP({
      life: 1.32,
      trail: [],
      draw(c, p, t) {
        const u = Math.min(1, t / 0.88);
        const alpha = smoothStep(1 - t, 0.18);
        const [bx, by] = pathPos(u);
        const [nx, ny] = pathPos(Math.min(1, u + 0.015));
        const ang = u < 1 ? Math.atan2(ny - by, nx - bx) : Math.atan2(-7, x + span + 14 - loopCenterX);

        trace(p, bx, by, 44);

        c.save();
        // Curly white skywriting smoke ribbon tracing the full loop-de-loop!
        const tr = p.trail!;
        if (tr.length > 2) {
          c.lineCap = 'round';
          c.lineJoin = 'round';
          for (let i = 1; i < tr.length; i++) {
            const f = i / tr.length;
            c.globalAlpha = smoothStep(t, 0.075) * (alpha * f * (light ? 0.58 : 0.72));
            c.strokeStyle = light ? '#94a3b8' : '#f8fafc';
            c.lineWidth = 1.2 + Math.sin(i * 0.9) * 0.5 + f * 1.4;
            c.beginPath();
            c.moveTo(tr[i - 1]![0], tr[i - 1]![1]);
            c.lineTo(tr[i]![0], tr[i]![1]);
            c.stroke();
          }
        }

        // Jaunty crimson cartoon biplane!
        c.globalAlpha = smoothStep(t, 0.075) * alpha;
        c.translate(bx, by);
        c.rotate(ang);

        // Tail fin & crimson fuselage
        c.fillStyle = '#dc2626';
        c.strokeStyle = '#7f1d1d';
        c.lineWidth = 0.9;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(8.5, -0.5);
        c.lineTo(6.5, -2.5);
        c.lineTo(-7.5, -1.6);
        c.lineTo(-9.5, -5.2);
        c.lineTo(-10.5, -5.2);
        c.lineTo(-9.6, 1.4);
        c.lineTo(6.5, 2.2);
        c.lineTo(8.5, 0.8);
        c.closePath();
        c.fill();
        c.stroke();

        // Crisp white comic pilot scarf fluttering behind cockpit!
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1.2;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-1.2, -2.4);
        c.quadraticCurveTo(-4.2, -4.4 + Math.sin(t * 45) * 1.2, -6.8, -3.2);
        c.stroke();

        // Stacked biplane upper & lower wings with struts
        c.fillStyle = '#ef4444';
        c.strokeStyle = '#7f1d1d';
        c.lineWidth = 0.85;
        c.beginPath();
        c.roundRect(-2.4, -6.2, 8.2, 2.0, 0.8);
        c.roundRect(-1.8, 1.2, 7.2, 1.8, 0.7);
        c.fill();
        c.stroke();
        c.strokeStyle = '#fef3c7';
        c.lineWidth = 0.75;
        c.beginPath();
        c.moveTo(0.2, -4.2);
        c.lineTo(0.2, 1.2);
        c.moveTo(3.8, -4.2);
        c.lineTo(3.8, 1.2);
        c.stroke();

        // Tiny landing wheel
        c.fillStyle = '#18181b';
        c.beginPath();
        c.arc(2.6, 4.2, 1.35, 0, Math.PI * 2);
        c.fill();

        // Fast-spinning yellow-tipped propeller blur at the nose!
        const propH = 2.6 + Math.abs(Math.sin(t * 95)) * 3.2;
        c.strokeStyle = '#fde047';
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(9.4, -propH);
        c.lineTo(9.4, propH);
        c.stroke();

        c.restore();
      },
    });
    return;
  }

  // Indiana Jones bullwhip: braided mahogany leather whip unfurling in a traveling S-wave across the task text with a supersonic crack!
  if (id === 'indianaWhip') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(24, Math.min(rowWidth - 12, 245));
    let cracked = false;

    fx.fan('copper', 0.42, x + span, y, -0.2, 2.12, 15, 5);
    addP({
      life: 1.0,
      draw(c, _p, t) {
        if (!cracked && t >= 0.44) {
          cracked = true;
          shakeElement(opts.rowEl);
        }
        const extend = t < 0.44 ? 1 - Math.pow(1 - t / 0.44, 1.8) : t < 0.72 ? 1 : Math.max(0, 1 - (t - 0.72) / 0.28);
        const alpha = smoothStep(1 - t, 0.24);
        const len = Math.max(4, span * extend);
        const waveFront = Math.min(1, t / 0.44);

        c.save();
        c.globalAlpha = smoothStep(t, 0.085) * alpha;

        // Traveling physical S-wave spine along the braided leather bullwhip
        const pts: [number, number][] = [];
        const segs = 28;
        for (let i = 0; i <= segs; i++) {
          const f = i / segs;
          const distFromWave = f - waveFront;
          const pulse = Math.exp(-distFromWave * distFromWave * 28);
          const whipY =
            t < 0.48
              ? Math.sin(f * Math.PI * 2.2 - waveFront * 5.2) * (12 * (1 - f * 0.28)) * (0.35 + pulse * 0.85)
              : Math.sin(f * Math.PI * 3 + t * 18) * 3.5 * (1 - (t - 0.48) / 0.52);
          pts.push([x + 6 + f * len, y + whipY]);
        }

        // Tapered leather whip body: dark border + warm saddle-brown braided core + specular ridge
        c.lineCap = 'round';
        c.lineJoin = 'round';
        for (let i = 1; i < pts.length; i++) {
          const f = i / pts.length;
          const w = Math.max(0.7, 4.2 * (1 - f * 0.8));
          const [x0, y0] = pts[i - 1]!;
          const [x1, y1] = pts[i]!;
          // Dark mahogany outline
          c.strokeStyle = '#3b1d0a';
          c.lineWidth = w + 1.2;
          c.beginPath();
          c.moveTo(x0, y0);
          c.lineTo(x1, y1);
          c.stroke();
          // Braided saddle-leather core
          c.strokeStyle = i % 2 === 0 ? '#92400e' : '#b45309';
          c.lineWidth = w;
          c.beginPath();
          c.moveTo(x0, y0);
          c.lineTo(x1, y1);
          c.stroke();
          // Top specular sheen on thicker half
          if (f < 0.65) {
            c.strokeStyle = 'rgba(253, 224, 71, 0.28)';
            c.lineWidth = Math.max(0.4, w * 0.28);
            c.beginPath();
            c.moveTo(x0, y0 - w * 0.25);
            c.lineTo(x1, y1 - w * 0.25);
            c.stroke();
          }
        }

        // Wrapped leather handle anchored right at the checkbox
        c.save();
        c.translate(x, y);
        c.rotate(-0.18 + Math.sin(t * 14) * 0.12);
        c.fillStyle = '#451a03';
        c.strokeStyle = '#1c1917';
        c.lineWidth = 0.8;
        c.beginPath();
        c.roundRect(-6.5, -2.4, 12.5, 4.8, 1.5);
        c.fill();
        c.stroke();
        // Brass pommel cap + diamond grip wraps
        c.fillStyle = '#d97706';
        c.fillRect(-6.5, -2.2, 2.2, 4.4);
        c.strokeStyle = '#b45309';
        c.lineWidth = 0.7;
        for (let g = -3; g <= 3; g += 2.2) {
          c.beginPath();
          c.moveTo(g, -2.1);
          c.lineTo(g + 1.4, 2.1);
          c.stroke();
        }
        c.restore();

        // Supersonic CRACK flash & Mach shockwave ring at the tip!
        if (t >= 0.42 && t <= 0.76) {
          const ct = (t - 0.42) / 0.34;
          const [tipX, tipY] = pts[pts.length - 1]!;
          const ringR = 3 + ct * 20;
          c.save();
          c.globalAlpha = (1 - ct) * 0.92;
          c.strokeStyle = light ? '#d97706' : '#fef08a';
          c.lineWidth = Math.max(0.6, 2.4 * (1 - ct));
          c.beginPath();
          c.arc(tipX, tipY, ringR, 0, Math.PI * 2);
          c.stroke();
          // Blazing white crack starburst
          if (ct < 0.55) {
            const sf = Math.sin((ct / 0.55) * Math.PI);
            c.fillStyle = '#fef08a';
            drawStar4(c, tipX, tipY, Math.max(0.5, 13 * sf), 2.8 * sf);
            c.fill();
            c.fillStyle = '#ffffff';
            drawStar4(c, tipX, tipY, Math.max(0.4, 8 * sf), 1.6 * sf);
            c.fill();
          }
          c.restore();
        }
        c.restore();
      },
    });

    // Golden-white crack sparks spraying off the end of the task text
    for (let i = 0; i < 12; i++) {
      const a = rnd(-1.3, 1.3);
      const sp = rnd(55, 145);
      addP({
        life: rnd(0.32, 0.52),
        delay: 0.43,
        x: x + 6 + span,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 12,
        col: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#fde047' : '#fb923c',
        update(p, dt) {
          p.px = p.x;
          p.py = p.y;
          p.vx! *= Math.pow(0.08, dt);
          p.vy = p.vy! * Math.pow(0.1, dt) + 95 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = 1 - t;
          c.strokeStyle = p.col!;
          c.lineWidth = 1.6 * (1 - t * 0.4);
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(p.px ?? p.x!, p.py ?? p.y!);
          c.lineTo(p.x!, p.y!);
          c.stroke();
        },
      });
    }
    return;
  }

  // Spider-Man web-shot: twin silky braided web lines zipping across the task text and blooming into a glistening spiderweb net!
  if (id === 'spiderWeb') {
    recoilCheckbox(opts.boxEl);
    const span = Math.min(rowWidth, 240);
    const targetX = x + Math.max(18, span - 14);
    const outlineCol = light ? 'rgba(30, 41, 59, 0.78)' : 'rgba(148, 163, 184, 0.35)';
    const silkCol = light ? '#d9e5f5' : '#ffffff';

    const drawWebNet = (c: CanvasRenderingContext2D, cx: number, cy: number, radius: number, spokes: number, rings: number) => {
      c.save();
      c.translate(cx, cy);
      c.lineCap = 'round';
      // Soft shadow outline pass so crisp white silk stays razor-visible on light themes too
      for (const pass of [
        { col: outlineCol, lw: light ? 2.35 : 2 },
        { col: silkCol, lw: 0.95 },
      ]) {
        c.strokeStyle = pass.col;
        c.lineWidth = pass.lw;
        for (let s = 0; s < spokes; s++) {
          const a = (s / spokes) * Math.PI * 2;
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
          c.stroke();
        }
        for (let r = 1; r <= rings; r++) {
          const rr = (r / rings) * radius * 0.88;
          c.beginPath();
          for (let s = 0; s <= spokes; s++) {
            const a0 = ((s % spokes) / spokes) * Math.PI * 2;
            const a1 = (((s + 1) % spokes) / spokes) * Math.PI * 2;
            const x0 = Math.cos(a0) * rr;
            const y0 = Math.sin(a0) * rr;
            const x1 = Math.cos(a1) * rr;
            const y1 = Math.sin(a1) * rr;
            const mx = (x0 + x1) * 0.43;
            const my = (y0 + y1) * 0.43;
            if (s === 0) c.moveTo(x0, y0);
            c.quadraticCurveTo(mx, my, x1, y1);
          }
          c.stroke();
        }
      }
      c.restore();
    };

    fx.shine('graphite', 0.26, targetX - 5, y - 7, 4);
    fx.shine('ice', 0.41, targetX + 8, y + 4, 3.5);
    addP({
      life: 1.06,
      draw(c, _p, t) {
        const shoot = Math.min(1, t / 0.24);
        const ease = 1 - Math.pow(1 - shoot, 2.4);
        const alpha = smoothStep(1 - t, 0.24);
        const endX = x + (targetX - x) * ease;

        c.save();
        c.globalAlpha = alpha;

        // Twin helical braided web strands zipping straight across the task text
        for (const pass of [
          { col: outlineCol, lw: light ? 3 : 2.7 },
          { col: silkCol, lw: 1.35 },
        ]) {
          c.strokeStyle = pass.col;
          c.lineWidth = pass.lw;
          c.lineCap = 'round';
          for (const dir of [-1, 1]) {
            c.beginPath();
            const steps = 28;
            for (let i = 0; i <= steps; i++) {
              const f = i / steps;
              const wx = x + (endX - x) * f;
              const amp = Math.sin(f * Math.PI) * 3.6 * (t < 0.32 ? 1.25 : 0.72);
              const wy = y + Math.sin(f * Math.PI * 6 - t * 14) * amp * dir;
              if (i === 0) c.moveTo(wx, wy);
              else c.lineTo(wx, wy);
            }
            c.stroke();
          }
        }

        // Origin spiderweb burst anchoring right over the checkbox
        const boxNetR = Math.min(1, t / 0.22) * 14.5;
        if (boxNetR > 1) {
          drawWebNet(c, x, y, boxNetR, 8, 3);
        }

        // Impact spiderweb splat blooming across the end of the task text
        if (t > 0.2) {
          const splatEase = 1 - Math.pow(1 - Math.min(1, (t - 0.2) / 0.22), 2.5);
          drawWebNet(c, targetX, y, Math.max(1, 15.5 * splatEase), 10, 4);
        }

        // Glistening tiny silk dewdrop sparkles along the web
        if (t > 0.26) {
          const spA = Math.sin(Math.min(1, (t - 0.26) / 0.65) * Math.PI);
          c.fillStyle = light ? '#0284c7' : '#e0f2fe';
          c.globalAlpha = alpha * spA * 0.9;
          for (let d = 0; d < 5; d++) {
            const dx = x + (targetX - x) * (0.18 + d * 0.19);
            const dy = y + (d % 2 === 0 ? -4.5 : 4.5);
            drawStar4(c, dx, dy, Math.max(0.4, 2.8 * spA), 0.7);
            c.fill();
          }
        }
        c.restore();
      },
    });
    return;
  }
}
