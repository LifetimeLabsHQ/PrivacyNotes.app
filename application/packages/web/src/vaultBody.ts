import { readStandalone, type TaskBody } from './tasks/standaloneFormat';
import { attachmentLinks, cleanFileName } from './fileNames';

/**
 * Every key of a stored vault body, as an object to spread under the fields
 * a form writes.
 *
 * The login, card and SSH key forms save an item by writing the fields they
 * know. A newer version can store more keys in the same JSON body, and a save
 * from here must carry them back unchanged: a dropped key is data lost, and a
 * dropped `pn:file/` reference lets blob GC delete the file it names. The
 * caller writes its own fields after the spread, so they always win.
 */
/** Keys never carried across saves: assigning them onto a plain object rewrites its prototype. */
const NEVER_CARRIED = new Set(['__proto__', 'constructor', 'prototype']);

export function parseVaultObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!NEVER_CARRIED.has(key)) out[key] = value;
    }
    return out;
  } catch {
    return null;
  }
}

export function storedVaultKeys(previous: string): Record<string, unknown> {
  return parseVaultObject(previous) ?? {};
}

/** The form items whose JSON body has a freeform `notes` field. */
const NOTES_FIELD_TYPES = new Set(['contact', 'link', 'login', 'card', 'ssh-key', 'identity', 'wifi', 'persona', 'custom']);

/**
 * The freeform notes of a contact, bookmark, login, card or SSH key, or '' for
 * any other item. A note-link typed there joins the Connections of the note it
 * names, so a contact or bookmark can link to a note.
 */
export function formNotesText(note: { type?: string; body: string; id?: string; title?: string }): string {
  if (note.type === 'taskItem') {
    const d = readStandalone(note);
    return d.kind === 'task' ? d.value.notes ?? '' : '';
  }
  if (!NOTES_FIELD_TYPES.has(note.type ?? '')) return '';
  const notes = storedVaultKeys(note.body).notes;
  return typeof notes === 'string' ? notes : '';
}

/**
 * Return a form item's JSON body with its `notes` field updated while keeping
 * every other key untouched. Removes `notes` when blank ("empty is absent" in
 * contactBody.ts and updateLinkBody in linkBody.ts).
 */
export function withFormNotes(body: string, notes: string): string;
export function withFormNotes(body: TaskBody, notes: string): TaskBody;
export function withFormNotes(body: string | TaskBody, notes: string): string | TaskBody {
  if (typeof body !== 'string') return { ...body, notes: notes || undefined };
  const data = storedVaultKeys(body);
  if (notes.trim()) data.notes = notes;
  else delete data.notes;
  return JSON.stringify(data);
}

// An open form owns the keys it edited. Keep live changes to every other key.
export function mergeVaultDraft(base: string, draft: string, current: string, conflict?: () => void): string {
  if (current === base || current === draft) {
    const clean = parseVaultObject(draft);
    return clean ? JSON.stringify(clean) : draft;
  }
  const b = parseVaultObject(base);
  const d = parseVaultObject(draft);
  const c = parseVaultObject(current);
  if (!b || !d || !c) {
    conflict?.();
    return draft;
  }
  const out: Record<string, unknown> = { ...c };
  for (const key of new Set([...Object.keys(b), ...Object.keys(d)])) {
    if (key === PASSKEYS_KEY) continue;
    if (JSON.stringify(d[key]) === JSON.stringify(b[key])) continue;
    if (JSON.stringify(c[key]) !== JSON.stringify(b[key]) && JSON.stringify(c[key]) !== JSON.stringify(d[key])) {
      if (key === 'files') {
        const files = mergeFileLinks(b.files, d.files, c.files);
        if (files) {
          if (files.length) out.files = files;
          else delete out.files;
          continue;
        }
      }
      conflict?.();
    }
    if (key in d) out[key] = d[key];
    else delete out[key];
  }
  const passkeys = mergePasskeys(b[PASSKEYS_KEY], d[PASSKEYS_KEY], c[PASSKEYS_KEY]);
  if (passkeys.length) out[PASSKEYS_KEY] = passkeys;
  else delete out[PASSKEYS_KEY];
  return JSON.stringify(out);
}

