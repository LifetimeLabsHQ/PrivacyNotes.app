/**
 * Classifying form controls (`<input>`, `<select>`, `<textarea>`) into
 * identity fields, choosing the single best form group on the page, and
 * resolving formatted values and `<select>` option aliases for each slot.
 */
import { readIdentityControls, type ControlField, type IdentityGroup, type IdentityPage } from './read';
import { compile, fold, has, without, type Prepared, type WordList } from './text';
import type { IdentityFillValues } from './types';
import { VOCAB } from './vocab';
import { SEARCH_EXCEPT, type Words } from './words';

export type IdentitySlot =
  | 'title'
  | 'fullName'
  | 'firstName'
  | 'middleName'
  | 'lastName'
  | 'suffix'
  | 'username'
  | 'company'
  | 'jobTitle'
  | 'birthDate'
  | 'birthYear'
  | 'birthMonth'
  | 'birthDay'
  | 'email'
  | 'phone'
  | 'phoneCountryCode'
  | 'phoneNational'
  | 'streetAddress'
  | 'address1'
  | 'address2'
  | 'address3'
  | 'city'
  | 'state'
  | 'postalCode'
  | 'country';

interface IdentityMatch {
  field: ControlField;
  slot: IdentitySlot;
}

export interface IdentityPlan {
  group: IdentityGroup | null;
  matches: IdentityMatch[];
  focused: boolean;
}

export const compileWordList = (sub: string[], tok: string[] = []): WordList => compile({ sub, tok } satisfies Words);
const w = compileWordList;

// ── Autocomplete token map (HTML Living Standard) ─────────────────────

export const AUTO_MODIFIERS = /^(shipping|billing|home|work|mobile|fax|pager|section-.+)$/;

const AUTO_IGNORE = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'sex',
  'language',
  'url',
  'photo',
  'impp',
]);

const AUTO_SLOT = new Map<string, IdentitySlot>([
  ['honorific-prefix', 'title'],
  ['name', 'fullName'],
  ['given-name', 'firstName'],
  ['additional-name', 'middleName'],
  ['family-name', 'lastName'],
  ['honorific-suffix', 'suffix'],
  ['username', 'username'],
  ['nickname', 'username'],
  ['organization', 'company'],
  ['organization-title', 'jobTitle'],
  ['bday', 'birthDate'],
  ['bday-year', 'birthYear'],
  ['bday-month', 'birthMonth'],
  ['bday-day', 'birthDay'],
  ['email', 'email'],
  ['tel', 'phone'],
  ['tel-country-code', 'phoneCountryCode'],
  ['tel-national', 'phoneNational'],
  ['street-address', 'streetAddress'],
  ['address-line1', 'address1'],
  ['address-line2', 'address2'],
  ['address-line3', 'address3'],
  ['address-level2', 'city'],
  ['address-level1', 'state'],
  ['postal-code', 'postalCode'],
  ['country', 'country'],
  ['country-name', 'country'],
]);

// ── Guardrails and exclusion word lists ───────────────────────────────

const EXCLUDE_ALWAYS = w(
  [
    'captcha', 'securimage', 'newsletter', 'subscribe', 'mailing list', 'abonnieren', "s'abonner",
    'coupon', 'promo', 'promocode', 'voucher', 'gift card', 'giftcode', 'discount', 'gutschein', 'code promo', 'referral', 'invite code',
    'iban', 'swift', 'routing number', 'bank account', 'sort code', 'account number',
    'department',
    'credit card', 'debit card', 'cardholder', 'name on card', 'card number', 'card exp', 'expiration', 'expiry',
    'security code', 'verification code', 'one-time', 'onetime', 'totp',
    'comment', 'comments', 'message', 'subject', 'feedback', 'review', 'description', 'biography',
    'website', 'homepage', 'portfolio', 'linkedin', 'github', 'twitter',
    'folder name', 'file name', 'filename', 'project name', 'product name', 'item name',
  ],
  ['cvv', 'cvc', 'csc', 'cvn', 'bic', 'vat', 'ein', 'tin', 'qty', 'quantity', 'price', 'amount', 'bio', 'notes', 'note', 'url', 'memo'],
);

const EXCLUDE_CARD_EXTRA = w(['card'], ['cc', 'exp']);

// Fill never writes a government ID number (SSN, passport, driver license).
// A field that names one is excluded, so it is never taken for another slot
// either: "Passport number" is not a name. Only a field whose autocomplete token
// names a slot skips this and keeps that slot (`off` or an unknown token does not).
const GOVERNMENT_ID_WORDS = w(
  [
    'social security', 'sozialversicherung', 'securite sociale', 'seguro social', 'codice fiscale',
    'passport', 'reisepass', 'passeport', 'pasaporte', 'passaporto', 'passaporte', 'paspoort',
    'driver license', 'drivers license', "driver's license", 'driving license', 'driving licence',
    'driver licence', 'drivers licence', "driver's licence", 'license number', 'licence number',
    'fuhrerschein', 'führerschein', 'permis de conduire', 'licencia de conducir', 'patente di guida',
    'carteira de motorista', 'rijbewijs',
  ],
  ['ssn', 'dl'],
);

