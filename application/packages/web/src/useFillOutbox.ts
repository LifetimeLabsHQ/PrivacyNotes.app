/**
 * Local phone autofill outbox adoption (`VaultInbox/` on iOS, `files/fill/outbox/`
 * on Android).
 *
 * Security invariants:
 * - Every outbox row is opened through `openInboxRow` (`openWithRing('inbox', ...)`),
 *   so passkeys/logins saved before a recovery phrase change still adopt cleanly.
 * - Every local `loginedit` targeting an existing Vault item MUST carry a valid
 *   `F`-keyed `phoneProof` (verified in constant time after unwrapping `F` via
 *   `app.wrap`). Missing/invalid `phoneProof` (e.g. from a compromised sibling
 *   extension in the same iOS App Group) refuses in-place mutation and creates a
 *   safe new login under deterministic `inboxItemId` instead.
 * - Explicitly enforces `editableLogin(current)` so individually PIN-protected,
 *   trashed, deleted, and read-only notes are never mutated in place (matching
 *   `extensionSync.ts`).
 * - Records `db.appliedInbox` BEFORE removing the outbox file so a crash mid-drain
 *   never creates duplicate History copies or duplicate logins.
 * Spec: docs/internal/plans/mobile-password-manager.md (section 3.3 #4, D7)
 */
import { parseInboxLoginEdit, type InboxKind } from '@notes/shared/extension';
import { phoneLoginEditProofOk } from '@notes/shared/phone-fill';
import { db } from './db';
import { isDemoMode } from './demo';
import {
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
import { withLoginExtras } from './loginExtras';
import { createNote, normalizeTag, updateNoteFrom } from './notesRepo';
import {
  isPhoneAutofillSupported,
  listPhoneFillOutbox,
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
  const summaries = await listPhoneFillOutbox();
  if (!summaries.length) {
    return { result: { adopted: 0, removed: 0, kept: 0 }, aborted: false };
  }
  if (!deps.isCurrent()) {
    return { result: { adopted: 0, removed: 0, kept: summaries.length }, aborted: true };
  }

  const account = deps.account.toLowerCase();
  const inboxSecret = deps.inboxSecret ?? (deps.phrase ? inboxSecretOf(account, deps.phrase) : null);
  if (!inboxSecret) {
    return { result: { adopted: 0, removed: 0, kept: summaries.length }, aborted: false };
  }

  const needsFillKey = summaries.some((s) => s.kind === 'loginedit');
  const fillKey = needsFillKey ? await unwrapPhoneFillKey(account, deps.localDataKey) : null;

  const now = deps.now?.() ?? Date.now();
  let adopted = 0;
  let removed = 0;
  let kept = 0;
  let aborted = false;

  try {
    for (let idx = 0; idx < summaries.length; idx++) {
      if (!deps.isCurrent()) {
        kept += summaries.length - idx;
        aborted = true;
        break;
      }
      const summary = summaries[idx]!;
      const entry = await readPhoneFillOutbox(summary.id);
      if (!entry) {
        kept += 1;
        continue;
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
        if (!deps.isCurrent()) {
          kept += summaries.length - idx;
          aborted = true;
          break;
        }
        const existing = await db.notes.get(opened.itemId);
        if (!existing) {
          const body = serializeLoginBody({
            url: login.url,
            username: login.username,
            password: login.password,
            totp: login.totp,
            notes: login.notes,
          });
          const tags = [...new Set(login.tags.map(normalizeTag).filter(Boolean))];
          // Extra URLs (an app's cert-bound URI) go in the same write as the
          // body: a split write could lose them and leave the login web-bound.
          const trackers = login.extraUrls.length
            ? withLoginExtras(undefined, { extraUrls: login.extraUrls, fields: [] })
            : undefined;
          await createNote(
            login.name || login.url || login.username,
            body,
            tags,
            false,
            'login',
            null,
            { id: opened.itemId, counted: false, ...(trackers ? { trackers } : {}) },
          );
          adopted += 1;
        }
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
      if (prior && prior.account === account) {
        await removePhoneFillOutbox(entry.id, false);
        removed += 1;
        continue;
      }

      const rawObj = raw as Record<string, unknown>;
      const proofValid = !!(
        edit.item &&
        edit.phoneProof &&
        fillKey &&
        phoneLoginEditProofOk(edit.phoneProof, fillKey, account, entry.id, edit.item, rawObj)
      );

      const target = proofValid && edit.item ? await db.notes.get(edit.item) : undefined;
      const canMutate = proofValid && editableLogin(target);

      if (!deps.isCurrent()) {
        kept += summaries.length - idx;
        aborted = true;
        break;
      }

      if (canMutate && target) {
        if (!carriesLoginEdit(target, edit)) {
          await keepCurrentText(target, now);
          const written = await updateNoteFrom(target.id, (current) => {
            if (!editableLogin(current)) return null;
            const body = editedLoginBody(current.body, edit);
            const title = edit.set.name ?? current.title;
            const trackers = editedLoginTrackers(current.trackers, edit, parseLoginBody(current.body).url);
            if (body === current.body && title === current.title && trackers === current.trackers) return null;
            return { body, title, ...(trackers !== current.trackers ? { trackers } : {}) };
          });
          if (written) {
            adopted += 1;
          } else {
            // Note became PIN-protected, locked, or changed concurrently; fall back to safe new login below.
            if (!(await createSafeFallbackLogin(edit, opened.itemId, account, now, deps))) {
              kept += summaries.length - idx;
              aborted = true;
              break;
            }
            adopted += 1;
            await removePhoneFillOutbox(entry.id, false);
            removed += 1;
            continue;
          }
        }
        await db.appliedInbox.put({
          id: entry.id,
          account,
          item: target.id,
          at: new Date(now).toISOString(),
        });
        await removePhoneFillOutbox(entry.id, false);
        removed += 1;
      } else {
        if (!(await createSafeFallbackLogin(edit, opened.itemId, account, now, deps))) {
          kept += summaries.length - idx;
          aborted = true;
          break;
        }
        adopted += 1;
        await removePhoneFillOutbox(entry.id, false);
        removed += 1;
      }
    }

    if (adopted > 0 && deps.isCurrent()) {
      await deps.onAdopted?.();
    }
    return { result: { adopted, removed, kept }, aborted };
  } finally {
    fillKey?.fill(0);
  }
}

async function createSafeFallbackLogin(
  edit: NonNullable<ReturnType<typeof parseInboxLoginEdit>>,
  itemId: string,
  account: string,
  now: number,
  deps: DrainFillOutboxDeps,
): Promise<boolean> {
  const existing = await db.notes.get(itemId);
  // The session ended during the read: keep the outbox file (it holds a new
  // passkey's private key) for the next drain instead of marking it applied.
  if (!existing && !deps.isCurrent()) return false;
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
  await db.appliedInbox.put({
    id: edit.id,
    account,
    item: itemId,
    at: new Date(now).toISOString(),
  });
  return true;
}
