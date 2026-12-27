/**
 * Vault item -> labelled field rows. A vault note keeps its fields as JSON in
 * the note body, so the HTML/PDF export and the Burn-After-Reading page build
 * their presentation from these rows instead of printing raw JSON. Labels are
 * the ones the vault forms use.
 */
import i18n, { activeLocale } from './i18n';
import type { LocalNote } from './db';
import { parseLoginBody } from './loginBody';
import { parseCardBody, detectCardNetwork } from './cardBody';
import { parseSshKeyBody } from './sshKeyBody';
import { identityAddressText, identityFullName, parseIdentityBody } from './identityBody';
import { parseWifiBody } from './wifiBody';
import { formatAddressLines, formatContactDate, parseContactBody } from './contactBody';
import { dateLocale } from './intlFormat';
import { SIGN_IN_NAMES, cardExtrasOf, customExtrasOf, identityExtrasOf, isPublicField, loginExtrasOf, personaExtrasOf, sshExtrasOf, wifiExtrasOf } from './loginExtras';
import { parsePersonaBody, personaAddressText, personaFullName } from './personaBody';
import { parseCustomBody } from './customBody';
import { customPresetById } from './customPresets';
import { storedVaultExpiryDay } from './vaultExpiry';
import { noteFileLinks } from './vaultBody';

export interface VaultField {
  label: string;
  value: string;
  /** Keys and other opaque strings read better in a monospace face. */
  mono?: boolean;
  /** A value the history preview masks until revealed. Exports ignore it:
   *  an export the user asked for carries every value. */
  secret?: boolean;
}

export interface VaultContent {
  fields: VaultField[];
  /** The item's freeform notes - body text under the table, not a row. */
  notes: string;
  notesLabel: string;
  /** Names of the files attached to a login, card or SSH key. An
   *  export lists them; the files themselves travel only in the backup. */
  files?: string[];
}

/**
 * Break a vault note into display rows, or null when the note is not a
 * vault item (a plain note, journal entry or task list renders as markdown).
 */