// ── Identity slot word lists (EN + DE/FR/ES/PT/IT/NL) ─────────────────

const PHONE_CC_WORDS = w(
  ['country code', 'dial code', 'dialing code', 'calling code', 'phone prefix', 'vorwahl', 'indicatif', 'prefijo telefonico', 'prefisso'],
);

const PHONE_WORDS = w(
  ['phone', 'telephone', 'mobile', 'cellphone', 'telefon', 'handy', 'mobilnummer', 'téléphone', 'portable', 'telefono', 'teléfono', 'celular', 'movil', 'móvil', 'telefoon', 'mobiel', 'whatsapp'],
  ['tel', 'cell', 'fax', 'ph'],
);

const BIRTH_CONTEXT = w(
  ['birthday', 'birthdate', 'date of birth', 'birth date', 'birth year', 'birth month', 'birth day', 'born', 'geburtsdatum', 'geburtstag', 'geburtsjahr', 'geburtsmonat', 'date de naissance', 'naissance', 'fecha de nacimiento', 'nacimiento', 'data di nascita', 'nascita', 'data de nascimento', 'geboortedatum'],
  ['dob', 'bday'],
);

const BIRTH_YEAR = w(['birth year', 'year of birth', 'geburtsjahr', 'annee de naissance', 'ano de nacimiento', 'anno di nascita'], ['bdayyear', 'dobyear', 'byear']);
const BIRTH_MONTH = w(['birth month', 'month of birth', 'geburtsmonat', 'mois de naissance', 'mes de nacimiento', 'mese di nascita'], ['bdaymonth', 'dobmonth', 'bmonth']);
const BIRTH_DAY = w(['birth day', 'day of birth', 'jour de naissance', 'dia de nacimiento', 'giorno di nascita'], ['bdayday', 'dobday']);

const YEAR_TOKEN = w(['jahr', 'annee', 'anno', 'jaar'], ['year', 'yyyy', 'yy', 'ano', 'yr', 'jjjj', 'aaaa']);
const MONTH_TOKEN = w(['month', 'monat', 'mois', 'mese', 'maand'], ['mm', 'mes', 'mo']);
const DAY_TOKEN = w(['jour', 'giorno', 'dag'], ['day', 'dd', 'tag', 'dia', 'tt', 'jj']);

const COMPANY_WORDS = w(
  ['company', 'organization', 'organisation', 'employer', 'business name', 'firma', 'unternehmen', 'societe', 'société', 'entreprise', 'empresa', 'azienda', 'bedrijf'],
  ['org', 'corp', 'firm'],
);

const JOB_TITLE_WORDS = w(
  ['job title', 'jobtitle', 'job-title', 'occupation', 'profession', 'position title', 'berufsbezeichnung', 'intitule du poste', 'intitulé du poste', 'functietitel'],
);

const SUFFIX_WORDS = w(['name suffix', 'namenszusatz'], ['suffix']);

const IDENTITY_USERNAME_WORDS = w(
  [
    'username', 'user name', 'screen name', 'benutzername', 'nutzername',
    "nom d'utilisateur", 'pseudonyme', 'nombre de usuario', 'nome utente',
    'nome de usuario', 'nome de usuário', 'nome de utilizador', 'gebruikersnaam',
  ],
  ['handle', 'nickname', 'pseudo', 'uname'],
);

const FIRST_NAME_WORDS = w(
  ['first name', 'firstname', 'given name', 'givenname', 'forename', 'vorname', 'prenom', 'prénom', 'primer nombre', 'nome proprio', 'voornaam'],
  ['fname', 'gname'],
);

const MIDDLE_NAME_WORDS = w(
  ['middle name', 'middlename', 'middle initial', 'additional name', 'zweiter vorname', 'zweiten vornamen', 'deuxieme prenom', 'segundo nombre', 'secondo nome', 'tussenvoegsel'],
  ['mname'],
);

const LAST_NAME_WORDS = w(
  ['last name', 'lastname', 'family name', 'familyname', 'surname', 'nachname', 'familienname', 'nom de famille', 'apellido', 'apellidos', 'cognome', 'sobrenome', 'achternaam'],
  ['lname', 'sname'],
);

const TITLE_EXPLICIT = w(
  ['salutation', 'honorific', 'name prefix', 'anrede', 'civilite', 'civilité', 'tratamiento', 'aanhef'],
  ['prefix'],
);

const TITLE_GENERIC = w(['titel', 'titre', 'titulo', 'titolo'], ['title']);

const FULL_NAME_EXPLICIT = w(
  ['full name', 'fullname', 'your name', 'recipient', 'contact name', 'customer name', 'billing name', 'shipping name', 'complete name', 'vollstandiger name', 'vollständiger name', 'nom complet', 'nombre completo', 'nome completo', 'volledige naam'],
);

