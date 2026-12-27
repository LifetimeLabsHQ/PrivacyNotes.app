/**
 * Rolls made-up values for a persona: a field, a section, or the whole
 * person, with `randomIndex` (crypto) unless a test hands in its own picker.
 * Username and email follow the person's generator settings. Pure.
 */
import { generateUsername, parseAliasDomain, parseAliasEmail, randomIndex, usernameOptions, type PwGen } from './passwordGen';
import { AVATAR_N_MAX, AVATAR_STYLES, type PersonaData } from './personaBody';
import { personaThemeIconId } from './persona/themeAvatars';
import { toLocalIso } from './localDate';
import type { Town } from './persona/towns';
import type { CountryData } from './persona/countries';
import { nameKey } from './persona/countries';
import { phoneRule, rollStreet, twoFamilyNames } from './persona/countryRules';
import { US_AREA_CODES } from './persona/usAreaCodes';
import { US_FAMOUS } from './persona/usFamous';
import { CITIES, COLORS, COMPANY_TRADES, FIRST_NAMES, GENDERS, HANDLE_WORDS, HOBBIES, LANGUAGES, LAST_NAMES, OCCUPATIONS, STATE_NAMES, STREET_NAMES, STREET_SUFFIXES, SAME_WORK, COUNTRY_LANGUAGE, TOWN_LANGUAGE, HARSH_WORDS } from './persona/usData';
import { familyNameFirst } from './persona/addressFormat';

/** A US state's two-letter code from what the state field holds: the code in any
 *  case, or the full name ("Oregon", " new  york ", "Washington, D.C."), dots and
 *  commas aside; '' when it is neither. */
const STATE_BY_NAME: ReadonlyMap<string, string> = new Map([...Object.entries(STATE_NAMES).map(([code, name]) => [name.toLowerCase(), code] as const), ['washington dc', 'DC']]);
function usStateCode(state: string): string {
  const typed = state.replace(/\./g, '').replace(/,/g, ' ').trim().replace(/\s+/g, ' ');
  const code = typed.toUpperCase();
  if (Object.hasOwn(STATE_NAMES, code)) return code;
  return STATE_BY_NAME.get(typed.toLowerCase()) ?? '';
}

/** Very well-known people's names the US lists can form (16.3). */
const US_FAMOUS_SET: ReadonlySet<string> = new Set(US_FAMOUS.split('|').filter(Boolean).map(nameKey));
/** How many times a name rolls again before it is kept: a fixed picker in a test could land on one forever. */
const FAMOUS_TRIES = 20;
const HARSH_SET: ReadonlySet<string> = new Set(HARSH_WORDS);

/** A uniform whole number in [0, n). */
type Picker = (n: number) => number;

export interface RollContext {
  /** The person's generator settings: username rules and the email alias. */
  pwGen: PwGen;
  /** The word list usernames are made from. */
  words: readonly string[];
  /** The day ages count from. */
  today: Date;
  /** Every US town of 5,000 or more with its ZIPs, once loaded; the built-in
   *  cities until then. */
  towns?: readonly Town[] | null;
  /** The country a roll is for (section 16), the persona's own unless a new
   *  one was chosen; the US when unset. */
  countryCode?: string;
  /** That country's data, once loaded; absent for the US. */
  country?: CountryData | null;
  pick?: Picker;
}

export type RollField =
  | 'name' | 'displayName' | 'gender' | 'birthDate'
  | 'place' | 'street'
  | 'username' | 'email' | 'pin' | 'phone'
  | 'occupation' | 'company' | 'language' | 'favoriteColor' | 'hobby' | 'bio'
  | 'avatar';

export type RollSection = 'basics' | 'account' | 'address' | 'profile';

/** The fields each section rolls, in order. The bio comes last: it reads
 *  from the city, the job and the hobby. */
const SECTION_FIELDS: Record<RollSection, readonly RollField[]> = {
  basics: ['name', 'birthDate'],
  account: ['username', 'email', 'pin', 'phone'],
  // The place first: the street is written in the town's language region.
  address: ['place', 'street'],
  profile: ['occupation', 'company', 'language', 'favoriteColor', 'hobby', 'bio'],
};

const DAY_MS = 86_400_000;
const MIN_AGE = 21;
const MAX_AGE = 64;

