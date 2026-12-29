import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'vite';

// The static pages that search (help center, changelog) match with the app's own matcher,
// `textMatcher` in src/textMatch.ts, so a query folds as it does in every list of the app.
// The build bundles it into one same-origin script that sets `window.pnSearch`, loaded
// before /static-pages.js. It is a file, not inline, because pages run under `script-src 'self'`.
// Web build only, like the pages.

const WEB_ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(WEB_ROOT, 'src/textMatch.ts');

export const SEARCH_CORE_SCRIPT_TAG = '<script src="/search-core.js" defer></script>';

/** One module and its imports as a classic script, for a static page under `script-src 'self'`. */
export async function buildClassicScript(entry: string, name: string, fileName: string, plugins: Plugin[] = []): Promise<string> {
  const result = await build({
    configFile: false,
    envDir: WEB_ROOT,
    logLevel: 'silent',
    publicDir: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins,
    build: {
      write: false,
      minify: true,
      lib: { entry, formats: ['iife'], name, fileName: () => fileName },
    },
  });
  for (const out of Array.isArray(result) ? result : [result]) {
    if (!('output' in out)) continue;
    const chunk = out.output.find((o) => o.type === 'chunk');
    if (chunk?.type === 'chunk') return chunk.code;
  }
  throw new Error(`pn-classic-script: the build of ${fileName} produced no script`);
}

/** One entry module plus its code-split ESM chunks, keyed by site-relative path under `prefix`. */
export async function buildModuleScripts(entry: string, prefix: string, entryFileName: string, chunkDir: string): Promise<Map<string, string>> {
  const result = await build({
    configFile: false,
    envDir: WEB_ROOT,
    logLevel: 'silent',
    publicDir: false,
    base: prefix,
    build: {
      write: false,
      minify: true,
      modulePreload: false,
      rollupOptions: {
        input: entry,
        output: {
          format: 'es',
          entryFileNames: entryFileName,
          chunkFileNames: `${chunkDir}/[name]-[hash].js`,
        },
      },
    },
  });
  const files = new Map<string, string>();
  for (const out of Array.isArray(result) ? result : [result]) {
    if (!('output' in out)) continue;
    for (const item of out.output) {
      if (item.type === 'chunk') files.set(prefix + item.fileName, item.code);
    }
  }
  if (!files.has(prefix + entryFileName)) {
    throw new Error(`pn-module-scripts: the build of ${entryFileName} produced no entry`);
  }
  return files;
}

/** The matcher as a classic script that defines the global `pnSearch`. */
export function buildSearchCoreScript(): Promise<string> {
  return buildClassicScript(ENTRY, 'pnSearch', 'search-core.js');
}

export function searchCoreScriptPlugin(): Plugin {
  return {
    name: 'pn-search-core-script',
    configureServer(server) {
      server.middlewares.use('/search-core.js', (_req, res, next) => {
        buildSearchCoreScript().then((code) => {
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          res.end(code);
        }, next);
      });
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'search-core.js', source: await buildSearchCoreScript() });
    },
  };
}