export function vaultContent(note: Pick<LocalNote, 'type' | 'body' | 'trackers'>): VaultContent | null {
  if (note.type === 'login') {
    const l = parseLoginBody(note.body);
    const extras = loginExtrasOf(note.trackers);
    // Credentials first, the addresses after, custom fields last: the same
    // order the form and the view use, so a printed login reads like the one
    // on screen.
    const fields: VaultField[] = [];
    for (const u of [l.username, ...(extras.extraUsernames ?? [])]) {
      if (u) fields.push({ label: i18n.t('auth:loginForm.usernameLabel'), value: u });
    }
    if (extras.signIn) fields.push({ label: i18n.t('auth:loginForm.signInLabel'), value: SIGN_IN_NAMES[extras.signIn] });
    if (l.password) fields.push({ label: i18n.t('auth:loginForm.passwordLabel'), value: l.password, secret: true });
    if (l.totp) fields.push({ label: i18n.t('auth:loginForm.totpLabel'), value: l.totp, mono: true, secret: true });
    for (const url of [l.url, ...extras.extraUrls]) {
      if (url) fields.push({ label: i18n.t('auth:loginForm.websiteLabel'), value: url });
    }
    for (const f of extras.fields) {
      if (f.value) fields.push({ label: f.label || i18n.t('shell:vaultItem.customField'), value: f.value, secret: !isPublicField(f) });
    }
    // A site passkey is named, never carried: its site and account only, so
    // a print, an HTML or Markdown file and a burn share hold no key.
    for (const p of l.passkeys) {
      fields.push({ label: i18n.t('notes:vaultPasskey.forSite', { rpId: p.rpId }), value: p.userName || p.displayName || p.rpId });
    }
    return { fields, notes: l.notes, notesLabel: i18n.t('common:cardForm.notes'), files: fileNamesOf(note) };
  }

  if (note.type === 'card') {
    const c = parseCardBody(note.body);
    const digits = c.cardNumber.replace(/\D/g, '');
    const grouped = digits.replace(/(.{4})/g, '$1 ').trim();
    const network = detectCardNetwork(c.cardNumber);
    const fields: VaultField[] = [];
    if (c.cardholderName) fields.push({ label: i18n.t('common:cardForm.cardholderName'), value: c.cardholderName });
    if (grouped) fields.push({ label: i18n.t('common:cardForm.cardNumber'), value: grouped, secret: true });
    if (network) fields.push({ label: i18n.t('common:cardForm.network'), value: network });
    if (c.expMonth || c.expYear) fields.push({ label: i18n.t('common:cardForm.expiry'), value: `${c.expMonth}/${c.expYear}` });
    if (c.cvv) fields.push({ label: i18n.t('common:cardForm.cvv'), value: c.cvv, secret: true });
    if (c.billingZip) fields.push({ label: i18n.t('common:cardForm.billingZip'), value: c.billingZip });
    for (const f of cardExtrasOf(note.trackers).fields) {
      if (f.value) fields.push({ label: f.label || i18n.t('shell:vaultItem.customField'), value: f.value, secret: !isPublicField(f) });
    }
    return { fields, notes: c.notes, notesLabel: i18n.t('common:cardForm.notes'), files: fileNamesOf(note) };
  }

  if (note.type === 'ssh-key') {
    const s = parseSshKeyBody(note.body);
    const fields: VaultField[] = [];
    if (s.label) fields.push({ label: i18n.t('common:sshKeyForm.label'), value: s.label, mono: true });
    if (s.host) fields.push({ label: i18n.t('common:sshKeyForm.host'), value: s.host, mono: true });
    if (s.publicKey) fields.push({ label: i18n.t('common:sshKeyForm.publicKey'), value: s.publicKey, mono: true });
    if (s.privateKey) fields.push({ label: i18n.t('common:sshKeyForm.privateKey'), value: s.privateKey, mono: true, secret: true });
    if (s.passphrase) fields.push({ label: i18n.t('common:sshKeyForm.passphrase'), value: s.passphrase, mono: true, secret: true });
    for (const f of sshExtrasOf(note.trackers).fields) {
      if (f.value) fields.push({ label: f.label || i18n.t('shell:vaultItem.customField'), value: f.value, secret: !isPublicField(f) });
    }
    return { fields, notes: s.notes, notesLabel: i18n.t('common:cardForm.notes'), files: fileNamesOf(note) };
  }

  if (note.type === 'identity') {
    const id = parseIdentityBody(note.body);
    const fields: VaultField[] = [];
    const fullName = identityFullName(id);
    if (fullName) fields.push({ label: i18n.t('shell:vaultItem.fieldName'), value: fullName });
    if (id.birthDate) fields.push({ label: i18n.t('common:identityForm.birthDate'), value: id.birthDate });
    if (id.username) fields.push({ label: i18n.t('auth:loginForm.modeUsername'), value: id.username });
    if (id.company) fields.push({ label: i18n.t('shell:contacts.company'), value: id.company });
    if (id.jobTitle) fields.push({ label: i18n.t('shell:contacts.jobTitle'), value: id.jobTitle });
    if (id.ssn) fields.push({ label: i18n.t('common:identityForm.ssn'), value: id.ssn, mono: true, secret: true });
    if (id.passportNumber) fields.push({ label: i18n.t('common:identityForm.passportNumber'), value: id.passportNumber, mono: true, secret: true });
    if (id.licenseNumber) fields.push({ label: i18n.t('common:identityForm.licenseNumber'), value: id.licenseNumber, mono: true });
    if (id.email) fields.push({ label: i18n.t('shell:contacts.groupEmail'), value: id.email });
    if (id.phone) fields.push({ label: i18n.t('shell:contacts.groupPhone'), value: id.phone });
    const addr = identityAddressText(id);
    if (addr) fields.push({ label: i18n.t('shell:contacts.groupAddress'), value: addr });
    for (const f of identityExtrasOf(note.trackers).fields) {
      if (f.value) fields.push({ label: f.label || i18n.t('shell:vaultItem.customField'), value: f.value, secret: !isPublicField(f) });
    }
    return { fields, notes: id.notes, notesLabel: i18n.t('common:cardForm.notes'), files: fileNamesOf(note) };
  }

  if (note.type === 'wifi') {
    const w = parseWifiBody(note.body);
    const fields: VaultField[] = [];
    if (w.ssid) fields.push({ label: i18n.t('common:wifiForm.ssid'), value: w.ssid });
    if (w.password) fields.push({ label: i18n.t('auth:loginForm.passwordLabel'), value: w.password, mono: true, secret: true });
    fields.push({
      label: i18n.t('common:wifiForm.security'),
      value: w.security === 'none' ? i18n.t('common:wifiForm.securityNone') : w.security,
    });
    if (w.hidden) fields.push({ label: i18n.t('common:wifiForm.hidden'), value: i18n.t('trackers:custom.yes') });
    for (const f of wifiExtrasOf(note.trackers).fields) {
      if (f.value) fields.push({ label: f.label || i18n.t('shell:vaultItem.customField'), value: f.value, secret: !isPublicField(f) });
    }
    return { fields, notes: w.notes, notesLabel: i18n.t('common:cardForm.notes'), files: fileNamesOf(note) };
  }

  if (note.type === 'persona') {
    const p = parsePersonaBody(note.body);
    const fields: VaultField[] = [];
    const add = (label: string, value: string, extra: Partial<VaultField> = {}) => { if (value) fields.push({ label, value, ...extra }); };
    add(i18n.t('shell:vaultItem.fieldName'), personaFullName(p));
    add(i18n.t('common:personaForm.displayName'), p.displayName);
    add(i18n.t('common:identityForm.birthDate'), p.birthDate);
    add(i18n.t('common:personaForm.gender'), p.gender);
    add(i18n.t('auth:loginForm.modeUsername'), p.username);
    add(i18n.t('shell:contacts.groupEmail'), p.email);
    add(i18n.t('security:modal.tabPin'), p.pin, { mono: true, secret: true });
    add(i18n.t('shell:contacts.groupPhone'), p.phone);
    add(i18n.t('shell:contacts.groupAddress'), personaAddressText(p, activeLocale()));
    add(i18n.t('shell:contacts.jobTitle'), p.occupation);
    add(i18n.t('shell:contacts.company'), p.company);
    add(i18n.t('notes:settings.languageLabel'), p.language);
    add(i18n.t('common:personaForm.favoriteColor'), p.favoriteColor);
    add(i18n.t('common:personaForm.hobby'), p.hobby);
    add(i18n.t('common:personaForm.bio'), p.bio);
    for (const f of personaExtrasOf(note.trackers).fields) {
      if (f.value) fields.push({ label: f.label || i18n.t('shell:vaultItem.customField'), value: f.value, secret: !isPublicField(f) });
    }
    return { fields, notes: p.notes, notesLabel: i18n.t('common:cardForm.notes'), files: fileNamesOf(note) };
  }

  if (note.type === 'custom') {
    const c = parseCustomBody(note.body);
    const preset = customPresetById(c.preset);
    const fields: VaultField[] = [];
    if (preset) {
      fields.push({ label: i18n.t('common:customForm.presetLabel'), value: i18n.t(preset.nameKey) });
    }
    for (const f of customExtrasOf(note.trackers).fields) {
      if (!f.value) continue;
      const secret = !isPublicField(f);
      fields.push({ label: f.label || i18n.t('shell:vaultItem.customField'), value: f.value, secret, ...(secret ? { mono: true } : {}) });
    }
    if (c.website) {
      fields.push({
        label: i18n.t(preset?.websiteLabelKey ?? 'shell:contacts.groupWebsite'),
        value: c.website,
      });
    }
    const expiry = storedVaultExpiryDay(note.trackers);
    if (expiry) {
      fields.push({
        label: i18n.t(preset?.expiryLabelKey ?? 'shell:vaultItem.fieldExpires'),
        value: expiry,
      });
    }
    return { fields, notes: c.notes, notesLabel: i18n.t('common:cardForm.notes'), files: fileNamesOf(note) };
  }

  if (note.type === 'contact') {
    const c = parseContactBody(note.body);
    const label = (group: string, raw: string) =>
      raw ? `${group} (${i18n.t(`shell:contacts.labels.${raw}`, { defaultValue: raw })})` : group;
    const fields: VaultField[] = [];
    for (const p of c.phones) fields.push({ label: label(i18n.t('shell:contacts.groupPhone'), p.label), value: p.value });
    for (const e of c.emails) fields.push({ label: label(i18n.t('shell:contacts.groupEmail'), e.label), value: e.value });
    if (c.org) fields.push({ label: i18n.t('shell:contacts.company'), value: c.org });
    if (c.department) fields.push({ label: i18n.t('shell:contacts.department'), value: c.department });
    if (c.jobTitle) fields.push({ label: i18n.t('shell:contacts.jobTitle'), value: c.jobTitle });
    for (const a of c.addresses) fields.push({ label: label(i18n.t('shell:contacts.groupAddress'), a.label), value: formatAddressLines(a).join('\n') });
    for (const u of c.urls) fields.push({ label: label(i18n.t('shell:contacts.groupWebsite'), u.label), value: u.value });
    for (const p of c.profiles) fields.push({ label: label(i18n.t('shell:contacts.labels.profile'), p.label), value: p.value });
    for (const d of c.dates) fields.push({ label: label(i18n.t('shell:contacts.groupDates'), d.label), value: formatContactDate(d.value, dateLocale()) });
    for (const r of c.related) fields.push({ label: label(i18n.t('shell:contacts.groupRelated'), r.label), value: r.value });
    if (c.nickname) fields.push({ label: i18n.t('shell:contacts.nickname'), value: c.nickname });
    for (const sec of c.sections) {
      for (const f of sec.fields) {
        const name = f.label || i18n.t('shell:vaultItem.customField');
        const value = f.type === 'yesno' ? i18n.t(f.value === 'yes' ? 'trackers:custom.yes' : 'trackers:custom.no') : f.value;
        fields.push({ label: sec.title ? `${sec.title} (${name})` : name, value, secret: !isPublicField(f) });
      }
    }
    return { fields, notes: c.notes, notesLabel: i18n.t('shell:contacts.itemNote') };
  }

  return null;
}