const BARE_NAME = w([], ['name', 'nom', 'nombre', 'nome', 'naam']);

const ADDRESS3_WORDS = w(
  ['address 3', 'address3', 'address line 3', 'addr3', 'street 3', 'street3', 'adresse 3', 'direccion 3', 'indirizzo 3'],
);

const ADDRESS2_WORDS = w(
  [
    'address 2', 'address2', 'address line 2', 'addr2', 'street 2', 'street2',
    'apartment', 'suite', 'building', 'floor', 'flat', 'house number', 'unit number', 'door',
    'adresszusatz', 'wohnung', 'etage', 'hausnummer', 'complement', 'complément', 'appartement', 'batiment',
    'piso', 'puerta', 'departamento', 'interno', 'scala', 'complemento', 'huisnummer', 'toevoeging',
  ],
  ['apt', 'ste', 'bldg', 'unit', 'fl'],
);

const ADDRESS1_WORDS = w(
  [
    'street address', 'streetaddress', 'address 1', 'address1', 'address line 1', 'addressline1', 'addr1',
    'street', 'address', 'shipping address', 'billing address', 'home address', 'mailing address', 'postal address',
    'strasse', 'straße', 'adresse', 'anschrift', 'rue', 'voie', 'calle', 'direccion', 'dirección', 'domicilio',
    'via', 'indirizzo', 'rua', 'logradouro', 'endereco', 'endereço', 'straat', 'adres',
  ],
  ['addr', 'str'],
);

const POSTAL_WORDS = w(
  [
    'postal', 'postcode', 'post code', 'zip code', 'zipcode', 'postleitzahl', 'code postal',
    'codigo postal', 'código postal', 'codice postale', 'cep', 'eircode', 'pincode', 'pin code',
  ],
  ['zip', 'plz', 'cap', 'cp'],
);

const CITY_WORDS = w(
  ['city', 'town', 'locality', 'municipality', 'suburb', 'stadt', 'wohnort', 'ville', 'commune', 'ciudad', 'localidad', 'poblacion', 'población', 'citta', 'città', 'comune', 'cidade', 'municipio', 'plaats', 'woonplaats'],
  ['ort'],
);

const STATE_WORDS = w(
  [
    'state', 'province', 'region', 'county', 'prefecture', 'territory', 'emirate', 'canton', 'district',
    'bundesland', 'kanton', 'departement', 'département', 'provincia', 'estado', 'regione', 'provincie',
  ],
  ['prov', 'st'],
);

const COUNTRY_WORDS = w(
  ['country', 'nation', 'nationality', 'land', 'pays', 'pais', 'país', 'paese', 'nazione', 'país'],
);

// ── Option-sniffing sets for unlabeled <select>s ──────────────────────

const HONORIFIC_OPTIONS = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'herr', 'frau', 'mme', 'mlle']);
const COUNTRY_OPTION_MARKERS = new Set(['us', 'usa', 'united states', 'gb', 'uk', 'united kingdom', 'de', 'germany', 'deutschland', 'fr', 'france', 'ca', 'canada', 'au', 'australia']);
const STATE_OPTION_MARKERS = new Set(['al', 'alabama', 'ca', 'california', 'ny', 'new york', 'tx', 'texas', 'fl', 'florida', 'wa', 'washington', 'il', 'illinois', 'pa', 'pennsylvania', 'oh', 'ohio', 'on', 'ontario', 'qc', 'quebec']);

// ── Alias tables for <select> matching ────────────────────────────────

const HONORIFIC_GROUPS: readonly (readonly string[])[] = [
  ['Mr', 'Mr.', 'Mister', 'Herr', 'M.', 'Sr', 'Sr.'],
  ['Mrs', 'Mrs.', 'Missus', 'Frau', 'Mme', 'Sra', 'Sra.'],
  ['Ms', 'Ms.', 'Miss', 'Mlle', 'Srta', 'Srta.'],
  ['Mx', 'Mx.'],
  ['Dr', 'Dr.', 'Doctor', 'Doktor', 'Docteur'],
];

const US_CA_REGIONS: readonly (readonly [string, string, ...string[]])[] = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'],
  ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia', 'Washington DC', 'Washington, D.C.'],
  ['FL', 'Florida'], ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'],
  ['IN', 'Indiana'], ['IA', 'Iowa'], ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'],
  ['ME', 'Maine'], ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'],
  ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'],
  ['NH', 'New Hampshire'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'],
  ['ND', 'North Dakota'], ['OH', 'Ohio'], ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'],
  ['RI', 'Rhode Island'], ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'],
  ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'],
  ['WI', 'Wisconsin'], ['WY', 'Wyoming'],
  // Canadian provinces & territories
  ['AB', 'Alberta'], ['BC', 'British Columbia'], ['MB', 'Manitoba'], ['NB', 'New Brunswick'],
  ['NL', 'Newfoundland and Labrador'], ['NS', 'Nova Scotia'], ['NT', 'Northwest Territories'],
  ['NU', 'Nunavut'], ['ON', 'Ontario'], ['PE', 'Prince Edward Island'], ['QC', 'Quebec', 'Québec'],
  ['SK', 'Saskatchewan'], ['YT', 'Yukon'],
];

