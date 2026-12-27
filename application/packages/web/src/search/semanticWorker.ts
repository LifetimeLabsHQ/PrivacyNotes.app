import { createPassageStore, handleSemantic, type SemanticRequest } from './semanticStore';

/**
 * The scoring worker of search by meaning: int8 passage vectors in, the best
 * passage per allowed note out. No text, no network (its own policy in
 * `public/_headers` and `script_csp.rs`). Its one import, the pure store, is
 * bundled into this file, so the worker loads no app chunk.
 */
const store = createPassageStore();

self.onmessage = (e: MessageEvent<SemanticRequest>) => {
  const reply = handleSemantic(store, e.data);
  if (reply) self.postMessage(reply);
};