const from = <T>(list: readonly T[], pick: Picker): T => list[pick(list.length)]!;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** One of a town's own ZIP codes, every one as likely as another. */
function zipOf(town: Town, pick: Picker): string {
  const total = town.ranges.reduce((n, [lo, hi]) => n + hi - lo + 1, 0);
  let k = pick(total);
  for (const [lo, hi] of town.ranges) {
    if (k <= hi - lo) return String(lo + k).padStart(5, '0');
    k -= hi - lo + 1;
  }
  return String(town.ranges[0]![0]).padStart(5, '0');
}
const digits = (count: number, pick: Picker) => Array.from({ length: count }, () => String(pick(10))).join('');

/** Whether the alias style the person chose has a valid alias set. */
export function hasAliasForStyle(pwGen: PwGen): boolean {
  return pwGen.aliasStyle === 'plus' ? parseAliasEmail(pwGen.aliasEmail) !== null : parseAliasDomain(pwGen.aliasDomain) !== null;
}

/** The persona's email from its handle and the person's alias, by the
 *  chosen style; the handle alone when that style has no valid alias. */
export function personaEmail(handle: string, pwGen: PwGen): string {
  if (pwGen.aliasStyle === 'plus') {
    const parsed = parseAliasEmail(pwGen.aliasEmail);
    return parsed ? `${parsed.local}+${handle}@${parsed.domain}` : handle;
  }
  const domain = parseAliasDomain(pwGen.aliasDomain);
  return domain ? `${handle}@${domain}` : handle;
}

/** The email to write once an alias is set for the chosen style: the full
 *  address from the handle, when the email is still that bare handle (or
 *  empty). An address the person typed is left as it is. */
export function emailAfterAlias(d: PersonaData, pwGen: PwGen): Partial<PersonaData> | null {
  if (!d.emailHandle || !hasAliasForStyle(pwGen)) return null;
  if (d.email && d.email !== d.emailHandle) return null;
  return { email: personaEmail(d.emailHandle, pwGen) };
}

/** A date of birth that gives an age from MIN_AGE to MAX_AGE on the day the
 *  person is living (their local date, not UTC's). */
function rollBirthDate(today: Date, pick: Picker): string {
  const age = MIN_AGE + pick(MAX_AGE - MIN_AGE + 1);
  const y = today.getFullYear(), m = today.getMonth(), d = today.getDate();
  // The birthday that makes `age` today, and the day after the one that made
  // `age + 1`. A 29 February today falls back to the 28th in other years.
  const day = (year: number) => {
    const at = new Date(year, m, d);
    return at.getMonth() === m ? at : new Date(year, m, d - 1);
  };
  const latest = day(y - age);
  const before = day(y - age - 1);
  const earliest = new Date(before.getFullYear(), before.getMonth(), before.getDate() + 1);
  // Days between two local midnights; a clock change moves one by an hour.
  const span = Math.round((latest.getTime() - earliest.getTime()) / DAY_MS) + 1;
  return toLocalIso(new Date(earliest.getFullYear(), earliest.getMonth(), earliest.getDate() + pick(span)));
}

const badPin = (pin: string) => /^(\d)\1{3}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin);

/** Four digits, never one digit four times and never a run either way. A
 *  bad draw moves its last digit by five, which always gives a good PIN, so
 *  the roll ends whatever the picker returns. */
function rollPin(pick: Picker): string {
  const pin = digits(4, pick);
  return badPin(pin) ? pin.slice(0, 3) + String((Number(pin[3]) + 5) % 10) : pin;
}

function rollHandle(pick: Picker): string {
  const first = from(HANDLE_WORDS, pick);
  let second = from(HANDLE_WORDS, pick);
  for (let i = 0; second === first && i < 8; i++) second = from(HANDLE_WORDS, pick);
  return `${first}.${second}`;
}

function rollBio(d: Pick<PersonaData, 'city' | 'occupation' | 'hobby'>): string {
  const parts: string[] = [];
  if (d.city) parts.push(`${d.city} local.`);
  if (d.occupation) parts.push(`${cap(d.occupation)}.`);
  if (d.hobby) parts.push(`${cap(d.hobby)} on the weekends.`);
  return parts.join(' ');
}

/** The bio's patterns, each naming the city, the job and the hobby in three sentences; each leaves out a part that
 *  is empty, so the die still has another. */