const COUNTRY_GROUPS: readonly (readonly string[])[] = [
  ['US', 'USA', 'United States', 'United States of America', 'Vereinigte Staaten', 'États-Unis', 'Estados Unidos'],
  ['GB', 'GBR', 'UK', 'United Kingdom', 'Great Britain', 'Vereinigtes Königreich', 'Royaume-Uni', 'Reino Unido'],
  ['CA', 'CAN', 'Canada', 'Kanada', 'Canadá'],
  ['AU', 'AUS', 'Australia', 'Australien', 'Australie'],
  ['NZ', 'NZL', 'New Zealand', 'Neuseeland', 'Nouvelle-Zélande', 'Nueva Zelanda'],
  ['DE', 'DEU', 'Germany', 'Deutschland', 'Allemagne', 'Alemania', 'Germania', 'Duitsland'],
  ['AT', 'AUT', 'Austria', 'Österreich', 'Autriche', 'Oostenrijk'],
  ['CH', 'CHE', 'Switzerland', 'Schweiz', 'Suisse', 'Svizzera', 'Suiza', 'Zwitserland'],
  ['FR', 'FRA', 'France', 'Frankreich', 'Francia', 'Frankrijk'],
  ['ES', 'ESP', 'Spain', 'España', 'Spanien', 'Espagne', 'Spagna', 'Spanje'],
  ['PT', 'PRT', 'Portugal'],
  ['IT', 'ITA', 'Italy', 'Italia', 'Italien', 'Italie', 'Italië'],
  ['NL', 'NLD', 'Netherlands', 'The Netherlands', 'Nederland', 'Niederlande', 'Pays-Bas', 'Países Bajos'],
  ['BE', 'BEL', 'Belgium', 'België', 'Belgique', 'Belgien', 'Bélgica'],
  ['LU', 'LUX', 'Luxembourg', 'Luxemburg'],
  ['IE', 'IRL', 'Ireland', 'Irland', 'Irlande', 'Irlanda'],
  ['SE', 'SWE', 'Sweden', 'Sverige', 'Schweden', 'Suède', 'Suecia'],
  ['NO', 'NOR', 'Norway', 'Norge', 'Norwegen', 'Norvège', 'Noruega'],
  ['DK', 'DNK', 'Denmark', 'Danmark', 'Dänemark', 'Danemark', 'Dinamarca'],
  ['FI', 'FIN', 'Finland', 'Suomi', 'Finnland', 'Finlande', 'Finlandia'],
  ['IS', 'ISL', 'Iceland', 'Ísland', 'Island'],
  ['PL', 'POL', 'Poland', 'Polska', 'Polen', 'Pologne', 'Polonia'],
  ['CZ', 'CZE', 'Czechia', 'Czech Republic', 'Česko', 'Tschechien'],
  ['SK', 'SVK', 'Slovakia', 'Slovensko', 'Slowakei'],
  ['HU', 'HUN', 'Hungary', 'Magyarország', 'Ungarn'],
  ['RO', 'ROU', 'Romania', 'România', 'Rumänien'],
  ['BG', 'BGR', 'Bulgaria', 'Bulgarien'],
  ['GR', 'GRC', 'Greece', 'Griechenland', 'Grèce', 'Grecia'],
  ['HR', 'HRV', 'Croatia', 'Hrvatska', 'Kroatien'],
  ['SI', 'SVN', 'Slovenia', 'Slovenija', 'Slowenien'],
  ['UA', 'UKR', 'Ukraine'],
  ['TR', 'TUR', 'Turkey', 'Türkiye', 'Türkei', 'Turquie'],
  ['IL', 'ISR', 'Israel'],
  ['AE', 'ARE', 'United Arab Emirates', 'UAE'],
  ['SA', 'SAU', 'Saudi Arabia'],
  ['ZA', 'ZAF', 'South Africa', 'Südafrika'],
  ['BR', 'BRA', 'Brazil', 'Brasil', 'Brasilien', 'Brésil'],
  ['MX', 'MEX', 'Mexico', 'México', 'Mexiko', 'Mexique'],
  ['AR', 'ARG', 'Argentina', 'Argentinien'],
  ['CL', 'CHL', 'Chile'],
  ['CO', 'COL', 'Colombia', 'Kolumbien'],
  ['PE', 'PER', 'Peru', 'Perú'],
  ['JP', 'JPN', 'Japan', '日本', 'Japon', 'Japón'],
  ['KR', 'KOR', 'South Korea', 'Republic of Korea', 'Korea', 'Südkorea'],
  ['CN', 'CHN', 'China', '中国', 'Chine'],
  ['TW', 'TWN', 'Taiwan', '台灣', '臺灣'],
  ['HK', 'HKG', 'Hong Kong'],
  ['SG', 'SGP', 'Singapore', 'Singapur', 'Singapour'],
  ['IN', 'IND', 'India', 'Indien', 'Inde'],
  ['TH', 'THA', 'Thailand'],
  ['VN', 'VNM', 'Vietnam', 'Viet Nam'],
  ['PH', 'PHL', 'Philippines', 'Philippinen'],
  ['MY', 'MYS', 'Malaysia'],
  ['ID', 'IDN', 'Indonesia', 'Indonesien'],
];

