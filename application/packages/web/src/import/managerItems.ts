import { serializeLoginBody } from '../loginBody';
import { domainFromUrlString } from '../favicon';
import { serializeCardBody } from '../cardBody';
import { serializeCustomBody } from '../customBody';
import { serializeIdentityBody } from '../identityBody';
import { serializeSshKeyBody } from '../sshKeyBody';
import { normalizeWifiSecurity, serializeWifiBody } from '../wifiBody';
import { newLoginField, withCardExtras, withCustomExtras, withIdentityExtras, withLoginExtras, withSshExtras, withWifiExtras, type LoginField } from '../loginExtras';
import { normalizeTag } from '../notesRepo';
import { withVaultExpiry } from '../vaultExpiry';
import i18n from '../i18n';
import type { SitePasskey } from '@notes/shared';
import type { BwIdentity } from './bitwarden';
import type { ImportedNote, ImporterId, ParsedImport } from './types';

/**
 * The vault items of a password manager import, built the same for every
 * manager (log lines match Bitwarden's). A login keeps its password and 2FA
 * key byte for byte; a note's CRLF becomes LF; extra identity fields stay custom.
 */

export type ItemCommon = { title: string; tags?: string[]; notes?: string; created?: string | null; changed?: string | null; starred?: boolean; archived?: boolean; folderPath?: string[]; folderId?: string | null };
export type Field = { label: string; value: string; hidden: boolean; type?: 'text' | 'hidden' | 'date'; slot?: string };

const t = (key: string, count: number) => i18n.t(`importLog:${key}`, { count });

function toLoginField(f: Field): LoginField {
  const kind = f.type ?? (f.hidden ? 'hidden' : 'text');
  return newLoginField(kind, f.label, f.value, f.slot);
}

export class ManagerItems {
  readonly notes: ImportedNote[] = [];
  private readonly n = { logins: 0, cards: 0, secureNotes: 0, identities: 0, wifis: 0, customItems: 0, totp: 0, fields: 0, extraUrls: 0, starred: 0, archived: 0, noPassword: 0, dated: 0, named: 0, sshKeys: 0, passkeys: 0, lostPasskeys: 0 };
  readonly warnings: string[] = [];
  readonly transforms: string[] = [];

  /** `passkeys` are the ones that passed the file's checks (`passkeyImport.ts`);
   *  a login that signs in with one is not a login without a password. */
  login(it: ItemCommon & { url: string; extraUrls?: string[]; username: string; password: string; totp?: string; fields?: Field[]; passkeys?: SitePasskey[] }): ImportedNote {
    this.n.logins++;
    if (it.totp) this.n.totp++;
    const passkeys = it.passkeys ?? [];
    this.n.passkeys += passkeys.length;
    if (!it.password && passkeys.length === 0) this.n.noPassword++;
    const extraUrls = (it.extraUrls ?? []).filter((u) => u && u !== it.url);
    this.n.extraUrls += extraUrls.length;
    const fields = this.customFields(it.fields);
    let title = it.title.trim();
    if (!title) {
      title = domainFromUrlString(it.url) || passkeys[0]?.rpId || it.username || passkeys[0]?.userName || '';
      if (title) this.n.named++;
    }
    const trackers = withLoginExtras(undefined, { extraUrls, fields });
    return this.push({ ...it, title }, 'login', serializeLoginBody({ url: it.url, username: it.username, password: it.password, totp: it.totp ?? '', notes: lf(it.notes), ...(passkeys.length > 0 ? { passkeys } : {}) }), trackers);
  }

  /** `expMonth` may come as written ("3", " 03"); a missing date stays empty,
   *  never "00". */
  card(it: ItemCommon & { holder: string; number: string; expMonth: string; expYear: string; cvv: string; zip?: string; fields?: Field[] }): ImportedNote {
    this.n.cards++;
    const month = it.expMonth.trim();
    const trackers = withCardExtras(undefined, { fields: this.customFields(it.fields) });
    return this.push(it, 'card', serializeCardBody({ cardholderName: it.holder, cardNumber: it.number, expMonth: month && month.padStart(2, '0'), expYear: it.expYear, cvv: it.cvv, billingZip: it.zip ?? '', notes: lf(it.notes) }), trackers);
  }

