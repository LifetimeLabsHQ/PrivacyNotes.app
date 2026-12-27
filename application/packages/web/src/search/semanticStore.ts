/**
 * The int8 passage vectors of search by meaning, one scale per row, by note,
 * in memory only, and their scoring. Run by the worker (`semanticWorker.ts`),
 * or in place where a page has no Worker. No text, and no imports.
 */

export type StoreHit = { noteId: string; chunkIndex: number; score: number };

export type SemanticRequest =
  | { op: 'put'; noteId: string; data: Int8Array; scales: Float32Array; dims: number }
  | { op: 'drop'; noteIds: readonly string[] }
  | { op: 'clear' }
  | { op: 'query'; seq: number; vec: Float32Array; allowed: readonly string[]; limit: number; min: number };

export type SemanticReply = { op: 'hits'; seq: number; hits: StoreHit[] };

type Rows = { data: Int8Array; scales: Float32Array; dims: number };

export function createPassageStore() {
  const notes = new Map<string, Rows>();
  return {
    put(noteId: string, data: Int8Array, scales: Float32Array, dims: number): void {
      notes.set(noteId, { data, scales, dims });
    },
    drop(noteIds: readonly string[]): void {
      for (const id of noteIds) notes.delete(id);
    },
    clear(): void {
      notes.clear();
    },
    /** Each allowed note's best passage at or above `min`, best first. */
    query(vec: Float32Array, allowed: readonly string[], limit: number, min: number): StoreHit[] {
      const out: StoreHit[] = [];
      for (const noteId of allowed) {
        const rows = notes.get(noteId);
        if (!rows) continue;
        const { data, scales, dims } = rows;
        let best = -Infinity;
        let bestAt = -1;
        for (let p = 0; p < scales.length; p++) {
          const at = p * dims;
          let s = 0;
          for (let d = 0; d < dims; d++) s += vec[d]! * data[at + d]!;
          s *= scales[p]!;
          if (s > best) {
            best = s;
            bestAt = p;
          }
        }
        if (bestAt >= 0 && best >= min) out.push({ noteId, chunkIndex: bestAt, score: best });
      }
      return out.sort((a, b) => b.score - a.score).slice(0, limit);
    },
  };
}

export type PassageStore = ReturnType<typeof createPassageStore>;

/** One request against a store; a query answers with its hits. */
export function handleSemantic(store: PassageStore, msg: SemanticRequest): SemanticReply | null {
  if (msg.op === 'put') store.put(msg.noteId, msg.data, msg.scales, msg.dims);
  else if (msg.op === 'drop') store.drop(msg.noteIds);
  else if (msg.op === 'clear') store.clear();
  else return { op: 'hits', seq: msg.seq, hits: store.query(msg.vec, msg.allowed, msg.limit, msg.min) };
  return null;
}