export const MONTHS: readonly (readonly string[])[] = [
  ['01', '1', 'January', 'Jan', 'Januar', 'Janvier', 'Enero', 'Gennaio', 'Janeiro', 'Januari'],
  ['02', '2', 'February', 'Feb', 'Februar', 'Février', 'Febrero', 'Febbraio', 'Fevereiro', 'Februari'],
  ['03', '3', 'March', 'Mar', 'März', 'Mars', 'Marzo', 'Março', 'Maart'],
  ['04', '4', 'April', 'Apr', 'Avril', 'Abril', 'Aprile'],
  ['05', '5', 'May', 'Mai', 'Mayo', 'Maggio', 'Maio', 'Mei'],
  ['06', '6', 'June', 'Jun', 'Juni', 'Juin', 'Junio', 'Giugno', 'Junho'],
  ['07', '7', 'July', 'Jul', 'Juli', 'Juillet', 'Julio', 'Luglio', 'Julho'],
  ['08', '8', 'August', 'Aug', 'Août', 'Agosto', 'Augustus'],
  ['09', '9', 'September', 'Sep', 'Sept', 'Septembre', 'Septiembre', 'Settembre', 'Setembro'],
  ['10', '10', 'October', 'Oct', 'Oktober', 'Octobre', 'Octubre', 'Ottobre', 'Outubro'],
  ['11', '11', 'November', 'Nov', 'Novembre', 'Noviembre', 'Novembro'],
  ['12', '12', 'December', 'Dec', 'Dezember', 'Décembre', 'Diciembre', 'Dicembre', 'Dezembro'],
];

function buildAliasIndex(groups: readonly (readonly string[])[]): Map<string, readonly string[]> {
  const map = new Map<string, readonly string[]>();
  for (const group of groups) {
    for (const item of group) {
      const key = fold(item).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (key && !map.has(key)) map.set(key, group);
    }
  }
  return map;
}

const HONORIFIC_INDEX = buildAliasIndex(HONORIFIC_GROUPS);
const REGION_INDEX = buildAliasIndex(US_CA_REGIONS);
const COUNTRY_INDEX = buildAliasIndex(COUNTRY_GROUPS);

