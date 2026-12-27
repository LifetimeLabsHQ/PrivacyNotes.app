import { CHECKBOX_EFFECTS, type CheckboxEffectCategory, type CheckboxEffectId } from './checkboxEffectsCatalog';
import { EFFECT_PLAYBACK_RATE, finalizeEffectSetup, prepareEffect, type CheckboxEffectOptions } from './checkboxEffects/engine';
import { RATES } from './checkboxEffects/motion';
import { playCelebrationEffect } from './checkboxEffects/celebration';
import { playArtOfficeEffect } from './checkboxEffects/artOffice';
import { playScienceSpaceEffect } from './checkboxEffects/scienceSpace';
import { playMusicAudioEffect } from './checkboxEffects/musicAudio';
import { playGamesSportsEffect } from './checkboxEffects/gamesSports';
import { playNatureEffect } from './checkboxEffects/nature';
import { playActionEffect } from './checkboxEffects/action';
import { playSciFiFantasyEffect } from './checkboxEffects/sciFiFantasy';
import { playJapanEffect } from './checkboxEffects/japan';

/**
 * Canvas 2D renderer entry point for task checkbox special effects.
 * Lazy-loaded on the first checkbox tick (`checkboxConfetti.ts`) or Settings
 * preview (`CheckboxEffectsPicker.tsx`) as a single chunk, so boot stays at
 * zero bytes.
 */

export type { CheckboxEffectOptions };

const CATEGORY_BY_ID: ReadonlyMap<CheckboxEffectId, CheckboxEffectCategory> = new Map(
  CHECKBOX_EFFECTS.map((e) => [e.id, e.category]),
);

/** Play one checkbox special effect anchored to the checkbox's bounding rect. */
export function playCheckboxEffect(id: CheckboxEffectId, rect: DOMRect, opts: CheckboxEffectOptions = {}): void {
  const ctx = prepareEffect(rect, opts, RATES[id] * EFFECT_PLAYBACK_RATE);
  if (!ctx) return;
  try {
    switch (CATEGORY_BY_ID.get(id)) {
      case 'celebration': playCelebrationEffect(id, ctx); break;
      case 'artOffice': playArtOfficeEffect(id, ctx); break;
      case 'scienceSpace': playScienceSpaceEffect(id, ctx); break;
      case 'musicAudio': playMusicAudioEffect(id, ctx); break;
      case 'gamesSports': playGamesSportsEffect(id, ctx); break;
      case 'nature': playNatureEffect(id, ctx); break;
      case 'action': playActionEffect(id, ctx); break;
      case 'sciFiFantasy': playSciFiFantasyEffect(id, ctx); break;
      case 'japan': playJapanEffect(id, ctx); break;
    }
  } finally {
    finalizeEffectSetup(ctx.runId);
  }
}