function bioForms(d: Pick<PersonaData, 'city' | 'occupation' | 'hobby'>): string[] {
  const job = d.occupation ? cap(d.occupation) : '', fun = d.hobby ? cap(d.hobby) : '';
  // "UX researcher" keeps its capitals and takes "a"; any other job is written in lower case after "as".
  const jobLower = /^[A-Z]{2}/.test(d.occupation) ? d.occupation : d.occupation.charAt(0).toLowerCase() + d.occupation.slice(1);
  const article = d.occupation.startsWith('UX') || !/^[aeiou]/i.test(d.occupation) ? 'a' : 'an';
  const funLower = d.hobby.charAt(0).toLowerCase() + d.hobby.slice(1);
  // Each pattern leaves out what is missing, so the die still has another when a part is empty.
  const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(' ');
  const forms = [
    rollBio(d),
    sentences(!!job && `${job}.`, !!d.city && `Based in ${d.city}.`, !!fun && `${fun} when the work is done.`),
    sentences(!!d.city && `Lives in ${d.city}.`, !!job && `Works as ${article} ${jobLower}.`, !!fun && `Big on ${funLower}.`),
  ];
  return [...new Set(forms.filter(Boolean))];
}

const GRAPHEMES = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** The first letter as a person sees one: a typed family emoji or a flag stays whole (as kanban.ts takes it). */
function firstLetter(x: string): string {
  const s = x.trim();
  return (GRAPHEMES ? GRAPHEMES.segment(s)[Symbol.iterator]().next().value?.segment : Array.from(s)[0]) ?? '';
}

/** "Nora L." first (what a new name gets), then the other forms a display name takes. Family first where the
 *  country writes the name so (Hungary): its forms never put the given name's initial first. */
function displayNameForms(firstName: string, lastName: string, country: string): string[] {
  // The whole family name, particles included ("jan.desmet", "pieter.vandermerwe"), spaces dropped.
  // In plain letters, as an email address takes them ("jurgen.hahn", "stephane.desmet", "soren.kjaer").
  const plain = (x: string) => x.normalize('NFD').replace(/\p{M}/gu, '').replace(/[łŁ]/g, 'l').replace(/[đĐ]/g, 'd').replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe').replace(/ß/g, 'ss');
  const handle = plain(`${firstName}.${lastName}`).toLowerCase().replace(/\s+/g, '');
  const initial = firstLetter;
  return familyNameFirst(country)
    ? [`${lastName} ${initial(firstName)}.`, firstName, handle]
    : [`${firstName} ${initial(lastName)}.`, firstName, `${initial(firstName)}. ${lastName}`, handle];
}

/** One of the forms other than the one shown; the first form when there is no other. */
function fresh(forms: readonly string[], current: string, pick: Picker): string {
  const others = forms.filter((f) => f !== current);
  return others.length ? from(others, pick) : forms[0] ?? '';
}

/** An answer to a security question: three lower-case words from the word
 *  list, hard to guess and plainly made up. */
export function rollAnswer(ctx: RollContext): string {
  const pick = ctx.pick ?? randomIndex;
  return [0, 1, 2].map(() => from(ctx.words, pick).toLowerCase()).join(' ');
}

/** The fields a country fills from its own data (section 16): a persona of a
 *  country not loaded or not offered keeps them as they are. */
const COUNTRY_FIELDS: ReadonlySet<RollField> = new Set(['name', 'gender', 'place', 'street', 'phone']);

/** "Nora L.", or family first where the country writes the name so ("Székely P.", section 16.3). */
function displayNameOf(firstName: string, lastName: string, country: string): string {
  return familyNameFirst(country) ? `${lastName} ${firstLetter(firstName)}.` : `${firstName} ${firstLetter(lastName)}.`;
}

/** Whether a job and a hobby are the same work (`SAME_WORK`). */
function sameWork(occupation: string, hobby: string): boolean {
  return (Object.hasOwn(SAME_WORK, occupation) ? SAME_WORK[occupation]! : []).includes(hobby);
}

/** New values for one field: only the keys that field owns. */
/** `anew`: part of New person or Roll section, which roll each field anew; a field's own die (the default) always
 *  gives another value where the field says so. */
