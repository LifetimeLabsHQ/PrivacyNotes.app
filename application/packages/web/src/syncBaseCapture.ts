import type { DBCore, DBCoreTable, Middleware } from 'dexie';
import { isDemoMode } from './demo';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from './localKey';
import { readSideField } from './localSeal';
import { BASE_BODY_MAX_CHARS, fingerprint, trustedBase } from './noteMerge';
import { isTextMergeableType } from './noteTypes';

/**
 * Keeps the synced body of a text note as `SyncBase.b` from its first unsynced
 * body edit until the next sync landing writes a fresh base, so a body
 * conflict can merge line by line (bodyMerge.ts). A clean row never holds it.
 *
 * It sits in the DBCore stack above the at-rest seal (level 20 over its 10),
 * so every row it reads and writes is open in memory and the base it attaches
 * goes down to the seal, which puts it in the row's sealed base envelope.
 * Below the seal the base would reach the disk in the clear. One middleware
 * covers every writer (`update`, `modify`, `put`, `bulkPut`, a restore) with
 * no table hook. It fails open: a row it cannot read is written as asked.
 * Spec: docs/contrib/sync-protocol.md
 */

type NoteRow = {
  id?: unknown;
  syncedNonce?: unknown;
  type?: string;
  body?: unknown;
  dirty?: unknown;
  syncBase?: unknown;
  syncBaseSealed?: { n?: unknown };
};

/** Base envelopes already known to hold `b`, or to describe another body,
 *  by row id and envelope nonce, so later keystrokes open no envelope. A
 *  sealed write of the base always draws a fresh nonce, so an entry never
 *  goes stale: a new envelope is a new key. */
const MEMO_MAX = 2_048;
const captured = new Set<string>();

/** Forget the memo: with the local data, the key, and between tests. */
export function clearCapturedBaseMemo(): void {
  captured.clear();
}
onLocalDataKeyCleared(clearCapturedBaseMemo);
onLocalDataKeyReplaced(clearCapturedBaseMemo);

function remember(key: string): void {
  if (captured.size >= MEMO_MAX) captured.clear();
  captured.add(key);
}

/** A row this write could start a body edit on: a synced text note whose
 *  body is being written, and that is or becomes unsynced. */
function mayCapture(v: NoteRow | undefined, bodyInSpec: boolean): v is NoteRow & { id: string; syncedNonce: string; body: string } {
  return (
    !!v &&
    typeof v.id === 'string' &&
    typeof v.syncedNonce === 'string' &&
    v.syncedNonce.length > 0 &&
    isTextMergeableType(v.type) &&
    typeof v.body === 'string' &&
    // A sealed row reads back with `dirty: 1` as 2 (localSeal.ts), and a clean
    // pull's bulkPut carries 0, so it leaves here without a read.
    (v.dirty === 1 || v.dirty === 2 || bodyInSpec)
  );
}

/** The base this write attaches to `v`, or null to leave the row as it is. */
function baseToAttach(v: NoteRow & { syncedNonce: string; body: string }, orig: NoteRow | undefined): Record<string, unknown> | null {
  if (!orig || orig.syncedNonce !== v.syncedNonce || !isTextMergeableType(orig.type)) return null;
  if (typeof orig.body !== 'string' || orig.body === v.body || orig.body.length > BASE_BODY_MAX_CHARS) return null;
  // A writer that sets the base itself owns it. A row read back in the clear
  // (sealed writes off) carries its stored base, which is not such a write.
  if (Object.hasOwn(v, 'syncBase') && (!Object.hasOwn(orig, 'syncBase') || JSON.stringify(v.syncBase) !== JSON.stringify(orig.syncBase))) return null;
  // Only a sealed envelope has a nonce; a plain base costs no crypto to read.
  const envNonce = orig.syncBase === undefined && typeof orig.syncBaseSealed?.n === 'string' ? orig.syncBaseSealed.n : null;
  const memoKey = envNonce ? `${String(orig.id)}:${envNonce}` : null;
  if (memoKey && captured.has(memoKey)) return null;
  const base = trustedBase(readSideField('notes', orig), v.syncedNonce);
  if (!base) return null;
  if (base.b !== undefined || fingerprint(orig.body) !== base.f.body) {
    // This envelope is final for the edit: it holds the body already, or the
    // row moved off its base before this build kept one.
    if (memoKey) remember(memoKey);
    return null;
  }
  // No memo entry here: the seal writes this base under a fresh nonce, which
  // the next keystroke reads once and remembers. An aborted transaction
  // leaves nothing behind to trust.
  return { ...base, b: orig.body };
}

export function syncBaseCaptureMiddleware(): Middleware<DBCore> {
  return {
    stack: 'dbcore',
    name: 'syncBaseCapture',
    level: 20,
    create(down: DBCore): DBCore {
      if (isDemoMode()) return down;
      return {
        ...down,
        table(name: string): DBCoreTable {
          const t = down.table(name);
          if (name !== 'notes') return t;
          return {
            ...t,
            async mutate(req) {
              if (req.type !== 'put' || req.values.length === 0) return t.mutate(req);
              const spec = req.changeSpec;
              const specObj = spec != null && typeof spec === 'object';
              // `update` and `modify({...})`: a change that sets the base or
              // leaves the body alone (a star, a tag, a move) costs nothing.
              if (specObj && ('syncBase' in spec || !('body' in spec))) return t.mutate(req);
              const values = req.values as readonly NoteRow[];
              const at: number[] = [];
              for (let i = 0; i < values.length; i++) if (mayCapture(values[i], specObj)) at.push(i);
              if (at.length === 0) return t.mutate(req);
              let existing: (NoteRow | undefined)[];
              try {
                existing = (await t.getMany({ trans: req.trans, keys: at.map((i) => values[i]!.id), cache: 'immutable' })) as (NoteRow | undefined)[];
              } catch {
                return t.mutate(req);
              }
              let next: NoteRow[] | null = null;
              at.forEach((i, j) => {
                const v = values[i] as NoteRow & { syncedNonce: string; body: string };
                let syncBase: Record<string, unknown> | null = null;
                try {
                  syncBase = baseToAttach(v, existing[j]);
                } catch {
                  syncBase = null;
                }
                if (!syncBase) return;
                next ??= values.slice();
                next[i] = { ...v, syncBase };
              });
              return t.mutate(next ? { ...req, values: next } : req);
            },
          };
        },
      };
    },
  };
}
