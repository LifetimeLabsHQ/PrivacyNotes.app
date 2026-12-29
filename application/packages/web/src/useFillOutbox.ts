/** Adopts phone autofill outbox rows (`VaultInbox/` on iOS, `files/fill/outbox/` on Android).
 * A `loginedit` on an existing item needs a valid `F`-keyed `phoneProof`, else it
 * becomes a new login (a sibling app in the iOS App Group can write here).
 * `db.appliedInbox` is recorded BEFORE the file is removed: a crash never duplicates.
 */
import { LOGIN_EDIT_FIELDS, parseInboxLoginEdit, type InboxKind } from '@notes/shared/extension';
import { phoneLoginEditProofOk, verifyPendingPhoneEdit } from '@notes/shared/phone-fill';
import { loginDestination } from './security/autofillSpaces';
import { db } from './db';
import { isDemoMode } from './demo';
import {
  buildInboxLoginTrackers,
  carriesLoginEdit,
  decodeJson,
  editableLogin,
  editedLoginBody,
  editedLoginTrackers,
  inboxSecretOf,
  openInboxRow,
  parseLogin,
} from './extensionSync';
import { holdsEveryEpoch } from './keyRing';
import { parseLoginBody, serializeLoginBody } from './loginBody';
import { createNote, normalizeTag, updateNoteFrom } from './notesRepo';
import {
  isPhoneAutofillSupported,
  listPhoneFillOutbox,
  pendingPhoneVerifiers,
  retirePhoneVerifiers,
  readPhoneFillOutbox,
  removePhoneFillOutbox,
  unwrapPhoneFillKey,
} from './phoneFillCopy';
import { keepCurrentText } from './replacedCopies';

export interface DrainFillOutboxDeps {
  account: string;
  /** Either the already-derived inbox secret or the user's recovery phrase. */
  inboxSecret?: Uint8Array;
  phrase?: string;
  localDataKey?: Uint8Array | null;
  isCurrent: () => boolean;
  now?: () => number;
  onAdopted?: () => void | Promise<void>;
}

export interface FillOutboxDrainResult {
  adopted: number;
  removed: number;
  kept: number;
}

let draining: Promise<{ result: FillOutboxDrainResult; aborted: boolean }> | null = null;

/**
 * Drains sealed `VaultInbox/` / `files/fill/outbox/` entries into local Dexie.
 * Single-flight: concurrent calls await the active pass, and if that pass
 * aborted early (for example, because a mounting view unmounted on sign-out),
 * a still-current caller runs a follow-up pass so nothing is left behind.
 */
export async function drainPhoneFillOutbox(deps: DrainFillOutboxDeps): Promise<FillOutboxDrainResult> {
  if (isDemoMode() || !isPhoneAutofillSupported()) {
    return { adopted: 0, removed: 0, kept: 0 };
  }
  while (draining) {
    const prior = await draining.catch(() => ({ result: { adopted: 0, removed: 0, kept: 0 }, aborted: true }));
    if (!prior.aborted || !deps.isCurrent()) {
      return prior.result;
    }
  }
  const pass = runDrain(deps);
  draining = pass;
  try {
    return (await pass).result;
  } finally {
    if (draining === pass) draining = null;
  }
}

