/**
 * The hand-written part of each country (docs/contrib/personas.md section
 * 16.5 and 16.2): common street names in the country's language, how a street
 * line is written, house numbers, and the phone numbers a regulator reserves
 * for fiction (none: no phone). Content, not interface text: the names are the
 * country's own. Loaded with the persona generator.
 * Spec: docs/contrib/personas.md (sections 16.2, 16.3, 16.5)
 */

type Pick = (n: number) => number;
const from = <T,>(list: readonly T[], pick: Pick): T => list[pick(list.length)]!;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const digits = (count: number, pick: Pick) => Array.from({ length: count }, () => String(pick(10))).join('');

const EN = ['High', 'Station', 'Church', 'Mill', 'Park', 'Victoria', 'Queen', 'King', 'Elm', 'Oak', 'Hill', 'Bridge'];
const EN_WORDS = ['Street', 'Road', 'Avenue', 'Drive', 'Lane', 'Crescent', 'Place', 'Close'];
const FR = ['de la Gare', 'Victor Hugo', 'des Lilas', 'Pasteur', 'Jean Jaurès', 'du Moulin', "de l'Église", 'des Écoles', 'du Château', 'de la Paix', 'Voltaire', 'des Tilleuls'];
const FR_WORDS = ['rue', 'avenue', 'boulevard', 'chemin', 'allée', 'place', 'impasse'];
const DE = ['Linden', 'Bahnhof', 'Schul', 'Kirch', 'Garten', 'Berg', 'Wald', 'Mühlen', 'Birken', 'Rosen', 'Feld', 'Dorf'];
const NL = ['Kerk', 'Molen', 'Dorps', 'School', 'Stations', 'Linden', 'Beuken', 'Eiken', 'Kastanje', 'Wilgen', 'Hoog', 'Nieuw'];
const IT = ['Roma', 'Garibaldi', 'Dante Alighieri', 'Giuseppe Mazzini', 'Giuseppe Verdi', 'dei Mille', 'della Libertà', 'XX Settembre', 'Cavour', 'Giacomo Matteotti', 'Vittorio Emanuele', 'della Repubblica'];

/** A street line in the country's way of writing it (16.5). */
type StreetRule = (pick: Pick, lang: string) => string;
const num = (pick: Pick) => 1 + pick(199);
const joined = (stems: readonly string[], words: readonly string[]): StreetRule => (pick) => `${from(stems, pick)}${from(words, pick)} ${num(pick)}`;

const SV_STREET = joined(['Stor', 'Kyrko', 'Skol', 'Strand', 'Skogs', 'Björk', 'Ek', 'Lind', 'Kvarn', 'Ny', 'Sjö', 'Park'], ['gatan', 'vägen', 'gränd', 'stigen']);
const FI_STREET = joined(['Koulu', 'Kirkko', 'Rauta', 'Mänty', 'Koivu', 'Järvi', 'Mäki', 'Puisto', 'Satama', 'Kauppa', 'Ranta', 'Pelto'], ['katu', 'tie', 'kuja', 'polku']);

