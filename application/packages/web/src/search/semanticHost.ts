import type { LocalNote } from '../db';
import { embedMeaning, inMeaningSlices } from '../onDeviceAiModel';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from '../localKey';
import { fingerprint } from '../noteMerge';
import { onLockWipe } from '../lockWipe';
import { chunkNote, isPassageSource, packPassageVectors, type PassageMeta } from './passageChunker';
import { createPassageStore, handleSemantic, type SemanticReply, type SemanticRequest, type StoreHit } from './semanticStore';

/**
 * Search by meaning, page side: passages are read through the one loaded model
 * (`embedMeaning`); only int8 vectors, scales and ids go to the worker. Memory
 * only: wiped at lock, unmount and sign-out (lockWipe.ts), when smart search
 * turns off, and per note once gated. A wipe stops a build before its next note.
 */

export type PassageHit = PassageMeta & { score: number };

/** Below this cosine a passage is not about the query. */
const MIN_SCORE = 0.38;
const LIMIT = 50;

type Scorer = {
  send: (msg: SemanticRequest, transfer?: Transferable[]) => void;
  query: (vec: Float32Array, allowed: readonly string[]) => Promise<StoreHit[]>;
  end: () => void;
};

function workerScorer(): Scorer {
  const worker = new Worker(new URL('./semanticWorker.ts', import.meta.url), { type: 'module', name: 'semanticWorker' });
  const pending = new Map<number, (hits: StoreHit[]) => void>();
  let seq = 0;
  const settle = () => {
    for (const done of pending.values()) done([]);
    pending.clear();
  };
  worker.onmessage = (e: MessageEvent<SemanticReply>) => {
    pending.get(e.data.seq)?.(e.data.hits);
    pending.delete(e.data.seq);
  };
  // A worker that dies answers nothing more: its queries end empty.
  worker.onerror = () => {
    if (scorer === owner) wipeSemanticIndex();
  };
  const owner: Scorer = {
    send: (msg, transfer = []) => worker.postMessage(msg, transfer),
    query: (vec, allowed) => new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      worker.postMessage({ op: 'query', seq: id, vec, allowed, limit: LIMIT, min: MIN_SCORE } satisfies SemanticRequest);
    }),
    end: () => {
      worker.terminate();
      settle();
    },
  };
  return owner;
}

/** No Worker on this page (a test runner): the same store, in place. */
function memoryScorer(): Scorer {
  const store = createPassageStore();
  return {
    send: (msg) => void handleSemantic(store, msg),
    query: async (vec, allowed) => store.query(vec, allowed, LIMIT, MIN_SCORE),
    end: () => store.clear(),
  };
}

let scorer: Scorer | null = null;
// A note may change in place without a new timestamp. Weak keys let us
// compare its strings without keeping the source alive. Evicting this one
// entry drops every comparison for it, even if its note is still mounted.
type Indexed = {
  signature: string;
  revisions: WeakMap<LocalNote, { title: string; body: string }>;
  passages: PassageMeta[];
};
let indexed = new Map<string, Indexed>();
let allowed: Set<string> | null = null;
let scope = new WeakMap<readonly LocalNote[], string>();
let generation = 0;
let building: Promise<void> = Promise.resolve();
/** When each note was last taken out, on the count of takeouts: a build asked for before then never puts it back. */
let evictedAt = new Map<string, number>();
let evictions = 0;

/** Empties everything and ends the worker; a build in progress stops at its next note. */
export function wipeSemanticIndex(): void {
  generation += 1;
  indexed = new Map();
  allowed = null;
  scope = new WeakMap();
  evictedAt = new Map();
  scorer?.end();
  scorer = null;
}
onLockWipe(wipeSemanticIndex);
onLocalDataKeyCleared(wipeSemanticIndex);
onLocalDataKeyReplaced(wipeSemanticIndex);

// Only the list supplies every live source. Ninja supplies a subset, sometimes
// while the list has no query. Removed IDs also cancel queued reads before reopen.
export function retainPassages(notes: readonly LocalNote[], gated: string): void {
  if (scope.get(notes) === gated) return;
  const shut = new Set(gated.split(' '));
  const isGated = (n: LocalNote) => shut.has(n.id);
  const next = new Set<string>();
  for (const n of notes) if (isPassageSource(n, isGated)) next.add(n.id);
  evictPassages([...(allowed ?? indexed.keys())].filter((id) => !next.has(id)));
  allowed = next;
  scope = new WeakMap([[notes, gated]]);
}