function lookupAliases(index: Map<string, readonly string[]>, value: string): readonly string[] {
  const key = fold(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return index.get(key) ?? [];
}

// ── Classification helpers ────────────────────────────────────────────

function sectionKeyOf(field: ControlField, kind: 'identity' | 'card'): string {
  // Card fields often omit "billing" on everything except the postal code.
  const mods = field.auto.filter((t) => t === 'shipping' || (kind === 'identity' && t === 'billing') || t.startsWith('section-'));
  return mods.join(' ');
}

function autoDecision(field: ControlField): { kind: 'slot'; slot: IdentitySlot } | { kind: 'ignore' } | null {
  for (const tok of field.auto) {
    if (tok.startsWith('cc-') || tok.startsWith('transaction-') || AUTO_IGNORE.has(tok)) return { kind: 'ignore' };
  }
  const core = field.auto.filter((t) => !AUTO_MODIFIERS.test(t) && t !== 'on' && t !== 'off');
  for (let i = core.length - 1; i >= 0; i--) {
    const slot = AUTO_SLOT.get(core[i]!);
    if (slot) return { kind: 'slot', slot };
  }
  return null;
}

export function anyHas(texts: readonly Prepared[], list: WordList): boolean {
  return texts.some((t) => has(t, list));
}

export function isSearchField(field: ControlField, texts: readonly Prepared[]): boolean {
  if (field.type === 'search') return true;
  if (field.idName.squashed === 'q') return true;
  return texts.some((t) => has(without(t, SEARCH_EXCEPT), VOCAB.search));
}

function isExcludedField(field: ControlField, texts: readonly Prepared[]): boolean {
  if (field.type === 'password') return true;
  if (isSearchField(field, texts)) return true;
  if (anyHas(texts, VOCAB.card) || anyHas(texts, VOCAB.code)) return true;
  if (anyHas(texts, GOVERNMENT_ID_WORDS)) return true;
  if (anyHas(texts, VOCAB.password)) return true;
  if (anyHas(texts, EXCLUDE_ALWAYS)) return true;
  if (anyHas(texts, EXCLUDE_CARD_EXTRA) && !anyHas(texts, ADDRESS1_WORDS) && !anyHas(texts, COUNTRY_WORDS)) return true;
  return false;
}

function sniffSelectOptions(el: HTMLSelectElement): 'title' | 'country' | 'state' | null {
  const opts = Array.from(el.options).filter((o) => !o.disabled);
  if (opts.length < 2) return null;
  let honorificHits = 0;
  let countryHits = 0;
  let stateHits = 0;
  for (const opt of opts.slice(0, 80)) {
    const v = fold(opt.value).replace(/[^\p{L}\p{N}\s]+/gu, '').trim();
    const t = fold(opt.textContent ?? '').replace(/[^\p{L}\p{N}\s]+/gu, '').trim();
    if (HONORIFIC_OPTIONS.has(v) || HONORIFIC_OPTIONS.has(t)) honorificHits++;
    if (COUNTRY_OPTION_MARKERS.has(v) || COUNTRY_OPTION_MARKERS.has(t)) countryHits++;
    if (STATE_OPTION_MARKERS.has(v) || STATE_OPTION_MARKERS.has(t)) stateHits++;
  }
  if (honorificHits >= 2 && opts.length <= 20) return 'title';
  if (countryHits >= 4 && opts.length >= 10) return 'country';
  if (stateHits >= 5 && opts.length >= 10 && opts.length <= 80) return 'state';
  return null;
}

function classifyControl(field: ControlField): { slot: IdentitySlot; confirmEmail?: boolean; bareName?: boolean } | null {
  // Priority 1: HTML5 autocomplete token (canonical and unambiguous).
  const auto = autoDecision(field);
  if (auto?.kind === 'ignore') return null;
  if (auto?.kind === 'slot') {
    const texts = [field.dev, field.human, field.selectHint];
    if (auto.slot === 'email' && anyHas(texts, VOCAB.passwordConfirm)) return { slot: 'email', confirmEmail: true };
    return { slot: auto.slot };
  }

  const texts = [field.dev, field.human, field.selectHint];
  if (isExcludedField(field, texts)) return null;

  // Priority 2: Email (must precede address because of "Email address").
  if (field.type === 'email' || anyHas(texts, VOCAB.email)) {
    return { slot: 'email', confirmEmail: anyHas(texts, VOCAB.passwordConfirm) };
  }

  // Priority 3: Phone & dial country code (must precede country).
  if (anyHas(texts, PHONE_CC_WORDS)) return { slot: 'phoneCountryCode' };
  if (field.type === 'tel' || anyHas(texts, PHONE_WORDS)) return { slot: 'phone' };

  // Priority 4: Birth date & parts (must require birth context so expiry/generic dates never match).
  if (field.type === 'date' && anyHas(texts, BIRTH_CONTEXT)) return { slot: 'birthDate' };
  if (anyHas(texts, BIRTH_YEAR)) return { slot: 'birthYear' };
  if (anyHas(texts, BIRTH_MONTH)) return { slot: 'birthMonth' };
  if (anyHas(texts, BIRTH_DAY)) return { slot: 'birthDay' };
  if (anyHas(texts, BIRTH_CONTEXT)) {
    const hasYear = anyHas(texts, YEAR_TOKEN);
    const hasMonth = anyHas(texts, MONTH_TOKEN);
    const hasDay = anyHas(texts, DAY_TOKEN);
    const partCount = Number(hasYear) + Number(hasMonth) + Number(hasDay);
    // A full format placeholder like "DD.MM.YYYY" or "MM/DD/YYYY" contains all three parts.
    if (partCount === 1) {
      if (hasYear) return { slot: 'birthYear' };
      if (hasMonth) return { slot: 'birthMonth' };
      return { slot: 'birthDay' };
    }
    return { slot: 'birthDate' };
  }

  // Priority 5: Job title, company & username (must precede name because of "Job title" / "Company name" / "Username").
  if (anyHas(texts, JOB_TITLE_WORDS)) return { slot: 'jobTitle' };
  if (anyHas(texts, COMPANY_WORDS)) return { slot: 'company' };
  if (anyHas(texts, IDENTITY_USERNAME_WORDS)) return { slot: 'username' };

  // Priority 6: Person name parts and honorific title.
  if (anyHas(texts, SUFFIX_WORDS)) return { slot: 'suffix' };
  if (anyHas(texts, FIRST_NAME_WORDS)) return { slot: 'firstName' };
  if (anyHas(texts, MIDDLE_NAME_WORDS)) return { slot: 'middleName' };
  if (anyHas(texts, LAST_NAME_WORDS)) return { slot: 'lastName' };
  if (anyHas(texts, TITLE_EXPLICIT)) return { slot: 'title' };
  if (anyHas(texts, TITLE_GENERIC) && field.tag === 'select' && sniffSelectOptions(field.el as HTMLSelectElement) === 'title') {
    return { slot: 'title' };
  }
  if (anyHas(texts, FULL_NAME_EXPLICIT)) return { slot: 'fullName' };

  // Priority 7: Postal address (line 3 -> line 2 -> line 1 / textarea).
  if (anyHas(texts, ADDRESS3_WORDS)) return { slot: 'address3' };
  if (anyHas(texts, ADDRESS2_WORDS)) return { slot: 'address2' };
  if (anyHas(texts, POSTAL_WORDS)) return { slot: 'postalCode' };
  if (anyHas(texts, CITY_WORDS)) return { slot: 'city' };
  if (anyHas(texts, STATE_WORDS)) return { slot: 'state' };
  if (anyHas(texts, COUNTRY_WORDS)) return { slot: 'country' };
  if (anyHas(texts, ADDRESS1_WORDS)) return { slot: field.tag === 'textarea' ? 'streetAddress' : 'address1' };

  // Priority 8: Bare "Name" (only after all specific name/company/card checks).
  if (anyHas(texts, BARE_NAME)) return { slot: 'fullName', bareName: true };

  // Priority 9: Option-sniffing fallback for unlabeled `<select>` controls.
  if (field.tag === 'select') {
    const sniffed = sniffSelectOptions(field.el as HTMLSelectElement);
    if (sniffed) return { slot: sniffed };
  }

  return null;
}

// ── Group & section selection ─────────────────────────────────────────

interface CandidateBucket {
  group: IdentityGroup;
  matches: IdentityMatch[];
  distinctSlots: number;
  focused: boolean;
  firstIndex: number;
}

export function visibleSections(group: IdentityGroup, kind: 'identity' | 'card'): ControlField[][] {
  const visible = group.fields.filter((f) => f.visible && f.usable);
  if (!visible.length) return [];

  const byKey = new Map<string, ControlField[]>();
  for (const f of visible) {
    const key = sectionKeyOf(f, kind);
    const list = byKey.get(key) ?? [];
    list.push(f);
    byKey.set(key, list);
  }

  if (kind === 'identity' && [...byKey.keys()].filter(Boolean).length <= 1) return [visible];
  return [...byKey.values()];
}

function buildBuckets(group: IdentityGroup, active: Element | null): CandidateBucket[] {
  const buckets: CandidateBucket[] = [];
  for (const fields of visibleSections(group, 'identity')) {
    const raw: { field: ControlField; slot: IdentitySlot; confirmEmail?: boolean; bareName?: boolean }[] = [];
    for (const field of fields) {
      const classified = classifyControl(field);
      if (classified) raw.push({ field, ...classified });
    }
    // In European forms, bare "Nom" beside "Prénom" (or "Name" beside "Vorname")
    // means last name, while bare "Nombre"/"Nome" beside "Apellido"/"Cognome"
    // means first name. Promote a bare-name match when its counterpart is present.
    const hasFirst = raw.some((m) => m.slot === 'firstName');
    const hasLast = raw.some((m) => m.slot === 'lastName');
    for (const item of raw) {
      if (!item.bareName) continue;
      if (hasFirst && !hasLast) item.slot = 'lastName';
      else if (hasLast && !hasFirst) item.slot = 'firstName';
    }
    const seen = new Set<IdentitySlot>();
    const matches: IdentityMatch[] = [];
    for (const item of raw) {
      if (seen.has(item.slot) && !item.confirmEmail) continue;
      seen.add(item.slot);
      matches.push({ field: item.field, slot: item.slot });
    }
    if (!matches.length) continue;
    const focused = !!active && fields.some((f) => f.el === active);
    buckets.push({
      group,
      matches,
      distinctSlots: seen.size,
      focused,
      firstIndex: matches[0]!.field.index,
    });
  }
  return buckets;
}

/** Pick the single best form group (or section) on the page for identity autofill. */
export function analyzeIdentity(page: IdentityPage, active: Element | null): IdentityPlan {
  const buckets = page.groups.flatMap((g) => buildBuckets(g, active));
  if (!buckets.length) return { group: null, matches: [], focused: false };

  buckets.sort(
    (a, b) =>
      Number(b.focused) - Number(a.focused) ||
      b.distinctSlots - a.distinctSlots ||
      b.matches.length - a.matches.length ||
      Number(b.group.form !== null) - Number(a.group.form !== null) ||
      a.firstIndex - b.firstIndex,
  );
  const best = buckets[0]!;
  return { group: best.group, matches: best.matches, focused: best.focused };
}

const STRONG_IDENTITY_AUTO = new Set([
  'honorific-prefix', 'honorific-suffix', 'given-name', 'additional-name', 'family-name',
  'organization', 'organization-title', 'bday', 'bday-year', 'bday-month', 'bday-day',
  'tel', 'tel-country-code', 'tel-national', 'street-address', 'address-line1',
  'address-line2', 'address-line3', 'address-level2', 'address-level1', 'postal-code',
  'country', 'country-name',
]);

/** True when `el` is a live input inside a real identity/checkout/profile form
 *  (never a lone email, newsletter, or comment field). */
export function classifyIdentityField(doc: Document, el: Element | null): boolean {
  if (!el || el.tagName?.toLowerCase() !== 'input') return false;
  const input = el as HTMLInputElement;
  if (input.dataset?.pnIgnore === '1' || input.closest('[role~="search"]')) return false;
  const plan = analyzeIdentity(readIdentityControls(doc), input);
  const matched = plan.matches.find((m) => m.field.el === input);
  if (!matched) return false;
  if (matched.field.auto.some((tok) => STRONG_IDENTITY_AUTO.has(tok))) return true;
  return plan.matches.length >= 2 && plan.matches.some((m) => m.slot !== 'email' && m.slot !== 'username');
}

// ── Value & <select> alias resolution ─────────────────────────────────

function splitPhone(raw: string): { countryCode: string; national: string } {
  const trimmed = raw.trim();
  const m = /^(\+\d{1,3})[\s\-().]+(.+)$/.exec(trimmed);
  if (m) return { countryCode: m[1]!, national: m[2]!.trim() };
  return { countryCode: '', national: trimmed };
}

export interface ResolvedIdentityValue {
  value: string;
  aliases: readonly string[];
}

/** Resolve the exact string (and `<select>` aliases) to write into one matched slot. */
export function resolveIdentityValue(
  slot: IdentitySlot,
  field: ControlField,
  identity: IdentityFillValues,
  presentSlots: ReadonlySet<IdentitySlot>,
): ResolvedIdentityValue {
  const none: ResolvedIdentityValue = { value: '', aliases: [] };
  const trim = (s: string) => s.trim();

  switch (slot) {
    case 'title': {
      const v = trim(identity.title);
      return v ? { value: v, aliases: lookupAliases(HONORIFIC_INDEX, v) } : none;
    }
    case 'fullName': {
      const v = [identity.firstName, identity.middleName, identity.lastName].map(trim).filter(Boolean).join(' ');
      return v ? { value: v, aliases: [] } : none;
    }
    case 'firstName':
      return { value: trim(identity.firstName), aliases: [] };
    case 'middleName':
      return { value: trim(identity.middleName), aliases: [] };
    case 'lastName':
      return { value: trim(identity.lastName), aliases: [] };
    case 'username':
      return { value: trim(identity.username), aliases: [] };
    case 'suffix':
      return { value: trim(identity.suffix), aliases: [] };
    case 'company':
      return { value: trim(identity.company), aliases: [] };
    case 'jobTitle':
      return { value: trim(identity.jobTitle), aliases: [] };
    case 'email':
      return { value: trim(identity.email), aliases: [] };
    case 'phone': {
      const full = trim(identity.phone);
      if (!full) return none;
      if (presentSlots.has('phoneCountryCode')) {
        const { national } = splitPhone(full);
        return { value: national, aliases: [] };
      }
      return { value: full, aliases: [] };
    }
    case 'phoneCountryCode': {
      const { countryCode } = splitPhone(identity.phone);
      if (!countryCode) return none;
      const digits = countryCode.slice(1);
      return { value: countryCode, aliases: [digits, `00${digits}`] };
    }
    case 'phoneNational': {
      const { national } = splitPhone(identity.phone);
      return { value: national, aliases: [] };
    }
    case 'birthDate':
      return { value: trim(identity.birthDate), aliases: [] };
    case 'birthYear': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trim(identity.birthDate));
      return m ? { value: m[1]!, aliases: [] } : none;
    }
    case 'birthMonth': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trim(identity.birthDate));
      if (!m) return none;
      const idx = Number(m[2]) - 1;
      const aliases = MONTHS[idx] ?? [m[2]!, String(Number(m[2]))];
      return { value: m[2]!, aliases };
    }
    case 'birthDay': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trim(identity.birthDate));
      if (!m) return none;
      return { value: m[3]!, aliases: [String(Number(m[3]))] };
    }
    case 'streetAddress':
    case 'address1': {
      const hasSubLines = presentSlots.has('address2') || presentSlots.has('address3');
      if (hasSubLines) return { value: trim(identity.address1), aliases: [] };
      const lines = [identity.address1, identity.address2, identity.address3].map(trim).filter(Boolean);
      const joiner = field.tag === 'textarea' ? '\n' : ', ';
      return { value: lines.join(joiner), aliases: [] };
    }
    case 'address2':
      return { value: trim(identity.address2), aliases: [] };
    case 'address3':
      return { value: trim(identity.address3), aliases: [] };
    case 'city':
      return { value: trim(identity.city), aliases: [] };
    case 'state': {
      const v = trim(identity.state);
      return v ? { value: v, aliases: lookupAliases(REGION_INDEX, v) } : none;
    }
    case 'postalCode':
      return { value: trim(identity.postalCode), aliases: [] };
    case 'country': {
      const v = trim(identity.country);
      return v ? { value: v, aliases: lookupAliases(COUNTRY_INDEX, v) } : none;
    }
  }
}
