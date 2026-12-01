import { useEffect, useRef, useState } from 'react';
import type { ActiveSeasonalEffectKey } from './theme';

/**
 * Full-viewport ambient canvas overlay for the seasonal free themes:
 * - Christmas Light / Dark (`snow:light` / `snow:dark`): 3-layer parallax
 *   snowfall with pre-rendered dendritic crystal sprites, soft bokeh discs,
 *   organic layered-sine wind gusts, and light/dark contrast adaptation so
 *   flakes remain clearly visible on snow-white paper without obscuring text.
 * - New Year's Eve (`fireworks:dark`): calm midnight celebration with gentle
 *   rising champagne-gold sparkles and occasional silky firework blooms near
 *   the upper sky.
 *
 * Lazy-loaded from NotesView only when a seasonal theme is active and the
 * device-local effect switch is on. Respects `prefers-reduced-motion: reduce`
 * and pauses animation frames whenever the document is hidden.
 */

interface SnowFlake {
  layer: 0 | 1 | 2;
  x: number;
  y: number;
  size: number;
  vy: number;
  vxBase: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  angle: number;
  spin: number;
  opacity: number;
  variant: 0 | 1;
}

interface SnowSprites {
  crystal: [HTMLCanvasElement, HTMLCanvasElement];
  soft: [HTMLCanvasElement, HTMLCanvasElement];
}

interface FireworkSpark {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  twinklePhase: number;
}

interface ChampagneMote {
  x: number;
  y: number;
  vy: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  radius: number;
  alpha: number;
  gold: boolean;
}

function makeCrystalSprite(size: number, dark: boolean, variant: 0 | 1): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;

  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.36;
  g.translate(cx, cy);
  g.shadowColor = dark ? 'rgba(205, 230, 255, 0.72)' : 'rgba(110, 148, 190, 0.62)';
  g.shadowBlur = size * 0.16;
  g.lineCap = 'round';

  const passes: readonly { color: string; width: number }[] = dark
    ? [{ color: 'rgba(255, 255, 255, 0.96)', width: Math.max(1.1, size * 0.055) }]
    : [
        { color: 'rgba(128, 166, 206, 0.85)', width: Math.max(2.1, size * 0.095) },
        { color: '#FFFFFF', width: Math.max(1.05, size * 0.052) },
      ];

  for (const pass of passes) {
    g.strokeStyle = pass.color;
    g.lineWidth = pass.width;
    for (let i = 0; i < 6; i++) {
      g.save();
      g.rotate((Math.PI / 3) * i);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -r);
      const b1 = r * 0.56;
      const bl1 = r * (variant === 0 ? 0.34 : 0.28);
      g.moveTo(0, -b1);
      g.lineTo(-bl1, -b1 - bl1 * 0.75);
      g.moveTo(0, -b1);
      g.lineTo(bl1, -b1 - bl1 * 0.75);
      if (variant === 0) {
        const b2 = r * 0.8;
        const bl2 = r * 0.18;
        g.moveTo(0, -b2);
        g.lineTo(-bl2, -b2 - bl2 * 0.7);
        g.moveTo(0, -b2);
        g.lineTo(bl2, -b2 - bl2 * 0.7);
      }
      g.stroke();
      g.restore();
    }
  }
  return c;
}

function makeSoftSnowSprite(size: number, dark: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;

  const cx = size / 2;
  const r = size * 0.44;
  const grad = g.createRadialGradient(cx, cx, 0, cx, cx, r);
  if (dark) {
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    grad.addColorStop(0.45, 'rgba(232, 244, 255, 0.62)');
    grad.addColorStop(1, 'rgba(210, 232, 255, 0)');
  } else {
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.42, 'rgba(190, 214, 238, 0.70)');
    grad.addColorStop(0.78, 'rgba(136, 170, 206, 0.32)');
    grad.addColorStop(1, 'rgba(136, 170, 206, 0)');
  }
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cx, r, 0, Math.PI * 2);
  g.fill();
  return c;
}

function createSnowSprites(dark: boolean): SnowSprites {
  return {
    crystal: [makeCrystalSprite(36, dark, 0), makeCrystalSprite(32, dark, 1)],
    soft: [makeSoftSnowSprite(24, dark), makeSoftSnowSprite(40, dark)],
  };
}

