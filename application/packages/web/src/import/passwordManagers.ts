import i18n from '../i18n';
import { ManagerItems, jsonCell, tagsOf, type Field } from './managerItems';
import { readCsvTable } from './passwordCsv';
import type { Importer } from './types';
import { withBareLinks } from './bareLinks';

/**
 * Importers for the password managers, written against exports made in each
 * app:
 *
 *   LastPass    lastpass_vault_export.csv
 *               url,username,password,totp,extra,name,grouping,fav
 *               A secure note is url "http://sn" with its text in `extra`;
 *               a typed note starts "NoteType:<type>" and holds Key:Value
 *               lines. Folders nest with "\". `totp` is a bare base32 key.
 *               No dates. LF line ends.
 *   NordPass    nordpass_<date>.csv: name,url,additional_urls,username,
 *               password,note,cardholdername,cardnumber,cvc,pin,expirydate,
 *               zipcode,folder,shared_folder,full_name,phone_number,email,
 *               address1,address2,city,country,state,type,custom_fields
 *               `type` is password, credit_card, note, identity or folder
 *               (a folder row is only a name). `folder` is the LAST folder
 *               name, not the path. `additional_urls` and `custom_fields` are
 *               JSON arrays in the cell. Expiry "MM/YY". No dates. CRLF. The
 *               free plan keeps no 2FA key, so the file has none.
 *   Proton Pass .zip: "Proton Pass/data.json", vaults with items; or .csv:
 *               type,name,url,autofillUrls,email,username,password,note,totp,
 *               createTime,modifyTime,vault (a card or identity is JSON in
 *               `note`; no custom fields). A login has an email AND a
 *               username; times are epoch seconds; `state` 2 is the trash.
 *               A hide-my-email alias is `type: "alias"` with its address in
 *               the item's own `aliasEmail` and an empty `content`; the
 *               mailbox it forwards to is not in the file. A login's
 *               passkeys are in its `content.passkeys`, each with the stored
 *               credential in its own `content` (`protonPasskey.ts`); the
 *               CSV has none. An SSH key is
 *               `type: "sshKey"` with `privateKey` and `publicKey` in its
 *               `content` (Proton's published format, not seen in a real
 *               export yet).
 *               A .pgp export is encrypted and refused with a way out.
 *
 */