  note(it: ItemCommon & { extra?: Field[] }): ImportedNote {
    this.n.secureNotes++;
    return this.push(it, 'note', withFields(lf(it.notes), it.extra));
  }

  identity(it: ItemCommon & { identity: BwIdentity; extra?: Field[] }): ImportedNote {
    this.n.identities++;
    const id = it.identity;
    const fields = this.customFields(it.extra);
    const trackers = withIdentityExtras(undefined, { fields });
    return this.push(
      it,
      'identity',
      serializeIdentityBody({
        title: id.title ?? '',
        firstName: id.firstName ?? '',
        middleName: id.middleName ?? '',
        lastName: id.lastName ?? '',
        suffix: id.suffix ?? '',
        username: id.username ?? '',
        company: id.company ?? '',
        jobTitle: id.jobTitle ?? '',
        birthDate: id.birthDate ?? '',
        ssn: id.ssn ?? '',
        passportNumber: id.passportNumber ?? '',
        licenseNumber: id.licenseNumber ?? '',
        email: id.email ?? '',
        phone: id.phone ?? '',
        address1: id.address1 ?? '',
        address2: id.address2 ?? '',
        address3: id.address3 ?? '',
        city: id.city ?? '',
        state: id.state ?? '',
        postalCode: id.postalCode ?? '',
        country: id.country ?? '',
        notes: lf(it.notes),
      }),
      trackers,
    );
  }

  /** `label` is what Bitwarden's import puts there too: the fingerprint.
   *  `fields` are stored as typed Vault fields; legacy `extra` keeps non-hidden lines in notes. */
  sshKey(it: ItemCommon & { privateKey: string; publicKey: string; label?: string; host?: string; passphrase?: string; extra?: Field[]; fields?: Field[] }): ImportedNote {
    this.n.sshKeys++;
    const extra = it.extra ?? [];
    const fields = [...(it.fields ?? []), ...extra.filter((f) => f.hidden && f.value)];
    const trackers = withSshExtras(undefined, { fields: this.customFields(fields) });
    return this.push(it, 'ssh-key', serializeSshKeyBody({ label: it.label ?? '', host: it.host ?? '', privateKey: it.privateKey, publicKey: it.publicKey, passphrase: it.passphrase ?? '', notes: withFields(lf(it.notes), extra.filter((f) => !f.hidden)) }), trackers);
  }

  wifi(it: ItemCommon & { ssid: string; password: string; security?: unknown; hidden?: boolean; fields?: Field[] }): ImportedNote {
    this.n.wifis++;
    const fields = this.customFields(it.fields);
    const title = it.title.trim() || it.ssid.trim();
    const trackers = withWifiExtras(undefined, { fields });
    return this.push(
      { ...it, title },
      'wifi',
      serializeWifiBody({
        ssid: it.ssid.trim(),
        password: it.password,
        security: normalizeWifiSecurity(it.security),
        hidden: it.hidden === true,
        notes: lf(it.notes),
      }),
      trackers,
    );
  }

  custom(it: ItemCommon & { preset?: string; website?: string; fields?: Field[]; expiry?: string }): ImportedNote {
    this.n.customItems++;
    const fields = (it.fields ?? []).map(toLoginField);
    let trackers = withCustomExtras(undefined, { fields });
    if (it.expiry) trackers = withVaultExpiry(trackers, { day: it.expiry });
    return this.push(
      it,
      'custom',
      serializeCustomBody({
        preset: it.preset ?? '',
        website: it.website ?? '',
        notes: lf(it.notes),
      }),
      trackers,
    );
  }

  /** The passkeys a parser read but could not bring in. The summary says so,
   *  so nobody deletes the old vault believing everything came over. */
  lostPasskeys(count: number): void {
    this.n.lostPasskeys += count;
  }

  /** Convert Vault custom fields (text, hidden, or date) and count them. */
  private customFields(list: Field[] | undefined) {
    const fields = (list ?? []).map(toLoginField);
    this.n.fields += fields.length;
    return fields;
  }

