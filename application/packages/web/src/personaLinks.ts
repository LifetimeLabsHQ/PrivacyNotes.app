/**
 * Logins and personas: one index of who uses whom, built once from the
 * listed notes, and filling a login's draft from a persona. Linking writes
 * only the login's own draft; nothing here writes another item.
 * An item behind the PIN keeps its body to itself: a gated login's link is
 * not read, a gated persona shows its title only.
 * Spec: docs/contrib/personas.md (section 6)
 */
import type { TFunction } from 'i18next';
import type { LocalNote } from './db';
import { loginPersonaId, parseLoginBody, serializeLoginBody, withLoginPersona } from './loginBody';
import { newLoginField, type LoginField } from './loginExtras';
import { generateFrom, type PwGen } from './passwordGen';
import { parsePersonaBody, personaFullName, type AvatarStyle, type PersonaData } from './personaBody';

export interface PersonaSummary {
  id: string;
  title: string;
  name: string;
  email: string;
  username: string;
  avatar: { style: AvatarStyle; n: number };
  /** Behind the PIN right now: only the id and the title are known. */
  gated: boolean;
  /** Live logins linked to it that are not gated. */
  logins: number;
  /** The newest change of a login linked to it: the picker's order. */
  lastUsed: string;
}

export interface LinkedLogin {
  id: string;
  title: string;
  username: string;
  /** The website's host (no www), '' without one: tells apart logins of one name and handle. */
  site: string;
}

/** A login's website as its host, as it was typed (an accented host stays readable, where a URL parser would write
 *  it in punycode), without the scheme, www, a port or the path; '' when there is none. */
function siteOf(url: string): string {
  return url.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#\s]/)[0]!.replace(/:\d+$/, '').replace(/^www\./i, '');
}

interface LinkedNote { id: string; title: string; body: string }

export interface PersonaIndex {
  personas: ReadonlyMap<string, PersonaSummary>;
  loginsOf(personaId: string): readonly LinkedLogin[];
  /** The live persona a login links to, or null (none, gone, in Trash, or the login is gated). */
  personaOf(login: Pick<LocalNote, 'id' | 'type' | 'body'>): PersonaSummary | null;
  /** Live logins behind the PIN, whose links are not read. */
  gatedLogins: number;
  /** Readable live logins that link the persona, a gated one too (for the trash question only). */
  usedBy(personaId: string): number;
  /** The Gender and Language values of the readable live personas (Recent, spec 16.5). */
  choices: PersonaChoices;
}

/** Each distinct non-empty value, newest first by the persona's Modified date,
 *  one per spelling ignoring case (the newest spelling). A gated persona gives none. */
export interface PersonaChoices {
  gender: readonly string[];
  language: readonly string[];
}

function newestDistinct(seen: readonly { value: string; at: string }[]): string[] {
  const keys = new Set<string>();
  const out: string[] = [];
  for (const { value } of [...seen].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))) {
    const v = value.trim();
    const k = v.toLowerCase();
    if (!v || keys.has(k)) continue;
    keys.add(k);
    out.push(v);
  }
  return out;
}

const live = (n: LocalNote) => n.deleted !== 1 && n.trashed !== 1;

