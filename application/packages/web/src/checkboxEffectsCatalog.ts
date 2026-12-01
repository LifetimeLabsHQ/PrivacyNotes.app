/**
 * Catalog of task checkbox special effects. Kept pure and small (no DOM, no
 * Canvas) so `userSettings.ts` and `checkboxConfetti.ts` can validate and pick
 * effect ids on the boot path without loading the renderer (`checkboxEffects.ts`).
 */

export const CHECKBOX_EFFECT_CATEGORIES = [
  'celebration',
  'artOffice',
  'scienceSpace',
  'musicAudio',
  'gamesSports',
  'nature',
  'action',
  'sciFiFantasy',
  'japan',
] as const;

export type CheckboxEffectCategory = (typeof CHECKBOX_EFFECT_CATEGORIES)[number];

export const CHECKBOX_EFFECTS = [
  // Celebration (12)
  { id: 'confetti', category: 'celebration' },
  { id: 'fireworks', category: 'celebration' },
  { id: 'sparkles', category: 'celebration' },
  { id: 'popper', category: 'celebration' },
  { id: 'balloons', category: 'celebration' },
  { id: 'hearts', category: 'celebration' },
  { id: 'crown', category: 'celebration' },
  { id: 'curtain', category: 'celebration' },
  { id: 'ribbon', category: 'celebration' },
  { id: 'candyCane', category: 'celebration' },
  { id: 'fairyLights', category: 'celebration' },
  { id: 'pattyFlip', category: 'celebration' },

  // Art & office (11)
  { id: 'highlight', category: 'artOffice' },
  { id: 'scribble', category: 'artOffice' },
  { id: 'stamp', category: 'artOffice' },
  { id: 'wax', category: 'artOffice' },
  { id: 'tape', category: 'artOffice' },
  { id: 'chalk', category: 'artOffice' },
  { id: 'splatter', category: 'artOffice' },
  { id: 'plane', category: 'artOffice' },
  { id: 'crane', category: 'artOffice' },
  { id: 'kaleidoscope', category: 'artOffice' },
  { id: 'vaultLock', category: 'artOffice' },

  // Science & space (12)
  { id: 'dna', category: 'scienceSpace' },
  { id: 'prism', category: 'scienceSpace' },
  { id: 'orbit', category: 'scienceSpace' },
  { id: 'blackhole', category: 'scienceSpace' },
  { id: 'eventHorizon', category: 'scienceSpace' },
  { id: 'supernova', category: 'scienceSpace' },
  { id: 'eclipse', category: 'scienceSpace' },
  { id: 'constellation', category: 'scienceSpace' },
  { id: 'rocket', category: 'scienceSpace' },
  { id: 'radar', category: 'scienceSpace' },
  { id: 'heartbeat', category: 'scienceSpace' },
  { id: 'foam', category: 'scienceSpace' },

  // Music & audio (9)
  { id: 'music', category: 'musicAudio' },
  { id: 'vinyl', category: 'musicAudio' },
  { id: 'wave', category: 'musicAudio' },
  { id: 'chime', category: 'musicAudio' },
  { id: 'bass', category: 'musicAudio' },
  { id: 'neonEqualizer', category: 'musicAudio' },
  { id: 'guitarShred', category: 'musicAudio' },
  { id: 'retroCassette', category: 'musicAudio' },
  { id: 'boombox', category: 'musicAudio' },

  // Games & sports (38)
  { id: 'pac', category: 'gamesSports' },
  { id: 'coin', category: 'gamesSports' },
  { id: 'pinball', category: 'gamesSports' },
  { id: 'dice', category: 'gamesSports' },
  { id: 'levelup', category: 'gamesSports' },
  { id: 'pixel', category: 'gamesSports' },
  { id: 'bowling', category: 'gamesSports' },
  { id: 'bullseye', category: 'gamesSports' },
  { id: 'trophy', category: 'gamesSports' },
  { id: 'boomerang', category: 'gamesSports' },
  { id: 'triforce', category: 'gamesSports' },
  { id: 'rupee', category: 'gamesSports' },
  { id: 'heartContainer', category: 'gamesSports' },
  { id: 'fairy', category: 'gamesSports' },
  { id: 'shrineBeam', category: 'gamesSports' },
  { id: 'masterSword', category: 'gamesSports' },
  { id: 'korokLeaf', category: 'gamesSports' },
  { id: 'majoraMask', category: 'gamesSports' },
  { id: 'ocarinaNotes', category: 'gamesSports' },
  { id: 'wantedStars', category: 'gamesSports' },
  { id: 'gtaBusted', category: 'gamesSports' },
  { id: 'piranhaPlant', category: 'gamesSports' },
  { id: 'hadouken', category: 'gamesSports' },
  { id: 'shoryuken', category: 'gamesSports' },
  { id: 'arcadeKo', category: 'gamesSports' },
  { id: 'finishHim', category: 'gamesSports' },
  { id: 'mkToasty', category: 'gamesSports' },
  { id: 'scorpionSpear', category: 'gamesSports' },
  { id: 'subZeroFreeze', category: 'gamesSports' },
  { id: 'mkFatality', category: 'gamesSports' },
  { id: 'raidenBolt', category: 'gamesSports' },
  { id: 'gameboy', category: 'gamesSports' },
  { id: 'outrunGrid', category: 'gamesSports' },
  { id: 'lightCycle', category: 'gamesSports' },
  { id: 'cardSuit', category: 'gamesSports' },
  { id: 'mgsAlert', category: 'gamesSports' },
  { id: 'marioStar', category: 'gamesSports' },
  { id: 'marioFlagpole', category: 'gamesSports' },

  // Nature (17)
  { id: 'sprout', category: 'nature' },
  { id: 'butterfly', category: 'nature' },
  { id: 'bees', category: 'nature' },
  { id: 'koi', category: 'nature' },
  { id: 'feather', category: 'nature' },
  { id: 'paws', category: 'nature' },
  { id: 'dragonfly', category: 'nature' },
  { id: 'fireflies', category: 'nature' },
  { id: 'ripple', category: 'nature' },
  { id: 'snowflake', category: 'nature' },
  { id: 'frost', category: 'nature' },
  { id: 'lava', category: 'nature' },
  { id: 'solar', category: 'nature' },
  { id: 'jellyfish', category: 'nature' },
  { id: 'bats', category: 'nature' },
  { id: 'honeycomb', category: 'nature' },
  { id: 'sailboat', category: 'nature' },

  // Action (27)
  { id: 'explosion', category: 'action' },
  { id: 'mushroomCloud', category: 'action' },
  { id: 'chainBlast', category: 'action' },
  { id: 'empBlast', category: 'action' },
  { id: 'plasmaBlast', category: 'action' },
  { id: 'comicBoom', category: 'action' },
  { id: 'shockwave', category: 'action' },
  { id: 'shatter', category: 'action' },
  { id: 'lightning', category: 'action' },
  { id: 'laser', category: 'action' },
  { id: 'burn', category: 'action' },
  { id: 'ricochet', category: 'action' },
  { id: 'shuriken', category: 'action' },
  { id: 'parachute', category: 'action' },
  { id: 'comicPow', category: 'action' },
  { id: 'kamehameha', category: 'action' },
  { id: 'rasengan', category: 'action' },
  { id: 'fighterJet', category: 'action' },
  { id: 'apacheChopper', category: 'action' },
  { id: 'tacticalDrone', category: 'action' },
  { id: 'toySoldiers', category: 'action' },
  { id: 'miniTank', category: 'action' },
  { id: 'subPeriscope', category: 'action' },
  { id: 'catapult', category: 'action' },
  { id: 'biplane', category: 'action' },
  { id: 'indianaWhip', category: 'action' },
  { id: 'spiderWeb', category: 'action' },

  // Sci-fi & magic (22)
  { id: 'lightsaber', category: 'sciFiFantasy' },
  { id: 'deathStar', category: 'sciFiFantasy' },
  { id: 'tieFlyby', category: 'sciFiFantasy' },
  { id: 'warp', category: 'sciFiFantasy' },
  { id: 'ufo', category: 'sciFiFantasy' },
  { id: 'upsideDown', category: 'sciFiFantasy' },
  { id: 'snitch', category: 'sciFiFantasy' },
  { id: 'patronus', category: 'sciFiFantasy' },
  { id: 'footsteps', category: 'sciFiFantasy' },
  { id: 'runes', category: 'sciFiFantasy' },
  { id: 'ghost', category: 'sciFiFantasy' },
  { id: 'tarot', category: 'sciFiFantasy' },
  { id: 'delorean88', category: 'sciFiFantasy' },
  { id: 'protonTrap', category: 'sciFiFantasy' },
  { id: 'oneRing', category: 'sciFiFantasy' },
  { id: 'eyeOfSauron', category: 'sciFiFantasy' },
  { id: 'sandworm', category: 'sciFiFantasy' },
  { id: 'dontPanic', category: 'sciFiFantasy' },
  { id: 'predatorLock', category: 'sciFiFantasy' },
  { id: 'mibNeuralyzer', category: 'sciFiFantasy' },
  { id: 'starTrekBeam', category: 'sciFiFantasy' },
  { id: 'tardis', category: 'sciFiFantasy' },

  // Japan (21)
  { id: 'akiraSlide', category: 'japan' },
  { id: 'katanaSlash', category: 'japan' },
  { id: 'samuraiWalk', category: 'japan' },
  { id: 'waterBreathing', category: 'japan' },
  { id: 'sakuraStorm', category: 'japan' },
  { id: 'zenGarden', category: 'japan' },
  { id: 'ensoBrush', category: 'japan' },
  { id: 'ensoGold', category: 'japan' },
  { id: 'ensoCrimson', category: 'japan' },
  { id: 'zenLotus', category: 'japan' },
  { id: 'zenBamboo', category: 'japan' },
  { id: 'zenIncense', category: 'japan' },
  { id: 'zenSingingBowl', category: 'japan' },
  { id: 'toriiLantern', category: 'japan' },
  { id: 'greatWave', category: 'japan' },
  { id: 'sootSprites', category: 'japan' },
  { id: 'kodamaSpirit', category: 'japan' },
  { id: 'catbusDash', category: 'japan' },
  { id: 'paperShikigami', category: 'japan' },
  { id: 'ninjaSmoke', category: 'japan' },
  { id: 'shadowClone', category: 'japan' },
] as const;