async function runDrain(deps: DrainFillOutboxDeps): Promise<{ result: FillOutboxDrainResult; aborted: boolean }> {
  const account = deps.account.toLowerCase();
  const summaries = await listPhoneFillOutbox();
  if (!summaries.length) {
    if (deps.isCurrent()) await retirePhoneVerifiers(account, deps.isCurrent).catch(() => {});
    return { result: { adopted: 0, removed: 0, kept: 0 }, aborted: false };
  }
  if (!deps.isCurrent()) {
    return { result: { adopted: 0, removed: 0, kept: summaries.length }, aborted: true };
  }

  const inboxSecret = deps.inboxSecret ?? (deps.phrase ? inboxSecretOf(account, deps.phrase) : null);
  if (!inboxSecret) {
    return { result: { adopted: 0, removed: 0, kept: summaries.length }, aborted: false };
  }

  const needsFillKey = summaries.some(s => s.kind === 'loginedit' || s.kind === 'login');

  const now = deps.now?.() ?? Date.now();
  let adopted = 0;
  let removed = 0;
  let kept = 0;
  const interrupted = (idx: number) => ({
    result: { adopted, removed, kept: kept + summaries.length - idx }, aborted: true,
  });
  const latest = new Map<string, Map<string, number>>();
  if (needsFillKey) {
    const rows = await db.appliedInbox.where('account').equals(account).toArray();
    for (const { item, phoneEdit } of rows) {
      if (!phoneEdit) continue;
      const fields = latest.get(item) ?? new Map<string, number>();
      for (const field of phoneEdit.fields) {
        fields.set(field, Math.max(fields.get(field) ?? 0, phoneEdit.sequence));
      }
      latest.set(item, fields);
    }
  }

  const fillKey = needsFillKey ? await unwrapPhoneFillKey(account, deps.localDataKey) : null;
  try {
    // Disable saves the verifier before removing app.wrap. Read after
    // unwrapping in case the provider was cleared or set up again mid-drain.
    const verifiers = await pendingPhoneVerifiers(account).toArray();
    const validProof = async (proof: string, id: string, item: string, payload: Record<string, unknown>) => {
      if (fillKey && phoneLoginEditProofOk(proof, fillKey, account, id, item, payload)) return true;
      for (const { value } of verifiers) {
        if (typeof value !== 'string' && await verifyPendingPhoneEdit(value, proof, account, id, item, payload)) return true;
      }
      return false;
    };
    for (let idx = 0; idx < summaries.length; idx++) {
      if (!deps.isCurrent()) return interrupted(idx);
      const summary = summaries[idx]!;
      const entry = await readPhoneFillOutbox(summary.id);
      if (!deps.isCurrent()) return interrupted(idx);
      if (!entry) {
        // Legacy edits have no sequence. A retry must not run behind a newer edit.
        kept += summaries.length - idx;
        break;
      }

      if (entry.kind !== 'login' && entry.kind !== 'loginedit') {
        kept += 1;
        continue;
      }

      const opened = openInboxRow(entry.payload, inboxSecret, {
        account,
        id: entry.id,
        kind: entry.kind as InboxKind,
      });
      if (!opened) {
        if (holdsEveryEpoch()) {
          await removePhoneFillOutbox(entry.id, false);
          removed += 1;
        } else {
          kept += 1;
        }
        continue;
      }

      const raw = decodeJson(opened.plain);
      const rawRecord = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
      const payloadVersion = rawRecord?.v;
      if (typeof payloadVersion === 'number' && Number.isInteger(payloadVersion) && payloadVersion > 1) {
        // Leave newer payload versions untouched for a newer app build.
        kept += 1;
        continue;
      }

      if (rawRecord && (rawRecord.sourceSpaceId !== undefined || [rawRecord.item, rawRecord.spaceId].some(v =>
        typeof v === 'string' && v.startsWith('shared:')))) {
        const prior = await db.appliedInbox.get(entry.id);
        if (!deps.isCurrent()) return interrupted(idx);
        if (prior?.account !== account) {
          const proof = rawRecord.phoneProof;
          const item = entry.kind === 'login' ? entry.id : rawRecord.item;
          if (typeof proof !== 'string' || typeof item !== 'string' ||
              !await validProof(proof, entry.id, item, rawRecord)) {
            kept++;
            continue;
          }
          const { writeSharedLogin } = await import('./collab/autofill');
          if (!await writeSharedLogin(entry.kind, rawRecord, entry.id, opened.itemId, deps.isCurrent)) {
            kept++;
            continue;
          }
          if (!deps.isCurrent()) return interrupted(idx);
          await db.appliedInbox.put({ id: entry.id, account, item: opened.itemId, at: new Date(now).toISOString() });
          adopted++;
        }
        if (!deps.isCurrent()) return interrupted(idx);
        await removePhoneFillOutbox(entry.id, false);
        removed++;
        continue;
      }
      if (entry.kind === 'login') {
        let login = parseLogin(raw, entry.id);
        if (!login && rawRecord && rawRecord.v === 1 && rawRecord.id === entry.id) {
          // Salvage a valid saved credential whose user-edited URL failed strict http(s) parsing.
          const rawUrl = typeof rawRecord.url === 'string' ? rawRecord.url.trim() : '';
          const rawName = typeof rawRecord.name === 'string' ? rawRecord.name.trim() : '';
          const salvaged = {
            ...rawRecord,
            name: (rawName || rawUrl).slice(0, 1000),
            url: '',
            username: typeof rawRecord.username === 'string' ? rawRecord.username.slice(0, 1000) : '',
            password: typeof rawRecord.password === 'string' ? rawRecord.password.slice(0, 1000) : '',
          };
          login = parseLogin(salvaged, entry.id);
        }
        if (!login) {
          await removePhoneFillOutbox(entry.id, false);
          removed += 1;
          continue;
        }
        const existing = await db.notes.get(opened.itemId);
        if (!deps.isCurrent()) return interrupted(idx);
        if (!existing) {
          const body = serializeLoginBody({
            url: login.url,
            username: login.username,
            password: login.password,
            totp: login.totp,
            notes: login.notes,
          });
          const tags = [...new Set(login.tags.map(normalizeTag).filter(Boolean))];
          // Extra URLs (including cert-bound app URIs), custom fields, signIn,
          // and expiry go in the same write as the body via the shared inbox helper.
          const trackers = buildInboxLoginTrackers(login);
          const folder = login.spaceId ? loginDestination(login.spaceId, true) : null;
          if (folder === false) { kept++; continue; }
          await createNote(
            login.name || login.url || login.username,
            body,
            tags,
            false,
            'login',
            folder,
            { id: opened.itemId, counted: false, ...(trackers ? { trackers } : {}) },
          );
          adopted += 1;
        }
        if (!deps.isCurrent()) return interrupted(idx);
        await removePhoneFillOutbox(entry.id, false);
        removed += 1;
        continue;
      }

      // kind === 'loginedit'
      let edit = parseInboxLoginEdit(raw, entry.id);
      if (!edit && raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const r = raw as Record<string, unknown>;
        const b = r.base && typeof r.base === 'object' && !Array.isArray(r.base) ? (r.base as Record<string, unknown>) : null;
        if (b) {
          // Salvage phone outbox edits whose base.url failed strict WHATWG URL
          // parsing (e.g. an attach target with a mistyped port) so a newly
          // registered passkey private key is never lost. phoneProof is still
          // verified against the original raw object below.
          edit = parseInboxLoginEdit(
            {
              ...r,
              base: {
                name: typeof b.name === 'string' ? b.name.slice(0, 1000) : '',
                username: typeof b.username === 'string' ? b.username.slice(0, 1000) : '',
                url: '',
              },
            },
            entry.id,
          );
        }
      }
      if (!edit) {
        await removePhoneFillOutbox(entry.id, false);
        removed += 1;
        continue;
      }

      const prior = await db.appliedInbox.get(entry.id);
      if (!deps.isCurrent()) return interrupted(idx);
      if (prior && prior.account === account) {
        await removePhoneFillOutbox(entry.id, false);
        removed += 1;
        continue;
      }

      const rawObj = raw as Record<string, unknown>;
      const proofValid = edit.item && edit.phoneProof && await validProof(edit.phoneProof, entry.id, edit.item, rawObj);
      if (!deps.isCurrent()) return interrupted(idx);

      const target = proofValid && edit.item ? await db.notes.get(edit.item) : undefined;
      const canMutate = proofValid && editableLogin(target);
      if (edit.spaceId && !canMutate) { kept++; continue; }

      if (!deps.isCurrent()) return interrupted(idx);

      let appliedTo: string | undefined;
      let phoneEdit: { sequence: number; fields: string[] } | undefined;
      if (canMutate && target) {
        // A delayed row may still add a passkey, app binding or independent field.
        // Compare only after checking the proof over the complete original row.
        const fields = latest.get(target.id) ?? new Map<string, number>();
        const sequence = edit.queuedAt ?? 0;
        for (const field of LOGIN_EDIT_FIELDS) {
          if ((fields.get(field) ?? -1) >= sequence) delete edit.set[field];
        }
        if ((fields.get('spaceId') ?? -1) >= sequence) delete edit.spaceId;
        let applied = carriesLoginEdit(target, edit);
        if (!applied) {
          await keepCurrentText(target, now, { isCurrent: deps.isCurrent });
          if (!deps.isCurrent()) return interrupted(idx);
          const folderId = edit.spaceId ? loginDestination(edit.spaceId, true) : undefined;
          if (folderId === false) { kept++; continue; }
          const written = await updateNoteFrom(target.id, (current) => {
            if (!deps.isCurrent() || !editableLogin(current)) return null;
            const body = editedLoginBody(current.body, edit, current.trackers);
            const title = edit.set.name ?? current.title;
            const trackers = editedLoginTrackers(current.trackers, edit, parseLoginBody(current.body).url);
            if (folderId === undefined && body === current.body && title === current.title && trackers === current.trackers) return null;
            return { body, title, ...(folderId !== undefined ? { folderId } : {}), ...(trackers !== current.trackers ? { trackers } : {}) };
          });
          if (written) adopted++;
          if (!deps.isCurrent()) return interrupted(idx);
          applied = !!written;
        }
        if (applied) {
          appliedTo = target.id;
          const changed = Object.keys(edit.set);
          if (edit.spaceId) changed.push('spaceId');
          if (sequence && changed.length) {
            for (const field of changed) fields.set(field, sequence);
            latest.set(target.id, fields);
            phoneEdit = { sequence, fields: changed };
          }
        }
      }
      if (!appliedTo && edit.spaceId) { kept++; continue; }
      if (!appliedTo) {
        if (!(await createSafeFallbackLogin(edit, opened.itemId, deps))) return interrupted(idx);
        adopted++;
      }
      if (!deps.isCurrent()) return interrupted(idx);
      await db.appliedInbox.put({
        id: entry.id, ...(phoneEdit ? { phoneEdit } : {}), account, item: appliedTo ?? opened.itemId, at: new Date(now).toISOString(),
      });
      if (!deps.isCurrent()) return interrupted(idx);
      await removePhoneFillOutbox(entry.id, false);
      removed++;
    }

    // Native lists are capped. Acknowledging a complete page need not empty the queue.
    if (verifiers.length && kept === 0 && deps.isCurrent()) {
      await retirePhoneVerifiers(account, deps.isCurrent).catch(() => {});
    }
    if (adopted > 0 && deps.isCurrent()) {
      await deps.onAdopted?.();
    }
    return { result: { adopted, removed, kept }, aborted: false };
  } finally {
    fillKey?.fill(0);
  }
}

async function createSafeFallbackLogin(
  edit: NonNullable<ReturnType<typeof parseInboxLoginEdit>>,
  itemId: string,
  deps: DrainFillOutboxDeps,
): Promise<boolean> {
  const existing = await db.notes.get(itemId);
  // The session ended during the read: keep the outbox file (it holds a new
  // passkey's private key) for the next drain instead of marking it applied.
  if (!deps.isCurrent()) return false;
  if (!existing) {
    const base = edit.base ?? { name: '', username: '', url: '' };
    const body = editedLoginBody(
      serializeLoginBody({ url: base.url, username: base.username, password: '', totp: '', notes: '' }),
      edit,
    );
    const l = parseLoginBody(body);
    const title = edit.set.name ?? base.name;
    // The passkey and the app's cert-bound URI land in one write: a split
    // write could lose the URI and leave an app's passkey web-offerable.
    const trackers = editedLoginTrackers(undefined, edit);
    await createNote(
      title || l.url || l.username || edit.addPasskeys[0]?.rpId || '',
      body,
      [],
      false,
      'login',
      null,
      { id: itemId, counted: false, ...(trackers ? { trackers } : {}) },
    );
  }
  return true;
}
