import { base64ToBytes } from '@notes/shared';
import { recordSyncFault } from '../syncFaults';
import type { NotesStore } from '../ownStorageUse';
import type { PassCtx } from './state';

/** Step 3 (m4): the record read again, once a pass, when a 'server'-mode
 *  pass meets a row in the person's storage. */
export const resolveServerModeMismatch = async (ctx: PassCtx): Promise<NotesStore> => {
  const { supabase, pubkey, encryptionKey } = ctx.inputs;
  if (ctx.state.serverMismatch.current !== null) return ctx.state.serverMismatch.current;
  const mod = await import('../ownStorageUse');
  mod.resetOwnStorage(pubkey);
  ctx.state.serverMismatch.current = await mod.notesStore(pubkey, { supabase, key: () => encryptionKey });
  return ctx.state.serverMismatch.current;
  return { where: 'server' };
};
/** A call to the person's storage, counted toward storageDown. */
export const fromStore = async <T>(ctx: PassCtx, call: () => Promise<T>): Promise<T> => {
  if (ctx.state.storageDown) throw new Error('own storage: down this pass');
  try {
    const value = await call();
    ctx.state.storageFails = 0;
    return value;
  } catch (err) {
    ctx.state.storageFails += 1;
    if (ctx.state.storageFails >= 3) ctx.state.storageDown = true;
    throw err;
  }
};

/** Step 3: the version goes to the storage before its row moves,
 *  create-only under its name (S12). False leaves the note dirty for the
 *  next pass: a storage that did not take it (its module recorded the
 *  fault), or a name it holds already, which a fresh nonce never is. */
export const putFirst = async (ctx: PassCtx, noteId: string, nonce: string, sealed: string | Uint8Array): Promise<boolean> => {
  const { objects, step3 } = ctx.inputs;
  if (!(step3 && objects)) return true;
  const object = step3.versionObject(noteId, nonce);
  ctx.state.notSaved += 1;
  if (!object) return false;
  try {
    if ((await fromStore(ctx, () => objects.put(object, typeof sealed === 'string' ? base64ToBytes(sealed) : sealed))) === 'created') {
      ctx.state.notSaved -= 1;
      return true;
    }
    recordSyncFault({ step: 'bucket', code: 'exists', ref: noteId });
  } catch {
    // Not taken: the store recorded its fault, and the note waits.
  }
  return false;
};
/** The row a first insert sends: in the storage, the same without its ciphertext. */
export const sentRow = (ctx: PassCtx, row: { ciphertext: string } & Record<string, unknown>): Record<string, unknown> => {
  const { step3 } = ctx.inputs;
  if (!(step3)) return row;
  const { ciphertext: _inTheStorage, ...rest } = row;
  return { ...rest, in_storage: true as const };
};
/** A version's object that no row names, or one a landed write superseded: left for removal (8.6). */
export const unname = (ctx: PassCtx, noteId: string, nonce: string | null | undefined): void => {
  const { pubkey, step3 } = ctx.inputs;
  if (!(step3) || !nonce) return;
  const name = step3.versionName(pubkey, noteId, nonce);
  if (name) ctx.state.unnamed.add(name);
};