function createSnowFlakes(width: number, height: number): SnowFlake[] {
  // Scale density gently with viewport area while keeping writing calm.
  const count = Math.max(48, Math.min(115, Math.round((width * height) / 14500)));
  const flakes: SnowFlake[] = [];
  for (let i = 0; i < count; i++) {
    const roll = i / count;
    const layer: 0 | 1 | 2 = roll < 0.45 ? 0 : roll < 0.84 ? 1 : 2;
    const size =
      layer === 0
        ? 4 + Math.random() * 4.5
        : layer === 1
          ? 9.5 + Math.random() * 8
          : 15 + Math.random() * 9;
    flakes.push({
      layer,
      x: Math.random() * width,
      y: Math.random() * height,
      size,
      vy: layer === 0 ? 15 + Math.random() * 12 : layer === 1 ? 26 + Math.random() * 18 : 42 + Math.random() * 20,
      vxBase: (Math.random() - 0.5) * 8,
      swayAmp: layer === 0 ? 8 + Math.random() * 10 : 14 + Math.random() * 18,
      swayFreq: 0.45 + Math.random() * 0.75,
      phase: Math.random() * Math.PI * 2,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * (layer === 1 ? 0.72 : 0.28),
      opacity:
        layer === 0
          ? 0.36 + Math.random() * 0.28
          : layer === 1
            ? 0.58 + Math.random() * 0.28
            : 0.26 + Math.random() * 0.24,
      variant: i % 2 === 0 ? 0 : 1,
    });
  }
  return flakes;
}

const FIREWORK_PALETTES: readonly (readonly string[])[] = [
  ['#F8CE5C', '#FFE699', '#FFF8E1'],
  ['#FF8FA6', '#FFC2CF', '#FFE699'],
  ['#5CE8C8', '#B8F7E8', '#FFF8E1'],
  ['#F8CE5C', '#FF99AD', '#D4C2FF'],
];

function createChampagneMotes(width: number, height: number): ChampagneMote[] {
  const count = Math.max(24, Math.min(54, Math.round((width * height) / 30000)));
  const motes: ChampagneMote[] = [];
  for (let i = 0; i < count; i++) {
    motes.push({
      x: Math.random() * width,
      y: Math.random() * height,
      vy: 10 + Math.random() * 16,
      swayAmp: 6 + Math.random() * 12,
      swayFreq: 0.4 + Math.random() * 0.65,
      phase: Math.random() * Math.PI * 2,
      radius: 1 + Math.random() * 1.8,
      alpha: 0.22 + Math.random() * 0.36,
      gold: i % 3 !== 0,
    });
  }
  return motes;
}

function spawnFireworkBloom(sparks: FireworkSpark[], width: number, height: number): void {
  const palette = FIREWORK_PALETTES[Math.floor(Math.random() * FIREWORK_PALETTES.length)]!;
  // Keep blooms in the upper third, biased away from the dead center so writing stays serene.
  const leftSide = Math.random() < 0.5;
  const cx = leftSide
    ? width * (0.08 + Math.random() * 0.34)
    : width * (0.58 + Math.random() * 0.34);
  const cy = height * (0.09 + Math.random() * 0.24);
  const count = 26 + Math.floor(Math.random() * 14);
  const baseSpeed = 52 + Math.random() * 44;

  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.14;
    const ring = i % 3 === 0 ? 0.55 : 1;
    const speed = baseSpeed * ring * (0.8 + Math.random() * 0.35);
    const maxLife = 1.45 + Math.random() * 0.75;
    sparks.push({
      x: cx,
      y: cy,
      prevX: cx,
      prevY: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0,
      maxLife,
      size: 1.3 + Math.random() * 1.4,
      color: palette[i % palette.length]!,
      twinklePhase: Math.random() * Math.PI * 2,
    });
  }
}