const msg = (ns: string, key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:${ns}.${key}`, options);
const reading = () => i18n.t('importExport:status.readingFile');

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const lastpassImporterBase: Importer = {
  id: 'lastpass',
  label: 'LastPass',
  description: 'In LastPass: Advanced options > Export > Export data for use anywhere, then drop the .csv here.',
  accept: '.csv,text/csv',
  enabled: true,
  sourceTag: 'lastpass',
  async parse(file, onProgress) {
    onProgress?.(reading());
    const { header, rows, col } = await readCsvTable(file);
    if (!['url', 'extra', 'grouping'].every((h) => header.includes(h))) throw new Error(msg('lastpass', 'notLastPass'));
    const cell = (r: string[], name: string) => r[col(name)] ?? '';
    const items = new ManagerItems();
    for (const r of rows) {
      const common = {
        title: cell(r, 'name'),
        tags: tagsOf(cell(r, 'grouping').split('\\')),
        starred: cell(r, 'fav').trim() === '1',
      };
      const extra = cell(r, 'extra');
      if (cell(r, 'url').trim() !== 'http://sn') {
        items.login({ ...common, url: cell(r, 'url').trim(), username: cell(r, 'username').trim(), password: cell(r, 'password'), totp: cell(r, 'totp'), notes: extra });
        continue;
      }
      const typed = lastpassNoteFields(extra);
      if (typed?.type === 'Credit Card') {
        const exp = typed.fields.get('Expiration Date') ?? '';
        const [month = '', year = ''] = exp.split(',');
        const m = MONTHS.indexOf(month.trim().toLowerCase());
        items.card({
          ...common,
          holder: typed.fields.get('Name on Card') ?? '',
          number: typed.fields.get('Number') ?? '',
          cvv: typed.fields.get('Security Code') ?? '',
          expMonth: m >= 0 ? String(m + 1).padStart(2, '0') : '',
          expYear: year.trim(),
          notes: typed.fields.get('Notes') ?? '',
          fields: typed.repeated,
        });
      } else if (typed?.type === 'Wi-Fi Password') {
        const skip = new Set(['SSID', 'Password', 'Authentication', 'Encryption', 'Notes']);
        const fields = typed.repeated;
        for (const [k, v] of typed.fields) {
          if (skip.has(k) || !v.trim()) continue;
          fields.push({ label: k, value: v.trim(), hidden: /password|secret|key/i.test(k) });
        }
        items.wifi({
          ...common,
          ssid: typed.fields.get('SSID') ?? '',
          password: typed.fields.get('Password') ?? '',
          security: typed.fields.get('Authentication') || typed.fields.get('Encryption') || '',
          notes: typed.fields.get('Notes') ?? '',
          fields,
        });
      } else {
        items.note({ ...common, notes: extra });
      }
    }
    return items.result('lastpass', msg('lastpass', 'notLastPass'));
  },
};

/** The importer with the bare-link pass after its parse (bareLinks.ts). */
export const lastpassImporter: Importer = { ...lastpassImporterBase, parse: withBareLinks(lastpassImporterBase.parse) };

/** A LastPass typed note ("NoteType:Credit Card" then Key:Value lines). */
function lastpassNoteFields(extra: string): { type: string; fields: Map<string, string>; repeated: Field[] } | null {
  const lines = extra.replace(/\r\n?/g, '\n').split('\n');
  if (!lines[0]?.startsWith('NoteType:')) return null;
  const fields = new Map<string, string>();
  const repeated: Field[] = [];
  for (let i = 1; i < lines.length;) {
    const start = i++;
    const line = lines[start]!;
    const at = line.indexOf(':');
    if (at <= 0) continue;
    const key = line.slice(0, at);
    // Notes is the final field. Its prose may itself contain field labels.
    if (key === 'Notes') i = lines.length;
    else while (i < lines.length && lines[i]!.indexOf(':') <= 0) i++;
    const value = lines.slice(start, i).join('\n').slice(at + 1);
    if (fields.has(key)) repeated.push({ label: key, value, hidden: true });
    else fields.set(key, value);
  }
  return { type: lines[0].slice('NoteType:'.length).trim(), fields, repeated };
}

const nordpassImporterBase: Importer = {
  id: 'nordpass',
  label: 'NordPass',
  description: 'In NordPass: Settings > Export Items, then drop the .csv here.',
  accept: '.csv,text/csv',
  enabled: true,
  sourceTag: 'nordpass',
  async parse(file, onProgress) {
    onProgress?.(reading());
    const { header, rows, col } = await readCsvTable(file);
    if (!['name', 'type', 'cardholdername'].every((h) => header.includes(h))) throw new Error(msg('nordpass', 'notNordPass'));
    const cell = (r: string[], name: string) => r[col(name)] ?? '';
    const items = new ManagerItems();
    for (const r of rows) {
      const type = cell(r, 'type').trim();
      if (type === 'folder') continue;
      const fields = jsonCell<{ type?: string; label?: string; value?: string }>(cell(r, 'custom_fields')).map(
        (f): Field => ({ label: String(f.label ?? ''), value: String(f.value ?? ''), hidden: f.type === 'hidden' }),
      );
      const common = { title: cell(r, 'name'), tags: tagsOf([cell(r, 'folder')]), notes: cell(r, 'note') };
      if (type === 'password') {
        items.login({
          ...common,
          url: cell(r, 'url').trim(),
          extraUrls: jsonCell<unknown>(cell(r, 'additional_urls')).filter((u): u is string => typeof u === 'string').map((u) => u.trim()),
          username: cell(r, 'username').trim() || cell(r, 'email').trim(),
          password: cell(r, 'password'),
          fields,
        });
      } else if (type === 'credit_card') {
        const [month = '', year = ''] = cell(r, 'expirydate').split('/');
        const pin = cell(r, 'pin');
        items.card({
          ...common,
          holder: cell(r, 'cardholdername'),
          number: cell(r, 'cardnumber'),
          cvv: cell(r, 'cvc'),
          expMonth: month,
          expYear: year.trim().length === 2 ? `20${year.trim()}` : year.trim(),
          zip: cell(r, 'zipcode'),
          fields: [...(pin ? [{ label: 'PIN', value: pin, hidden: true }] : []), ...fields],
        });
      } else if (type === 'identity') {
        items.identity({
          ...common,
          identity: { firstName: cell(r, 'full_name'), email: cell(r, 'email'), phone: cell(r, 'phone_number'), address1: cell(r, 'address1'), address2: cell(r, 'address2'), city: cell(r, 'city'), state: cell(r, 'state'), postalCode: cell(r, 'zipcode'), country: cell(r, 'country') },
          extra: fields,
        });
      } else {
        items.note({ ...common, extra: fields });
      }
    }
    return items.result('nordpass', msg('nordpass', 'notNordPass'));
  },
};

/** The importer with the bare-link pass after its parse (bareLinks.ts). */
export const nordpassImporter: Importer = { ...nordpassImporterBase, parse: withBareLinks(nordpassImporterBase.parse) };

const protonPassImporterBase: Importer = {
  id: 'proton-pass',
  label: 'Proton Pass',
  description: 'In Proton Pass: Settings > Export, choose ZIP (with Include file attachments if offered), then drop the .zip here. A CSV export works too, without custom fields or files.',
  accept: '.zip,.csv,text/csv,.pgp',
  enabled: true,
  sourceTag: 'proton-pass',
  async parse(file, onProgress) {
    const { parseProtonPass } = await import('./protonPass');
    return parseProtonPass(file, onProgress);
  },
};

/** The importer with the bare-link pass after its parse (bareLinks.ts). */
export const protonPassImporter: Importer = { ...protonPassImporterBase, parse: withBareLinks(protonPassImporterBase.parse) };
