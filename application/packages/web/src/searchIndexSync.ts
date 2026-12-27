import { useEffect, useRef, useState } from 'react';
import type { LocalNote } from './db';
import { onLockWipe, wipeGeneration } from './lockWipe';
import { buildSearchIndexSliced, indexedPlaceText, indexedVaultFields, searchIndexReady, updateSearchIndex, wantsFullBuild } from './search';

/**
 * Keeps the full-text index in lockstep with the notes STATE, which is
 * the one choke point every mutation flows through: refresh() replaces
 * the array, and local edits (create, rename, per-keystroke saves, bulk
 * rewrites, trash) patch it in place. Indexing here means a note is
 * searchable the moment the UI can show it - the class of bug where a
 * freshly created note returned "No matches" until the next tab focus
 * came from the index being rebuilt only inside refresh().
 *
 * The diff is by what the index reads (title, body, tags, type), not by
 * object reference: a refresh hands over a new object for every note, and
 * a flag change (archive, star, pin) replaces the object without touching
 * anything searchable. Neither re-indexes a note. Comparing the strings is
 * cheap, because an unchanged note keeps the very same body string.
 *
 * A full build (the first one, or a change to most notes) runs in slices
 * (search.ts buildSearchIndexSliced). The index in place keeps answering
 * meanwhile, and takes small changes directly; once the build lands, the
 * notes that changed during it are applied on top.
 *
 * Returns a version counter that bumps AFTER each index write. Search
 * consumers (the displayNotes memo) list it as a dependency: effects
 * run after render, so the render that delivered new state computed
 * against the previous index - the bump triggers the recompute that
 * reads the fresh one.
 */
export function useSearchIndexSync(notes: LocalNote[]) {
  const [indexedNotes, setIndexedNotes] = useState<readonly LocalNote[]>([]);
  const version = useIndexSync(notes, SEARCH_INDEX, setIndexedNotes);
  return { version, indexedNotes };
}

type Changed = { added: string[]; updated: string[]; removed: string[] };

/** The four calls an in-memory index over the notes answers to. */
export type NotesIndexOps = {
  retryOnReconnect?: boolean;
  ready: () => boolean;
  wantsFullBuild: (changed: Changed) => boolean;
  update: (notes: LocalNote[], changed: Changed) => void;
  /** False when the index is unavailable or the snapshot was canceled. */
  buildSliced: (notes: LocalNote[]) => Promise<boolean>;
};

const SEARCH_INDEX: NotesIndexOps = {
  ready: searchIndexReady,
  wantsFullBuild,
  update: updateSearchIndex,
  buildSliced: buildSearchIndexSliced,
};

const FNV_OFFSET_1 = 0x811c9dc5;
const FNV_OFFSET_2 = 0x811c9dc5 ^ 0x9e3779b9;
const FNV_PRIME = 0x01000193;

let hashH1 = 0;
let hashH2 = 0;
let textHashCount = 0;

/** Number of note title/body hash computations; exported for unit tests. */
export function searchIndexHashCount(): number {
  return textHashCount;
}

function mixInt(v: number): void {
  hashH1 ^= v;
  hashH1 = Math.imul(hashH1, FNV_PRIME);
  hashH2 ^= v ^ 0x55;
  hashH2 = Math.imul(hashH2, FNV_PRIME);
}

function mixString(s: string): void {
  const len = s.length;
  mixInt(len);
  let h1 = hashH1;
  let h2 = hashH2;
  for (let i = 0; i < len; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, FNV_PRIME);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, FNV_PRIME);
  }
  hashH1 = h1;
  hashH2 = h2;
}

// Weakly caches only validated (title, body) primitive hashes per LocalNote;
// mutable fields (type, tags, place, trackers) are always hashed fresh, and
// old note bodies die with their LocalNote key.
class CachedTextHash {
  title: string;
  body: string;
  a: number;
  b: number;
  hi: number;
  constructor(title: string, body: string, a: number, b: number, hi: number) {
    this.title = title;
    this.body = body;
    this.a = a;
    this.b = b;
    this.hi = hi;
  }
}

let textHashCache = new WeakMap<LocalNote, CachedTextHash>();

onLockWipe(() => {
  textHashCache = new WeakMap<LocalNote, CachedTextHash>();
});