  /** The finished import, or the source's "nothing here" message. A file
   *  that held only passkeys which could not come in says that instead, so
   *  the check step never offers an import of nothing. */
  result(
    source: ImporterId,
    empty: string,
    codesOnly = false,
    extra?: Pick<ParsedImport, 'folders' | 'blobs' | 'previewFileCount' | 'formatLabel'>,
  ): ParsedImport {
    if (this.notes.length === 0) throw new Error(this.n.lostPasskeys > 0 ? t('shared.lostPasskeys', this.n.lostPasskeys) : empty);
    const n = this.n;
    const line = (count: number, key: string) => {
      if (count > 0) this.transforms.push(t(key, count));
    };
    line(n.logins, 'shared.importedLogins');
    line(n.cards, 'bitwarden.importedCards');
    line(n.secureNotes, 'bitwarden.importedSecureNotes');
    line(n.sshKeys, 'bitwarden.importedSshKeys');
    line(n.identities, 'bitwarden.importedIdentities');
    line(n.wifis, 'bitwarden.importedWifis');
    line(n.customItems, 'bitwarden.importedCustomItems');
    line(n.totp, 'shared.keptTotp');
    line(n.passkeys, 'bitwarden.keptPasskeys');
    line(n.fields, 'bitwarden.keptLoginFields');
    line(n.extraUrls, 'bitwarden.keptExtraUrls');
    const tagged = this.notes.filter((x) => x.tags.length > 0).length;
    line(tagged, 'shared.tags');
    line(n.starred, 'bitwarden.keptStarred');
    line(n.archived, 'shared.keptArchived');
    line(n.dated, 'passwordCsv.keptDates');
    line(n.named, 'passwordCsv.namedAfterSite');
    if (n.noPassword > 0 && !codesOnly) this.warnings.push(t('passwordCsv.noPassword', n.noPassword));
    if (n.lostPasskeys > 0) this.warnings.push(t('shared.lostPasskeys', n.lostPasskeys));
    return {
      notes: this.notes,
      warnings: this.warnings,
      transforms: this.transforms,
      source,
      ...(extra?.folders?.length ? { folders: extra.folders } : {}),
      ...(extra?.blobs?.size ? { blobs: extra.blobs } : {}),
      ...(extra?.previewFileCount ? { previewFileCount: extra.previewFileCount } : {}),
      ...(extra?.formatLabel ? { formatLabel: extra.formatLabel } : {}),
    };
  }

  private push(it: ItemCommon, type: 'login' | 'card' | 'identity' | 'note' | 'ssh-key' | 'wifi' | 'custom', body: string, trackers?: Record<string, unknown>): ImportedNote {
    const now = new Date().toISOString();
    if (it.created || it.changed) this.n.dated++;
    if (it.starred) this.n.starred++;
    if (it.archived) this.n.archived++;
    const note: ImportedNote = {
      title: it.title.trim(),
      body,
      ...(trackers && Object.keys(trackers).length > 0 ? { trackers } : {}),
      tags: it.tags ?? [],
      createdAt: it.created ?? it.changed ?? now,
      updatedAt: it.changed ?? it.created ?? now,
      ...(it.starred ? { starred: true } : {}),
      ...(it.archived ? { archived: true } : {}),
      ...(it.folderPath && it.folderPath.length > 0 ? { folderPath: it.folderPath } : {}),
      ...(it.folderId !== undefined ? { folderId: it.folderId } : {}),
      type,
    };
    this.notes.push(note);
    return note;
  }
}

/** Folder parts as tags, in order, without repeats. */
export function tagsOf(parts: string[]): string[] {
  const out: string[] = [];
  for (const p of parts) {
    const tag = normalizeTag(p.trim());
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** A JSON array in a CSV cell (NordPass, Proton), or [] when it is not one. */
export function jsonCell<T>(raw: string): T[] {
  if (!raw.trim().startsWith('[')) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function lf(text: string | undefined): string {
  return (text ?? '').replace(/\r\n?/g, '\n');
}

/** A note's extra fields as "Label: value" lines under its text. */
function withFields(text: string, extra: Field[] | undefined): string {
  const lines = (extra ?? []).filter((f) => f.value).map((f) => `${f.label}: ${f.value}`);
  return [text, lines.join('\n')].filter(Boolean).join('\n\n');
}