const STREETS: Record<string, StreetRule> = {
  AU: (p) => `${num(p)} ${from(EN, p)} ${from(EN_WORDS, p)}`,
  NZ: (p) => `${num(p)} ${from(EN, p)} ${from(EN_WORDS, p)}`,
  ZA: (p) => `${num(p)} ${from(EN, p)} ${from(EN_WORDS, p)}`,
  FR: (p) => `${num(p)} ${from(FR_WORDS, p)} ${from(FR, p)}`,
  DE: joined(DE, ['straße', 'weg', 'allee', 'gasse', 'ring']),
  AT: joined(DE, ['gasse', 'straße', 'weg', 'platz']),
  CH: (p, lang) => lang === 'fr' ? `${cap(from(FR_WORDS, p))} ${from(FR, p)} ${num(p)}`
    : lang === 'it' ? `Via ${from(IT, p)} ${num(p)}`
      : joined(DE, ['strasse', 'weg', 'gasse', 'rain'])(p, lang),
  BE: (p, lang) => lang === 'fr' ? `${cap(from(FR_WORDS, p))} ${from(FR, p)} ${num(p)}` : joined(NL, ['straat', 'laan', 'weg', 'plein'])(p, lang),
  DK: joined(['Skole', 'Kirke', 'Mølle', 'Bøge', 'Strand', 'Skov', 'Have', 'Eng', 'Kastanie', 'Ahorn', 'Birke', 'Rose'], ['vej', 'gade', 'stræde', 'allé']),
  NO: joined(['Skole', 'Kirke', 'Stor', 'Strand', 'Skog', 'Bjerke', 'Sol', 'Eike', 'Fjell', 'Bakke', 'Elve', 'Sjø'], ['veien', 'gata', 'vegen', 'bakken']),
  SE: SV_STREET,
  // Finland's Swedish-speaking towns (language region 'sv', 16.5) take Swedish streets.
  FI: (p, lang) => (lang === 'sv' ? SV_STREET : FI_STREET)(p, lang),
  IT: (p) => `${from(['Via', 'Viale', 'Corso', 'Piazza'], p)} ${from(IT, p)} ${num(p)}`,
  ES: (p) => {
    const kind = from(['Calle', 'Avenida', 'Plaza', 'Paseo'], p);
    const name = from(['Mayor', 'Real', 'de la Iglesia', 'del Sol', 'de San Juan', 'de Cervantes', 'del Carmen', 'de la Paz', 'Nueva', 'Ancha', 'de Alcalá', 'de la Constitución'], p);
    // Paseo is masculine: Paseo Nuevo, Paseo Ancho.
    const agreed = kind === 'Paseo' ? ({ Nueva: 'Nuevo', Ancha: 'Ancho' } as Record<string, string>)[name] ?? name : name;
    return `${kind} ${agreed}, ${num(p)}`;
  },
  // Chile: the street word, the name and a house number of up to four digits (Avenida Arturo Prat 1520).
  CL: (p) => `${from(['Avenida', 'Calle'], p)} ${from(['Arturo Prat', 'Manuel Montt', 'Pedro de Valdivia', 'Los Carrera', 'Balmaceda', 'Los Aromos', 'Las Acacias', 'Los Leones', 'Libertad', 'Colón', 'Errázuriz', 'Esmeralda'], p)} ${10 + p(3990)}`,
  MX: (p) => `${from(['Calle', 'Avenida', 'Privada'], p)} ${from(['Hidalgo', 'Benito Juárez', 'Morelos', 'Reforma', 'Insurgentes', 'Zaragoza', 'Allende', 'Guerrero', 'Independencia', 'Madero', 'Revolución', '5 de Mayo'], p)} ${num(p)}`,
  PL: (p) => `ul. ${from(['Polna', 'Leśna', 'Słoneczna', 'Krótka', 'Szkolna', 'Ogrodowa', 'Lipowa', 'Brzozowa', 'Kwiatowa', 'Długa', 'Kościuszki', 'Mickiewicza'], p)} ${num(p)}`,
  CZ: (p) => `${from(['Nádražní', 'Školní', 'Polní', 'Zahradní', 'Krátká', 'Lipová', 'Husova', 'Masarykova', 'Nová', 'Lesní', 'Palackého', 'Komenského'], p)} ${num(p)}`,
  SK: (p) => `${from(['Hlavná', 'Školská', 'Záhradná', 'Krátka', 'Lipová', 'Nová', 'Poľná', 'Hviezdoslavova', 'Štúrova', 'Lesná', 'Mierová', 'Družstevná'], p)} ${num(p)}`,
  SI: (p) => `${from(['Prešernova ulica', 'Cankarjeva ulica', 'Gregorčičeva ulica', 'Trubarjeva ulica', 'Šolska ulica', 'Ljubljanska cesta', 'Tržaška cesta', 'Partizanska cesta', 'Kidričeva ulica', 'Vrtna ulica', 'Cesta svobode', 'Gorenjska cesta'], p)} ${num(p)}`,
  HR: (p) => `${from(['Ilica', 'Vukovarska', 'Zagrebačka', 'Školska', 'Radićeva', 'Ulica kralja Tomislava', 'Frankopanska', 'Ulica Matije Gupca', 'Kolodvorska', 'Tratinska', 'Savska', 'Ulica hrvatskih branitelja'], p)} ${num(p)}`,
  HU: (p) => `${from(['Petőfi', 'Kossuth', 'Rákóczi', 'Ady Endre', 'Dózsa György', 'Jókai', 'Arany János', 'Széchenyi', 'Kölcsey', 'Fő', 'Béke', 'Szabadság'], p)} ${from(['utca', 'út', 'tér'], p)} ${num(p)}.`,
};

/** ACMA's mobile numbers for creative works, as its page lists them (16.2). */
const AU_MOBILES = ['0491 570 006', '0491 570 156', '0491 570 157', '0491 570 158', '0491 570 159', '0491 570 110', '0491 570 313', '0491 570 737', '0491 571 266', '0491 571 491', '0491 571 804', '0491 572 549', '0491 572 665', '0491 572 983', '0491 573 770', '0491 573 087', '0491 574 118', '0491 574 632', '0491 575 254', '0491 575 789', '0491 576 398', '0491 576 801', '0491 577 426', '0491 577 644', '0491 578 957', '0491 578 148', '0491 578 888', '0491 579 212', '0491 579 760', '0491 579 455'];
/** The landline area code of each Australian state and territory. */
const AU_AREA: Record<string, string> = { NSW: '02', ACT: '02', VIC: '03', TAS: '03', QLD: '07', SA: '08', WA: '08', NT: '08' };
/** PTS's landline series for fiction, by the region the series belongs to. */
const SE_LAND: Record<string, string> = { Stockholm: '08-465004', 'Västra Götaland': '031-39006', 'Skåne': '040-62804', Norrbotten: '0980-3192' };