export function SeasonalEffectOverlay({ effect }: { effect: ActiveSeasonalEffectKey }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isSnow = effect === 'snow:light' || effect === 'snow:dark';
    const isDark = effect === 'snow:dark' || effect === 'fireworks:dark';

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const snowSprites = isSnow ? createSnowSprites(isDark) : null;
    let flakes = isSnow ? createSnowFlakes(width, height) : [];
    let motes = isSnow ? [] : createChampagneMotes(width, height);
    const sparks: FireworkSpark[] = [];
    let nextBloomIn = 0.65;

    let rafId = 0;
    let lastTime = performance.now();

    const drawSnow = (dt: number, t: number) => {
      if (!snowSprites) return;
      const wind = Math.sin(t * 0.26) * 14 + Math.sin(t * 0.67) * 6;
      ctx.clearRect(0, 0, width, height);

      for (const f of flakes) {
        const depth = f.layer === 0 ? 0.45 : f.layer === 1 ? 0.85 : 1.25;
        f.y += f.vy * dt;
        f.x += (f.vxBase + wind * depth + Math.cos(t * f.swayFreq + f.phase) * f.swayAmp) * dt;
        f.angle += f.spin * dt;

        if (f.y > height + f.size) {
          f.y = -f.size;
          f.x = Math.random() * width;
        }
        if (f.x > width + f.size) f.x = -f.size;
        if (f.x < -f.size) f.x = width + f.size;

        const topFade = Math.min(1, (f.y + f.size) / 48);
        ctx.globalAlpha = f.opacity * Math.max(0, topFade);

        const sprite =
          f.layer === 1 ? snowSprites.crystal[f.variant] : snowSprites.soft[f.layer === 2 ? 1 : 0];
        ctx.save();
        ctx.translate(f.x, f.y);
        if (f.layer === 1) ctx.rotate(f.angle);
        ctx.drawImage(sprite, -f.size / 2, -f.size / 2, f.size, f.size);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    };

    const drawFireworks = (dt: number, t: number) => {
      ctx.clearRect(0, 0, width, height);

      // Gentle rising champagne-gold micro-sparkles
      for (const m of motes) {
        m.y -= m.vy * dt;
        m.x += Math.cos(t * m.swayFreq + m.phase) * m.swayAmp * dt;
        if (m.y < -12) {
          m.y = height + 10;
          m.x = Math.random() * width;
        }
        const shimmer = 0.55 + 0.45 * Math.sin(t * 2.2 + m.phase);
        ctx.globalAlpha = m.alpha * shimmer;
        ctx.fillStyle = m.gold ? '#F8CE5C' : '#FFF6DC';
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Periodic silky firework blooms near the upper sky
      nextBloomIn -= dt;
      if (nextBloomIn <= 0) {
        if (sparks.length < 90) spawnFireworkBloom(sparks, width, height);
        nextBloomIn = 2.4 + Math.random() * 2.2;
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]!;
        s.life += dt;
        if (s.life >= s.maxLife) {
          sparks.splice(i, 1);
          continue;
        }
        s.prevX = s.x;
        s.prevY = s.y;
        const drag = Math.pow(0.28, dt);
        s.vx *= drag;
        s.vy = s.vy * drag + 34 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;

        const progress = s.life / s.maxLife;
        const fade = progress < 0.12 ? progress / 0.12 : Math.pow(1 - (progress - 0.12) / 0.88, 1.5);
        const twinkle = progress > 0.55 ? 0.55 + 0.45 * Math.sin(t * 16 + s.twinklePhase) : 1;
        const alpha = Math.max(0, Math.min(0.82, fade * twinkle * 0.82));

        ctx.globalAlpha = alpha * 0.65;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.size * 0.9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(s.prevX, s.prevY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();

        ctx.globalAlpha = alpha;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size * (1 - progress * 0.35), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      if (document.visibilityState === 'hidden') {
        rafId = 0;
        return;
      }
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const t = now / 1000;
      if (isSnow) drawSnow(dt, t);
      else drawFireworks(dt, t);
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      if (rafId || document.visibilityState === 'hidden') return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        start();
      }
    };

    const onResize = () => {
      resize();
      if (isSnow) flakes = createSnowFlakes(width, height);
      else motes = createChampagneMotes(width, height);
    };

    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    start();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [effect, reducedMotion]);

  if (reducedMotion) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 z-40 h-full w-full transition-opacity duration-300 ${visible ? 'opacity-100' : 'opacity-0'}`}
    />
  );
}
