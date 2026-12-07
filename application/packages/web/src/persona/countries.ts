/**
 * The countries a persona can live in (docs/contrib/personas.md section 16):
 * the US with its own lists, and one generated data module per other country
 * (persona/countries/<cc>.ts), each its own lazy chunk, loaded through the
 * app's prefetch guard when its country is chosen or a persona of it is edited.
 * Spec: docs/contrib/personas.md (sections 16.1, 16.7)
 */
import { prefetchChunk } from '../chunkLoad';

interface CountryTown {
  city: string;
  /** What the country's addresses use as region (section 16.4); may be empty. */
  region: string;
  codes: readonly string[];
  /** The language region where the country has several (16.5), else ''. */
  lang: string;
}

export interface CountryData {
  code: string;
  towns: readonly CountryTown[];
  women: readonly string[];
  men: readonly string[];
  /** Family names for everyone, or per gender where the language changes them. */
  family: { all?: readonly string[]; women?: readonly string[]; men?: readonly string[] };
  /** Very well-known people's names the lists can form, as `nameKey`s: never rolled (16.3). */
  famous: ReadonlySet<string>;
}

interface CountryModule {
  TOWNS: string;
  WOMEN: string;
  MEN: string;
  FAMILY: { all?: string; women?: string; men?: string };
  FAMOUS?: string;
}

const LOADERS: Record<string, () => Promise<CountryModule>> = {
  AT: () => import('./countries/at'),
  AU: () => import('./countries/au'),
  BE: () => import('./countries/be'),
  CH: () => import('./countries/ch'),
  CL: () => import('./countries/cl'),
  CZ: () => import('./countries/cz'),
  DE: () => import('./countries/de'),
  DK: () => import('./countries/dk'),
  ES: () => import('./countries/es'),
  FI: () => import('./countries/fi'),
  FR: () => import('./countries/fr'),
  HR: () => import('./countries/hr'),
  HU: () => import('./countries/hu'),
  IT: () => import('./countries/it'),
  MX: () => import('./countries/mx'),
  NO: () => import('./countries/no'),
  NZ: () => import('./countries/nz'),
  PL: () => import('./countries/pl'),
  SE: () => import('./countries/se'),
  SI: () => import('./countries/si'),
  SK: () => import('./countries/sk'),
  ZA: () => import('./countries/za'),
};

/** Every country offered, the US first. */
export const PERSONA_COUNTRIES: readonly string[] = ['US', ...Object.keys(LOADERS)];

/** Whether this build offers personas from a country. */
export function countryOffered(code: string): boolean {
  return code === 'US' || Object.hasOwn(LOADERS, code);
}

const split = (s: string | undefined) => (s ? s.split('|').filter(Boolean) : []);

/** A name as the well-known names are compared (16.3): no accents, no capitals,
 *  so "Sergio Perez" is "Sergio Pérez". */
export function nameKey(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** A data module read into a country. A town line it cannot read is skipped. */
function parseCountry(code: string, m: CountryModule): CountryData {
  const towns: CountryTown[] = [];
  for (const line of m.TOWNS.split('\n')) {
    const [city, region = '', codes = '', lang = ''] = line.split('|');
    const list = codes.split(',').map((c) => c.trim()).filter(Boolean);
    if (!city || list.length === 0) continue;
    towns.push({ city, region, codes: list, lang });
  }
  return {
    code,
    towns,
    women: split(m.WOMEN),
    men: split(m.MEN),
    family: { all: m.FAMILY.all ? split(m.FAMILY.all) : undefined, women: m.FAMILY.women ? split(m.FAMILY.women) : undefined, men: m.FAMILY.men ? split(m.FAMILY.men) : undefined },
    famous: new Set(split(m.FAMOUS).map(nameKey)),
  };
}

const loading = new Map<string, Promise<CountryData | null>>();
const loaded = new Map<string, CountryData>();

/** Loads a country once; null when it is the US (its own lists), not offered,
 *  or its chunk cannot load (then the next call tries again). */
export function loadCountry(code: string): Promise<CountryData | null> {
  const load = Object.hasOwn(LOADERS, code) ? LOADERS[code] : undefined;
  if (!load) return Promise.resolve(null);
  let p = loading.get(code);
  if (!p) {
    p = new Promise((resolve) => {
      prefetchChunk(() => load().then(
        (m) => { const d = parseCountry(code, m); loaded.set(code, d); resolve(d); },
        (err: unknown) => { loading.delete(code); resolve(null); throw err; },
      ));
    });
    loading.set(code, p);
  }
  return p;
}

/** A country's data if it has loaded, else null. */
export function loadedCountry(code: string): CountryData | null {
  return loaded.get(code) ?? null;
}