export function rollField(field: RollField, d: PersonaData, ctx: RollContext, anew = false): Partial<PersonaData> {
  const pick = ctx.pick ?? randomIndex;
  const target = (ctx.countryCode ?? (d.country || 'US')).toUpperCase();
  const land = target === 'US' ? null : ctx.country?.code === target ? ctx.country : null;
  if (target !== 'US' && !land && COUNTRY_FIELDS.has(field)) return {};
  if (land) {
    const own = rollInCountry(field, d, land, pick);
    if (own) return own;
  }
  switch (field) {
    case 'name':
    case 'gender': {
      for (let tries = 1; ; tries++) {
        const gender = from(GENDERS, pick);
        const pool = gender === 'Woman' ? FIRST_NAMES.woman : gender === 'Man' ? FIRST_NAMES.man : FIRST_NAMES.nonbinary;
        const firstName = from(pool, pick);
        // Some words are both (Grant, Blake): never one person's first and last name.
        const lastName = from(LAST_NAMES.filter((l) => l !== firstName), pick);
        // Never a very well-known person's name (16.3): roll again.
        if (US_FAMOUS_SET.has(nameKey(`${firstName} ${lastName}`)) && tries < FAMOUS_TRIES) continue;
        return { gender, firstName, lastName, displayName: `${firstName} ${firstLetter(lastName)}.` };
      }
    }
    case 'displayName': {
      if (!d.firstName || !d.lastName) return { displayName: `${from(FIRST_NAMES.nonbinary, pick)} ${firstLetter(from(LAST_NAMES, pick))}.` };
      // Another form of the same name, never the one shown (a die that changes nothing reads as broken).
      return { displayName: fresh(displayNameForms(d.firstName, d.lastName, target), d.displayName, pick) };
    }
    case 'birthDate':
      return { birthDate: rollBirthDate(ctx.today, pick) };
    case 'place': {
      if (ctx.towns?.length) {
        const town = from(ctx.towns, pick);
        return { city: town.city, state: town.state, postalCode: zipOf(town, pick), country: 'US' };
      }
      const [city, state, lo, hi] = from(CITIES, pick);
      return { city, state, postalCode: String(lo + pick(hi - lo + 1)).padStart(5, '0'), country: 'US' };
    }
    case 'street':
      return { street: `${100 + pick(9900)} ${from(STREET_NAMES, pick)} ${from(STREET_SUFFIXES, pick)}` };
    case 'username':
      // The person's own username rules, without the words a sign-up name should not carry.
      return { username: generateUsername({ ...usernameOptions(ctx.pwGen), kind: 'words' }, ctx.words.filter((w) => !HARSH_SET.has(w)), undefined, pick) };
    case 'email': {
      const emailHandle = rollHandle(pick);
      return { emailHandle, email: personaEmail(emailHandle, ctx.pwGen) };
    }
    case 'pin':
      return { pin: rollPin(pick) };
    case 'phone': {
      // NANPA keeps 555-0100 to 555-0199 for fiction in every area code: one of the
      // state's codes (by its code or its full name), or any state's where the state is
      // empty or not a US state (5.4).
      const codes = US_AREA_CODES[usStateCode(d.state)] ?? from(Object.values(US_AREA_CODES), pick);
      return { phone: `(${from(codes.split(' '), pick)}) 555-01${digits(2, pick)}` };
    }
    case 'occupation': {
      // Never the hobby's own work; the lists hold plenty of others.
      let occupation = from(OCCUPATIONS, pick);
      for (let i = 0; sameWork(occupation, d.hobby) && i < 20; i++) occupation = from(OCCUPATIONS, pick);
      return { occupation };
    }
    case 'company': {
      const trade = from(COMPANY_TRADES, pick);
      if (pick(2) === 0) {
        const a = from(LAST_NAMES, pick);
        let b = from(LAST_NAMES, pick);
        for (let i = 0; b === a && i < 8; i++) b = from(LAST_NAMES, pick);
        return { company: `${a} & ${b} ${trade}` };
      }
      return { company: `${cap(from(HANDLE_WORDS, pick))} ${trade}` };
    }
    case 'language': {
      // The country's language (its town's where it has several), and now and then a second one.
      const townLang = land?.towns.find((x) => x.city === d.city && x.region === d.state)?.lang ?? '';
      const own = (Object.hasOwn(TOWN_LANGUAGE, townLang) ? TOWN_LANGUAGE[townLang] : undefined)
        ?? (Object.hasOwn(COUNTRY_LANGUAGE, target) ? COUNTRY_LANGUAGE[target] : undefined)
        ?? 'English';
      for (let tries = 0; tries < 8; tries++) {
        const language = pick(5) === 0 ? `${own}, ${from(LANGUAGES.filter((l) => l !== own), pick)}` : own;
        // Only the die must change it: a whole new person or section keeps one roll in five with a second language.
        if (anew || language !== d.language) return { language };
      }
      // Still the one shown: a second language is always new (a die that changes nothing reads as broken).
      const second = LANGUAGES.filter((l) => l !== own && `${own}, ${l}` !== d.language);
      return { language: d.language === own ? `${own}, ${from(second, pick)}` : own };
    }
    case 'favoriteColor':
      return { favoriteColor: from(COLORS, pick) };
    case 'hobby': {
      let hobby = from(HOBBIES, pick);
      for (let i = 0; sameWork(d.occupation, hobby) && i < 20; i++) hobby = from(HOBBIES, pick);
      return { hobby };
    }
    case 'bio':
      return { bio: fresh(bioForms(d), d.bio, pick) };
    case 'avatar': {
      const n = pick(AVATAR_N_MAX + 1);
      return {
        avatar: d.avatar.style === 'icons'
          ? { style: 'icons', n, icon: personaThemeIconId(n) }
          : { style: d.avatar.style, n },
      };
    }
  }
}

