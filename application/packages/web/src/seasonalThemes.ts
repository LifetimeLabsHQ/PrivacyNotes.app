/**
 * Seasonal free themes (Christmas Light, Christmas Dark, New Year's Eve),
 * their recurring yearly quick-menu promotion window, and the device-local
 * switch for their ambient canvas effects (falling snow, midnight fireworks).
 *
 * Promotion windows use the device's local month and day so they repeat every
 * year without any server call or release:
 * - Dec 1 through Dec 29: Christmas (Light or Dark for the painted mode)
 * - Dec 30 through Jan 1: New Year's Eve (Dark)
 * - Jan 2 through Nov 30: hidden from the quick-menu promo slot; all three
 *   themes stay permanently in All themes and keep their ambient effect switch
 *   whenever active.
 */
import { useSyncExternalStore } from 'react';
import type { Theme, ThemeChoice } from './theme';

export const CHRISTMAS_LIGHT_ID = 'christmaslt0';
export const CHRISTMAS_DARK_ID = 'christmasdk0';
export const NEW_YEARS_EVE_ID = 'newyearseve0';

/** Shipped custom theme IDs unlocked for every Free and Pro account. */
export const FREE_SEASONAL_THEME_IDS: ReadonlySet<string> = new Set([
  CHRISTMAS_LIGHT_ID,
  CHRISTMAS_DARK_ID,
  NEW_YEARS_EVE_ID,
]);

export type SeasonalPromo = 'christmas' | 'new-years-eve';
export type SeasonalEffect = 'snow' | 'fireworks';

/** Which seasonal promo chip (if any) belongs in the Design quick menu on `now`. */
export function activeSeasonalPromo(now: Date = new Date()): SeasonalPromo | null {
  const month = now.getMonth() + 1;
  const day = now.getDate();
  if (month === 12 && day >= 1 && day <= 29) return 'christmas';
  if ((month === 12 && day >= 30) || (month === 1 && day === 1)) return 'new-years-eve';
  return null;
}

/** Which ambient overlay effect belongs to a theme slot choice, if any. */
export function seasonalEffectForChoice(choice: ThemeChoice): SeasonalEffect | null {
  if (choice === `custom:${CHRISTMAS_LIGHT_ID}` || choice === `custom:${CHRISTMAS_DARK_ID}`) {
    return 'snow';
  }
  if (choice === `custom:${NEW_YEARS_EVE_ID}`) {
    return 'fireworks';
  }
  return null;
}

/** Target theme ID, mode, and display label for a seasonal quick-menu promo. */
export function seasonalPromoTarget(
  promo: SeasonalPromo,
  paintedMode: Theme,
): { id: string; mode: Theme; label: string; effect: SeasonalEffect } {
  if (promo === 'christmas') {
    return {
      id: paintedMode === 'dark' ? CHRISTMAS_DARK_ID : CHRISTMAS_LIGHT_ID,
      mode: paintedMode,
      label: 'Christmas',
      effect: 'snow',
    };
  }
  return {
    id: NEW_YEARS_EVE_ID,
    mode: 'dark',
    label: "New Year's Eve",
    effect: 'fireworks',
  };
}

/**
 * Seasonal theme IDs promoted right beside `Default` in Settings > Design for
 * `mode` throughout the holiday window (Dec 1 through Jan 1), or empty outside
 * that window so every theme returns to the standard gallery order.
 */
export function featuredSeasonalThemeIds(mode: Theme, now: Date = new Date()): readonly string[] {
  if (activeSeasonalPromo(now) === null) return [];
  return mode === 'dark' ? [CHRISTMAS_DARK_ID, NEW_YEARS_EVE_ID] : [CHRISTMAS_LIGHT_ID];
}

// ------------------------------------------------------------------
// Device-local ambient effect toggle (default ON)
// ------------------------------------------------------------------

const EFFECT_KEY = 'privacynotes.seasonalEffect';
const effectListeners = new Set<() => void>();

function readEffectEnabled(): boolean {
  try {
    return localStorage.getItem(EFFECT_KEY) !== '0';
  } catch {
    return true;
  }
}

let effectEnabled: boolean = readEffectEnabled();

function emitEffect(): void {
  for (const fn of effectListeners) fn();
}

export function setSeasonalEffectEnabled(on: boolean): void {
  effectEnabled = on;
  try {
    if (on) localStorage.removeItem(EFFECT_KEY);
    else localStorage.setItem(EFFECT_KEY, '0');
  } catch {
    /* storage unavailable */
  }
  emitEffect();
}

export function resetSeasonalEffect(): void {
  setSeasonalEffectEnabled(true);
}

function subscribeEffect(fn: () => void): () => void {
  effectListeners.add(fn);
  return () => effectListeners.delete(fn);
}

export function getSeasonalEffectEnabled(): boolean {
  return effectEnabled;
}

/** Whether seasonal ambient effects (snow / fireworks) are enabled on this device. */
export function useSeasonalEffectEnabled(): boolean {
  return useSyncExternalStore(subscribeEffect, () => effectEnabled, () => effectEnabled);
}
