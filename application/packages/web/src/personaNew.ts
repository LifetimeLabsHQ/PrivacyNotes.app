/**
 * A whole new persona made outside the form (the login picker's New persona): in the country chosen last, from that
 * country's data and the full US town list, as the form's first roll is. Waits at most
 * NEW_PERSONA_WAIT_MS for the data, then rolls from what has loaded (the US and the built-in cities at worst).
 */
import { emptyPersonaData, type PersonaData } from './personaBody';
import { rollPersona } from './personaGen';
import { loadCountry, loadedCountry } from './persona/countries';
import { lastPersonaCountry } from './persona/lastCountry';
import { loadTowns, loadedTowns } from './persona/towns';
import type { PwGen } from './passwordGen';

const NEW_PERSONA_WAIT_MS = 3000;

export async function rollNewPersona(
  pwGen: PwGen,
  words: readonly string[],
  today: Date,
  opts?: { country?: string },
): Promise<PersonaData> {
  const start = (opts?.country || lastPersonaCountry()).toUpperCase();
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all([loadTowns(), start === 'US' ? null : loadCountry(start)]),
    new Promise((r) => { timer = setTimeout(r, NEW_PERSONA_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  const country = start === 'US' || loadedCountry(start) ? start : 'US';
  return rollPersona({ ...emptyPersonaData(), country }, {
    pwGen, words, today, towns: loadedTowns(), countryCode: country, country: country === 'US' ? null : loadedCountry(country),
  }, { pickStyle: true });
}
