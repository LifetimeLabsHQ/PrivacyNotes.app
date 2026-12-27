import type { CheckboxEffectId } from '../checkboxEffectsCatalog';
import { addP, type EffectContext } from './engine';

// Paired inks give fine details a dark edge on paper or a bright
// edge on charcoal.
const inks = {
  gold: ['#c4700a', '#ffdb78'],
  rose: ['#cf2464', '#ffa3bf'],
  copper: ['#cc4517', '#ffac63'],
  mint: ['#00866b', '#71f6c7'],
  ice: ['#1379b5', '#95edff'],
  iris: ['#6746d3', '#c2acff'],
  indigo: ['#3547a8', '#9abaff'],
  graphite: ['#33415e', '#e0e7f2'],
} as const;

// Per-scene multipliers relative to the shared playback rate. Keep timing out of the boot catalog.
export const RATES: Record<CheckboxEffectId, number> = {
  // Celebration
  confetti: 1,
  fireworks: 0.9,
  sparkles: 0.86,
  popper: 1,
  balloons: 0.92,
  hearts: 0.91,
  crown: 0.82,
  curtain: 0.82,
  ribbon: 0.88,
  candyCane: 0.82,
  fairyLights: 0.81,
  pattyFlip: 0.83,

  // Art and office
  highlight: 1.02,
  scribble: 0.96,
  stamp: 1,
  wax: 0.87,
  tape: 0.95,
  chalk: 0.94,
  splatter: 1.02,
  plane: 0.83,
  crane: 0.78,
  kaleidoscope: 0.74,
  vaultLock: 0.85,

  // Science and space
  dna: 0.78,
  prism: 0.83,
  orbit: 0.72,
  blackhole: 0.81,
  eventHorizon: 0.79,
  supernova: 0.92,
  eclipse: 0.76,
  constellation: 0.78,
  rocket: 0.93,
  radar: 0.77,
  heartbeat: 0.84,
  foam: 0.84,

  // Music and audio
  music: 0.87,
  vinyl: 0.76,
  wave: 0.88,
  chime: 0.81,
  bass: 1,
  neonEqualizer: 0.83,
  guitarShred: 0.89,
  retroCassette: 0.8,
  boombox: 0.82,

  // Games and sports
  pac: 0.8,
  coin: 0.97,
  pinball: 0.81,
  dice: 0.9,
  levelup: 0.91,
  pixel: 0.95,
  bowling: 0.87,
  bullseye: 0.95,
  trophy: 0.83,
  boomerang: 0.81,
  triforce: 0.78,
  rupee: 0.84,
  heartContainer: 0.84,
  fairy: 0.8,
  shrineBeam: 0.82,
  masterSword: 0.81,
  korokLeaf: 0.9,
  majoraMask: 0.82,
  ocarinaNotes: 0.82,
  wantedStars: 0.86,
  gtaBusted: 0.92,
  piranhaPlant: 0.86,
  hadouken: 1,
  shoryuken: 0.94,
  arcadeKo: 1,
  finishHim: 0.9,
  mkToasty: 0.92,
  scorpionSpear: 0.9,
  subZeroFreeze: 0.9,
  mkFatality: 0.87,
  raidenBolt: 0.96,
  gameboy: 0.84,
  outrunGrid: 0.77,
  lightCycle: 0.84,
  cardSuit: 0.81,
  mgsAlert: 0.9,
  marioStar: 0.93,
  marioFlagpole: 0.81,

  // Nature
  sprout: 0.88,
  butterfly: 0.82,
  bees: 0.8,
  koi: 0.86,
  feather: 0.86,
  paws: 0.86,
  dragonfly: 0.83,
  fireflies: 0.93,
  ripple: 0.85,
  snowflake: 0.88,
  frost: 0.81,
  lava: 0.91,
  solar: 0.84,
  jellyfish: 0.81,
  bats: 0.87,
  honeycomb: 0.82,
  sailboat: 0.76,

  // Action
  explosion: 1,
  mushroomCloud: 0.91,
  chainBlast: 0.94,
  empBlast: 0.9,
  plasmaBlast: 0.93,
  comicBoom: 1,
  shockwave: 0.96,
  shatter: 0.98,
  lightning: 0.87,
  laser: 0.94,
  burn: 0.92,
  ricochet: 0.91,
  shuriken: 0.89,
  parachute: 0.82,
  comicPow: 0.94,
  kamehameha: 0.91,
  rasengan: 0.88,
  fighterJet: 0.96,
  apacheChopper: 0.88,
  tacticalDrone: 0.84,
  toySoldiers: 0.92,
  miniTank: 0.84,
  subPeriscope: 0.83,
  catapult: 0.82,
  biplane: 0.9,
  indianaWhip: 0.88,
  spiderWeb: 0.9,

  // Sci-fi and magic
  lightsaber: 0.94,
  deathStar: 0.86,
  tieFlyby: 0.91,
  warp: 0.9,
  ufo: 0.77,
  upsideDown: 0.98,
  snitch: 0.84,
  patronus: 0.77,
  footsteps: 0.85,
  runes: 0.76,
  ghost: 0.74,
  tarot: 0.79,
  delorean88: 0.88,
  protonTrap: 0.83,
  oneRing: 0.87,
  eyeOfSauron: 0.86,
  sandworm: 0.84,
  dontPanic: 0.8,
  predatorLock: 0.83,
  mibNeuralyzer: 0.86,
  starTrekBeam: 0.85,
  tardis: 0.79,

  // Japan
  akiraSlide: 0.89,
  katanaSlash: 0.97,
  samuraiWalk: 0.84,
  waterBreathing: 0.8,
  sakuraStorm: 0.81,
  zenGarden: 0.72,
  ensoBrush: 0.7,
  ensoGold: 0.7,
  ensoCrimson: 0.7,
  zenLotus: 0.79,
  zenBamboo: 0.72,
  zenIncense: 0.76,
  zenSingingBowl: 0.7,
  toriiLantern: 0.82,
  greatWave: 0.82,
  sootSprites: 0.86,
  kodamaSpirit: 0.82,
  catbusDash: 0.92,
  paperShikigami: 0.92,
  ninjaSmoke: 0.86,
  shadowClone: 0.94,
};

