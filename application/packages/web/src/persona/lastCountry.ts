/**
 * The country the next new persona starts on: the last one chosen (16.6),
 * kept in the sealed settings (`personaCountry`), the US at first. Apart from
 * the country data in countries.ts, which the generator reads without the
 * app's settings.
 * Spec: docs/contrib/personas.md (section 16.6)
 */
import { loadLocalSettings, updateLocalSettings } from '../userSettings';
import { countryOffered } from './countries';

export function lastPersonaCountry(): string {
  const v = loadLocalSettings().personaCountry;
  return v && countryOffered(v) ? v : 'US';
}

export function rememberPersonaCountry(code: string): void {
  // The same code again saves nothing, so a choice made twice syncs nothing.
  updateLocalSettings((s) => (s.personaCountry === code ? s : { ...s, personaCountry: code }));
}