export type CheckboxEffectId = (typeof CHECKBOX_EFFECTS)[number]['id'];
export type TaskCheckboxEffectChoice = 'random' | CheckboxEffectId;

export const DEFAULT_TASK_CHECKBOX_EFFECTS: readonly TaskCheckboxEffectChoice[] = ['random'];

const EFFECT_ID_SET: ReadonlySet<string> = new Set(CHECKBOX_EFFECTS.map((e) => e.id));

export function isCheckboxEffectId(value: unknown): value is CheckboxEffectId {
  return typeof value === 'string' && EFFECT_ID_SET.has(value);
}

/**
 * Clean a stored `taskCheckboxEffects` array from settings, backups, or sync.
 * Unknown or retired ids are silently dropped so removing an effect never
 * breaks sync or an older backup. If `'random'` is present it wins alone.
 * An explicitly empty array (`[]`) stays empty when `allowEmpty` is set, while
 * a non-empty array whose every id was retired falls back to `['random']` so
 * a user's effects never go silently dead after an update removes an effect.
 */
export function normalizeCheckboxEffects(raw: unknown, allowEmpty = false): TaskCheckboxEffectChoice[] {
  if (!Array.isArray(raw)) return ['random'];
  if (raw.length === 0) return allowEmpty ? [] : ['random'];
  if (raw.includes('random')) return ['random'];
  const seen = new Set<CheckboxEffectId>();
  const out: TaskCheckboxEffectChoice[] = [];
  for (const item of raw) {
    if (isCheckboxEffectId(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  if (out.length === 0) return ['random'];
  return out;
}

/** Choose one effect id to play from the user's active list. */
export function pickCheckboxEffect(
  enabled: readonly TaskCheckboxEffectChoice[],
  lastId?: CheckboxEffectId | null,
): CheckboxEffectId | null {
  if (enabled.length === 0) return null;
  const filtered = enabled.includes('random')
    ? CHECKBOX_EFFECTS.map((e) => e.id)
    : enabled.filter(isCheckboxEffectId);
  const pool: readonly CheckboxEffectId[] = filtered.length > 0 ? filtered : CHECKBOX_EFFECTS.map((e) => e.id);
  if (pool.length === 0) return null;
  if (pool.length === 1) return pool[0]!;
  let chosen = pool[Math.floor(Math.random() * pool.length)]!;
  if (lastId && chosen === lastId) {
    chosen = pool[(pool.indexOf(chosen) + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length]!;
  }
  return chosen;
}

/** Sort effects A to Z by their localized label for Settings > Tasks. */
export function sortCheckboxEffects<T extends { id: CheckboxEffectId }>(
  items: readonly T[],
  labelOf: (id: CheckboxEffectId) => string,
  locale?: string,
): Array<T & { label: string }> {
  const collator = new Intl.Collator(locale || undefined, { sensitivity: 'base', numeric: true });
  return items
    .map((fx) => ({ ...fx, label: labelOf(fx.id) }))
    .sort((a, b) => collator.compare(a.label, b.label) || a.id.localeCompare(b.id));
}