/** Compute 64-bit signature into (hashH1, hashH2) without retaining old LocalNote objects. */
function computeIndexSignature(n: LocalNote): void {
  let cached = textHashCache.get(n);
  if (!cached || cached.title !== n.title || cached.body !== n.body) {
    textHashCount++;
    hashH1 = FNV_OFFSET_1;
    hashH2 = FNV_OFFSET_2;
    mixString(n.title);
    mixString(n.body);
    // Split 64 bits across three <=22-bit SMIs to avoid HeapNumber allocations per note.
    const a = hashH1 & 0x3fffff;
    const b = hashH2 & 0x3fffff;
    const hi = ((hashH1 >>> 22) & 0x3ff) | (((hashH2 >>> 22) & 0x3ff) << 10);
    if (cached) {
      cached.title = n.title;
      cached.body = n.body;
      cached.a = a;
      cached.b = b;
      cached.hi = hi;
    } else {
      cached = new CachedTextHash(n.title, n.body, a, b, hi);
      textHashCache.set(n, cached);
    }
  }
  hashH1 = (cached.a | ((cached.hi & 0x3ff) << 22)) | 0;
  hashH2 = (cached.b | (((cached.hi >>> 10) & 0x3ff) << 22)) | 0;
  mixString(n.type ?? '');
  const tags = n.tags;
  mixInt(tags.length);
  for (let i = 0; i < tags.length; i++) mixString(tags[i]!);
  if (n.trackers) {
    mixString(indexedPlaceText(n));
    const fields = indexedVaultFields(n);
    mixInt(fields.length);
    for (let i = 0; i < fields.length; i++) mixString(fields[i] ?? '');
  } else {
    mixInt(0);
    mixInt(0);
  }
}

type SigTable = {
  slots: Map<string, number>;
  s1: Int32Array;
  s2: Int32Array;
  mark: Uint8Array;
  nextSlot: number;
  free: number[];
  markGen: number;
};

type SigDiff = {
  added: string[];
  addedS1: number[];
  addedS2: number[];
  updated: string[];
  updatedSlots: number[];
  updatedS1: number[];
  updatedS2: number[];
  removed: string[];
};

function createSigTable(capacity = 16): SigTable {
  return {
    slots: new Map(),
    s1: new Int32Array(capacity),
    s2: new Int32Array(capacity),
    mark: new Uint8Array(capacity),
    nextSlot: 0,
    free: [],
    markGen: 0,
  };
}

function ensureSigCapacity(table: SigTable, need: number): void {
  if (need <= table.s1.length) return;
  let cap = table.s1.length || 16;
  while (cap < need) cap *= 2;
  const s1 = new Int32Array(cap);
  s1.set(table.s1);
  table.s1 = s1;
  const s2 = new Int32Array(cap);
  s2.set(table.s2);
  table.s2 = s2;
  const mark = new Uint8Array(cap);
  mark.set(table.mark);
  table.mark = mark;
}

function cloneSigTable(table: SigTable): SigTable {
  return {
    slots: new Map(table.slots),
    s1: table.s1.slice(),
    s2: table.s2.slice(),
    mark: new Uint8Array(table.mark.length),
    nextSlot: table.nextSlot,
    free: table.free.slice(),
    markGen: 0,
  };
}

function diffBySignature(prev: SigTable, notes: LocalNote[]): SigDiff {
  let gen = prev.markGen + 1;
  if (gen > 255) {
    prev.mark.fill(0);
    gen = 1;
  }
  prev.markGen = gen;

  const added: string[] = [];
  const addedS1: number[] = [];
  const addedS2: number[] = [];
  const updated: string[] = [];
  const updatedSlots: number[] = [];
  const updatedS1: number[] = [];
  const updatedS2: number[] = [];
  const removed: string[] = [];

  const { slots, s1, s2, mark } = prev;
  let seenExisting = 0;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    computeIndexSignature(n);
    const slot = slots.get(n.id);
    if (slot === undefined) {
      added.push(n.id);
      addedS1.push(hashH1);
      addedS2.push(hashH2);
      continue;
    }
    const firstVisit = mark[slot] !== gen;
    if (firstVisit) {
      mark[slot] = gen;
      seenExisting++;
    }
    if (s1[slot] !== hashH1 || s2[slot] !== hashH2) {
      updated.push(n.id);
      updatedSlots.push(slot);
      updatedS1.push(hashH1);
      updatedS2.push(hashH2);
    } else if (!firstVisit) {
      // Duplicate ID in the same pass: keep the last entry's signature in the table.
      updatedSlots.push(slot);
      updatedS1.push(hashH1);
      updatedS2.push(hashH2);
    }
  }

  if (seenExisting < slots.size) {
    for (const [id, slot] of slots) {
      if (mark[slot] !== gen) removed.push(id);
    }
  }

  return { added, addedS1, addedS2, updated, updatedSlots, updatedS1, updatedS2, removed };
}

function applySigDelta(table: SigTable, diff: SigDiff): SigTable {
  for (let i = 0; i < diff.removed.length; i++) {
    const id = diff.removed[i]!;
    const slot = table.slots.get(id);
    if (slot !== undefined) {
      table.slots.delete(id);
      table.free.push(slot);
    }
  }
  for (let i = 0; i < diff.updatedSlots.length; i++) {
    const slot = diff.updatedSlots[i]!;
    table.s1[slot] = diff.updatedS1[i]!;
    table.s2[slot] = diff.updatedS2[i]!;
  }
  if (diff.added.length > 0) {
    const extra = Math.max(0, diff.added.length - table.free.length);
    ensureSigCapacity(table, table.nextSlot + extra);
    for (let i = 0; i < diff.added.length; i++) {
      const id = diff.added[i]!;
      let slot = table.slots.get(id);
      if (slot === undefined) {
        slot = table.free.length > 0 ? table.free.pop()! : table.nextSlot++;
        table.slots.set(id, slot);
      }
      table.s1[slot] = diff.addedS1[i]!;
      table.s2[slot] = diff.addedS2[i]!;
    }
  }
  if (table.slots.size === 0 && (table.s1.length > 16 || table.nextSlot > 0)) {
    return createSigTable();
  }
  return table;
}

