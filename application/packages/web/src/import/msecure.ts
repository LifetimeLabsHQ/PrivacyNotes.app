import i18n from '../i18n';
import type { BwIdentity } from './bitwarden';
import { ManagerItems, tagsOf, type Field, type ItemCommon } from './managerItems';
import { readCsvTable } from './passwordCsv';
import type { Importer } from './types';
import { withBareLinks } from './bareLinks';

/**
 * mSecure "Export records to CSV file". Row: `title|id`, record type, tags, note (`\n`, `\\`), then
 * `label|type|value` cells with `|` doubled; the type is the field's place in mSecure's Add Field menu.
 * "Only export field data" drops every label (`mSecure CSV export file`), so it is refused.
 */

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:msecure.${key}`, options);

const HEADER = /^msecure\d+ csv export file$/;
const PLAIN_HEADER = 'msecure csv export file';
const T = { url: '2', username: '7', secret: '8', sensitiveNumber: '9', monthYear: '11', totp: '13' };

type MsField = { label: string; type: string; value: string };

const msecureImporterBase: Importer = {
  id: 'msecure',
  label: 'mSecure',
  description: 'In mSecure: Settings > Backups > Export records to CSV file, then drop the .csv file here.',
  accept: '.csv,text/csv',
  enabled: true,
  sourceTag: 'msecure',
  async parse(file, onProgress) {
    onProgress?.(i18n.t('importExport:status.readingFile'));
    const { header, rows } = await readCsvTable(file);
    if (header[0] === PLAIN_HEADER) throw new Error(msg('fieldDataOnly'));
    if (!HEADER.test(header[0] ?? '')) throw new Error(msg('notMSecure'));
    const items = new ManagerItems();
    for (const row of rows) {
      if (row.length < 2) continue;
      const kind = (row[1] ?? '').trim();
      const fields = row.slice(4).map(splitField).filter((f) => f.value !== '');
      const common: ItemCommon = {
        title: unpipe((row[0] ?? '').replace(/\|\d+$/, '')),
        notes: unescapeNote(row[3] ?? ''),
        tags: tagsOf([...(row[2] ?? '').split(',').filter((t) => t.trim().toLowerCase() !== 'unassigned'), ...(PLAIN_KINDS.has(kind) ? [] : [kind])]),
      };
      if (kind === 'Credit Card') addCard(items, common, fields);
      else if (kind === 'Identity') addIdentity(items, common, fields);
      else if (kind === 'Router Settings' || kind === 'Wi-Fi') addWifi(items, common, fields);
      else if (kind === 'Login' || kind === 'Web Logins' || fields.some((f) => f.type === T.username)) addLogin(items, common, fields);
      else items.note({ ...common, extra: fields.map(asField) });
    }
    return items.result('msecure', msg('notMSecure'));
  },
};

/** The importer with the bare-link pass after its parse (bareLinks.ts). */
export const msecureImporter: Importer = { ...msecureImporterBase, parse: withBareLinks(msecureImporterBase.parse) };

/** Record types whose kind is plain from the item itself, so they get no tag. */
const PLAIN_KINDS = new Set(['Login', 'Web Logins', 'Credit Card', 'Identity', 'Router Settings', 'Wi-Fi', 'Secure Note']);

function addLogin(items: ManagerItems, common: ItemCommon, fields: MsField[]): void {
  const user = fields.find((f) => f.type === T.username);
  const password = fields.find((f) => f.type === T.secret && /^password$/i.test(f.label)) ?? fields.find((f) => f.type === T.secret);
  const totp = fields.find((f) => f.type === T.totp);
  // The login's websites: the one labeled Website and the unlabeled ones
  // after it. A labeled web address ("Support site") stays a custom field.
  const urls = fields.filter((f) => f.type === T.url && (f.label === '' || /^(website|url)$/i.test(f.label)));
  const placed = new Set([user, password, totp, ...urls].filter((f): f is MsField => !!f));
  items.login({
    ...common,
    url: urls[0]?.value.trim() ?? '',
    extraUrls: urls.slice(1).map((f) => f.value.trim()),
    username: user?.value.trim() ?? '',
    password: password?.value ?? '',
    totp: totp?.value.trim() ?? '',
    fields: fields.filter((f) => !placed.has(f)).map(asField),
  });
}

function addCard(items: ManagerItems, common: ItemCommon, fields: MsField[]): void {
  const byLabel = (re: RegExp) => fields.find((f) => re.test(f.label));
  const holder = byLabel(/^(name on card|cardholder( name)?)$/i);
  const number = byLabel(/^(card )?number$/i);
  const cvv = byLabel(/^(security code|verification number|cvv|cvc)$/i);
  const expiry = fields.find((f) => f.type === T.monthYear) ?? byLabel(/^expir/i);
  const [month = '', year = ''] = (expiry?.value ?? '').split('/');
  const placed = new Set([holder, number, cvv, expiry].filter((f): f is MsField => !!f));
  const lines = fields.filter((f) => !placed.has(f)).map((f) => `${f.label}: ${f.value}`);
  items.card({
    ...common,
    holder: holder?.value ?? '',
    number: (number?.value ?? '').replace(/\s+/g, ''),
    cvv: cvv?.value ?? '',
    expMonth: month,
    expYear: year.trim().length === 2 ? `20${year.trim()}` : year.trim(),
    notes: [common.notes ?? '', lines.join('\n')].filter(Boolean).join('\n\n'),
  });
}

function addIdentity(items: ManagerItems, common: ItemCommon, fields: MsField[]): void {
  const placed = new Set<MsField>();
  const take = (pred: (f: MsField) => boolean): string => {
    const match = fields.find((f) => !placed.has(f) && pred(f));
    if (!match) return '';
    placed.add(match);
    return match.value;
  };
  const byLabel = (re: RegExp) => take((f) => re.test(f.label));
  const identity: BwIdentity = {
    title: byLabel(/^(title|prefix|honorific)$/i),
    firstName: byLabel(/^first name$/i),
    middleName: byLabel(/^(middle name|initial)$/i),
    lastName: byLabel(/^last name$/i),
    username: take((f) => f.type === T.username) || byLabel(/^user ?name$/i),
    company: byLabel(/^(company|organization)$/i),
    birthDate: byLabel(/^(birth ?date|date of birth|birthday)$/i),
    ssn: byLabel(/^(ssn|social security( number)?)$/i),
    passportNumber: byLabel(/^passport( number)?$/i),
    licenseNumber: byLabel(/^(driver'?s? )?licen[cs]e( number)?$/i),
    email: take((f) => f.type === '5') || byLabel(/^e-?mail$/i),
    phone: take((f) => f.type === '4') || byLabel(/phone$/i),
    address1: byLabel(/^(street )?address( ?1)?$/i),
    address2: byLabel(/^address ?2$/i),
    city: byLabel(/^city$/i),
    state: byLabel(/^(state|province|region)$/i),
    postalCode: byLabel(/^(zip|postal code|zip ?code)$/i),
    country: byLabel(/^country$/i),
  };
  items.identity({ ...common, identity, extra: fields.filter((f) => !placed.has(f)).map(asField) });
}

function addWifi(items: ManagerItems, common: ItemCommon, fields: MsField[]): void {
  const byLabel = (re: RegExp) => fields.find((f) => re.test(f.label));
  const ssid = byLabel(/^(network name|net ?name|ssid|wireless name)$/i);
  const password = byLabel(/^(network password|wi-?fi password|wireless password)$/i);
  const security = byLabel(/^(security( type)?|encryption|authentication)$/i);
  const placed = new Set([ssid, password, security].filter((f): f is MsField => !!f));
  items.wifi({
    ...common,
    ssid: ssid?.value ?? '',
    password: password?.value ?? '',
    security: security?.value ?? '',
    fields: fields.filter((f) => !placed.has(f)).map(asField),
  });
}

function asField(f: MsField): Field {
  return { label: f.label, value: f.value, hidden: f.type === T.secret || f.type === T.sensitiveNumber };
}

/** `label|type|value`, where a `|` inside the label or the value is `||`. */
function splitField(cell: string): MsField {
  const parts: string[] = [];
  let part = '';
  for (let i = 0; i < cell.length; i++) {
    if (cell[i] !== '|') part += cell[i];
    else if (cell[i + 1] === '|') {
      part += '|';
      i++;
    } else {
      parts.push(part);
      part = '';
    }
  }
  const [label, type, value] = [...parts, part];
  if (parts.length !== 2 || label === undefined || type === undefined || value === undefined || !/^\d+$/.test(type)) return { label: '', type: '0', value: cell };
  return { label: label.trim(), type, value };
}

function unpipe(text: string): string {
  return text.replace(/\|\|/g, '|');
}

/** `\n` is a line break and `\\` one backslash. */
function unescapeNote(text: string): string {
  return text.replace(/\\(\\|n)/g, (_, c: string) => (c === 'n' ? '\n' : '\\'));
}
