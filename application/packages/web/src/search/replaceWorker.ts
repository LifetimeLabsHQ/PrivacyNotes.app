import { handleReplace, type ReplaceRequest } from './replaceScan';

/**
 * The worker that runs a Replace across notes preview with a regular expression: note bodies and the pattern in,
 * matches out. No storage, no DOM, no network (its own policy in `public/_headers` and `script_csp.rs`), nothing kept
 * between requests; the page ends it at its time budget. Its one import, the pure scan, is bundled into this file.
 */
self.onmessage = (e: MessageEvent<ReplaceRequest>) => {
  // The page's hard stop counts from here, not from the worker's start-up.
  self.postMessage({ id: e.data.id, kind: 'start' });
  self.postMessage(handleReplace(e.data));
};