function buildNextSigTable(prev: SigTable, diff: SigDiff): SigTable {
  if (diff.added.length === 0 && diff.removed.length === prev.slots.size) {
    return createSigTable();
  }
  const next = prev.slots.size === 0
    ? createSigTable(Math.max(16, diff.added.length))
    : cloneSigTable(prev);
  return applySigDelta(next, diff);
}

/**
 * The sync loop above for any index over the notes (search, related notes):
 * a sliced full build when most notes changed, direct updates otherwise, and
 * the changes made during a build applied once it lands. `ops` must be a
 * stable object.
 */
export function useIndexSync(
  notes: LocalNote[],
  ops: NotesIndexOps,
  onIndexed?: (notes: LocalNote[]) => void,
): number {
  const lastSigs = useRef<SigTable>(createSigTable());
  const sigsRev = useRef(0);
  const building = useRef(false);
  const generation = useRef(wipeGeneration());
  const latest = useRef(notes);
  latest.current = notes;
  const mounted = useRef(true);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (generation.current !== wipeGeneration()) {
      generation.current = wipeGeneration();
      lastSigs.current = createSigTable();
      sigsRev.current++;
    }
    const run = (current: LocalNote[]): void => {
      const diff = diffBySignature(lastSigs.current, current);
      const { added, updated, removed } = diff;
      if (added.length === 0 && updated.length === 0 && removed.length === 0) {
        // List metadata still changed, even if it had no effect on the index.
        onIndexed?.(current);
        return;
      }
      const changed = { added, updated, removed };
      if (building.current) {
        // The build in flight reads an older snapshot; the old index takes
        // a small change now, and the build's own pass applies it after.
        if (ops.ready() && !ops.wantsFullBuild(changed)) {
          ops.update(current, changed);
          lastSigs.current = applySigDelta(lastSigs.current, diff);
          sigsRev.current++;
          setVersion((v) => v + 1);
          onIndexed?.(current);
        }
        return;
      }
      if (ops.wantsFullBuild(changed)) {
        building.current = true;
        const snapshot = current;
        const snapshotSigs = buildNextSigTable(lastSigs.current, diff);
        const beforeRev = sigsRev.current;
        const started = generation.current;
        void ops.buildSliced(snapshot).then((committed) => {
          building.current = false;
          if (!mounted.current || generation.current !== wipeGeneration()) return;
          if (committed && started === generation.current) {
            lastSigs.current = snapshotSigs;
            sigsRev.current++;
            setVersion((v) => v + 1);
            onIndexed?.(snapshot);
            if (latest.current === snapshot) return;
          } else if (started === generation.current && sigsRev.current === beforeRev && latest.current === snapshot) {
            // No new input or interim writes. Retrying a canceled build
            // here could spin while its model is unavailable.
            return;
          }
          run(latest.current);
        });
        return;
      }
      ops.update(current, changed);
      lastSigs.current = applySigDelta(lastSigs.current, diff);
      sigsRev.current++;
      setVersion((v) => v + 1);
      onIndexed?.(current);
    };
    run(notes);
    if (!ops.retryOnReconnect || ops.ready()) return;
    const retry = () => {
      if (ops.ready() || generation.current !== wipeGeneration()) return;
      // A pending build must see the invalidation even if its failure arrives after reconnect.
      lastSigs.current = createSigTable();
      sigsRev.current++;
      if (!building.current) run(latest.current);
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [notes, ops, onIndexed]);

  return version;
}

/** Whether two copies of a note give the index the same text. */
function sameIndexedContent(a: LocalNote, b: LocalNote): boolean {
  if (a.title !== b.title || a.body !== b.body || a.type !== b.type) return false;
  if (a.trackers !== b.trackers && JSON.stringify(indexedVaultFields(a)) !== JSON.stringify(indexedVaultFields(b))) return false;
  // Any note indexes the name of its place.
  if (indexedPlaceText(a) !== indexedPlaceText(b)) return false;
  if (a.tags.length !== b.tags.length) return false;
  return a.tags.every((t, i) => t === b.tags[i]);
}

/** Classify state changes by what the index reads. Exported for its unit tests. */
export function diffNotesForIndex(
  prev: Map<string, LocalNote>,
  notes: LocalNote[],
): { added: string[]; updated: string[]; removed: string[] } {
  const added: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];
  const seen = new Set<string>();
  for (const n of notes) {
    seen.add(n.id);
    const p = prev.get(n.id);
    if (!p) added.push(n.id);
    else if (p !== n && !sameIndexedContent(p, n)) updated.push(n.id);
  }
  for (const id of prev.keys()) {
    if (!seen.has(id)) removed.push(id);
  }
  return { added, updated, removed };
}
