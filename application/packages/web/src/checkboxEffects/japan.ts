import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import {
  addP,
  trace,
  rnd,
  drawStar4,
  shakeElement,
  recoilCheckbox,
  smokeSwapCheckbox,
  type EffectContext,
} from './engine';
import { accents, smoothStep } from './motion';

export function playJapanEffect(id: CheckboxEffectId, ctx: EffectContext): void {
  const fx = accents(ctx);
  const { x, y, opts, rowWidth, textStart, light } = ctx;

  // 1. Akira bike slide: Kaneda's red cyberpunk motorcycle blasting out of the checkbox into the iconic sideways power-drift with twin plasma tail-light streaks!
  if (id === 'akiraSlide') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(24, Math.min(rowWidth - 20, 240));
    let drifted = false;

    addP({
      life: 1.12,
      trail: [],
      draw(c, p, t) {
        if (!drifted && t >= 0.42) {
          drifted = true;
          shakeElement(opts.rowEl);
        }
        const alpha = smoothStep(1 - t, 0.2);
        // Fast launch across row, then hard sideways Neo-Tokyo brake drift slowing to a heroic stop
        const u = t < 0.42 ? (t / 0.42) * 0.72 : 0.72 + (1 - Math.pow(1 - Math.min(1, (t - 0.42) / 0.44), 2.8)) * 0.28;
        const bx = x + 6 + u * span;
        const driftPhase = t < 0.36 ? 0 : Math.min(1, (t - 0.36) / 0.22);
        const by = y + Math.sin(driftPhase * Math.PI * 0.5) * 2.0;
        const lean = -0.17 * smoothStep(driftPhase, 1) + 0.1 * smoothStep(t - 0.58, 0.22);

        trace(p, bx, by, 34);

        c.save();
        c.globalAlpha = smoothStep(t, 0.095) * alpha;

        // Dual iconic Akira glowing crimson plasma tail-light ribbons curving behind the bike!
        const tr = p.trail!;
        if (tr.length > 2) {
          c.lineCap = 'round';
          c.lineJoin = 'round';
          for (const offsetY of [-4.5, 2.2]) {
            // Wide soft neon red bloom
            c.strokeStyle = 'rgba(239, 68, 68, 0.35)';
            c.lineWidth = 4.6;
            c.beginPath();
            for (let i = 0; i < tr.length; i++) {
              const [tx, ty] = tr[i]!;
              if (i === 0) c.moveTo(tx - 6, ty + offsetY);
              else c.lineTo(tx - 6, ty + offsetY);
            }
            c.stroke();
            // Saturated laser-red stream
            c.strokeStyle = '#ef4444';
            c.lineWidth = 2.0;
            c.stroke();
            // White-hot plasma filament core
            c.strokeStyle = '#fecaca';
            c.lineWidth = 0.75;
            c.stroke();
          }
        }

        // Anime horizontal speed lines during the brake drift
        if (driftPhase > 0.1 && t < 0.85) {
          c.strokeStyle = light ? 'rgba(15, 23, 42, 0.25)' : 'rgba(248, 250, 252, 0.35)';
          c.lineWidth = 0.9;
          for (let s = 0; s < 4; s++) {
            const sy = y - 10 + s * 6.5;
            const sx0 = bx - 22 - s * 10;
            c.beginPath();
            c.moveTo(sx0, sy);
            c.lineTo(sx0 - 18, sy);
            c.stroke();
          }
        }

        // Kaneda's sleek crimson futuristic motorcycle silhouette
        c.save();
        c.translate(bx, by);
        c.rotate(lean);

        // Tire drift smoke curl billowing from rear wheel
        if (driftPhase > 0.25) {
          c.fillStyle = light ? 'rgba(100, 116, 139, 0.38)' : 'rgba(226, 232, 240, 0.35)';
          for (let k = 0; k < 3; k++) {
            const r = Math.max(0.5, (2.6 + k * 1.4) * driftPhase);
            c.beginPath();
            c.arc(-11 - k * 4.2, 4.2 - k * 1.4, r, 0, Math.PI * 2);
            c.fill();
          }
        }

        // Chunky futuristic tires with alloy rims
        for (const wx of [-8.2, 8.8]) {
          c.fillStyle = '#09090b';
          c.beginPath();
          c.arc(wx, 3.6, 3.7, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#94a3b8';
          c.beginPath();
          c.arc(wx, 3.6, 1.8, 0, Math.PI * 2);
          c.fill();
        }

        // Iconic low-slung glossy crimson aerodynamic fairing body
        const bg = c.createLinearGradient(-12, -7, 12, 4);
        bg.addColorStop(0, '#dc2626');
        bg.addColorStop(0.55, '#ef4444');
        bg.addColorStop(1, '#991b1b');
        c.fillStyle = bg;
        c.strokeStyle = '#450a0a';
        c.lineWidth = 0.85;
        c.beginPath();
        c.moveTo(-11.5, 1.8);
        c.lineTo(-9.2, -4.6);
        c.lineTo(-1.5, -3.5);
        c.lineTo(4.2, -6.5);
        c.lineTo(12.2, -1.2);
        c.lineTo(11.5, 3.2);
        c.lineTo(-10.5, 3.4);
        c.closePath();
        c.fill();
        c.stroke();

        // Tinted cyan windshield canopy + tiny white/yellow racing decals
        c.fillStyle = '#38bdf8';
        c.beginPath();
        c.moveTo(3.8, -6.1);
        c.lineTo(9.4, -2.5);
        c.lineTo(4.8, -2.4);
        c.closePath();
        c.fill();
        c.fillStyle = '#facc15';
        c.fillRect(-5.8, -1.8, 3.2, 1.4);
        c.fillStyle = '#ffffff';
        c.fillRect(-1.5, -1.8, 2.2, 1.4);

        // Rider jacket silhouette leaning hard into the turn!
        c.fillStyle = '#b91c1c';
        c.beginPath();
        c.arc(-3.2, -6.5, 2.8, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#18181b';
        c.beginPath();
        c.arc(-2.5, -8.8, 2.1, 0, Math.PI * 2);
        c.fill();

        // Blazing yellow-white headlight cone
        c.fillStyle = 'rgba(254, 249, 195, 0.7)';
        c.beginPath();
        c.moveTo(12.0, -1.2);
        c.lineTo(22.0, -4.5);
        c.lineTo(22.0, 2.8);
        c.closePath();
        c.fill();
        c.restore();
        c.restore();
      },
    });

    // White-gold skid sparks spraying sharply off the rear wheel during the Akira brake slide!
    for (let i = 0; i < 16; i++) {
      const spX = x + 6 + span * (0.72 + (i / 15) * 0.25);
      addP({
        life: rnd(0.28, 0.48),
        delay: 0.4 + (i / 15) * 0.32,
        x: spX - 8,
        y: y + 5,
        vx: rnd(-85, -24),
        vy: rnd(-48, -10),
        col: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#fde047' : '#fb923c',
        update(p, dt) {
          p.px = p.x;
          p.py = p.y;
          p.vy! += 110 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = 1 - t;
          c.strokeStyle = p.col!;
          c.lineWidth = 1.4 * (1 - t * 0.4);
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

  // 2. Samurai flash cut (iaijutsu): brief midnight ink flash, razor-sharp steel katana slice across checkbox & text, followed by drifting sakura petals!
  if (id === 'katanaSlash') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(24, Math.min(rowWidth - 10, 245));
    let struck = false;

    fx.shine('ice', 0.18, x + span + 10, y - 4, 7.4, 0.22);
    addP({
      life: 1.06,
      draw(c, _p, t) {
        if (!struck && t >= 0.16) {
          struck = true;
          shakeElement(opts.rowEl);
        }
        // Brief dramatic tapered sumi-indigo ink flash framing the slash (no hard rectangle edges!)
        if (t < 0.42) {
          const darkEnv = Math.sin((t / 0.42) * Math.PI);
          c.save();
          c.globalAlpha = darkEnv * (light ? 0.28 : 0.48);
          const dg = c.createLinearGradient(x - 8, y, x + span + 6, y);
          dg.addColorStop(0, 'rgba(15, 23, 42, 0)');
          dg.addColorStop(0.22, '#0f172a');
          dg.addColorStop(0.78, '#0f172a');
          dg.addColorStop(1, 'rgba(15, 23, 42, 0)');
          c.fillStyle = dg;
          const midX = x + span * 0.5;
          c.beginPath();
          c.moveTo(x - 8, y + 3);
          c.quadraticCurveTo(midX, y - 14, x + span + 6, y - 3);
          c.quadraticCurveTo(midX, y + 14, x - 8, y + 3);
          c.closePath();
          c.fill();
          c.restore();
        }

        // Curved gleaming cold-steel iaijutsu draw arc right over the checkbox (0..0.34)
        if (t < 0.36) {
          const at = t / 0.36;
          c.save();
          c.globalAlpha = Math.sin(at * Math.PI) * 0.92;
          c.strokeStyle = '#e0f2fe';
          c.lineWidth = Math.max(0.6, 3.4 * (1 - at));
          c.lineCap = 'round';
          c.beginPath();
          c.arc(x + 2, y + 6, 17, -Math.PI * 0.85, -Math.PI * 0.85 + at * Math.PI * 0.95);
          c.stroke();
          c.restore();
        }

        // Razor-thin horizontal flash cut slicing cleanly from checkbox right across the entire task text!
        if (t >= 0.12 && t < 0.88) {
          const st = Math.min(1, (t - 0.12) / 0.14);
          const fade = t < 0.5 ? 1 : Math.max(0, 1 - (t - 0.5) / 0.38);
          const endX = x - 8 + (span + 22) * st;
          const startY = y + 3.5;
          const endY = y - 3.5 * st;

          c.save();
          c.globalAlpha = fade;
          // Outer ice-blue steel energy aura
          c.strokeStyle = light ? 'rgba(14, 116, 144, 0.45)' : 'rgba(56, 189, 248, 0.55)';
          c.lineWidth = Math.max(0.5, 5.2 * fade);
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(x - 8, startY);
          c.lineTo(endX, endY);
          c.stroke();

          // Blinding razor-white steel slice core tapering sharp at both tips
          c.fillStyle = '#ffffff';
          const midX = (x - 8 + endX) * 0.5;
          const midY = (startY + endY) * 0.5;
          const halfH = Math.max(0.3, 1.9 * fade);
          c.beginPath();
          c.moveTo(x - 10, startY);
          c.quadraticCurveTo(midX, midY - halfH, endX + 4, endY);
          c.quadraticCurveTo(midX, midY + halfH, x - 10, startY);
          c.closePath();
          c.fill();

          // Heroic tsuba steel glint star bursting at the blade tip!
          if (t < 0.56) {
            const gl = Math.sin(Math.min(1, (t - 0.12) / 0.44) * Math.PI);
            c.fillStyle = '#e0f2fe';
            drawStar4(c, endX, endY, Math.max(0.4, 12 * gl), 2.1 * gl);
            c.fill();
            c.fillStyle = '#ffffff';
            drawStar4(c, endX, endY, Math.max(0.3, 7 * gl), 1.1 * gl);
            c.fill();
          }
          c.restore();
        }
      },
    });

    // Delicate blush sakura petals sliced loose & drifting lazily along the cut line
    for (let i = 0; i < 10; i++) {
      const px0 = x + 6 + (i / 9) * span;
      const py0 = y + rnd(-6, 4);
      addP({
        life: rnd(0.68, 1.02),
        delay: 0.2 + i * 0.025,
        x: px0,
        y: py0,
        vx: rnd(8, 28),
        vy: rnd(6, 20),
        rot: rnd(0, Math.PI * 2),
        spin: rnd(-4.5, 4.5),
        ph: rnd(0, Math.PI * 2),
        update(p, dt, t) {
          p.x! += (p.vx! + Math.sin(t * 7 + p.ph!) * 14) * dt;
          p.y! += p.vy! * dt;
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.92;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          c.scale(1, 0.55 + 0.45 * Math.abs(Math.cos(t * 8 + p.ph!)));
          c.fillStyle = i % 2 === 0 ? '#fbcfe8' : '#f472b6';
          c.beginPath();
          c.moveTo(0, -3.5);
          c.bezierCurveTo(2.8, -2.5, 2.5, 2.2, 0, 3.6);
          c.bezierCurveTo(-2.5, 2.2, -2.8, -2.5, 0, -3.5);
          c.closePath();
          c.fill();
        },
      });
    }
    return;
  }

  // 3. Samurai katana walk: a badass straw-hatted ronin striding purposefully across the task
  //    text, billowing cloak & hakama, slicing through the line with sweeping steel-and-crimson
  //    katana arcs before sheathing cleanly with a final steel glint!
  if (id === 'samuraiWalk') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(54, Math.min(rowWidth, 235));
    const walkStart = x + Math.max(textStart * 0.75, 8);
    const walkDist = Math.max(36, span - Math.max(textStart * 0.75, 8));
    const slashTimes = [0.24, 0.5, 0.74] as const;
    let lastShake = -1;

    addP({
      life: 1.42,
      draw(c, _p, t) {
        const walkU = Math.min(1, t / 0.84);
        const alpha = smoothStep(1 - t, 0.16);
        const sx = walkStart + walkU * walkDist;
        const stepPhase = walkU * Math.PI * 6;
        const stride = Math.sin(stepPhase);
        const bob = Math.sin(stepPhase) ** 2 * 1.25;
        const sy = y + 2 - bob;

        // Subtle impact shake on the 2nd heavy slash
        if (lastShake < 1 && t >= slashTimes[1]!) {
          lastShake = 1;
          shakeElement(opts.rowEl);
        }

        c.save();
        c.globalAlpha = smoothStep(t, 0.09) * alpha;

        // 1. Residual glowing silver-and-crimson slash arcs sliced cleanly through the text!
        slashTimes.forEach((st, idx) => {
          if (t < st || t > st + 0.34) return;
          const u = (t - st) / 0.34;
          const arcX = walkStart + (st / 0.84) * walkDist + 8;
          const dir = idx % 2 === 0 ? 1 : -1;
          const arcAlpha = Math.sin(u * Math.PI) * alpha;
          c.save();
          c.globalAlpha = arcAlpha;
          c.translate(arcX, y - 1);
          c.scale(1, dir);
          // Outer crimson-steel slash aura
          c.strokeStyle = idx === 1 ? 'rgba(220, 38, 38, 0.72)' : 'rgba(56, 189, 248, 0.65)';
          c.lineWidth = Math.max(0.6, 3.8 * (1 - u * 0.5));
          c.lineCap = 'round';
          c.beginPath();
          c.arc(-4, 2, 14.5, -Math.PI * 0.68, -Math.PI * 0.68 + Math.min(1, u * 2.2) * Math.PI * 0.92);
          c.stroke();
          // Razor-sharp white blade core crescent
          c.strokeStyle = '#ffffff';
          c.lineWidth = Math.max(0.4, 1.8 * (1 - u * 0.4));
          c.beginPath();
          c.arc(-4, 2, 14.5, -Math.PI * 0.65, -Math.PI * 0.65 + Math.min(1, u * 2.2) * Math.PI * 0.86);
          c.stroke();
          c.restore();
        });

        // 2. Badass striding ronin samurai silhouette!
        const darkBody = light ? '#0f172a' : '#e2e8f0';
        const cloakCol = light ? '#1e293b' : '#cbd5e1';
        const trimCol = '#dc2626';

        // Compute current katana swing angle across the 3 slashes (raises, slashes down/up, then sheaths)
        let bladeAng = -0.35;
        let slashing = false;
        for (let i = 0; i < slashTimes.length; i++) {
          const st = slashTimes[i]!;
          if (t >= st - 0.08 && t <= st + 0.14) {
            const su = (t - (st - 0.08)) / 0.22;
            const ease = 1 - Math.pow(1 - su, 2.5);
            bladeAng = i % 2 === 0 ? -2.2 + ease * 3.1 : 1.1 - ease * 3.0;
            slashing = true;
            break;
          }
        }
        const sheathed = t > 0.84;

        c.save();
        c.translate(sx, sy);

        // Ground shadow beneath striding samurai
        c.fillStyle = light ? 'rgba(15, 23, 42, 0.22)' : 'rgba(0, 0, 0, 0.38)';
        c.beginPath();
        c.ellipse(0, 8.8, 7.2, 1.8, 0, 0, Math.PI * 2);
        c.fill();

        // Billowing windswept ronin haori cloak trailing behind
        const capeWave = Math.sin(t * 16) * 2.0;
        c.fillStyle = cloakCol;
        c.beginPath();
        c.moveTo(-1.5, -6.2);
        c.quadraticCurveTo(-7.5, -2.5 + capeWave * 0.4, -12.5, 4.5 + capeWave);
        c.lineTo(-5.2, 5.5 + capeWave * 0.5);
        c.lineTo(-1.8, -1.5);
        c.closePath();
        c.fill();

        // Wide pleated samurai hakama trousers with rhythmic striding legs!
        c.fillStyle = darkBody;
        // Back leg
        c.beginPath();
        c.moveTo(-2.2, 0.8);
        c.lineTo(-2.2 - stride * 4.5, 8.2);
        c.lineTo(0.8 - stride * 4.5, 8.2);
        c.lineTo(1.2, 0.8);
        c.closePath();
        c.fill();
        // Front leg
        c.beginPath();
        c.moveTo(-1.2, 0.8);
        c.lineTo(0.4 + stride * 4.8, 8.2);
        c.lineTo(3.6 + stride * 4.8, 8.2);
        c.lineTo(2.4, 0.8);
        c.closePath();
        c.fill();

        // Upright armored torso & crimson waist obi sash
        c.fillStyle = darkBody;
        c.beginPath();
        c.moveTo(-3.4, -6.6);
        c.lineTo(3.4, -6.2);
        c.lineTo(2.6, 1.4);
        c.lineTo(-2.8, 1.4);
        c.closePath();
        c.fill();
        c.fillStyle = trimCol;
        c.fillRect(-3.1, -0.5, 6.0, 1.9);

        // Curved black lacquered scabbard (saya) angled at the hip
        c.strokeStyle = light ? '#09090b' : '#f8fafc';
        c.lineWidth = 1.45;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-8.8, 2.2);
        c.quadraticCurveTo(-3.2, 1.6, 2.0, -0.2);
        c.stroke();

        // Head beneath hat + piercing crimson glint
        c.fillStyle = darkBody;
        c.beginPath();
        c.arc(0.4, -8.4, 2.5, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#facc15';
        c.fillRect(1.2, -8.9, 1.4, 0.75);

        // Iconic wide conical woven bamboo ronin kasa hat (sugegasa)!
        const hatG = c.createLinearGradient(0, -14.2, 0, -9.2);
        hatG.addColorStop(0, '#fde68a');
        hatG.addColorStop(0.55, '#ca8a04');
        hatG.addColorStop(1, '#78350f');
        c.fillStyle = hatG;
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(-9.2, -9.2);
        c.quadraticCurveTo(0, -14.8, 9.6, -9.0);
        c.quadraticCurveTo(0, -8.0, -9.2, -9.2);
        c.closePath();
        c.fill();
        c.stroke();
        // Crimson kasa hat knot & cord
        c.strokeStyle = trimCol;
        c.lineWidth = 0.85;
        c.beginPath();
        c.moveTo(-1.2, -8.8);
        c.lineTo(0.2, -6.2);
        c.lineTo(1.6, -8.8);
        c.stroke();

        // Wielded gleaming curved steel katana slicing forward as he walks!
        if (!sheathed) {
          c.save();
          c.translate(2.4, -3.2);
          c.rotate(bladeAng);
          // Katana hilt (tsuka) + gold circular guard (tsuba)
          c.strokeStyle = '#18181b';
          c.lineWidth = 1.6;
          c.beginPath();
          c.moveTo(-3.4, 0);
          c.lineTo(0.4, 0);
          c.stroke();
          c.fillStyle = '#eab308';
          c.fillRect(0.2, -1.7, 1.1, 3.4);
          // Curved razor-gleaming steel blade
          const kg = c.createLinearGradient(1, -1.5, 16, 1.5);
          kg.addColorStop(0, '#e2e8f0');
          kg.addColorStop(0.55, '#ffffff');
          kg.addColorStop(1, '#bae6fd');
          c.strokeStyle = kg;
          c.lineWidth = slashing ? 1.85 : 1.35;
          c.beginPath();
          c.moveTo(1.2, 0);
          c.quadraticCurveTo(9.0, -1.5, 16.5, -0.4);
          c.stroke();
          c.restore();
        } else {
          // Final crisp steel sheath glint star (noto!) at the end of the text
          const gt = Math.sin(Math.min(1, (t - 0.84) / 0.16) * Math.PI);
          c.fillStyle = '#ffffff';
          drawStar4(c, 2.2, -0.4, Math.max(0.4, 6.5 * gt), 1.2 * gt);
          c.fill();
        }
        c.restore();
        c.restore();
      },
    });

    // Metallic steel sparks & crimson ash embers flying off each katana slash!
    slashTimes.forEach((st, idx) => {
      const originX = walkStart + (st / 0.84) * walkDist + 10;
      for (let i = 0; i < 6; i++) {
        const isSpark = i % 2 === 0;
        addP({
          life: rnd(0.36, 0.62),
          delay: st + i * 0.015,
          x: originX + rnd(-3, 5),
          y: y + rnd(-6, 4),
          vx: rnd(14, 52),
          vy: rnd(-34, 16),
          update(p, dt) {
            p.vy! += 75 * dt;
            p.x! += p.vx! * dt;
            p.y! += p.vy! * dt;
          },
          draw(c, p, t) {
            c.globalAlpha = (1 - t) * 0.95;
            c.fillStyle = isSpark ? '#fef08a' : idx === 1 ? '#ef4444' : '#f472b6';
            c.beginPath();
            c.arc(p.x!, p.y!, Math.max(0.4, (isSpark ? 1.5 : 1.8) * (1 - t * 0.4)), 0, Math.PI * 2);
            c.fill();
          },
        });
      }
    });
    return;
  }

  // 4. Water Breathing wave: Demon Slayer Ukiyo-e coiled water dragon torrent sweeping across the task text with bold ink outlines & foam curls!
  if (id === 'waterBreathing') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(54, Math.min(rowWidth, 245));

    addP({
      life: 1.1,
      draw(c, _p, t) {
        const front = 1 - (1 - Math.min(1, t / 0.56)) ** 1.5;
        const tail = smoothStep(t - 0.34, 0.66);
        const alpha = smoothStep(1 - t, 0.2);

        c.save();
        c.globalAlpha = alpha;
        c.lineCap = 'round';
        c.lineJoin = 'round';

        const drawWaveRibbon = (
          amp: number,
          freq: number,
          phase: number,
          width: number,
          stroke: string,
          inkOutline: boolean,
        ) => {
          const steps = 36;
          const buildPath = () => {
            c.beginPath();
            for (let i = 0; i <= steps; i++) {
              const f = tail + (front - tail) * (i / steps);
              const wx = x + f * span;
              const wy = y + Math.sin(f * Math.PI * freq - t * 11 + phase) * amp * Math.sin(Math.min(1, f * 1.4) * Math.PI * 0.85);
              if (i === 0) c.moveTo(wx, wy);
              else c.lineTo(wx, wy);
            }
          };
          if (inkOutline) {
            buildPath();
            c.strokeStyle = '#0f172a';
            c.lineWidth = width + 2.2;
            c.stroke();
          }
          buildPath();
          c.strokeStyle = stroke;
          c.lineWidth = width;
          c.stroke();
        };

        // Layered Ukiyo-e Prussian blue, cobalt, electric turquoise & white foam torrent strands
        drawWaveRibbon(11.5, 2.6, 0, 7.2, '#1d4ed8', true);
        drawWaveRibbon(9.2, 2.8, 0.7, 4.8, '#0284c7', true);
        drawWaveRibbon(7.0, 3.0, 1.4, 3.0, '#38bdf8', false);
        drawWaveRibbon(10.5, 2.6, 0.18, 1.5, '#f0f9ff', false);

        // Stylized Ukiyo-e curled spiral foam crests tucked right onto the wave peaks!
        for (let k = 0; k < 4; k++) {
          const kf = 0.22 + k * 0.22;
          if (front >= kf && tail < kf) {
            const cx = x + kf * span;
            const cy = y + Math.sin(kf * Math.PI * 2.6 - t * 11) * 9.5;
            const curlGrow = Math.min(1, (front - kf) / 0.16);
            c.save();
            c.translate(cx, cy);
            c.scale(curlGrow, curlGrow);
            c.strokeStyle = '#0f172a';
            c.lineWidth = 2.4;
            c.beginPath();
            c.arc(0, 0, 3.8, -Math.PI * 0.85, Math.PI * 0.65);
            c.stroke();
            c.strokeStyle = '#e0f2fe';
            c.lineWidth = 1.45;
            c.stroke();
            c.restore();
          }
        }
        c.restore();
      },
    });

    // Crisp ink-rimmed turquoise & white water droplets flinging off the wave crest
    for (let i = 0; i < 16; i++) {
      const f = i / 15;
      addP({
        life: rnd(0.45, 0.72),
        delay: f * 0.48,
        x: x + f * span,
        y: y + rnd(-6, 4),
        vx: rnd(14, 42),
        vy: rnd(-38, -12),
        col: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#38bdf8' : '#1d4ed8',
        update(p, dt) {
          p.vy! += 92 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.94;
          c.fillStyle = p.col!;
          c.strokeStyle = '#0f172a';
          c.lineWidth = 0.6;
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.5, 2.3 * (1 - t * 0.35)), 0, Math.PI * 2);
          c.fill();
          c.stroke();
        },
      });
    }
    return;
  }

  // 5. Sakura petals: gentle spring breeze ribbon carrying 22 softly-shaded, 3D-tumbling notched pink cherry blossoms across the task text!
  if (id === 'sakuraStorm') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(54, Math.min(rowWidth, 245));

    // Silky translucent pink spring breeze currents sweeping from checkbox across text
    addP({
      life: 1.06,
      draw(c, _p, t) {
        const front = Math.min(1, t / 0.52);
        const alpha = Math.sin(t * Math.PI) * (light ? 0.42 : 0.5);
        c.save();
        c.globalAlpha = alpha;
        c.lineCap = 'round';
        for (const [oy, ph, lw] of [[-5, 0, 1.6], [3, 1.8, 1.2]] as const) {
          c.strokeStyle = light ? '#f472b6' : '#fbcfe8';
          c.lineWidth = lw;
          c.beginPath();
          const steps = 28;
          for (let i = 0; i <= steps; i++) {
            const f = (i / steps) * front;
            const bx = x + f * span;
            const by = y + oy + Math.sin(f * Math.PI * 2.2 - t * 6 + ph) * 7.5;
            if (i === 0) c.moveTo(bx, by);
            else c.lineTo(bx, by);
          }
          c.stroke();
        }
        c.restore();
      },
    });

    // 22 individually tumbling notched sakura petals sweeping across the full task text
    const petalCols = ['#fce7f3', '#fbcfe8', '#f9a8d4', '#f472b6'] as const;
    for (let i = 0; i < 22; i++) {
      const col = petalCols[i % petalCols.length]!;
      const targetDist = 12 + (i / 21) * Math.max(12, span - 14);
      addP({
        life: rnd(0.84, 1.12),
        delay: (i / 22) * 0.26,
        x: x + rnd(-2, 6),
        y: y + rnd(-10, 8),
        vx: targetDist * rnd(0.82, 0.98),
        vy: rnd(-14, 10),
        rot: rnd(0, Math.PI * 2),
        spin: rnd(-4.2, 4.2),
        sz: rnd(3.2, 5.2),
        ph: rnd(0, Math.PI * 2),
        col,
        update(p, dt, t) {
          p.x! += p.vx! * dt * (1 - t * 0.35);
          p.y! += (p.vy! + Math.sin(t * 7 + p.ph!) * 16 + t * 14) * dt;
          p.rot! += (p.spin! + Math.sin(t * 7 + p.ph!) * 1.4) * dt;
        },
        draw(c, p, t) {
          const alpha = smoothStep(t, 0.14) * smoothStep(1 - t, 0.28) * 0.96;
          const tiltY = 0.22 + 0.78 * Math.cos(t * 6.5 + p.ph!) ** 2;
          const s = p.sz!;
          c.save();
          c.globalAlpha = alpha;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          c.scale(1, tiltY);

          // Authentic cherry blossom petal with delicate notched cleft at top tip
          c.fillStyle = p.col!;
          c.strokeStyle = light ? 'rgba(219, 39, 119, 0.38)' : 'rgba(255, 255, 255, 0.35)';
          c.lineWidth = 0.55;
          c.beginPath();
          c.moveTo(0, s);
          c.bezierCurveTo(s * 0.85, s * 0.4, s * 0.9, -s * 0.65, s * 0.32, -s);
          c.lineTo(0, -s * 0.62);
          c.lineTo(-s * 0.32, -s);
          c.bezierCurveTo(-s * 0.9, -s * 0.65, -s * 0.85, s * 0.4, 0, s);
          c.closePath();
          c.fill();
          c.stroke();

          // Soft warm blush center vein
          c.fillStyle = 'rgba(236, 72, 153, 0.38)';
          c.beginPath();
          c.ellipse(0, s * 0.35, s * 0.18, s * 0.35, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
      });
    }
    return;
  }

  // 6. Zen sand rake (karesansui): miniature wooden kumade rake gliding across the task text carving tranquil rippled sand grooves around mossy stones!
  if (id === 'zenGarden') {
    const span = Math.max(24, Math.min(rowWidth - textStart, 240));
    const start = x + textStart;
    const stoneX = start + 11;
    const stoneY = y + 3;

    fx.arc('gold', 0.23, 0.68, stoneX, stoneY, 13, 6, 0.5, 4.7);
    addP({
      life: 1.18,
      draw(c, _p, t) {
        const rakeU = Math.min(1, t / 0.72);
        const ease = 1 - Math.pow(1 - rakeU, 1.6);
        const alpha = smoothStep(1 - t, 0.2);
        const rakeX = start + ease * span;

        c.save();
        c.globalAlpha = smoothStep(t, 0.115) * alpha;

        // Soft warm karesansui sand bed strip gently emerging behind the rake
        const sandW = Math.max(6, rakeX - start + 4);
        const sg = c.createLinearGradient(start, y, start + sandW, y);
        sg.addColorStop(0, light ? 'rgba(214, 200, 174, 0.65)' : 'rgba(231, 219, 198, 0.22)');
        sg.addColorStop(0.9, light ? 'rgba(214, 200, 174, 0.55)' : 'rgba(231, 219, 198, 0.18)');
        sg.addColorStop(1, 'rgba(214, 200, 174, 0)');
        c.fillStyle = sg;
        c.beginPath();
        c.roundRect(start - 2, y - 9.5, sandW + 4, 19, 5);
        c.fill();

        // 5 crisp parallel tranquil sand grooves curving serenely around the zen stone!
        const grooveDark = light ? '#9c8c72' : '#d6c7ae';
        const grooveLight = light ? '#faf5eb' : '#f5ede0';
        const steps = 36;
        for (let g = -2; g <= 2; g++) {
          const baseGy = y + g * 3.4;
          const drawGroove = (dy: number, col: string, lw: number) => {
            c.strokeStyle = col;
            c.lineWidth = lw;
            c.lineCap = 'round';
            c.beginPath();
            for (let i = 0; i <= steps; i++) {
              const f = (i / steps) * ease;
              const gx = start + f * span;
              const distStone = gx - stoneX;
              // Gentle deflection wave wrapping around the mossy stone!
              const stoneDeflect = Math.exp(-(distStone * distStone) / 110) * (g <= 0 ? -4.2 : 3.2);
              const gy = baseGy + Math.sin(f * Math.PI * 3.2) * 1.4 + stoneDeflect + dy;
              if (i === 0) c.moveTo(gx, gy);
              else c.lineTo(gx, gy);
            }
            c.stroke();
          };
          drawGroove(0.6, grooveLight, 0.85);
          drawGroove(0, grooveDark, 1.05);
        }

        // Concentric calm zen ripple ring around the mossy stones beside the checkbox
        const ringAlpha = Math.min(1, t / 0.25);
        c.save();
        c.globalAlpha = alpha * ringAlpha * 0.72;
        c.strokeStyle = grooveDark;
        c.lineWidth = 0.85;
        c.beginPath();
        c.ellipse(stoneX, stoneY, 9.5, 5.2, 0, 0, Math.PI * 2);
        c.stroke();

        // Two shaded dark volcanic garden stones with fresh emerald moss tufts!
        const r1 = c.createRadialGradient(stoneX - 2, stoneY - 2, 0.8, stoneX, stoneY, 6);
        r1.addColorStop(0, '#64748b');
        r1.addColorStop(0.65, '#334155');
        r1.addColorStop(1, '#1e293b');
        c.fillStyle = r1;
        c.beginPath();
        c.ellipse(stoneX, stoneY, 5.2, 3.4, -0.15, 0, Math.PI * 2);
        c.fill();
        // Tiny mossy companion pebble
        c.fillStyle = '#475569';
        c.beginPath();
        c.ellipse(stoneX + 4.8, stoneY + 1.4, 2.4, 1.7, 0.2, 0, Math.PI * 2);
        c.fill();
        // Soft green moss highlight
        c.fillStyle = '#4d7c0f';
        c.beginPath();
        c.ellipse(stoneX - 1.5, stoneY - 1.2, 2.2, 1.1, -0.2, 0, Math.PI * 2);
        c.fill();
        c.restore();

        // Miniature hand-carved wooden 4-tine kumade rake gliding smoothly at the groove front!
        if (t < 0.86) {
          const lift = t < 0.72 ? 0 : (t - 0.72) / 0.14;
          c.save();
          c.translate(rakeX, y - lift * 6);
          c.rotate(-0.12 - lift * 0.25);
          // Wooden rake crossbar
          c.fillStyle = '#a16207';
          c.strokeStyle = '#451a03';
          c.lineWidth = 0.75;
          c.beginPath();
          c.roundRect(-1.8, -8.5, 3.4, 17, 1);
          c.fill();
          c.stroke();
          // 5 tiny wooden rake teeth pressing into the sand
          c.fillStyle = '#78350f';
          for (let g = -2; g <= 2; g++) {
            c.fillRect(-3.6, g * 3.4 - 0.65, 2.2, 1.3);
          }
          // Bamboo handle angled gracefully upward
          c.strokeStyle = '#ca8a04';
          c.lineWidth = 2.0;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(1.5, 0);
          c.lineTo(13, -10.5);
          c.stroke();
          c.strokeStyle = '#713f12';
          c.lineWidth = 0.7;
          c.beginPath();
          c.moveTo(6.2, -4.1);
          c.lineTo(7.4, -5.2);
          c.stroke();
          c.restore();
        }
        c.restore();
      },
    });
    return;
  }

  // 7. Zen Enso brush + 2 variants (sumi-e, gold-leaf kintsugi, shrine crimson):
  //    smooth variable-width calligraphic ribbon (zero beaded segment overlap),
  //    continuous dry-brush kasure bristle hairs, flowing calligraphy underline,
  //    drifting ink/leaf flecks & carved traditional hanko chop seal!
  if (id === 'ensoBrush' || id === 'ensoGold' || id === 'ensoCrimson') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(48, Math.min(rowWidth, 230));
    const isGold = id === 'ensoGold';
    const isCrimson = id === 'ensoCrimson';

    const inkCore = isGold
      ? '#eab308'
      : isCrimson
        ? (light ? '#b91c1c' : '#ef4444')
        : (light ? '#18181b' : '#f1f5f9');
    const inkEdge = isGold
      ? '#b45309'
      : isCrimson
        ? (light ? '#7f1d1d' : '#b91c1c')
        : (light ? '#27272a' : '#cbd5e1');
    const inkHi = isGold
      ? '#fef08a'
      : isCrimson
        ? '#fca5a5'
        : (light ? 'rgba(63, 63, 70, 0.42)' : 'rgba(248, 250, 252, 0.52)');
    const washCol = isGold
      ? 'rgba(250, 204, 21, 0.24)'
      : isCrimson
        ? 'rgba(220, 38, 38, 0.2)'
        : (light ? 'rgba(24, 24, 27, 0.14)' : 'rgba(241, 245, 249, 0.16)');
    const bristleCol = isGold
      ? 'rgba(253, 224, 71, 0.72)'
      : isCrimson
        ? (light ? 'rgba(185, 28, 28, 0.5)' : 'rgba(248, 113, 113, 0.58)')
        : (light ? 'rgba(24, 24, 27, 0.42)' : 'rgba(241, 245, 249, 0.46)');
    const sealBg = isGold ? '#18181b' : isCrimson ? (light ? '#18181b' : '#27272a') : '#c92a2a';
    const sealInk = isGold ? '#fde047' : '#fef2f2';

    // Draw a smooth variable-width calligraphic brush ribbon as a single closed polygon
    // (eliminates overlapping round-cap dots completely!)
    const drawBrushRibbon = (
      c: CanvasRenderingContext2D,
      pts: readonly [number, number, number][], // [px, py, halfWidth]
      fill: string | CanvasGradient,
    ) => {
      if (pts.length < 2) return;
      const left: [number, number][] = [];
      const right: [number, number][] = [];
      for (let i = 0; i < pts.length; i++) {
        const prev = pts[Math.max(0, i - 1)]!;
        const curr = pts[i]!;
        const next = pts[Math.min(pts.length - 1, i + 1)]!;
        const dx = next[0] - prev[0];
        const dy = next[1] - prev[1];
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const hw = curr[2];
        left.push([curr[0] + nx * hw, curr[1] + ny * hw]);
        right.push([curr[0] - nx * hw, curr[1] - ny * hw]);
      }
      c.fillStyle = fill;
      c.beginPath();
      c.moveTo(left[0]![0], left[0]![1]);
      for (let i = 1; i < left.length; i++) c.lineTo(left[i]![0], left[i]![1]);
      for (let i = right.length - 1; i >= 0; i--) c.lineTo(right[i]![0], right[i]![1]);
      c.closePath();
      c.fill();
    };

    if (isGold) {
      fx.arc('gold', 0.17, 0.69, x, y, 16, 16, -1.9, 5.35);
      fx.shine('gold', 0.7, x + span, y + 5, 4.2, 0.35);
    } else if (isCrimson) {
      fx.sweep('rose', 0.48, 0.51, [x + 8, y + 10], [x + span / 2, y + 16], [x + span, y + 5], 1.7);
    } else {
      fx.arc('graphite', 0.07, 0.56, x - 1, y + 1, 15, 15, -2.1, 3.88);
    }
    addP({
      life: 1.22,
      draw(c, _p, t) {
        const circleU = Math.min(1, t / (isGold ? 0.47 : isCrimson ? 0.37 : 0.42));
        const circleEase = 1 - Math.pow(1 - circleU, 2.1);
        const sweepU = smoothStep(t - (isGold ? 0.39 : isCrimson ? 0.3 : 0.34), 0.36);
        const alpha = smoothStep(1 - t, 0.2);

        c.save();
        c.globalAlpha = alpha;
        c.lineCap = 'round';
        c.lineJoin = 'round';

        // 1. Sacred Enso circle painted in one supple calligraphic brush motion
        const startAng = -Math.PI * 0.68;
        const steps = Math.max(4, Math.round(48 * circleEase));
        const rBase = 12.6;
        const circlePts: [number, number, number][] = [];
        for (let i = 0; i <= steps; i++) {
          const f = (i / steps) * circleEase;
          const a = startAng + f * Math.PI * 1.84;
          // Organic hand-drawn wobble + thick wet entry (nyuhitsu) -> graceful dry taper (harai)
          const r = rBase + Math.sin(f * Math.PI * 3.1 + 0.4) * 0.65 - f * 0.45;
          const entryBulge = f < 0.14 ? 0.52 + 0.48 * Math.sin((f / 0.14) * Math.PI * 0.5) : 1;
          const belly = 1 + Math.sin(f * Math.PI * 1.15) * 0.26;
          const tailFade = Math.max(0.14, 1 - Math.pow(f, 1.85) * 0.84);
          const hw = Math.max(0.28, 2.35 * entryBulge * belly * tailFade);
          circlePts.push([x + Math.cos(a) * r, y + Math.sin(a) * r, hw]);
        }

        // Subtle wet-ink wash aura around the brush head entry
        const entryX = x + Math.cos(startAng) * rBase;
        const entryY = y + Math.sin(startAng) * rBase;
        const wg = c.createRadialGradient(entryX, entryY, 0.5, entryX, entryY, 6.2);
        wg.addColorStop(0, washCol);
        wg.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = wg;
        c.beginPath();
        c.arc(entryX, entryY, 6.2, 0, Math.PI * 2);
        c.fill();

        // Main smooth calligraphic ribbon with subtle tonal gradient across the circle
        const cg = c.createLinearGradient(x - 14, y - 14, x + 14, y + 14);
        if (isGold) {
          cg.addColorStop(0, '#fef08a');
          cg.addColorStop(0.38, '#eab308');
          cg.addColorStop(0.75, '#ca8a04');
          cg.addColorStop(1, '#92400e');
        } else {
          cg.addColorStop(0, inkCore);
          cg.addColorStop(0.68, inkEdge);
          cg.addColorStop(1, inkCore);
        }
        drawBrushRibbon(c, circlePts, cg);

        // Continuous fine dry-brush kasure bristle hairs peeling along the outer arc
        if (circleEase > 0.18) {
          for (const [bOff, fStart, fEnd, lw] of [
            [1.9, 0.22, 0.96, 0.65],
            [-1.7, 0.36, 0.92, 0.55],
            [2.6, 0.54, 1.0, 0.45],
          ] as const) {
            const s0 = Math.max(0, fStart);
            const s1 = Math.min(circleEase, fEnd);
            if (s1 <= s0 + 0.03) continue;
            c.strokeStyle = bristleCol;
            c.lineWidth = lw;
            c.beginPath();
            const bSteps = 18;
            for (let k = 0; k <= bSteps; k++) {
              const f = s0 + (k / bSteps) * (s1 - s0);
              const a = startAng + f * Math.PI * 1.84;
              const rr = rBase + bOff * (0.65 + f * 0.5) + Math.sin(f * 13 + bOff) * 0.35;
              const px = x + Math.cos(a) * rr;
              const py = y + Math.sin(a) * rr;
              if (k === 0) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.stroke();
          }
        }

        // Specular gold-leaf glint riding along the Enso gold circle
        if (isGold && circleEase > 0.3) {
          const glintA = startAng + Math.min(circleEase, t * 1.35) * Math.PI * 1.84;
          const gx = x + Math.cos(glintA) * rBase;
          const gy = y + Math.sin(glintA) * rBase;
          c.fillStyle = '#fffbeb';
          drawStar4(c, gx, gy, 3.4 * Math.sin(Math.min(1, t * 1.2) * Math.PI), 0.75);
          c.fill();
        }

        // 2. Flowing tapered calligraphy underline sweeping cleanly under the task text
        if (sweepU > 0) {
          const ease = 1 - Math.pow(1 - sweepU, 2.2);
          const uStart = x + Math.max(textStart, 12.5);
          const uLen = Math.max(22, span - Math.max(textStart, 12.5));
          const uSteps = Math.max(4, Math.round(28 * ease));
          const uPts: [number, number, number][] = [];
          for (let i = 0; i <= uSteps; i++) {
            const f = (i / uSteps) * ease;
            const px = uStart + f * uLen;
            // Subtle upward calligraphic flick at the end of the stroke
            const py = y + 8.0 + Math.sin(f * Math.PI * 1.25) * 1.35 - Math.pow(f, 3) * 1.5;
            const hw = Math.max(0.22, 1.55 * (1 - f * 0.76) * (0.72 + 0.28 * Math.sin(f * Math.PI)));
            uPts.push([px, py, hw]);
          }
          const ug = c.createLinearGradient(uStart, y + 6, uStart + uLen, y + 8);
          ug.addColorStop(0, inkCore);
          ug.addColorStop(0.7, isGold ? '#facc15' : inkEdge);
          ug.addColorStop(1, inkHi);
          drawBrushRibbon(c, uPts, ug);

          // Single continuous trailing kasure bristle under the underline
          if (ease > 0.28) {
            c.strokeStyle = bristleCol;
            c.lineWidth = 0.5;
            c.beginPath();
            for (let k = 0; k <= 14; k++) {
              const f = 0.25 + (k / 14) * (ease - 0.25);
              const px = uStart + f * uLen;
              const py = y + 9.4 + Math.sin(f * Math.PI * 1.25) * 1.35 - Math.pow(f, 3) * 1.2;
              if (k === 0) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.stroke();
          }
        }

        // 3. Carved traditional artist hanko chop seal stamping crisply at the stroke finish!
        if (t >= 0.6) {
          const ht = Math.min(1, (t - 0.6) / 0.14);
          const sc = 1.32 - 0.32 * ht;
          const hx = x + span + 2;
          const hy = y + 4.2;
          c.save();
          c.globalAlpha = alpha * ht;
          c.translate(hx, hy);
          c.scale(sc, sc);
          c.fillStyle = sealBg;
          c.beginPath();
          c.roundRect(-4.6, -4.6, 9.2, 9.2, 1.5);
          c.fill();
          // Fine carved inner seal border + stylized seal-script glyph
          c.strokeStyle = sealInk;
          c.lineWidth = 0.75;
          c.strokeRect(-3.3, -3.3, 6.6, 6.6);
          c.beginPath();
          // Stylized tensho seal mark (symmetric zen arch + central pillar)
          c.moveTo(-2.1, -1.6);
          c.lineTo(2.1, -1.6);
          c.moveTo(0, -2.5);
          c.lineTo(0, 2.5);
          c.moveTo(-1.8, 0.2);
          c.quadraticCurveTo(0, -0.7, 1.8, 0.2);
          c.moveTo(-1.7, 2.0);
          c.lineTo(1.7, 2.0);
          c.stroke();
          c.restore();
        }
        c.restore();
      },
    });

    // Organic sumi ink drops / gold-leaf kinpaku flecks / crimson wash motes flicking off the brush
    for (let i = 0; i < (isGold ? 11 : 7); i++) {
      const a = -Math.PI * 0.5 + (i / (isGold ? 11 : 7)) * Math.PI * 1.75 + rnd(-0.15, 0.15);
      const startR = rnd(11.5, 14.5);
      const sp = rnd(12, 32);
      const sz = isGold ? rnd(1.0, 2.1) : rnd(0.7, 1.5);
      addP({
        life: rnd(0.45, 0.78),
        delay: 0.08 + i * 0.032,
        x: x + Math.cos(a) * startR,
        y: y + Math.sin(a) * startR,
        vx: Math.cos(a + 0.55) * sp,
        vy: Math.sin(a + 0.55) * sp - (isGold ? 8 : 2),
        rot: rnd(0, Math.PI),
        spin: rnd(-5, 5),
        update(p, dt) {
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
          p.vx! *= Math.pow(0.25, dt);
          p.vy! *= Math.pow(0.25, dt);
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          c.save();
          c.globalAlpha = Math.sin(t * Math.PI) * (isGold ? 0.92 : 0.68);
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          if (isGold) {
            c.fillStyle = i % 2 === 0 ? '#fef08a' : '#eab308';
            c.fillRect(-sz, -sz * 0.55, sz * 2, sz * 1.1);
          } else {
            c.fillStyle = inkCore;
            c.beginPath();
            c.arc(0, 0, sz * (1 - t * 0.3), 0, Math.PI * 2);
            c.fill();
          }
          c.restore();
        },
      });
    }
    return;
  }

  // 7b. Zen lotus bloom: jade-teal pond ripple beneath the checkbox as a multi-layered
  //     sacred pink-and-ivory lotus unfolds petal by petal with golden stamen & glowing dewdrops!
  if (id === 'zenLotus') {
    fx.shine('gold', 0.46, x, y - 13, 4.8, 0.51);
    const span = Math.max(44, Math.min(rowWidth, 210));
    addP({
      life: 1.26,
      draw(c, _p, t) {
        const bloom = smoothStep(t, 0.54);
        const ease = 1 - Math.pow(1 - bloom, 2.3);
        const alpha = smoothStep(1 - t, 0.22);

        c.save();
        c.globalAlpha = alpha;

        // Expanding serene jade-teal pond ripples centered beneath the lotus
        for (let rIdx = 0; rIdx < 2; rIdx++) {
          const rt = Math.max(0, Math.min(1, (t - rIdx * 0.14) / 0.75));
          if (rt <= 0 || rt >= 1) continue;
          c.save();
          c.globalAlpha = alpha * (1 - rt) * 0.55;
          c.strokeStyle = light ? '#0d9488' : '#5eead4';
          c.lineWidth = Math.max(0.45, 1.25 * (1 - rt));
          c.beginPath();
          c.ellipse(x, y + 4.2, 9 + rt * 22, 3.2 + rt * 7.2, 0, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        }

        // Soft floating lily pad framing the bottom of the checkbox
        c.save();
        c.translate(x, y + 3.8);
        c.scale(ease, ease);
        const padG = c.createRadialGradient(-2, -1, 1, 0, 0, 14.5);
        padG.addColorStop(0, '#4ade80');
        padG.addColorStop(0.65, '#15803d');
        padG.addColorStop(1, '#14532d');
        c.fillStyle = padG;
        c.beginPath();
        c.moveTo(0, 0);
        c.ellipse(0, 0, 15, 5.2, 0, 0.22, Math.PI * 2 - 0.18);
        c.closePath();
        c.fill();
        c.restore();

        // Multi-layered unfolding lotus petals sitting higher to cover the checkbox cleanly
        const drawPetal = (ang: number, len: number, wid: number, tipCol: string, baseCol: string) => {
          c.save();
          c.translate(x, y + 2.2);
          c.rotate(ang);
          const pg = c.createLinearGradient(0, 0, 0, -len);
          pg.addColorStop(0, baseCol);
          pg.addColorStop(0.55, '#fce7f3');
          pg.addColorStop(1, tipCol);
          c.fillStyle = pg;
          c.strokeStyle = 'rgba(190, 24, 93, 0.35)';
          c.lineWidth = 0.55;
          c.beginPath();
          c.moveTo(0, 0);
          c.bezierCurveTo(-wid, -len * 0.32, -wid * 0.85, -len * 0.78, 0, -len);
          c.bezierCurveTo(wid * 0.85, -len * 0.78, wid, -len * 0.32, 0, 0);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        };

        // Back outer petals opening wide & tall over the checkbox
        const spread = 0.25 + 0.75 * ease;
        for (const [a, l] of [[-1.08, 13.8], [-0.54, 15.6], [0, 16.8], [0.54, 15.6], [1.08, 13.8]] as const) {
          drawPetal(a * spread, l * (0.45 + 0.55 * ease), 4.8 * (0.6 + 0.4 * ease), '#f472b6', '#fff1f2');
        }
        // Inner ivory-blush petals
        for (const [a, l] of [[-0.66, 12.2], [-0.22, 13.6], [0.22, 13.6], [0.66, 12.2]] as const) {
          drawPetal(a * spread * 0.88, l * (0.4 + 0.6 * ease), 3.9 * (0.6 + 0.4 * ease), '#fb7185', '#fffbeb');
        }

        // Warm glowing golden lotus stamen core
        if (ease > 0.35) {
          const core = (ease - 0.35) / 0.65;
          const cg = c.createRadialGradient(x, y - 1.0, 0.5, x, y - 1.0, 7.0 * core);
          cg.addColorStop(0, '#fef08a');
          cg.addColorStop(0.55, 'rgba(250, 204, 21, 0.65)');
          cg.addColorStop(1, 'rgba(250, 204, 21, 0)');
          c.fillStyle = cg;
          c.beginPath();
          c.arc(x, y - 1.0, 7.0 * core, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
      },
    });

    // Floating luminous lotus petals & dewdrops drifting softly across the task text
    for (let i = 0; i < 8; i++) {
      addP({
        life: rnd(0.85, 1.15),
        delay: 0.14 + i * 0.055,
        x: x + rnd(-4, 10),
        y: y + rnd(-6, 4),
        vx: rnd(18, Math.min(58, span * 0.55)),
        vy: rnd(-14, -4),
        ph: rnd(0, Math.PI * 2),
        draw(c, p, t) {
          const px = p.x! + p.vx! * t;
          const py = p.y! + p.vy! * t + Math.sin(t * 7 + p.ph!) * 2.5;
          c.save();
          c.globalAlpha = Math.sin(t * Math.PI) * 0.9;
          c.fillStyle = i % 2 === 0 ? '#fbcfe8' : '#fef08a';
          if (i % 3 === 0) {
            drawStar4(c, px, py, 2.5 * Math.sin(t * Math.PI), 0.6);
            c.fill();
          } else {
            c.translate(px, py);
            c.rotate(t * 2 + p.ph!);
            c.beginPath();
            c.ellipse(0, 0, 2.6, 1.25, 0, 0, Math.PI * 2);
            c.fill();
          }
          c.restore();
        },
      });
    }
    return;
  }

  // 7c. Zen bamboo fountain (Shishi-odoshi): placed right after the task text, filling from a
  //     spring spout and tipping leftward so water splashes & calm ripples glide end -> start!
  if (id === 'zenBamboo') {
    const span = Math.max(textStart + 10, Math.min(rowWidth, 220));
    const bx = x + span + 2;
    const by = y + 1.5;
    const rippleSpan = Math.max(16, bx - 10 - (x + textStart * 0.5));
    let clacked = false;
    fx.fan('mint', 0.99, bx + 6, by + 2, -0.68, 1.34, 9);
    addP({
      life: 1.28,
      draw(c, _p, t) {
        // Phase 1 (0..0.34): water fills; Phase 2 (0.34..0.54): tips left & spills; Phase 3 (0.54..0.78): rocks back & clacks stone!
        let tilt = 0.34;
        if (t >= 0.34 && t < 0.54) {
          const u = (t - 0.34) / 0.2;
          tilt = 0.34 - 0.86 * (1 - Math.pow(1 - u, 2.6));
        } else if (t >= 0.54 && t < 0.78) {
          const u = (t - 0.54) / 0.24;
          tilt = -0.52 + 0.86 * (1 - Math.pow(1 - u, 2.0));
        }
        if (!clacked && t >= 0.78) {
          clacked = true;
          recoilCheckbox(opts.boxEl);
        }
        const alpha = smoothStep(t, 0.1) * smoothStep(1 - t, 0.18);

        c.save();
        c.globalAlpha = alpha;

        // Mossy river stone resting under the right tail end (where the bamboo clacks!)
        c.fillStyle = '#475569';
        c.beginPath();
        c.ellipse(bx + 9.5, by + 6.2, 4.8, 2.6, 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#4d7c0f';
        c.beginPath();
        c.ellipse(bx + 10.6, by + 4.9, 2.0, 0.9, 0.2, 0, Math.PI * 2);
        c.fill();

        // Vertical bamboo pivot post
        c.fillStyle = '#4d7c0f';
        c.strokeStyle = '#1a2e05';
        c.lineWidth = 0.6;
        c.fillRect(bx - 0.2, by - 2.5, 2.4, 10.2);
        c.strokeRect(bx - 0.2, by - 2.5, 2.4, 10.2);

        // Upper bamboo spout on the left pouring spring water into the left-facing rocker mouth
        c.fillStyle = '#65a30d';
        c.beginPath();
        c.roundRect(bx - 18.5, by - 14.2, 11, 3.2, 1);
        c.fill();
        c.stroke();
        if (t < 0.78) {
          c.strokeStyle = '#7dd3fc';
          c.lineWidth = 1.4;
          c.beginPath();
          c.moveTo(bx - 8.2, by - 12.0);
          c.quadraticCurveTo(bx - 6.2, by - 7, bx - 7.0, by - 2);
          c.stroke();
        }

        // Pivoting segmented green bamboo rocker tube (open mouth on the left!)
        c.save();
        c.translate(bx + 0.8, by + 0.4);
        c.rotate(tilt);
        const bg = c.createLinearGradient(0, -2.4, 0, 2.4);
        bg.addColorStop(0, '#a3e635');
        bg.addColorStop(0.45, '#65a30d');
        bg.addColorStop(1, '#365314');
        c.fillStyle = bg;
        c.strokeStyle = '#1a2e05';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(11, -2.2);
        c.lineTo(-10.5, -2.2);
        c.lineTo(-13, 0.4);
        c.lineTo(-10.5, 2.2);
        c.lineTo(11, 2.2);
        c.closePath();
        c.fill();
        c.stroke();
        // Characteristic bamboo node rings
        c.strokeStyle = '#d9f99d';
        c.lineWidth = 0.8;
        for (const nx of [-2.5, 5.5]) {
          c.beginPath();
          c.moveTo(nx, -2.2);
          c.lineTo(nx, 2.2);
          c.stroke();
        }
        c.restore();

        // Tranquil concentric water ripples gliding leftward from end -> start across the task!
        if (t >= 0.48) {
          const rt = Math.min(1, (t - 0.48) / 0.46);
          const splashX = bx - 12;
          for (let k = 0; k < 3; k++) {
            const kr = Math.max(0, Math.min(1, rt * 1.25 - k * 0.22));
            if (kr <= 0 || kr >= 1) continue;
            c.save();
            c.globalAlpha = alpha * (1 - kr) * 0.72;
            c.strokeStyle = light ? '#0284c7' : '#7dd3fc';
            c.lineWidth = Math.max(0.45, 1.3 * (1 - kr));
            c.beginPath();
            c.ellipse(splashX - kr * Math.min(rippleSpan * 0.7, 56), by + 6.2, 4 + kr * 18, 1.5 + kr * 4.5, 0, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }
        }
        c.restore();
      },
    });

    // Clear spring-water splash droplets arcing leftward from end -> start as the bamboo tips
    for (let i = 0; i < 8; i++) {
      addP({
        life: rnd(0.38, 0.58),
        delay: 1.28 * 0.48 + i * 0.018,
        x: bx - 13,
        y: by + 2.5,
        vx: rnd(-48, -14),
        vy: rnd(-26, -8),
        update(p, dt) {
          p.vy! += 95 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.88;
          c.fillStyle = light ? '#0ea5e9' : '#bae6fd';
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.4, 1.45 * (1 - t * 0.3)), 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // 7d. Zen incense smoke: glazed ceramic incense holder right after the task text with a
  //     glowing ember releasing silky S-curving sandalwood smoke ribbons drifting back to the checkbox!
  if (id === 'zenIncense') {
    const span = Math.max(textStart + 10, Math.min(rowWidth, 235));
    const smokeCol1 = light ? 'rgba(100, 116, 139, 0.46)' : 'rgba(226, 232, 240, 0.5)';
    const smokeCol2 = light ? 'rgba(120, 113, 108, 0.32)' : 'rgba(203, 213, 225, 0.32)';
    const holderX = x + span + 2;
    const holderY = y + 6.5;
    const tipX = holderX - 9.5;
    const tipY = holderY - 8.5;
    const driftLen = Math.max(16, tipX - (x + textStart * 0.5));

    addP({
      life: 1.32,
      draw(c, _p, t) {
        const env = smoothStep(t, 0.12) * smoothStep(1 - t, 0.22);
        const reach = 1 - (1 - Math.min(1, t / 0.64)) ** 1.35;
        const ease = 1 - Math.pow(1 - reach, 2.0);

        c.save();
        c.globalAlpha = env;

        // Glazed celadon/slate stoneware incense dish & sandalwood stick angled toward the start
        c.fillStyle = light ? '#475569' : '#94a3b8';
        c.beginPath();
        c.ellipse(holderX, holderY, 5.4, 2.0, 0, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#78350f';
        c.lineWidth = 1.25;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(holderX, holderY - 0.5);
        c.lineTo(tipX, tipY);
        c.stroke();

        // Soft glowing warm ember pulse at the incense tip
        const emberPulse = 0.74 + 0.26 * Math.sin(t * 10);
        const eg = c.createRadialGradient(tipX, tipY, 0.2, tipX, tipY, 4.2 * emberPulse);
        eg.addColorStop(0, '#fef08a');
        eg.addColorStop(0.45, '#f97316');
        eg.addColorStop(1, 'rgba(249, 115, 22, 0)');
        c.fillStyle = eg;
        c.beginPath();
        c.arc(tipX, tipY, 4.2 * emberPulse, 0, Math.PI * 2);
        c.fill();

        // Three silky layered curling sandalwood smoke ribbons drifting from end -> start!
        for (let r = 0; r < 3; r++) {
          const steps = 28;
          c.strokeStyle = r === 0 ? smokeCol1 : smokeCol2;
          c.lineWidth = r === 0 ? 1.85 : r === 1 ? 1.25 : 2.6;
          c.lineCap = 'round';
          c.beginPath();
          for (let i = 0; i <= steps; i++) {
            const f = (i / steps) * ease;
            const sx = tipX - f * driftLen * (0.86 + r * 0.08);
            const curl = Math.sin(f * Math.PI * (2.6 + r * 0.4) - t * (4.2 + r * 0.8) + r * 1.7) * (2.6 + f * 5.2);
            const rise = -f * (7.5 + r * 2.2);
            const sy = tipY + curl + rise;
            if (i === 0) c.moveTo(sx, sy);
            else c.lineTo(sx, sy);
          }
          c.stroke();
        }
        c.restore();
      },
    });

    // Subtle warm meditative incense motes rising peacefully along the drift path
    for (let i = 0; i < 6; i++) {
      addP({
        life: rnd(0.77, 0.98),
        delay: 0.1 + i * 0.07,
        x: tipX - rnd(4, Math.min(driftLen * 0.75, 95)),
        y: tipY + rnd(-4, 2),
        ph: rnd(0, Math.PI * 2),
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.72;
          c.fillStyle = i % 2 === 0 ? '#fde68a' : (light ? '#64748b' : '#e2e8f0');
          c.beginPath();
          c.arc(p.x! + Math.sin(t * 5 + p.ph!) * 4, p.y! - t * 14, 1.15, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // 7e. Zen singing bowl (Orin): hammered burnished-bronze bowl right after the task text
  //     struck gently by a wooden mallet, sending golden harmonic ripples back to the checkbox!
  if (id === 'zenSingingBowl') {
    const span = Math.max(textStart + 10, Math.min(rowWidth, 230));
    const bowlX = x + span + 2;
    const waveSpan = Math.max(16, bowlX - 10 - (x + textStart * 0.5));
    let struck = false;
    fx.shine('gold', 0.13, bowlX - 9, y - 4, 3.7, 0.24);
    fx.arc('gold', 0.21, 0.78, bowlX, y, 14, 11, -1.6, 4.38);
    addP({
      life: 1.28,
      draw(c, _p, t) {
        if (!struck && t >= 0.18) {
          struck = true;
          recoilCheckbox(opts.boxEl);
        }
        const env = smoothStep(t, 0.1) * smoothStep(1 - t, 0.2);
        const vib = t >= 0.18 ? Math.sin((t - 0.18) * 48) * Math.exp(-(t - 0.18) * 3.5) * 0.85 : 0;
        const bx = bowlX + vib;
        const by = y + 0.2;

        c.save();
        c.globalAlpha = env;

        // Concentric shimmering golden harmonic sound-wave halos expanding from the bowl
        if (t >= 0.18) {
          const wt = t - 0.18;
          for (let k = 0; k < 4; k++) {
            const kt = (wt * 1.45 - k * 0.22);
            if (kt <= 0 || kt >= 1) continue;
            c.save();
            c.globalAlpha = env * Math.sin(kt * Math.PI) * 0.82;
            c.strokeStyle = k % 2 === 0 ? '#eab308' : '#fde047';
            c.lineWidth = Math.max(0.45, 1.65 * (1 - kt * 0.6));
            c.beginPath();
            c.arc(bowlX, by - 3.5, 8 + kt * 22, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }

          // Flowing golden harmonic resonance ribbon gliding from end -> start across the task text
          const waveProg = Math.min(1, wt / 0.56);
          const waveLen = waveSpan * (1 - Math.pow(1 - waveProg, 2.0));
          for (let l = 0; l < 2; l++) {
            c.save();
            c.globalAlpha = env * (1 - wt * 0.65) * (l === 0 ? 0.78 : 0.45);
            c.strokeStyle = l === 0 ? '#eab308' : '#fef08a';
            c.lineWidth = l === 0 ? 1.35 : 0.85;
            c.lineCap = 'round';
            c.beginPath();
            for (let i = 0; i <= 26; i++) {
              const f = i / 26;
              const px = bowlX - 12 - f * waveLen;
              const amp = Math.sin(f * Math.PI) * (l === 0 ? 4.2 : 2.6);
              const py = y + Math.sin(f * Math.PI * 4.5 - t * 14 + l * 1.5) * amp;
              if (i === 0) c.moveTo(px, py);
              else c.lineTo(px, py);
            }
            c.stroke();
            c.restore();
          }
        }

        // Crimson silk cushion pad under the bronze bowl
        c.fillStyle = '#991b1b';
        c.beginPath();
        c.ellipse(bowlX, by + 5.2, 8.2, 2.2, 0, 0, Math.PI * 2);
        c.fill();

        // Burnished hammered-bronze Tibetan/Japanese singing bowl body
        const bg = c.createLinearGradient(bx - 10, by - 5, bx + 10, by + 5);
        bg.addColorStop(0, '#78350f');
        bg.addColorStop(0.28, '#facc15');
        bg.addColorStop(0.55, '#ca8a04');
        bg.addColorStop(0.82, '#fde047');
        bg.addColorStop(1, '#713f12');
        c.fillStyle = bg;
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.75;
        c.beginPath();
        c.moveTo(bx - 9.2, by - 4.2);
        c.quadraticCurveTo(bx - 9.0, by + 4.8, bx, by + 4.8);
        c.quadraticCurveTo(bx + 9.0, by + 4.8, bx + 9.2, by - 4.2);
        c.closePath();
        c.fill();
        c.stroke();

        // Bowl rim ellipse
        c.fillStyle = '#fef08a';
        c.beginPath();
        c.ellipse(bx, by - 4.2, 9.2, 2.2, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.fillStyle = '#78350f';
        c.beginPath();
        c.ellipse(bx, by - 4.0, 7.6, 1.5, 0, 0, Math.PI * 2);
        c.fill();

        // Wooden striker mallet tapping the left rim of the bowl then gently withdrawing
        if (t < 0.45) {
          const swing = t < 0.18 ? (t / 0.18) : Math.max(0, 1 - (t - 0.18) / 0.27);
          c.save();
          c.translate(bowlX - 12.5, by - 8.5);
          c.rotate(0.55 - swing * 0.48);
          c.strokeStyle = '#78350f';
          c.lineWidth = 1.9;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(-7, -6);
          c.lineTo(2.5, 3.2);
          c.stroke();
          c.fillStyle = '#d97706';
          c.beginPath();
          c.arc(3.0, 3.6, 2.1, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
        c.restore();
      },
    });
    return;
  }

  // 8. Torii & lanterns: crisp vermilion Shinto Torii gate framing the checkbox symmetrically
  //    (posts flush with left, right & bottom edges of the checkbox) + glowing chochin paper lanterns!
  if (id === 'toriiLantern') {
    const span = Math.max(24, Math.min(rowWidth - 10, 235));

    addP({
      life: 1.14,
      draw(c, _p, t) {
        const pop = Math.min(1, t / 0.18);
        const ease = 1 - Math.pow(1 - pop, 2.4);
        const alpha = smoothStep(1 - t, 0.2);

        c.save();
        c.globalAlpha = alpha;
        // Centered on x, stone pedestal bases flush with the bottom of the checkbox
        c.translate(x, y + 6.45);
        c.scale(ease, ease);

        // Twin stone pillar pedestals (kamebara) flush with left & right edges of checkbox (±5.33)
        c.fillStyle = '#1e293b';
        c.fillRect(-8.0, -2.6, 3.1, 2.6);
        c.fillRect(4.9, -2.6, 3.1, 2.6);

        // Twin gently tapered vermilion pillars (hashira) hugging left & right checkbox edges
        c.fillStyle = '#dc2626';
        c.strokeStyle = '#7f1d1d';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(-7.6, -2.6);
        c.lineTo(-6.8, -20.5);
        c.lineTo(-4.8, -20.5);
        c.lineTo(-5.35, -2.6);
        c.closePath();
        c.fill();
        c.stroke();

        c.beginPath();
        c.moveTo(5.35, -2.6);
        c.lineTo(4.8, -20.5);
        c.lineTo(6.8, -20.5);
        c.lineTo(7.6, -2.6);
        c.closePath();
        c.fill();
        c.stroke();

        // Lower horizontal tie-beam (nuki) + center vertical plaque (gakuzuka)
        c.fillStyle = '#ef4444';
        c.fillRect(-10.8, -16.8, 21.6, 2.4);
        c.strokeRect(-10.8, -16.8, 21.6, 2.4);
        c.fillStyle = '#18181b';
        c.strokeStyle = '#facc15';
        c.lineWidth = 0.65;
        c.fillRect(-1.8, -20.6, 3.6, 4.8);
        c.strokeRect(-1.8, -20.6, 3.6, 4.8);

        // Iconic upturned curved upper lintel (kasagi) with sleek black cap
        c.fillStyle = '#dc2626';
        c.strokeStyle = '#7f1d1d';
        c.lineWidth = 0.75;
        c.beginPath();
        c.moveTo(-14.2, -23.0);
        c.quadraticCurveTo(0, -19.6, 14.2, -23.0);
        c.lineTo(13.0, -20.2);
        c.quadraticCurveTo(0, -17.6, -13.0, -20.2);
        c.closePath();
        c.fill();
        c.stroke();

        c.fillStyle = '#18181b';
        c.beginPath();
        c.moveTo(-14.7, -23.8);
        c.quadraticCurveTo(0, -20.6, 14.7, -23.8);
        c.lineTo(14.1, -22.3);
        c.quadraticCurveTo(0, -19.2, -14.1, -22.3);
        c.closePath();
        c.fill();
        c.restore();
      },
    });

    // 5 glowing warm amber-vermilion ribbed chochin paper lanterns drifting softly across the task text!
    for (let i = 0; i < 5; i++) {
      const lx = x + 12 + (i / 4) * Math.max(12, span - 18);
      const ly0 = y + 4 - (i % 2) * 5;
      addP({
        life: rnd(0.95, 1.18),
        delay: 0.08 + i * 0.075,
        ph: rnd(0, Math.PI * 2),
        draw(c, p, t) {
          const alpha = smoothStep(t, 0.16) * smoothStep(1 - t, 0.26);
          const sway = Math.sin(t * 7 + p.ph! - 0.54) * 0.18 * (1 - t * 0.58);
          const cy = ly0 - t ** 1.38 * 22;
          const cx = lx + Math.sin(t * 5 + p.ph!) * 4;

          c.save();
          c.globalAlpha = alpha;
          c.translate(cx, cy);
          c.rotate(sway);

          // Soft warm amber candlelight glow halo
          const hg = c.createRadialGradient(0, 0, 1, 0, 0, 11);
          hg.addColorStop(0, 'rgba(254, 240, 138, 0.72)');
          hg.addColorStop(0.55, 'rgba(249, 115, 22, 0.32)');
          hg.addColorStop(1, 'rgba(249, 115, 22, 0)');
          c.fillStyle = hg;
          c.beginPath();
          c.arc(0, 0, 11, 0, Math.PI * 2);
          c.fill();

          // Ribbed oval glowing paper lantern body
          const lg = c.createRadialGradient(0, 0, 0.8, 0, 0, 6.2);
          lg.addColorStop(0, '#fef9c3');
          lg.addColorStop(0.55, '#fb923c');
          lg.addColorStop(1, '#dc2626');
          c.fillStyle = lg;
          c.strokeStyle = '#7f1d1d';
          c.lineWidth = 0.75;
          c.beginPath();
          c.ellipse(0, 0, 4.4, 5.8, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();

          // Horizontal bamboo lantern ribs
          c.strokeStyle = 'rgba(127, 29, 29, 0.45)';
          c.lineWidth = 0.5;
          for (const ry of [-2.4, 0, 2.4]) {
            c.beginPath();
            c.moveTo(-4.0, ry);
            c.lineTo(4.0, ry);
            c.stroke();
          }

          // Top/bottom dark wood caps + golden silk tassel
          c.fillStyle = '#18181b';
          c.fillRect(-2.4, -6.5, 4.8, 1.5);
          c.fillRect(-2.1, 5.2, 4.2, 1.3);
          c.strokeStyle = '#facc15';
          c.lineWidth = 0.9;
          c.beginPath();
          c.moveTo(0, 6.5);
          c.lineTo(Math.sin(t * 10 + p.ph!) * 1.4, 10.2);
          c.stroke();
          c.restore();
        },
      });
    }
    return;
  }

  // 9. Great Wave of Kanagawa: authentic Hokusai ukiyo-e woodblock wave in Prussian indigo,
  //    slate cerulean & vintage washi-cream seafoam curling dramatically across a bold crimson
  //    rising sun with feathery clawed foam tendrils, flying cream spray & distant Mt. Fuji!
  if (id === 'greatWave') {
    const span = Math.max(48, Math.min(rowWidth, 215));
    let crested = false;

    const drawFoamCluster = (
      c: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      ang: number,
      sz: number,
    ) => {
      c.save();
      c.translate(cx, cy);
      c.rotate(ang);
      // Multi-pronged feathery Hokusai seafoam claw in vintage washi cream
      c.fillStyle = '#f5efe0';
      c.strokeStyle = '#132a44';
      c.lineWidth = 0.62;
      c.beginPath();
      c.moveTo(-sz * 0.9, sz * 0.4);
      c.quadraticCurveTo(-sz * 0.4, -sz * 0.75, sz * 0.25, -sz * 0.55);
      c.quadraticCurveTo(sz * 0.85, -sz * 0.95, sz * 1.15, -sz * 0.15);
      c.quadraticCurveTo(sz * 0.65, -sz * 0.25, sz * 0.75, sz * 0.22);
      c.quadraticCurveTo(sz * 0.25, -sz * 0.05, sz * 0.22, sz * 0.48);
      c.quadraticCurveTo(-sz * 0.2, sz * 0.12, -sz * 0.55, sz * 0.65);
      c.closePath();
      c.fill();
      c.stroke();
      c.restore();
    };

    addP({
      life: 1.24,
      draw(c, _p, t) {
        if (!crested && t >= 0.34) {
          crested = true;
          shakeElement(opts.rowEl);
        }
        const rise = smoothStep(t, 0.34);
        const riseEase = 1 - Math.pow(1 - rise, 2.3);
        const roll = smoothStep(t, 0.82);
        const alpha = smoothStep(1 - t, 0.2);
        const baseY = y + 9.5;
        const startX = x + Math.max(textStart * 0.75, 8);
        const sceneW = Math.max(54, Math.min(span - 4, 155));

        c.save();
        c.globalAlpha = alpha;

        // 1. Bold ukiyo-e crimson rising sun glowing behind the curling wave crest!
        const sunX = startX + sceneW * 0.48;
        const sunY = baseY - 12.5;
        const sunR = 11.8 * Math.min(1, t / 0.22);
        if (sunR > 0.5) {
          c.save();
          const sunG = c.createRadialGradient(sunX - 2, sunY - 2, 1, sunX, sunY, sunR);
          sunG.addColorStop(0, '#c82828');
          sunG.addColorStop(0.75, '#a82020');
          sunG.addColorStop(1, '#8c1818');
          c.fillStyle = sunG;
          c.beginPath();
          c.arc(sunX, sunY, sunR, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        // 2. Distant calm snow-capped Mt. Fuji framed in the low wave trough on the right
        const fujiX = startX + sceneW * 0.84;
        c.save();
        c.globalAlpha = alpha * Math.min(1, t / 0.25) * 0.92;
        c.fillStyle = '#1b3b5c';
        c.strokeStyle = '#0e1e30';
        c.lineWidth = 0.65;
        c.beginPath();
        c.moveTo(fujiX - 13, baseY);
        c.quadraticCurveTo(fujiX - 3.8, baseY - 4.8, fujiX - 1.6, baseY - 10.2);
        c.lineTo(fujiX + 1.6, baseY - 10.2);
        c.quadraticCurveTo(fujiX + 3.8, baseY - 4.8, fujiX + 13, baseY);
        c.closePath();
        c.fill();
        c.stroke();
        c.fillStyle = '#f5efe0';
        c.beginPath();
        c.moveTo(fujiX - 1.6, baseY - 10.2);
        c.lineTo(fujiX + 1.6, baseY - 10.2);
        c.lineTo(fujiX + 4.2, baseY - 6.6);
        c.lineTo(fujiX + 1.6, baseY - 7.5);
        c.lineTo(fujiX, baseY - 6.1);
        c.lineTo(fujiX - 1.8, baseY - 7.5);
        c.lineTo(fujiX - 4.2, baseY - 6.6);
        c.closePath();
        c.fill();
        c.restore();

        // 3. Dramatic sweeping main Prussian-blue Hokusai wave curling right across the crimson sun!
        const waveX = startX + 16 + roll * Math.min(sceneW * 0.24, 24);
        const waveH = 23.5 * riseEase;
        c.save();
        c.translate(waveX, baseY);

        // Cream outer foam spine silhouette along the crest back
        c.fillStyle = '#f5efe0';
        c.strokeStyle = '#132a44';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(-22, 0);
        c.bezierCurveTo(-15, -waveH * 0.96, 3, -waveH * 1.24, 20, -waveH * 0.88);
        c.bezierCurveTo(25, -waveH * 0.72, 17, -waveH * 0.42, 10, -waveH * 0.56);
        c.bezierCurveTo(1, -waveH * 0.72, -4, -waveH * 0.14, 15, 0);
        c.closePath();
        c.fill();
        c.stroke();

        // Deep Prussian-indigo & slate-cerulean inner woodblock body
        const wg = c.createLinearGradient(-18, -waveH, 16, 2);
        wg.addColorStop(0, '#689cb5');
        wg.addColorStop(0.38, '#2b5d83');
        wg.addColorStop(0.78, '#16324f');
        wg.addColorStop(1, '#0e2238');
        c.fillStyle = wg;
        c.beginPath();
        c.moveTo(-19.5, 0);
        c.bezierCurveTo(-13, -waveH * 0.82, 1, -waveH * 1.06, 14.5, -waveH * 0.78);
        c.bezierCurveTo(16, -waveH * 0.58, 9, -waveH * 0.48, 6.5, -waveH * 0.54);
        c.bezierCurveTo(-1, -waveH * 0.65, -4, -waveH * 0.12, 14.5, 0);
        c.closePath();
        c.fill();

        // Flowing woodblock indigo & cerulean interior rib striations
        for (const [sc, col, lw] of [
          [0.84, '#6fa3be', 1.15],
          [0.64, '#f5efe0', 0.85],
          [0.46, '#6fa3be', 0.95],
          [0.28, '#0f253c', 0.9],
        ] as const) {
          c.strokeStyle = col;
          c.lineWidth = lw;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(-17 * sc, -0.5);
          c.bezierCurveTo(-9 * sc, -waveH * 0.75 * sc, 2 * sc, -waveH * 0.88 * sc, 11.5 * sc, -waveH * 0.58 * sc);
          c.stroke();
        }

        // Feathery branching Hokusai seafoam claw clusters crowning the curl over the red sun
        const claws: readonly [number, number, number, number][] = [
          [5, -waveH * 1.02, -0.35, 3.6],
          [11.5, -waveH * 0.95, 0.08, 4.1],
          [17.2, -waveH * 0.82, 0.52, 4.0],
          [20.2, -waveH * 0.64, 0.95, 3.3],
          [-2.5, -waveH * 0.95, -0.78, 2.9],
        ];
        for (let cl = 0; cl < claws.length; cl++) {
          const [cx0, cy0, ca, csz] = claws[cl]!;
          drawFoamCluster(c, cx0, cy0 + Math.sin(t * 11 + cl) * 0.6, ca, csz * riseEase);
        }
        c.restore();

        // 4. Sweeping organic layered foreground swells rolling across the task line (no boxy bar!)
        const fgShift = roll * 10;
        const drawSwell = (ox: number, w: number, h: number, fill: string) => {
          c.save();
          c.fillStyle = fill;
          c.strokeStyle = '#132a44';
          c.lineWidth = 0.65;
          c.beginPath();
          c.moveTo(ox, baseY + 1);
          c.bezierCurveTo(ox + w * 0.28, baseY - h, ox + w * 0.62, baseY - h * 1.12, ox + w, baseY - h * 0.22);
          c.quadraticCurveTo(ox + w * 0.65, baseY + 1.5, ox, baseY + 1);
          c.closePath();
          c.fill();
          c.stroke();
          c.strokeStyle = '#f5efe0';
          c.lineWidth = 1.45;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(ox + w * 0.14, baseY - h * 0.45);
          c.quadraticCurveTo(ox + w * 0.48, baseY - h * 1.02, ox + w * 0.86, baseY - h * 0.42);
          c.stroke();
          c.restore();
        };

        drawSwell(startX + 4 + fgShift * 0.4, sceneW * 0.52, 8.8 * riseEase, '#16324f');
        drawSwell(startX + sceneW * 0.36 + fgShift * 0.55, sceneW * 0.56, 6.8 * riseEase, '#2b5d83');
        drawFoamCluster(c, startX + sceneW * 0.32 + fgShift * 0.4, baseY - 8.4 * riseEase, 0.2, 2.7 * riseEase);

        c.restore();
      },
    });

    // Scattered crisp vintage-cream spray specks arcing directly across the crimson sun & crest
    const sprayOriginX = x + Math.max(textStart * 0.75, 8) + 28;
    for (let i = 0; i < 16; i++) {
      addP({
        life: rnd(0.45, 0.76),
        delay: 0.18 + i * 0.032,
        x: sprayOriginX + rnd(-6, 36),
        y: y - rnd(4, 14),
        vx: rnd(12, 42),
        vy: rnd(-24, 4),
        sz: i % 3 === 0 ? rnd(1.5, 2.2) : rnd(0.8, 1.4),
        update(p, dt) {
          p.vy! += 58 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.94;
          c.fillStyle = '#f5efe0';
          c.strokeStyle = '#132a44';
          c.lineWidth = 0.5;
          c.beginPath();
          c.arc(p.x!, p.y!, Math.max(0.4, p.sz! * (1 - t * 0.25)), 0, Math.PI * 2);
          c.fill();
          if (p.sz! > 1.4) c.stroke();
        },
      });
    }
    return;
  }

  // 10. Ghibli Soot Sprites (Susuwatari): fuzzy spiky coal sprites with big white eyes scampering across task text carrying pastel konpeito star candies!
  if (id === 'sootSprites') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(52, Math.min(rowWidth, 235));
    const candyCols = ['#f472b6', '#fde047', '#7dd3fc', '#86efac', '#c4b5fd', '#fdba74'] as const;

    const spriteCount = 6;
    for (let i = 0; i < spriteCount; i++) {
      const candyCol = candyCols[i % candyCols.length]!;
      const targetX = 14 + ((i + 0.5) / spriteCount) * Math.max(28, span - 10);
      const rBody = i % 2 === 0 ? 5.8 : 4.9;
      const laneY = y + (i % 2 === 0 ? 1.5 : -3.5);
      const ph = i * 1.4;

      addP({
        life: 1.06,
        delay: i * 0.06,
        draw(c, _p, t) {
          const runU = Math.min(1, t / 0.72);
          const ease = 1 - Math.pow(1 - runU, 1.85);
          const sx = x + ease * targetX;
          const moving = 1 - smoothStep(runU - 0.71, 0.29);
          const hop = Math.abs(Math.sin(t * 28 + ph)) * 3.8 * moving;
          const sy = laneY - hop;
          const pop = t < 0.14 ? t / 0.14 : 1;
          const alpha = smoothStep(1 - t, 0.2);

          c.save();
          c.globalAlpha = alpha;
          c.translate(sx, sy);
          c.scale(pop, pop);

          // Tiny scurrying stick legs + lifted arms holding the konpeito candy!
          const kick = Math.sin(t * 32 + ph) * 2.5 * moving;
          c.strokeStyle = '#18181b';
          c.lineWidth = 1.05;
          c.lineCap = 'round';
          c.beginPath();
          // Legs
          c.moveTo(-2.0, rBody - 1);
          c.lineTo(-2.6 + kick, rBody + 3.2);
          c.moveTo(2.0, rBody - 1);
          c.lineTo(2.6 - kick, rBody + 3.2);
          // Raised tiny arms holding candy overhead
          c.moveTo(-rBody * 0.6, -rBody * 0.35);
          c.lineTo(-2.8, -rBody - 2.6);
          c.moveTo(rBody * 0.6, -rBody * 0.35);
          c.lineTo(2.8, -rBody - 2.6);
          c.stroke();

          // Soft rim glow on dark themes so fuzzy ink-black Susuwatari pop cleanly!
          if (!light) {
            const rg = c.createRadialGradient(0, 0, rBody * 0.4, 0, 0, rBody + 4.5);
            rg.addColorStop(0, 'rgba(226, 232, 240, 0.26)');
            rg.addColorStop(1, 'rgba(226, 232, 240, 0)');
            c.fillStyle = rg;
            c.beginPath();
            c.arc(0, 0, rBody + 4.5, 0, Math.PI * 2);
            c.fill();
          }

          // Fuzzy spiky black Susuwatari coal body (16 organic soot spikes)
          c.fillStyle = '#09090b';
          c.strokeStyle = light ? '#09090b' : '#71717a';
          c.lineWidth = light ? 0.65 : 0.9;
          c.beginPath();
          const spikes = 16;
          for (let k = 0; k < spikes * 2; k++) {
            const a = (k / (spikes * 2)) * Math.PI * 2 + t * 1.4;
            const rad = k % 2 === 0 ? rBody + 1.4 : rBody - 0.6;
            const px = Math.cos(a) * rad;
            const py = Math.sin(a) * rad;
            if (k === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.closePath();
          c.fill();
          c.stroke();

          // Huge expressive white Ghibli eyes with curious darting black pupils!
          const lookX = Math.sin(t * 9 + ph) * 0.55;
          for (const ex of [-2.0, 2.0]) {
            c.fillStyle = '#ffffff';
            c.beginPath();
            c.arc(ex, -0.6, 1.95, 0, Math.PI * 2);
            c.fill();
            c.fillStyle = '#09090b';
            c.beginPath();
            c.arc(ex + lookX, -0.6, 0.85, 0, Math.PI * 2);
            c.fill();
          }

          // Translucent pastel spiky Japanese konpeito star candy carried overhead!
          c.save();
          c.translate(0, -rBody - 4.2);
          c.rotate(Math.sin(t * 10 + ph) * 0.2);
          c.fillStyle = candyCol;
          c.strokeStyle = 'rgba(255, 255, 255, 0.72)';
          c.lineWidth = 0.55;
          c.beginPath();
          for (let s = 0; s < 12; s++) {
            const a = (s / 12) * Math.PI * 2;
            const cr = s % 2 === 0 ? 3.2 : 1.9;
            if (s === 0) c.moveTo(Math.cos(a) * cr, Math.sin(a) * cr);
            else c.lineTo(Math.cos(a) * cr, Math.sin(a) * cr);
          }
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();

          c.restore();
        },
      });
    }
    return;
  }

  // 11. Ghibli Kodama: glowing pale forest spirits popping along the task text, tilting & rattling their oversized bobbling heads amidst mint firefly mist!
  if (id === 'kodamaSpirit') {
    const span = Math.max(48, Math.min(rowWidth, 230));
    const count = 4;

    // Soft bioluminescent forest-emerald mist aura drifting across the checkbox and text
    addP({
      life: 1.15,
      draw(c, _p, t) {
        const env = Math.sin(t * Math.PI);
        c.save();
        c.globalAlpha = env * (light ? 0.25 : 0.34);
        const mg = c.createLinearGradient(x - 10, y, x + span + 12, y);
        mg.addColorStop(0, 'rgba(110, 231, 183, 0)');
        mg.addColorStop(0.2, '#6ee7b7');
        mg.addColorStop(0.8, '#34d399');
        mg.addColorStop(1, 'rgba(110, 231, 183, 0)');
        c.fillStyle = mg;
        c.beginPath();
        c.roundRect(x - 10, y - 10, span + 22, 22, 10);
        c.fill();
        c.restore();
      },
    });

    for (let i = 0; i < count; i++) {
      const kx = x + (i === 0 ? 2 : 16 + (i / (count - 1)) * Math.max(24, span - 16));
      const ky = y + (i % 2 === 0 ? 1 : -2);
      const scale = i === 0 ? 1.0 : 0.78 + (i % 2) * 0.14;
      const rattleStart = 0.24 + i * 0.12;

      addP({
        life: 1.12,
        delay: i * 0.08,
        draw(c, _p, t) {
          const rise = smoothStep(t, 0.2);
          const alpha = rise * smoothStep(1 - t, 0.22);
          // Iconic eerie Princess Mononoke head-tilt & rapid clicking rattle!
          const rattle = Math.max(0, Math.min(1, (t - rattleStart) / 0.36));
          const headTilt = Math.sin(t * 4 + i * 2) * 0.18
            + Math.sin(rattle * Math.PI * 6) * Math.sin(rattle * Math.PI) * 0.42;

          c.save();
          c.globalAlpha = alpha;
          c.translate(kx, ky + (1 - rise) * 6);
          c.scale(scale, scale);

          // Soft pale bioluminescent aura around each Kodama
          const ag = c.createRadialGradient(0, -5, 1, 0, -5, 13);
          ag.addColorStop(0, 'rgba(236, 253, 245, 0.78)');
          ag.addColorStop(0.55, 'rgba(110, 231, 183, 0.32)');
          ag.addColorStop(1, 'rgba(110, 231, 183, 0)');
          c.fillStyle = ag;
          c.beginPath();
          c.arc(0, -5, 13, 0, Math.PI * 2);
          c.fill();

          // Slender translucent white spirit body
          c.fillStyle = light ? '#f8fafc' : '#ecfdf5';
          c.strokeStyle = light ? '#64748b' : '#a7f3d0';
          c.lineWidth = 0.85;
          c.beginPath();
          c.moveTo(-3.2, 5.5);
          c.quadraticCurveTo(-3.6, -1, -2.0, -4.0);
          c.lineTo(2.0, -4.0);
          c.quadraticCurveTo(3.6, -1, 3.2, 5.5);
          c.quadraticCurveTo(0, 6.4, -3.2, 5.5);
          c.closePath();
          c.fill();
          c.stroke();

          // Oversized bobbling round Kodama head with asymmetric hollow eyes & tiny "o" mouth!
          c.save();
          c.translate(0, -7.8);
          c.rotate(headTilt);
          c.fillStyle = '#ffffff';
          c.strokeStyle = light ? '#475569' : '#6ee7b7';
          c.lineWidth = 0.9;
          c.beginPath();
          c.ellipse(0, 0, 5.4, 4.8, 0.08, 0, Math.PI * 2);
          c.fill();
          c.stroke();

          // Signature asymmetric dark hollow eyes & tiny surprised circle mouth
          c.fillStyle = '#0f172a';
          c.beginPath();
          c.arc(-2.0, -0.5, 1.2, 0, Math.PI * 2);
          c.arc(1.9, -0.8, 0.95, 0, Math.PI * 2);
          c.arc(0.1, 1.9, 0.85, 0, Math.PI * 2);
          c.fill();

          // Subtle clicking rattle motion arcs beside the head while rattling!
          if (rattle > 0 && rattle < 1) {
            c.globalAlpha = alpha * Math.sin(rattle * Math.PI);
            c.strokeStyle = light ? '#059669' : '#6ee7b7';
            c.lineWidth = 0.85;
            c.beginPath();
            c.arc(0, 0, 7.6, -0.5, 0.4);
            c.stroke();
            c.beginPath();
            c.arc(0, 0, 7.6, Math.PI - 0.4, Math.PI + 0.5);
            c.stroke();
          }
          c.restore();
          c.restore();
        },
      });
    }

    // Floating emerald forest fireflies drifting around the Kodama
    for (let f = 0; f < 10; f++) {
      addP({
        life: rnd(0.75, 1.08),
        delay: rnd(0, 0.25),
        x: x + rnd(-4, span),
        y: y + rnd(-10, 6),
        vy: rnd(-18, -6),
        ph: rnd(0, Math.PI * 2),
        update(p, dt, t) {
          p.x! += Math.sin(t * 5 + p.ph!) * 10 * dt;
          p.y! += p.vy! * dt;
        },
        draw(c, p, t) {
          const glow = Math.sin(t * Math.PI) * (0.5 + 0.5 * Math.sin(t * 16 + p.ph!));
          c.globalAlpha = glow;
          c.fillStyle = light ? '#059669' : '#a7f3d0';
          c.beginPath();
          c.arc(p.x!, p.y!, 1.6, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // 12. Ghibli Catbus: grinning tabby-striped Catbus with glowing headlight eyes & scampering legs bounding across the task text with golden wind swirls!
  if (id === 'catbusDash') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(24, Math.min(rowWidth - 26, 240));

    fx.sweep('gold', 0.19, 0.5, [x, y + 5], [x + span * 0.4, y + 13], [x + span * 0.85, y + 5]);
    addP({
      life: 1.12,
      draw(c, _p, t) {
        const u = Math.min(1, t / 0.88);
        const alpha = smoothStep(t, 0.1) * smoothStep(1 - t, 0.18);
        const cx = x + 10 + u * span;
        const bound = Math.abs(Math.sin(t * 18)) * 4.2 * (1 - smoothStep(t - 0.62, 0.24));
        const cy = y - 2 - bound;

        c.save();
        c.globalAlpha = alpha;

        // Swirling golden-mint forest wind gust ribbon streaming behind the Catbus
        c.strokeStyle = light ? 'rgba(217, 119, 6, 0.42)' : 'rgba(253, 224, 71, 0.5)';
        c.lineWidth = 1.6;
        c.lineCap = 'round';
        for (const oy of [-4, 4]) {
          c.beginPath();
          const windStart = Math.max(x - 2, cx - 40);
          for (let i = 0; i <= 14; i++) {
            const f = i / 14;
            const wx = windStart + (cx - 12 - windStart) * f;
            const wy = y + oy + Math.sin(f * Math.PI * 3 - t * 20) * 3.2;
            if (i === 0) c.moveTo(wx, wy);
            else c.lineTo(wx, wy);
          }
          c.stroke();
        }

        c.save();
        c.translate(cx, cy);
        c.rotate(Math.sin(t * 18) * 0.06);

        // Glowing warm headlight beams projecting ahead across the text!
        const hg = c.createLinearGradient(11, -1, 25, -1);
        hg.addColorStop(0, 'rgba(254, 240, 138, 0.65)');
        hg.addColorStop(1, 'rgba(254, 240, 138, 0)');
        c.fillStyle = hg;
        c.beginPath();
        c.moveTo(11, -3);
        c.lineTo(25, -8);
        c.lineTo(25, 5);
        c.lineTo(11, 2);
        c.closePath();
        c.fill();

        // Bushy ringed tabby cat tail waving behind
        c.strokeStyle = '#92400e';
        c.lineWidth = 3.0;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-11, -1);
        c.bezierCurveTo(-15, -4.5 + Math.sin(t * 22) * 2.5, -17, 0.5, -19, -3.5 + Math.cos(t * 22) * 2);
        c.stroke();
        c.strokeStyle = '#d97706';
        c.lineWidth = 1.6;
        c.stroke();

        // Blur of 6 pairs of scampering cat legs underneath!
        c.strokeStyle = '#78350f';
        c.lineWidth = 1.6;
        for (let l = 0; l < 6; l++) {
          const lx = -9.5 + l * 3.8;
          const stride = Math.sin(t * 34 + l * 1.15) * 3.8;
          c.beginPath();
          c.moveTo(lx, 4.2);
          c.lineTo(lx + stride, 8.2);
          c.stroke();
        }

        // Warm amber-brown furry Catbus body
        const bg = c.createLinearGradient(0, -7, 0, 6);
        bg.addColorStop(0, '#f59e0b');
        bg.addColorStop(0.6, '#b45309');
        bg.addColorStop(1, '#78350f');
        c.fillStyle = bg;
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.85;
        c.beginPath();
        c.roundRect(-13, -6.5, 25, 11.8, 5.2);
        c.fill();
        c.stroke();

        // Pointed cat ears + warm destination signboard on top of brow
        c.fillStyle = '#b45309';
        c.beginPath();
        c.moveTo(4.5, -6.2);
        c.lineTo(6.4, -10.4);
        c.lineTo(8.8, -6.2);
        c.moveTo(8.6, -6.2);
        c.lineTo(10.8, -10.2);
        c.lineTo(11.8, -5.6);
        c.fill();
        c.stroke();

        // Classic dark tabby stripes + 3 warm lit Catbus passenger windows
        c.fillStyle = '#78350f';
        for (const sx of [-9.2, -4.5, 0.2]) {
          c.fillRect(sx, -6.2, 1.8, 2.5);
        }
        for (const wx of [-9.5, -4.8, -0.1]) {
          c.fillStyle = '#fef08a';
          c.strokeStyle = '#78350f';
          c.lineWidth = 0.65;
          c.beginPath();
          c.roundRect(wx, -2.6, 3.6, 4.0, 1.1);
          c.fill();
          c.stroke();
        }

        // Iconic twin glowing yellow headlight eyes + huge beaming Cheshire grin!
        c.fillStyle = '#fef08a';
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.6;
        c.beginPath();
        c.arc(7.4, -2.5, 1.65, 0, Math.PI * 2);
        c.arc(10.8, -2.5, 1.55, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        // Vertical slit cat pupils
        c.fillStyle = '#0f172a';
        c.fillRect(7.1, -3.5, 0.6, 2.0);
        c.fillRect(10.5, -3.5, 0.6, 2.0);
        // Wide glowing white Cheshire teeth grin
        c.fillStyle = '#ffffff';
        c.strokeStyle = '#451a03';
        c.lineWidth = 0.6;
        c.beginPath();
        c.moveTo(5.6, 0.8);
        c.quadraticCurveTo(9.0, 4.2, 12.2, 0.9);
        c.quadraticCurveTo(9.0, 1.9, 5.6, 0.8);
        c.closePath();
        c.fill();
        c.stroke();

        c.restore();
        c.restore();
      },
    });

    // Fluttering autumn forest leaves kicked up in the Catbus's wake!
    const leafCols = ['#f59e0b', '#ea580c', '#16a34a', '#eab308'] as const;
    for (let i = 0; i < 10; i++) {
      const f = i / 9;
      addP({
        life: rnd(0.52, 0.82),
        delay: f * 0.62,
        x: x + f * span,
        y: y + rnd(-3, 5),
        vx: rnd(-26, -6),
        vy: rnd(-30, -8),
        rot: rnd(0, Math.PI * 2),
        spin: rnd(-6, 6),
        col: leafCols[i % leafCols.length]!,
        update(p, dt) {
          p.vy! += 48 * dt;
          p.x! += p.vx! * dt;
          p.y! += p.vy! * dt;
          p.rot! += p.spin! * dt;
        },
        draw(c, p, t) {
          c.globalAlpha = Math.sin(t * Math.PI) * 0.92;
          c.translate(p.x!, p.y!);
          c.rotate(p.rot!);
          c.fillStyle = p.col!;
          c.beginPath();
          c.ellipse(0, 0, 2.8, 1.5, 0, 0, Math.PI * 2);
          c.fill();
        },
      });
    }
    return;
  }

  // 13. Ghibli Paper Birds (Spirited Away katashiro): swirling flock of crisp folded white origami paper figures spiraling out of the checkbox across the task text!
  if (id === 'paperShikigami') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(54, Math.min(rowWidth, 245));

    // Soft pale spirit-wind ribbon guiding the swirling paper flock
    addP({
      life: 1.04,
      draw(c, _p, t) {
        const front = Math.min(1, t / 0.5);
        c.save();
        c.globalAlpha = Math.sin(t * Math.PI) * (light ? 0.34 : 0.42);
        c.strokeStyle = light ? '#0ea5e9' : '#bae6fd';
        c.lineWidth = 1.4;
        c.lineCap = 'round';
        c.beginPath();
        for (let i = 0; i <= 28; i++) {
          const f = (i / 28) * front;
          const sx = x + f * span;
          const sy = y + Math.sin(f * Math.PI * 3.0 - t * 8) * 9;
          if (i === 0) c.moveTo(sx, sy);
          else c.lineTo(sx, sy);
        }
        c.stroke();
        c.restore();
      },
    });

    // 16 crisp white folded katashiro paper figures streaming in an airy spiraling ribbon flock!
    for (let i = 0; i < 16; i++) {
      const ph = i * 0.38;
      const laneAmp = 6 + (i % 4) * 3.4;
      const laneY = ((i % 3) - 1) * 4.5;
      addP({
        life: 0.96,
        delay: i * 0.045,
        draw(c, _p, t) {
          const u = Math.min(1, t / 0.88);
          const alpha = smoothStep(t, 0.12) * smoothStep(1 - t, 0.22) * 0.96;
          const px = x + u * span + Math.cos(u * 9 + ph) * 5;
          const py = y + laneY + Math.sin(u * Math.PI * 3.0 + ph) * laneAmp - u * 3.5;
          const flap = Math.sin(t * 22 + ph);
          const ang = Math.atan2(Math.cos(u * Math.PI * 3 + ph) * laneAmp * 3 * Math.PI, span) * 0.65 + flap * 0.14;

          c.save();
          c.globalAlpha = alpha;
          c.translate(px, py);
          c.rotate(ang);
          c.scale(1, 0.55 + 0.45 * Math.abs(flap));

          // Crisp white folded katashiro paper doll silhouette (head, outstretched arms, flared paper skirt)
          c.fillStyle = '#ffffff';
          c.strokeStyle = light ? '#64748b' : '#94a3b8';
          c.lineWidth = 0.7;
          c.lineJoin = 'miter';
          c.beginPath();
          c.moveTo(0, -4.8);
          c.lineTo(1.6, -2.6);
          c.lineTo(5.2, -1.6);
          c.lineTo(4.6, 0.2);
          c.lineTo(1.7, -0.2);
          c.lineTo(3.2, 4.6);
          c.lineTo(0, 3.2);
          c.lineTo(-3.2, 4.6);
          c.lineTo(-1.7, -0.2);
          c.lineTo(-4.6, 0.2);
          c.lineTo(-5.2, -1.6);
          c.lineTo(-1.6, -2.6);
          c.closePath();
          c.fill();
          c.stroke();

          // Subtle center origami crease line
          c.strokeStyle = 'rgba(100, 116, 139, 0.35)';
          c.lineWidth = 0.45;
          c.beginPath();
          c.moveTo(0, -4.6);
          c.lineTo(0, 3.1);
          c.stroke();
          c.restore();
        },
      });
    }
    return;
  }

  // 14. Ninja smoke bomb (Kawarimi no Jutsu!): checkbox puffs invisible in billowing manga smoke leaving a wooden substitution log + glinting kunai zipping across the text!
  if (id === 'ninjaSmoke') {
    fx.ripple('graphite', 0.03, 0.41, x, y + 5, 19, 5);
    fx.ripple('graphite', 0.75, 0.38, x, y + 5, 24, 6);
    smokeSwapCheckbox(opts.boxEl);
    shakeElement(opts.rowEl);
    const span = Math.max(24, Math.min(rowWidth - 14, 240));

    // 1. Detailed wooden Kawarimi substitution log stump sitting right on the hidden checkbox!
    addP({
      life: 1.06,
      draw(c, _p, t) {
        if (t < 0.08 || t > 0.84) return;
        const pop = t < 0.18 ? (t - 0.08) / 0.1 : 1;
        const fade = t < 0.72 ? 1 : Math.max(0, (0.84 - t) / 0.12);
        const hop = Math.max(0, Math.sin(Math.min(1, (t - 0.08) / 0.24) * Math.PI)) * 3.5;

        c.save();
        c.globalAlpha = fade;
        c.translate(x, y - hop);
        c.scale(pop, pop);
        c.rotate(-0.14);

        // Wooden bark cylinder log body
        const lg = c.createLinearGradient(-6, 0, 6, 0);
        lg.addColorStop(0, '#78350f');
        lg.addColorStop(0.45, '#b45309');
        lg.addColorStop(1, '#451a03');
        c.fillStyle = lg;
        c.strokeStyle = '#292524';
        c.lineWidth = 0.9;
        c.beginPath();
        c.roundRect(-6.2, -5.8, 12.4, 12.2, 2.0);
        c.fill();
        c.stroke();

        // Bark groove lines
        c.strokeStyle = 'rgba(41, 37, 36, 0.5)';
        c.lineWidth = 0.65;
        c.beginPath();
        c.moveTo(-2.5, -2.5);
        c.lineTo(-2.5, 4.8);
        c.moveTo(2.4, -1.8);
        c.lineTo(2.4, 5.0);
        c.stroke();

        // Cut pale wood top cross-section with growth ring!
        c.fillStyle = '#fde68a';
        c.strokeStyle = '#78350f';
        c.lineWidth = 0.75;
        c.beginPath();
        c.ellipse(0, -5.2, 6.1, 2.3, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.strokeStyle = '#d97706';
        c.lineWidth = 0.5;
        c.beginPath();
        c.ellipse(0, -5.2, 3.2, 1.1, 0, 0, Math.PI * 2);
        c.stroke();

        // Cheeky tiny green ninja-log leaf sprouting off the side!
        c.fillStyle = '#22c55e';
        c.strokeStyle = '#14532d';
        c.lineWidth = 0.65;
        c.beginPath();
        c.moveTo(5.8, -1.5);
        c.quadraticCurveTo(10.5, -5.5, 11.2, -1.2);
        c.quadraticCurveTo(9.0, 1.0, 5.8, -1.5);
        c.closePath();
        c.fill();
        c.stroke();
        c.restore();
      },
    });

    // 2. Dramatic anime billowing white/cool-gray smoke-bomb clouds bursting on swap & return!
    for (let burst = 0; burst < 2; burst++) {
      const delay = burst === 0 ? 0 : 0.72;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + rnd(-0.2, 0.2);
        const sp = rnd(10, 24);
        addP({
          life: burst === 0 ? rnd(0.42, 0.62) : rnd(0.32, 0.48),
          delay,
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 6,
          r0: rnd(4.2, 6.8),
          update(p, dt) {
            p.vx! *= Math.pow(0.08, dt);
            p.vy! *= Math.pow(0.08, dt);
            p.x! += p.vx! * dt;
            p.y! += p.vy! * dt;
          },
          draw(c, p, t) {
            const rad = Math.max(0.5, p.r0! * (0.55 + t * 0.9));
            c.globalAlpha = smoothStep(t, 0.12) * ((1 - t) * 0.92);
            c.fillStyle = i % 2 === 0 ? '#ffffff' : '#e2e8f0';
            c.strokeStyle = light ? '#64748b' : '#94a3b8';
            c.lineWidth = 0.8;
            c.beginPath();
            c.arc(p.x!, p.y!, rad, 0, Math.PI * 2);
            c.fill();
            c.stroke();
          },
        });
      }
    }

    // 3. Twin glinting steel kunai with fluttering crimson silk ribbon tails zipping cleanly across the task text!
    for (let k = 0; k < 2; k++) {
      const ky = y + (k === 0 ? -5.5 : 5.5);
      addP({
        life: 0.72,
        delay: 0.08 + k * 0.14,
        draw(c, _p, t) {
          const u = Math.min(1, t / 0.55);
          const ease = 1 - Math.pow(1 - u, 2.2);
          const kx = x + 8 + ease * span;
          const alpha = smoothStep(1 - t, 0.24);

          c.save();
          c.globalAlpha = alpha;
          // Trailing crimson silk ribbon
          c.strokeStyle = '#ef4444';
          c.lineWidth = 1.5;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(kx - 10, ky);
          c.quadraticCurveTo(kx - 20, ky + Math.sin(t * 32 + k * 2) * 3.5, kx - 30, ky - Math.cos(t * 28) * 2.5);
          c.stroke();

          // Steel diamond kunai blade + wrapped handle + pommel ring
          c.translate(kx, ky);
          c.fillStyle = '#e2e8f0';
          c.strokeStyle = '#1e293b';
          c.lineWidth = 0.8;
          c.beginPath();
          c.moveTo(7.5, 0);
          c.lineTo(1.2, -2.5);
          c.lineTo(-2.5, 0);
          c.lineTo(1.2, 2.5);
          c.closePath();
          c.fill();
          c.stroke();
          // Handle + finger ring
          c.strokeStyle = '#334155';
          c.lineWidth = 1.6;
          c.beginPath();
          c.moveTo(-2.5, 0);
          c.lineTo(-7.2, 0);
          c.stroke();
          c.strokeStyle = '#94a3b8';
          c.lineWidth = 1.0;
          c.beginPath();
          c.arc(-9.0, 0, 1.8, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        },
      });
    }
    return;
  }

  // 17. Ninja shadow dash (Kage Bunshin): crisp anime shinobi with hooded mask, steel headband,
  //     billowing tapered crimson scarf & reverse-grip ninjato dashing through electric-indigo shadow clones!
  if (id === 'shadowClone') {
    recoilCheckbox(opts.boxEl);
    const span = Math.max(36, Math.min(rowWidth - 8, 240));

    const drawShinobi = (
      c: CanvasRenderingContext2D,
      nx: number,
      ny: number,
      suitDark: string,
      suitMid: string,
      scarfCol: string,
      eyeCol: string,
      phase: number,
      isClone: boolean,
    ) => {
      c.save();
      c.translate(nx, ny);
      c.rotate(0.14);
      const wave1 = Math.sin(phase * 26) * 2.2;
      const wave2 = Math.cos(phase * 22) * 1.8;

      // 1. Tapered billowing two-tail crimson shinobi scarf streaming behind the neck
      c.fillStyle = scarfCol;
      c.beginPath();
      c.moveTo(0.2, -5.0);
      c.bezierCurveTo(-5.2, -7.2 + wave1, -10.8, -3.4 + wave2, -16.8, -5.8 + wave1 * 0.8);
      c.bezierCurveTo(-11.2, -1.6 + wave2, -5.6, -4.6 + wave1, -0.4, -2.8);
      c.closePath();
      c.fill();
      // Shorter trailing scarf ribbon tail
      c.beginPath();
      c.moveTo(-0.2, -4.2);
      c.bezierCurveTo(-4.8, -4.8 - wave2 * 0.7, -9.2, -1.2 + wave1 * 0.7, -13.2, -2.4 - wave2 * 0.6);
      c.bezierCurveTo(-8.8, -0.2 + wave1 * 0.5, -4.6, -3.2 - wave2 * 0.5, -0.6, -2.6);
      c.closePath();
      c.fill();

      // 2. Reverse-grip ninjato blade slung along the trailing arm + scabbard on back
      c.strokeStyle = isClone ? '#818cf8' : '#cbd5e1';
      c.lineWidth = 1.15;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(-1.2, -3.4);
      c.lineTo(-7.2, -9.2);
      c.stroke();
      // Held trailing kunai / short blade glinting behind hand
      c.strokeStyle = isClone ? '#93c5fd' : '#f8fafc';
      c.lineWidth = 1.25;
      c.beginPath();
      c.moveTo(-10.2, -0.8);
      c.lineTo(-15.2, -2.6);
      c.stroke();

      // 3. Sculpted athletic shinobi legs (wide tapered shinobi pants + wrapped shins, zero stick lines!)
      // Trailing push-off leg
      c.fillStyle = suitMid;
      c.beginPath();
      c.moveTo(-2.4, 0.2);
      c.lineTo(-7.2, 3.6);
      c.lineTo(-11.6, 4.2);
      c.lineTo(-11.0, 5.6);
      c.lineTo(-6.0, 5.2);
      c.lineTo(-0.8, 1.8);
      c.closePath();
      c.fill();

      // Front bent driving sprint leg with shin wrap
      c.fillStyle = suitDark;
      c.beginPath();
      c.moveTo(-1.2, -0.2);
      c.lineTo(4.2, 1.8);
      c.lineTo(1.8, 7.2);
      c.lineTo(-0.2, 6.6);
      c.lineTo(1.4, 2.8);
      c.lineTo(-2.6, 1.4);
      c.closePath();
      c.fill();

      // 4. Sculpted leaning shinobi tunic, shoulder armor & trailing sleeve
      c.fillStyle = suitDark;
      c.beginPath();
      c.moveTo(3.4, -4.2);
      c.lineTo(1.8, 1.4);
      c.lineTo(-3.6, 1.2);
      c.lineTo(-2.2, -4.4);
      c.closePath();
      c.fill();
      // Trailing arm swept cleanly back in ninja sprint posture
      c.fillStyle = suitMid;
      c.beginPath();
      c.moveTo(-1.0, -3.6);
      c.lineTo(-10.4, -1.2);
      c.lineTo(-9.8, 0.5);
      c.lineTo(-1.6, -1.2);
      c.closePath();
      c.fill();
      // Crimson waist obi sash accent
      c.fillStyle = scarfCol;
      c.fillRect(-3.4, -0.6, 5.4, 1.5);

      // 5. Hooded shinobi head (zukin) with metallic headband plate (hitai-ate) & piercing narrowed eyes!
      c.fillStyle = suitDark;
      c.beginPath();
      c.ellipse(3.6, -6.4, 3.2, 3.0, 0.1, 0, Math.PI * 2);
      c.fill();
      // Metallic forehead plate
      c.fillStyle = isClone ? '#a5b4fc' : '#94a3b8';
      c.fillRect(3.2, -8.3, 3.3, 1.3);
      // Narrowed fierce glowing cyan eye slit
      c.fillStyle = eyeCol;
      c.beginPath();
      c.moveTo(4.1, -6.5);
      c.lineTo(6.5, -6.9);
      c.lineTo(6.1, -5.8);
      c.lineTo(4.2, -5.9);
      c.closePath();
      c.fill();
      c.restore();
    };

    addP({
      life: 1.12,
      draw(c, _p, t) {
        const dashU = Math.min(1, t / 0.56);
        const ease = 1 - Math.pow(1 - dashU, 2.2);
        const alpha = smoothStep(t, 0.1) * (1 - smoothStep(t - 0.78, 0.22));

        c.save();
        c.globalAlpha = alpha;

        // Crisp tapering wind-shear speed lines slicing along the dash track
        for (let s = 0; s < 4; s++) {
          const sy = y - 6.5 + s * 4.4;
          const sg = c.createLinearGradient(x + 4, sy, x + 8 + ease * span, sy);
          sg.addColorStop(0, 'rgba(79, 70, 229, 0)');
          sg.addColorStop(0.65, light ? 'rgba(79, 70, 229, 0.36)' : 'rgba(129, 140, 248, 0.45)');
          sg.addColorStop(1, 'rgba(56, 189, 248, 0.55)');
          c.strokeStyle = sg;
          c.lineWidth = s % 2 === 0 ? 1.1 : 0.7;
          c.beginPath();
          c.moveTo(x + 4 + smoothStep(t - 0.46, 0.47) * (4 + span), sy);
          c.lineTo(x + 8 + ease * span, sy);
          c.stroke();
        }

        // 4 fading translucent electric-indigo Kage Bunshin shadow-clone afterimages
        const clones = 4;
        for (let i = 0; i < clones; i++) {
          const cf = i / clones;
          if (ease >= cf) {
            const arrival = 0.56 * (1 - (1 - cf) ** (1 / 2.2));
            const age = t - arrival;
            const cloneAlpha = smoothStep(age, 0.068) * (1 - smoothStep(age, 0.56)) * 0.56 * alpha;
            c.save();
            c.globalAlpha = cloneAlpha;
            drawShinobi(
              c,
              x + 10 + cf * span,
              y - 0.5,
              '#4338ca',
              '#6366f1',
              '#f43f5e',
              '#38bdf8',
              t - i * 0.14,
              true,
            );
            c.restore();
          }
        }

        // Lead dark shinobi landing sharply at the end of the task text!
        drawShinobi(
          c,
          x + 10 + ease * span,
          y - 0.5,
          light ? '#0f172a' : '#f1f5f9',
          light ? '#1e293b' : '#cbd5e1',
          '#dc2626',
          '#38bdf8',
          t,
          false,
        );

        // Sharp cyan-white shinobi dash flash star at the finish!
        if (t >= 0.5 && t <= 0.88) {
          const lt = (t - 0.5) / 0.38;
          const gl = Math.sin(lt * Math.PI);
          const lx = x + 10 + span;
          c.fillStyle = '#38bdf8';
          drawStar4(c, lx + 3, y - 4, Math.max(0.4, 8.5 * gl), 1.6 * gl);
          c.fill();
          c.fillStyle = '#ffffff';
          drawStar4(c, lx + 3, y - 4, Math.max(0.3, 5.0 * gl), 1.0 * gl);
          c.fill();
        }
        c.restore();
      },
    });
    return;
  }
}