/** A field rolled from a country's own data, or null for the fields that
 *  are the same everywhere. */
function rollInCountry(field: RollField, d: PersonaData, land: CountryData, pick: Picker): Partial<PersonaData> | null {
  const familyOf = (women: boolean) => land.family.all ?? (women ? land.family.women : land.family.men) ?? [];
  switch (field) {
    case 'name':
    case 'gender': {
      for (let tries = 1; ; tries++) {
        const gender = from(GENDERS, pick);
        // A non-binary persona takes a given name from either list, and the
        // family name of the same list where the language makes it gendered.
        const women = gender === 'Woman' || (gender !== 'Man' && pick(2) === 0);
        const firstName = from(women ? land.women : land.men, pick);
        const families = familyOf(women).filter((l) => l !== firstName);
        const first = from(families, pick);
        let lastName = first;
        if (twoFamilyNames(land.code)) {
          let second = from(families, pick);
          // Never the same family name twice, accents aside (Martínez Martinez).
          for (let i = 0; nameKey(second) === nameKey(first) && i < 8; i++) second = from(families, pick);
          lastName = `${first} ${second}`;
        }
        // Never a very well-known person's name, nor its start where people carry two family names,
        // in either order (Hungary writes the family name first), accents aside (16.3).
        const famous = [`${firstName} ${lastName}`, `${firstName} ${first}`, `${lastName} ${firstName}`, `${first} ${firstName}`]
          .some((n) => land.famous.has(nameKey(n)));
        if (famous && tries < FAMOUS_TRIES) continue;
        return { gender, firstName, lastName, displayName: displayNameOf(firstName, lastName, land.code) };
      }
    }
    case 'place': {
      const town = from(land.towns, pick);
      // Slovenia's addresses write no region (the data names the municipality, often the town itself).
      return { city: town.city, state: land.code === 'SI' ? '' : town.region, postalCode: from(town.codes, pick), country: land.code };
    }
    case 'street': {
      const lang = land.towns.find((t) => t.city === d.city)?.lang ?? '';
      return { street: rollStreet(land.code, lang, pick) };
    }
    case 'phone': {
      const rule = phoneRule(land.code);
      return { phone: rule ? rule(pick, d.state, d.postalCode) : '' };
    }
    case 'company': {
      // Half after two of the country's family names, half after a word (the
      // profile lists stay English), never after US family names.
      if (pick(2) === 0) return { company: `${cap(from(HANDLE_WORDS, pick))} ${from(COMPANY_TRADES, pick)}` };
      const families = land.family.all ?? [...(land.family.women ?? []), ...(land.family.men ?? [])];
      const a = from(families, pick);
      let b = from(families, pick);
      for (let i = 0; b === a && i < 8; i++) b = from(families, pick);
      return { company: `${a} & ${b} ${from(COMPANY_TRADES, pick)}` };
    }
    default:
      return null;
  }
}

/** New values for every field of a section, each roll seeing the ones before. */
export function rollSection(section: RollSection, d: PersonaData, ctx: RollContext): Partial<PersonaData> {
  let patch: Partial<PersonaData> = {};
  for (const field of SECTION_FIELDS[section]) {
    patch = { ...patch, ...rollField(field, { ...d, ...patch }, ctx, true) };
  }
  return patch;
}

const ILLUSTRATED_STYLES = AVATAR_STYLES.filter((s) => s !== 'initials' && s !== 'monogram');

/** A whole new person: every section and a new picture (in the same style, or
 *  picking one of the illustrated styles on a brand-new persona's first roll).
 *  The notes are the person's own and stay. */
export function rollPersona(d: PersonaData, ctx: RollContext, opts: { pickStyle?: boolean } = {}): PersonaData {
  const pick = ctx.pick ?? randomIndex;
  let next: PersonaData = d;
  // The address before the account: the phone takes an area code of the new state.
  for (const section of ['basics', 'address', 'account', 'profile'] as const) next = { ...next, ...rollSection(section, next, ctx) };
  const style = opts.pickStyle ? from(ILLUSTRATED_STYLES, pick) : next.avatar.style;
  return { ...next, ...rollField('avatar', { ...next, avatar: { ...next.avatar, style } }, ctx) };
}