export function buildPersonaIndex(notes: readonly LocalNote[], isGated: (n: LocalNote) => boolean): PersonaIndex {
  const personas = new Map<string, PersonaSummary>();
  const genders: { value: string; at: string }[] = [];
  const languages: { value: string; at: string }[] = [];
  for (const n of notes) {
    if (n.type !== 'persona' || !live(n)) continue;
    if (isGated(n)) {
      personas.set(n.id, { id: n.id, title: n.title ?? '', name: '', email: '', username: '', avatar: { style: 'initials', n: 0 }, gated: true, logins: 0, lastUsed: '' });
      continue;
    }
    const p = parsePersonaBody(n.body);
    const name = personaFullName(p) || p.displayName;
    personas.set(n.id, { id: n.id, title: n.title || name, name, email: p.email, username: p.username, avatar: p.avatar, gated: false, logins: 0, lastUsed: '' });
    // The Modified date, as editedAtOf in notesViewUtils reads it.
    const at = n.editedAt ?? n.updatedAt;
    genders.push({ value: p.gender, at });
    languages.push({ value: p.language, at });
  }
  const byPersona = new Map<string, LinkedNote[]>();
  // Readable logins that link a gated persona: not shown (spec 6.5), but the
  // trash question must still know the persona is in use.
  const usedGated = new Map<string, number>();
  const linkOf = new Map<string, string>();
  let gatedLogins = 0;
  for (const n of notes) {
    if (n.type !== 'login' || !live(n)) continue;
    if (isGated(n)) { gatedLogins += 1; continue; }
    // Most logins link to no persona, and with no persona none can: skip
    // parsing those bodies.
    if (personas.size === 0 || !n.body.includes('"personaId"')) continue;
    const pid = loginPersonaId(n.body);
    if (!pid) continue;
    linkOf.set(n.id, pid);
    const summary = personas.get(pid);
    if (!summary) continue;
    // A gated persona tells nothing beyond its title: no count, no order.
    if (summary.gated) { usedGated.set(pid, (usedGated.get(pid) ?? 0) + 1); continue; }
    summary.logins += 1;
    if (n.updatedAt > summary.lastUsed) summary.lastUsed = n.updatedAt;
    const list = byPersona.get(pid) ?? [];
    list.push({ id: n.id, title: n.title ?? '', body: n.body });
    byPersona.set(pid, list);
  }
  const loginsCache = new Map<string, LinkedLogin[]>();
  return {
    personas,
    // The username is read when the persona's view first asks, not for every
    // login, and kept for the life of this index.
    loginsOf: (id) => {
      let list = loginsCache.get(id);
      if (!list) {
        list = (byPersona.get(id) ?? []).map((l) => { const b = parseLoginBody(l.body); return { id: l.id, title: l.title, username: b.username, site: siteOf(b.url) }; });
        loginsCache.set(id, list);
      }
      return list;
    },
    usedBy: (id) => personas.get(id)?.gated ? usedGated.get(id) ?? 0 : personas.get(id)?.logins ?? 0,
    personaOf: (login) => {
      if (login.type !== 'login') return null;
      const pid = linkOf.get(login.id);
      return pid ? personas.get(pid) ?? null : null;
    },
    gatedLogins,
    choices: { gender: newestDistinct(genders), language: newestDistinct(languages) },
  };
}

/** Whether the person already typed a username or a password in a login. */
export function typedInLogin(loginBody: string, fields: readonly LoginField[] = []): boolean {
  const d = parseLoginBody(loginBody);
  // A fill writes the Username field too, so a value typed there counts.
  const typedField = fields.some((f) => f.type === 'text' && isUsernameField(f.label) && f.value.trim() !== '');
  return d.username.trim() !== '' || d.password !== '' || typedField;
}

export interface FillResult {
  body: string;
  fields: LoginField[];
}

/** The label of the custom field a fill writes the persona's username to: not
 *  "Username", which read like the login's own Username / email field above it. */
export const USERNAME_FIELD_LABEL = 'Persona username';
/** The label an earlier developer build wrote; a fill takes that field over. */
const EARLIER_USERNAME_FIELD_LABEL = 'Username';
const isUsernameField = (label: string) => [USERNAME_FIELD_LABEL, EARLIER_USERNAME_FIELD_LABEL].some((l) => label.trim().toLowerCase() === l.toLowerCase());

/** The trash question's options when logins use a persona being trashed: it
 *  always asks then, so it shows no Enter key, no Don't ask again and no line
 *  about the keys that skip it (Cancel has the focus). */
export function personaTrashAsk(inUse: boolean): { enterConfirms: boolean; dontAskAgain: boolean; keyHint: boolean } {
  return { enterConfirms: !inUse, dontAskAgain: !inUse, keyHint: !inUse };
}

/**
 * A login's draft linked to a persona and, with `fill`, filled from it
 * (spec 6.2): the email in the main field, the username in a text field
 * labelled Username (replacing one with that label), and a new password from
 * the person's generator settings. With `replaceTyped` false, a username or
 * password already typed stays. Without `fill`, only `personaId` changes.
 */
export function fillLogin(
  loginBody: string,
  fields: readonly LoginField[],
  persona: PersonaData,
  personaId: string,
  pwGen: PwGen,
  words: readonly string[],
  opts: { replaceTyped: boolean; fill: boolean },
): FillResult {
  const linked = withLoginPersona(loginBody, personaId);
  if (!opts.fill) return { body: linked, fields: [...fields] };
  const d = parseLoginBody(linked);
  const keepUser = !opts.replaceTyped && d.username.trim() !== '';
  const keepPass = !opts.replaceTyped && d.password !== '';
  const body = serializeLoginBody({
    ...d,
    username: keepUser ? d.username : persona.email,
    password: keepPass ? d.password : generateFrom(pwGen, words),
  }, linked);
  const at = fields.findIndex((f) => f.type === 'text' && isUsernameField(f.label));
  const nextFields = [...fields];
  const keepField = !opts.replaceTyped && at >= 0 && fields[at]!.value.trim() !== '';
  if (persona.username && !keepField) {
    if (at >= 0) nextFields[at] = { ...nextFields[at]!, label: USERNAME_FIELD_LABEL, value: persona.username };
    else nextFields.push(newLoginField('text', USERNAME_FIELD_LABEL, persona.username));
  }
  return { body, fields: nextFields };
}

