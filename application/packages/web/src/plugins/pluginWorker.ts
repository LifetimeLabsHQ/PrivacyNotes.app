/// <reference lib="webworker" />
/**
 * The one place WebAssembly runs. Its policy (`_headers`, `script_csp.rs`) has no
 * `eval`, no network, no nested workers, so bytes come from the main thread (D22).
 */
import type * as Ort from 'onnxruntime-web/wasm';
import type { WorkerReply, WorkerRequest } from './workerProtocol';

/** What an engine module exports: load once, then run any number of times. */
export type Engine = {
  run: (input: unknown, progress: (done: number, total: number) => void) => Promise<unknown>;
  unload?: () => void;
};
export type EngineModule = { load: (files: Record<string, ArrayBuffer>, ortApi: typeof Ort) => Promise<Engine> };

/**
 * onnxruntime, as a chunk of its own: a static import would let an engine that
 * imports it too (`ppu-paddle-ocr` does) import this entry back, and WebKit
 * then runs this module twice; the second `onmessage` replaces this one, so
 * calls answer `not-loaded`.
 */
let ortApi: Promise<typeof Ort> | null = null;
const onnxRuntime = () => (ortApi ??= import('onnxruntime-web/wasm'));

/** The engines this worker can load, each a chunk from `'self'`. */
const ENGINES: Record<string, () => Promise<EngineModule>> = {
  ocr: () => import('./ocrEngine'),
  translate: () => import('./translateEngine'),
  langid: () => import('./langidEngine'),
  voice: () => import('./voiceEngine'),
  cleanup: () => import('./cleanupEngine'),
};

const loaded = new Map<string, Engine>();

function post(reply: WorkerReply, transfer: Transferable[] = []) {
  self.postMessage(reply, transfer);
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  try {
    if (req.op === 'load') {
      const ort = await onnxRuntime();
      if (req.runtime) {
        ort.env.wasm.wasmBinary = req.runtime;
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.proxy = false;
      }
      if (!loaded.has(req.pluginId)) {
        // `ocr:eslav` loads the `ocr` engine with that script's files, and
        // `translate:de>ja` the `translate` engine with that pair's files.
        const make = ENGINES[req.pluginId.split(':')[0]!];
        if (!make) throw new Error('unknown-plugin');
        loaded.set(req.pluginId, await (await make()).load(req.files, ort));
      }
      post({ op: 'loaded', id: req.id });
    } else if (req.op === 'run') {
      const engine = loaded.get(req.pluginId);
      if (!engine) throw new Error('not-loaded');
      const result = await engine.run(req.input, (done, total) => post({ op: 'progress', id: req.id, done, total }));
      post({ op: 'result', id: req.id, result });
    } else if (req.op === 'unload') {
      loaded.get(req.pluginId)?.unload?.();
      loaded.delete(req.pluginId);
      post({ op: 'loaded', id: req.id });
    }
  } catch (err) {
    post({ op: 'error', id: req.id, code: err instanceof Error ? err.message : 'failed' });
  }
};
