import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  EFFECT_SCALE,
  PN_COLORS,
  rnd,
  pick,
  drawStar4,
  drawHeart,
  type EffectContext,
} from './engine';

export function playCelebrationEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const { x, y, rect, rowWidth, light, vibrant } = ctx;

  if (id === 'confetti') {
    // Crisp celebratory pop flash right at the checkbox
    addP({
      life: 0.22,
      draw(c, _p, t) {
        c.globalAlpha = (1 - t) * 0.55;
        const g = c.createRadialGradient(x, y, 1, x, y, 18 * (0.4 + t));
        g.addColorStop(0, '#fff9db');
        g.addColorStop(0.5, 'rgba(255, 212, 59, 0.5)');
        g.addColorStop(1, 'rgba(255, 212, 59, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, 18 * (0.4 + t), 0, Math.PI * 2);
        c.fill();
      },
    });
    // 26 3D-tumbling foil confetti strips, stars, and dots with metallic glint
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + rnd(-0.22, 0.22);
      const reach = rnd(26, 72);
      const dx = Math.cos(a) * reach;
      const dy = Math.sin(a) * reach - rnd(14, 34);
      const drop = rnd(36, 66);
      const sz = rnd(5.2, 8.2);
      const shape = i % 5 === 0 ? 'star' : i % 4 === 0 ? 'dot' : 'strip';
      const col = pick([...PN_COLORS, '#ffd43b', '#ff6b6b', '#38bdf8']);
      addP({
        life: rnd(0.95, 1.3),
        col,
        sz,
        h: sz * rnd(0.42, 0.65),
        spin: rnd(-10, 10),
        rot: rnd(0, 6.28),
        ph: rnd(0, 6.28),
        update(p, dt, t) {
          const o = 1 - Math.pow(1 - t, 3);
          p.x = x + dx * o + Math.sin(p.ph! + t * 8) * 5 * t;
          p.y = y + dy * o + drop * t * t;
          p.rot = (p.rot ?? 0) + (p.spin ?? 0) * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = t < 0.68 ? 0.98 : (1 - t) / 0.32;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          const flip = Math.cos(t * 13 + i);
          if (shape === 'star') {
            c.fillStyle = '#ffd43b';
            drawStar4(c, 0, 0, p.sz! * 0.55, p.sz! * 0.2);
            c.fill();
          } else if (shape === 'dot') {
            c.fillStyle = p.col!;
            c.beginPath();
            c.arc(0, 0, p.sz! * 0.34, 0, Math.PI * 2);
            c.fill();
          } else {
            c.scale(1, Math.max(0.16, Math.abs(flip)));
            c.fillStyle = flip > 0 ? p.col! : '#fff9db';
            c.beginPath();
            c.roundRect(-p.sz! / 2, -p.h! / 2, p.sz!, p.h!, 1);
            c.fill();
          }
        },
      });
    }
    return;
  }

  // UPGRADED FIREWORKS: 3 grand staggered chrysanthemum shells with inner/outer rings + crackling gold willow tips
  if (id === 'fireworks') {
    // High-fidelity choreographed pyrotechnic triad:
    // 1. Golden Brocade Weeping Willow + crimson pistil core
    // 2. 3D-projected Dual-Tone Sapphire/Violet Chrysanthemum + silver strobe crackles
    // 3. Emerald & Magenta Crossette Palm with secondary splitting starlets
    const shells = [
      {
        kind: 'willow' as const,
        ox: -18,
        oy: -34,
        arcX: -7,
        delay: 0,
        launchLife: 0.17,
        main: light ? '#d97706' : '#fde047',
        mid: '#f59e0b',
        core: light ? '#e11d48' : '#fb7185',
      },
      {
        kind: 'chrysanthemum' as const,
        ox: 18,
        oy: -48,
        arcX: 6,
        delay: 0.08,
        launchLife: 0.2,
        main: light ? '#0284c7' : '#38bdf8',
        mid: light ? '#7c3aed' : '#c084fc',
        core: '#fef08a',
      },
      {
        kind: 'crossette' as const,
        ox: 50,
        oy: -30,
        arcX: 16,
        delay: 0.16,
        launchLife: 0.18,
        main: light ? '#059669' : '#34d399',
        mid: light ? '#db2777' : '#f472b6',
        core: '#fffbeb',
      },
    ];

    // Crisp warm launch muzzle spark right at the checkbox
    addP({
      life: 0.22,
      draw(c, _p, t) {
        c.globalAlpha = (1 - t) * (light ? 0.65 : 0.9);
        const r = Math.max(0.5, 4 + t * 12);
        const mg = c.createRadialGradient(x, y, 0.5, x, y, r);
        mg.addColorStop(0, '#ffffff');
        mg.addColorStop(0.45, '#fde047');
        mg.addColorStop(1, 'rgba(245, 158, 11, 0)');
        c.fillStyle = mg;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      },
    });

    shells.forEach((sh, idx) => {
      const bx = x + sh.ox + rnd(-3, 3);
      const by = y + sh.oy + rnd(-3, 3);
      const ctrlX = x + sh.arcX;
      const ctrlY = y + sh.oy * 0.48;

      // Ballistic curved mortar rocket with glittering golden tail
      addP({
        life: sh.launchLife,
        delay: sh.delay,
        trail: [],
        update(p, _dt, t) {
          const e = 1 - Math.pow(1 - t, 2.2);
          const u = 1 - e;
          p.x = u * u * x + 2 * u * e * ctrlX + e * e * bx;
          p.y = u * u * y + 2 * u * e * ctrlY + e * e * by;
          p.trail!.push([p.x, p.y]);
          if (p.trail!.length > 11) p.trail!.shift();
        },
        draw(c, p, t) {
          const tr = p.trail!;
          for (let i = 1; i < tr.length; i++) {
            const f = i / tr.length;
            c.globalAlpha = f * 0.92;
            c.strokeStyle = i > tr.length - 3 ? '#fffbeb' : light ? '#d97706' : '#fcd34d';
            c.lineWidth = 0.7 + f * 1.9;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(tr[i - 1]![0], tr[i - 1]![1]);
            c.lineTo(tr[i]![0], tr[i]![1]);
            c.stroke();
          }
          // Glowing rocket head + tiny glitter star
          c.globalAlpha = 1;
          const hg = c.createRadialGradient(p.x!, p.y!, 0.4, p.x!, p.y!, 5.5);
          hg.addColorStop(0, '#ffffff');
          hg.addColorStop(0.5, '#fde047');
          hg.addColorStop(1, 'rgba(245, 158, 11, 0)');
          c.fillStyle = hg;
          c.beginPath();
          c.arc(p.x!, p.y!, 5.5, 0, Math.PI * 2);
          c.fill();
          if (Math.sin(t * 70 + idx) > 0.2) {
            c.fillStyle = '#ffffff';
            drawStar4(c, p.x!, p.y!, 3.4, 0.9);
            c.fill();
          }
        },
        onEnd() {
          // Layered atmospheric burst flash + delicate shockwave ring + soft smoke halo
          addP({
            life: 0.46,
            draw(c, _p, t) {
              // Brief incandescent white-gold detonation flash
              if (t < 0.55) {
                const ft = t / 0.55;
                c.globalAlpha = (1 - ft) * (light ? 0.65 : 0.92);
                const fr = 4 + ft * (sh.kind === 'chrysanthemum' ? 30 : 24);
                const fg = c.createRadialGradient(bx, by, 0.5, bx, by, fr);
                fg.addColorStop(0, '#ffffff');
                fg.addColorStop(0.32, sh.core);
                fg.addColorStop(0.7, sh.main);
                fg.addColorStop(1, 'rgba(255, 255, 255, 0)');
                c.fillStyle = fg;
                c.beginPath();
                c.arc(bx, by, fr, 0, Math.PI * 2);
                c.fill();
              }
              // Delicate expanding pressure ring
              const rr = 6 + t * (sh.kind === 'chrysanthemum' ? 32 : 25);
              c.globalAlpha = (1 - t) * (light ? 0.35 : 0.48);
              c.strokeStyle = sh.core;
              c.lineWidth = Math.max(0.4, 1.5 * (1 - t));
              c.beginPath();
              c.arc(bx, by, rr, 0, Math.PI * 2);
              c.stroke();
            },
          });

          if (sh.kind === 'willow') {
            // 18 weeping golden brocade trails + 10 crisp ruby-crimson pistil stars
            for (let i = 0; i < 18; i++) {
              const a = (i / 18) * Math.PI * 2 + rnd(-0.08, 0.08);
              const sp = rnd(68, 108);
              addP({
                life: rnd(0.82, 1.12),
                x: bx,
                y: by,
                vx: Math.cos(a) * sp,
                vy: Math.sin(a) * sp,
                trail: [[bx, by]],
                update(p, dt) {
                  p.vx! *= Math.pow(0.11, dt);
                  p.vy = p.vy! * Math.pow(0.11, dt) + 76 * dt;
                  p.x! += p.vx! * dt;
                  p.y! += p.vy! * dt;
                  p.trail!.push([p.x!, p.y!]);
                  if (p.trail!.length > 13) p.trail!.shift();
                },
                draw(c, p, t) {
                  const shimmer = t > 0.5 ? 0.65 + 0.35 * Math.sin(t * 58 + i * 2.1) : 1;
                  const al = Math.max(0, (1 - Math.pow(t, 1.7)) * shimmer);
                  const tr = p.trail!;
                  for (let j = 1; j < tr.length; j++) {
                    const f = j / tr.length;
                    c.globalAlpha = al * f * 0.92;
                    c.strokeStyle = f > 0.78 ? '#fffbeb' : f > 0.42 ? sh.main : sh.mid;
                    c.lineWidth = (0.65 + f * 1.45) * (1 - t * 0.35);
                    c.lineCap = 'round';
                    c.beginPath();
                    c.moveTo(tr[j - 1]![0], tr[j - 1]![1]);
                    c.lineTo(tr[j]![0], tr[j]![1]);
                    c.stroke();
                  }
                  c.globalAlpha = al;
                  c.fillStyle = '#ffffff';
                  c.beginPath();
                  c.arc(p.x!, p.y!, Math.max(0.5, 1.45 * (1 - t * 0.45)), 0, Math.PI * 2);
                  c.fill();
                },
              });
            }
            // Inner crimson pistil ring
            for (let i = 0; i < 10; i++) {
              const a = (i / 10) * Math.PI * 2 + 0.16;
              const sp = rnd(34, 50);
              addP({
                life: rnd(0.48, 0.66),
                x: bx,
                y: by,
                vx: Math.cos(a) * sp,
                vy: Math.sin(a) * sp,
                trail: [[bx, by]],
                update(p, dt) {
                  p.vx! *= Math.pow(0.08, dt);
                  p.vy = p.vy! * Math.pow(0.08, dt) + 52 * dt;
                  p.x! += p.vx! * dt;
                  p.y! += p.vy! * dt;
                  p.trail!.push([p.x!, p.y!]);
                  if (p.trail!.length > 7) p.trail!.shift();
                },
                draw(c, p, t) {
                  const al = Math.max(0, 1 - Math.pow(t, 1.5));
                  const tr = p.trail!;
                  for (let j = 1; j < tr.length; j++) {
                    const f = j / tr.length;
                    c.globalAlpha = al * f;
                    c.strokeStyle = sh.core;
                    c.lineWidth = 0.8 + f * 1.2;
                    c.lineCap = 'round';
                    c.beginPath();
                    c.moveTo(tr[j - 1]![0], tr[j - 1]![1]);
                    c.lineTo(tr[j]![0], tr[j]![1]);
                    c.stroke();
                  }
                  c.globalAlpha = al;
                  c.fillStyle = '#fff1f2';
                  c.beginPath();
                  c.arc(p.x!, p.y!, 1.35, 0, Math.PI * 2);
                  c.fill();
                },
              });
            }
            return;
          }

          if (sh.kind === 'chrysanthemum') {
            // 3D-projected spherical chrysanthemum (Fibonacci sphere sampling!) + late silver strobe crackles
            const n = 28;
            const golden = Math.PI * (3 - Math.sqrt(5));
            for (let i = 0; i < n; i++) {
              const y3 = 1 - (i / (n - 1)) * 2;
              const rad3 = Math.sqrt(Math.max(0, 1 - y3 * y3));
              const theta = golden * i + idx;
              const x3 = Math.cos(theta) * rad3;
              const z3 = Math.sin(theta) * rad3;
              const depth = 0.65 + (z3 + 1) * 0.28; // foreground stars brighter & slightly larger
              const sp = rnd(92, 128) * (0.88 + 0.16 * depth);
              const outerRing = i % 3 !== 0;
              addP({
                life: rnd(0.72, 0.98),
                x: bx,
                y: by,
                vx: x3 * sp,
                vy: y3 * sp * 0.94,
                sz: depth,
                trail: [[bx, by]],
                update(p, dt) {
                  p.vx! *= Math.pow(0.075, dt);
                  p.vy = p.vy! * Math.pow(0.075, dt) + 64 * dt;
                  p.x! += p.vx! * dt;
                  p.y! += p.vy! * dt;
                  p.trail!.push([p.x!, p.y!]);
                  if (p.trail!.length > 10) p.trail!.shift();
                },
                draw(c, p, t) {
                  const d = p.sz ?? 1;
                  const strobe = t > 0.58 ? (Math.sin(t * 78 + i * 3.7) > -0.15 ? 1 : 0.16) : 1;
                  const al = Math.max(0, (1 - Math.pow(t, 1.65)) * strobe * Math.min(1, d));
                  const tr = p.trail!;
                  const bodyCol = t > 0.45 && outerRing ? sh.mid : outerRing ? sh.main : sh.core;
                  for (let j = 1; j < tr.length; j++) {
                    const f = j / tr.length;
                    c.globalAlpha = al * f;
                    c.strokeStyle = j === tr.length - 1 ? '#ffffff' : bodyCol;
                    c.lineWidth = (0.75 + f * 1.45) * d * (1 - t * 0.35);
                    c.lineCap = 'round';
                    c.beginPath();
                    c.moveTo(tr[j - 1]![0], tr[j - 1]![1]);
                    c.lineTo(tr[j]![0], tr[j]![1]);
                    c.stroke();
                  }
                  c.globalAlpha = al;
                  c.fillStyle = '#ffffff';
                  if (t > 0.55 && i % 2 === 0 && strobe > 0.5) {
                    drawStar4(c, p.x!, p.y!, 2.9 * d, 0.7);
                  } else {
                    c.beginPath();
                    c.arc(p.x!, p.y!, Math.max(0.5, 1.5 * d * (1 - t * 0.3)), 0, Math.PI * 2);
                  }
                  c.fill();
                },
                onEnd(p) {
                  // Crisp micro-crackle sparkle wink on selected outer stars
                  if (i % 4 !== 0) return;
                  const cx0 = p.x!;
                  const cy0 = p.y!;
                  addP({
                    life: 0.2,
                    draw(c, _p2, t2) {
                      c.globalAlpha = Math.sin(t2 * Math.PI) * 0.95;
                      c.fillStyle = '#ffffff';
                      drawStar4(c, cx0, cy0, 3.8 * (1 - t2 * 0.3), 0.9);
                      c.fill();
                    },
                  });
                },
              });
            }
            return;
          }

          // Crossette Palm: 10 bold comet arms that split into glittering secondary starlets!
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * Math.PI * 2 + rnd(-0.07, 0.07);
            const sp = rnd(72, 98);
            const col = i % 2 === 0 ? sh.main : sh.mid;
            addP({
              life: rnd(0.44, 0.56),
              x: bx,
              y: by,
              vx: Math.cos(a) * sp,
              vy: Math.sin(a) * sp,
              col,
              trail: [[bx, by]],
              update(p, dt) {
                p.vx! *= Math.pow(0.14, dt);
                p.vy = p.vy! * Math.pow(0.14, dt) + 56 * dt;
                p.x! += p.vx! * dt;
                p.y! += p.vy! * dt;
                p.trail!.push([p.x!, p.y!]);
                if (p.trail!.length > 9) p.trail!.shift();
              },
              draw(c, p, t) {
                const al = Math.max(0, 1 - t * 0.35);
                const tr = p.trail!;
                for (let j = 1; j < tr.length; j++) {
                  const f = j / tr.length;
                  c.globalAlpha = al * f;
                  c.strokeStyle = j > tr.length - 2 ? '#ffffff' : p.col!;
                  c.lineWidth = (1.1 + f * 1.5) * (1 - t * 0.2);
                  c.lineCap = 'round';
                  c.beginPath();
                  c.moveTo(tr[j - 1]![0], tr[j - 1]![1]);
                  c.lineTo(tr[j]![0], tr[j]![1]);
                  c.stroke();
                }
                c.globalAlpha = al;
                c.fillStyle = '#ffffff';
                c.beginPath();
                c.arc(p.x!, p.y!, 1.8, 0, Math.PI * 2);
                c.fill();
              },
              onEnd(p) {
                // Split into 4 crisp mini crossette starlets!
                const sx = p.x!;
                const sy = p.y!;
                for (let k = 0; k < 4; k++) {
                  const ka = a + (k / 4) * Math.PI * 2 + 0.35;
                  const ksp = rnd(26, 42);
                  addP({
                    life: rnd(0.32, 0.46),
                    x: sx,
                    y: sy,
                    vx: Math.cos(ka) * ksp,
                    vy: Math.sin(ka) * ksp,
                    col: k % 2 === 0 ? p.col! : '#fef08a',
                    trail: [[sx, sy]],
                    update(p2, dt) {
                      p2.vx! *= Math.pow(0.12, dt);
                      p2.vy = p2.vy! * Math.pow(0.12, dt) + 62 * dt;
                      p2.x! += p2.vx! * dt;
                      p2.y! += p2.vy! * dt;
                      p2.trail!.push([p2.x!, p2.y!]);
                      if (p2.trail!.length > 6) p2.trail!.shift();
                    },
                    draw(c, p2, t2) {
                      const al2 = Math.max(0, 1 - Math.pow(t2, 1.5));
                      const tr2 = p2.trail!;
                      for (let j = 1; j < tr2.length; j++) {
                        const f = j / tr2.length;
                        c.globalAlpha = al2 * f;
                        c.strokeStyle = p2.col!;
                        c.lineWidth = 0.65 + f * 0.9;
                        c.lineCap = 'round';
                        c.beginPath();
                        c.moveTo(tr2[j - 1]![0], tr2[j - 1]![1]);
                        c.lineTo(tr2[j]![0], tr2[j]![1]);
                        c.stroke();
                      }
                      c.globalAlpha = al2;
                      c.fillStyle = '#ffffff';
                      c.beginPath();
                      c.arc(p2.x!, p2.y!, 1.15 * (1 - t2 * 0.4), 0, Math.PI * 2);
                      c.fill();
                    },
                  });
                }
              },
            });
          }
        },
      });
    });
    return;
  }

  if (id === 'sparkles') {
    // Shimmering warm golden aura at checkbox
    addP({
      life: 0.45,
      draw(c, _p, t) {
        const env = Math.sin(t * Math.PI);
        c.globalAlpha = env * 0.45;
        const r = 14 + t * 22;
        const g = c.createRadialGradient(x, y, 1, x, y, r);
        g.addColorStop(0, '#fff9db');
        g.addColorStop(0.5, 'rgba(255, 212, 59, 0.45)');
        g.addColorStop(1, 'rgba(255, 212, 59, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      },
    });
    // 18 layered prismatic diamond sparkles & glittering dust motes
    const pal = light
      ? ['#f59f00', '#f76707', '#3b82f6', '#8b5cf6', '#06b6d4', '#ec4899']
      : ['#ffd43b', '#ffe066', '#74c0fc', '#c084fc', '#67e8f9', '#f472b6'];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + rnd(-0.22, 0.22);
      const d = rnd(10, 44);
      const sx = x + Math.cos(a) * d;
      const sy = y + Math.sin(a) * d - rnd(2, 12);
      const mr = i % 3 === 0 ? rnd(7.5, 11.5) : rnd(3.5, 6.8);
      const col = pal[i % pal.length]!;
      addP({
        life: rnd(0.55, 0.92),
        delay: rnd(0, 0.22),
        col,
        rot: rnd(-0.35, 0.35),
        spin: rnd(-1.8, 1.8),
        update(p, dt) {
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          const env = Math.sin(t * Math.PI);
          const twinkle = 0.65 + 0.35 * Math.sin(t * 26 + i * 1.7);
          const sc = env * twinkle;
          c.globalAlpha = Math.pow(env, 0.7);
          c.translate(sx, sy - t * 9);
          // Soft colored glow halo behind larger stars
          if (mr > 6.5) {
            const g = c.createRadialGradient(0, 0, 0.5, 0, 0, mr * 1.35 * sc);
            g.addColorStop(0, p.col!);
            g.addColorStop(1, 'rgba(255, 255, 255, 0)');
            c.fillStyle = g;
            c.globalAlpha = env * 0.38;
            c.beginPath();
            c.arc(0, 0, mr * 1.35 * sc, 0, Math.PI * 2);
            c.fill();
            c.globalAlpha = Math.pow(env, 0.7);
          }
          c.rotate(p.rot!);
          c.fillStyle = p.col!;
          drawStar4(c, 0, 0, mr * sc, mr * 0.24 * sc);
          c.fill();
          // Secondary diagonal cross glints for hero sparkles
          if (mr > 7.5) {
            c.rotate(Math.PI / 4);
            c.globalAlpha = Math.pow(env, 0.7) * 0.65;
            drawStar4(c, 0, 0, mr * 0.52 * sc, mr * 0.14 * sc);
            c.fill();
            c.rotate(-Math.PI / 4);
            c.globalAlpha = Math.pow(env, 0.7);
          }
          c.fillStyle = '#ffffff';
          drawStar4(c, 0, 0, mr * 0.45 * sc, mr * 0.13 * sc);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'popper') {
    // Festive striped party popper cone recoiling at the checkbox as it fires!
    addP({
      life: 0.78,
      draw(c, _p, t) {
        const kick = t < 0.14 ? Math.sin((t / 0.14) * Math.PI) * 5 : 0;
        const alpha = t < 0.62 ? 1 : (1 - t) / 0.38;
        c.globalAlpha = alpha;
        c.save();
        c.translate(x - 3 - kick * 0.7, y + 3 + kick * 0.7);
        c.rotate(-0.68);
        // Striped gold & crimson popper cone
        c.beginPath();
        c.moveTo(-10, 0);
        c.lineTo(6, -6.5);
        c.lineTo(6, 6.5);
        c.closePath();
        const cg = c.createLinearGradient(-10, 0, 6, 0);
        cg.addColorStop(0, '#f59f00');
        cg.addColorStop(0.5, '#ffd43b');
        cg.addColorStop(1, '#f08c00');
        c.fillStyle = cg;
        c.fill();
        c.save();
        c.clip();
        c.fillStyle = '#e03131';
        for (const sx of [-5, 0.5]) {
          c.fillRect(sx, -8, 2.6, 16);
        }
        c.restore();
        c.strokeStyle = '#9c3608';
        c.lineWidth = 0.9;
        c.stroke();
        // Open mouth ellipse
        c.fillStyle = '#7c2d12';
        c.beginPath();
        c.ellipse(6, 0, 1.8, 6.4, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
      },
    });
    // Confetti squares, foil dots & gold stars bursting from cone mouth
    for (let i = 0; i < 18; i++) {
      const a = rnd(-1.18, -0.14);
      const sp = rnd(105, 240);
      const isStar = i % 4 === 0;
      addP({
        life: rnd(0.82, 1.12),
        x: x + 3,
        y: y - 3,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        col: pick([...vibrant, '#ffd43b']),
        r: rnd(2.4, 4.4),
        rot: rnd(0, 6.28),
        spin: rnd(-9, 9),
        update(p, dt) {
          p.vx! *= Math.pow(0.14, dt);
          p.vy = p.vy! * Math.pow(0.22, dt) + 185 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = t < 0.68 ? 1 : (1 - t) / 0.32;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          c.fillStyle = p.col!;
          if (isStar) {
            drawStar4(c, 0, 0, p.r! * 1.1, p.r! * 0.4);
            c.fill();
          } else {
            c.scale(1, Math.max(0.2, Math.abs(Math.cos(t * 14 + i))));
            c.fillRect(-p.r!, -p.r! * 0.55, p.r! * 2, p.r! * 1.1);
          }
        },
      });
    }
    // 5 curly party streamers unrolling in corkscrew waves
    for (let i = 0; i < 5; i++) {
      const a = rnd(-1.1, -0.18);
      const sp = rnd(135, 210);
      addP({
        life: 0.96,
        x: x + 3,
        y: y - 3,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        col: pick(vibrant),
        ph: rnd(0, 6.28),
        pts: [[x + 3, y - 3]],
        update(p, dt) {
          p.vx! *= Math.pow(0.18, dt);
          p.vy = p.vy! * Math.pow(0.24, dt) + 130 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
          p.pts!.push([p.x!, p.y!]);
          if (p.pts!.length > 13) p.pts!.shift();
        },
        draw(c, p, t) {
          if (p.pts!.length < 2) return;
          c.globalAlpha = t < 0.65 ? 0.96 : (1 - t) / 0.35;
          c.strokeStyle = p.col!;
          c.lineWidth = 2.4;
          c.lineCap = 'round';
          c.beginPath();
          p.pts!.forEach((pt, idx) => {
            const w = Math.sin(p.ph! + idx * 0.95 + t * 14) * 3.0;
            if (idx === 0) c.moveTo(pt[0], pt[1]);
            else c.lineTo(pt[0] + w, pt[1]);
          });
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'balloons') {
    const pal = [
      { hi: '#ffc9c9', mid: '#fa5252', dark: '#c92a2a' },
      { hi: '#a5d8ff', mid: '#339af0', dark: '#1864ab' },
      { hi: '#fff3bf', mid: '#fcc419', dark: '#d9480f' },
      { hi: '#d0bfff', mid: '#9775fa', dark: '#5f3dc4' },
      { hi: '#b2f2bb', mid: '#40c057', dark: '#2b8a3e' },
    ] as const;
    for (let i = 0; i < 5; i++) {
      const tone = pal[i % pal.length]!;
      const sp = (i - 2) * 14 + rnd(-3, 3);
      const rise = rnd(66, 98);
      const r = rnd(7.2, 9.6);
      const ph = rnd(0, 6.28);
      addP({
        life: rnd(1.12, 1.42),
        delay: i * 0.05,
        r,
        update(p, _dt, t) {
          p.x = x + sp * Math.min(1, t * 2.1) + Math.sin(ph + t * 6.5) * 6.5;
          p.y = y - rise * (1 - Math.pow(1 - t, 1.5));
        },
        draw(c, p, t) {
          const g = Math.min(1, t / 0.16);
          const tilt = Math.cos(ph + t * 6.5) * 0.14;
          c.globalAlpha = t < 0.78 ? 0.96 : (1 - t) / 0.22;
          c.translate(p.x!, p.y!);
          c.rotate(tilt);
          c.scale(g, g);
          // Curly floating ribbon string
          c.strokeStyle = light ? 'rgba(100,116,139,0.7)' : 'rgba(203,213,225,0.72)';
          c.lineWidth = 0.95;
          c.beginPath();
          c.moveTo(0, p.r! * 1.18);
          c.bezierCurveTo(
            Math.sin(ph + t * 10) * 5, p.r! * 1.9,
            -Math.sin(ph + t * 10) * 5, p.r! * 2.5,
            Math.sin(ph + t * 10) * 2.5, p.r! * 3.1,
          );
          c.stroke();
          // Little tied balloon knot
          c.fillStyle = tone.dark;
          c.beginPath();
          c.moveTo(-2, p.r! * 1.18);
          c.lineTo(2, p.r! * 1.18);
          c.lineTo(0, p.r! * 0.96);
          c.closePath();
          c.fill();
          // 3D shaded glossy balloon body
          const bg = c.createRadialGradient(-p.r! * 0.3, -p.r! * 0.35, 1, 0, 0, p.r! * 1.15);
          bg.addColorStop(0, tone.hi);
          bg.addColorStop(0.45, tone.mid);
          bg.addColorStop(1, tone.dark);
          c.fillStyle = bg;
          c.beginPath();
          c.ellipse(0, 0, p.r! * 0.88, p.r! * 1.06, 0, 0, Math.PI * 2);
          c.fill();
          // Crisp glossy window highlight
          c.fillStyle = 'rgba(255,255,255,0.62)';
          c.beginPath();
          c.ellipse(-p.r! * 0.3, -p.r! * 0.36, p.r! * 0.18, p.r! * 0.34, -0.45, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'hearts') {
    // Warm rosy bloom halo at the checkbox
    addP({
      life: 0.55,
      draw(c, _p, t) {
        const r = 10 + 26 * (1 - Math.pow(1 - t, 2.2));
        c.globalAlpha = (1 - t) * 0.45;
        const g = c.createRadialGradient(x, y, 1, x, y, r);
        g.addColorStop(0, '#ff8787');
        g.addColorStop(0.6, 'rgba(240, 101, 149, 0.35)');
        g.addColorStop(1, 'rgba(240, 101, 149, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      },
    });
    const pal = [
      { hi: '#ffc9c9', main: '#e03131', rim: '#a61e4d' },
      { hi: '#ffdeeb', main: '#e64980', rim: '#9c144e' },
      { hi: '#ffd8a8', main: '#ff6b6b', rim: '#c92a2a' },
      { hi: '#fff3bf', main: '#f06595', rim: '#c2255c' },
    ] as const;
    for (let i = 0; i < 9; i++) {
      const tone = pal[i % pal.length]!;
      const sp = (i - 4) * 8 + rnd(-5, 5);
      const rise = rnd(48, 86);
      const ph = rnd(0, 6.28);
      addP({
        life: rnd(0.92, 1.28),
        delay: i * 0.038,
        sz: rnd(5.2, 8.6),
        update(p, _dt, t) {
          p.x = x + sp * Math.min(1, t * 1.7) + Math.sin(ph + t * 7.5) * 6.5;
          p.y = y - rise * (1 - Math.pow(1 - t, 1.55));
        },
        draw(c, p, t) {
          const pop = t < 0.16 ? 0.3 + 0.85 * (t / 0.16) : t < 0.28 ? 1.15 - 0.15 * ((t - 0.16) / 0.12) : 1;
          c.globalAlpha = t < 0.72 ? 0.96 : (1 - t) / 0.28;
          c.translate(p.x!, p.y!);
          c.rotate(Math.sin(ph + t * 7.5) * 0.22);
          c.scale(pop, pop);
          const hg = c.createRadialGradient(-p.sz! * 0.25, -p.sz! * 0.3, 0.5, 0, 0, p.sz! * 1.1);
          hg.addColorStop(0, tone.hi);
          hg.addColorStop(0.5, tone.main);
          hg.addColorStop(1, tone.rim);
          c.fillStyle = hg;
          drawHeart(c, 0, -p.sz! * 0.6, p.sz!);
          c.fill();
          c.strokeStyle = tone.rim;
          c.lineWidth = 0.6;
          c.stroke();
        },
      });
    }
    return;
  }

  if (id === 'crown') {
    // Sit the crown's base directly on the top edge of the checkbox with zero gap
    const boxTopOffset = (rect.height || 16) / (2 * EFFECT_SCALE);
    const seatBaseY = y - boxTopOffset + 0.6;
    addP({
      life: 0.96,
      draw(c, _p, t) {
        // Regal drop from above with a crisp damped settle bounce right onto the checkbox top
        let lift = 0;
        let tilt = 0;
        if (t < 0.24) {
          const u = t / 0.24;
          lift = (1 - u * u) * 16;
          tilt = (1 - u) * -0.15;
        } else if (t < 0.38) {
          const u = (t - 0.24) / 0.14;
          lift = Math.sin(u * Math.PI) * 3.0;
          tilt = Math.sin(u * Math.PI) * 0.05;
        }
        const alpha = t < 0.74 ? 1 : (1 - t) / 0.26;
        c.globalAlpha = alpha;
        c.translate(x, seatBaseY - lift);
        c.rotate(tilt);

        // Warm royal golden aura once seated
        if (t > 0.2) {
          const halo = Math.sin(Math.min(1, (t - 0.2) / 0.6) * Math.PI) * 0.32;
          const hg = c.createRadialGradient(0, -8, 1, 0, -8, 18);
          hg.addColorStop(0, `rgba(255, 212, 59, ${halo})`);
          hg.addColorStop(1, 'rgba(255, 212, 59, 0)');
          c.fillStyle = hg;
          c.beginPath();
          c.arc(0, -8, 18, 0, Math.PI * 2);
          c.fill();
        }

        // Plush royal crimson velvet cap tucked inside the golden arches
        const capG = c.createRadialGradient(-2, -10, 1, 0, -6, 12);
        capG.addColorStop(0, '#c92a2a');
        capG.addColorStop(1, '#5c0b1e');
        c.fillStyle = capG;
        c.beginPath();
        c.ellipse(0, -5.5, 9.2, 6.2, 0, Math.PI, 0);
        c.closePath();
        c.fill();

        // Rich shaded 5-prong imperial gold crown body (base rests at local y = 0)
        const grad = c.createLinearGradient(-12, -16, 12, 0);
        grad.addColorStop(0, '#fff3bf');
        grad.addColorStop(0.28, '#ffd43b');
        grad.addColorStop(0.65, '#f59f00');
        grad.addColorStop(1, '#d9480f');
        c.fillStyle = grad;
        c.strokeStyle = '#9c3608';
        c.lineWidth = 1.15;
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(-10.2, 0);
        c.quadraticCurveTo(-11.4, -6.5, -12.4, -12.6);
        c.quadraticCurveTo(-8.2, -9.2, -6.4, -6.4);
        c.quadraticCurveTo(-5.8, -11.2, -5.0, -14.2);
        c.quadraticCurveTo(-2.4, -10.5, -1.8, -7.2);
        c.lineTo(0, -16.8);
        c.lineTo(1.8, -7.2);
        c.quadraticCurveTo(2.4, -10.5, 5.0, -14.2);
        c.quadraticCurveTo(5.8, -11.2, 6.4, -6.4);
        c.quadraticCurveTo(8.2, -9.2, 12.4, -12.6);
        c.quadraticCurveTo(11.4, -6.5, 10.2, 0);
        c.closePath();
        c.fill();
        c.stroke();

        // Subtle gold specular ridge along center prong
        c.strokeStyle = 'rgba(255, 251, 235, 0.72)';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(-0.4, -14.5);
        c.lineTo(-0.4, -4.4);
        c.stroke();

        // Sculpted bottom rim band with bevel highlight
        const bandG = c.createLinearGradient(-10, -3.5, 10, 0);
        bandG.addColorStop(0, '#f08c00');
        bandG.addColorStop(0.5, '#ffd43b');
        bandG.addColorStop(1, '#c95a00');
        c.fillStyle = bandG;
        c.strokeStyle = '#9c3608';
        c.lineWidth = 0.9;
        c.beginPath();
        c.roundRect(-10.4, -3.6, 20.8, 3.6, 1.4);
        c.fill();
        c.stroke();

        // Faceted royal jewels (center ruby, sapphire & emerald flankers)
        const drawGem = (gx: number, gy: number, r: number, col: string, hi: string) => {
          c.fillStyle = col;
          c.strokeStyle = '#7c2d12';
          c.lineWidth = 0.6;
          c.beginPath();
          c.arc(gx, gy, r, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = hi;
          c.beginPath();
          c.arc(gx - r * 0.32, gy - r * 0.32, r * 0.34, 0, Math.PI * 2);
          c.fill();
        };
        drawGem(0, -1.8, 1.85, '#e03131', '#ffc9c9');
        drawGem(-5.4, -1.8, 1.35, '#1971c2', '#a5d8ff');
        drawGem(5.4, -1.8, 1.35, '#1971c2', '#a5d8ff');
        drawGem(-8.6, -1.8, 0.95, '#2f9e44', '#b2f2bb');
        drawGem(8.6, -1.8, 0.95, '#2f9e44', '#b2f2bb');

        // Luminous pearls crowning the 5 finials
        for (const [px, py, pr] of [[-12.4, -13.1, 1.45], [-5.0, -14.7, 1.3], [0, -17.4, 1.7], [5.0, -14.7, 1.3], [12.4, -13.1, 1.45]] as const) {
          c.fillStyle = '#fff9db';
          c.strokeStyle = '#c97a00';
          c.lineWidth = 0.65;
          c.beginPath();
          c.arc(px, py, pr, 0, Math.PI * 2);
          c.fill();
          c.stroke();
        }

        // Crisp twin sparkle glints once seated
        if (t > 0.26 && t < 0.78) {
          const gt = (t - 0.26) / 0.52;
          const s = Math.sin(gt * Math.PI);
          c.fillStyle = '#ffffff';
          drawStar4(c, 5.8, -15.6, 4.4 * s, 1.15);
          c.fill();
          if (gt > 0.22) {
            const s2 = Math.sin(((gt - 0.22) / 0.78) * Math.PI);
            drawStar4(c, -8.5, -13.2, 3.0 * s2, 0.85);
            c.fill();
          }
        }
      },
    });
    return;
  }

  if (id === 'curtain') {
    const leftEdge = x + 8;
    const stageW = Math.max(42, Math.min(rowWidth, 160));
    const stageTop = y - 10;
    const stageH = 19;
    addP({
      life: 1.0,
      draw(c, _p, t) {
        // Dramatic sweep closed, brief hold, then smooth theatrical parting
        const ease = (u: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 2.4);
        const sweep =
          t < 0.34 ? ease(t / 0.34)
            : t < 0.5 ? 1
              : 1 - ease((t - 0.5) / 0.5);
        const alpha = t < 0.8 ? 0.96 : (1 - t) / 0.2;
        const half = stageW * 0.505 * sweep;
        const pull = (1 - sweep) * 4.2;
        c.globalAlpha = alpha;

        // Warm golden stage spotlight behind the parting curtains
        const spotAlpha = (1 - sweep * 0.65) * 0.32;
        if (spotAlpha > 0.02) {
          const grad = c.createRadialGradient(
            leftEdge + stageW * 0.5,
            stageTop + stageH * 0.48,
            1.5,
            leftEdge + stageW * 0.5,
            stageTop + stageH * 0.5,
            stageW * 0.5,
          );
          grad.addColorStop(0, `rgba(255, 224, 102, ${spotAlpha})`);
          grad.addColorStop(1, 'rgba(255, 224, 102, 0)');
          c.fillStyle = grad;
          c.fillRect(leftEdge, stageTop, stageW, stageH);
        }

        const drawDrape = (isRight: boolean) => {
          if (half < 1.5) return;
          const anchorX = isRight ? leftEdge + stageW : leftEdge;
          const dir = isRight ? -1 : 1;
          const innerTop = anchorX + dir * half;
          const waistX = anchorX + dir * Math.max(2, half - pull * 0.85);
          const innerBot = anchorX + dir * Math.max(2, half - pull * 0.35);

          c.save();
          c.beginPath();
          c.moveTo(anchorX, stageTop);
          c.lineTo(innerTop, stageTop);
          c.quadraticCurveTo(waistX, stageTop + stageH * 0.58, innerBot, stageTop + stageH);
          c.lineTo(anchorX, stageTop + stageH);
          c.closePath();

          // Deep velvet gradient
          const dg = c.createLinearGradient(anchorX, stageTop, innerTop, stageTop);
          dg.addColorStop(0, light ? '#7a0f2c' : '#8b1433');
          dg.addColorStop(0.55, light ? '#b81d46' : '#d6336c');
          dg.addColorStop(1, light ? '#941436' : '#a61e4d');
          c.fillStyle = dg;
          c.fill();

          // Vertical velvet pleats clipped to drape silhouette
          c.clip();
          const pleats = Math.max(3, Math.round(half / 7.5));
          for (let i = 1; i < pleats; i++) {
            const frac = i / pleats;
            const px = anchorX + dir * half * frac;
            c.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(25,0,10,0.34)';
            c.lineWidth = 1.6;
            c.beginPath();
            c.moveTo(px, stageTop);
            c.quadraticCurveTo(px - dir * pull * frac * 0.7, stageTop + stageH * 0.58, px - dir * pull * frac * 0.25, stageTop + stageH);
            c.stroke();
          }
          c.restore();

          // Shimmering gold hem edge & tieback tassel
          c.strokeStyle = '#ffd43b';
          c.lineWidth = 1.4;
          c.beginPath();
          c.moveTo(innerTop, stageTop);
          c.quadraticCurveTo(waistX, stageTop + stageH * 0.58, innerBot, stageTop + stageH);
          c.stroke();

          if (half > 7) {
            const ty = stageTop + stageH * 0.62;
            c.strokeStyle = '#fcc419';
            c.lineWidth = 1.15;
            c.beginPath();
            c.moveTo(anchorX, ty - 1.4);
            c.quadraticCurveTo((anchorX + waistX) * 0.5, ty + 1.6, waistX, ty);
            c.stroke();
            c.fillStyle = '#fab005';
            c.beginPath();
            c.arc(waistX, ty + 1.4, 1.7, 0, Math.PI * 2);
            c.fill();
          }
        };

        drawDrape(false);
        drawDrape(true);

        // Scalloped crimson & gold valance across the top rod
        const scallops = Math.max(4, Math.round(stageW / 18));
        const sw = stageW / scallops;
        c.fillStyle = light ? '#6a0d26' : '#7a102d';
        c.beginPath();
        c.moveTo(leftEdge, stageTop - 1);
        c.lineTo(leftEdge + stageW, stageTop - 1);
        c.lineTo(leftEdge + stageW, stageTop + 1.6);
        for (let i = scallops - 1; i >= 0; i--) {
          c.quadraticCurveTo(leftEdge + (i + 0.5) * sw, stageTop + 4.8, leftEdge + i * sw, stageTop + 1.6);
        }
        c.closePath();
        c.fill();
        c.strokeStyle = '#ffd43b';
        c.lineWidth = 1;
        c.beginPath();
        for (let i = 0; i < scallops; i++) {
          c.moveTo(leftEdge + i * sw, stageTop + 1.6);
          c.quadraticCurveTo(leftEdge + (i + 0.5) * sw, stageTop + 4.8, leftEdge + (i + 1) * sw, stageTop + 1.6);
        }
        c.stroke();
      },
    });
    // Subtle golden sparkle motes as the curtain parts
    for (let i = 0; i < 5; i++) {
      const sx = leftEdge + stageW * rnd(0.2, 0.8);
      const sy = y + rnd(-5, 5);
      addP({
        life: 0.42,
        delay: 0.35 + i * 0.05,
        draw(c, _p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.9;
          c.fillStyle = '#ffe066';
          drawStar4(c, sx, sy - t * 6, 2.5 * Math.sin(t * Math.PI), 0.9);
          c.fill();
        },
      });
    }
    return;
  }

  if (id === 'ribbon') {
    const span = Math.max(24, Math.min(rowWidth - 8, 280));
    const ribbons: { main: string; hi: string; sgn: number }[] = [
      { main: light ? '#d6336c' : '#f06595', hi: '#ffdeeb', sgn: 1 },
      { main: light ? '#f59f00' : '#ffd43b', hi: '#fff9db', sgn: -1 },
    ];
    addP({
      life: 0.92,
      draw(c, _p, t) {
        const head = Math.min(1, t / 0.45);
        const tail = Math.max(0, (t - 0.28) / 0.72);
        const alpha = t < 0.72 ? 0.96 : (1 - t) / 0.28;
        c.globalAlpha = alpha;
        // Draw intertwined satin ribbons with glossy specular center ridge
        for (const r of ribbons) {
          for (const [col, lw] of [[r.main, 4.4], [r.hi, 1.3]] as const) {
            c.strokeStyle = col;
            c.lineWidth = lw;
            c.lineCap = 'round';
            c.beginPath();
            let started = false;
            for (let i = 0; i <= 40; i++) {
              const f = i / 40;
              if (f < tail || f > head) continue;
              const px = x + 6 + span * f;
              const py = y + Math.sin(f * 15 - t * 11) * 8.5 * r.sgn;
              if (!started) {
                c.moveTo(px, py);
                started = true;
              } else c.lineTo(px, py);
            }
            c.stroke();
          }
        }
        // Bright sparkle stars trailing the ribbon tips
        if (head < 0.98) {
          const hx = x + 6 + span * head;
          c.fillStyle = '#fff9db';
          drawStar4(c, hx, y + Math.sin(head * 15 - t * 11) * 8.5, 4.2, 1.2);
          c.fill();
        }
      },
    });
    return;
  }

  // Peppermint swirl: glossy 3D wrapped peppermint candy spinning over the checkbox with crinkled wrapper twists!
  if (id === 'candyCane') {
    addP({
      life: 0.96,
      draw(c, _p, t) {
        const pop = t < 0.18 ? 0.35 + 0.78 * (t / 0.18) : t < 0.28 ? 1.13 - 0.13 * ((t - 0.18) / 0.1) : 1;
        const alpha = t < 0.74 ? 0.98 : (1 - t) / 0.26 * 0.98;
        const r = 12.5 * pop;
        c.globalAlpha = alpha;
        c.save();
        c.translate(x, y - 5 * t);
        c.rotate(t * Math.PI * 3.2);

        // Translucent crinkled cellophane wrapper ends on left & right
        for (const sgn of [-1, 1] as const) {
          c.fillStyle = light ? 'rgba(226, 232, 240, 0.78)' : 'rgba(248, 250, 252, 0.45)';
          c.strokeStyle = light ? '#94a3b8' : '#e2e8f0';
          c.lineWidth = 0.8;
          c.beginPath();
          c.moveTo(sgn * (r - 1), -2.5);
          c.lineTo(sgn * (r + 7.5), -6.2);
          c.lineTo(sgn * (r + 6), 0);
          c.lineTo(sgn * (r + 7.5), 6.2);
          c.lineTo(sgn * (r - 1), 2.5);
          c.closePath();
          c.fill();
          c.stroke();
        }

        // White candy body clipped for clean spiral swirls
        c.save();
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.fillStyle = '#ffffff';
        c.fill();
        c.clip();
        c.fillStyle = '#dc2626';
        for (let i = 0; i < 6; i++) {
          c.save();
          c.rotate((i / 6) * Math.PI * 2);
          c.beginPath();
          c.moveTo(0, 0);
          c.quadraticCurveTo(r * 0.6, -r * 0.3, r, -r * 0.05);
          c.arc(0, 0, r, -0.05, 0.46);
          c.quadraticCurveTo(r * 0.5, r * 0.15, 0, 0);
          c.fill();
          c.restore();
        }
        // Glossy hard-candy dome shine
        const sheen = c.createRadialGradient(-r * 0.3, -r * 0.32, 0.8, 0, 0, r);
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0.75)');
        sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
        sheen.addColorStop(1, 'rgba(127, 29, 29, 0.25)');
        c.fillStyle = sheen;
        c.fillRect(-r, -r, r * 2, r * 2);
        c.restore();

        c.strokeStyle = '#991b1b';
        c.lineWidth = 1.05;
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.stroke();
        c.restore();
      },
    });
    return;
  }

  // Stranger Things lights: sagging dark wire catenary + vintage glowing C9 holiday bulbs in brass sockets flickering brightly
  if (id === 'fairyLights') {
    const span = Math.max(28, Math.min(rowWidth - 8, 260));
    const bulbs = Math.max(6, Math.min(9, Math.round(span / 20)));
    const bCols = ['#ef4444', '#facc15', '#38bdf8', '#22c55e', '#f472b6'];
    const wireY = (f: number) => y - 10 + Math.sin(f * Math.PI) * 5.5;
    // Sagging dark holiday wire string
    addP({
      life: 1.12,
      draw(c, _p, t) {
        c.globalAlpha = t < 0.78 ? 0.85 : (1 - t) / 0.22 * 0.85;
        c.strokeStyle = light ? '#1e293b' : '#94a3b8';
        c.lineWidth = 1.35;
        c.beginPath();
        for (let s = 0; s <= 24; s++) {
          const f = s / 24;
          const wx = x + 6 + f * span;
          if (s === 0) c.moveTo(wx, wireY(f));
          else c.lineTo(wx, wireY(f));
        }
        c.stroke();
      },
    });
    for (let i = 0; i < bulbs; i++) {
      const f = (i + 0.5) / bulbs;
      const bx = x + 6 + f * span;
      const wy = wireY(f);
      const col = bCols[i % bCols.length]!;
      addP({
        life: 1.05,
        delay: i * 0.045,
        draw(c, _p, t) {
          const fade = t < 0.76 ? 1 : (1 - t) / 0.24;
          const flick = Math.sin(t * 24 + i * 1.9) > -0.35 ? 1 : 0.3;
          c.globalAlpha = fade;
          // Dark green/brass screw socket hanging from wire
          c.fillStyle = '#334155';
          c.fillRect(bx - 1.6, wy - 0.5, 3.2, 2.8);
          // Warm luminous bulb halo
          const glowR = 10.5 * (0.65 + flick * 0.45);
          const g = c.createRadialGradient(bx, wy + 6, 0.5, bx, wy + 6, glowR);
          g.addColorStop(0, `rgba(255, 255, 255, ${0.9 * flick})`);
          g.addColorStop(0.35, col + (flick > 0.5 ? 'cc' : '44'));
          g.addColorStop(1, 'rgba(255, 255, 255, 0)');
          c.fillStyle = g;
          c.beginPath();
          c.arc(bx, wy + 6, glowR, 0, Math.PI * 2);
          c.fill();
          // Vintage teardrop C9 glass bulb silhouette + bright inner filament dot
          c.fillStyle = col;
          c.strokeStyle = 'rgba(15, 23, 42, 0.35)';
          c.lineWidth = 0.6;
          c.beginPath();
          c.moveTo(bx - 1.5, wy + 2.2);
          c.bezierCurveTo(bx - 3.6, wy + 5.2, bx - 2.6, wy + 9.4, bx, wy + 10.2);
          c.bezierCurveTo(bx + 2.6, wy + 9.4, bx + 3.6, wy + 5.2, bx + 1.5, wy + 2.2);
          c.closePath();
          c.fill();
          c.stroke();
          if (flick > 0.5) {
            c.fillStyle = '#ffffff';
            c.beginPath();
            c.arc(bx - 0.6, wy + 5.6, 1.15, 0, Math.PI * 2);
            c.fill();
          }
        },
      });
    }
    return;
  }

  // Krusty Krab: shiny SpongeBob spatula flipping a detailed juicy Krabby Patty high into a 360-degree somersault!
  if (id === 'pattyFlip') {
    addP({
      life: 1.04,
      draw(c, _p, t) {
        const arc = Math.sin(t * Math.PI);
        const by = y - 4 - 44 * arc;
        const rot = t * Math.PI * 2;
        const alpha = t < 0.8 ? 1 : (1 - t) / 0.2;
        c.globalAlpha = alpha;

        // Chrome slotted spatula flicking upward underneath at takeoff (0..0.38)
        if (t < 0.38) {
          const st = t / 0.38;
          const flick = Math.sin(st * Math.PI) * -0.55;
          c.save();
          c.globalAlpha = t < 0.24 ? 1 : (0.38 - t) / 0.14;
          c.translate(x + 2, y + 6);
          c.rotate(flick);
          c.fillStyle = '#cbd5e1';
          c.strokeStyle = '#475569';
          c.lineWidth = 0.85;
          c.beginPath();
          c.roundRect(-8, -2, 16, 4.5, 1.2);
          c.fill();
          c.stroke();
          // Handle shaft
          c.strokeStyle = '#64748b';
          c.lineWidth = 1.8;
          c.beginPath();
          c.moveTo(8, 0.2);
          c.lineTo(18, 2.2);
          c.stroke();
          c.restore();
        }

        // Detailed juicy Krabby Patty doing a crisp mid-air 360 flip!
        c.save();
        c.translate(x + 6 * t, by);
        c.rotate(rot);
        // Toasted bottom bun
        c.fillStyle = '#e8a855';
        c.strokeStyle = '#92400e';
        c.lineWidth = 0.8;
        c.beginPath();
        c.roundRect(-10, 3.2, 20, 4.2, [1, 1, 3, 3]);
        c.fill();
        c.stroke();
        // Thick seared Krabby patty
        c.fillStyle = '#6b3e26';
        c.beginPath();
        c.roundRect(-10.8, 0.2, 21.6, 3.4, 1.4);
        c.fill();
        c.stroke();
        // Melted yellow cheddar slice dripping down
        c.fillStyle = '#facc15';
        c.beginPath();
        c.moveTo(-10.2, 0.4);
        c.lineTo(10.2, 0.4);
        c.lineTo(7.5, 2.4);
        c.lineTo(3.5, 0.9);
        c.lineTo(-1, 3.2);
        c.lineTo(-6, 1.1);
        c.closePath();
        c.fill();
        // Crisp ruffled green lettuce
        c.strokeStyle = '#40c057';
        c.lineWidth = 2.0;
        c.beginPath();
        c.moveTo(-10.5, -0.4);
        c.quadraticCurveTo(-7, -2.2, -3.5, -0.4);
        c.quadraticCurveTo(0, -2.2, 3.5, -0.4);
        c.quadraticCurveTo(7, -2.2, 10.5, -0.4);
        c.stroke();
        // Juicy crimson tomato slice
        c.fillStyle = '#e03131';
        c.beginPath();
        c.roundRect(-8.8, -2.8, 17.6, 2.0, 0.8);
        c.fill();
        // Golden glazed sesame dome top bun
        const bunG = c.createRadialGradient(-3, -6.5, 1, 0, -3.5, 11);
        bunG.addColorStop(0, '#ffe8a3');
        bunG.addColorStop(0.55, '#f0b868');
        bunG.addColorStop(1, '#c87d2e');
        c.fillStyle = bunG;
        c.strokeStyle = '#92400e';
        c.lineWidth = 0.85;
        c.beginPath();
        c.arc(0, -2.6, 10.2, Math.PI, 0);
        c.closePath();
        c.fill();
        c.stroke();
        // Sesame seeds
        c.fillStyle = '#fff9db';
        for (const [sx, sy] of [[-4.8, -7.2], [-1.5, -9.2], [2.4, -8.8], [5.4, -6.5], [0.4, -6.2]] as const) {
          c.beginPath();
          c.ellipse(sx, sy, 1.1, 0.65, 0.25, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
      },
    });
    return;
  }
}