/** Takes notes out at once, as they become gated. */
export function evictPassages(noteIds: readonly string[]): void {
  evictions += 1;
  for (const id of noteIds) evictedAt.set(id, evictions);
  const gone = noteIds.filter((id) => indexed.delete(id));
  if (gone.length) scorer?.send({ op: 'drop', noteIds: gone });
}

async function sync(notes: readonly LocalNote[], isGated: (n: LocalNote) => boolean, prune: boolean, own: number, asked: number): Promise<void> {
  const alive = () => own === generation;
  // Taken out (gated) since this build was asked for, or gated now: never read back in.
  const shut = (n: LocalNote) => (evictedAt.get(n.id) ?? 0) > asked || (allowed !== null && !allowed.has(n.id)) || isGated(n);
  if (!alive()) return;
  const sources = notes.filter((n) => isPassageSource(n, shut));
  const keep = new Set(sources.map((n) => n.id));
  const given = new Set(notes.map((n) => n.id));
  evictPassages([...indexed.keys()].filter((id) => !keep.has(id) && (prune || given.has(id))));
  const todo = sources.filter((n) => {
    const prior = indexed.get(n.id)?.revisions.get(n);
    return !prior || prior.title !== n.title || prior.body !== n.body;
  });
  await inMeaningSlices(todo, async (n) => {
    if (shut(n)) return;
    const { title, body } = n;
    const signature = fingerprint(title) + ':' + fingerprint(body);
    const previous = indexed.get(n.id);
    if (previous?.signature === signature) {
      previous.revisions.set(n, { title, body });
      return;
    }
    // Row i of the packed vectors is passages[i]; a passage the model reads
    // no known word in has no row, and keeps its own chunkIndex.
    const passages: PassageMeta[] = [];
    const vecs: Float32Array[] = [];
    await inMeaningSlices(chunkNote(n), ({ text, ...meta }) => {
      const v = embedMeaning(text);
      if (!v) return;
      passages.push(meta);
      vecs.push(v);
    }, () => alive() && !shut(n));
    // The wipe may have run inside this note's reading (a lock mid-slice), or the note been gated.
    if (!alive() || shut(n)) return;
    indexed.set(n.id, { signature, revisions: new WeakMap([[n, { title, body }]]), passages });
    if (!vecs.length) {
      scorer?.send({ op: 'drop', noteIds: [n.id] });
      return;
    }
    const { data, scales } = packPassageVectors(vecs);
    scorer ??= typeof Worker === 'undefined' ? memoryScorer() : workerScorer();
    scorer.send({ op: 'put', noteId: n.id, data, scales, dims: vecs[0]!.length }, [data.buffer, scales.buffer]);
  }, alive);
}

/**
 * Brings the passages up to `notes`: reads new and edited sources, drops the
 * gated ones, and with `prune` (the list passes every live item) every note
 * not given. The quick switcher passes its own items only. One build at a time.
 */
export function syncPassages(notes: readonly LocalNote[], isGated: (n: LocalNote) => boolean, prune = true): Promise<void> {
  const own = generation;
  const asked = evictions;
  const run = building.then(() => sync(notes, isGated, prune, own, asked));
  building = run.catch(() => {
    if (generation === own) wipeSemanticIndex();
  });
  return run;
}

/** The best passage of each allowed note for a query, best first. Empty while meaning is off. */
export async function searchPassages(query: string, allowedIds: readonly string[]): Promise<PassageHit[]> {
  await building;
  const own = generation;
  const vec = embedMeaning(query);
  if (!vec || !scorer) return [];
  const hits = await scorer.query(vec, allowedIds.filter((id) => indexed.has(id)));
  if (own !== generation) return [];
  return hits.flatMap((h) => {
    const meta = indexed.get(h.noteId)?.passages[h.chunkIndex];
    return meta ? [{ ...meta, score: h.score }] : [];
  });
}
