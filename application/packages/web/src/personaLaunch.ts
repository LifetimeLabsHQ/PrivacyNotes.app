/**
 * A build that does not know `persona` cannot lock one, so New and the kind
 * chip wait until `minVersion` in packages/desktop/update-policy.json reaches
 * PERSONA_GUARD_VERSION; A test fails an earlier switch.
 */

/** The first release that knows personas. */
export const PERSONA_GUARD_VERSION: string | null = '0.969.0';

export const PERSONAS_LAUNCHED = true;

/** Whether New, Use a persona and the kind chip are offered. */
export const PERSONAS_OFFERED: boolean = PERSONAS_LAUNCHED || import.meta.env.DEV;

/** Whether the Vault draws the Personas chip: when offered, or when a
 *  persona already exists (one made in a dev build stays reachable). */
export function personaChipShown(count: number): boolean {
  return PERSONAS_OFFERED || count > 0;
}
