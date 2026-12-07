/**
 * How each country writes a persona's address (docs/contrib/personas.md
 * section 16.5): the order of the town, region and postal code, and the
 * country by name. Small on purpose: the persona body and the vault rows read
 * it on the boot path. The street line itself is rolled (persona/countryRules.ts).
 * Spec: docs/contrib/personas.md (sections 16.5, 16.6)
 */

interface AddressParts {
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

/** The lines of an address in the country's order, empty parts left out; the
 *  country by name in the given language (its code where the name is missing). */
export function addressLines(d: AddressParts, locale?: string): string[] {
  const street = d.street.trim(), city = d.city.trim(), state = d.state.trim(), code = d.postalCode.trim();
  const join = (...parts: string[]) => parts.filter(Boolean).join(' ');
  let lines: string[];
  switch (d.country.trim().toUpperCase()) {
    case '':
    case 'US':
      lines = [street, join([city, state].filter(Boolean).join(', '), code)];
      break;
    case 'AU':
      lines = [street, join(city, state, code)];
      break;
    case 'NZ':
      lines = [street, join(city, code)];
      break;
    case 'ZA':
      lines = [street, city, code];
      break;
    case 'IT':
      lines = [street, join(code, city, state)];
      break;
    case 'MX':
      lines = [street, join(code, [city, state].filter(Boolean).join(', '))];
      break;
    case 'CL':
      // Correos de Chile: the code with the commune, then the region on its own line.
      lines = [street, join(code, city), state];
      break;
    case 'HU':
      lines = [city, street, code];
      break;
    default:
      lines = [street, join(code, city)];
  }
  const country = d.country.trim();
  if (country) lines.push(countryName(country, locale));
  return lines.filter(Boolean);
}

/** A country's name in a language, or its code when the platform has no name. */
export function countryName(code: string, locale?: string): string {
  if (!/^[A-Za-z]{2}$/.test(code)) return code;
  try {
    return new Intl.DisplayNames(locale ? [locale] : undefined, { type: 'region' }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** Whether the full name puts the family name first (16.3). */
export function familyNameFirst(country: string): boolean {
  return country.trim().toUpperCase() === 'HU';
}
