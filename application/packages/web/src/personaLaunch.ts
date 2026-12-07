/**
 * The launch switch of personas.
 *
 * A build that does not know the `persona` type shows one read only, but its
 * section lock cannot hold it: the lock works from the types each section
 * owns, and an unknown type belongs to none, so a locked Vault there would
 * still list a persona's title. So New and the kind chip wait until no such
 * build can sync: until the release floor (`minVersion` in
 * packages/desktop/update-policy.json) is at or above PERSONA_GUARD_VERSION,
 * the first release that knows personas. The owner sets that version when
 * the release ships; `tests/personaLaunch.test.ts` fails a switch turned on
 * before the floor reaches it. Web builds update themselves.
 *
 * A dev build (5173) always offers personas, for review;
 * `import.meta.env.DEV` folds to false in every shipped build. A persona made
 * in a dev build shows everywhere this version runs.
 * Spec: docs/contrib/personas.md (decision 12, section 4.1)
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