/** ARCEP's landline range for fiction in each of France's five zones, by the region that dials it. Occitanie is
 *  split: its Languedoc departments (11, 30, 34, 48, 66) dial 04, the rest 05. */
const FR_ZONE: Record<string, string> = {
  'Île-de-France': '01 99 00',
  Brittany: '02 61 91', Normandy: '02 61 91', 'Pays de la Loire': '02 61 91', 'Centre-Val de Loire': '02 61 91',
  'Hauts-de-France': '03 53 01', 'Grand Est': '03 53 01', 'Bourgogne-Franche-Comté': '03 53 01',
  'Auvergne-Rhône-Alpes': '04 65 71', "Provence-Alpes-Côte d'Azur": '04 65 71', Corsica: '04 65 71',
  'New Aquitaine': '05 36 49', Occitanie: '05 36 49',
};
/** Germany's fiction ranges are five cities' (BNetzA): a persona's state takes its own city's range, else the
 *  nearest of the five. */
const DE_BERLIN = '030 23125', DE_FRANKFURT = '069 90009', DE_HAMBURG = '040 66969', DE_COLOGNE = '0221 4710', DE_MUNICH = '089 99998';
const DE_RANGE: Record<string, string> = {
  'State of Berlin': DE_BERLIN, Brandenburg: DE_BERLIN, Saxony: DE_BERLIN, 'Saxony-Anhalt': DE_BERLIN,
  Hamburg: DE_HAMBURG, 'Schleswig-Holstein': DE_HAMBURG, Bremen: DE_HAMBURG, 'Lower Saxony': DE_HAMBURG, 'Mecklenburg-Vorpommern': DE_HAMBURG,
  Hesse: DE_FRANKFURT, 'Rheinland-Pfalz': DE_FRANKFURT, Saarland: DE_FRANKFURT, Thuringia: DE_FRANKFURT, 'Baden-Wurttemberg': DE_FRANKFURT,
  'North Rhine-Westphalia': DE_COLOGNE, Bavaria: DE_MUNICH,
};

const ownOf = <T,>(rec: Record<string, T>, key: string): T | undefined => (Object.hasOwn(rec, key) ? rec[key] : undefined);

const frZone = (region: string, postalCode: string) =>
  (region === 'Occitanie' && ['11', '30', '34', '48', '66'].includes(postalCode.slice(0, 2)) ? '04 65 71' : ownOf(FR_ZONE, region));

/** Phones only from ranges a regulator reserves for fiction (16.2), with the
 *  persona's region (and postal code) where the range depends on it. */
const PHONES: Record<string, (pick: Pick, region: string, postalCode?: string) => string> = {
  // Half ARCEP's mobile range, half the landline range of the persona's zone (any region the data does not name:
  // the mobile range).
  FR: (p, region, postalCode = '') => {
    const zone = frZone(region, postalCode);
    return `${zone && p(2) === 0 ? zone : '06 39 98'} ${digits(2, p)} ${digits(2, p)}`;
  },
  DE: (p, region) => `${ownOf(DE_RANGE, region) ?? from([DE_BERLIN, DE_FRANKFURT, DE_HAMBURG, DE_COLOGNE, DE_MUNICH], p)} ${digits(3, p)}`,
  NO: (p) => `68 05 ${digits(2, p)} ${digits(2, p)}`,
  // Half one of ACMA's mobiles, half a landline in the state's own area code.
  AU: (p, region) => (p(2) === 0 ? from(AU_MOBILES, p) : `(${ownOf(AU_AREA, region) ?? from(['02', '03', '07', '08'], p)}) ${from(['5550', '7010'], p)} ${digits(4, p)}`),
  // PTS's mobile series 070-1740605 to 070-1740699; half the time the landline
  // series of the persona's region, where PTS reserves one there. Written as PTS writes them.
  SE: (p, region) => {
    const land = ownOf(SE_LAND, region);
    return land && p(2) === 0 ? `${land}${digits(2, p)}` : `070-17406${String(5 + p(95)).padStart(2, '0')}`;
  },
};

/** Countries whose people carry two family names (16.3). */
const TWO_FAMILY_NAMES = new Set(['ES', 'MX', 'CL']);

/** A street line for a town of a country; '' for a country without a rule. */
export function rollStreet(country: string, lang: string, pick: Pick): string {
  const rule = ownOf(STREETS, country);
  return rule ? rule(pick, lang) : '';
}

/** A phone from the country's reserved range, or null: the country has none. */
export function phoneRule(country: string): ((pick: Pick, region: string, postalCode?: string) => string) | null {
  return ownOf(PHONES, country) ?? null;
}

export function twoFamilyNames(country: string): boolean {
  return TWO_FAMILY_NAMES.has(country);
}

/** Every country with a street rule: the builder's countries, checked by test. */
export const STREET_COUNTRIES: readonly string[] = Object.keys(STREETS);