/** The personas among `ids` that live logins use, with how many: what the
 *  trash question names. Nothing is written to those logins; their link
 *  waits for the persona's restore. Spec: docs/contrib/personas.md (decision 15, 6.4) */
export function personasInUse(ids: readonly string[], index: PersonaIndex): { id: string; name: string; logins: number; gatedLogins: number; gated: boolean; titles: string[]; users: string[]; sites: string[]; more: number }[] {
  // Logins behind the PIN are not read, so any of them may use a persona: the
  // question counts the logins it can read and says the others are not counted.
  // A persona behind the PIN still counts the readable logins that link it.
  return ids.flatMap((id) => {
    const p = index.personas.get(id);
    if (!p) return [];
    const logins = index.usedBy(id);
    // The question names the readable logins it unlinks, up to three in name order (a gated login is never read),
    // with their usernames and websites, which tell two logins of one name apart.
    const named = [...index.loginsOf(id)].sort((a, b) => a.title.localeCompare(b.title)).slice(0, 3);
    const titles = named.map((l) => l.title);
    return logins > 0 || index.gatedLogins > 0 ? [{ id, name: p.title, logins, gatedLogins: index.gatedLogins, gated: p.gated, titles, users: named.map((l) => l.username), sites: named.map((l) => l.site), more: Math.max(0, logins - titles.length) }] : [];
  });
}

/** The trash question's line for one persona in use, as locale keys: the
 *  readable logins by count, and that logins behind the PIN are not counted.
 *  A persona behind the PIN gives no count, so nothing is said to be left out. */
export function personaTrashLines(
  p: { name: string; logins: number; gatedLogins: number; gated: boolean; titles?: readonly string[]; users?: readonly string[]; sites?: readonly string[]; more?: number },
  /** Writes the logins' names in the question's language ("GitHub, Netflix and 2 more"). */
  list?: (titles: string[], more: number, users: string[], sites: string[]) => string,
): { key: string; opts: Record<string, unknown> }[] {
  if (p.logins === 0) return [{ key: 'personaTrashGatedOnly', opts: { name: p.name } }];
  if (p.gated) return [{ key: 'personaTrashLocked', opts: { name: p.name } }];
  const lines = [{ key: 'personaTrash', opts: { count: p.logins, name: p.name, ...(list ? { logins: list([...(p.titles ?? [])], p.more ?? 0, [...(p.users ?? [])], [...(p.sites ?? [])]) } : {}) } as Record<string, unknown> }];
  if (p.gatedLogins > 0) lines.push({ key: 'personaTrashGatedToo', opts: {} });
  return lines;
}

/** The personas in the picker's order: the one whose login changed last
 *  first (spec 6.2, "most recently linked first"), then by name. */
export function personasByRecentUse(index: PersonaIndex): PersonaSummary[] {
  return [...index.personas.values()].sort((a, b) => (a.lastUsed < b.lastUsed ? 1 : a.lastUsed > b.lastUsed ? -1 : a.title.localeCompare(b.title)));
}

/** The logins the persona trash question names, as one list in the question's language: "GitHub, Netflix, and
 *  Shop", or "GitHub, Netflix, Shop, and 2 more" (`notes:personaTrashMore`, loaded with every view). Two of one
 *  name ("Untitled login" above all) are told apart by what differs among them: their usernames, else their websites
 *  (logins filled from one persona share its handle); with nothing that differs they stay plain. `users` and `sites`
 *  in the order of `titles`. */
export function personaLoginList(t: TFunction, titles: string[], more: number, locale: string, users: readonly string[] = [], sites: readonly string[] = []): string {
  // The question's own language: until the question has a translation it shows in English, and so does all of its
  // list ("and", "2 more", "Untitled login").
  const asked = t('notes:personaTrash_other', { returnDetails: true }) as unknown as { usedLng?: string } | string;
  const lng = typeof asked === 'object' && asked.usedLng ? asked.usedLng : locale;
  const plain = titles.map((x) => x.trim() || t('shell:vaultItem.untitledLogin', { lng }));
  // Names that read the same (two that differ only in case can be told apart already): each takes what is its own
  // among them, its username, else its website; one that shares both stays plain.
  const names = plain.map((n, i) => {
    const others = plain.flatMap((m, at) => (m === n && at !== i ? [at] : []));
    if (!others.length) return n;
    for (const detail of [users, sites]) {
      const mine = detail[i]?.trim();
      if (mine && others.every((at) => detail[at]?.trim() !== mine)) return `${n} (${mine})`;
    }
    return n;
  });
  const items = more > 0 ? [...names, t('notes:personaTrashMore', { count: more, lng })] : names;
  return new Intl.ListFormat(lng, { type: 'conjunction' }).format(items);
}