/** The names of a vault item's files, in the order the Files section shows them. */
function fileNamesOf(note: Pick<LocalNote, 'type' | 'body'>): string[] {
  return noteFileLinks(note).map((f) => f.name);
}

/** Text that must read literally inside a markdown line: a custom field's
 *  name, a file name. */
function literalMarkdown(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>#|~]/g, '\\$&');
}

/**
 * One field as a markdown block: `**Label:** \`value\``, or a label over a
 * fenced block when the value spans lines (a private key). The fence is longer
 * than the longest backtick run in the value, because a password is arbitrary
 * bytes and an unfenced one renders its asterisks as emphasis.
 */
function fieldBlock(rawLabel: string, value: string): string {
  // A custom field's name is user input: keep it one line and literal.
  const label = literalMarkdown(rawLabel);
  const ticks = (value.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length), 0);
  if (value.includes('\n')) {
    const fence = '`'.repeat(Math.max(3, ticks + 1));
    return `**${label}:**\n\n${fence}\n${value}\n${fence}`;
  }
  const fence = '`'.repeat(ticks + 1);
  // CommonMark strips one leading and trailing space from a code span, which
  // is what keeps a value that starts or ends with a backtick readable.
  const pad = value.startsWith('`') || value.endsWith('`') ? ' ' : '';
  return `**${label}:** ${fence}${pad}${value}${pad}${fence}`;
}

/**
 * Render a vault item as markdown for the SINGLE-NOTE .md export, never the
 * full backup zip: that writes the stored JSON body, which `import/privacynotes.ts`
 * reads back to rebuild the item. No importer reads a single .md, so a JSON
 * blob there would only hide the fields from the person who asked.
 */
export function vaultToMarkdown(vault: VaultContent): string {
  const blocks = vault.fields.map((f) => fieldBlock(f.label, f.value));
  if (vault.notes) blocks.push(`**${vault.notesLabel}:**\n\n${vault.notes}`);
  // The files are named, not carried: a single .md has nowhere to put them.
  if (vault.files?.length) {
    blocks.push(`**${i18n.t('shell:tagsRail.files')}:**\n\n${vault.files.map((n) => `- ${literalMarkdown(n)}`).join('\n')}`);
  }
  return blocks.join('\n\n');
}