// Keep the stored order and original link strings. Do not guess at duplicate or unknown entries.
function mergeFileLinks(base: unknown, draft: unknown, current: unknown): string[] | null {
  function byId(raw: unknown) {
    const links = new Map<string, string>();
    if (raw === undefined) return links;
    if (!Array.isArray(raw)) return null;
    for (const link of raw) {
      const id = typeof link === 'string' && attachmentLinks(link)[0]?.uuid;
      if (!id || links.has(id)) return null;
      links.set(id, link);
    }
    return links;
  }
  const b = byId(base), d = byId(draft), c = byId(current);
  if (!b || !d || !c) return null;
  for (const id of new Set([...b.keys(), ...d.keys()])) {
    const before = b.get(id), edited = d.get(id), stored = c.get(id);
    if (edited === before || edited === stored) continue;
    if (stored !== before) return null;
    if (edited === undefined) c.delete(id);
    else c.set(id, edited);
  }
  return [...c.values()];
}

/** A login's site passkeys (loginBody.ts). */
const PASSKEYS_KEY = 'passkeys';

const credentialIdOf = (entry: unknown): string | null => {
  const id = (entry as { credentialId?: unknown } | null)?.credentialId;
  return typeof id === 'string' && id ? id : null;
};

/**
 * The passkeys a save writes: the stored ones, minus the ids the form
 * removed, plus the ids the form added. A passkey the extension added while
 * the form was open (adopted into `current`) stays, a Remove in the form
 * still removes, and one another device removed meanwhile does not come back
 * from the draft, which still holds what the form opened on. An entry with no
 * credential id is a newer version's shape and stays as stored.
 */
function mergePasskeys(base: unknown, draft: unknown, current: unknown): unknown[] {
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const baseIds = new Set(list(base).map(credentialIdOf));
  const draftIds = new Set(list(draft).map(credentialIdOf));
  const out: unknown[] = [];
  const seen = new Set<string>();
  for (const entry of list(current)) {
    const id = credentialIdOf(entry);
    if (id === null) {
      out.push(entry);
      continue;
    }
    if ((baseIds.has(id) && !draftIds.has(id)) || seen.has(id)) continue;
    seen.add(id);
    out.push(entry);
  }
  for (const entry of list(draft)) {
    const id = credentialIdOf(entry);
    if (id === null || baseIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(entry);
  }
  return out;
}

/** One file on a vault item: the fields of its `[name|size|mime](pn:file/<uuid>)` link. */
export type VaultFile = { uuid: string; name: string; size: string; mime: string };

/**
 * The files of a login, card or SSH key: the `files` key of its body, a list
 * of the same `[name|size|mime](pn:file/<uuid>)` links a note body holds. The
 * link form is what blob GC, the orphan reconcile, the Files pillar and the
 * full backup and its restore already find in a body as text, so a vault
 * file needs nothing of its own there. A malformed entry is skipped.
 */
export function vaultFiles(body: string): VaultFile[] {
  const list = storedVaultKeys(body).files;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    if (typeof entry !== 'string') return [];
    const link = attachmentLinks(entry)[0];
    return link ? [{ uuid: link.uuid, name: link.name, size: link.size, mime: link.mime }] : [];
  });
}

const VAULT_FILE_TYPES = new Set(['login', 'card', 'ssh-key', 'identity', 'wifi', 'persona', 'custom']);

/**
 * The files a note names, read the way its body is written. A note body is
 * markdown and `attachmentLinks` reads it as text. A vault body is JSON on
 * one line, where the array's own bracket, or a `[` in a password, opens a
 * link that runs into the first file's fields, so its names come only
 * through `vaultFiles`. The uuid, which blob GC reads, is right either way.
 */
export function noteFileLinks(note: { type?: string; body: string }): VaultFile[] {
  if (!note.body || !note.body.includes('pn:file')) return [];
  if (VAULT_FILE_TYPES.has(note.type ?? '')) return vaultFiles(note.body);
  return attachmentLinks(note.body).map(({ uuid, name, size, mime }) => ({ uuid, name, size, mime }));
}

/** True for the note types whose files live in a JSON body (`vaultFiles`). */
export function hasVaultFiles(type: string | undefined): boolean {
  return VAULT_FILE_TYPES.has(type ?? '');
}

/** The body with `files` set to these files, every other key kept. An empty list removes the key. */
export function withVaultFiles(body: string, files: VaultFile[]): string {
  const { files: _old, ...rest } = storedVaultKeys(body);
  if (files.length === 0) return JSON.stringify(rest);
  return JSON.stringify({
    ...rest,
    files: files.map((f) => `[${cleanFileName(f.name, 'Attachment')}|${f.size}|${f.mime}](pn:file/${f.uuid})`),
  });
}