// Short ease at first contact. Keep the full beat available to fast gestures.
export function smoothStep(t: number, duration: number): number {
  const u = Math.min(1, Math.max(0, t / duration));
  return u * u * (3 - 2 * u);
}

// Reserve space for the shape above its center. Shorten the path near
// the top of the viewport without squashing the artwork or changing its clock.
export function fitRise({ spaceAbove }: Pick<EffectContext, 'spaceAbove'>, travel: number, clearance: number): number {
  return Math.min(travel, Math.max(0, spaceAbove - clearance));
}

type Ink = keyof typeof inks;
type Point = [number, number];
const tau = Math.PI * 2;

// Each drawing places its own highlights in scene coordinates. Schedule them
// through addP so a follow-up inherits the same scale, direction and clock.
export function accents({ light }: EffectContext) {
  function mark(ink: Ink, delay: number, life: number, draw: (c: CanvasRenderingContext2D, t: number, weight: number) => void) {
    const color = inks[ink][light ? 0 : 1];
    addP({
      delay,
      life,
      draw(c, _p, t) {
        // Rounded attack and release, with the brightest point just before midflight.
        const weight = smoothStep(t, 0.42) * smoothStep(1 - t, 0.58);
        c.fillStyle = color;
        c.strokeStyle = color;
        c.lineCap = 'round';
        c.globalAlpha = weight * 0.9;
        draw(c, t, weight);
      },
    });
  }

  return {
    shine(ink: Ink, delay: number, x: number, y: number, size: number, life = 0.31) {
      mark(ink, delay, life, (c, t, weight) => {
        const r = size * (0.26 + 0.74 * weight);
        c.translate(x, y);
        c.rotate((t - 0.5) * 0.7);
        c.scale(0.76, 1);
        c.beginPath();
        c.moveTo(0, -r);
        for (let i = 0; i < 4; i++) {
          c.quadraticCurveTo(r * 0.14, -r * 0.14, r, 0);
          c.rotate(Math.PI / 2);
        }
        c.fill();
        c.fillStyle = '#fff';
        c.beginPath();
        c.arc(0, 0, r * 0.235, 0, tau);
        c.fill();
      });
    },

    // Trim both ends of the same quadratic. The leading point eases to a
    // stop while the tail accelerates into it, without a trail buffer.
    sweep(ink: Ink, delay: number, life: number, from: Point, via: Point, to: Point, width = 1.4) {
      mark(ink, delay, life, (c, t, weight) => {
        const a = t * t;
        const b = 1 - (1 - t) ** 2;
        const at = (i: 0 | 1, u: number, v: number) =>
          (1 - u) * ((1 - v) * from[i] + v * via[i]) + u * ((1 - v) * via[i] + v * to[i]);
        c.lineWidth = width * (0.38 + 0.62 * weight);
        c.beginPath();
        c.moveTo(at(0, a, a), at(1, a, a));
        const hx = at(0, b, b);
        const hy = at(1, b, b);
        c.quadraticCurveTo(at(0, a, b), at(1, a, b), hx, hy);
        c.stroke();
        // A bead of reflected light travels with the tip.
        c.beginPath();
        c.arc(hx, hy, width * weight, 0, tau);
        c.fill();
      });
    },

    // A moving reflection follows a curved rim. A negative turn runs back.
    arc(ink: Ink, delay: number, life: number, x: number, y: number, rx: number, ry: number, start: number, turn: number) {
      mark(ink, delay, life, (c, t, weight) => {
        const head = start + turn * (1 - (1 - t) ** 2);
        c.lineWidth = 0.6 + 1.2 * weight;
        c.beginPath();
        c.ellipse(x, y, rx, ry, 0, start + turn * t * t, head, turn < 0);
        c.stroke();
      });
    },

    ripple(ink: Ink, delay: number, life: number, x: number, y: number, rx: number, ry: number) {
      mark(ink, delay, life, (c, t, weight) => {
        const scale = 0.22 + 0.78 * (1 - (1 - t) ** 2);
        c.globalAlpha = 0.69 * weight;
        c.lineWidth = 1.85 - 1.15 * smoothStep(t, 1);
        c.beginPath();
        c.ellipse(x, y, scale * rx, scale * ry, 0, 0, tau);
        c.stroke();
      });
    },

    // A fan of tapered strokes. The angle points down the center of the fan.
    fan(ink: Ink, delay: number, x: number, y: number, angle: number, spread: number, reach: number, count = 3) {
      mark(ink, delay, 0.27, (c, t, weight) => {
        c.translate(x, y);
        c.rotate(angle - spread / 2);
        for (let i = 0; i < count; i++) {
          const r = reach * (i % 2 ? 1 : 0.74);
          const base = r * (1 - 0.8 * (1 - t) ** 2);
          c.beginPath();
          c.moveTo(base, -weight);
          c.lineTo(base + r * 0.43 * weight, 0);
          c.lineTo(base, weight);
          c.fill();
          c.rotate(spread / (count - 1));
        }
      });
    },

    // Square highlights travel in whole steps like the sprite artwork.
    pixels(ink: Ink, delay: number, x: number, y: number, dx: number, dy: number) {
      mark(ink, delay, 0.36, (c, t) => {
        const step = Math.round(t * 8) / 8;
        const px = Math.round(x + dx * step);
        const py = Math.round(y + dy * step);
        const arm = step < 0.25 || step > 0.75 ? 1 : step === 0.5 ? 4 : 3;
        c.fillRect(px - arm, py - 1, 2 * arm, 2);
        c.fillRect(px - 1, py - arm, 2, 2 * arm);
        c.fillStyle = '#fff';
        c.fillRect(px - 1, py - 1, 2, 2);
      });
    },
  };
}
