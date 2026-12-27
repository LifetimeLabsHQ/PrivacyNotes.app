import { db, type LocalNote } from '../db';
import { fingerprint, type SyncBase } from '../noteMerge';
import { isTextMergeableType } from '../noteTypes';
import { unname } from './ownStorage';
import { canRecordPush, endPush, pushOwnershipLost } from './pushGuard';
import { noteBaseOf, type PassCtx } from './state';

type Attempt = { nonce: string; body: string; origin: string };

function attempts(base: SyncBase): Attempt[] {
  return Array.isArray(base.attempts) ? base.attempts.filter((a) =>
    a && typeof a.nonce === 'string' && typeof a.body === 'string' && typeof a.origin === 'string') : [];
}

// A crash can lose the response even when the upload landed. Keep only
// fingerprints next to the old base. A successful sync replaces both.
export async function trackBody(ctx: PassCtx, note: LocalNote, nonce: string, body: string): Promise<boolean> {
  const before = noteBaseOf(note);
  if (!before || !isTextMergeableType(note.type) || fingerprint(note.body) === before.f.body) return true;
  const saved = await db.transaction('rw', db.notes, async () => {
    const current = await db.notes.get(note.id);
    if (!current || current.deleted || !current.dirty || current.syncedNonce !== note.syncedNonce ||
        !canRecordPush(ctx)) return false;
    const base = noteBaseOf(current);
    if (!base || base.f.body !== before.f.body) return false;
    const attempt = { nonce, origin: fingerprint(note.body), body: fingerprint(body) };
    const prior = attempts(base);
    const syncBase: SyncBase = { ...base, attempts: [...prior.slice(-3), attempt] };
    return (await db.notes.update(note.id, { syncBase })) === 1;
  });
  if (saved) ctx.state.attemptWrites++;
  if (saved && !(await pushOwnershipLost(ctx))) return true;
  unname(ctx, note.id, nonce);
  if (saved) {
    endPush(ctx, 'per-note', [note.id]);
    await discardAttempt(ctx, note, nonce);
  }
  return false;
}

// A refusal or an unmatched generation proves that this attempt cannot
// explain a future remote edit, even one with exactly the attempted text.
export async function discardAttempt(ctx: PassCtx, note: LocalNote, nonce: string): Promise<void> {
  if (!note.syncedNonce || !isTextMergeableType(note.type)) return;
  const removed = await db.transaction('rw', db.notes, async () => {
    const current = await db.notes.get(note.id);
    if (!current || current.syncedNonce !== note.syncedNonce ||
        !canRecordPush(ctx)) return;
    const base = noteBaseOf(current);
    if (!base?.attempts) return;
    const retained = attempts(base).filter((a) => a.nonce !== nonce);
    if (retained.length === base.attempts.length) return;
    const syncBase: SyncBase = { ...base, attempts: retained.length ? retained : undefined };
    return db.notes.update(note.id, { syncBase });
  });
  if (removed) ctx.state.attemptWrites++;
}

export function pendingBase(base: SyncBase | undefined, nonce: string, local: string, remote: string) {
  if (!base || !base.attempts) return { base };
  const sent = attempts(base);
  const hash = fingerprint(remote);
  // Identical text can be an independent peer edit. Only the nonce proves ancestry.
  const same = sent.find((a) => a.nonce === nonce && a.body === hash);
  if (same) return { base: { ...base, b: undefined, f: { ...base.f, body: same.origin } } };
  const here = fingerprint(local);
  // Undo followed by more typing can look like an independent edit against the old base.
  const uncertain = sent.length > 0 && hash !== base.f.body && here !== hash;
  return { base, uncertain };
}
